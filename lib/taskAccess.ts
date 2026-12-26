import { Types } from "mongoose";
import { fullAdmin, navigation } from "@/lib/access";
import { inTerm } from "@/lib/organization";
import type { IUser } from "@/models/User";

export function positionTasks(user: IUser, own = false) {
  const access = user.organization!;
  const branch = own ? access.branch.filter(p => p.id === access.selected) : access.branch;
  const holders = branch.filter(p => access.legacyHolders.includes(p.holder));
  return { $or: [
    { positionId: { $in: branch.map(p => p.id) } },
    { positionId: { $exists: false }, "assignedTo.userId": { $in: holders.map(p => new Types.ObjectId(p.holder)) } },
  ] };
}

export function taskTargets(user: IUser) {
  if (!user.organization || !navigation(user).assign) return [];
  const { branch, selected } = user.organization;
  return branch.filter(p => p.id !== selected && p.rank > 0 && p.rank < 8 && inTerm(p));
}

// Project tasks have their own membership checks and routes.
export function taskScope(user: IUser, view: "all" | "to" | "by" = "all") {
  const personal = { "assignedTo.userId": new Types.ObjectId(user._id) };
  const delegated = { "assignedBy.userId": new Types.ObjectId(user._id) };
  const ordinary = { pathwayId: { $exists: false } };
  if (user.organization) {
    const branch = positionTasks(user, view === "to");
    if (view === "to") return { ...ordinary, ...branch, ...personal };
    if (view === "by") return {
      ...ordinary, ...branch, ...delegated,
      $and: [{ $or: [
        { assignedByPositionId: user.organization.selected },
        { assignedByPositionId: { $exists: false } },
      ] }],
    };
    return { ...ordinary, ...branch };
  }
  if (view === "to") return { ...ordinary, ...personal };
  if (view === "by") return { ...ordinary, ...delegated };
  if (user.role === "super_admin") return ordinary;
  return { ...ordinary, $or: [personal, delegated] };
}

export const taskAccess = (user: IUser) => user.organization?.mode === "position" || fullAdmin(user);
export const canDelegate = (user: IUser) => user.organization ? navigation(user).assign : fullAdmin(user);
