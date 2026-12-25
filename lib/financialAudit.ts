import type { IUser } from "@/models/User";
import { branchOf, inTerm } from "@/lib/organization";
import { Types } from "mongoose";
import { isAdministrator } from "@/lib/projects";
import { getProject } from "@/lib/projectAccess";

export const actorName = (user: IUser) => user.name + (user.pfNumber ? " / " + user.pfNumber : "");

export function financialScope(user: IUser, own = false) {
  const access = user.organization;
  if (!access) return !own && isAdministrator(user.role) ? {} : { submittedBy: user._id };
  const branch = own ? access.branch.filter(p => p.id === access.selected) : access.branch;
  if (!own && access.current && access.current.rank <= 1) return {};
  return { $or: [
    { positionId: { $in: branch.map(p => p.id) } },
    { positionId: { $exists: false }, submittedBy: { $in: branch.filter(p => access.legacyHolders.includes(p.holder)).map(p => new Types.ObjectId(p.holder)) } },
  ], ...(own ? { submittedBy: user._id } : {}) };
}

export function decisionScope(user: IUser, payment: boolean) {
  const access = user.organization;
  const independent = { submittedBy: { $ne: user._id }, ...(payment ? { approvedBy: { $exists: true, $nin: [user._id, null] } } : {}) };
  if (!access) return isAdministrator(user.role) ? independent : { _id: { $in: [] } };
  const delegates = access.branch.filter(p => inTerm(p) && (payment ? p.paymentOfficer : p.financialApproval));
  if (!delegates.length) return { _id: { $in: [] } };
  if (delegates.some(p => p.rank <= 1)) return independent;
  const permitted = delegates.flatMap(p => branchOf(access.branch, p));
  return { ...independent, $or: [
    { positionId: { $in: permitted.map(p => p.id) } },
    { positionId: { $exists: false }, submittedBy: { $in: permitted.filter(p => access.legacyHolders.includes(p.holder)).map(p => p.holder) } },
  ] };
}

export async function financialProject(user: IUser, id: unknown, writing = false) {
  if (typeof id !== "string" || !id) return null;
  const project = await getProject(user, id);
  if (!project || (writing && ["Completed", "Archived"].includes(project.status))) return null;
  return project;
}
