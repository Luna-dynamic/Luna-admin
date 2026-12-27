import type { ClientSession } from "mongoose";
import type { IUser } from "@/models/User";
import Project from "@/models/Project";
import { branchOf, inTerm, type Position } from "./organization";
import { memberFields } from "./projectDirectory";
import { requireProject, saveProjectMutation } from "./projectMutation";
import type { StoredProject } from "./projectAccess";
import type { RegistrationProject } from "./registrations";

type Selection = Pick<RegistrationProject, "id" | "title" | "responsibilities" | "departmentId">;
type Option = { id: string; name: string; relationship: string; departments: { id: string; name: string }[] };

const unavailable = "The project or supervisor’s authority has changed. Return the registration for review and choose an available project.";

// Portfolio visibility alone does not authorize adding a member during registration.
function relationship(project: StoredProject, supervisor: Position, branch: string[]) {
  const { id, holder, rank, department } = supervisor;
  if (project.owner === holder && (!project.ownerPosition || project.ownerPosition === id)) return "Project owner";
  const member = project.members.includes(holder) && (!project.memberPositions || project.memberPositions.includes(id));
  if (member && (project.leadPosition === id || !project.memberPositions && project.leadPosition === holder)) return "Chief Specialist";
  const role = project.assignments?.find(a => a.key === id || !project.memberPositions && a.key === holder);
  if (member && role && /^(?:project (?:manager|director|lead|leader)|team lead|chief specialist)$/i.test(role.title.trim())) {
    return role.title;
  }
  if (rank >= 3 && rank <= 5 && (project.department === department || project.ownerPosition && branch.includes(project.ownerPosition))) {
    return "Project management";
  }
}

async function eligibleProjects(supervisor: Position, positions: Position[], session?: ClientSession, id?: string) {
  const branch = branchOf(positions, supervisor).map(p => p.id);
  const scope: Record<string, unknown>[] = [
    { owner: supervisor.holder }, { leadPosition: { $in: [supervisor.id, supervisor.holder] } },
    { "assignments.key": { $in: [supervisor.id, supervisor.holder] } },
  ];
  if (supervisor.rank >= 3 && supervisor.rank <= 5) {
    scope.push({ department: supervisor.department }, { ownerPosition: { $in: branch } });
  }
  const projects = await Project.find({
    ...(id && { _id: id }), status: { $in: ["Draft", "Planning", "Active"] }, cancelled: { $ne: true }, $or: scope,
  }).select("name owner ownerPosition leadPosition members memberPositions department departments assignments revision")
    .sort({ name: 1 }).session(session || null).lean<StoredProject[]>();
  return projects.flatMap(project => {
    const role = relationship(project, supervisor, branch);
    return role ? [{ project, role }] : [];
  });
}

export async function registrationProjectOptions(supervisor: Position, positions: Position[]): Promise<Option[]> {
  const choices = await eligibleProjects(supervisor, positions);
  return choices.map(({ project, role }) => ({
    id: String(project._id), name: project.name, relationship: role,
    departments: (project.departments || []).map(({ id, name }) => ({ id, name })),
  }));
}

export async function reviewRegistrationProject(supervisor: Position, positions: Position[], selection: Selection, session: ClientSession) {
  const [choice] = await eligibleProjects(supervisor, positions, session, selection.id);
  requireProject(choice, unavailable, 409);
  const project = choice.project;
  const department = project.departments?.find(d => d.id === selection.departmentId);
  requireProject(!selection.departmentId || department, "The project department is unavailable. Choose another department.", 409);
  const placement: RegistrationProject = {
    ...selection, name: project.name, ...(department && { departmentName: department.name }),
  };
  return { project, placement };
}

export async function addRegistrationMember(session: ClientSession, user: IUser, project: StoredProject,
  placement: RegistrationProject, position: Position, positions: Position[], name: string) {
  const { holder, id: key } = position;
  const role = { key, title: placement.title, responsibilities: placement.responsibilities };
  // Legacy projects identify members by account. Keep the existing roster when adding the first position.
  const existing = project.memberPositions ?? positions.filter(p => inTerm(p) && project.members.includes(p.holder)).map(p => p.id);
  const fields = await memberFields({ ...project, memberPositions: existing.filter(id => id !== holder) }, [key], session, [role]);
  const departments = project.departments?.map(d => {
    if (d.id !== placement.departmentId) return d;
    return { ...d, members: [...new Set([...d.members, key])], roles: [...(d.roles || []).filter(r => r.key !== key), role] };
  });
  const description = "Registration completed · " + name + " joined as " + role.title;
  await saveProjectMutation(session, user, project, {
    fields: { ...fields, ...(departments && { departments }) }, description,
    evidence: { holder, position: key, supervisor: position.parent, role, departmentId: placement.departmentId },
  });
}
