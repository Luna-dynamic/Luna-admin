import { inTerm, ranks, type Position } from "@/lib/organization";
import { organizationStore } from "@/lib/organizationStore";
import ProjectModel from "@/models/Project";
import { activeAssignments, external, fullAdmin } from "@/lib/access";
import { openProject, phaseOf, type Project, type ProjectRights,
  type Decision, type Share, type LedgerRow, type Blocker, type Forecast, type Activity } from "@/lib/projects";
import type { IUser } from "@/models/User";
import type { ClientSession } from "mongoose";

export type StoredProject = Omit<Project, "id" | "managed"> & {
  deletionRequest?: { id: string; actor: string; requester: string; reason: string } | null;
  sectionTemplates?: import("./milestoneSections").SectionTemplate[];
  _id: string; shareholderPolicy?: import("./projects").ShareholderPolicy; activity: Activity[]; decisions?: Decision[]; shares?: Share[]; blockers?: Blocker[];
  ledger?: LedgerRow[]; forecast?: Forecast; contract?: number; capital?: number;
};

export function projectRole(user: IUser) {
  const p = user.organization?.current;
  const role = p?.projectRole || user.organization?.projectRole || (p ? ranks[p.rank] : user.role);
  const rank = p?.rank ?? (role === "Guest" ? 8 : role === "Project member" ? 7 : fullAdmin(user) ? 1 : external(user.role) ? 8 : 7);
  const tier = role === "Director" || role === "Shareholder" || rank === 0 ? 1 :
    rank <= 3 ? 2 : rank <= 5 ? 3 : rank <= 7 ? 4 : 5;
  const board = tier === 1 && role !== "Shareholder";
  const executive = tier === 2;
  const enterprise = tier === 1 || (executive && rank <= 2);
  return { tier, role, rank, board, executive, enterprise, readOnly: role === "Shareholder",
    finance: tier <= 3, technical: rank === 6, external: tier === 5 };
}

export function projectFilter(user: IUser) {
  const access = user.organization;
  const role = projectRole(user);
  if (!access) {
    if (role.external) return { _id: { $in: [] } };
    return fullAdmin(user) ? {} : { members: String(user._id) };
  }
  const current = access.current;
  if (!["position", "special"].includes(access.mode)) return { _id: { $in: [] } };
  if (access.projectRole === "Project member") return { members: String(user._id), memberPositions: String(user._id) };
  if (access.projectRole === "Guest") return { shares: { $elemMatch: { position: access.selected, holder: String(user._id), role: "Guest" } } };
  if (!current || current.rank === 8 && !current.projectRole) return { _id: { $in: [] } };
  if (role.readOnly) return { $or: [
    { shareholderPolicy: { $in: [null, "full"] } },
    { shareholderPolicy: "selected", shares: { $elemMatch: { position: current.id, holder: String(user._id), role: "Shareholder" } } },
  ] };
  if (role.enterprise) return {};
  if (role.external) return { shares: { $elemMatch: {
    position: current.id, holder: String(user._id), role: current.projectRole,
  } } };
  const member = { members: String(user._id) };
  const legacy = { ownerPosition: { $exists: false }, members: { $in: access.legacyHolders } };
  if (role.tier === 4) return { $or: [member, { memberPositions: current.id },
    { ownerPosition: { $exists: false }, members: { $in: access.legacyHolders.filter(h => h === current.holder) } }] };
  const positions = access.branch.map(p => p.id);
  return { $or: [
    { memberPositions: { $in: role.rank === 3 ? positions : [current.id] } }, { ownerPosition: { $in: positions } },
    { department: current.department }, member, legacy,
  ] };
}

export function projectMember(user: IUser, p: StoredProject) {
  const role = projectRole(user);
  return !role.external && !role.readOnly && role.role !== "Director" && user.organization?.mode !== "system" &&
    (p.members.includes(String(user._id)) || p.owner === String(user._id));
}

export function discussionAccess(user: IUser, p: StoredProject) {
  const rights = rightsFor(user, p);
  const guest = rights.tier === 5 || rights.readOnly;
  const team = projectMember(user, p) || rights.manage || rights.board;
  return { guest, team, allowed: guest || team };
}

export function projectShare(user: IUser, p: StoredProject) {
  const role = projectRole(user);
  return p.shares?.find(s => s.position === user.organization?.selected && s.holder === String(user._id) && s.role === role.role);
}

export function canManageProjects(user: IUser) {
  const role = projectRole(user);
  return role.executive || role.tier === 3;
}

export async function projectPeople(user: IUser, session?: ClientSession) {
  const access = user.organization;
  if (!access) return [];
  const role = projectRole(user);
  const current = access.current;
  if (!current || role.readOnly || role.external) return [];
  let positions = access.branch;
  if (role.enterprise || role.tier === 3 || role.rank === 3) {
    const { company } = await organizationStore();
    const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 }, session });
    positions = state?.positions.filter(p => role.enterprise || access.branch.some(a => a.id === p.id) ||
      p.department === current.department) || [];
  }
  return positions.filter(p => inTerm(p) && (p.rank < 8 || (role.enterprise &&
    ["Partner", "Stakeholder", "Shareholder"].includes(p.projectRole || ""))));
}

export function manageProject(user: IUser, project: StoredProject) {
  if (!user.organization) return fullAdmin(user) || (!external(user.role) &&
    (project.owner === String(user._id) || activeAssignments(user).some(a => a.lead && a.project === String(project._id))));
  const { branch, current, legacyHolders } = user.organization;
  const role = projectRole(user);
  if (!current || !canManageProjects(user)) return false;
  return role.enterprise || project.department === current.department || project.leadPosition === current.id ||
    (project.ownerPosition ? branch.some(p => p.id === project.ownerPosition) : legacyHolders.includes(project.owner));
}

export function canDeleteProject(user: IUser) {
  const access = user.organization;
  return access?.mode === "position" && (access.current?.rank === 0 || access.current?.rank === 1);
}

export function rightsFor(user: IUser, project?: StoredProject): ProjectRights {
  const { tier, role, board, executive, finance, technical, readOnly, rank } = projectRole(user);
  const limited = readOnly && project?.shareholderPolicy === "selected";
  const manage = project ? manageProject(user, project) : canManageProjects(user);
  const open = !project || openProject(project);
  const phase = project ? phaseOf(project) : 1;
  const pending = project?.decisions?.filter(d => d.state === "Pending") || [];
  const execute = open && (manage || tier === 4) && (phase === 3 || phase === 4) &&
    !pending.some(d => d.kind === "gate" || d.kind === "plan");
  const scoped = !project || manage || board || readOnly || (tier === 2 && rank === 3 && !!user.organization?.branch.some(p => project.memberPositions?.includes(p.id)));
  return { tier: limited ? 5 : tier, role, board, executive, finance: finance && !limited && scoped, technical, readOnly, manage, execute,
    rawFinance: scoped && tier <= 2 && !readOnly && user.organization?.mode !== "special",
    deletion: !project || !canDeleteProject(user) ? undefined :
      project.deletionRequest ? "pending" : pending.length ? "request" : "direct",
    edit: manage && open && !project?.baseline && !pending.length,
    share: board || user.organization?.current?.rank === 1,
    canGate: manage && open && !pending.length,
    canRequest: manage && open, canChange: manage && open && !!project?.baseline && phase < 5 && !pending.length };
}

export function canDecideProject(user: IUser, project: StoredProject, decision: Decision) {
  const rights = rightsFor(user, project);
  if (decision.state !== "Pending" || !openProject(project) || decision.requester === String(user._id)) return false;
  if (decision.kind === "acceptance") return rights.tier === 5 && !rights.readOnly && decision.target === user.organization?.selected;
  if (decision.kind === "capital" || decision.kind === "contract") return rights.board;
  if (!rights.manage) return false;
  if (decision.kind === "plan") return rights.executive;
  if (decision.kind === "milestone") return !decision.approver || decision.approver === String(user._id);
  if (decision.kind === "change") return rights.executive || (!decision.days && !decision.cost);
  return rights.executive || (decision.phase === 1 || (decision.phase === 3 && !!project.baseline));
}

export async function getProject(user: IUser, id: string, session?: ClientSession) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  return ProjectModel.findOne({ _id: id, ...projectFilter(user) }).session(session || null).lean<StoredProject>();
}

export function event(user: IUser, description: string) {
  return { at: new Date(), actor: user.name, description };
}

export function visibleWorkstreams(user: IUser, project: StoredProject) {
  if (projectRole(user).tier !== 4) return undefined;
  const assigned = project.workstreams?.filter(w => w.position === user.organization?.selected);
  return assigned?.length ? assigned.map(w => w.milestone) : undefined;
}

export function isMember(project: StoredProject, position: Position, user: IUser) {
  return project.memberPositions ? project.memberPositions.includes(position.id) :
    project.members.includes(position.holder) && !!user.organization?.legacyHolders.includes(position.holder);
}
