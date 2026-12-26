import type { IUser } from "@/models/User";
import { branchOf, inTerm } from "@/lib/organization";
import { Types } from "mongoose";
import { isAdministrator } from "@/lib/projects";
import Project from "@/models/Project";
import { getProject, projectFilter, rightsFor } from "@/lib/projectAccess";

export const actorName = (user: IUser) => user.name + (user.pfNumber ? " / " + user.pfNumber : "");

// General lists, attachments and totals must also respect the project portfolio.
export async function projectRecordScope(user: IUser) {
  const rank = user.organization?.current?.rank;
  if (rank === undefined || rank < 3) return {};
  const projects = rank === 3 ? await Project.distinct("_id", projectFilter(user)) : [];
  return { project: { $in: ["", null, ...projects.map(String)] } };
}

export function financialScope(user: IUser, own = false) {
  const access = user.organization;
  if (!access) return !own && isAdministrator(user.role) ? {} : { submittedBy: user._id, project: { $in: ["", null] } };
  const branch = own ? access.branch.filter(p => p.id === access.selected) : access.branch;
  if (!own && access.current && access.current.rank <= 1) return {};
  return { ...(access.current && access.current.rank >= 4 ? { project: { $in: ["", null] } } : {}), $or: [
    { positionId: { $in: branch.map(p => p.id) } },
    { positionId: { $exists: false }, submittedBy: { $in: branch.filter(p => access.legacyHolders.includes(p.holder)).map(p => new Types.ObjectId(p.holder)) } },
  ], ...(own ? { submittedBy: user._id } : {}) };
}

export function decisionScope(user: IUser, payment: boolean) {
  const access = user.organization;
  const independent = { ...(access?.current && access.current.rank >= 4 ? { project: { $in: ["", null] } } : {}), submittedBy: { $ne: user._id }, ...(payment ? { approvedBy: { $exists: true, $nin: [user._id, null] } } : {}) };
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
  if (!project || !rightsFor(user, project).rawFinance || (writing && ["On Hold", "Completed", "Archived"].includes(project.status))) return null;
  return project;
}
