export const statuses = ["Draft", "Planning", "Active", "On Hold", "Completed", "Archived"] as const;
export type Status = typeof statuses[number];
export type Member = { id: string; name: string; pfNumber?: string };
export type Milestone = { id: string; title: string; due: string; done: boolean };
export type Project = {
  avatar?: string;
  ownerPosition?: string; memberPositions?: string[];
  id: string; name: string; description: string; category: string; owner: string; members: string[];
  start: string; end: string; objectives: string; milestones: Milestone[]; status: Status;
  progress: number; updatedAt: string; revision: number; managed: boolean;
};
export type Activity = { at: string; actor: string; description: string };
export type ProjectTask = {
  _id: string; title: string; description: string; dueDate?: string; priority: string;
  status: string; assignedTo: { userId: string; name: string };
};
export type ProjectDoc = { id: string; name: string; size: number; uploadedBy: string; date: string };
export const isAdministrator = (role: string) => role === "admin" || role === "super_admin";
export const projectProgress = (p: Pick<Project, "milestones" | "status" | "progress">) =>
  p.status === "Completed" ? 100 : p.milestones.length
    ? Math.round(100 * p.milestones.filter(m => m.done).length / p.milestones.length) : p.progress;
