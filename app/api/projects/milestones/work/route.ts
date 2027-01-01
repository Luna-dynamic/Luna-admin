import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject, projectMember, rightsFor, visibleWorkstreams, type StoredProject } from "@/lib/projectAccess";
import { changeProject, projectFailure, requireProject } from "@/lib/projectMutation";
import { readFiles, download } from "@/lib/projectFiles";
import { notifyMilestones } from "@/lib/projectNotifications";
import { openProject } from "@/lib/projects";
import { freshSections, starterTemplates, panels, fieldKinds, mayFill, type MilestoneSpace } from "@/lib/milestoneSections";
import Task from "@/models/Task";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const uuid = z.string().uuid();
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const label = z.string().trim().min(1).max(100);
const section = z.object({ section: uuid });
const field = section.extend({ field: uuid });
const config = z.object({ name: label, visibility: z.enum(["Team", "Management"]), editors: z.enum(["Team","Leads","Management"]) });
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("layout"), panel: z.enum(panels), direction: z.enum(["up","down"]) }),
  z.object({ action: z.literal("saveTemplate"), name: label }),
  z.object({ action: z.literal("applyTemplate"), template: label }),
  config.extend({ action: z.literal("section"), section: uuid.optional() }),
  section.extend({ action: z.literal("move"), field: uuid.optional(), direction: z.enum(["up","down"]) }),
  section.extend({ action: z.literal("remove"), field: uuid.optional() }),
  section.extend({ action: z.literal("field"), field: uuid.optional(), label, kind: z.enum(fieldKinds),
    owner: z.union([uuid, id, z.literal("")]).optional(), required: z.literal("on").optional() }),
  field.extend({ action: z.literal("value"), value: z.string().trim().max(2000) }),
  field.extend({ action: z.literal("submit"), note: z.string().trim().min(1).max(1000) }),
  field.extend({ action: z.literal("review"), note: z.string().trim().min(3).max(1000), decision: z.enum(["approve","return"]) }),
  z.object({ action: z.literal("attach"), task: id }),
]);
const spaces = () => Task.db.collection<MilestoneSpace & { _id: string }>("milestone_spaces");
const files = () => Task.db.collection("milestone_files");
function accessible(user: IUser, p: StoredProject, milestone: string) {
  const streams = visibleWorkstreams(user, p);
  return (rightsFor(user,p).manage || projectMember(user,p)) && (!streams || streams.includes(milestone)) &&
    p.milestones.some(m => m.id === milestone);
}

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const file = nextUrl.searchParams.get("file");
  const unavailable = () => Response.json({ message: "File unavailable." }, { status: 404 });
  const p = await getProject(user, project);
  if (!p || !file || !uuid.safeParse(file).success) return unavailable();
  const item = await files().findOne({ project, id: file });
  if (!item || !accessible(user, p, item.milestone)) return unavailable();
  if (item.section) {
    const space = await spaces().findOne({ _id: project + ":" + item.milestone });
    const s = space?.sections.find(s => s.id === item.section);
    if (!s || s.visibility === "Management" && !rightsFor(user,p).manage) return unavailable();
  }
  return download({ bytes: item.bytes, name: item.name });
});

export const POST = withAuth(async (request: Request) => {
  const form = await request.formData().catch(() => null);
  const user = request.user;
  if (!form) return Response.json({ message: "Check the form." }, { status: 400 });
  const data = Object.fromEntries(form);
  const requestData = z.object({ project: id, milestone: uuid, revision: z.string().regex(/^\d+$/).transform(Number) }).safeParse(data);
  const parsed = action.safeParse(data);
  if (!requestData.success || !parsed.success) return Response.json({ message: "Check the section, field or review details." }, { status: 400 });
  const { project, milestone, revision } = requestData.data;
  const input = parsed.data;
  try {
    const uploads = await readFiles(form);
    return changeProject(user, project, revision, async (p, session) => {
      const m = p.milestones.find(m => m.id === milestone);
      requireProject(m && accessible(user, p, milestone), "Milestone unavailable.");
      const rights = rightsFor(user,p);
      const manager = rights.manage;
      const selected = user.organization?.selected;
      const lead = !!selected && (selected === m.lead || !!m.responsible?.includes(selected));
      requireProject(openProject(p) && !m.done && !p.decisions?.some(d => d.state === "Pending" &&
        (["gate","plan"].includes(d.kind) || d.kind === "milestone" && d.target === milestone)), "Milestone locked.", 409);
      const configure = ["saveTemplate","applyTemplate","layout","section","field","remove","move"].includes(input.action);
      if (configure) requireProject(manager, "Only project management can configure sections.");
      else requireProject(!m.dependsOn?.some(id => !p.milestones.some(n => n.id === id && n.done)), "Complete prerequisites first.", 409);
      const key = project + ":" + milestone;
      const space: MilestoneSpace = await spaces().findOne({ _id: key }, { session }) || { project, milestone, sections: [], attachments: [] };
      const sections = space.sections;
      const at = new Date().toISOString();
      const author = user.name;
      const actor = String(user._id);
      const store = async (section?: string) => {
        requireProject(uploads.length, "Attach at least one file.", 400);
        await files().insertMany(uploads.map(f => ({ ...f, project, milestone, section })), { session });
        return uploads.map(f => ({ id: f.id, name: f.name, size: f.bytes.length }));
      };
      let description = "Configured milestone sections";
      if (input.action === "saveTemplate") {
        const templates = p.sectionTemplates || [];
        requireProject(templates.length < 30 && ![...starterTemplates(), ...templates].some(t => t.name.toLowerCase() === input.name.toLowerCase()),
          "Use a unique name. Each project supports up to 30 saved templates.", 400);
        const template = { id: randomUUID(), name: input.name, checklist: m.checklist, acceptance: m.acceptance, layout: space.layout || [...panels], sections: freshSections(sections,randomUUID) };
        requireProject(JSON.stringify([...templates,template]).length < 1000000, "Project template storage is full.", 409);
        return { fields: { sectionTemplates: [...templates,template] }, milestoneId: milestone, description: "Saved milestone template" };
      }
      if (input.action === "applyTemplate") {
        const template = [...starterTemplates(), ...(p.sectionTemplates || [])].find(t => t.id === input.template);
        requireProject(template && !sections.length, "Apply a template to a milestone with no custom sections.", 409);
        sections.push(...freshSections(template.sections,randomUUID));
        space.layout = template.layout;
        description = "Applied milestone template";
      } else if (input.action === "layout") {
        const layout = space.layout || [...panels];
        const i = layout.indexOf(input.panel);
        const next = i + (input.direction === "up" ? -1 : 1);
        requireProject(i >= 0 && next >= 0 && next < layout.length, "Already at the edge.", 409);
        [layout[i], layout[next]] = [layout[next], layout[i]];
        space.layout = layout;
      } else if (input.action === "attach") {
        const task = await Task.findOne({ _id: input.task, pathwayId: project, milestoneId: milestone,
          status: { $in: ["pending", "in_progress"] } }).session(session);
        requireProject(task && rights.execute && (manager || String(task.assignedTo.userId) === actor &&
          (!task.positionId || task.positionId === selected)), "Only the assignee or management can attach files to open work.");
        space.attachments.push({ task: input.task, author, at, files: await store() });
        description = "Attached files to " + task.title;
      } else if (input.action === "section") {
        const details = config.parse(input);
        if (input.section) {
          const s = sections.find(s => s.id === input.section);
          requireProject(s, "Section unavailable.", 409);
          requireProject(s.visibility === details.visibility || !s.fields.some(f => f.value || f.versions?.length),
            "Keep the original visibility for saved data.", 409);
          Object.assign(s, details);
        } else {
          requireProject(sections.length < 30, "Maximum of 30 sections.", 400);
          sections.push({ ...details, id: randomUUID(), fields: [] });
        }
      } else {
        const s = sections.find(s => s.id === input.section);
        requireProject(s && (manager || s.visibility === "Team"), "Section unavailable.");
        const f = s.fields.find(f => f.id === input.field);
        if (input.action === "move" || input.action === "remove") {
          const list = input.field ? s.fields : sections;
          const index = list.findIndex(v => v.id === (input.field || s.id));
          requireProject(index >= 0, "Item unavailable.", 409);
          if (input.action === "move") {
            const next = index + (input.direction === "up" ? -1 : 1);
            requireProject(next >= 0 && next < list.length, "Already at the edge.", 409);
            [list[index], list[next]] = [list[next], list[index]];
          } else {
            requireProject(input.field ? !f?.value && !f?.versions?.length : !s.fields.length,
              "Only empty sections or fields without saved work can be removed.", 409);
            list.splice(index, 1);
          }
        } else if (input.action === "field") {
          requireProject(!input.owner || (p.memberPositions?.includes(input.owner) &&
            (!p.workstreams?.some(w => w.position === input.owner) || p.workstreams.some(w => w.position === input.owner && w.milestone === milestone))),
            "Choose an assigned project member.", 400);
          const details = { label: input.label, kind: input.kind, required: !!input.required,
            owner: input.kind === "Deliverable" ? input.owner || "" : "" };
          if (input.field) {
            requireProject(f && f.kind === input.kind, "Field type cannot change.", 409);
            Object.assign(f, details);
          } else {
            requireProject(s.fields.length < 30, "Maximum of 30 fields per section.", 400);
            s.fields.push({ ...details, id: randomUUID() });
          }
        } else {
          requireProject(f, "Field unavailable.", 409);
          const latest = f.versions?.at(-1);
          if (input.action === "review") {
            requireProject(manager && latest && !latest.review && latest.user !== actor, "An independent manager must review the latest submission.");
            latest.review = { approved: input.decision === "approve", by: author, at, note: input.note };
            if (p.members.includes(latest.user) || p.owner === latest.user) {
              await notifyMilestones(session, project, [latest.user], p.milestones, [milestone],
                latest.review.approved ? "Deliverable approved" : "Corrections requested. Open the milestone to see feedback.", user);
            }
            description = latest.review.approved ? "Approved deliverable" : "Requested deliverable corrections";
          } else {
            requireProject(mayFill(s, manager, lead, f.owner, selected), "You cannot edit this field.");
            if (input.action === "submit") {
              requireProject(f.kind === "Deliverable" && (!latest || latest.review && !latest.review.approved),
                "Only new or returned deliverables accept submissions.", 409);
              (f.versions ||= []).push({ files: await store(s.id), author, user: actor, at, note: input.note });
              description = "Submitted deliverable version " + f.versions.length;
            } else {
              const value = input.value;
              requireProject(f.kind !== "Deliverable" && (!value || (f.kind === "Text" ||
                f.kind === "Number" && Number.isFinite(Number(value)) || f.kind === "Date" && z.string().date().safeParse(value).success ||
                f.kind === "Checkbox" && value === "yes")), "Check the field value.", 400);
              f.value = value;
              description = "Updated custom field";
            }
          }
          if (s.visibility === "Team") description += " · " + f.label;
        }
      }
      if (!sections.length && !space.attachments.length && (!space.layout || space.layout.every((v,i) => v === panels[i]))) await spaces().deleteOne({ _id: key }, { session });
      else await spaces().updateOne({ _id: key }, { $set: { project, milestone, sections, layout: space.layout || [...panels], attachments: space.attachments } }, { upsert: true, session });
      return { description, milestoneId: milestone, evidence: { action: input.action, milestone } };
    });
  } catch (e) { return projectFailure(e); }
});
