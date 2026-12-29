import { NextRequest, NextResponse, after } from "next/server";
import { sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { canOversee, canStart, changeHandover, handoverAction, handoverActions, requiredApprovals } from "@/lib/handovers";
import { inTerm, type Audit, type Organization } from "@/lib/organization";
import { PolicyError } from "@/lib/positionWorkflow";
import { reconcileWork } from "@/lib/reconcileWork";
import User, { type IUser } from "@/models/User";
import Notification from "@/models/Notification";

type Request = NextRequest & { user: IUser };
const input = z.object({ revision: z.number().int().nonnegative(), action: handoverAction }).strict();
const active = { isActive: true, isEmailVerified: true, profileComplete: true };
const fail = (message: string, status = 409) => NextResponse.json({ message }, { status });

function selected(state: Organization, user: IUser) {
  return state.positions.find(p => p.id === user.organization?.selected && p.holder === String(user._id) && inTerm(p));
}

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return NextResponse.json({ items: [] });
  const actor = selected(state, user);
  const me = String(user._id);
  const target = state.positions.find(p => p.id === nextUrl.searchParams.get("target"));
  if (target) {
    if (!actor || !canStart(state, actor, target)) return fail("You cannot assign this position.", 403);
    const search = nextUrl.searchParams.get("search")?.trim().slice(0, 80);
    const match = search ? { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } : undefined;
    const unavailable = [target.holder, ...(state.registrations || []).map(r => r.holder)].filter(Boolean);
    const staff = state.positions.map(p => p.holder).filter(Boolean);
    const candidates = await User.find({ ...active, _id: { $nin: unavailable },
      $and: [{ $or: [{ _id: { $in: staff } }, { "agreement.acceptedAt": { $exists: false } }] }],
      ...(match && { $or: [{ name: match }, { pfNumber: match }] }) })
      .select("name pfNumber").sort({ name: 1 }).limit(50).lean<IUser[]>();
    return NextResponse.json({ revision: state.revision, candidates: candidates.map(p => ({
      id: String(p._id), name: p.name, pfNumber: p.pfNumber,
    })) });
  }
  const items = (state.handovers || []).flatMap(item => {
    const position = state.positions.find(p => p.id === item.target);
    if (!position || ![item.from, item.to, item.startedBy].includes(me) && !(actor && canOversee(state.positions, actor, position))) return [];
    const actions = handoverActions(state, actor, me, item);
    return [{ ...item, actions, title: position.title, department: position.department, required: requiredApprovals(position),
      supervisor: state.positions.find(p => p.id === position.parent)?.title }];
  });
  const ids = items.flatMap(h => [h.from, h.to, h.startedBy, ...h.approvals.map(v => v.by)]);
  const people = await User.find({ _id: { $in: ids } }).select("name").lean<IUser[]>();
  const names = Object.fromEntries(people.map(p => [String(p._id), p.name]));
  return NextResponse.json({ revision: state.revision, items, names });
});

const labels = {
  start: "Handover requested", release: "Handover released", authorize: "Handover authorized",
  accept: "Handover accepted", decline: "Handover declined", cancel: "Handover cancelled", assign: "Vacancy filled",
};

export const POST = withAuth(async (req: Request) => {
  const { user } = req;
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Check the person and handover notes.", 400);
  const { revision, action } = parsed.data;
  const { company, connection, history } = await organizationStore();
  try {
    await connection.transaction(async session => {
      const state = await company.findOne({ _id: "company" }, { session });
      if (!state || revision !== state.revision) throw new PolicyError("The company structure changed. Refresh and try again.");
      const actor = selected(state, user);
      const me = String(user._id);
      const at = new Date().toISOString();
      const { before, target, request, complete } = changeHandover(state, actor, me, action, at);
      if (complete && state.pending.some(p => p.initiatedBy === target.id || p.routes.flat().includes(target.id))) {
        throw new PolicyError("Resolve outstanding approvals involving this position before transferring it.");
      }
      const event: Audit = {
        at, by: me, actor: actor?.title || user.name, actorId: actor?.id, subject: target.title,
        position: target.id, request: request.id, action: labels[action.action], reason: request.notes,
        before, after: { ...target, holder: request.to },
      };
      const supervisors = state.positions.filter(p => canOversee(state.positions, p, target));
      if (action.action === "accept" && request.approvals.some(v =>
        v.systemOverride ? requiredApprovals(target) !== 1 : !supervisors.some(p => p.id === v.position && p.holder === v.by))) {
        throw new PolicyError("The approving position changed. Cancel and restart the handover.");
      }
      const ids = [request.from, request.to, request.startedBy, ...supervisors.map(p => p.holder), ...request.approvals.map(v => v.by)].filter(Boolean);
      const people = await User.find({ _id: { $in: ids }, ...active }).select("name role email").session(session).lean<IUser[]>();
      const accounts = new Map(people.map(p => [String(p._id), p]));
      const candidate = accounts.get(request.to);
      if (action.action !== "cancel" && action.action !== "decline") {
        if (action.action === "accept" && request.approvals.some(v => !accounts.has(v.by) || (v.systemOverride && accounts.get(v.by)?.role !== "super_admin"))) {
          throw new PolicyError("An approver is no longer active. Cancel and restart the handover.");
        }
        if (!candidate) throw new PolicyError("Choose an active, verified person with a completed profile.");
        const registered = state.positions.some(p => p.id !== target.id && p.holder === request.to);
        if (!registered && (state.registrations?.some(r => r.holder === request.to) ||
            await User.exists({ _id: request.to, "agreement.acceptedAt": { $exists: true } }).session(session))) {
          throw new PolicyError("Complete registration approval first.");
        }
      }
      if (complete) {
        await reconcileWork(user, state, { ...event, action: "Changed" }, candidate, session);
        if (action.action === "accept") {
          const selection = await User.updateOne({ _id: user._id, sessionVersion: user.sessionVersion }, { $set: { activePosition: target.id } }, { session });
          if (!selection.matchedCount) throw new PolicyError("Sign in again to accept this position.");
        }
      }
      const saved = await company.updateOne({ _id: "company", revision }, {
        $set: { handovers: state.handovers, positions: state.positions }, $inc: { revision: 1 },
      }, { session });
      if (!saved.modifiedCount) throw new PolicyError("Refresh and try again.");
      await history.insertOne(event, { session });
      const next = new Set([request.from, request.startedBy, ...request.approvals.map(v => v.by)]);
      if (complete || action.action === "cancel" || action.action === "decline" || request.approvals.length >= requiredApprovals(target)) next.add(request.to);
      if (!complete && request.releasedAt && action.action !== "decline" && action.action !== "cancel" &&
          request.approvals.length < requiredApprovals(target)) {
        for (const p of supervisors) {
          if (handoverActions(state, p, p.holder, request).includes("authorize")) next.add(p.holder);
        }
      }
      next.delete(me);
      if (complete) next.add(request.to);
      const notices = people.filter(p => next.has(String(p._id))).map(p => ({
        type: "role_changed", title: labels[action.action], message: target.title + " - " + target.department,
        recipient: { userId: p._id, name: p.name, email: p.email },
        actor: { userId: user._id, name: user.name, email: user.email },
        priority: "high", actionUrl: "/dashboard/position", metadata: { position: target.id, request: request.id,
          ...(complete && String(p._id) === request.to && {
            appointmentMail: true, appointmentTitle: target.title, emailStatus: "pending",
          }) },
      }));
      if (notices.length) await Notification.insertMany(notices, { session });
    });
    after(() => sendProjectAssignments());
    return NextResponse.json({ message: labels[action.action] });
  } catch (error) {
    if (error instanceof PolicyError) return fail(error.message);
    console.error("Handover update failed");
    return fail("Could not save the handover. Try again.", 500);
  }
});
