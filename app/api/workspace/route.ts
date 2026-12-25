import { financialScope as visibleRecords } from "@/lib/financialAudit";
import { projectFilter } from "@/lib/projectAccess";
import { actorName } from "@/lib/financialAudit";
import Project from "@/models/Project";
import { isAdministrator } from "@/lib/projects";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { withAuth } from "@/lib/api-middleware";
import { allocateNumber } from "@/lib/documentNumbers";
import { activeAssignments, external, fullAdmin, permissions, sameTeam, workspaceTeams, type Assignment } from "@/lib/access";
import User, { IUser } from "@/models/User";
import { canDecide, inTerm, ranks } from "@/lib/organization";
import { deadline } from "@/lib/projects";
import { organizationStore } from "@/lib/organizationStore";
import { notificationScope } from "@/lib/notificationScope";
import Task from "@/models/Task";
import Notification from "@/models/Notification";
import FinancialRecord from "@/models/FinancialRecord";

type Request = NextRequest & { user: IUser };
const deny = (message = "You do not have access to this record.", status = 403) =>
  NextResponse.json({ message }, { status });
const id = z.string().regex(/^[0-9a-f]{24}$/i);
const text = z.string().trim().min(1).max(200);
const taskScope = (a: Assignment, user: IUser) => user.organization ? positionTasks(user) : ({
  department: a.department, project: a.project,
  ...(a.scope === "team" ? {} : { $or: [{ "assignedTo.userId": user._id }, { "assignedBy.userId": user._id }] }),
});
function positionTasks(user: IUser, own = false) {
  const access = user.organization!;
  const branch = own ? access.branch.filter(p => p.id === access.selected) : access.branch;
  return { $or: [
    { positionId: { $in: branch.map(p => p.id) } },
    { positionId: { $exists: false }, "assignedTo.userId": { $in: branch.filter(p =>
      access.legacyHolders.includes(p.holder)).map(p => p.holder) } },
  ] };
}
const financeScope = (a: Assignment, user: IUser) => ({
  project: a.project || { $in: ["", null] },
  ...(a.scope === "team" ? {} : { $or: [{ submittedBy: user._id }, { assignedTo: user._id }] }),
});
const reference = (user: IUser) => ({ userId: user._id, name: user.name, email: user.email, role: user.role });

async function list(request: Request) {
  const user = request.user;
  await connectDB();
  const assignments = activeAssignments(user);
  const { teams, personal } = workspaceTeams(user);
  const projects = await Project.find(user.organization ? projectFilter(user) : { members: String(user._id) }).select("name status").lean<{ _id: string; name: string; status: string }[]>();
  const filters = user.organization ? [positionTasks(user)] : [
    { "assignedTo.userId": user._id, department: { $exists: false } },
    ...assignments.filter(a => !a.project).map(a => taskScope(a, user)),
  ];
  const own = { pathwayId: { $exists: false }, "assignedTo.userId": user._id,
    status: { $in: ["pending", "in_progress"] }, ...(user.organization ? positionTasks(user, true) : { $or: filters }) };
  const [openTasks, overdue, unread, state] = await Promise.all([
    Task.countDocuments(own),
    Task.countDocuments({ ...own, dueDate: { $lt: new Date() } }),
    Notification.countDocuments({ ...notificationScope(user), "recipient.userId": user._id, isRead: false, isArchived: false }),
    user.organization?.current ? (await organizationStore()).company.findOne({ _id: "company" }) : null,
  ]);
  const decisions = state?.pending.filter(r => canDecide(user.organization!.current!, r, state.positions)).length || 0;
  const tasks = filters.length ? await Task.find({ pathwayId: { $exists: false }, $or: filters }).select("title description status department project positionId assignedTo.name assignedTo.userId reviewedBy assignedBy.name comments.message comments.userName comments.createdAt dueDate priority")
    .sort({ dueDate: 1, updatedAt: -1 }).limit(200).lean() : [];
  const records = await FinancialRecord.find(visibleRecords(user))
    .select("title description type amount currency status documentNumber project submittedBy assignedTo date hasReceipt")
    .sort({ updatedAt: -1 }).limit(200).lean();
  const delegating = teams.filter(a => a.rights.includes("assign") && !a.project);
  const people = user.organization ? await User.find({
    isEmailVerified: true, isActive: true, _id: { $in: user.organization.branch.map(p => p.holder) },
  }).select("name").lean<IUser[]>() : delegating.length ? await User.find({
    isEmailVerified: true, isActive: true, "assignments.department": { $in: delegating.map(a => a.department) },
  }).select("name assignments").lean<IUser[]>() : [];
  return NextResponse.json({
    openTasks, overdue, unread, decisions,
    rank: user.organization?.current && ranks[user.organization.current.rank],
    id: String(user._id), name: user.name, full: fullAdmin(user), teams, tasks, records, personal, projects,
    people: user.organization ? user.organization.branch.filter(p => inTerm(p) && p.rank !== 8 && p.rank !== 0 && p.id !== user.organization!.selected)
      .map(p => ({ id: p.id, name: (people.find(person => String(person._id) === p.holder)?.name || "Unavailable") +
        " · " + p.title, teams: [0] })) : people.map(p => ({
      id: String(p._id), name: p.name,
      teams: delegating.flatMap((a, index) => activeAssignments(p).some(b => sameTeam(a, b))
        ? [teams.indexOf(a)] : []),
    })).filter(p => p.teams.length),
  });
}

const scheduling = {
  due: z.union([z.string().date(), z.literal("")]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
};
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), ...scheduling, to: z.union([id, z.string().uuid()]), title: text, description: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("update"), id, status: z.enum(["in_progress", "completed"]) }),
  z.object({ action: z.literal("review"), id }),
  z.object({ action: z.literal("log"), ...scheduling, title: text, description: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("comment"), id, message: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal("draft"), id: id.optional(), title: text, description: text,
    amount: z.number().finite().positive().max(1e9), type: z.enum(["income", "expenditure"]) }),
  z.object({ action: z.literal("submit"), id }),
  z.object({ action: z.literal("approve"), id }),
  z.object({ action: z.literal("allocate"), id, to: id }),
]);

async function createDraft(user: IUser, fields: { title: string; description: string; amount: number }, type: string, project: string) {
  const record = new FinancialRecord({
    ...fields, type, project, positionId: user.organization?.selected, category: type === "income" ? "Invoice" : "Expense claim",
    currency: "KES", status: "draft", date: new Date(), submittedBy: user._id, creatorName: actorName(user),
  });
  record.documentNumber = await allocateNumber(type === "income" ? "invoice" : "claim",
    String(record._id), record.date.toISOString().slice(0, 10), String(user._id));
  await record.save();
}

async function change(request: Request) {
  const user = request.user;
  const body = await request.json().catch(() => null);
  const parsed = action.safeParse(body);
  if (!parsed.success) return deny("Check the record details.", 400);
  const data = parsed.data;
  await connectDB();
  const team = activeAssignments(user).find(a => a.department === body.department && a.project === body.project);
  const personal = !team && body.personal === true && workspaceTeams(user).personal;
  if (user.organization && (!team || ["allocate", "approve"].includes(data.action))) return deny();
  if (team?.project) return deny("Open the project to manage its tasks.");
  if (data.action === "comment") {
    if (team ? !permissions(team, user.role).includes("update") : body.department || body.project) return deny();
    const scope = team ? taskScope(team, user) : { pathwayId: { $exists: false }, department: { $exists: false }, "assignedTo.userId": user._id };
    const result = await Task.updateOne({ ...scope, pathwayId: { $exists: false }, _id: data.id }, { $push: {
      comments: { userId: user._id, userName: user.name, message: data.message, createdAt: new Date() },
    } });
    return result.modifiedCount ? NextResponse.json({ message: "Comment added." }) : deny();
  }
  if (personal && (data.action === "draft" || data.action === "submit")) {
    const match = { _id: data.id, submittedBy: user._id, type: "expenditure", status: "draft", generatorId: { $exists: false } };
    if (data.action === "submit") {
      const result = await FinancialRecord.updateOne(match, { $set: { status: "pending", dateSubmitted: new Date() } });
      if (!result.modifiedCount) return deny();
    } else {
      if (data.type !== "expenditure") return deny();
      const fields = { title: data.title, description: data.description, amount: data.amount };
      if (data.id) {
        const result = await FinancialRecord.updateOne(match, { $set: fields });
        if (!result.matchedCount) return deny();
      } else {
        await createDraft(user, fields, "expenditure", "");
      }
    }
    return NextResponse.json({ message: "Saved." });
  }
  if (!team) {
    if (data.action !== "update" || body.department || body.project) return deny();
    const result = await Task.updateOne({
      _id: data.id, pathwayId: { $exists: false }, department: { $exists: false }, "assignedTo.userId": user._id,
      status: { $in: ["pending", "in_progress"] },
    }, { $set: { status: data.status, completedAt: data.status === "completed" ? new Date() : null } });
    return result.modifiedCount ? NextResponse.json({ message: "Task updated." }) : deny();
  }
  const allowed = permissions(team, user.role);
  const can = (key: typeof allowed[number]) => allowed.includes(key);
  const scope = { department: team.department, project: team.project, positionId: user.organization?.selected };
  const finance = !!user.organization || (team.department === "Finance & Accounts" && !external(user.role));
  if (data.action === "log") {
    if (!can("update") || (!user.organization && external(user.role))) return deny();
    await Task.create({ ...scope, title: data.title, description: data.description, category: "other",
      priority: data.priority, dueDate: deadline(data.due),
      assignedBy: reference(user), assignedTo: reference(user), status: "in_progress" });
    return NextResponse.json({ message: "Work added." });
  }
  if (data.action === "assign" || data.action === "allocate") {
    if (!can("assign")) return deny();
    const target = user.organization?.branch.find(p => p.id === data.to && inTerm(p) && p.rank < 8 && p.rank !== 0 &&
      p.id !== user.organization?.selected);
    if (user.organization ? !target : !id.safeParse(data.to).success) return deny();
    const recipient = await User.findOne({ _id: target?.holder ?? data.to, isActive: true, isEmailVerified: true }) as IUser | null;
    if (!recipient || (!target && !activeAssignments(recipient).some(a => sameTeam(a, team)))) return deny();
    if (data.action === "assign") {
      const task = await Task.create({
        ...scope, department: target?.department ?? team.department, positionId: target?.id, title: data.title, description: data.description, category: "other",
      priority: data.priority, dueDate: deadline(data.due),
        assignedTo: reference(recipient), assignedBy: reference(user),
      });
      if (String(user._id) !== String(recipient._id) || target?.id !== user.organization?.selected) {
        await Notification.create({ type: "task_assigned", title: "New task",
          message: user.name + " assigned you a task.", recipient: reference(recipient), actor: reference(user),
          metadata: { position: target?.id }, task: { taskId: task._id, title: task.title }, actionUrl: "/dashboard/workspace?area=tasks&item=" + task._id,
        }).catch(() => console.error("Could not send task notification"));
      }
    } else {
      if (!finance || !isAdministrator(user.role) || external(recipient.role)) return deny();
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
      : { ...(user.organization ? positionTasks(user, true) : scope), "assignedTo.userId": user._id, status: { $in: ["pending", "in_progress"] } };
    const patch = data.action === "review" ? { reviewedBy: String(user._id) }
      : { status: data.status, completedAt: data.status === "completed" ? new Date() : null };
    const result = await Task.updateOne({ _id: data.id, pathwayId: { $exists: false }, ...match }, { $set: patch });
    if (!result.modifiedCount) return deny();
  } else if (!finance) {
    return deny();
  } else if (data.action === "draft") {
    if (!can("draft")) return deny();
    const fields = { title: data.title, description: data.description, amount: data.amount };
    if (data.id) {
      const result = await FinancialRecord.updateOne({
        _id: data.id, project: team.project || { $in: ["", null] }, status: "draft", type: data.type,
        ...visibleRecords(user, true), generatorId: { $exists: false },
      }, { $set: fields });
      if (!result.matchedCount) return deny();
    } else {
      await createDraft(user, fields, data.type, team.project);
    }
  } else if (data.action === "submit") {
    if (!can("draft")) return deny();
    const result = await FinancialRecord.updateOne({
      _id: data.id, project: team.project || { $in: ["", null] }, status: "draft", ...visibleRecords(user, true), generatorId: { $exists: false },
    }, { $set: { status: "pending", dateSubmitted: new Date() } });
    if (!result.modifiedCount) return deny();
  } else if (data.action === "approve") {
    if (!isAdministrator(user.role) || !can("approve")) return deny();
    const result = await FinancialRecord.updateOne({
      ...financeScope(team, user), _id: data.id, status: "pending", submittedBy: { $ne: user._id },
      type: "expenditure", currency: "KES", amount: { $lte: team.approvalLimit },
    }, { $set: { status: "approved", approvedBy: user._id, dateApproved: new Date(), reviewerName: actorName(user), reviewedAt: new Date() } });
    if (!result.modifiedCount) return deny("Check the approval limit, record status and submitter.");
  }
  return NextResponse.json({ message: "Saved." });
}

export const GET = withAuth(list);
export const POST = withAuth(change);
