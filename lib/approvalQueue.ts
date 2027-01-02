import { z } from "zod";
import type { ClientSession } from "mongoose";
import type { Organization } from "./organization";
import type { StoredProject } from "./projectAccess";
import { phaseOf, type ProjectTask } from "./projects";
import { requiredApprovals } from "./handovers";
import { isHrVicePresident, reviewCase, reviewers } from "./registrations";
import { officers } from "./registrationStore";
import { overridableChange, overridableDecision, taskReview } from "./overridePolicy";
import User, { type IUser } from "@/models/User";

export const overrideInput = z.object({
  kind: z.enum(["position", "handover", "registration", "decision", "projectDeletion", "technical", "confirm", "assign", "personnel", "finance"]),
  id: z.string().min(1).max(100), project: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  replacement: z.string().uuid().optional(),
  assignment: z.object({ supervisor: z.string().uuid(), rank: z.number().int().min(3).max(7),
    department: z.string().trim().min(2).max(100), vicePresident: z.string().uuid().optional() }).strict().optional(),
  revision: z.number().int().nonnegative(), approve: z.boolean(), reason: z.string().trim().min(10).max(400),
}).strict().refine(v => (v.kind === "assign") === !!v.assignment && (!v.replacement || v.kind === "position" && v.approve));
export type Override = z.infer<typeof overrideInput>;
export type Review = Omit<Override, "approve" | "reason"> & {
  removal?: { projects: string[]; tasks: string[]; blocker: string; choices: { id: string; label: string }[] };
  title: string; context: string; details: string; action: string; reject?: boolean; finishOnly?: boolean; deletion?: boolean;
};

export function projectQueue(p: StoredProject, tasks: ProjectTask[], me: string) {
  const common = { project: String(p._id), revision: p.revision ?? 0, context: p.name };
  const rows: Review[] = [];
  if (p.deletionRequest && p.deletionRequest.requester !== me) {
    const { id, actor, reason } = p.deletionRequest;
    rows.push({ ...common, kind: "projectDeletion", id, title: p.name, context: p.status,
      action: "Delete project", deletion: true, reject: true,
      details: [actor, reason, "Permanently removes the project, tasks, files, discussions, updates and Lab versions, including any pending decisions."].join("\n") });
  }
  for (const d of p.decisions || []) {
    if (!overridableDecision(p, d, me)) continue;
    const changes = d.plan || d.definition;
    rows.push({ ...common, kind: "decision", id: d.id, title: d.title, reject: true,
      details: [d.requestedBy, d.reason, d.days && d.days + " days", changes && JSON.stringify(changes, null, 2)].filter(Boolean).join("\n"),
      action: "Approve " + d.kind });
  }
  if (![3, 4].includes(phaseOf(p))) return rows;
  for (const task of tasks) {
    const kind = taskReview(p, task, me);
    if (!kind) continue;
    rows.push({ ...common, kind, id: String(task._id), title: task.title,
      details: [task.assignedTo.name, task.description, task.peerReview, task.technicalApproval && "Technical approval by " + task.technicalApproval].filter(Boolean).join("\n"),
      action: kind === "technical" ? "Grant technical approval" : "Confirm deliverable" });
  }
  return rows;
}

export async function organizationQueue(state: Organization, me: string, session?: ClientSession) {
  const rows: Review[] = [];
  const revision = state.revision;
  const ids = [...state.positions.map(p => p.holder), ...(state.handovers || []).map(h => h.to),
    ...(state.registrations || []).map(r => r.holder)].filter(Boolean);
  const people = await User.find({ _id: { $in: ids }, isActive: true, isEmailVerified: true })
    .select("name email role profileComplete").session(session || null).lean<IUser[]>();
  const names = new Map(people.map(p => [String(p._id), p.name]));
  const recipients = new Map<string, string[]>();
  for (const r of state.pending) {
    if (!overridableChange(state, r, me)) continue;
    const before = r.before!;
    recipients.set(r.id, [before.holder, r.initiatedByHolder || state.positions.find(p => p.id === r.initiatedBy)?.holder || ""]);
    if (r.kind === "delete") {
      rows.push({ kind: "position", id: r.id, revision, title: before.title, context: before.department,
        action: "Remove position", deletion: true, reject: true, details: [r.reason, names.get(before.holder) || (before.holder ? "Occupied" : "Vacant"),
          "This removes the position immediately without further founder votes. The user account stays intact."].join("\n") });
      continue;
    }
    const after = r.after!;
    const display = (key: string, value: unknown) => key === "parent" ?
      state.positions.find(p => p.id === value)?.title || value : value;
    const diff = (Object.keys({ ...before, ...after }) as (keyof typeof after)[]).filter(k => before[k] !== after[k])
      .map(k => k + ": " + display(k, before[k] ?? "-") + " -> " + display(k, after[k] ?? "-"));
    rows.push({ kind: "position", id: r.id, revision, title: before.title, context: names.get(before.holder) || before.department,
      action: "Approve position change", reject: true, details: [r.reason, ...diff].join("\n") });
  }
  for (const h of state.handovers || []) {
    const target = state.positions.find(p => p.id === h.target);
    if (!target || state.pending.some(r => r.target === h.target) || target.holder !== h.from || !h.releasedAt || h.approvals.length || requiredApprovals(target) !== 1 ||
      [h.from, h.to, h.startedBy].includes(me) || !names.has(h.to) || target.rank < 2) continue;
    rows.push({ kind: "handover", id: h.id, revision, title: target.title, context: target.department,
      action: "Authorize handover", reject: true, details: [
        (names.get(h.from) || "Outgoing holder") + " to " + names.get(h.to), h.notes,
        "The incoming holder must still accept.",
      ].join("\n") });
    recipients.set(h.id, [h.from, h.to, h.startedBy]);
  }
  if (state.registrations?.length) {
    const { positions } = await officers(state, session);
    const hr = positions.filter(isHrVicePresident);
    for (const record of state.registrations) {
      const r = reviewCase(positions, record);
      if (!r?.proposal || r.stage !== "vp" || r.request || !hr.length || !reviewers(positions, r).length ||
          !r.vicePresident || !names.has(r.holder) || [r.holder, r.requestedBy, r.supervisorHolder].includes(me) ||
          r.proposal.details.parent !== r.supervisor || r.proposal.details.holder !== r.holder) continue;
      const role = r.proposal.details;
      rows.push({ kind: "registration", id: r.holder, revision, title: names.get(r.holder)!, context: role.title,
        action: "Advance to HR verification", details: [role.department, role.duties, role.responsibilities,
          role.payment, role.timeline, r.project?.name].filter(Boolean).join("\n") });
      recipients.set(r.holder, [r.holder, ...hr.map(p => p.holder)]);
    }
  }
  return { rows, people, recipients };
}
