import type { Organization, Proposal } from "./organization";
import { requiresFounderReview } from "./organization";
import type { Decision, Project, ProjectTask } from "./projects";
import { openProject } from "./projects";
import type { IUser } from "@/models/User";

export function overrideAccess(user: Pick<IUser, "role" | "organization">) {
  return user.role === "super_admin" && user.organization?.mode === "system";
}

export function overridableChange(state: Organization, request: Proposal, me: string) {
  const { before, after } = request;
  const requester = request.initiatedByHolder || state.positions.find(p => p.id === request.initiatedBy)?.holder;
  return !!(before && after && requester && requester !== me && before.holder !== me &&
    before.id === request.target && before.id === after.id && before.rank === after.rank &&
    before.rank >= 3 && before.rank <= 7 && before.holder === after.holder &&
    !requiresFounderReview(request) && !before.projectRole && !after.projectRole &&
    !state.handovers?.some(h => h.target === before.id) &&
    before.financialApproval === after.financialApproval && !!before.paymentOfficer === !!after.paymentOfficer &&
    !!before.externalRelations === !!after.externalRelations && before.payment === after.payment);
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
