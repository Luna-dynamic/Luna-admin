import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import Project from "@/models/Project";
import { freshSections, starterTemplates, type MilestoneSpace } from "@/lib/milestoneSections";
import { saveComment } from "@/lib/projectConversations";
import { randomUUID } from "node:crypto";
import type { IUser } from "@/models/User";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject, projectMember, rightsFor, visibleWorkstreams } from "@/lib/projectAccess";
import { memberFields } from "@/lib/projectDirectory";
import { changeProject, projectFailure, requireProject } from "@/lib/projectMutation";
import { milestoneInput, validatePlan } from "@/lib/projectMilestones";
import { readFiles, storeFiles, download } from "@/lib/projectFiles";
import { updateFiles } from "@/lib/projectUpdates";
import { openProject } from "@/lib/projects";


type Request = NextRequest & { user: IUser };
const unavailable = () => NextResponse.json({ message: "Attachment unavailable." }, { status: 404 });
const input = milestoneInput.pick({ title: true, start: true, due: true, lead: true, responsible: true,
  hiddenSections: true, acceptance: true, dependsOn: true, checklist: true });

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const id = nextUrl.searchParams.get("file");
  const p = await getProject(user, project);
  if (!id || !p || !(projectMember(user, p) || rightsFor(user, p).manage)) return unavailable();
  const file = await updateFiles().findOne({ project, id, milestone: { $exists: true } });
  if (!file || !p.milestones.some(m => m.id === file.milestone)) return unavailable();
  return download({ bytes: file.bytes, name: file.name });
});

export const POST = withAuth(async (request: Request) => {
  const { user } = request;
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ message: "Check the milestone details." }, { status: 400 });
  const project = String(form.get("project") || "");
  const revision = Number(form.get("revision"));
  const action = form.get("action");
  if (!["comment","create","edit","files"].includes(String(action)) || !form.has("revision") || !Number.isSafeInteger(revision) || revision < 0) {
    return NextResponse.json({ message: "Check the milestone request." }, { status: 400 });
  }
  try {
    const uploads = await readFiles(form);
    return changeProject(user, project, action === "comment" ? undefined : revision, async (p, session) => {
      const rights = rightsFor(user, p);
      requireProject(projectMember(user, p) || rights.manage, "Join this project to participate.");
      requireProject(openProject(p), "This project is frozen or closed.", 409);
      if (action === "comment") {
        const milestone = z.string().uuid().safeParse(form.get("milestone"));
        requireProject(milestone.success, "Choose a milestone.", 400);
        return saveComment(user, p, form, uploads, session, milestone.data);
      }
      requireProject(!p.decisions?.some(d => d.state === "Pending" && ["gate", "plan"].includes(d.kind)),
        "Wait for the current project review to finish.", 409);
      const target = p.milestones.find(m => m.id === form.get("milestone"));
      if (action === "files" || action === "edit") {
        requireProject(target && visibleWorkstreams(user,p)?.includes(target.id) !== false, "Milestone unavailable.");
        requireProject(!target.done && !p.decisions?.some(d => d.state === "Pending" && d.kind === "milestone" && d.target === target.id),
          "This milestone has been signed off or is under review.",409);
        if (action === "files") {
          const key = user.organization?.selected;
          requireProject(rights.manage || (key && (target.lead === key || target.responsible?.includes(key))),
            "Only the assigned team or a manager can add files.");
          const existing = target.files || [];
          requireProject(uploads.length && existing.length + uploads.length <= 5, "A milestone can hold up to five files.",400);
          const files = await storeFiles(project,{milestone:target.id},uploads,session);
          return {fields:{milestones:p.milestones.map(m=>m===target ? {...m,files:[...existing,...files]} : m)},
            milestoneId:target.id,description:"Added files to " + target.title,evidence:{files}};
        }
        requireProject(rights.edit, "Use Edit plan to request a change to the approved plan.");
      }
      const parsed = input.safeParse({ ...Object.fromEntries(form), hiddenSections: form.getAll("hiddenSections"), responsible: form.getAll("responsible"),
        dependsOn: form.getAll("dependsOn"), checklist: String(form.get("checklist") || "").split("\n").map(t => t.trim()).filter(Boolean) });
      requireProject(parsed.success, "Check the milestone details, dates and assigned people.", 400);
      const { lead, responsible = [] } = parsed.data;
      const keys = [...new Set([lead, ...responsible].filter((key): key is string => !!key))];
      if (action === "edit" && target) {
        requireProject(!uploads.length && !form.get("template"), "Add files from the Files section.",400);
        const positions = p.memberPositions || [];
        requireProject(keys.every(k => positions.includes(k)), "Choose current project members.",400);
        const checklist = parsed.data.checklist || [];
        const checked = checklist.flatMap((label,i)=>target.checked?.includes(target.checklist?.indexOf(label) ?? -1) ? [i] : []);
        const updated = {...target,...parsed.data,responsible:[...new Set(responsible)],checked};
        const milestones = p.milestones.map(m=>m===target ? updated : m);
        validatePlan({...p,milestones},positions,p);
        updated.checked = checked;
        return {fields:{milestones},milestoneId:target.id,description:"Edited " + updated.title,
          evidence:{before:target,after:updated},result:{milestoneId:target.id}};
      }
      const membership = await memberFields(p, keys, session);
      const id = randomUUID();
      const milestone = { ...parsed.data, id, responsible: [...new Set(responsible)], done: false,
        createdBy: user.name, createdAt: new Date().toISOString(), files: await storeFiles(project, { milestone: id }, uploads, session) };
      const milestones = [...p.milestones, milestone];
      requireProject(milestones.length <= 250, "The project has reached its milestone limit.", 400);
      validatePlan({ ...p, milestones }, membership.memberPositions, p, true);
      const templateId = form.get("template");
      if (templateId) {
        const template = [...starterTemplates(), ...(p.sectionTemplates || [])].find(t => t.id === templateId);
        requireProject(rights.manage && template, "Choose an available project template.");
        await Project.db.collection<MilestoneSpace & { _id:string }>("milestone_spaces").insertOne({
          _id: project + ":" + id, project, milestone: id, attachments: [], layout: template.layout,
          sections: freshSections(template.sections,randomUUID),
        }, { session });
      }
      return { fields: { ...membership, milestones }, milestoneId: id, description: "Created milestone · " + milestone.title,
        evidence: milestone, milestoneEvents: [id], result: { milestoneId: id } };
    }, 201);
  } catch (error) { return projectFailure(error); }
});
