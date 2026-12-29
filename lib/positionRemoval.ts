import type { ClientSession } from "mongoose";
import type { Organization, Position } from "./organization";
import { inTerm } from "./organization";
import type { StoredProject } from "./projectAccess";
import { requireProject, saveProjectMutation } from "./projectMutation";
import User, { type IUser } from "@/models/User";
import Project from "@/models/Project";
import Task from "@/models/Task";
import FinancialRecord from "@/models/FinancialRecord";

const openTasks = (positionId: string) => ({ positionId, status: { $in: ["pending", "in_progress"] } });

export async function removalWork(state: Organization, target: Position, session?: ClientSession) {
  const projects = await Project.find({
    memberPositions: target.id, status: { $nin: ["Completed", "Archived"] },
  }).session(session || null).lean<StoredProject[]>();
  const tasks = await Task.find(openTasks(target.id)).select("title pathwayId").session(session || null)
    .lean<{ title: string; pathwayId?: string }[]>();
  const finance = await FinancialRecord.countDocuments({ positionId: target.id,
    status: { $in: ["draft", "pending", "approved"] } }).session(session || null);
  const candidates = state.positions.filter(p => p.id !== target.id && p.rank > 0 && p.rank < 8 && inTerm(p) &&
    !state.pending.some(r => r.target === p.id) && !state.handovers?.some(h => h.target === p.id));
  const accounts = projects.length || tasks.length ? await User.find({ _id: { $in: candidates.map(p => p.holder) }, isActive: true, isEmailVerified: true })
    .select("name email role").session(session || null).lean<IUser[]>() : [];
  const users = new Map(accounts.map(p => [String(p._id), p]));
  const affected = new Set(projects.map(p => String(p._id)));
  const blocker = finance ? "Resolve " + finance + " open financial record(s) before deleting this position." :
    tasks.some(t => t.pathwayId && !affected.has(t.pathwayId)) ? "Review tasks linked to a closed or unavailable project first." :
    projects.some(p => p.decisions?.some(d => d.state === "Pending")) ? "Resolve pending project decisions before transferring work." : "";
  const choices = candidates.filter(p => users.has(p.holder) && projects.every(project => {
    if (project.ownerPosition === target.id && p.rank > 5 || project.leadPosition === target.id && p.rank > 6) return false;
    if (!project.memberPositions?.includes(p.id)) return true;
    const hasRole = (key: string) => key === project.ownerPosition || key === project.leadPosition ||
      project.assignments?.some(a => a.key === key) || project.departments?.some(d => d.members.includes(key));
    return !hasRole(p.id) || !hasRole(target.id);
  }));
  return { projects, tasks, choices, users, blocker };
}

export async function transferRemovalWork(session: ClientSession, user: IUser, state: Organization,
  target: Position, replacement: string) {
  const { projects, tasks, choices, users, blocker } = await removalWork(state, target, session);
  requireProject(!blocker, blocker, 409);
  requireProject(projects.length || tasks.length, "The linked work changed. Refresh the request.", 409);
  const next = choices.find(p => p.id === replacement);
  requireProject(next, "Select an eligible replacement for the linked work.", 409);
  const person = users.get(next.holder)!;
  const holders = new Map(state.positions.map(p => [p.id, p.holder]));
  const move = (key: string) => key === target.id ? next.id : key;
  const keys = (ids: string[]) => [...new Set(ids.map(move))];
  const roles = (items?: StoredProject["assignments"]) => items?.map(a => ({ ...a, key: move(a.key) }));
  for (const project of projects) {
    const memberPositions = keys(project.memberPositions!);
    const members = memberPositions.map(key => holders.get(key) || (/^[a-f0-9]{24}$/i.test(key) ? key : ""));
    requireProject(members.every(Boolean) && project.members.every(id => id === target.holder || members.includes(id)), "Review the roster for " + project.name + " before transferring it.", 409);
    const fields = {
      memberPositions, members: [...new Set(members)],
      ...(project.ownerPosition === target.id && { owner: next.holder, ownerPosition: next.id, department: next.department }),
      ...(project.leadPosition === target.id && { leadPosition: next.id }),
      assignments: roles(project.assignments),
      departments: project.departments?.map(d => ({ ...d, members: keys(d.members), roles: roles(d.roles) })),
      workstreams: project.workstreams?.map(w => ({ ...w, position: move(w.position) })),
      milestones: project.milestones.map(m => m.done ? m : { ...m, lead: m.lead && move(m.lead),
        responsible: m.responsible && keys(m.responsible) }),
    };
    await saveProjectMutation(session, user, project, {
      fields, description: "Position removal: transferred " + target.title + " to " + person.name,
      evidence: { from: target.id, to: next.id },
    });
  }
  const result = await Task.updateMany(openTasks(target.id), { $set: {
    positionId: next.id, department: next.department,
    assignedTo: { userId: person._id, name: person.name, email: person.email, role: person.role },
  } }, { session });
  requireProject(result.matchedCount === tasks.length, "The task list changed. Refresh the request.", 409);
}
