import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { inTerm, type Organization, type Position } from "@/lib/organization";
import { isPeopleOfficer, type Directory, type Personnel } from "@/lib/people";
import User, { type IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const account = z.string().regex(/^[a-f0-9]{24}$/);
const change = z.object({
  holder: account,
  revision: z.number().int().nonnegative(),
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("assign"), officer: z.string().uuid() }),
    z.object({ type: z.literal("propose"), location: z.string().trim().max(120), extension: z.string().trim().max(25) }),
    z.object({ type: z.enum(["approve", "reject"]) }),
  ]),
});

function currentOfficer(user: IUser, state: Organization | null) {
  if (user.organization?.mode !== "position") return;
  return state?.positions.find(p => p.id === user.organization?.selected && p.holder === String(user._id) && isPeopleOfficer(p));
}

async function directory(state: Organization, actor: Position, records: Personnel[]): Promise<Directory> {
  const accounts = await User.find().select("name email pfNumber isActive isEmailVerified profileComplete +photoType")
    .sort({ name: 1, _id: 1 }).lean<IUser[]>();
  const names = new Map(accounts.map(p => [String(p._id), p.name]));
  const positions = state.positions.map(({ id, rank, holder, department, title, parent, starts, ends, projectRole }) =>
    ({ id, rank, holder, department, title, parent, starts, ends, projectRole }));
  const byId = new Map(positions.map(p => [p.id, p]));
  const byPerson = new Map<string, Position[]>();
  for (const p of state.positions) {
    if (!p.holder) continue;
    const roles = byPerson.get(p.holder) || [];
    roles.push(p);
    byPerson.set(p.holder, roles);
  }
  const available = new Set(accounts.filter(p => p.isActive && p.isEmailVerified && p.profileComplete).map(p => String(p._id)));
  const officers = state.positions.filter(p => isPeopleOfficer(p) && p.rank <= 6 && available.has(p.holder))
    .map(p => ({ id: p.id, title: p.title, name: names.get(p.holder)! }));
  const personnel = new Map(records.map(r => [r.holder, r]));
  const people = accounts.map(person => {
    const id = String(person._id);
    const roles = (byPerson.get(id) || []).map(p => {
      const parent = byId.get(p.parent);
      const supervisor = parent ? (names.get(parent.holder) || "Vacant") + " ? " + parent.title :
        p.rank === 1 ? "Founders" : "";
      const status = inTerm(p) ? "Active" : p.starts > new Date().toISOString().slice(0, 10) ? "Scheduled" : "Inactive";
      return { title: p.title, department: p.department, supervisor, status };
    });
    const status = !person.isActive ? "Inactive" : !person.isEmailVerified ? "Email unverified" :
      !person.profileComplete ? "Profile incomplete" : roles.some(p => p.status === "Active") ? "Active" :
      roles.some(p => p.status === "Scheduled") ? "Scheduled" : roles.length ? "Term ended" : "Awaiting assignment";
    const record = personnel.get(id);
    return { id, name: person.name, email: person.email, pfNumber: person.pfNumber, photo: !!person.photoType,
      status, roles, record: record && { ...record, proposal: actor.rank <= 3 || record.proposal?.by === actor.holder ? record.proposal : undefined } };
  });
  return { people, officers, actor: actor.id, holder: actor.holder, leader: actor.rank <= 3, positions };
}

export const GET = withAuth(async ({ user }: Request) => {
  const { company, connection } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  const actor = currentOfficer(user, state);
  if (!state || !actor) return fail("Select an active HR position.");
  const records = await connection.db!.collection<Personnel>("personnel").find({}, { projection: { _id: 0 } }).toArray();
  return NextResponse.json(await directory(state, actor, records), { headers: { "Cache-Control": "private, no-store" } });
});

function csv(value: string) {
  const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export const POST = withAuth(async (request: Request) => {
  const { user } = request;
  const body = await request.json().catch(() => null);
  const { company, connection, history } = await organizationStore();
  const records = connection.db!.collection<Personnel>("personnel");
  const state = await company.findOne({ _id: "company" });
  const actor = currentOfficer(user, state);
  if (!state || !actor) return fail("Select an active HR position.");
  const leader = actor.rank <= 3;
  const audit = { at: new Date().toISOString(), actor: actor.title, actorId: actor.id, by: actor.holder, position: actor.id };
  if (body?.action === "export") {
    if (!leader) return fail("Only HR leadership can export the directory.");
    const { people } = await directory(state, actor, await records.find().toArray());
    const rows = people.map(p => [p.name, p.pfNumber || "", p.email, p.status,
      p.roles.map(r => r.title + " / " + r.department + " / " + r.supervisor).join(" | "),
      p.record?.location || "", p.record?.extension || ""].map(csv).join(","));
    await history.insertOne({ ...audit, action: "Exported People Directory", subject: people.length + " accounts" });
    return new NextResponse("\uFEFF" + ["Name,PF number,Email,Status,Positions / departments / supervisors,Work location,Extension", ...rows].join("\r\n"),
      { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "private, no-store" } });
  }
  const parsed = change.safeParse(body);
  if (!parsed.success) return fail("Check the personnel record.", 400);
  const { holder, action, revision } = parsed.data;
  if (holder === actor.holder || actor.rank > 6 || (!leader && action.type !== "propose")) return fail("This action requires an authorized HR officer.");
  const person = await User.findById(holder).select("name").lean<IUser>();
  if (!person) return fail("Account unavailable.", 404);
  const current = await records.findOne({ holder });
  if ((current?.revision || 0) !== revision) return fail("This record changed. Refresh and try again.", 409);
  const next: Personnel = { ...current, holder, revision: revision + 1 };
  if (action.type === "assign") {
    const officer = state.positions.find(p => p.id === action.officer && p.rank <= 6 && isPeopleOfficer(p));
    if (!officer || officer.holder === holder || current?.proposal || !await User.exists({
      _id: officer.holder, isActive: true, isEmailVerified: true, profileComplete: true,
    })) return fail("Choose an eligible HR officer and resolve any open proposal first.", 409);
    next.officer = officer.id;
    next.officerHolder = officer.holder;
  } else if (action.type === "propose") {
    if (!current || current.officer !== actor.id || current.officerHolder !== actor.holder || current.proposal) return fail("This record must be assigned to you and ready for editing.");
    next.proposal = { location: action.location, extension: action.extension, by: actor.holder, at: audit.at };
  } else {
    if (!current?.proposal || current.proposal.by === actor.holder) return fail("A different HR leader must review this proposal.");
    if (action.type === "approve") {
      next.location = current.proposal.location;
      next.extension = current.proposal.extension;
    }
    delete next.proposal;
  }
  await records.createIndex({ holder: 1 }, { unique: true });
  try {
    await connection.transaction(async session => {
      const result = await records.replaceOne({ holder, revision }, next, { session, upsert: !current });
      if (!result.matchedCount && !result.upsertedCount) throw new Error("Stale record");
      await history.insertOne({ ...audit, action: "Personnel record " + action.type, subject: person.name, recipient: holder }, { session });
    });
  } catch {
    return fail("Could not save the record. Refresh and try again.", 409);
  }
  return NextResponse.json({ message: "Saved." });
});
