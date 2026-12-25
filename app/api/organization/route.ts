import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { canReservePF, companyEmail } from "@/lib/staffNumber";
import { fullAdmin } from "@/lib/access";
import { command, branchOf, canCreate, canDecide, type Organization, type Audit } from "@/lib/organization";
import { organizationStore } from "@/lib/organizationStore";
import { applyCommand, establish, PolicyError } from "@/lib/positionWorkflow";
import User, { type IUser } from "@/models/User";
import Notification from "@/models/Notification";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const input = z.object({ revision: z.number().int().nonnegative(), action: command }).strict();
const directory = () => User.find({ isActive: true, isEmailVerified: true })
  .select("name pfNumber email").sort({ name: 1 }).lean<IUser[]>();

async function list({ user }: Request) {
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
  const supervisors = state.positions.filter(p => p.id === actor.parent || directReports.some(t => canCreate(p, t.rank)));
  for (const p of supervisors) holders.add(p.holder);
  const people = await directory();
  const audit = await history.find({ $or: [
    { position: { $in: [...visible] } }, { request: { $in: pending.map(r => r.id) } },
    { actorId: actor.id }, { recipient: actor.id },
  ] }).sort({ _id: -1 }).limit(100).toArray();
  return NextResponse.json({
    revision: state.revision, actor, positions, pending, audit,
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
        if (!current || !actor) throw new PolicyError("Select an active position.");
        state = { revision: current.revision, positions: current.positions, pending: current.pending };
        audit = applyCommand(state, actor, action);
        state.revision++;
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
      const users = await User.find({ _id: { $in: [...ids].filter(Boolean) } }).select("name email isActive isEmailVerified")
        .session(session).lean<IUser[]>();
      const people = new Map(users.map(p => [String(p._id), p]));
      for (const event of audit) {
        if (!event.after || event.action === "Rejected") continue;
        const holder = people.get(event.after.holder);
        if (!holder?.isActive || !holder.isEmailVerified) throw new PolicyError("Choose an active, verified account.");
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
    return NextResponse.json({ message: "Saved." });
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message, 409);
    if ((error as { code?: number }).code === 11000) return fail("The structure changed. Reload and try again.", 409);
    console.error("Organization update failed", error);
    return fail("Unable to save the company structure.", 500);
  }
}

export const GET = withAuth(list);
export const POST = withAuth(update);
