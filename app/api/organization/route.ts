import { NextRequest, NextResponse, after } from "next/server";
import { sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { canReservePF, companyEmail } from "@/lib/staffNumber";
import { fullAdmin } from "@/lib/access";
import { inTerm, command, branchOf, canCreate, canDecide, type Organization, type Audit } from "@/lib/organization";
import { awaitingAssignments } from "@/lib/registrations";
import { organizationStore } from "@/lib/organizationStore";
import { applyCommand, establish, PolicyError } from "@/lib/positionWorkflow";
import User, { type IUser } from "@/models/User";
import Notification from "@/models/Notification";
import { canStart } from "@/lib/handovers";
import { reconcileWork } from "@/lib/reconcileWork";
import { preserveGuestAccess } from "@/lib/preserveGuestAccess";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const input = z.object({ revision: z.number().int().nonnegative(), action: command, registration: z.boolean().optional() }).strict();
const directory = () => User.find({ isActive: true, isEmailVerified: true })
  .select("name pfNumber email").sort({ name: 1 }).lean<IUser[]>();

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
    openHandovers: (state.handovers || []).filter(h => visible.has(h.target)).map(h => h.target),
    handoverTargets: positions.filter(p => canStart(state, actor, p) && !state.handovers?.some(h => h.target === p.id)).map(p => p.id),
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
  if (result.data.registration) return fail("Use Registration approvals to review the applicant and complete HR verification.");
  const { company, connection, history } = await organizationStore();
  try {
    const message = await connection.transaction(async session => {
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
        if ((action.action === "create" && action.rank !== 1 || action.action === "change") && action.details.holder &&
            !current.positions.some(p => p.holder === action.details.holder)) {
          const holder = action.details.holder;
          const signup = await User.exists({ _id: holder, "agreement.acceptedAt": { $exists: true } }).session(session);
          if (signup || current.registrations?.some(r => r.holder === holder)) {
            throw new PolicyError("Complete the applicant's registration in Registration approvals before assigning a position.");
          }
        }
        state = { revision: current.revision, positions: current.positions, pending: current.pending, handovers: current.handovers ?? [] };
        if (action.action === "approve" && current.pending.some(p => p.id === action.request && p.before && p.after && p.before.holder !== p.after.holder)) {
          throw new PolicyError("Reject this earlier request and use the handover process.");
        }
        if (action.action === "create" && action.details.holder && current.handovers?.some(h => h.to === action.details.holder)) {
          throw new PolicyError("Resolve the incoming handover before assigning another position.");
        }
        const accounts = action.action === "create" && action.rank >= 2 && action.rank <= 7
          ? await User.find({ _id: { $in: current.positions.map(p => p.holder).filter(Boolean) },
              isActive: true, isEmailVerified: true }).select("_id").session(session).lean()
          : [];
        audit = applyCommand(state, actor, action, undefined, new Set(accounts.map(p => String(p._id))));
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
      const appointments = new Set(audit.filter(e => (e.action === "Created" || e.action === "Changed") &&
        e.after?.holder && (e.before?.holder !== e.after.holder || e.before?.title !== e.after.title)).map(e => e.position));
      if (recipients.length) {
        await Notification.insertMany(recipients.map(event => {
          const position = state.positions.find(p => p.id === event.recipient)!;
          const person = people.get(position.holder)!;
          return {
            type: "role_changed", title: "Company structure", message: event.message,
            recipient: { userId: person._id, name: person.name, email: person.email },
            actor: { userId: user._id, name: user.name, email: user.email },
            priority: "high", actionUrl: "/dashboard/organization",
            metadata: { position: position.id, request: event.request,
              ...(appointments.delete(position.id) && inTerm(position) && {
                appointmentMail: true, appointmentTitle: position.title, emailStatus: "pending",
              }) },
          };
        }), { session });
      }
      if (audit.some(e => e.action === "Deleted")) return "Position removed from Company structure.";
      if (action.action === "approve" && state.pending.some(r => r.id === action.request && r.kind === "delete")) {
        return "Your approval is recorded. The position remains until the required approvals are received.";
      }
      return action.action === "change" && audit.some(e => e.action === "Changed") ? "Vacancy updated." : "Saved.";
    });
    after(() => sendProjectAssignments());
    return NextResponse.json({ message });
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message, 409);
    if ((error as { code?: number }).code === 11000) return fail("The structure changed. Reload and try again.", 409);
    console.error("Organization update failed");
    return fail("Unable to save the company structure.", 500);
  }
}

export const GET = withAuth(list);
export const POST = withAuth(update);
