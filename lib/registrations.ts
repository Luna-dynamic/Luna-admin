import { ancestors, canCreate, inTerm, type Command, type Organization, type Position } from "./organization";
import type { IUser } from "@/models/User";

export const registrationRoles = ["normal", "moderator", "partner", "corporate"];
export const eligibleRegistration = {
  role: { $in: registrationRoles },
  isActive: true,
  isEmailVerified: true,
};

export const stages = {
  intake: "Supervisor assignment",
  supervisor: "Supervisor review",
  vp: "Vice President review",
  hr: "HR verification",
} as const;
export type Stage = keyof typeof stages;
export const requests = {
  hold: "On hold",
  details: "Additional details requested",
  documents: "Documents requested",
  meeting: "Meeting requested",
  profile: "Profile completion requested",
  declined: "Registration declined",
} as const;
export type RequestKind = keyof typeof requests;
export type ReviewRequest = { kind: RequestKind; message: string; meeting?: string; at: string };
export type Appointment = Extract<Command, { action: "create" }>;
export type Evidence = { id: string; name: string; size: number };
export type SupervisionRequest = {
  kind: "nominate" | "consult";
  by: string;
  byHolder: string;
  target: string;
  targetHolder: string;
  message: string;
  at: string;
};
export type RegistrationProject = {
  id: string;
  name: string;
  title: string;
  responsibilities: string;
  departmentId?: string;
  departmentName?: string;
};
export type Registration = {
  holder: string;
  stage?: Stage;
  supervisor?: string;
  supervisorHolder?: string;
  requestedBy: string;
  requesterPosition?: string;
  vicePresident?: string;
  vpHolder?: string;
  designatedVP?: boolean;
  supervision?: SupervisionRequest[];
  rank?: number;
  title?: string;
  department?: string;
  at: string;
  proposal?: Appointment;
  project?: RegistrationProject;
  request?: ReviewRequest;
  profileVersion?: string;
  advice?: string;
  responses?: { at: string; message: string; files: Evidence[] }[];
};

export function stageOf(item?: Registration): Stage {
  return item?.stage ?? (item?.supervisor ? "supervisor" : "intake");
}

export function awaitingAssignments(state: Organization) {
  const assigned = new Set(state.positions.map(p => p.holder).filter(Boolean));
  for (const request of state.pending) if (request.after?.holder) assigned.add(request.after.holder);
  for (const h of state.handovers || []) assigned.add(h.to);
  return assigned;
}

export function isHrPosition(position: Position) {
  return position.rank < 8 && /\b(?:h\.?r\.?|human resources?|human capital|people (?:and|&) culture|people operations|people team|chief people officer)\b/i
    .test(position.title + " " + position.department);
}

export function isHrVicePresident(position: Position) {
  return position.rank === 3 && isHrPosition(position);
}

export function canReviewRegistrations(actor: Position, registrations: Registration[] = []) {
  return actor.rank <= 5 || isHrPosition(actor) || registrations.some(r => r.supervisor === actor.id && r.supervisorHolder === actor.holder);
}

export function registrationAccess(user: IUser, state: Organization) {
  const actor = state.positions.find(p => user.organization?.mode === "position" &&
    p.id === user.organization.selected && p.holder === String(user._id) && inTerm(p));
  const intake = !!actor && actor.rank <= 3;
  const hr = !!actor && isHrPosition(actor) && !state.pending.some(r => r.target === actor.id && r.kind === "delete");
  const oversight = user.organization?.mode === "system";
  const allowed = oversight || !!actor && canReviewRegistrations(actor, state.registrations);
  return { actor, intake, oversight, hr, allowed };
}

export function reportingVP(positions: Position[], supervisor: Position) {
  return ancestors(positions, supervisor).find(p => p.rank === 3 && p.holder !== supervisor.holder && inTerm(p));
}

export function reviewingVP(positions: Position[], supervisor: Position, item: Registration) {
  const direct = reportingVP(positions, supervisor);
  if (direct || !item.designatedVP) return direct;
  return positions.find(p => p.rank === 3 && p.id === item.vicePresident && p.holder === item.vpHolder &&
    p.holder !== supervisor.holder);
}

export function canAssignSupervisor(actor: Position | undefined, item?: Registration) {
  return !!actor && actor.rank <= 3 && item?.request?.kind !== "declined" &&
    (item?.request?.kind !== "hold" || !!item.supervisor);
}

export function canSuggestSupervisor(actor: Position | undefined, item?: Registration) {
  return !!actor && actor.rank <= 5 && stageOf(item) === "intake" && item?.request?.kind !== "declined" && item?.request?.kind !== "hold";
}

export function needsVP(item?: Registration) {
  return !!item && stageOf(item) === "vp" && !item.vicePresident && !item.request;
}

export function approvalRecipients(positions: Position[], item: Registration, vp?: Position) {
  const stage = stageOf(item);
  if (stage === "vp" && vp) return positions.filter(isHrVicePresident);
  if (stage !== "supervisor") return [];
  if (vp) return [vp];
  // The assigning officer needs to select a VP when the reporting line has none.
  return positions.filter(p => p.id === item.requesterPosition && p.holder === item.requestedBy && p.rank <= 3);
}

export function reviewers(positions: Position[], item: Registration) {
  const stage = stageOf(item);
  if (stage === "hr") return positions.filter(isHrVicePresident);
  if (stage === "intake") return positions.filter(p => p.id === item.requesterPosition && p.holder === item.requestedBy && p.rank <= 3);
  const supervisor = positions.find(p => p.id === item.supervisor && p.holder === item.supervisorHolder);
  if (!supervisor) return [];
  if (stage === "supervisor") return [supervisor];
  const vp = reviewingVP(positions, supervisor, item);
  return vp && vp.id === item.vicePresident && vp.holder === item.vpHolder ? [vp] : [];
}

// Old referrals and changed reporting lines must start again with a valid supervisor.
export function reviewCase(positions: Position[], item?: Registration) {
  if (!item || item.request?.kind === "declined") return item;
  const stage = stageOf(item);
  const supervisor = positions.find(p => p.id === item.supervisor && p.holder === item.supervisorHolder);
  const vp = supervisor && reviewingVP(positions, supervisor, item);
  if (stage !== "intake" && (!supervisor || !item.rank || !canCreate(supervisor, item.rank) ||
      stage !== "supervisor" && item.vicePresident && (vp?.id !== item.vicePresident || vp.holder !== item.vpHolder))) {
    return { ...item, stage: "intake" as const, proposal: undefined, project: undefined, request: undefined,
      advice: "The supervisor or reviewing VP has changed. Please review the assignment again." };
  }
  if (stage === "vp" && !item.vicePresident && vp) {
    return { ...item, vicePresident: vp.id, vpHolder: vp.holder };
  }
  if (stage === "intake" && item.request && !reviewers(positions, item).length) {
    return { ...item, request: undefined, advice: "The original reviewer is unavailable. Review the profile again." };
  }
  return item;
}

export function canReviewCase(actor: Position | undefined, positions: Position[], item?: Registration) {
  if (!actor || item?.request?.kind === "declined") return false;
  if (!item || stageOf(item) === "intake" && !item.request) return actor.rank <= 3;
  return reviewers(positions, item).some(p => p.id === actor.id);
}
