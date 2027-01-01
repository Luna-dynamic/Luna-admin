import { eligibleManagers, projectManagers } from "./projectReviewers";
import { visibleSpace, type MilestoneSpace } from "./milestoneSections";
import { discussionView } from "./projectConversations";
import { gateReadiness, milestoneOverrideRole } from "./projectGovernance";
import { postHistory } from "./projectUpdates";
import type { IUser } from "@/models/User";
import type { Project, Member, ProjectTask, ProjectDetail, ProjectDoc, Portfolio, ProjectRights, ProjectAudit } from "@/lib/projects";
import { numberMilestones, phaseOf, projectProgress, sharesMilestone } from "@/lib/projects";
import { isMember, canManageProjects, projectMember, projectShare, visibleWorkstreams, projectFilter, projectPeople, rightsFor, canDecideProject, type StoredProject } from "@/lib/projectAccess";
import { actuals, financials, projectHealth } from "@/lib/projectMetrics";
import ProjectModel from "@/models/Project";
import Task from "@/models/Task";
import User from "@/models/User";
import { candidates } from "./projectDirectory";

function publicProject(p: StoredProject, user: IUser): Project {
  const share = projectShare(user, p)!;
  const milestones = p.milestones.filter(m => sharesMilestone(share, m.id));
  return { id: String(p._id), revision: p.revision ?? 0, updatedAt: p.updatedAt, managed: false,
    sharedView: true, avatar: p.avatar, name: share.label, description: "", category: "", owner: "", members: [], start: "", end: "", objectives: "",
    status: p.status, milestones: milestones.map(({ id, title, due, done }) => ({ id, title, due, done })), progress: milestones.length ? Math.round(100 * milestones.filter(m => m.done).length / milestones.length) : 0 };
}

function serialize(p: StoredProject, user: IUser, records: Awaited<ReturnType<typeof actuals>>,
  ownerName?: string, counts?: { openTasks: number; overdueTasks: number }, detail = false): Project {
  const rights = rightsFor(user, p);
  if (rights.tier === 5) return publicProject(p, user);
  const finance = financials(p, rights, records);
  const visible=visibleWorkstreams(user,p);
  const project: Project = {
    id: String(p._id), name: p.name, category: p.category, description: p.description, avatar: p.avatar,
    status: p.status, phase: phaseOf(p), ownerName, start: p.start, end: p.end,
    updatedAt: p.updatedAt, revision: p.revision ?? 0, managed: rights.manage, progress: projectProgress(p),
    milestones: numberMilestones(p,p.milestones).milestones.map(m => ({
      ...m, proof:detail && (rights.manage || projectMember(user,p)) && (!visible || visible.includes(m.id)) ? m.proof : undefined, ...(!rights.finance && { allocation: undefined }), ...(projectMember(user, p) || rights.manage ? {} : { files: undefined }), inReview: p.decisions?.some(d => d.kind === "milestone" && d.target === m.id && d.state === "Pending"),
    })), objectives: p.objectives, locked: !!p.baseline, cancelled: p.cancelled,
    owner: p.owner, members: p.members, ownerPosition: p.ownerPosition, memberPositions: p.memberPositions,
    department: p.department, leadPosition: p.leadPosition, update: rights.finance && detail ? p.update : undefined,
    health: projectHealth(p, finance, counts?.overdueTasks), ...(counts && { openTasks: counts.openTasks, overdueTasks: counts.overdueTasks }),
  };
  if (rights.finance) {
    project.workstreams = p.workstreams;
    project.budget = p.budget;
    project.budgetCurrency = p.budgetCurrency;
    project.financials = finance;
    project.pending = p.decisions?.filter(d => d.state === "Pending").length || 0;
    if (detail) {
      project.definition = p.definition;
      project.baseline = p.baseline;
    }
  } else if (detail && p.definition) {
    const { inScope, outOfScope, deliverables, acceptance, kpis, objectives } = p.definition;
    project.definition = { inScope, outOfScope, deliverables, acceptance, kpis, objectives };
  }
  return project;
}

async function directory(user: IUser, projects: StoredProject[], detail = false) {
  const rights = rightsFor(user);
  const positions = await projectPeople(user);
  const peopleIds = new Set(projects.flatMap(p => detail ? [p.owner, ...p.members] : [p.owner]));
  const selectable = rights.manage && !user.organization;
  const ids = [...peopleIds, ...positions.map(p => p.holder)].filter(id => /^[a-f0-9]{24}$/i.test(id));
  const accounts = await User.find(selectable ? { isActive: true, isEmailVerified: true } : { _id: { $in: ids } })
    .select("name isActive isEmailVerified").sort({ name: 1 }).lean<IUser[]>();
  const names = new Map(accounts.map(a => [String(a._id), a.name]));
  const allowed = new Map(accounts.filter(a => a.isActive && a.isEmailVerified).map(a => [String(a._id), a]));
  const people: Member[] = [];
  const externalPeople: Member[] = [];
  for (const p of positions) {
    const account = allowed.get(p.holder);
    if (!account) continue;
    if (p.rank === 8) {
      if (rights.share) externalPeople.push({ id: p.holder, name: account.name, positionId: p.id });
    } else if (rights.manage || peopleIds.has(p.holder)) {
      people.push({ id: p.holder, name: account.name, rank: p.rank, positionId: p.id });
    }
  }
  for (const a of accounts) {
    const id = String(a._id);
    if ((selectable || detail && peopleIds.has(id)) && !people.some(m => m.id === id)) {
      people.push({ id, name: a.name });
    }
  }
  const taskAssignees = detail && canManageProjects(user) ? user.organization
    ? positions.filter(pos => pos.rank < 8 && isMember(projects[0], pos, user)).map(pos => pos.id)
    : projects[0].members : [];
  return { people, names, externalPeople, taskAssignees };
}

export async function portfolio(user: IUser): Promise<Portfolio> {
  const rights = rightsFor(user);
  const rows = await ProjectModel.find(projectFilter(user)).select("-activity -baseline -definition -sectionTemplates")
    .sort({ updatedAt: -1 }).lean<StoredProject[]>();
  const management: NonNullable<Portfolio["management"]> = [];
  const inbox: Portfolio["inbox"] = [];
  if (rights.tier === 5) return { rights, admin: false, people: [], inbox, projects: rows.map(p => publicProject(p, user)) };
  const internal = rows.filter(p => rightsFor(user, p).tier !== 5);
  const [records, { people, names }, counts] = await Promise.all([
    rights.finance ? actuals(internal.filter(p => rightsFor(user, p).finance)) : [], directory(user, internal),
    !internal.length ? [] : Task.aggregate([
      { $match: { pathwayId: { $in: internal.map(p => String(p._id)) }, status: { $in: ["pending", "in_progress"] },
        ...(rights.tier === 4 ? { $or: rows.map(p => {
          const streams = visibleWorkstreams(user, p);
          return { pathwayId: String(p._id), ...(streams && { milestoneId: { $in: streams } }) };
        }) } : {}) } },
      { $group: { _id: "$pathwayId", openTasks: { $sum: 1 },
        overdueTasks: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", new Date()] }] }, 1, 0] } } } },
    ]),
  ]);
  const byProject = new Map(counts.map(c => [c._id, c]));
  const projects = rows.map(row => {
    const p = serialize(row, user, records, names.get(row.owner), byProject.get(String(row._id)));
    for (const d of row.decisions || []) {
      const canDecide = canDecideProject(user,row,d);
      const mine = d.requester === String(user._id);
      if (d.kind === "milestone" && !p.sharedView && (p.managed || mine)) {
        management.push({ id:d.id, title:d.title, project:p.id, name:p.name, state:d.state, at:d.at,
          requestedBy:d.requestedBy, decidedBy:d.decidedBy, decidedAt:d.decidedAt, mine, canDecide,
          paused:["On Hold","Completed","Archived"].includes(p.status) });
      }
      if (canDecide) inbox.push({ project: p.id, avatar: p.avatar, name: p.name, title: d.title, tab: d.kind === "milestone" ? "Management" : "Governance", decision: d.id });
    }
    if (rights.executive && p.managed) for (const b of row.blockers || []) {
      if (b.escalated && !b.resolved) inbox.push({ project: p.id, avatar: p.avatar, name: p.name, title: b.title, tab: "Overview" });
    }
    return p;
  });
  return { projects, people, admin: rights.manage, rights, inbox, management };
}

async function auditLog(p: StoredProject): Promise<ProjectAudit[]> {
  const entries = await ProjectModel.db.collection("project_audit").find({ project: String(p._id), revision: { $lte: p.revision ?? 0 } })
    .project<ProjectAudit>({ _id: 0, actor: 1, at: 1, role: 1, revision: 1, description: 1 })
    .sort({ revision: -1 }).toArray();
  const earlier = (p.activity || []).slice(0, Math.max(0, p.activity.length - entries.length));
  return [...entries, ...earlier.reverse().map(a => ({ ...a, role: "Historical", revision: 0 }))];
}

export async function projectDetail(user: IUser, p: StoredProject): Promise<ProjectDetail> {
  const rights = rightsFor(user, p);
  const id = String(p._id);
  const selected = user.organization?.selected;
  const userId = String(user._id);
  const files = ProjectModel.db.collection("project_documents");
  const [posts, discussion] = await Promise.all([postHistory(user, p), discussionView(user, p)]);
  const member = projectMember(user, p);
  const common = { rights, admin: rights.manage, userId, selected, people: [], tasks: [], documents: [], decisions: [],
    blockers: [], ledger: [], shares: [], externalPeople: [], audit: [], posts, member, ...discussion };
  if (rights.tier === 5) {
    const share = projectShare(user, p)!;
    const documents = await files.find({ project: id, ...(!share.automatic?.documents && { id: { $in: share.documents } }) })
      .project<ProjectDoc>({ _id: 0, id: 1, name: 1, size: 1, date: 1 }).toArray();
    const decisions = (p.decisions || []).filter(d => !rights.readOnly && d.kind === "acceptance" && d.target === selected)
      .map(d => ({ id: d.id, kind: d.kind, title: d.title, phase: d.phase, state: d.state, at: d.at,
        reason: d.reason, requestedBy: "", requester: "", canDecide: canDecideProject(user, p, d),
        decidedAt: d.decidedAt, note: d.note }));
    return { ...common, project: publicProject(p, user), documents, decisions,
      shared: { terms: share.terms, value: share.value, currency: share.currency } };
  }
  const streams = visibleWorkstreams(user, p);
  const [records, { people, names, taskAssignees }, tasks, documents, folders, audit, roster, milestoneActivity, spaces, managers] = await Promise.all([
    rights.finance ? actuals([p]) : [], directory(user, [p], true),
    Task.find({ pathwayId: id, ...(streams && { milestoneId: { $in: streams } }) }).select("title description status priority positionId assignedTo.name assignedTo.userId dueDate milestoneId peerReview technicalApproval confirmed logs correction reviewSince weight hours")
      .sort({ createdAt: -1 }).lean<ProjectTask[]>(),
    files.find({ project: id, ...(rights.tier === 4 ? { technical: true } : {}) }).project<ProjectDoc>({ _id: 0, id: 1, name: 1, size: 1, date: 1, folder: 1, uploadedBy: 1, technical: 1 })
      .sort({ date: -1 }).toArray(),
    ProjectModel.db.collection("project_folders").distinct("path", { project: id, ...(rights.tier === 4 ? { technical: true } : {}) }),
    rights.finance ? auditLog(p) : [],
    candidates(undefined, [...(p.memberPositions || []), ...p.members, ...(rights.share ? (p.shares || []).map(s => s.position) : [])]),
    member || rights.manage || rights.finance ? ProjectModel.db.collection("project_audit").find({
      project: id, $or:[{milestoneId: { $in: streams || p.milestones.map(m => m.id) }},{"schedule.milestoneId":{$in:streams || p.milestones.map(m=>m.id)}}], revision: { $lte: p.revision ?? 0 },
    }).project<NonNullable<ProjectDetail["milestoneActivity"]>[number] & {schedule?:{milestoneId:string;description:string}[]}>({
      _id: 0, milestoneId: 1, actorId:1, actor: 1, at: 1, description: 1, schedule:1,
    }).sort({ revision: -1 }).toArray().then(entries=>entries.flatMap(({schedule,...event})=>[
      ...(event.milestoneId?[event]:[]),...(schedule||[]).map(s=>({...event,...s}))
    ]).filter(e=>!streams || streams.includes(e.milestoneId))) : [],
    member || rights.manage ? ProjectModel.db.collection("milestone_spaces")
      .find({ project: id, milestone: { $in: streams || p.milestones.map(m => m.id) } })
      .project<MilestoneSpace>({ _id: 0 }).toArray() : [],
    rights.manage || member || p.decisions?.some(d => d.kind === "milestone" && d.requester === userId) ? projectManagers(p) : [],
  ]);
  for (const account of roster.staff) {
    if (p.memberPositions?.includes(account.positionId) && !people.some(a => a.positionId === account.positionId)) people.push(account);
  }
  const externalPeople = rights.share ? roster.guests : [];
  const activeTasks = tasks.filter(t => ["pending", "in_progress"].includes(t.status));
  const counts = { openTasks: activeTasks.length, overdueTasks: activeTasks.filter(t => t.dueDate && new Date(t.dueDate) < new Date()).length };
  const project = serialize(p, user, records, names.get(p.owner), counts, true);
  const decisions = (p.decisions || []).filter(d => rights.finance ? rights.tier !== 3 || !["capital", "contract"].includes(d.kind) :
    d.kind === "milestone" && d.requester === userId)
    .map(d => ({ ...d, canDecide: canDecideProject(user, p, d),
      canOverrideMilestone: !!milestoneOverrideRole(user, p, d),
      canEdit: d.state === "Pending" && d.requester === userId && (rights.canRequest || d.kind === "milestone" && member) && !p.cancelled && !["Completed", "Archived", "On Hold"].includes(p.status),
      reviewer: d.kind === "acceptance" ? "Invited recipient" : ["contract", "capital"].includes(d.kind) ? "Board" :
        d.kind === "milestone" ? eligibleManagers(managers,d.requester).filter(a=>!d.approver || a.id===d.approver).map(a => a.name).join(", ") : d.kind === "plan" || d.kind === "change" && (d.days || d.cost) ||
        d.kind === "gate" && d.phase !== 1 && (d.phase !== 3 || !p.baseline) ? "Executive leadership" : "Project management or executive leadership",
    }));
  const ledger = rights.finance ? (p.ledger || []).filter(row => rights.tier <= 2 || row.kind !== "Labor") : [];
  project.assignments = p.assignments;
  project.departments = p.departments;
  return { ...common, project, people, externalPeople, documents, folders, audit, decisions, ledger,
    managers: managers.map(({ id, name }) => ({ id, name })), templates: rights.manage ? p.sectionTemplates || [] : [],
    workstreams: streams, milestoneActivity, taskAssignees, spaces: spaces.map(s => visibleSpace(s, rights.manage)),
    planPending: p.decisions?.some(d => d.state === "Pending" && ["gate", "plan"].includes(d.kind)),
    readiness: rights.manage ? await gateReadiness(p) : undefined,
    autoTeamUpdates: p.shares?.some(s => s.automatic?.updates), autoDocuments: p.shares?.some(s => s.automatic?.documents),
    shareholderPolicy: rights.share ? p.shareholderPolicy || "full" : undefined,
    shares: rights.share ? p.shares || [] : [], blockers: (p.blockers || []).filter(b => !streams || ((!b.milestone || streams.includes(b.milestone)) && (!b.task || tasks.some(t => String(t._id) === b.task)))),
    tasks: tasks.map(t => ({ ...t, canUpdate: rights.execute && (rights.manage || (String(t.assignedTo.userId) === userId &&
      (!t.positionId || t.positionId === selected))), canApprove: rights.execute && String(t.assignedTo.userId) !== userId &&
      (rights.technical || rights.manage) })) };
}
