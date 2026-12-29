import { z } from "zod";

export const kinds = ["owner", "chief", "member", "appointment"] as const;
export type Kind = typeof kinds[number];
export const labels: Record<Kind, string> = {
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
  owner: project("Thank you for taking the lead. Your team will look to you to set the direction and bring people together. We're excited to see what you'll build together."),
  chief: project("Thank you for bringing your expertise to the team. Your guidance will help our specialists turn ideas into work we can all be proud of."),
  member: project("We're glad to have your perspective on the team. When you have a moment, open the project to meet your colleagues and see where your work fits in."),
  appointment: {
    subject: "Your position at Luna Dynamics",
    body: "Dear {{name}},\n\nYour position is {{role}} in {{department}}.\n\nThe Luna Dynamics team",
  },
};

export const tokens = (kind: Kind) => kind === "appointment" ? ["name", "role", "department"] : ["name", "project", "role", "roles"];
export function problem(kind: Kind, copy: Copy) {
  if (!copy.subject.trim() || !copy.body.trim()) return "Enter a subject and a message.";
  if (/[\r\n]/.test(copy.subject)) return "Keep the subject on one line.";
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
export function renderEmail(copy: Copy, fields: { name: string; role: string; department?: string; project?: string; roles?: string }, link: string) {
  const fill = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_, key: keyof typeof fields) => fields[key] ?? "");
  const subject = fill(copy.subject).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const message = fill(copy.body);
  const action = fields.project === undefined ? "View your position" : "Open project";
  const text = message + "\n\n" + action + "\n" + link;
  const html = `<div style="font-family:Arial,sans-serif;color:#142752;line-height:1.65;max-width:600px;margin:auto;padding:24px;overflow-wrap:anywhere">
    <div style="border-top:4px solid #1755b5;padding-top:18px;font-weight:bold;letter-spacing:2px">LUNA DYNAMICS</div>
    <p>${escape(message).replace(/\r?\n/g, "<br>")}</p>
    <a style="display:inline-block;background:#1755b5;color:white;padding:12px 20px;border-radius:8px;text-decoration:none" href="${escape(link)}">${action}</a></div>`;
  return { subject, text, html };
}
