import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { withAuth } from "@/lib/api-middleware";
import { allocateNumber } from "@/lib/documentNumbers";
import { activeAssignments, external, fullAdmin, permissions, sameTeam, type Assignment } from "@/lib/access";
import User, { IUser } from "@/models/User";
import Task from "@/models/Task";
import FinancialRecord from "@/models/FinancialRecord";

type Request = NextRequest & { user: IUser };
const deny = (message = "You do not have access to this record.", status = 403) =>
  NextResponse.json({ message }, { status });
const id = z.string().regex(/^[0-9a-f]{24}$/i);
const text = z.string().trim().min(1).max(200);
const taskScope = (a: Assignment, user: IUser) => ({
  department: a.department, project: a.project,
  ...(a.scope === "team" ? {} : { $or: [{ "assignedTo.userId": user._id }, { "assignedBy.userId": user._id }] }),
});
const financeScope = (a: Assignment, user: IUser) => ({
  project: a.project,
  ...(a.scope === "team" ? {} : { $or: [{ submittedBy: user._id }, { assignedTo: user._id }] }),
});
const reference = (user: IUser) => ({ userId: user._id, name: user.name, email: user.email, role: user.role });

async function list(request: Request) {
  const user = request.user;
  await connectDB();
  const assignments = activeAssignments(user);
  const teams = assignments.map(a => ({ ...a, rights: permissions(a, user.role) }));
  const filters = [
    ...(!external(user.role) ? [{ "assignedTo.userId": user._id, department: { $exists: false } }] : []),
    ...assignments.map(a => taskScope(a, user)),
  ];
  const tasks = filters.length ? await Task.find({ $or: filters }).select("title description status department project assignedTo.name assignedTo.userId reviewedBy")
    .sort({ updatedAt: -1 }).limit(200).lean() : [];
  const finance = assignments.filter(a => a.department === "Finance & Accounts" && !external(user.role));
  const records = finance.length ? await FinancialRecord.find({ $or: finance.map(a => financeScope(a, user)) })
    .select("title description type amount currency status documentNumber project submittedBy assignedTo date hasReceipt")
    .sort({ updatedAt: -1 }).limit(200).lean() : [];
  const delegating = teams.filter(a => a.rights.includes("assign"));
  const people = delegating.length ? await User.find({
    isEmailVerified: true, isActive: true, "assignments.department": { $in: delegating.map(a => a.department) },
  }).select("name assignments").lean<IUser[]>() : [];
  return NextResponse.json({
    id: String(user._id), name: user.name, full: fullAdmin(user), teams, tasks, records,
    people: people.map(p => ({
      id: String(p._id), name: p.name,
      teams: delegating.flatMap((a, index) => activeAssignments(p).some(b => sameTeam(a, b))
        ? [teams.indexOf(a)] : []),
    })).filter(p => p.teams.length),
  });
}

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), to: id, title: text, description: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("update"), id, status: z.enum(["in_progress", "completed"]) }),
  z.object({ action: z.literal("review"), id }),
  z.object({ action: z.literal("draft"), id: id.optional(), title: text, description: text,
    amount: z.number().finite().positive().max(1e9), type: z.enum(["income", "expenditure"]) }),
  z.object({ action: z.literal("submit"), id }),
  z.object({ action: z.literal("approve"), id }),
  z.object({ action: z.literal("allocate"), id, to: id }),
]);

async function change(request: Request) {
  const user = request.user;
  const body = await request.json().catch(() => null);
  const parsed = action.safeParse(body);
  if (!parsed.success) return deny("Check the record details.", 400);
  const data = parsed.data;
  await connectDB();
  const team = activeAssignments(user).find(a => a.department === body.department && a.project === body.project);
  if (!team) {
    if (data.action !== "update" || body.department || body.project || external(user.role)) return deny();
    const result = await Task.updateOne({
      _id: data.id, department: { $exists: false }, "assignedTo.userId": user._id,
      status: { $in: ["pending", "in_progress"] },
    }, { $set: { status: data.status, completedAt: data.status === "completed" ? new Date() : null } });
    return result.modifiedCount ? NextResponse.json({ message: "Task updated." }) : deny();
  }
  const allowed = permissions(team, user.role);
  const can = (key: typeof allowed[number]) => allowed.includes(key);
  const scope = { department: team.department, project: team.project };
  const finance = team.department === "Finance & Accounts" && !external(user.role);
  if (data.action === "assign" || data.action === "allocate") {
    if (!can("assign")) return deny();
    const recipient = await User.findOne({ _id: data.to, isActive: true, isEmailVerified: true }) as IUser | null;
    if (!recipient || !activeAssignments(recipient).some(a => sameTeam(a, team))) return deny();
    if (data.action === "assign") {
      await Task.create({
        ...scope, title: data.title, description: data.description, category: "other",
        assignedTo: reference(recipient), assignedBy: reference(user),
      });
    } else {
      if (!finance || external(recipient.role)) return deny();
      const result = await FinancialRecord.updateOne(
        { ...financeScope(team, user), _id: data.id, status: { $in: ["draft", "pending"] } },
        { $set: { assignedTo: recipient._id } },
      );
      if (!result.matchedCount) return deny();
    }
  } else if (data.action === "update" || data.action === "review") {
    if (!can(data.action)) return deny();
    const match = data.action === "review"
      ? { ...taskScope(team, user), status: "completed", "assignedTo.userId": { $ne: user._id }, reviewedBy: { $exists: false } }
      : { ...scope, "assignedTo.userId": user._id, status: { $in: ["pending", "in_progress"] } };
    const patch = data.action === "review" ? { reviewedBy: String(user._id) }
      : { status: data.status, completedAt: data.status === "completed" ? new Date() : null };
    const result = await Task.updateOne({ _id: data.id, ...match }, { $set: patch });
    if (!result.modifiedCount) return deny();
  } else if (!finance) {
    return deny();
  } else if (data.action === "draft") {
    if (!can("draft")) return deny();
    const fields = { title: data.title, description: data.description, amount: data.amount };
    if (data.id) {
      const result = await FinancialRecord.updateOne({
        _id: data.id, project: team.project, status: "draft", type: data.type,
        $or: [{ submittedBy: user._id }, { assignedTo: user._id }],
      }, { $set: fields });
      if (!result.matchedCount) return deny();
    } else {
      const record = new FinancialRecord({
        ...fields, type: data.type, project: team.project, category: data.type === "income" ? "Invoice" : "Expense claim",
        currency: "KES", status: "draft", date: new Date(), submittedBy: user._id,
      });
      record.documentNumber = await allocateNumber(data.type === "income" ? "invoice" : "claim",
        String(record._id), record.date.toISOString().slice(0, 10), String(user._id));
      await record.save();
    }
  } else if (data.action === "submit") {
    if (!can("draft")) return deny();
    const result = await FinancialRecord.updateOne({
      _id: data.id, project: team.project, status: "draft", submittedBy: user._id,
    }, { $set: { status: "pending", dateSubmitted: new Date() } });
    if (!result.modifiedCount) return deny();
  } else if (data.action === "approve") {
    if (!can("approve")) return deny();
    const result = await FinancialRecord.updateOne({
      ...financeScope(team, user), _id: data.id, status: "pending", submittedBy: { $ne: user._id },
      type: "expenditure", currency: "KES", amount: { $lte: team.approvalLimit },
    }, { $set: { status: "approved", approvedBy: user._id, dateApproved: new Date() } });
    if (!result.modifiedCount) return deny("Check the approval limit, record status and submitter.");
  }
  return NextResponse.json({ message: "Saved." });
}

export const GET = withAuth(list);
export const POST = withAuth(change);
