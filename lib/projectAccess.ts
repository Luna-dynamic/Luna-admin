import { inTerm } from "@/lib/organization";
import ProjectModel from "@/models/Project";
import { activeAssignments } from "@/lib/access";
import { isAdministrator, type Project } from "@/lib/projects";
import type { IUser } from "@/models/User";

export type StoredProject = Omit<Project, "id" | "managed"> & { _id: string };
export function projectFilter(user: IUser) {
  const access = user.organization;
  if (!access) return isAdministrator(user.role) ? {} : { members: String(user._id) };
  if (access.current && access.current.rank <= 1) return {};
  return { $or: [
    { memberPositions: { $in: access.branch.map(p => p.id) } },
    { ownerPosition: { $exists: false }, members: { $in: access.legacyHolders } },
  ] };
}

export function canManageProjects(user: IUser) {
  return user.organization ? !!user.organization.current && user.organization.current.rank < 7 : isAdministrator(user.role);
}

export function projectPeople(user: IUser, project?: StoredProject) {
  const access = user.organization;
  if (!access) return [];
  return access.branch.filter(p => p.rank !== 8 && inTerm(p) && (!project ||
    (project.memberPositions ? project.memberPositions.includes(p.id) :
      project.members.includes(p.holder) && access.legacyHolders.includes(p.holder))));
}

export function manageProject(user: IUser, project: StoredProject) {
  if (user.organization) {
    const { branch, current, legacyHolders } = user.organization;
    return !!current && (current.rank <= 1 || (project.ownerPosition
      ? branch.some(p => p.id === project.ownerPosition)
      : legacyHolders.includes(project.owner)));
  }
  return isAdministrator(user.role) || project.owner === String(user._id) ||
    activeAssignments(user).some(a => a.lead && a.project === String(project._id));
}

export async function getProject(user: IUser, id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  return ProjectModel.findOne({ _id: id, ...projectFilter(user) }).lean<StoredProject>();
}

export function event(user: IUser, description: string) {
  return { at: new Date(), actor: user.name, description };
}
