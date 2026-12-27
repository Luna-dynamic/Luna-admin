import { Resend } from "resend";
import { membershipFiles } from "./membershipDocuments";
import { documentTypes, documentLabels, type DocumentType } from "./membershipTemplates";
import type { ClientSession } from "mongoose";
import Notification from "@/models/Notification";
import User, { type IUser } from "@/models/User";

type Notice = {
  recipient: IUser;
  position?: string;
  title: string;
  message: string;
  welcome?: boolean;
  documents?: DocumentType[];
  requestId?: string;
};

export async function notifyRegistration(session: ClientSession, actor: IUser, holder: string, notices: Notice[]) {
  if (!notices.length) return [];
  const person = (user: IUser) => ({ userId: user._id, name: user.name, email: user.email });
  const records = await Notification.insertMany(notices.map(n => ({
    ...(n.requestId && { _id: n.requestId }),
    type: "role_changed", priority: "high", title: n.title, message: n.message,
    actor: person(actor), recipient: person(n.recipient),
    actionUrl: n.documents ? "/profile" : n.welcome ? "/dashboard" : n.position ? "/dashboard/organization?tab=Registrations&holder=" + holder : "/dashboard/position",
    metadata: { position: n.position || holder, registration: holder, registrationMail: true,
      welcome: !!n.welcome, ...(n.documents && { resendDocuments: n.documents }), emailStatus: "pending" },
  })), { session });
  return records.map(item => String(item._id));
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function deliveryProblem(error: { name: string; message: string }) {
  const description = error.message.toLowerCase();
  if (description.includes("domain") && description.includes("verif")) return "The sender domain needs verification in Resend.";
  if (description.includes("testing emails")) return "The sender is restricted to test recipients. Use a verified domain.";
  if (error.name === "invalid_from_address") return "Check the sender address in the mail settings.";
  if (error.name === "missing_api_key" || error.name.toLowerCase() === "invalid_api_key") return "The mail service rejected its API key.";
  if (error.name === "rate_limit_exceeded" || description.includes("quota")) return "Resend reached a sending limit.";
  if (error.name === "validation_error" || error.name === "invalid_parameter") return "Resend rejected the address or message.";
  return "The mail service could not accept this message.";
}

export async function hasNewerNotice(item: { recipient: { userId: unknown }; createdAt: Date; metadata?: Record<string, unknown> }) {
  return !!await Notification.exists({
    "metadata.registrationMail": true,
    "metadata.registration": item.metadata?.registration,
    "metadata.resendDocuments": item.metadata?.resendDocuments ?? { $exists: false },
    "recipient.userId": item.recipient.userId,
    createdAt: { $gt: item.createdAt },
  });
}

// Apply the current wording to older queued messages and reviewer notes at send time.
export function registrationEmailCopy(value: string) {
  return value.split(/(https?:\/\/\S+)/i).map((part, index) => index % 2 ? part : part
    .replace(/\bSupervisor assignment changed\b/gi, "Registration moved to another supervisor")
    .replace(/\bproposed assignment\b/gi, "registration")
    .replace(/\b(?:re)?assignment(s?)\b/gi, "registration$1")).join("");
}

function registrationUrl(path: string) {
  const fallback = "https://admin.lunadynamic.com";
  try {
    const origin = new URL(process.env.APP_ORIGIN?.trim() || fallback);
    return new URL(path, origin).href;
  } catch {
    return new URL(path, fallback).href;
  }
}

export async function sendRegistrationEmails(holder?: string, ids?: string[]) {
  const now = new Date();
  const query = {
    "metadata.registrationMail": true,
    ...(holder && { "metadata.registration": holder }),
    ...(ids && { _id: { $in: ids } }),
    $or: [
      { "metadata.emailStatus": { $in: ["pending", "retry"] } },
      { "metadata.emailStatus": "sending", "metadata.claimedAt": { $lt: new Date(now.getTime() - 10 * 60000) } },
    ],
  };
  const queue = await Notification.find(query).sort({ createdAt: 1 }).limit(30).lean();
  if (!queue.length) return;
  const key = process.env.RESEND_API_KEY?.trim();
  const mail = key ? new Resend(key) : undefined;
  for (const item of queue) {
    const claimed = await Notification.updateOne({ _id: item._id, ...query }, {
      $set: { "metadata.emailStatus": "sending", "metadata.claimedAt": new Date() },
    });
    if (!claimed.modifiedCount) continue;
    let status = "skipped";
    let problem = "The recipient account or verified email has changed.";
    let providerId = "";
    try {
      const person = await User.findOne({ _id: item.recipient.userId, email: item.recipient.email,
        isActive: true, isEmailVerified: true }).select("email");
      if ((!ids || item.metadata?.emailStatus === "retry") && await hasNewerNotice(item)) {
        status = "superseded";
        problem = "";
      } else if (!mail) {
        status = "failed";
        problem = "The mail service is missing its API key.";
      } else if (person && item.actionUrl) {
        const link = registrationUrl(item.actionUrl);
        const welcome = !!item.metadata?.welcome;
        const resend: DocumentType[] | undefined = item.metadata?.resendDocuments;
        const selected = welcome ? documentTypes : resend;
        const files = selected ? await membershipFiles(String(person._id), item.metadata?.position) : undefined;
        if (resend && (!files || resend.some(type => !files[type]))) {
          await Notification.updateOne({ _id: item._id }, {
            $set: { "metadata.emailStatus": "failed", "metadata.emailProblem": "The original membership documents are unavailable." },
            $inc: { "metadata.emailAttempts": 1 },
          });
          continue;
        }
        const attachments = files && selected?.map(type => ({
          filename: documentLabels[type] + ".pdf", content: Buffer.from(files[type].buffer).toString("base64"),
          contentType: "application/pdf",
        }));
        const subject = registrationEmailCopy(item.title);
        const message = registrationEmailCopy(item.message);
        const greeting = "Dear " + item.recipient.name + ",";
        const body = welcome
          ? "Welcome to Luna Dynamics! We’re so glad you’re here. Your registration is complete, and you’re officially part of our team.\n\n" +
            message + (attachments ? "\n\nYour membership certificate and service agreement are attached. You can also download them from My profile." : "") + "\n\nWe’re excited to learn from you and see what we’ll accomplish together. Take your time getting to know your workspace, and please reach out to your supervisor whenever you need a hand."
          : message;
        const action = resend ? "Open my profile" : welcome ? "Open your workspace" : item.actionUrl.startsWith("/dashboard/organization") ? "Review applicant profile" : "View registration status";
        const closing = welcome ? "With a warm welcome,\nThe Luna Dynamics team" : "Luna Dynamics";
        const text = [greeting, body, action + "\n" + link, closing].join("\n\n");
        const html = `<div style="font-family:Arial,sans-serif;color:#142752;line-height:1.6;max-width:620px;margin:auto;padding:24px">
          <div style="border-top:4px solid #1755b5;padding-top:18px;font-weight:bold;letter-spacing:2px">LUNA DYNAMICS</div>
          <h1 style="font-size:24px;color:#163e88">${escape(subject)}</h1><p>${escape(greeting)}</p>
          <p>${escape(body).replaceAll("\n", "<br>")}</p>
          <p><a href="${escape(link)}" style="display:inline-block;background:#1755b5;border-radius:8px;color:#fff;padding:12px 20px;text-decoration:none">${action}</a></p>
          <p>${escape(closing).replaceAll("\n", "<br>")}</p></div>`;
        const { data, error } = await mail.emails.send({
          from: process.env.FROM_EMAIL?.trim() || "no-reply@lunadynamic.com",
          to: person.email, subject, text, html, attachments,
        }, { idempotencyKey: "registration/" + String(item._id) });
        if (error) {
          problem = deliveryProblem(error);
          status = ["rate_limit_exceeded", "application_error", "internal_server_error", "concurrent_idempotent_requests"].includes(error.name)
            ? "retry" : "failed";
        } else if (data?.id) {
          status = "sent";
          providerId = data.id;
          problem = "";
        } else {
          status = "retry";
          problem = "No delivery reference was returned by Resend.";
        }
      }
    } catch {
      status = "retry";
      problem = "The mail service could not be reached.";
    }
    await Notification.updateOne({ _id: item._id }, {
      $set: { "metadata.emailStatus": status, "metadata.emailProblem": problem, "metadata.providerId": providerId },
      $inc: { "metadata.emailAttempts": 1 },
    });
  }
}

export async function deliverNotices(holder: string, ids: string[]) {
  try {
    await sendRegistrationEmails(holder, ids);
    const results = await Notification.find({ _id: { $in: ids } }).select("metadata.emailStatus").lean();
    if (results.length === ids.length && results.every(item => item.metadata?.emailStatus === "sent")) {
      return "Resend accepted the email" + (ids.length === 1 ? "." : "s.");
    }
    return "Some emails need attention. Check Email delivery for the latest status.";
  } catch {
    console.error("Registration email delivery failed");
    return "Email delivery is pending. Check Email delivery for the latest status.";
  }
}
