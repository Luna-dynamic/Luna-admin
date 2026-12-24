import Project from "@/models/Project";
import { canReservePF, ensurePF } from "@/lib/staffNumber";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import User, { IUser } from "@/models/User";
import {
  activeAssignments, availableRights, canManageStaff, departments, external, fullAdmin,
  levels, permissions, rights, roles, type Assignment, type Department, type Right,
} from "@/lib/access";

type Request = NextRequest & { user: IUser };
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const right = z.enum(Object.keys(rights) as [Right, ...Right[]]);
const assignment = z.object({
  department: z.enum(Object.keys(departments) as [Department, ...Department[]]),
  position: z.string().trim().min(1).max(80),
  level: z.enum(levels),
  scope: z.enum(["assigned", "team"]),
  project: z.string().trim().max(80),
  supervisor: z.union([id, z.literal("")]),
  expires: z.union([z.literal(""), z.string().date()]),
  lead: z.boolean(),
  extras: z.array(right).max(7),
  blocked: z.array(right).max(7),
  approvalLimit: z.number().finite().min(0).max(1000000000),
}).strict();
const edit = z.object({
  id, version: z.number().int().nonnegative(), role: z.enum(roles),
  assignments: z.array(assignment).max(10), isActive: z.boolean(),
  reason: z.string().trim().min(3).max(400),
}).strict();

const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
const employee = (role: string) => role === "normal" || role === "moderator";
const safeForHR = (entry: Assignment, role: string) =>
  employee(role) && ["Intern", "Staff", "Senior Staff"].includes(entry.level) &&
  entry.scope === "assigned" && !entry.lead && !entry.extras.length &&
  !entry.approvalLimit && !permissions(entry, role).includes("staff");

function canEdit(actor: IUser, target: IUser) {
  if (String(actor._id) === String(target._id) || target.role === "super_admin") return false;
  if (actor.role === "super_admin") return true;
  if (target.role === "admin") return false;
  return fullAdmin(actor) || (employee(target.role) && (target.assignments ?? []).every(a => safeForHR(a, target.role)));
}

async function list(request: Request) {
  const actor = request.user;
  if (!canManageStaff(actor)) return fail("Staff access required.");
  await connectDB();
  const filter = fullAdmin(actor) ? {} : { role: { $in: ["normal", "moderator"] } };
  const users = await User.find(filter)
    .select("name email role pfNumber isEmailVerified isActive scoped assignments sessionVersion +accessHistory")
    .slice("accessHistory", -5).sort({ name: 1 }).lean<IUser[]>();
  if (fullAdmin(actor)) {
    for (const person of users) {
      if (person.isEmailVerified && !person.pfNumber) person.pfNumber = await ensurePF(person);
    }
  }
  const projects = await Project.find({ status: { $nin: ["Archived", "Completed"] } }).select("name members").sort({ name: 1 }).lean();
  return NextResponse.json({
    projects, reservePF: canReservePF(actor),
    full: fullAdmin(actor), superAdmin: actor.role === "super_admin",
    supervisors: users.filter(p => p.isActive && p.isEmailVerified).map(p => ({ id: String(p._id), name: p.name, email: p.email })),
    people: users.filter(person => fullAdmin(actor) || canEdit(actor, person)).map(person => ({
      id: String(person._id), name: person.name, email: person.email, role: person.role, pfNumber: person.pfNumber,
      isActive: person.isActive, verified: person.isEmailVerified, version: person.sessionVersion,
      assignments: person.assignments ?? [], editable: canEdit(actor, person),
      history: fullAdmin(actor) ? person.accessHistory ?? [] : [],
    })),
  });
}

async function save(request: Request) {
  const actor = request.user;
  if (!canManageStaff(actor)) return fail("Staff access required.");
  const parsed = edit.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Check the assignment details, dates and reason.", 400);
  const data = parsed.data;
  await connectDB();
  const target = await User.findById(data.id) as IUser | null;
  if (!target || !canEdit(actor, target)) return fail("You cannot edit this account.");
  if (data.role === "super_admin" || (data.role === "admin" && actor.role !== "super_admin")) {
    return fail("Administrator changes require Super Admin.");
  }
  if (external(data.role) && !data.assignments.length) return fail("Select the shared project for this account.", 400);
  if (data.role === "admin" && !data.assignments.length) {
    return fail("Add a department for a scoped Admin. Use Users for a full administrator.");
  }
  if (actor.role !== "super_admin" && data.assignments.some(a => permissions(a, data.role).includes("staff"))) {
    return fail("Staff administration requires Super Admin approval.");
  }
  if (!fullAdmin(actor) && (!employee(data.role) || !data.assignments.every(a => safeForHR(a, data.role)))) {
    return fail("HR can assign approved employee templates only.");
  }
  const today = new Date().toISOString().slice(0, 10);
  const teams = new Set<string>();
  for (const a of data.assignments) {
    if (a.project && (!id.safeParse(a.project).success || !await Project.exists({ _id: a.project, ...(fullAdmin(actor) ? {} : { members: data.id }), status: { $nin: ["Archived", "Completed"] } }))) {
      return fail("Choose an available project.", 400);
    }
    const key = a.department + ":" + a.project.toLowerCase();
    if (teams.has(key)) return fail("Use one assignment per department and project.", 400);
    teams.add(key);
    if (a.supervisor === data.id || (a.supervisor && !await User.exists({ _id: a.supervisor, isActive: true, isEmailVerified: true }))) {
      return fail("Choose a verified, active supervisor other than this employee.", 400);
    }
    if (a.level === "Intern" && (!a.supervisor || !a.expires)) {
      return fail("Interns need a supervisor and placement end date.", 400);
    }
    if (a.lead && (!a.project || a.level === "Intern" || external(data.role))) {
      return fail("Project leads need a named project and an internal staff position.", 400);
    }
    if (external(data.role) && (!a.project || a.scope !== "assigned" || a.extras.length)) {
      return fail("External accounts require a named project and assigned records only.", 400);
    }
    if (a.level === "Intern" && (a.scope !== "assigned" || a.extras.length)) {
      return fail("Intern access is limited to assigned records.", 400);
    }
    if (a.extras.some(r => !availableRights(a).includes(r) || a.blocked.includes(r))) {
      return fail("Choose compatible permissions for this department.", 400);
    }
    if ((a.extras.length || a.lead) && actor.role !== "super_admin") {
      return fail("Extra rights and project leads require Super Admin approval.");
    }
    if (permissions(a, data.role).includes("approve") && a.approvalLimit <= 0) {
      return fail("Set a positive approval limit in KES.", 400);
    }
    if (a.expires && a.expires < today && !target.assignments?.some(old => JSON.stringify(old) === JSON.stringify(a))) {
      return fail("Choose a current or future end date.", 400);
    }
  }
  if (!target.isEmailVerified && (data.assignments.length || data.role !== "normal")) {
    return fail("Verify the email address before granting access.", 400);
  }
  const changes = { role: data.role, assignments: data.assignments, isActive: data.isActive, scoped: true };
  const audit = {
    at: new Date(), by: String(actor._id), name: actor.name, reason: data.reason,
    before: { role: target.role, assignments: target.assignments, isActive: target.isActive },
    after: changes,
  };
  const updated = await User.updateOne(
    { _id: target._id, role: target.role, sessionVersion: data.version, isEmailVerified: target.isEmailVerified },
    { $set: changes, $inc: { sessionVersion: 1 }, $push: { accessHistory: audit } },
  );
  if (!updated.modifiedCount) return fail("This account changed. Refresh before saving again.", 409);
  if (fullAdmin(actor)) {
    for (const a of data.assignments.filter(a => a.project)) {
      await Project.updateOne({ _id: a.project, members: { $ne: data.id }, status: { $nin: ["Archived", "Completed"] } },
        { $addToSet: { members: data.id }, $inc: { revision: 1 },
          $push: { activity: { at: new Date(), actor: actor.name, description: "Added " + target.name + " through Staff & Access" } } });
    }
  }
  return NextResponse.json({ message: "Access saved. The employee can sign in with the updated permissions." });
}

export const GET = withAuth(list);
export const PUT = withAuth(save);
