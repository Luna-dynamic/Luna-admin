import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { queueProjectAssignments, sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { connectDB } from "@/lib/db";
import { departmentThemes, openProject, projectProgress, statuses } from "@/lib/projects";
import { sameRoster } from "@/lib/projectTeam";
import { canDeleteProject, canManageProjects, projectPeople, event, getProject, rightsFor, type StoredProject } from "@/lib/projectAccess";
import { candidates } from "@/lib/projectDirectory";
import { numberMilestones } from "@/lib/projects";
import { checkMilestoneRemoval, milestoneInput, validatePlan } from "@/lib/projectMilestones";
import { portfolio, projectDetail } from "@/lib/projectViews";
import { changeProject, deleteProject, requireProject, projectFailure, recordProjectAction, saveProjectMutation } from "@/lib/projectMutation";
import type { ClientSession } from "mongoose";
import User, { IUser } from "@/models/User";
import Project from "@/models/Project";
import Task from "@/models/Task";

type Request = NextRequest & { user: IUser };
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const memberKey = z.union([z.string().uuid(), id]);
const date = z.union([z.string().date(), z.literal("")]);
const schema = z.object({
  avatar: z.union([z.literal(""), z.string().max(100000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/)]).optional(),
  name: z.string().trim().min(1).max(150), description: z.string().trim().max(4000),
  category: z.string().trim().max(100), owner: id, members: z.array(id).max(1000),
  ownerPosition: z.string().uuid().optional(), memberPositions: z.array(memberKey).max(1000).optional(),
  leadPosition: z.union([memberKey, z.literal("")]).optional(),
  departments: z.array(z.object({
    id: z.string().uuid(), name: z.string().trim().min(1).max(100), members: z.array(memberKey).max(1000),
    theme: z.enum(Object.keys(departmentThemes) as [keyof typeof departmentThemes, ...(keyof typeof departmentThemes)[]]).optional(),
    roles: z.array(z.object({ key: memberKey, title: z.string().trim().min(1).max(120),
      responsibilities: z.string().trim().max(1500) })).max(1000).optional(),
  })).max(100).optional(),
  budget: z.number().min(0).max(1e12).optional(), budgetCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  start: date, end: date, objectives: z.string().trim().max(5000),
  milestones: z.array(milestoneInput).max(250),
  status: z.enum(statuses), progress: z.number().int().min(0).max(100),
  id: id.optional(), revision: z.number().int().nonnegative().optional(),
});
const fail = (message: string, status = 400) => NextResponse.json({ message }, { status });
async function list(request: Request) {
  await connectDB();
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json(await portfolio(request.user));
  const project = await getProject(request.user, id);
  return project ? NextResponse.json(await projectDetail(request.user, project)) : fail("Project unavailable.", 404);
}

async function save(request: Request) {
  const { user } = request;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Check " + parsed.error.issues[0].path.join(" · ") + " and try again.");
  const { id, revision, ownerPosition, memberPositions, departments, leadPosition, ...fields } = parsed.data;
  if (!canManageProjects(user)) return fail("Project manager access required.", 403);
  if (id && revision === undefined) return fail("Reload the project before saving.", 409);
  if (fields.start && fields.end && fields.start > fields.end) return fail("Completion must follow the start date.");
  if (fields.budget && !fields.budgetCurrency) return fail("Choose a budget currency.");
  if (new Set(fields.milestones.map(m => m.id)).size !== fields.milestones.length) return fail("Duplicate milestone.");
  if (!id && fields.status !== "Draft") return fail("Start with a draft. Submit the charter to move to execution.", 409);
  fields.members = [...new Set([fields.owner, ...fields.members])];

  async function prepare(session: ClientSession, existing?: StoredProject) {
    const rights = rightsFor(user, existing);
    requireProject(rights.manage && (!existing || openProject(existing)), "Project editing is unavailable.");
    requireProject(!existing || fields.status === existing.status, "Use the governance workflow to change status.", 409);
    requireProject(!existing?.decisions?.some(d => d.state === "Pending"), "Resolve pending decisions first.", 409);
    if (existing?.baseline) {
      const snapshots = [fields.name, fields.description, fields.category, fields.start, fields.end, fields.objectives,
        fields.budget, fields.budgetCurrency, fields.milestones, fields.owner, ownerPosition];
      const baseline = [existing.name, existing.description, existing.category, existing.start, existing.end,
        existing.objectives, existing.budget, existing.budgetCurrency, existing.milestones.map(m => milestoneInput.parse(m)), existing.owner, existing.ownerPosition];
      requireProject(JSON.stringify(snapshots) === JSON.stringify(baseline), "The charter is locked. Submit a change request.", 409);
    }
    if (existing?.ledger?.length || existing?.contract || existing?.capital || existing?.forecast) {
      requireProject(fields.budgetCurrency === existing.budgetCurrency, "The project currency is locked.", 409);
    }
    const added = fields.members.filter(m => !existing?.members.includes(m));
    const removed = existing?.members.filter(m => !fields.members.includes(m)) || [];
    const count = await User.countDocuments({ _id: { $in: added }, isEmailVerified: true, isActive: true }).session(session);
    requireProject(count === added.length, "Choose active, verified members.", 400);
    let membership: { memberPositions?: string[]; ownerPosition?: string; department?: string; workstreams?: StoredProject["workstreams"] } = {};
    let removedPositions: string[] = [];
    if (user.organization) {
      const positions = (await projectPeople(user, session)).filter(p => p.rank < 8);
      const retained = (await candidates(session, existing?.memberPositions || [])).staff;
      const select = (holder: string) => positions.find(p => p.holder === holder && existing?.memberPositions?.includes(p.id)) ??
        positions.find(p => p.holder === holder && p.id === user.organization!.selected) ??
        (positions.filter(p => p.holder === holder).length === 1 ? positions.find(p => p.holder === holder) : undefined);
      const owner = ownerPosition ? positions.find(p => p.id === ownerPosition && p.holder === fields.owner) : select(fields.owner);
      requireProject(owner, "Choose a permitted project owner.");
      // A metadata edit must not require replacing expired or legacy assignments.
      const unchanged = existing && existing.owner === fields.owner && existing.ownerPosition === owner.id &&
        existing.memberPositions?.includes(owner.id) && sameRoster(existing.members, fields.members) &&
        sameRoster(existing.memberPositions, memberPositions);
      const chosen = memberPositions ? [...new Set([owner.id, ...memberPositions])].map(id => positions.find(p => p.id === id) ||
        (existing?.memberPositions?.includes(id) ? retained.filter(p => p.positionId === id).map(p => ({ id, holder: p.id }))[0] : undefined))
        : fields.members.map(select);
      requireProject(unchanged || !chosen.some(p => !p) && fields.members.every(id => chosen.some(p => p?.holder === id)) &&
        chosen.every(p => fields.members.includes(p!.holder)), "Open Team and review the assigned members. Remove unavailable entries and select each member by their current position.", 400);
      const positionIds = unchanged ? existing.memberPositions! : chosen.map(p => p!.id);
      removedPositions = existing?.memberPositions?.filter(id => !positionIds.includes(id)) || [];
      membership = { ownerPosition: owner.id, memberPositions: positionIds, department: owner.department,
        workstreams: existing?.workstreams?.filter(w => positionIds.includes(w.position) && fields.milestones.some(m => m.id === w.milestone)) };
    }
    const positions = membership.memberPositions || fields.members;
    const owner = membership.ownerPosition || fields.owner;
    const chief = leadPosition ?? existing?.leadPosition;
    requireProject(!chief || positions.includes(chief) && chief !== owner, "Choose a project member other than the owner as Chief Specialist.");
    const teams = departments ?? existing?.departments?.map(d => ({
      ...d, members: d.members.filter(key => positions.includes(key) && key !== chief && key !== owner),
      roles: d.roles?.filter(role => positions.includes(role.key) && role.key !== chief && role.key !== owner),
    }));
    if (teams) {
      requireProject(new Set(teams.map(d => d.id)).size === teams.length &&
        new Set(teams.map(d => d.name.toLowerCase())).size === teams.length, "Give each department a unique name.", 400);
      for (const d of teams) {
        const members = new Set(d.members);
        requireProject(members.size === d.members.length &&
          d.members.every(key => positions.includes(key) && key !== chief && key !== owner),
          "Choose project members below the Chief Specialist for " + d.name + ".", 400);
        requireProject(new Set(d.roles?.map(r => r.key)).size === (d.roles?.length || 0) &&
          d.roles?.every(role => members.has(role.key)) !== false, "Specify one role per member in " + d.name + ".", 400);
      }
    }
    validatePlan(fields, membership.memberPositions || [], existing);
    for (const m of fields.milestones) {
      if (!existing?.milestones.some(old => old.id === m.id)) {
        m.createdBy = user.name;
        m.createdAt = new Date().toISOString();
      }
    }
    if (existing) {
      const excluded = existing.milestones.filter(m => !fields.milestones.some(n => n.id === m.id)).map(m => m.id);
      await checkMilestoneRemoval(existing,excluded,session);
      const active = await Task.exists({ pathwayId:String(existing._id), status:{$in:["pending","in_progress"]}, $or:[
        {positionId:{$in:removedPositions}}, {"assignedTo.userId":{$in:removed}},
      ] }).session(session);
      requireProject(!active, "Reassign open work before removing members or milestones.", 409);
    }
    fields.progress = projectProgress(fields);
    return { ...fields, ...membership, departments: teams, leadPosition: chief, assignments: existing?.assignments?.filter(a => !removedPositions.includes(a.key)) };
  }
  if (id) return changeProject(user, id, revision, async (existing, session) => {
    const update = await prepare(session, existing);
    return { fields: update, description: existing.baseline ? "Updated project membership" : "Edited project definition and budget",
      evidence: { before: { budget: existing.budget, currency: existing.budgetCurrency, members: existing.members }, after: update } };
  });
  const { connection } = await connectDB();
  try {
    const projectId = await connection.transaction(async session => {
      const data = await prepare(session);
      const [project] = await Project.create([{ ...data, ...numberMilestones({milestones:[]},data.milestones), phase: 1, activity: [event(user, "Created project draft")] }], { session });
      await recordProjectAction(session, user, String(project._id), 0, "Created project draft", data);
      await queueProjectAssignments(session, user, project.toObject() as StoredProject);
      return String(project._id);
    });
    after(() => sendProjectAssignments(projectId));
    return NextResponse.json({ id: projectId }, { status: 201 });
  } catch (error) { return projectFailure(error); }
}

export const GET = withAuth(list);
export const POST = withAuth(save);

const deletion = z.object({
  id, revision: z.number().int().nonnegative(), reason: z.string().trim().min(10).max(400),
  action: z.enum(["delete", "request"]),
}).strict();

export const DELETE = withAuth(async (request: Request) => {
  const { user } = request;
  if (!canDeleteProject(user)) return fail("Select a Founder / Owner or CEO position.", 403);
  const input = deletion.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail("Check the project and enter a reason of 10 to 400 characters.");
  const { id, revision, reason, action } = input.data;
  const { connection } = await connectDB();
  try {
    await connection.transaction(async session => {
      const project = await getProject(user, id, session);
      requireProject(project, "Project unavailable.", 404);
      requireProject((project.revision ?? 0) === revision, "The project changed. Reload and try again.", 409);
      const mode = rightsFor(user, project).deletion;
      requireProject(mode !== "pending", "Deletion is awaiting Super Admin review.", 409);
      if (action === "delete") {
        requireProject(mode === "direct", "Pending decisions require a Super Admin override.", 409);
        await deleteProject(session, user, project, reason);
      } else {
        const deletionRequest = { id: crypto.randomUUID(), actor: user.name, requester: String(user._id), reason };
        await saveProjectMutation(session, user, project, {
          fields: { deletionRequest }, description: "Requested project deletion", evidence: deletionRequest,
        });
      }
    });
    return NextResponse.json({ id, requested: action === "request" });
  } catch (error) { return projectFailure(error); }
});
