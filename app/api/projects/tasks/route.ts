import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { canPlanTasks, deadline, type ProjectTask } from "@/lib/projects";
import { visibleWorkstreams, rightsFor, projectPeople, isMember, canManageProjects, type StoredProject } from "@/lib/projectAccess";
import { changeProject, requireProject, projectFailure } from "@/lib/projectMutation";
import { assignTask } from "@/lib/taskActions";
import User, { IUser } from "@/models/User";
import Task from "@/models/Task";
import Notification from "@/models/Notification";
import type { ClientSession } from "mongoose";

type Request = NextRequest & { user: IUser };
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const estimates = { weight: z.coerce.number().int().min(1).max(10000).optional(),
  hours: z.coerce.number().min(0).max(10000).optional() };
const input = z.object({ ...estimates,
  project: id.optional(), to: z.union([id, z.string().uuid()]), title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000), due: z.union([z.string().date(), z.literal("")]),
  priority: z.enum(["low", "medium", "high", "urgent"]), milestoneId: z.string().uuid().optional(),
});
const deny = (message = "Task unavailable.", status = 403) => NextResponse.json({ message }, { status });
const ref = (p: IUser) => ({ userId: p._id, name: p.name, email: p.email, role: p.role });

async function resolveAssignee(user: IUser, to: string, p?: StoredProject, session?: ClientSession, milestoneId?: string) {
  const positions = (await projectPeople(user, session)).filter(pos => pos.rank < 8 && (!p || isMember(p, pos, user)));
  const matches = positions.filter(pos => pos.id === to || pos.holder === to);
  const target = matches.length === 1 ? matches[0] : undefined;
  requireProject(!user.organization || target, "Choose a single assigned position.");
  if (p && target) {
    const streams = p.workstreams?.filter(w => w.position === target.id);
    requireProject(!streams?.length || streams.some(w => w.milestone === milestoneId), "Choose a permitted workstream.");
  }
  const recipientId = target?.holder || to;
  requireProject(id.safeParse(recipientId).success && (!p || p.members.includes(recipientId)), "Choose a project member.");
  const recipient = await User.findOne({ _id: recipientId, isActive: true, isEmailVerified: true }).session(session || null);
  requireProject(recipient, "Choose a verified, active member.");
  return { recipient, target };
}

async function notifyAssignment(user: IUser, recipient: IUser, position: string | undefined, project: string,
  milestoneId: string | undefined, title: string, taskId: string, session?: ClientSession) {
  if (String(recipient._id) !== String(user._id) || position !== user.organization?.selected) {
    await Notification.create([{ type: "task_assigned", title: "New task", message: user.name + " assigned you a task.",
      actor: ref(user), recipient: ref(recipient), metadata: { position },
      task: { title, taskId }, actionUrl: "/dashboard/projects/" + project + "?tab=Milestones" + (milestoneId ? "&milestone=" + milestoneId : "") }], { session });
  }
}

async function create(request: Request) {
  const { user } = request;
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return deny("Check the task details and assignee.", 400);
  const { project, title, description, due, priority, milestoneId, to, hours, weight } = parsed.data;
  if (!canManageProjects(user)) return deny();
  await connectDB();
  async function assign(p?: StoredProject, session?: ClientSession) {
    if (p) {
      const rights = rightsFor(user, p);
      const planning = canPlanTasks(p,rights);
      requireProject(rights.manage && (rights.execute || planning), "Task assignment is unavailable at this phase.");
      requireProject(!planning || milestoneId, "Choose a milestone.", 400);
      requireProject(!p.decisions?.some(d => d.kind === "gate" && d.state === "Pending"), "A phase review is pending.", 409);
      requireProject(!p.baseline || milestoneId, "Choose a milestone.", 400);
      const milestone = p.milestones.find(m => m.id === milestoneId);
      requireProject(!milestone?.hiddenSections?.includes("Tasks"), "Task creation is disabled for this milestone.", 409);
      requireProject(!milestoneId || milestone && !milestone.done && (planning || !milestone.dependsOn?.some(id =>
        !p.milestones.some(m => m.id === id && m.done))), "Choose a milestone with completed prerequisites.", 400);
      requireProject(!p.decisions?.some(d => d.state === "Pending" && (d.kind === "plan" ||
        d.kind === "milestone" && d.target === milestoneId)), "This milestone is under review.", 409);
    }
    const { target, recipient } = await resolveAssignee(user, to, p, session, milestoneId);
    if (!project) {
      const task = await assignTask(user, recipient, { title, description, priority, dueDate: deadline(due),
        category: "other", positionId: target?.id, department: target?.department || "", project: "" });
      return { description: "Assigned task", result: { taskId: String(task._id) } };
    }
    const [task] = await Task.create([{ hours, weight, title, description, priority, dueDate: deadline(due), category: "other",
      assignedTo: ref(recipient), assignedBy: ref(user), assignedByPositionId: user.organization?.selected,
      positionId: target?.id, pathwayId: project, milestoneId }], { session });
    await notifyAssignment(user, recipient, target?.id, project, milestoneId, title, String(task._id), session);
    return { milestoneId, description: "Assigned " + title + " to " + recipient.name, result: { taskId: String(task._id) } };
  }
  if (!project) {
    try { return NextResponse.json({ id: (await assign()).result.taskId }, { status: 201 }); }
    catch (e) { return projectFailure(e); }
  }
  return changeProject(user, project, undefined, assign, 201);
}

const updateInput = z.object({ ...estimates, project: id, task: id, revision: z.number().int().nonnegative().optional(),
  status: z.enum(["pending", "in_progress", "completed", "cancelled"]).optional(),
  to: input.shape.to.optional(),
  action: z.enum(["estimate", "return", "reassign", "log", "peer", "technical", "confirm"]).optional(), message: z.string().trim().min(1).max(1000).optional(),
}).refine(value => !!value.status !== !!value.action);

async function update(request: Request) {
  const { user } = request;
  const parsed = updateInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return deny("Check the task update.", 400);
  const { project, task, revision, status, action, message } = parsed.data;
  return changeProject(user, project, revision, async (p, session) => {
    const rights = rightsFor(user, p);
    const planning = canPlanTasks(p,rights) && action === "reassign";
    requireProject((rights.execute || planning) && !p.decisions?.some(d => d.kind === "gate" && d.state === "Pending"), "Work is locked.");
    const streams = visibleWorkstreams(user, p);
    const current = await Task.findOne({ _id: task, pathwayId: project, ...(streams && { milestoneId: { $in: streams } }) }).session(session).lean<ProjectTask>();
    requireProject(current, "Task unavailable.");
    if(planning)requireProject(current.milestoneId && current.status==="pending","Only pending milestone tasks can be reassigned before work starts.",409);
    requireProject(!p.decisions?.some(d => d.state === "Pending" && (d.kind === "plan" ||
      d.kind === "milestone" && d.target === current.milestoneId)), "This work is under review.", 409);
    const milestone = p.milestones.find(m => m.id === current.milestoneId);
    requireProject(!current.milestoneId || milestone && !milestone.done &&
      (planning || !milestone.dependsOn?.some(id => !p.milestones.some(m => m.id === id && m.done))),
      "This milestone is closed or blocked.", 409);
    const own = String(current.assignedTo.userId) === String(user._id) &&
      (!current.positionId || current.positionId === user.organization?.selected);
    const independent = String(current.assignedTo.userId) !== String(user._id);
    const patch: Record<string, unknown> = {};
    let description = "";
    if (action === "estimate") {
      const { weight, hours } = parsed.data;
      requireProject(rights.manage && weight && hours !== undefined && ["pending","in_progress"].includes(current.status),
        "Managers can estimate open tasks.");
      patch.$set = { weight, hours };
      description = "Updated estimate to " + hours + " hours and weight " + weight;
    } else if (action === "reassign") {
      const to = parsed.data.to;
      requireProject(to && rights.manage && canManageProjects(user) && ["pending", "in_progress"].includes(current.status),
        "Only management can reassign open work.");
      const { target, recipient } = await resolveAssignee(user, to, p, session, current.milestoneId);
      requireProject(String(recipient._id) !== String(current.assignedTo.userId) || target?.id !== current.positionId,
        "Choose a different assignee.", 400);
      patch.$set = { assignedTo: ref(recipient), assignedBy: ref(user), assignedByPositionId: user.organization?.selected,
        positionId: target?.id, status: "pending" };
      await notifyAssignment(user, recipient, target?.id, project, current.milestoneId, current.title, task, session);
      description = "Reassigned from " + current.assignedTo.name + " to " + recipient.name;
    } else if (status) {
      requireProject(rights.manage || (own && ["pending", "in_progress"].includes(current.status) &&
        ["completed", "in_progress"].includes(status)), "Only the assigned position can update this task.");
      const completed = status === "completed" ? new Date() : null;
      patch.$set = { status, completedAt: completed, reviewSince: completed };
      patch.$unset = { peerReview: "", technicalApproval: "", confirmed: "", ...(completed && { correction: "" }) };
      if (completed && current.correction) patch.$push = { logs: { actor: user.name, at: completed, message: "Resubmitted for technical review" } };
      description = "Changed status to " + status.replace("_", " ");
    } else if (action === "log") {
      requireProject(message && (own || rights.manage), "Enter a progress update for your work.");
      patch.$push = { logs: { actor: user.name, at: new Date(), message } };
      description = "Logged progress";
    } else {
      requireProject(independent && current.status === "completed" && !current.confirmed, "A separate reviewer is required.");
      if (action === "return") {
        requireProject(message && message.length >= 3 && (current.technicalApproval ? rights.manage : rights.technical),
          "Only the current reviewer can return work with a reason.");
        const stage = current.technicalApproval ? "Management" : "Technical";
        patch.$set = { status: "in_progress", correction: message };
        patch.$unset = { completedAt: "", technicalApproval: "", confirmed: "", peerReview: "", reviewSince: "" };
        patch.$push = { logs: { actor: user.name, at: new Date(), message: stage + " review returned · " + message } };
        description = stage + " review requested corrections";
        await Notification.create([{ type: "task_status_changed", priority: "high", title: "Changes requested",
          message, actor: ref(user), recipient: current.assignedTo, metadata: { position: current.positionId },
          task: { title: current.title, taskId: current._id },
          actionUrl: "/dashboard/projects/" + project + "?tab=Milestones&milestone=" + current.milestoneId }], { session });
      } else if (action === "peer") {
        requireProject(message && rights.tier === 4 && !current.technicalApproval, "Add a peer review before technical approval.");
        patch.$set = { peerReview: user.name + " · " + message };
        description = "Submitted peer review";
      } else if (action === "technical") {
        requireProject(rights.technical && !current.technicalApproval, "A senior specialist must sign.");
        patch.$set = { technicalApproval: user.name, reviewSince: new Date() };
        description = "Approved technical work";
      } else {
        requireProject(rights.manage && current.technicalApproval, "Obtain technical approval before management review.");
        patch.$set = { confirmed: user.name };
        description = "Confirmed deliverable";
      }
    }
    await Task.updateOne({ _id: task, pathwayId: project }, patch, { session });
    return { milestoneId: current.milestoneId, description: description + " · " + current.title, evidence: { task, action, status, message } };
  });
}
export const POST = withAuth(create);
export const PUT = withAuth(update);
