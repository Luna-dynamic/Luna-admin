import type { IUser } from "@/models/User";
import Task from "@/models/Task";
import Notification from "@/models/Notification";

const reference = (user: IUser) => ({ userId: user._id, name: user.name, email: user.email, role: user.role });

export async function assignTask(user: IUser, recipient: IUser, details: {
  title: string; description: string; category: string; priority: string; dueDate?: Date;
  department: string; project?: string; positionId?: string;
}) {
  const task = await Task.create({
    ...details, assignedByPositionId: user.organization?.selected,
    assignedBy: reference(user), assignedTo: reference(recipient),
  });
  if (String(user._id) !== String(recipient._id) || details.positionId !== user.organization?.selected) {
    await Notification.create({
      type: "task_assigned", title: "New task", message: user.name + " assigned you a task.",
      recipient: reference(recipient), actor: reference(user), metadata: { position: details.positionId },
      task: { taskId: task._id, title: task.title },
      actionUrl: (details.positionId ? "/dashboard/tasks/" : "/dashboard/workspace?area=tasks&item=") + task._id,
    }).catch(() => console.error("Could not send task notification"));
  }
  return task;
}
