import { Resend } from "resend";
import type { ClientSession } from "mongoose";
import Notification from "@/models/Notification";
import User, { type IUser } from "@/models/User";

type Notice = {
  recipient: IUser;
  position?: string;
  title: string;
  message: string;
  welcome?: boolean;
};

export async function notifyRegistration(session: ClientSession, actor: IUser, holder: string, notices: Notice[]) {
  if (!notices.length) return;
  const person = (user: IUser) => ({ userId: user._id, name: user.name, email: user.email });
  await Notification.insertMany(notices.map(n => ({
    type: "role_changed", priority: "high", title: n.title, message: n.message,
    actor: person(actor), recipient: person(n.recipient),
    actionUrl: n.welcome ? "/dashboard" : n.position ? "/dashboard/organization?tab=Registrations&holder=" + holder : "/dashboard/position",
    metadata: { position: n.position || holder, registration: holder, registrationMail: true,
      welcome: !!n.welcome, emailStatus: "pending" },
  })), { session });
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export async function sendRegistrationEmails(holder?: string) {
  const now = new Date();
  const query = {
    "metadata.registrationMail": true,
    ...(holder && { "metadata.registration": holder }),
    $or: [
      { "metadata.emailStatus": { $in: ["pending", "retry"] } },
      { "metadata.emailStatus": "sending", "metadata.claimedAt": { $lt: new Date(now.getTime() - 10 * 60000) } },
    ],
  };
  const queue = await Notification.find(query).sort({ createdAt: 1 }).limit(30).lean();
  if (!queue.length) return;
  const mail = new Resend(process.env.RESEND_API_KEY);
  for (const item of queue) {
    const claimed = await Notification.updateOne({ _id: item._id, ...query }, {
      $set: { "metadata.emailStatus": "sending", "metadata.claimedAt": new Date() },
    });
    if (!claimed.modifiedCount) continue;
    let status = "skipped";
    try {
      const person = await User.findOne({ _id: item.recipient.userId, email: item.recipient.email,
        isActive: true, isEmailVerified: true }).select("email");
      if (person && item.actionUrl) {
        const link = new URL(item.actionUrl, process.env.APP_ORIGIN || "https://admin.lunadynamic.com").href;
        const welcome = !!item.metadata?.welcome;
        const greeting = "Dear " + item.recipient.name + ",";
        const body = welcome
          ? "Welcome to Luna Dynamics! We’re so glad you’re here. Your registration is complete, and you’re officially part of our team.\n\n" +
            item.message + "\n\nWe’re excited to learn from you and see what we’ll accomplish together. Take your time getting to know your workspace, and please reach out to your supervisor whenever you need a hand."
          : item.message;
        const action = welcome ? "Open your workspace" : item.actionUrl.startsWith("/dashboard/organization") ? "Review applicant profile" : "View registration status";
        const closing = welcome ? "With a warm welcome,\nThe Luna Dynamics team" : "Luna Dynamics";
        const text = [greeting, body, action + "\n" + link, closing].join("\n\n");
        const html = `<div style="font-family:Arial,sans-serif;color:#142752;line-height:1.6;max-width:620px;margin:auto;padding:24px">
          <div style="border-top:4px solid #1755b5;padding-top:18px;font-weight:bold;letter-spacing:2px">LUNA DYNAMICS</div>
          <h1 style="font-size:24px;color:#163e88">${escape(item.title)}</h1><p>${escape(greeting)}</p>
          <p>${escape(body).replaceAll("\n", "<br>")}</p>
          <p><a href="${escape(link)}" style="display:inline-block;background:#1755b5;border-radius:8px;color:#fff;padding:12px 20px;text-decoration:none">${action}</a></p>
          <p>${escape(closing).replaceAll("\n", "<br>")}</p></div>`;
        const { error } = await mail.emails.send({
          from: process.env.FROM_EMAIL || "no-reply@lunadynamic.com",
          to: person.email, subject: item.title, text, html,
        }, { idempotencyKey: "registration/" + String(item._id) });
        if (error) throw error;
        status = "sent";
      }
    } catch {
      status = "retry";
    }
    await Notification.updateOne({ _id: item._id }, { $set: { "metadata.emailStatus": status } });
  }
}
