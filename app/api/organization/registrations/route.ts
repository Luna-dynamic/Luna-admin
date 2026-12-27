import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { canCreate, type Audit } from "@/lib/organization";
import { activeReferral, awaitingAssignments, canApproveRegistration, eligibleRegistration, registrationAccess, type Registration } from "@/lib/registrations";
import User, { type IUser } from "@/models/User";
import Notification from "@/models/Notification";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const account = z.string().regex(/^[a-f0-9]{24}$/i);
const input = z.object({
  revision: z.number().int().nonnegative(),
  holder: account,
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("refer"), supervisor: z.string().uuid(), rank: z.number().int().min(2).max(8),
      department: z.string().trim().min(2).max(100), title: z.string().trim().min(1).max(100) }),
    z.object({ type: z.literal("return") }),
  ]),
}).strict();

export const GET = withAuth(async ({ user }: Request) => {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return fail("Register the founders to start assigning supervisors.", 409);
  const { actor, intake, supervisors, allowed } = registrationAccess(user, state);
  if (!allowed) return fail("Registration review is unavailable.");
  const assigned = awaitingAssignments(state);
  const referred = (state.registrations || []).filter(r => r.supervisor === actor?.id && r.supervisorHolder === String(user._id));
  const query = intake ? { $nin: [...assigned] } : { $in: referred.map(r => r.holder).filter(id => !assigned.has(id)) };
  const people = await User.find({ ...eligibleRegistration, _id: query }).select("name pfNumber email role profileComplete createdAt")
    .sort({ createdAt: -1 }).lean<IUser[]>();
  const namesToFetch = new Set(supervisors.map(p => p.holder));
  for (const person of people) {
    const referral = activeReferral(state, String(person._id));
    if (referral) namesToFetch.add(referral.supervisorHolder);
  }
  const officers = await User.find({ _id: { $in: [...namesToFetch] }, isActive: true, isEmailVerified: true })
    .select("name").lean<IUser[]>();
  const names = new Map(officers.map(person => [String(person._id), person.name]));
  const available = supervisors.filter(p => names.has(p.holder));
  const rows = people.flatMap(person => {
    const holder = String(person._id);
    const referral = activeReferral(state, holder);
    const mine = referral?.supervisor === actor?.id && !!actor;
    if (!intake && !mine) return [];
    return [{
      holder, name: person.name, role: person.role, pfNumber: person.pfNumber, createdAt: person.createdAt,
      profileComplete: !!person.profileComplete, ...(intake && { email: person.email }),
      referral: referral && { supervisor: referral.supervisor, title: referral.title, rank: referral.rank,
        department: referral.department, at: referral.at, name: names.get(referral.supervisorHolder) },
      canAssign: canApproveRegistration(actor, referral) && available.length > 0,
      canReturn: !!referral && (mine || referral.requestedBy === String(user._id) || !!user.organization && user.organization.mode === "system"),
    }];
  });
  return NextResponse.json({ revision: state.revision, intake, actor: actor?.id, rows,
    supervisors: available.map(p => ({
      id: p.id, rank: p.rank, title: p.title, department: p.department, name: names.get(p.holder),
    })) });
});

export const POST = withAuth(async (request: Request) => {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Check the supervisor and position details.", 400);
  const { revision, holder, action } = parsed.data;
  const { user } = request;
  const { connection, company, history } = await organizationStore();
  return connection.transaction(async session => {
    const state = await company.findOne({ _id: "company" }, { session });
    if (!state || state.revision !== revision) return fail("The structure changed. Refresh the registration list.", 409);
    const { actor, intake, supervisors, allowed } = registrationAccess(user, state);
    if (!allowed) return fail("Registration review is unavailable.");
    const current = activeReferral(state, holder);
    const person = await User.findOne({ ...eligibleRegistration, _id: holder }).select("name").session(session);
    if (!person || awaitingAssignments(state).has(holder)) return fail("This account is no longer awaiting assignment.", 409);
    const registrations = (state.registrations || []).filter(r => r.holder !== holder);
    const event: Audit = { at: new Date().toISOString(), by: String(user._id), actor: actor?.title || "System administration",
      actorId: actor?.id, action: "Registration returned", subject: person.name, position: current?.supervisor || "" };
    if (action.type === "refer") {
      if (!intake || current) return fail("This registration is already with a supervisor or is outside your authority.");
      const supervisor = supervisors.find(p => p.id === action.supervisor);
      if (!supervisor || !canCreate(supervisor, action.rank)) return fail("Choose a supervisor who can create this position.");
      const recipient = await User.findOne({ _id: supervisor.holder, isActive: true, isEmailVerified: true }).select("email name").session(session);
      if (!recipient) return fail("The selected supervisor is unavailable.", 409);
      const referral: Registration = { holder, supervisor: supervisor.id, supervisorHolder: supervisor.holder,
        requestedBy: String(user._id), rank: action.rank, title: action.title, department: action.department, at: event.at };
      registrations.push(referral);
      event.action = "Registration sent to supervisor";
      event.position = supervisor.id;
      event.message = action.title + " · " + action.department;
      await Notification.create([{
        type: "role_changed", title: "Registration awaiting your review",
        message: person.name + " · " + action.title + " · " + action.department,
        recipient: { userId: recipient._id, name: recipient.name, email: recipient.email },
        actor: { userId: user._id, name: user.name, email: user.email },
        actionUrl: "/dashboard/organization?tab=Registrations&holder=" + holder, metadata: { position: supervisor.id, registration: holder },
      }], { session });
    } else if (!current || !(current.supervisor === actor?.id || current.requestedBy === String(user._id) || user.organization?.mode === "system")) {
      return fail("Only the assigned supervisor, requester or an administrator can return this registration.");
    }
    const saved = await company.updateOne({ _id: "company", revision }, { $set: { registrations }, $inc: { revision: 1 } }, { session });
    if (!saved.modifiedCount) throw new Error("Registration changed");
    await history.insertOne(event, { session });
    return NextResponse.json({ message: action.type === "refer" ? "Sent to the supervisor for review." : "Returned to the registration queue." });
  });
});
