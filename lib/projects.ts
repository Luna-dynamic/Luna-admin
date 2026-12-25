export const statuses = ["Draft", "Planning", "Active", "On Hold", "Completed", "Archived"] as const;
export type Status = typeof statuses[number];
export type Member = { id: string; positionId?: string; title?: string; name: string; pfNumber?: string };
export type Milestone = { id: string; title: string; due: string; done: boolean };
export type Project = {
  avatar?: string;
  budget?: number; budgetCurrency?: string; openTasks?: number; overdueTasks?: number;
  ownerPosition?: string; memberPositions?: string[];
  ownerName?: string;
  id: string; name: string; description: string; category: string; owner: string; members: string[];
  start: string; end: string; objectives: string; milestones: Milestone[]; status: Status;
  progress: number; updatedAt: string; revision: number; managed: boolean;
};
export type Activity = { at: string; actor: string; description: string };
export type ProjectTask = {
  _id: string; positionId?: string; title: string; description: string; dueDate?: string; priority: string;
  status: string; assignedTo: { userId: string; name: string };
};
export type ProjectDoc = { id: string; name: string; size: number; uploadedBy: string; date: string };
export const businessDate = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
export const deadline = (date?: string) => date ? new Date(date + "T23:59:59.999+03:00") : undefined;
export const isLate = (project: Project) => {
  const today = businessDate();
  return !["Completed", "Archived", "Draft"].includes(project.status) && (
    (!!project.end && project.end < today) || project.milestones.some(m => !m.done && m.due && m.due < today) ||
    !!project.overdueTasks
  );
};
export const isAdministrator = (role: string) => role === "admin" || role === "super_admin";
export const projectProgress = (p: Pick<Project, "milestones" | "status" | "progress">) =>
  p.status === "Completed" ? 100 : p.milestones.length
    ? Math.round(100 * p.milestones.filter(m => m.done).length / p.milestones.length) : p.progress;
