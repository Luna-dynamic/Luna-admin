import type { ClientSession } from "mongoose";
import { inTerm, type Position } from "./organization";
import { organizationStore } from "./organizationStore";
import { external } from "./access";
import { projectMember, rightsFor, type StoredProject } from "./projectAccess";
import { requireProject } from "./projectMutation";
import { type Member, type ProjectAssignment } from "./projects";
import User, { type IUser } from "@/models/User";

export type Candidate = Member & { positionId: string; guestRole?: string };
export async function candidates(session?: ClientSession, ids?: string[]) {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 }, session });
  const positions = state?.positions || [];
  const keys = ids && new Set(ids);
  const holders = keys && [...new Set([...ids!.filter(id => /^[a-f0-9]{24}$/i.test(id)),
    ...positions.filter(pos => keys.has(pos.id)).map(pos => pos.holder).filter(Boolean)])];
  const users = await User.find({ isActive: true, isEmailVerified: true, ...(holders && { _id: { $in: holders } }) })
    .select("name role").sort({ name: 1 }).session(session || null).lean<IUser[]>();
  const staff: Candidate[] = [];
  const guests: Candidate[] = [];
  const byHolder = new Map<string, Position[]>();
  for (const pos of positions) {
    const list = byHolder.get(pos.holder) || [];
    list.push(pos);
    byHolder.set(pos.holder, list);
  }
  for (const user of users) {
    const id = String(user._id);
    const roles = byHolder.get(id) || [];
    for (const pos of roles.filter(p => inTerm(p))) {
      if (pos.rank === 8 && pos.projectRole === "Director") continue;
      const candidate = { id, positionId: pos.id, name: user.name, rank: pos.rank, title: pos.title + " · " + pos.department };
      if (pos.rank === 8) guests.push({ ...candidate, guestRole: pos.projectRole || "Guest" });
      else staff.push(candidate);
    }
    if (!roles.length) {
      const candidate = { id, positionId: id, name: user.name, title: "Project access only" };
      if (!external(user.role)) staff.push(candidate);
      guests.push({ ...candidate, guestRole: "Guest" });
    }
  }
  return { staff, guests };
}

export async function memberFields(p: StoredProject, keys: string[], session: ClientSession,
  roles: ProjectAssignment[] = []) {
  const { staff } = await candidates(session, keys);
  const chosen = new Map(staff.map(a => [a.positionId, a]));
  requireProject(keys.every(key => chosen.has(key)), "Choose active, verified company members. Use Project visibility for guests.");
  const positions = [...new Set([...(p.memberPositions || []), ...keys])];
  const members = [...new Set([...p.members, ...keys.map(key => chosen.get(key)!.id)])];
  const assignments = [...(p.assignments || [])];
  for (const role of roles) {
    requireProject(positions.includes(role.key), "Choose an assigned member.");
    const i = assignments.findIndex(a => a.key === role.key);
    if (i < 0) assignments.push(role);
    else assignments[i] = role;
  }
  return { memberPositions: positions, members, assignments };
}

export function canUseDirectory(user: IUser, p: StoredProject) {
  return projectMember(user, p) || rightsFor(user, p).manage;
}
