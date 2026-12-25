import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { deadline } from "@/lib/projects";
import { getProject, event, manageProject, projectPeople, canManageProjects } from "@/lib/projectAccess";
import User, { IUser } from "@/models/User";
import Project from "@/models/Project";
import Task from "@/models/Task";
import Notification from "@/models/Notification";

type Request = NextRequest & { user: IUser };
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const input = z.object({
  project: id.optional(), to: z.union([id, z.string().uuid()]), title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000), due: z.union([z.string().date(), z.literal("")]),
  priority: z.enum(["low", "medium", "high", "urgent"]),
});
const deny = (message = "Task unavailable.", status = 403) => NextResponse.json({ message }, { status });
const ref = (p: IUser) => ({ userId: p._id, name: p.name, email: p.email, role: p.role });
async function create(request: Request) {
  const user = request.user;
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return deny("Check the task details and assignee.", 400);
  await connectDB();
  const { project, title, description, due, priority } = parsed.data;
  const pathway = project ? await getProject(user, project) : null;
  const explicit = user.organization?.branch.find(p => p.id === parsed.data.to);
  const to = explicit?.holder ?? parsed.data.to;
  if (!id.safeParse(to).success) return deny();
  if (project && (!pathway || !manageProject(user, pathway) || !pathway.members.includes(to) ||
      ["Archived", "Completed"].includes(pathway.status))) return deny("Choose a member of an open project.");
  if (!project && !canManageProjects(user)) return deny();
  const positions = projectPeople(user, pathway ?? undefined).filter(p => p.holder === to);
  const target = explicit ? positions.find(p => p.id === explicit.id) : positions.find(p => p.id === user.organization?.selected) ?? positions[0];
  if (user.organization && (!target || (!explicit && positions.length > 1 && target.id !== user.organization.selected))) return deny();
  const recipient = await User.findOne({ _id: to, isActive: true, isEmailVerified: true });
  if (!recipient) return deny("Choose a verified, active member.");
  const task = await Task.create({ title, description, assignedBy: ref(user), assignedTo: ref(recipient),
    positionId: target?.id, pathwayId: project, category: "other", dueDate: deadline(due), priority });
  if (project) await Project.updateOne({ _id: project }, {
    $push: { activity: event(user, "Assigned " + title + " to " + recipient.name) }, $inc: { revision: 1 },
  });
  if (to !== String(user._id) || target?.id !== user.organization?.selected) await Notification.create({
    type: "task_assigned", title: "New task", message: user.name + " assigned you a task.",
    actor: ref(user), recipient: ref(recipient), metadata: { position: target?.id }, task: { title, taskId: task._id },
    actionUrl: project ? "/dashboard/projects/" + project + "?tab=Tasks" : "/dashboard/workspace?area=tasks&item=" + task._id,
  }).catch(() => console.error("Task notification failed"));
  return NextResponse.json({ id: String(task._id) }, { status: 201 });
}

async function update(request: Request) {
  const user = request.user;
  const parsed = z.object({ project: id, task: id, status: z.enum(["pending", "in_progress", "completed", "cancelled"]) })
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return deny("Check the task status.", 400);
  await connectDB();
  const { task, project, status } = parsed.data;
  const pathway = await getProject(user, project);
  if (!pathway || ["Archived", "Completed"].includes(pathway.status)) return deny();
  const manager = manageProject(user, pathway);
  if (!manager && !["in_progress", "completed"].includes(status)) return deny();
  const positionScope = user.organization && !manager ? {
    $or: [{ positionId: user.organization.selected }, ...(user.organization.legacyHolders.includes(String(user._id))
      ? [{ positionId: { $exists: false } }] : [])],
  } : {};
  const changed = await Task.findOneAndUpdate({
    ...positionScope,
    _id: task, pathwayId: project, ...(!manager ? { "assignedTo.userId": user._id, status: { $in: ["pending", "in_progress"] } } : {}),
  }, { $set: { status, completedAt: status === "completed" ? new Date() : null } });
  if (!changed) return deny();
  await Project.updateOne({ _id: project }, {
    $push: { activity: event(user, changed.title + " changed to " + status.replace("_", " ")) }, $inc: { revision: 1 },
  });
  return NextResponse.json({ message: "Task updated." });
}
export const POST = withAuth(create);
export const PUT = withAuth(update);
