import { ancestors, branchOf, canCreate, inTerm, type Command, type Organization, type Position } from "./organization";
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
export type Registration = {
  holder: string;
  stage?: Stage;
  supervisor?: string;
  supervisorHolder?: string;
  requestedBy: string;
  requesterPosition?: string;
  vicePresident?: string;
  vpHolder?: string;
  rank?: number;
  title?: string;
  department?: string;
  at: string;
  proposal?: Appointment;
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

export function isHrVicePresident(position: Position) {
  return position.rank === 3 && /\b(?:h\.?r\.?|human resources?|human capital|people (?:and|&) culture|people operations)\b/i
    .test(position.title + " " + position.department);
}

export function canReviewRegistrations(actor: Position, registrations: Registration[] = []) {
  return actor.rank <= 3 || registrations.some(r => r.supervisor === actor.id && r.supervisorHolder === actor.holder);
}

export function registrationAccess(user: IUser, state: Organization) {
  const actor = state.positions.find(p => user.organization?.mode === "position" &&
    p.id === user.organization.selected && p.holder === String(user._id) && inTerm(p));
  const intake = !!actor && actor.rank <= 3;
  const oversight = user.organization?.mode === "system";
  const allowed = oversight || !!actor && canReviewRegistrations(actor, state.registrations);
  const branch = actor && intake ? branchOf(state.positions, actor) : [];
  const supervisors = branch.filter(p => p.rank >= 4 && p.rank <= 6 && inTerm(p) &&
    !state.pending.some(r => r.target === p.id && r.kind === "delete"));
  return { actor, intake, oversight, allowed, supervisors };
}

export function reportingVP(positions: Position[], supervisor: Position) {
  const vp = ancestors(positions, supervisor).find(p => p.rank === 3);
  if (vp && vp.holder !== supervisor.holder && inTerm(vp)) return vp;
}

export function reviewers(positions: Position[], item: Registration) {
  const stage = stageOf(item);
  if (stage === "hr") return positions.filter(isHrVicePresident);
  if (stage === "intake") return positions.filter(p => p.id === item.requesterPosition && p.holder === item.requestedBy && p.rank <= 3);
  const supervisor = positions.find(p => p.id === item.supervisor && p.holder === item.supervisorHolder);
  if (!supervisor) return [];
  if (stage === "supervisor") return [supervisor];
  const vp = reportingVP(positions, supervisor);
  return vp && vp.id === item.vicePresident && vp.holder === item.vpHolder ? [vp] : [];
}

// Old referrals and changed reporting lines must start again with a valid supervisor.
export function reviewCase(positions: Position[], item?: Registration) {
  if (!item || item.request?.kind === "declined") return item;
  const stage = stageOf(item);
  const supervisor = positions.find(p => p.id === item.supervisor && p.holder === item.supervisorHolder);
  const vp = supervisor && reportingVP(positions, supervisor);
  if (stage !== "intake" && (!supervisor || !vp || !item.rank || !canCreate(supervisor, item.rank) ||
      stage !== "supervisor" && (vp.id !== item.vicePresident || vp.holder !== item.vpHolder))) {
    return { ...item, stage: "intake" as const, proposal: undefined, request: undefined,
      advice: "The previous reporting line is unavailable. Select a supervisor with an active Vice President." };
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
