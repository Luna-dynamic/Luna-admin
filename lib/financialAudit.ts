import type { IUser } from "@/models/User";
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

export async function financialProject(user: IUser, id: unknown, writing = false) {
  if (typeof id !== "string" || !id) return null;
  const project = await getProject(user, id);
  if (!project || (writing && ["Completed", "Archived"].includes(project.status))) return null;
  return project;
}
