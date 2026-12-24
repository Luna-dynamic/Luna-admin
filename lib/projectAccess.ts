import ProjectModel from "@/models/Project";
import { activeAssignments } from "@/lib/access";
import { isAdministrator, type Project } from "@/lib/projects";
import type { IUser } from "@/models/User";

export type StoredProject = Omit<Project, "id" | "managed"> & { _id: string };
export const projectFilter = (user: IUser) => isAdministrator(user.role) ? {} : { members: String(user._id) };

export function manageProject(user: IUser, project: StoredProject) {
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
