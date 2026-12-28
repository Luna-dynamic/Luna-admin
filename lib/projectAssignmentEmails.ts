import { Resend } from "resend";
import type { ClientSession } from "mongoose";
import Notification from "@/models/Notification";
import Project from "@/models/Project";
import User, { type IUser } from "@/models/User";
import { organizationStore } from "./organizationStore";
import { inTerm } from "./organization";
import type { StoredProject } from "./projectAccess";

type Roster = Pick<StoredProject, "owner" | "ownerPosition" | "leadPosition" | "members" | "memberPositions" | "departments" | "assignments">;
type Role = { key: string; title: string; department?: string };

function roles(project: Roster) {
  const result: Role[] = [];
  const members = new Set(project.memberPositions || project.members);
  const assignedKeys = new Set<string>();
  const add = (key: string, title: string, department?: string) => {
    if (!members.has(key) || !title) return;
    assignedKeys.add(key);
    result.push({ key, title, department });
  };
  add(project.ownerPosition || project.owner, "Project owner");
  if (project.leadPosition) add(project.leadPosition, "Chief Specialist");
  for (const role of project.assignments || []) add(role.key, role.title);
  for (const team of project.departments || []) {
    for (const key of team.members) {
      const role = team.roles?.find(r => r.key === key);
      add(key, role?.title || "Specialist", team.name);
    }
  }
  for (const key of members) {
    if (!assignedKeys.has(key)) add(key, "Project team member");
  }
  return result;
}

function label(role: Role) {
  return role.department ? role.title + " (" + role.department + ")" : role.title;
}

export async function queueProjectAssignments(session: ClientSession, user: IUser, project: StoredProject,
  previous?: StoredProject, transfer?: { key: string; holder: string }, recipientId?: string) {
  const old = new Set(previous ? roles(previous).filter(r => r.key !== transfer?.key).map(r => JSON.stringify(r)) : []);
  const previousMembers = new Set(previous?.memberPositions || previous?.members);
  const added = roles(project).filter(r => !old.has(JSON.stringify(r)) &&
    (r.title !== "Project team member" || r.key === transfer?.key || !previousMembers.has(r.key)));
  if (!added.length) return;
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" }, { session, projection: { positions: 1 } });
  const holders = new Map(state?.positions.filter(p => inTerm(p)).map(p => [p.id, p.holder]));
  if (transfer) holders.set(transfer.key, transfer.holder);
  const grouped = new Map<string, Role[]>();
  for (const role of added) {
    const holder = holders.get(role.key) || role.key;
    if (!project.members.includes(holder) || (recipientId && holder !== recipientId)) continue;
    grouped.set(holder, [...(grouped.get(holder) || []), role]);
  }
  if (!grouped.size) return;
  const accounts = await User.find({ _id: { $in: [...grouped.keys()] }, isActive: true, isEmailVerified: true })
    .select("name email").session(session).lean<IUser[]>();
  const id = String(project._id);
  const notices = accounts.map(person => {
    const assigned = grouped.get(String(person._id))!;
    const titles = [...new Set(assigned.map(label))].join(", ");
    return {
      type: "project_assignment", title: ("Your role on " + project.name).slice(0, 200),
      message: ("You've been assigned " + titles + " on " + project.name + ".").slice(0, 1000),
      recipient: { userId: person._id, name: person.name, email: person.email },
      actor: { userId: user._id, name: user.name, email: user.email },
      metadata: { project: id, roles: assigned, emailStatus: "pending" },
      actionUrl: "/dashboard/projects/" + id,
    };
  });
  if (notices.length) {
    const saved = await Notification.insertMany(notices, { session });
    return String(saved[0]._id);
  }
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function assignmentEmail(name: string, project: string, assigned: Role[], link: string) {
  const titles = [...new Set(assigned.map(label))];
  const subject = ("Welcome to " + project + " | " + titles[0]).replace(/[\r\n]+/g, " ").slice(0, 200);
  const greeting = "Dear " + name + ",";
  const intro = "We're delighted to have you on " + project + ". " +
    (titles.length > 1 ? "Here are your new roles on the team." : "Here's your new role on the team.");
  const note = assigned.some(r => r.title === "Project owner")
    ? "Thank you for taking the lead. Your team will look to you to set the direction and bring people together. We're excited to see what you'll build together."
    : assigned.some(r => r.title === "Chief Specialist")
      ? "Thank you for bringing your expertise to the team. Your guidance will help our specialists turn ideas into work we can all be proud of."
      : "We're glad to have your perspective on the team. When you have a moment, open the project to meet your colleagues and see where your work fits in.";
  const closing = "With appreciation,\nThe Luna Dynamics team";
  const text = [greeting, intro, titles.join("\n"), note, "Open project\n" + link, closing].join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;color:#142752;line-height:1.65;max-width:600px;margin:auto;padding:24px">
    <div style="border-top:4px solid #1755b5;padding-top:18px;font-weight:bold;letter-spacing:2px">LUNA DYNAMICS</div>
    <h1 style="font-size:24px;color:#163e88">Welcome to ${escape(project)}</h1>
    <p>${escape(greeting)}</p><p>${escape(intro)}</p>
    <div style="padding:16px;background:#eef5ff;border-radius:10px;color:#163e88;font-weight:bold">${titles.map(escape).join("<br>")}</div>
    <p>${escape(note)}</p>
    <p><a href="${escape(link)}" style="display:inline-block;background:#1755b5;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">Open project</a></p>
    <p>With appreciation,<br>The Luna Dynamics team</p></div>`;
  return { subject, text, html };
}

export async function sendProjectAssignments(projectId?: string, noticeId?: string) {
  const now = Date.now();
  const query = {
    type: "project_assignment", ...(noticeId && { _id: noticeId }), ...(projectId && { "metadata.project": projectId }),
    $or: [
      { "metadata.emailStatus": { $in: ["pending", "retry"] } },
      { "metadata.emailStatus": "sending", "metadata.claimedAt": { $lt: new Date(now - 600000) } },
    ],
  };
  const queue = await Notification.find(query).sort({ createdAt: 1 }).limit(50).lean();
  if (!queue.length) return;
  const mail = new Resend(process.env.RESEND_API_KEY);
  for (const item of queue) {
    const claim = await Notification.updateOne({ _id: item._id, ...query }, {
      $set: { "metadata.emailStatus": "sending", "metadata.claimedAt": new Date() },
    });
    if (!claim.modifiedCount) continue;
    let status = "skipped";
    try {
      const holder = String(item.recipient.userId);
      const account = await User.findOne({ _id: holder, isActive: true, isEmailVerified: true, email: item.recipient.email }).select("name email");
      const project = await Project.findById(item.metadata!.project).lean<StoredProject>();
      if (account && project?.members.includes(holder) && item.actionUrl) {
        const { company } = await organizationStore();
        const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 } });
        const keys = new Set([holder, ...(state?.positions.filter(p => p.holder === holder && inTerm(p)).map(p => p.id) || [])]);
        const current = new Set(roles(project).map(r => JSON.stringify(r)));
        const valid = (item.metadata!.roles as Role[]).filter(r => keys.has(r.key) && current.has(JSON.stringify(r)));
        if (valid.length) {
          const link = new URL(item.actionUrl, process.env.APP_ORIGIN?.trim() || "https://admin.lunadynamic.com").href;
          const { error } = await mail.emails.send({
            from: process.env.FROM_EMAIL?.trim() || "no-reply@lunadynamic.com", to: account.email,
            ...assignmentEmail(account.name, project.name, valid, link),
          }, { idempotencyKey: "project-assignment/" + String(item._id) });
          if (error) throw error;
          status = "sent";
        }
      }
    } catch {
      status = "retry";
    }
    await Notification.updateOne({ _id: item._id }, { $set: { "metadata.emailStatus": status } });
  }
}
