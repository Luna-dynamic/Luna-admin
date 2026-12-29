import type { Review } from "./approvalQueue";
import { positionBlock } from "./overridePolicy";
import type { Organization, Position } from "./organization";
import { awaitingAssignments, reportingVP, isHrVicePresident, reviewers, reviewCase, requests, stageOf, stages } from "./registrations";
import { requiredApprovals } from "./handovers";
import type { StoredProject } from "./projectAccess";
import { openProject, phaseOf, type ProjectTask } from "./projects";

export type Waiting = { category: string; id: string; title: string; context: string; next: string };
export type Applicant = { _id: unknown; name: string; profileComplete?: boolean };

export function assignmentRows(state: Organization, me: string, applicants: Applicant[], positions: Position[], names: Map<string, string>) {
  const assigned = awaitingAssignments(state);
  const cases = new Map((state.registrations || []).map(r => [r.holder, r]));
  const choices = positions.filter(p => p.rank >= 1 && p.rank <= 6).map(p => ({
    id: p.id, rank: p.rank, department: p.department, label: [names.get(p.holder), p.title, p.department].filter(Boolean).join(" / "),
    vp: reportingVP(positions, p)?.id, account: p.holder,
  }));
  const canAssign = choices.some(s => choices.some(v => v.rank === 3 && v.account !== s.account));
  const rows: Review[] = [];
  for (const person of applicants) {
    const id = String(person._id);
    const item = reviewCase(positions, cases.get(id));
    const replacing = stageOf(item) === "supervisor" && !item?.proposal;
    if (id === me || assigned.has(id) || cases.get(id)?.request || (!replacing && stageOf(item) !== "intake") || !canAssign) continue;
    rows.push({ kind: "assign", id, revision: state.revision, title: person.name, context: "Supervisor assignment",
      action: replacing ? "Reassign supervisor" : "Assign supervisor", details: [replacing && "Current supervisor: " + (names.get(item?.supervisorHolder || "") || "Unassigned"), item?.advice, !person.profileComplete && "Profile incomplete.",
        "The supervisor will submit the appointment for review."].filter(Boolean).join("\n") });
  }
  return { rows, choices };
}

// A request can be pending without being an authorized mutation. Keep these rows
// separate from the allow-list used when committing an override.
export function pendingOrganization(state: Organization, me: string, actions: Review[],
  applicants: Applicant[], positions: Position[], names: Map<string, string>) {
  const waiting: Waiting[] = [];
  const available = new Set(actions.map(a => a.kind + ":" + a.id));
  const assigned = awaitingAssignments(state);
  const cases = new Map((state.registrations || []).map(r => [r.holder, r]));
  for (const person of applicants) {
    const id = String(person._id);
    if (assigned.has(id) || available.has("registration:" + id) || available.has("assign:" + id)) continue;
    const item = reviewCase(positions, cases.get(id));
    if (item?.request?.kind === "declined") continue;
    const stage = stageOf(item);
    const officers = item ? reviewers(positions, item).map(p => names.get(p.holder) || p.title).join(", ") : "";
    const request = cases.get(id)?.request;
    let next = request ? requests[request.kind] : "";
    if (!next) {
      if (stage === "intake") next = "An intake officer needs to assign a supervisor.";
      if (stage === "supervisor") next = "The supervisor must submit the appointment details.";
      if (stage === "vp") next = !officers ? "Select an eligible reviewing VP." :
        !positions.some(isHrVicePresident) ? "An active HR Vice President is needed." :
        [id, item?.requestedBy, item?.supervisorHolder].includes(me) ? "An independent reviewer is required." :
        "The appointment or reporting line needs review.";
      if (stage === "hr") next = "Final verification by HR is required.";
    }
    if (!person.profileComplete) next += " Profile incomplete.";
    waiting.push({ category: "Registration", id, title: person.name,
      context: [stages[stage], item?.title, officers].filter(Boolean).join(" / "), next });
  }
  for (const r of state.pending) {
    if (available.has("position:" + r.id)) continue;
    const role = r.after || r.before;
    const next = positionBlock(state, r, me) || "Refresh the queue to review this change.";
    waiting.push({ category: "Position", id: r.id, title: role?.title || "Position request",
      context: [r.kind, role?.department, r.reason].filter(Boolean).join(" / "), next });
  }
  for (const h of state.handovers || []) {
    if (available.has("handover:" + h.id)) continue;
    const role = state.positions.find(p => p.id === h.target);
    const required = role && requiredApprovals(role);
    waiting.push({ category: "Handover", id: h.id, title: role?.title || "Position handover",
      context: (names.get(h.from) || "Outgoing holder") + " to " + (names.get(h.to) || "Incoming holder"),
      next: !h.releasedAt ? "Waiting for the outgoing holder to release the position." :
        required && h.approvals.length >= required ? "Waiting for the incoming holder to accept." :
        required && required > 1 ? "Founder approvals recorded: " + h.approvals.length + " of " + required :
        "The handover needs an independent reviewer and an active incoming account." });
  }
  return waiting;
}

export function pendingProject(p: StoredProject, tasks: ProjectTask[], actions: Review[], me: string) {
  const waiting: Waiting[] = [];
  const available = new Set(actions.map(a => a.id));
  for (const d of p.decisions || []) {
    if (d.state !== "Pending" || available.has(d.id)) continue;
    const next = !openProject(p) ? "Project is frozen or closed." :
      d.kind === "acceptance" ? "Waiting for acceptance by the designated recipient." :
      d.kind === "capital" || d.kind === "contract" || d.cost || d.plan && (d.plan.budget ?? 0) !== (p.budget ?? 0)
        ? "Financial or board approval required." :
      d.requester === me ? "Another reviewer must decide your request." : "Review the project prerequisites.";
    waiting.push({ category: "Project", id: String(p._id) + "-" + d.id, title: d.title, context: p.name, next });
  }
  for (const t of tasks) {
    if (t.status !== "completed" || t.confirmed || available.has(String(t._id))) continue;
    waiting.push({ category: "Task", id: String(t._id), title: t.title, context: p.name,
      next: !openProject(p) || ![3,4].includes(phaseOf(p)) ? "Task review is locked in this project phase." :
        String(t.assignedTo?.userId) === me ? "Another reviewer must approve your work." :
        "Resolve the related project review first." });
  }
  return waiting;
}
