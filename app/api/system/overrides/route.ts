import { isDeepStrictEqual } from "node:util";
import { sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { NextRequest, NextResponse, after } from "next/server";
import type { ClientSession } from "mongoose";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { organizationQueue, projectQueue, overrideInput, type Override, type Review } from "@/lib/approvalQueue";
import { overrideAccess } from "@/lib/overridePolicy";
import { PolicyError, validatePosition, checkRemoval } from "@/lib/positionWorkflow";
import { removalWork, transferRemovalWork } from "@/lib/positionRemoval";
import { reconcileWork } from "@/lib/reconcileWork";
import { reviewRegistrationProject } from "@/lib/registrationProjects";
import { pendingOrganization, pendingProject, assignmentRows, type Waiting } from "@/lib/pendingReviews";
import { officers } from "@/lib/registrationStore";
import { canCreate, type Organization } from "@/lib/organization";
import type { Personnel } from "@/lib/people";
import Partner from "@/models/Partner";
import FinancialRecord, { type IFinancialRecord } from "@/models/FinancialRecord";
import { eligibleRegistration, awaitingAssignments, reportingVP } from "@/lib/registrations";
import { govern } from "@/lib/projectGovernance";
import { deleteProject, ProjectError, requireProject, saveProjectMutation } from "@/lib/projectMutation";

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

async function applicantsFor(state: Organization, session?: ClientSession, holder?: string) {
  return User.find({ ...eligibleRegistration, _id: { $nin: [...awaitingAssignments(state)], ...(holder && { $eq: holder }) } })
    .select("name email profileComplete").sort({ createdAt: -1 }).session(session || null).lean<IUser[]>();
}

function personnelReview(record: Personnel, name: string): Review {
  return { kind: "personnel", id: record.holder, revision: record.revision, title: name, context: "People directory",
    action: "Approve personnel update", reject: true, details: [
      "Location: " + (record.location || "-") + " -> " + (record.proposal?.location || "-"),
      "Extension: " + (record.extension || "-") + " -> " + (record.proposal?.extension || "-"),
    ].join("\n") };
}

const financeFields = "title type currency amount submittedBy creatorName description notes category project documentNumber status updatedAt";
function financeReview(record: IFinancialRecord, me: string): Review | string {
  const submitter = record.submittedBy;
  if (!submitter || !record.updatedAt) return "The submitter or last update is missing. Check the original financial record.";
  if (String(submitter._id ?? submitter) === me) return "Another Super Admin must review your financial record.";
  if (record.status !== "pending" || !Number.isFinite(record.amount) || record.amount <= 0) return "Check the record status and amount.";
  const amount = record.currency + " " + record.amount;
  return { kind: "finance", id: String(record._id), revision: new Date(record.updatedAt).getTime(),
    title: record.title, context: record.type + " / " + amount, action: "Approve " + amount, reject: true,
    details: [record.documentNumber, record.category, record.creatorName || (typeof submitter === "object" && "name" in submitter && submitter.name),
      record.description, record.notes, "Approval does not record or issue a payment."].filter(Boolean).join("\n") };
}

async function financeOverride(user: IUser, input: Override, session: ClientSession) {
  requireProject(/^[a-f0-9]{24}$/.test(input.id), stale, 409);
  const filter = { _id: input.id, status: "pending", updatedAt: new Date(input.revision) };
  const record = await FinancialRecord.findOne(filter).select(financeFields).session(session).lean<IFinancialRecord>();
  requireProject(record, stale, 409);
  const review = financeReview(record, String(user._id));
  if (typeof review === "string") throw new ProjectError(review, 409);
  const row = selected([review], input);
  if (record.project) {
    requireProject(/^[a-f0-9]{24}$/i.test(record.project) && await Project.exists({ _id: record.project,
      status: { $nin: ["On Hold", "Completed", "Archived"] } }).session(session), "The project is closed or unavailable.", 409);
  }
  const now = new Date();
  const saved = await FinancialRecord.updateOne({ ...filter, submittedBy: { $ne: user._id }, amount: record.amount, currency: record.currency },
    { $set: { status: input.approve ? "approved" : "rejected", reviewerName: user.name + " (Super Admin override)", reviewedAt: now,
      ...(input.approve && { approvedBy: user._id, dateApproved: now }) } }, { session, runValidators: true });
  requireProject(saved.modifiedCount, stale, 409);
  return row;
}

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  if (!overrideAccess(user)) return fail(forbidden);
  const { company, connection } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  const me = String(user._id);
  const rows: Review[] = [];
  const waiting: Waiting[] = [];
  let choices: ReturnType<typeof assignmentRows>["choices"] = [];
  if (state) {
    const [org, applicants, { positions }] = await Promise.all([organizationQueue(state, me), applicantsFor(state), officers(state)]);
    const names = new Map(org.people.map(p => [String(p._id), p.name]));
    const assignment = assignmentRows(state, me, applicants, positions, names);
    choices = assignment.choices;
    rows.push(...org.rows, ...assignment.rows);
    if (nextUrl?.searchParams.get("inbox") !== "1") {
      for (const row of org.rows.filter(r => r.deletion)) {
        const target = state.pending.find(r => r.id === row.id)!.before!;
        const work = await removalWork(state, target);
        row.removal = {
          projects: work.projects.map(p => p.name), tasks: work.tasks.map(t => t.title), blocker: work.blocker,
          choices: work.choices.map(p => ({ id: p.id, label: work.users.get(p.holder)!.name + " / " + p.title + " / " + p.department })),
        };
      }
    }
    // Keep a single entry per applicant, even without a VP or HR reviewer.
    const listed = new Set(rows.filter(r => r.kind === "assign" || r.kind === "registration").map(r => r.id));
    const cases = new Map(state.registrations?.map(r => [r.holder, r]));
    for (const person of applicants) {
      const id = String(person._id);
      const item = cases.get(id);
      if (id === me || listed.has(id) || item?.request?.kind === "declined" || !choices.length) continue;
      rows.push({ kind: "registration", id, revision: state.revision, title: person.name, finishOnly: true,
        context: item?.title || "Registration", action: "Complete registration",
        details: [item?.department, item?.request?.message, !person.profileComplete && "Profile incomplete"].filter(Boolean).join("\n") });
    }
    waiting.push(...pendingOrganization(state, me, rows, applicants, positions, names));
  }
  const [funds, partners, personnel] = await Promise.all([
    FinancialRecord.find({ status: "pending" }).select(financeFields).lean<IFinancialRecord[]>(),
    Partner.find({ status: { $in: ["pending", "reviewing"] } }).select("companyName status").lean<Array<{_id:string; companyName:string; status:string}>>(),
    connection.db!.collection<Personnel>("personnel").find({ "proposal.by": { $exists: true } }).toArray(),
  ]);
  for (const f of funds) {
    const review = financeReview(f, me);
    if (typeof review === "string") waiting.push({ category:"Finance", id:String(f._id), title:f.title,
      context:[f.type, f.currency, f.amount].join(" "), next:review });
    else rows.push(review);
  }
  for (const item of partners) waiting.push({ category:"Partner", id:String(item._id), title:item.companyName, context:item.status,
    next:"Review this application in Partners using an authorized position." });
  if (personnel.length) {
    const accounts = await User.find({ _id: { $in: personnel.map(r => r.holder) } }).select("name").lean<IUser[]>();
    for (const record of personnel) {
      const person = accounts.find(u => String(u._id) === record.holder);
      if (person && record.holder !== me && record.proposal?.by !== me) rows.push(personnelReview(record, person.name));
      else waiting.push({category:"Personnel",id:record.holder,title:person?.name || "Personnel update",context:"People directory",
        next:"An independent HR leader must review the proposal."});
    }
  }
  const tasks = await Task.find({ ...completed, pathwayId: { $exists: true } })
    .select("pathwayId title description status assignedTo milestoneId technicalApproval confirmed peerReview")
    .lean<(ProjectTask & { pathwayId: string })[]>();
  const groups = new Map<string, ProjectTask[]>();
  for (const task of tasks) {
    if (!/^[a-f0-9]{24}$/.test(task.pathwayId)) continue;
    if (!groups.has(task.pathwayId)) groups.set(task.pathwayId, []);
    groups.get(task.pathwayId)!.push(task);
  }
  const projects = await Project.find({ $or: [{ deletionRequest: { $ne: null } }, { "decisions.state": "Pending" }, { _id: { $in: [...groups.keys()] } }] })
    .select("name status phase revision decisions milestones budget deletionRequest").lean<StoredProject[]>();
  for (const p of projects) {
    const tasks = groups.get(String(p._id)) || [];
    const actionable = projectQueue(p, tasks, me);
    rows.push(...actionable);
    waiting.push(...pendingProject(p, tasks, actionable, me));
    groups.delete(String(p._id));
  }
  for (const tasks of groups.values()) for (const task of tasks) waiting.push({
    category: "Task", id: String(task._id), title: task.title, context: "Completed task", next: "The linked project is unavailable.",
  });
  if (nextUrl?.searchParams.get("inbox") === "1") {
    const recent = await connection.db!.collection(historyName).find({ by: me },
      { projection: { _id: 0, title: 1, action: 1, at: 1 } }).sort({ at: -1 }).limit(10).toArray();
    return NextResponse.json({ recent, reviews: rows.map(row => ({
      title: row.title, action: row.action, context: row.context,
      href: "/dashboard/system/overrides?item=" + encodeURIComponent(row.id),
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const history = await connection.db!.collection(historyName).find({}, { projection: { _id: 0 } })
    .sort({ at: -1 }).limit(20).toArray();
  return NextResponse.json({ rows, waiting, choices, history, departmentNames: [...new Set(state?.positions.map(p => p.department))] }, { headers: { "Cache-Control": "private, no-store" } });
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
  if (input.kind === "projectDeletion") {
    if (input.approve) await deleteProject(session, user, p, input.reason);
    else await saveProjectMutation(session, user, p, { fields: { deletionRequest: null },
      description: "Super Admin rejected project deletion", evidence: input });
  } else if (input.kind === "decision") {
    const mutation = await govern(user, p, session, { action: "decide", id: input.id, approve: input.approve, note }, true);
    await saveProjectMutation(session, user, p, { ...mutation, description: "Super Admin override - " + mutation.description });
  } else {
    const key = input.kind === "technical" ? "technicalApproval" : "confirmed";
    const result = await Task.updateOne({ ...completed, _id: input.id, pathwayId: input.project },
      { $set: { [key]: user.name + " (Super Admin override)" },
        $push: { logs: { actor: user.name, at: new Date(), message: note } } }, { session });
    requireProject(result.modifiedCount, stale, 409);
    await saveProjectMutation(session, user, p, { milestoneId: tasks[0]?.milestoneId, description: "Super Admin override - " + row.action + " - " + row.title, evidence: input });
  }
  return row;
}

async function organizationOverride(user: IUser, input: Override, session: ClientSession) {
  const { company, history } = await organizationStore();
  const state = await company.findOne({ _id: "company", revision: input.revision }, { session });
  requireProject(state, stale, 409);
  const me = String(user._id);
  const { rows, people, recipients } = await organizationQueue(state, me, session);
  const assignment = input.kind === "assign" ? input.assignment : undefined;
  const staff = assignment ? (await officers(state, session)).positions : [];
  if (assignment) {
    requireProject(/^[a-f0-9]{24}$/.test(input.id), stale, 409);
    const applicants = await applicantsFor(state, session, input.id);
    const available = assignmentRows(state, me, applicants, staff, new Map());
    rows.push(...available.rows);
    if (!people.some(p => String(p._id) === input.id)) people.push(...applicants);
  }
  const row = selected(rows, input);
  const at = new Date().toISOString();
  const action = input.approve ? row.action : "Rejected " + input.kind;
  const event: Audit = { at, by: me, actor: "Super Admin - " + user.name, actorId: "system", reason: input.reason,
    action: "Super Admin override - " + action, subject: row.title, request: input.id, position: input.id };
  let fields: object;
  let removedPosition: string | undefined;
  if (assignment) {
    const supervisor = staff.find(p => p.id === assignment.supervisor && p.rank > 0 && canCreate(p, assignment.rank));
    requireProject(supervisor, "Choose an eligible active supervisor.", 409);
    const direct = reportingVP(staff, supervisor);
    const vp = direct || staff.find(p => p.id === assignment.vicePresident && p.rank === 3 && p.holder !== supervisor.holder);
    requireProject(vp && (!assignment.vicePresident || assignment.vicePresident === vp.id), "Select an independent reviewing VP.", 409);
    const previous = state.registrations?.find(r => r.holder === input.id);
    requireProject(previous?.stage !== "supervisor" || previous.supervisor !== supervisor.id, "Choose a different supervisor.", 409);
    const registrations = (state.registrations || []).filter(r => r.holder !== input.id);
    registrations.push({ holder: input.id, stage: "supervisor", at, requestedBy: me, supervisor: supervisor.id,
      supervisorHolder: supervisor.holder, rank: assignment.rank, department: assignment.department,
      vicePresident: vp.id, vpHolder: vp.holder, designatedVP: !direct,
      title: previous?.title, responses: previous?.responses, supervision: previous?.supervision });
    event.position = supervisor.id;
    event.message = supervisor.title + " / " + assignment.department;
    recipients.set(input.id, [input.id, supervisor.holder]);
    fields = { registrations };
  } else if (input.kind === "position") {
    const r = state.pending.find(r => r.id === input.id)!;
    const before = r.before!, next = r.after!;
    requireProject(!input.replacement || r.kind === "delete", stale, 409);
    event.position = r.target;
    event.before = before;
    event.after = next;
    state.pending = state.pending.filter(item => item !== r);
    if (input.approve) {
      requireProject(isDeepStrictEqual(state.positions.find(p => p.id === r.target), before), stale, 409);
      if (r.kind === "delete") {
        checkRemoval(state, before);
        requireProject(!state.registrations?.some(reg => reg.supervisor === before.id || reg.vicePresident === before.id),
          "Reassign registrations linked to this position first.", 409);
        if (input.replacement) {
          await transferRemovalWork(session, user, state, before, input.replacement);
          event.message = "Work transferred to position " + input.replacement;
        }
        await reconcileWork(user, state, { ...event, action: "Deleted" }, undefined, session);
        removedPosition = r.target;
      } else {
        validatePosition(state.positions, next);
        const holder = people.find(p => String(p._id) === next.holder);
        requireProject(!next.holder || holder, "The holder must be active and verified.", 409);
        state.positions = state.positions.map(p => p.id === r.target ? next : p);
        await reconcileWork(user, state, { ...event, action: "Changed" }, holder, session);
      }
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
    if (!item.vicePresident) {
      const vp = reportingVP((await officers(state, session)).positions, supervisor);
      requireProject(vp, stale, 409);
      item.vicePresident = vp.id;
      item.vpHolder = vp.holder;
    }
    event.position = supervisor.id;
    item.stage = "hr";
    fields = { registrations: state.registrations };
  }
  const filter = { _id: "company", revision: input.revision };
  if (removedPosition) {
    const updated = await company.findOneAndUpdate(
      { ...filter, "positions.id": removedPosition, "pending.id": input.id },
      { $inc: { revision: 1 }, $pull: { positions: { id: removedPosition }, pending: { id: input.id } } },
      { session, returnDocument: "after", projection: { "positions.id": 1, "pending.id": 1 } },
    );
    requireProject(updated && !updated.positions.some(p => p.id === removedPosition) &&
      !updated.pending.some(r => r.id === input.id), "Position removal could not be verified. Refresh the queue.", 409);
  } else {
    const result = await company.updateOne(filter, { $inc: { revision: 1 }, $set: fields }, { session });
    requireProject(result.modifiedCount, stale, 409);
  }
  await history.insertOne(event, { session });
  const notices = people.filter(person => recipients.get(input.id)?.includes(String(person._id))).map(person => ({
    ...(input.kind === "position" && input.approve && event.after && event.after.holder === String(person._id) &&
      (event.before?.holder !== event.after.holder || event.before?.title !== event.after.title) && {
        metadata: { position: event.position, appointmentMail: true, appointmentTitle: event.after.title, emailStatus: "pending" },
      }),
    type: "role_changed", title: "Super Admin override", message: action + " - " + row.title,
    recipient: { userId: person._id, name: person.name, email: person.email },
    actor: { userId: user._id, name: user.name, email: user.email },
    ...(assignment && String(person._id) === state.positions.find(p => p.id === event.position)?.holder && { metadata: { position: event.position } }),
    priority: "high", actionUrl: input.kind === "handover" || String(person._id) === input.id ? "/dashboard/position" : assignment ? "/dashboard/organization?tab=Registrations&holder=" + input.id : "/dashboard/organization",
  }));
  if (notices.length) await Notification.insertMany(notices, { session });
  return row;
}

async function personnelOverride(user: IUser, input: Override, session: ClientSession) {
  const { connection, history } = await organizationStore();
  const collection = connection.db!.collection<Personnel>("personnel");
  const filter = { holder: input.id, revision: input.revision };
  const current = await collection.findOne(filter, { session });
  const me = String(user._id);
  requireProject(current?.proposal?.by && current.proposal.by !== me && current.holder !== me, stale, 409);
  const person = await User.findById(input.id).select("name").session(session);
  requireProject(person, stale, 409);
  const row = selected([personnelReview(current, person.name)], input);
  const { location, extension } = current.proposal;
  const saved = await collection.updateOne(filter, { $inc: { revision: 1 }, $unset: { proposal: "" },
    ...(input.approve && { $set: { location, extension } }) }, { session });
  requireProject(saved.modifiedCount, stale, 409);
  await history.insertOne({ at:new Date().toISOString(), by:me, actor:user.name, position:"system", subject:person.name,
    recipient:input.id, reason:input.reason, action:input.approve ? "Personnel override approved" : "Personnel override rejected" }, { session });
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
    const result = await connection.transaction(async session => {
      const row = await (input.kind === "finance" ? financeOverride : input.project ? projectOverride : input.kind === "personnel" ? personnelOverride : organizationOverride)(user, input, session);
      await connection.db!.collection(historyName).insertOne({ ...input, at: new Date(), by: String(user._id),
        actor: user.name, title: row.title, context: row.context, action: input.approve ? row.action : "Rejected " + input.kind }, { session });
      return row;
    });

    if (input.kind === "position" && input.approve && (!result.deletion || input.replacement)) after(() => sendProjectAssignments());
    if (input.kind === "position" && input.approve && result.deletion) {
      return NextResponse.json({ message: result.title + " was removed from Company structure. " +
        (input.replacement ? "Open work was transferred. " : "") + "The user account remains." });
    }

    return NextResponse.json({ message: "Override recorded." });
  } catch (error) {
    if (error instanceof ProjectError) return fail(error.message, error.status);
    if (error instanceof PolicyError) return fail(error.message, 409);
    return fail("Unable to save the override. Refresh and check the request.", 500);
  }
}, access);
