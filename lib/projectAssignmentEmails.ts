import { renderEmail, sender, type Templates } from "./assignmentTemplates";
import { getAssignmentTemplates } from "./assignmentTemplateStore";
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
    result.push({ key, title, ...(department && { department }) });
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

// MongoDB can store absent fields as null and reorder object keys.
function roleKey(role: Role) {
  return JSON.stringify([role.key, role.title, role.department || ""]);
}

function label(role: Role) {
  return role.department ? role.title + " (" + role.department + ")" : role.title;
}

export async function queueProjectAssignments(session: ClientSession, user: IUser, project: StoredProject,
  previous?: StoredProject, transfer?: { key: string; holder: string }, recipientId?: string) {
  const old = new Set(previous ? roles(previous).filter(r => r.key !== transfer?.key).map(roleKey) : []);
  const previousMembers = new Set(previous?.memberPositions || previous?.members);
  const added = roles(project).filter(r => !old.has(roleKey(r)) &&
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

function assignmentEmail(name: string, project: string, assigned: Role[], link: string, templates: Templates) {
  const titles = [...new Set(assigned.map(label))];
  const kind = assigned.some(r => r.title === "Project owner") ? "owner" :
    assigned.some(r => r.title === "Chief Specialist") ? "chief" : "member";
  return renderEmail(templates[kind], { name, project, role: titles[0], roles: titles.join("\n") }, link);
}

export async function sendProjectAssignments(projectId?: string, noticeId?: string) {
  const now = Date.now();
  const query = {
    ...(projectId || noticeId ? { type: "project_assignment" } : {
      $and: [{ $or: [{ type: "project_assignment" }, { type: "role_changed", "metadata.appointmentMail": true }] }],
    }),
    ...(noticeId && { _id: noticeId }), ...(projectId && { "metadata.project": projectId }),
    $or: [
      { "metadata.emailStatus": { $in: ["pending", "retry"] } },
      { "metadata.emailStatus": "sending", "metadata.claimedAt": { $lt: new Date(now - 600000) } },
    ],
  };
  const queue = await Notification.find(query).sort({ "metadata.claimedAt": 1, createdAt: 1 }).limit(50).lean();
  if (!queue.length) return;
  const templates = await getAssignmentTemplates();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const mail = apiKey ? new Resend(apiKey) : undefined;
  for (const item of queue) {
    const claim = await Notification.updateOne({ _id: item._id, ...query }, {
      $set: { "metadata.emailStatus": "sending", "metadata.claimedAt": new Date() },
    });
    if (!claim.modifiedCount) continue;
    let status = "skipped";
    let problem = "The account, verified email or assignment has changed.";
    let providerId = "";
    try {
      const holder = String(item.recipient.userId);
      const account = await User.findOne({ _id: holder, isActive: true, isEmailVerified: true, email: item.recipient.email }).select("name email");
      if (account && item.actionUrl) {
        const { company } = await organizationStore();
        const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 } });
        const positions = state?.positions.filter(p => p.holder === holder && inTerm(p)) || [];
        let content: { subject: string; text: string; html?: string } | undefined;
        if (item.type === "role_changed" && item.metadata?.appointmentMail) {
          const position = positions.find(p => p.id === item.metadata?.position && p.title === item.metadata?.appointmentTitle);
          if (position) content = renderEmail(templates.appointment, {
            name: account.name, role: position.title, department: position.department,
          }, "https://admin.lunadynamic.com/dashboard/position");
        } else if (item.type === "project_assignment") {
          const project = await Project.findById(item.metadata!.project).lean<StoredProject>();
          if (project?.members.includes(holder)) {
            const keys = new Set([holder, ...positions.map(p => p.id)]);
            const current = new Set(roles(project).map(roleKey));
            const valid = (item.metadata!.roles as Role[]).filter(r => keys.has(r.key) && current.has(roleKey(r)));
            if (valid.length) content = assignmentEmail(account.name, project.name, valid,
              new URL(item.actionUrl, "https://admin.lunadynamic.com").href, templates);
          }
        }
        if (content && !mail) {
          status = "failed";
          problem = "The mail service is missing its API key.";
        } else if (content && mail) {
          const { data, error } = await mail.emails.send({
            from: sender, to: account.email, ...content,
          }, { idempotencyKey: "project-assignment/" + String(item._id) });
          if (error) {
            status = ["rate_limit_exceeded", "application_error", "internal_server_error", "concurrent_idempotent_requests"].includes(error.name)
              ? "retry" : "failed";
            problem = /domain/i.test(error.message) && /verif/i.test(error.message)
              ? "Verify the lunadynamic.com sender domain in Resend." : "Resend reported " + error.name + ".";
          } else if (data?.id) {
            status = "sent";
            providerId = data.id;
            problem = "";
          } else {
            status = "retry";
            problem = "Resend returned no delivery reference.";
          }
        }
      }
    } catch {
      status = "retry";
      problem = "Could not complete the assignment email request.";
    }
    await Notification.updateOne({ _id: item._id }, {
      $set: { "metadata.emailStatus": status, "metadata.emailProblem": problem, "metadata.providerId": providerId, "metadata.templateVersion": templates.version },
      $inc: { "metadata.emailAttempts": 1 },
    });
  }
}
