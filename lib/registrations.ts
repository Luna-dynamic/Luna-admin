import { canCreate, branchOf, inTerm, type Command, type Organization, type Position } from "./organization";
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
  const intake = admin || canApproveRegistration(actor);
  const branch = actor && !intake ? [actor] : actor && actor.rank !== 0 ? branchOf(state.positions, actor) : state.positions;
  const supervisors = branch.filter(p => p.rank >= 1 && p.rank <= 6 && inTerm(p) &&
    !state.pending.some(r => r.target === p.id && r.kind === "delete"));
  const allowed = intake || !!state.registrations?.some(r => canApproveRegistration(actor, r));
  return { actor, intake, supervisors, allowed };
}

export function awaitingAssignments(state: Organization) {
  const assigned = new Set(state.positions.map(p => p.holder).filter(Boolean));
  for (const request of state.pending) if (request.after?.holder) assigned.add(request.after.holder);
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

export function canApproveRegistration(actor: Position | undefined, referral?: Registration) {
  return !!actor && (actor.rank <= 2 || referral?.supervisor === actor.id && referral.supervisorHolder === actor.holder);
}

export function canAssignRegistrationLevel(actor: Pick<Position, "rank">, supervisor: Pick<Position, "rank">, rank: number) {
  // Only the CEO can establish a Chief Officer or special position.
  return canCreate(supervisor, rank) && (actor.rank === 1 || rank >= 3 && rank <= 7);
}

export function registrationSupervisor(state: Organization, user: IUser, action: Extract<Command, { action: "create" }>) {
  const { actor, supervisors } = registrationAccess(user, state);
  const { holder, parent } = action.details;
  if (!actor || awaitingAssignments(state).has(holder) || !canApproveRegistration(actor, activeReferral(state, holder))) return;
  const supervisor = supervisors.find(p => p.id === parent);
  if (supervisor && canAssignRegistrationLevel(actor, supervisor, action.rank)) return supervisor;
}
