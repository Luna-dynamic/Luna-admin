import type { IUser } from "@/models/User";
import { getProject } from "@/lib/projectAccess";

export const actorName = (user: IUser) => user.name + (user.pfNumber ? " / " + user.pfNumber : "");

export async function financialProject(user: IUser, id: unknown, writing = false) {
  if (typeof id !== "string" || !id) return null;
  const project = await getProject(user, id);
  if (!project || (writing && ["Completed", "Archived"].includes(project.status))) return null;
  return project;
}
