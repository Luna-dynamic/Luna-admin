import { z } from "zod";

export const kinds = ["owner", "chief", "member", "appointment", "birthday", "task", "mention", "welcome", "registration", "review", "documents", "verification", "login", "reset", "changed"] as const;
export type Kind = typeof kinds[number];
export const labels: Record<Kind, string> = {
  birthday: "Birthday", task: "Task assignment", mention: "Project mention",
  welcome: "Membership welcome", registration: "Registration update", review: "Registration review",
  documents: "Membership documents", verification: "Email verification", login: "Sign-in code",
  reset: "Password reset", changed: "Password changed",
  owner: "Project owner", chief: "Chief Specialist", member: "Project member", appointment: "Company appointment",
};
export const sender = "no-reply@lunadynamic.com";
export type Copy = { subject: string; body: string };
export type Templates = Record<Kind, Copy> & { version: number };

function project(note: string): Copy {
  return {
    subject: "Welcome to {{project}} | {{role}}",
    body: "Dear {{name}},\n\nWe're delighted to have you on {{project}}. Here is your assignment.\n\n{{roles}}\n\n" +
      note + "\n\nWith appreciation,\nThe Luna Dynamics team",
  };
}
export const defaults: Templates = {
  version: 0,
  birthday: {
    subject: "Happy birthday from Luna Dynamics",
    body: "Happy birthday, {{name}}! Wishing you a wonderful day and a rewarding year ahead. From everyone at Luna Dynamics.",
  },
  task: {
    subject: "New Task Assigned - Luna",
    body: "Dear {{name}},\n\n{{sender}} assigned you a task.\n\n{{title}}\n{{description}}\n\nThe Luna Dynamics team",
  },
  mention: {
    subject: "{{actor}} just mentioned you in a comment",
    body: "{{actor}} mentioned you in a project conversation.",
  },
  welcome: {
    subject: "{{title}}",
    body: "Dear {{name}},\n\nWelcome to Luna Dynamics! We're so glad you're here. Your registration is complete, and you're officially part of our team.\n\n{{message}}\n\nWe're excited to learn from you and see what we'll accomplish together. Please reach out to your supervisor whenever you need a hand.\n\nWith a warm welcome,\nThe Luna Dynamics team",
  },
  registration: {
    subject: "{{title}}",
    body: "Dear {{name}},\n\n{{message}}\n\nLuna Dynamics",
  },
  review: {
    subject: "{{title}}",
    body: "Dear {{name}},\n\n{{message}}\n\nLuna Dynamics",
  },
  documents: {
    subject: "{{title}}",
    body: "Dear {{name}},\n\n{{message}}\n\nLuna Dynamics",
  },
  verification: {
    subject: "Verify Your Email Address",
    body: "Thank you for registering! Use the verification code below to complete your registration. If you didn't create an account, please ignore this email.",
  },
  login: {
    subject: "Luna Admin sign-in code",
    body: "Use the code below to sign in to Luna Admin.",
  },
  reset: {
    subject: "Reset your password",
    body: "Dear {{name}},\n\nWe received a request to reset your password. If you didn't request this change, you can ignore this email.",
  },
  changed: {
    subject: "Password Changed Successfully",
    body: "Dear {{name}},\n\nYour password has been changed. If you didn't make this change, please contact your administrator immediately.",
  },
  owner: project("Thank you for taking the lead. Your team will look to you to set the direction and bring people together. We're excited to see what you'll build together."),
  chief: project("Thank you for bringing your expertise to the team. Your guidance will help our specialists turn ideas into work we can all be proud of."),
  member: project("We're glad to have your perspective on the team. When you have a moment, open the project to meet your colleagues and see where your work fits in."),
  appointment: {
    subject: "Your position at Luna Dynamics",
    body: "Dear {{name}},\n\nYour position is {{role}} in {{department}}.\n\nThe Luna Dynamics team",
  },
};

const projectFields = ["name", "project", "role", "roles"];
const registrationFields = ["name", "title", "message"];
const fields: Record<Kind, string[]> = {
  owner: projectFields, chief: projectFields, member: projectFields,
  appointment: ["name", "role", "department"], birthday: ["name"],
  task: ["name", "sender", "title", "description"], mention: ["actor"],
  registration: registrationFields, review: registrationFields, welcome: registrationFields, documents: registrationFields,
  verification: [], login: [], reset: ["name"], changed: ["name"],
};
export const tokens = (kind: Kind) => fields[kind];
export const actions: Partial<Record<Kind, string>> = {
  owner: "Open project", chief: "Open project", member: "Open project", appointment: "View your position",
  mention: "Open conversation", registration: "View registration status", review: "Review applicant profile",
  welcome: "Open your workspace", documents: "Open my profile", reset: "Reset password",
};
export const securityNotes: Partial<Record<Kind, string>> = {
  verification: "This verification code expires in 24 hours. Keep it private.",
  login: "This sign-in code expires in 10 minutes. Keep it private.",
  reset: "This reset link expires in 30 minutes. Keep it private.",
};
export function problem(kind: Kind, copy: Copy) {
  if (!copy.subject.trim() || !copy.body.trim()) return "Enter a subject and a message.";
  if (/[\r\n]/.test(copy.subject)) return "Keep the subject on one line.";
  if (tokens(kind).includes("message") && copy.subject.includes("{{message}}")) return "Keep private registration details in the message body.";
  if (tokens(kind).includes("message") && !copy.body.includes("{{message}}")) return "Keep {{message}} in the body to include the registration details.";
  if (kind === "task" && copy.subject.includes("{{description}}")) return "Keep task details in the message body.";
  if (kind === "task" && !copy.body.includes("{{title}}")) return "Keep {{title}} in the body to identify the task.";
  const text = copy.subject + "\n" + copy.body;
  const remainder = text.replace(/\{\{(\w+)\}\}/g, (token, field) => tokens(kind).includes(field) ? "" : token);
  if (/[{}]/.test(remainder)) return "Check the placeholders. Use the buttons to insert a supported field.";
  return "";
}
export const publication = z.object({
  kind: z.enum(kinds), version: z.number().int().nonnegative(),
  subject: z.string().trim().min(1).max(180), body: z.string().trim().min(1).max(6000),
}).strict();

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export function renderEmail(copy: Copy, fields: Record<string, string | undefined>, link?: string,
  action = fields.project === undefined ? "View your position" : "Open project", footer = "") {
  const fill = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_, key: keyof typeof fields) => fields[key] ?? "");
  const subject = fill(copy.subject).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const message = [fill(copy.body), footer].filter(Boolean).join("\n\n");
  const text = link ? message + "\n\n" + action + "\n" + link : message;
  const html = `<div style="font-family:Arial,sans-serif;color:#142752;line-height:1.65;max-width:600px;margin:auto;padding:24px;overflow-wrap:anywhere">
    <div style="border-top:4px solid #1755b5;padding-top:18px;font-weight:bold;letter-spacing:2px">LUNA DYNAMICS</div>
    <p>${escape(message).replace(/\r?\n/g, "<br>")}</p>
    ${link ? `<a style="display:inline-block;background:#1755b5;color:white;padding:12px 20px;border-radius:8px;text-decoration:none" href="${escape(link)}">${action}</a>` : ""}</div>`;
  return { subject, text, html };
}

export function renderNotice(kind: Kind, copy: Copy, values: Record<string, string>, options: {
  link?: string; code?: string; attached?: boolean;
} = {}) {
  const footer = [
    options.attached && "Your membership certificate and service agreement are attached. You can also download them from My profile.",
    options.code, securityNotes[kind],
  ].filter(Boolean).join("\n\n");
  return renderEmail(copy, values, options.link, actions[kind], footer);
}
