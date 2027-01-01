import { connectDB } from "@/lib/db";
import Notification from "@/models/Notification";
import Task from "@/models/Task";
import Project from "@/models/Project";
import { sendProjectAssignments } from "./projectAssignmentEmails";
import { sendMentionEmails } from "./projectMentionEmails";
import { sendRegistrationEmails } from "./registrationMail";
import { organizationStore } from "./organizationStore";
import type { MilestoneSpace } from "./milestoneSections";
import { milestoneAlerts, type ScheduledTask } from "./milestoneReminders";
import { notifyMilestones } from "./projectNotifications";
import { deadline, businessDate } from "./projects";
import type { StoredProject } from "./projectAccess";

export class NotificationScheduler {
  static async processAllScheduledNotifications() {
    const db = await connectDB();
    await sendRegistrationEmails();
    const now = new Date();
    const cutoff = new Date(now.getTime() - 24 * 3600000);
    const tasks = await Task.find({
      dueDate: { $lte: new Date(now.getTime() + 24 * 3600000) },
      status: { $in: ["pending", "in_progress"] },
    }).select("title dueDate assignedBy assignedTo positionId pathwayId milestoneId").lean();
    let sent = 0;
    for (const task of tasks) {
      const overdue = task.dueDate! < now;
      const field = overdue ? "lastOverdueNotification" : "lastDueSoonNotification";
      const created = await db.connection.transaction(async session => {
        const claimed = await Task.updateOne({
          _id: task._id, dueDate: task.dueDate, "assignedTo.userId": task.assignedTo.userId,
          status: { $in: ["pending", "in_progress"] },
          $or: [{ [field]: { $exists: false } }, { [field]: { $lt: cutoff } }],
        }, { $set: { [field]: now } }, { session });
        if (!claimed.modifiedCount) return false;
        await Notification.create([{
          type: overdue ? "task_overdue" : "task_due_soon", priority: overdue ? "high" : "medium",
          title: overdue ? "Overdue task" : "Due within 24 hours", message: task.title,
          actor: task.assignedBy, recipient: task.assignedTo, metadata: { position: task.positionId },
          task: { taskId: task._id, title: task.title },
          actionUrl: task.pathwayId ? "/dashboard/projects/" + task.pathwayId + "?tab=Milestones" + (task.milestoneId ? "&milestone=" + task.milestoneId : "") :
            "/dashboard/workspace?area=tasks&item=" + task._id,
        }], { session });
        return true;
      });
      if (created) sent++;
    }
    const tomorrow = new Date(Date.parse(businessDate()) + 86400000).toISOString().slice(0, 10);
    const projects = await Project.find({
      status: { $in: ["Draft", "Planning", "Active"] },
      milestones: { $elemMatch: { done: false, due: { $gt: "", $lte: tomorrow } } },
    }).select("milestones members").lean<StoredProject[]>();
    for (const p of projects) {
      const project = String(p._id);
      for (const m of p.milestones.filter(m => !m.done && m.due && m.due <= tomorrow)) {
        const overdue = deadline(m.due)! < now;
        const key = [project, m.id, m.due, overdue ? "overdue" : "soon"].join(":");
        const created = await db.connection.transaction(async session => {
          const current = await Project.findOne({ _id: p._id, status: { $in: ["Draft", "Planning", "Active"] },
            milestones: { $elemMatch: { id: m.id, due: m.due, done: false } } }).session(session).lean<StoredProject>();
          if (!current) return false;
          const claim = await db.connection.db!.collection<{ _id: string; at: Date }>("milestone_reminders")
            .updateOne({ _id: key }, { $setOnInsert: { at: now } }, { upsert: true, session });
          if (!claim.upsertedCount) return false;
          await notifyMilestones(session, project, current.members, current.milestones, [m.id],
            (overdue ? "Milestone overdue · " : "Milestone due soon · ") + m.due);
          return true;
        });
        if (created) sent++;
      }
    }
    const active = await Project.find({ status: { $in: ["Active","Planning","Draft"] },
      milestones: { $elemMatch: { done: false } } })
      .select("revision milestones members memberPositions owner leadPosition decisions workstreams").lean<StoredProject[]>();
    const ids = active.map(p => String(p._id));
    const { company } = await organizationStore();
    const [org, work, spaces] = await Promise.all([
      company.findOne({ _id: "company" }, { projection: { positions: 1 } }),
      Task.find({ pathwayId: { $in: ids }, milestoneId: { $exists: true }, status: { $ne: "cancelled" },
        confirmed: { $in: [null,""] } }).select("title pathwayId milestoneId status dueDate assignedTo.userId positionId technicalApproval completedAt reviewSince")
        .lean<ScheduledTask[]>(),
      db.connection.db!.collection("milestone_spaces").find({ project: { $in: ids } })
        .project<MilestoneSpace>({ project: 1, milestone: 1, "sections.fields.id": 1, "sections.fields.owner": 1,
          "sections.fields.versions.at": 1, "sections.fields.versions.user": 1, "sections.fields.versions.review": 1 }).toArray(),
    ]);
    for (const p of active) {
      const project = String(p._id);
      const alerts = milestoneAlerts(p, org?.positions || [], work.filter(t => t.pathwayId === project),
        spaces.filter(s => s.project === project), now);
      if (!alerts.length) continue;
      sent += await db.connection.transaction(async session => {
        if (!await Project.exists({ _id: p._id, revision: p.revision ?? { $exists: false } }).session(session)) return 0;
        let count = 0;
        const claims = db.connection.db!.collection<{ _id: string; at: Date }>("milestone_reminders");
        for (const alert of alerts) {
          const claim = await claims.updateOne({ _id: alert.id }, { $setOnInsert: { at: now } }, { upsert: true, session });
          if (!claim.upsertedCount) continue;
          await notifyMilestones(session, project, alert.recipients, p.milestones, [alert.milestone], alert.message);
          count++;
        }
        return count;
      });
    }
    await sendProjectAssignments();
    await sendMentionEmails();
    return { sent };
  }
}
