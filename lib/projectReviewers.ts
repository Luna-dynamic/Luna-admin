import type { ClientSession } from "mongoose";
import User, { type IUser } from "@/models/User";
import { accessFor, inTerm, type Position } from "./organization";
import { organizationStore } from "./organizationStore";
import { manageProject, type StoredProject } from "./projectAccess";
import type { ProjectManager } from "./projects";

type Account = Pick<IUser,"_id"|"name"|"role">;

function managerPosition(a: Position & { suspended?: boolean }) {
  return !a.suspended && a.rank >= 1 && a.rank <= 5 && inTerm(a);
}

export function managementRoster(p: StoredProject, positions: Position[], users: Account[], organized: boolean) {
  const result: ProjectManager[] = [];
  for (const user of users) {
    const id = String(user._id);
    if (!organized) {
      if (manageProject(user as IUser,p)) result.push({ id, name:user.name, title:"Project manager", position:"" });
      continue;
    }
    for (const pos of positions.filter(a => a.holder === id && managerPosition(a))) {
      const organization = accessFor(positions,id,user.role,pos.id);
      const candidate = { ...user, organization } as IUser;
      if (!manageProject(candidate,p)) continue;
      result.push({ id, name:user.name, position:pos.id, title:[pos.title,pos.department].filter(Boolean).join(" · ") });
    }
  }
  return result;
}

export async function projectManagers(p: StoredProject, session?: ClientSession) {
  const { company } = await organizationStore();
  const org = await company.findOne({ _id:"company" }, { projection:{ positions:1 }, session });
  const positions = org?.positions || [];
  const holders = [...new Set(positions.filter(managerPosition).map(a => a.holder))];
  const users = await User.find({ isActive:true, isEmailVerified:true, profileComplete:true,
    ...(org ? { _id:{ $in:holders } } : { $or:[{ _id:{ $in:p.members } }, { role:{ $in:["admin","super_admin"] } }] }) })
    .select("name role assignments").sort({name:1}).session(session || null).lean<IUser[]>();
  return managementRoster(p,positions,users,!!org);
}

export function eligibleManagers(managers: ProjectManager[], requester: string) {
  const seen = new Set<string>();
  return managers.filter(m => {
    if (m.id === requester || seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}
