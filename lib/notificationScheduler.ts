import { connectDB } from "@/lib/db";
import Notification from "@/models/Notification";
import Task from "@/models/Task";

export class NotificationScheduler {
  static async processAllScheduledNotifications() {
    const db = await connectDB();
    const now = new Date();
    const cutoff = new Date(now.getTime() - 24 * 3600000);
    const tasks = await Task.find({
      dueDate: { $lte: new Date(now.getTime() + 24 * 3600000) },
      status: { $in: ["pending", "in_progress"] },
    }).select("title dueDate assignedBy assignedTo positionId pathwayId").lean();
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
          actionUrl: task.pathwayId ? "/dashboard/projects/" + task.pathwayId + "?tab=Tasks" :
            "/dashboard/workspace?area=tasks&item=" + task._id,
        }], { session });
        return true;
      });
      if (created) sent++;
    }
    return { sent };
  }
}
