import Notification from "@/models/Notification";
import User, { type IUser } from "@/models/User";
import { sendProjectMention } from "./email";
import { loadAccess } from "./organizationStore";
import { getProject, projectMember, discussionAccess } from "./projectAccess";

// Notifications are committed with the comment. Only send mail after the transaction succeeds.
export async function sendMentionEmails(comment?: string) {
  const query = {
    type: "project_mention", "metadata.emailStatus": { $in: ["pending", "retry"] },
    createdAt: { $gte: new Date(Date.now() - 24 * 3600000) },
    ...(comment && { "metadata.comment": comment }),
  };
  const queue = await Notification.find(query).limit(20).sort({ createdAt: 1 }).lean();
  for (const item of queue) {
    const claimed = await Notification.updateOne({ _id: item._id, ...query }, { $set: { "metadata.emailStatus": "sending" } });
    if (!claimed.modifiedCount) continue;
    let status = "skipped";
    try {
      const account = await User.findOne({ _id: item.recipient.userId, isActive: true, isEmailVerified: true }).lean<IUser>();
      if (account && item.actionUrl && item.metadata) {
        const user = await loadAccess(account);
        const project = await getProject(user, item.metadata.project);
        if (project && (item.metadata.milestone ? projectMember(user, project) : discussionAccess(user, project).allowed)) {
          await sendProjectMention(account.email, item.actor?.name || "A project member", item.actionUrl, String(item._id));
          status = "sent";
        }
      }
    } catch {
      status = "retry";
    }
    await Notification.updateOne({ _id: item._id }, { $set: { "metadata.emailStatus": status } });
  }
}
