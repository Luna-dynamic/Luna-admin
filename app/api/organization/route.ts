import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { canReservePF, companyEmail } from "@/lib/staffNumber";
import { fullAdmin } from "@/lib/access";
import { inTerm, command, branchOf, canCreate, canDecide, type Organization, type Audit } from "@/lib/organization";
import { registrationSupervisor, awaitingAssignments, eligibleRegistration } from "@/lib/registrations";
import { organizationStore } from "@/lib/organizationStore";
import { applyCommand, establish, PolicyError } from "@/lib/positionWorkflow";
import User, { type IUser } from "@/models/User";
import Notification from "@/models/Notification";
import Task from "@/models/Task";
import Project from "@/models/Project";
import { recordProjectAction } from "@/lib/projectMutation";
import FinancialRecord from "@/models/FinancialRecord";
import type { ClientSession } from "mongoose";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const input = z.object({ revision: z.number().int().nonnegative(), action: command, registration: z.boolean().optional() }).strict();
const directory = () => User.find({ isActive: true, isEmailVerified: true })
  .select("name pfNumber email").sort({ name: 1 }).lean<IUser[]>();

async function preserveGuestAccess(user: IUser, event: Audit, session: ClientSession) {
  const position = event.after;
  if (position?.rank !== 8 || !["Partner", "Guest"].includes(position.projectRole || "")) return;
  const holder = position.holder;
  // A named guest grant belongs to this account. Move it to the new position without widening its scope.
  const projects = await Project.find({ shares: { $elemMatch: { holder, position: holder, role: "Guest" } } })
    .select("revision shares decisions").session(session).lean<import("@/lib/projectAccess").StoredProject[]>();
  for (const project of projects) {
    const id = String(project._id);
    const shares = project.shares!.map(s => s.holder === holder && s.position === holder && s.role === "Guest" ?
      { ...s, role: position.projectRole, position: position.id } : s);
    const decisions = project.decisions?.map(d => d.kind === "acceptance" && d.target === holder ? { ...d, target: position.id } : d);
    const description = "Transferred existing guest access to " + position.title;
    await Project.updateOne({ _id: project._id }, {
      $set: { shares, decisions }, $inc: { revision: 1 },
      $push: { activity: { at: new Date(), actor: user.name, description } },
    }, { session });
    await Project.db.collection("milestone_comments").updateMany({ project: id, guest: holder, guestPosition: holder },
      { $set: { guestPosition: position.id } }, { session });
    await Project.db.collection("project_updates").updateMany({ project: id, recipients: holder },
      { $set: { "recipients.$": position.id } }, { session });
    await Notification.updateMany({ "recipient.userId": holder, "metadata.project": id, "metadata.position": holder },
      { $set: { "metadata.position": position.id } }, { session });
    await recordProjectAction(session, user, id, (project.revision || 0) + 1, description, { holder, position: position.id });
  }
}

async function reconcileWork(user: IUser, state: Organization, event: Audit, person: IUser | undefined, session: ClientSession) {
  const positionId = event.position;
  const open = { positionId, status: { $in: ["pending", "in_progress"] } };
  const projects = { memberPositions: positionId, status: { $nin: ["Completed", "Archived"] } };
  if (event.action === "Deleted") {
    if (await Task.exists(open).session(session) || await Project.exists(projects).session(session) ||
        await FinancialRecord.exists({ positionId, status: { $in: ["draft", "pending", "approved"] } }).session(session)) {
      throw new PolicyError("Resolve open tasks, projects and financial records before removing this position.");
    }
    return;
  }
  if (event.action !== "Changed" || !person || !event.after || !event.before) return;
  if (event.before.department !== event.after.department || event.before.holder !== event.after.holder) {
    await Task.updateMany(open, { $set: {
      assignedTo: { userId: person._id, name: person.name, email: person.email, role: person.role },
      department: event.after.department,
    } }, { session });
  }
  if (event.before.holder === event.after.holder) return;
  const byPosition = new Map(state.positions.map(p => [p.id, p.holder]));
  for (const project of await Project.find(projects).session(session)) {
    const members = project.memberPositions.map((id: string) => byPosition.get(id) ?? (/^[0-9a-f]{24}$/i.test(id) ? id : undefined));
    if (members.some((id: string | undefined) => !id)) throw new PolicyError("Review project membership before this handover.");
    await recordProjectAction(session, user, String(project._id), project.revision + 1, "Position handover to " + person.name);
    await Project.updateOne({ _id: project._id }, {
      $set: { members: [...new Set(members)], ...(project.ownerPosition === positionId ? { owner: event.after.holder } : {}) },
      $inc: { revision: 1 },
      $push: { activity: { at: new Date(), actor: event.actor, description: "Position handover to " + person.name } },
    }, { session });
  }
  if (event.before.holder) {
    await User.updateOne({ _id: event.before.holder, activePosition: positionId }, { $set: { activePosition: "" } }, { session });
  }
}

async function list({ user, nextUrl }: Request) {
  const { company, history } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (fullAdmin(user) && (state || !canReservePF(user))) {
    return NextResponse.json({ status: state ? "active" : "pending", companyEmail });
  }
  if (!state) {
    if (!canReservePF(user)) return fail("The company account must register the founders first.");
    return NextResponse.json({ revision: 0, people: await directory() });
  }
  const actor = state.positions.find(p => p.id === user.organization?.selected && p.holder === String(user._id));
  if (!actor || user.organization?.mode !== "position") return fail("Select a company position.");
  const positions = branchOf(state.positions, actor);
  const visible = new Set(positions.map(p => p.id));
  const pending = state.pending.filter(r => visible.has(r.target) || r.initiatedBy === actor.id ||
    r.routes.flat().includes(actor.id) || canDecide(actor, r, state.positions));
  const holders = new Set(positions.map(p => p.holder));
  for (const r of pending) if (r.after) holders.add(r.after.holder);
  const directReports = positions.filter(p => p.parent === actor.id);
  const reviewers = new Set(pending.flatMap(r => [r.initiatedBy, ...r.routes.flat(), ...r.approved]));
  const supervisors = state.positions.filter(p => reviewers.has(p.id) || p.id === actor.parent ||
    (p.holder && directReports.some(t => canCreate(p, t.rank))));
  for (const p of supervisors) holders.add(p.holder);
  const people = await directory();
  const page = Math.max(1, Math.min(10000, Number.parseInt(nextUrl.searchParams.get("page") || "1") || 1));
  const search = (nextUrl.searchParams.get("search") || "").trim().slice(0, 100);
  const filter = search ? { subject: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } } : {};
  const audit = await history.find({ ...filter, $or: [
    { position: { $in: [...visible] } }, { request: { $in: pending.map(r => r.id) } },
    { actorId: actor.id }, { recipient: actor.id },
  ] }).sort({ _id: -1 }).skip((page - 1) * 50).limit(51).toArray();
  return NextResponse.json({
    reporting: positions.filter(p => inTerm(p) && people.some(person => String(person._id) === p.holder) &&
      !state.pending.some(r => r.target === p.id && r.kind === "delete")).map(p => p.id),
    revision: state.revision, actor, positions, pending, audit: audit.slice(0, 50), more: audit.length > 50,
    people: people.filter(p => actor.rank < 7 || holders.has(String(p._id))).map(p => ({
      _id: p._id, name: p.name, pfNumber: p.pfNumber,
      ...(actor.rank === 0 ? { email: p.email } : {}),
    })),
    supervisors: supervisors.map(p => ({ id: p.id, rank: p.rank, title: p.title, department: p.department, holder: p.holder })),
    decisions: pending.filter(r => canDecide(actor, r, state.positions)).map(r => r.id),
  });
}

async function update(request: Request) {
  const { user } = request;
  const result = input.safeParse(await request.json().catch(() => null));
  if (!result.success) return fail("Check all position details, dates and the reason.", 400);
  const { action, revision } = result.data;
  const { company, connection, history } = await organizationStore();
  try {
    await connection.transaction(async session => {
      const current = await company.findOne({ _id: "company" }, { session });
      if ((current?.revision ?? 0) !== revision) throw new PolicyError("The structure changed. Reload and review it again.");
      let state: Organization;
      let audit: Audit[];
      if (action.action === "setup") {
        if (current || !canReservePF(user)) throw new PolicyError("Only the company account can register the founders once.");
        ({ state, audit } = establish(action.founders, String(user._id)));
      } else {
        const actor = current?.positions.find(p => p.id === user.organization?.selected && p.holder === String(user._id));
        if (!current || !actor || !inTerm(actor)) throw new PolicyError("Select an active position.");
        let supervisor;
        if (result.data.registration) {
          if (action.action !== "create" || !action.details.holder) throw new PolicyError("Choose a position for this registration.");
          supervisor = registrationSupervisor(current, user, action);
          if (!supervisor) throw new PolicyError("Check the registration and choose an eligible supervisor in your reporting line.");
          const person = await User.exists({ _id: action.details.holder, ...eligibleRegistration }).session(session);
          if (!person) throw new PolicyError("Select an active, verified registration.");
          const active = await User.exists({ _id: supervisor.holder, isActive: true, isEmailVerified: true }).session(session);
          if (!active) throw new PolicyError("The selected supervisor is unavailable. Refresh the list.");
        }
        state = { revision: current.revision, positions: current.positions, pending: current.pending };
        const accounts = action.action === "create" && action.rank >= 2 && action.rank <= 7
          ? await User.find({ _id: { $in: current.positions.map(p => p.holder).filter(Boolean) },
              isActive: true, isEmailVerified: true }).select("_id").session(session).lean()
          : [];
        audit = applyCommand(state, actor, action, supervisor, new Set(accounts.map(p => String(p._id))));
        state.revision++;
        if (current.registrations?.length) {
          const assigned = awaitingAssignments(state);
          state.registrations = current.registrations.filter(r => !assigned.has(r.holder));
        }
        const addedPosition = audit.some(event => (event.action === "Created" || event.action === "Changed") &&
          event.after?.holder === actor.holder && event.before?.holder !== actor.holder);
        if (addedPosition && user.organization?.choices.length === 1) {
          // A single position is selected implicitly. Keep it selected when adding a second one.
          const selection = await User.updateOne(
            { _id: user._id, sessionVersion: user.sessionVersion, activePosition: user.activePosition || { $in: ["", null] } },
            { $set: { activePosition: actor.id } }, { session },
          );
          if (!selection.matchedCount) throw new PolicyError("Your active position changed. Refresh and try again.");
        }
      }

      const ids = new Set(audit.flatMap(event => [event.before?.holder, event.after?.holder]).filter(Boolean));
      const recipients = audit.filter(event => event.action === "Notification");
      for (const event of recipients) ids.add(state.positions.find(p => p.id === event.recipient)?.holder);
      const users = await User.find({ _id: { $in: [...ids].filter(Boolean) } }).select("name email role isActive isEmailVerified")
        .session(session).lean<IUser[]>();
      const people = new Map(users.map(p => [String(p._id), p]));
      for (const event of audit) {
        if (!event.after?.holder || event.action === "Rejected") continue;
        const holder = people.get(event.after.holder);
        if (!holder?.isActive || !holder.isEmailVerified) throw new PolicyError("Choose an active, verified account.");
      }
      for (const event of audit) {
        if (event.after?.holder && (event.action === "Created" || (event.action === "Changed" && !event.before?.holder))) {
          await preserveGuestAccess(user, event, session);
        }
        if (event.action === "Changed" || event.action === "Deleted") {
          await reconcileWork(user, state, event, people.get(event.after?.holder || ""), session);
        }
      }
      if (current) {
        const saved = await company.updateOne({ _id: "company", revision }, { $set: state }, { session });
        if (!saved.modifiedCount) throw new PolicyError("The structure changed. Reload and try again.");
      } else {
        await company.insertOne({ _id: "company", ...state }, { session });
      }
      await history.insertMany(audit, { session });
      if (recipients.length) {
        await Notification.insertMany(recipients.map(event => {
          const position = state.positions.find(p => p.id === event.recipient)!;
          const person = people.get(position.holder)!;
          return {
            type: "role_changed", title: "Company structure", message: event.message,
            recipient: { userId: person._id, name: person.name, email: person.email },
            actor: { userId: user._id, name: user.name, email: user.email },
            priority: "high", actionUrl: "/dashboard/organization",
            metadata: { position: position.id, request: event.request },
          };
        }), { session });
      }
    });
    return NextResponse.json({ message: result.data.registration ? "Registration approved and supervisor assigned." : "Saved." });
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message, 409);
    if ((error as { code?: number }).code === 11000) return fail("The structure changed. Reload and try again.", 409);
    console.error("Organization update failed");
    return fail("Unable to save the company structure.", 500);
  }
}

export const GET = withAuth(list);
export const POST = withAuth(update);
