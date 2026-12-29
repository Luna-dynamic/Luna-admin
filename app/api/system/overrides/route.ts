import { NextRequest, NextResponse } from "next/server";
import type { ClientSession } from "mongoose";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { organizationQueue, projectQueue, overrideInput, type Override, type Review } from "@/lib/approvalQueue";
import { overrideAccess } from "@/lib/overridePolicy";
import { PolicyError, validatePosition } from "@/lib/positionWorkflow";
import { reconcileWork } from "@/lib/reconcileWork";
import { reviewRegistrationProject } from "@/lib/registrationProjects";
import { eligibleRegistration } from "@/lib/registrations";
import { govern } from "@/lib/projectGovernance";
import { ProjectError, requireProject, saveProjectMutation } from "@/lib/projectMutation";

import type { Audit } from "@/lib/organization";
import type { StoredProject } from "@/lib/projectAccess";
import type { ProjectTask } from "@/lib/projects";
import Notification from "@/models/Notification";
import Project from "@/models/Project";
import Task from "@/models/Task";
import User, { type IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const access = { roles: ["super_admin"] };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const stale = "This request changed or is no longer eligible. Refresh the queue.";
const forbidden = "Select Super Admin system access.";
const completed = { status: "completed", confirmed: { $in: [null, ""] } };
const historyName = "system_approval_overrides";

export const GET = withAuth(async ({ user }: Request) => {
  if (!overrideAccess(user)) return fail(forbidden);
  const { company, connection } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  const me = String(user._id);
  const rows = state ? (await organizationQueue(state, me)).rows : [];
  const tasks = await Task.find({ ...completed, pathwayId: { $exists: true } })
    .select("pathwayId title description status assignedTo milestoneId technicalApproval confirmed peerReview")
    .lean<(ProjectTask & { pathwayId: string })[]>();
  const groups = new Map<string, ProjectTask[]>();
  for (const task of tasks) {
    if (!/^[a-f0-9]{24}$/.test(task.pathwayId)) continue;
    if (!groups.has(task.pathwayId)) groups.set(task.pathwayId, []);
    groups.get(task.pathwayId)!.push(task);
  }
  const projects = await Project.find({ $or: [{ "decisions.state": "Pending" }, { _id: { $in: [...groups.keys()] } }] })
    .select("name status phase revision decisions milestones budget").lean<StoredProject[]>();
  for (const p of projects) rows.push(...projectQueue(p, groups.get(String(p._id)) || [], me));
  const history = await connection.db!.collection(historyName).find({}, { projection: { _id: 0 } })
    .sort({ at: -1 }).limit(20).toArray();
  return NextResponse.json({ rows, history }, { headers: { "Cache-Control": "private, no-store" } });
}, access);

function selected(rows: Review[], input: Override) {
  const row = rows.find(r => r.kind === input.kind && r.id === input.id && r.project === input.project &&
    input.revision === r.revision && (input.approve || r.reject));
  requireProject(row, stale, 409);
  return row;
}

async function projectOverride(user: IUser, input: Override, session: ClientSession) {
  const p = await Project.findById(input.project).session(session).lean<StoredProject>();
  requireProject(p && (p.revision ?? 0) === input.revision, stale, 409);
  const tasks = input.kind !== "decision" && /^[a-f0-9]{24}$/.test(input.id)
    ? await Task.find({ ...completed, _id: input.id, pathwayId: input.project }).session(session).lean<ProjectTask[]>() : [];
  const row = selected(projectQueue(p, tasks, String(user._id)), input);
  const note = "Super Admin override - " + input.reason;
  if (input.kind === "decision") {
    const mutation = await govern(user, p, session, { action: "decide", id: input.id, approve: input.approve, note }, true);
    await saveProjectMutation(session, user, p, { ...mutation, description: "Super Admin override - " + mutation.description });
  } else {
    const key = input.kind === "technical" ? "technicalApproval" : "confirmed";
    const result = await Task.updateOne({ ...completed, _id: input.id, pathwayId: input.project },
      { $set: { [key]: user.name + " (Super Admin override)" },
        $push: { logs: { actor: user.name, at: new Date(), message: note } } }, { session });
    requireProject(result.modifiedCount, stale, 409);
    await saveProjectMutation(session, user, p, { description: "Super Admin override - " + row.action + " - " + row.title, evidence: input });
  }
  return row;
}

async function organizationOverride(user: IUser, input: Override, session: ClientSession) {
  const { company, history } = await organizationStore();
  const state = await company.findOne({ _id: "company", revision: input.revision }, { session });
  requireProject(state, stale, 409);
  const me = String(user._id);
  const { rows, people, recipients } = await organizationQueue(state, me, session);
  const row = selected(rows, input);
  const at = new Date().toISOString();
  const action = input.approve ? row.action : "Rejected " + input.kind;
  const event: Audit = { at, by: me, actor: "Super Admin - " + user.name, actorId: "system", reason: input.reason,
    action: "Super Admin override - " + action, subject: row.title, request: input.id, position: input.id };
  let fields: object;
  if (input.kind === "position") {
    const r = state.pending.find(r => r.id === input.id)!;
    const before = r.before!, next = r.after!;
    event.position = r.target;
    event.before = before;
    event.after = next;
    state.pending = state.pending.filter(item => item !== r);
    if (input.approve) {
      requireProject(JSON.stringify(state.positions.find(p => p.id === r.target)) === JSON.stringify(before), stale, 409);
      validatePosition(state.positions, next);
      const holder = people.find(p => String(p._id) === next.holder);
      requireProject(!next.holder || holder, "The holder must be active and verified.", 409);
      state.positions = state.positions.map(p => p.id === r.target ? next : p);
      await reconcileWork(user, state, { ...event, action: "Changed" }, holder, session);
    }
    fields = { pending: state.pending, positions: state.positions };
  } else if (input.kind === "handover") {
    const item = state.handovers!.find(h => h.id === input.id)!;
    event.position = item.target;
    if (input.approve) item.approvals.push({ at, by: me, position: "system", systemOverride: true });
    else state.handovers = state.handovers!.filter(h => h !== item);
    fields = { handovers: state.handovers };
  } else {
    const item = state.registrations!.find(r => r.holder === input.id)!;
    requireProject(await User.exists({ ...eligibleRegistration, _id: item.holder }).session(session), stale, 409);
    const supervisor = state.positions.find(p => p.id === item.supervisor)!;
    if (item.project) {
      const { placement } = await reviewRegistrationProject(supervisor, state.positions, item.project, session);
      requireProject(placement.name === item.project.name && placement.departmentName === item.project.departmentName, stale, 409);
    }
    event.position = supervisor.id;
    item.stage = "hr";
    fields = { registrations: state.registrations };
  }
  const result = await company.updateOne({ _id: "company", revision: input.revision }, { $inc: { revision: 1 }, $set: fields }, { session });
  requireProject(result.modifiedCount, stale, 409);
  await history.insertOne(event, { session });
  const notices = people.filter(person => recipients.get(input.id)?.includes(String(person._id))).map(person => ({
    type: "role_changed", title: "Super Admin override", message: action + " - " + row.title,
    recipient: { userId: person._id, name: person.name, email: person.email },
    actor: { userId: user._id, name: user.name, email: user.email },
    priority: "high", actionUrl: input.kind === "handover" || String(person._id) === input.id ? "/dashboard/position" : "/dashboard/organization",
  }));
  if (notices.length) await Notification.insertMany(notices, { session });
  return row;
}

export const POST = withAuth(async (request: Request) => {
  const user = request.user;
  if (!overrideAccess(user)) return fail(forbidden);
  const parsed = overrideInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Select a pending request and enter a reason of 10 to 400 characters.", 400);
  const input = parsed.data;
  const { connection } = await organizationStore();
  try {
    await connection.transaction(async session => {
      const row = await (input.project ? projectOverride : organizationOverride)(user, input, session);
      await connection.db!.collection(historyName).insertOne({ ...input, at: new Date(), by: String(user._id),
        actor: user.name, title: row.title, context: row.context, action: input.approve ? row.action : "Rejected " + input.kind }, { session });
    });

    return NextResponse.json({ message: "Override recorded." });
  } catch (error) {
    if (error instanceof ProjectError) return fail(error.message, error.status);
    if (error instanceof PolicyError) return fail(error.message, 409);
    return fail("Unable to save the override. Refresh and check the request.", 500);
  }
}, access);
