import { canCreate, branchOf, inTerm, type Organization, type Position } from "./organization";
import { fullAdmin } from "./access";
import type { IUser } from "@/models/User";

export const registrationRoles = ["normal", "moderator", "partner", "corporate"];
export const eligibleRegistration = {
  role: { $in: registrationRoles },
  isActive: true,
  isEmailVerified: true,
};

export type Registration = {
  holder: string;
  supervisor: string;
  supervisorHolder: string;
  requestedBy: string;
  rank: number;
  title: string;
  department: string;
  at: string;
};

export function registrationAccess(user: IUser, state: Organization) {
  const admin = fullAdmin(user);
  const actor = state.positions.find(p => user.organization?.mode === "position" &&
    p.id === user.organization.selected && p.holder === String(user._id) && inTerm(p));
  const intake = admin || !!actor && actor.rank <= 2;
  const branch = actor && !intake ? [actor] : actor && actor.rank !== 0 ? branchOf(state.positions, actor) : state.positions;
  const supervisors = branch.filter(p => p.rank >= 1 && p.rank <= 6 && inTerm(p) &&
    !state.pending.some(r => r.target === p.id && r.kind === "delete"));
  return { actor, intake, supervisors, allowed: intake || !!actor && actor.rank <= 6 };
}

export function awaitingAssignments(state: Organization) {
  const assigned = new Set(state.positions.map(p => p.holder));
  for (const request of state.pending) if (request.after) assigned.add(request.after.holder);
  return assigned;
}

export function activeReferral(state: Organization, holder: string) {
  const referral = state.registrations?.find(r => r.holder === holder);
  if (!referral) return;
  const supervisor = state.positions.find(p => p.id === referral.supervisor);
  if (supervisor && supervisor.holder === referral.supervisorHolder && inTerm(supervisor) && canCreate(supervisor, referral.rank)) {
    return referral;
  }
}

export function canCompleteRegistration(state: Organization, actor: Position, holder: string) {
  if (awaitingAssignments(state).has(holder)) return false;
  const referral = activeReferral(state, holder);
  if (referral) return referral.supervisor === actor.id;
  return actor.rank <= 2;
}
