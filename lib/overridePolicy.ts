import type { Organization, Proposal } from "./organization";
import { boardAppointment } from "./organization";
import type { Decision, Project, ProjectTask } from "./projects";
import { openProject } from "./projects";
import type { IUser } from "@/models/User";

export function overrideAccess(user: Pick<IUser, "role" | "organization">) {
  return user.role === "super_admin" && user.organization?.mode === "system";
}

// System overrides are separate from the ordinary founder voting workflow.
export function positionBlock(state: Organization, request: Proposal, me: string) {
  const { before, after } = request;
  const requester = request.initiatedByHolder || state.positions.find(p => p.id === request.initiatedBy)?.holder;
  if (request.kind === "delete" && before && !after && before.id === request.target &&
      before.rank >= 2 && before.rank <= 8 && !["Director", "Shareholder"].includes(before.projectRole || "")) {
    if (!requester || requester === me || before.holder === me) return "An independent Super Admin must review this removal.";
    if (state.handovers?.some(h => h.target === before.id)) return "Resolve the open handover before removal.";
    if (state.positions.some(p => p.parent === before.id)) return "Move direct reports to another supervisor before removal.";
    if (state.registrations?.some(r => r.supervisor === before.id || r.vicePresident === before.id)) {
      return "Reassign registrations linked to this position first.";
    }
    return "";
  }
  if (request.kind !== "change" || before?.rank === 1 || boardAppointment(request)) return "Founder votes are required for this request.";
  if (!before || !after || !requester || before.id !== request.target || after.id !== before.id ||
      before.rank !== after.rank || before.rank < 2 || before.rank > 8 || before.holder !== after.holder)
    return "Check the original request, holder and position level before review.";
  if (requester === me || before.holder === me) return "Another Super Admin must review your own request or position.";
  if (state.handovers?.some(h => h.target === before.id)) return "Complete or cancel the position handover first.";
  if (before.financialApproval !== after.financialApproval || !!before.paymentOfficer !== !!after.paymentOfficer ||
      before.payment !== after.payment) return "Changes to compensation or financial permissions need the assigned reviewers.";
  if (["Director", "Shareholder"].includes(before.projectRole || "")) return "Board access requires the assigned reviewers.";
  return "";
}

export function overridableChange(state: Organization, request: Proposal, me: string) {
  return !positionBlock(state, request, me);
}

type ReviewProject = Pick<Project, "status" | "budget" | "milestones"> & { decisions?: Decision[] };
export function overridableDecision(p: ReviewProject, d: Decision, me: string) {
  if (!openProject(p) || d.state !== "Pending" || !d.requester || d.requester === me || d.cost) return false;
  switch (d.kind) {
    case "gate": return true;
    case "milestone": return p.milestones.some(m => m.id === d.target && !m.done);
    case "plan": return !!d.plan && (d.plan.budget ?? 0) === (p.budget ?? 0);
    case "change": return !!d.definition;
    default: return false;
  }
}

export function taskReview(p: ReviewProject, task: ProjectTask, me: string) {
  if (!openProject(p) || task.status !== "completed" || task.confirmed ||
      !task.assignedTo?.userId || String(task.assignedTo.userId) === me ||
      p.decisions?.some(d => d.state === "Pending" && (d.kind === "gate" || d.kind === "plan" ||
        d.kind === "milestone" && task.milestoneId === d.target))) return;
  return task.technicalApproval ? "confirm" : "technical";
}
