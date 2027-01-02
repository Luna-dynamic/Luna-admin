export const statuses = ["Draft", "Planning", "Active", "On Hold", "Completed", "Archived"] as const;
export type Status = typeof statuses[number];
// Pick one eligible position per account for display. Keep all stored assignments intact.
export function uniquePeople<T extends { id: string; positionId?: string }>(people: T[], preferred: (string | undefined)[] = []): T[] {
  const priority = new Map<string, number>();
  preferred.forEach((key, i) => { if (key && !priority.has(key)) priority.set(key, i); });
  const score = (p: T) => priority.get(p.positionId || p.id) ?? Infinity;
  const chosen = new Map<string, T>();
  for (const person of people) {
    const current = chosen.get(person.id);
    if (!current || score(person) < score(current)) chosen.set(person.id, person);
  }
  return [...chosen.values()];
}

export type Member = { projectRole?: string; responsibilities?: string; rank?: number; id: string; positionId?: string; title?: string; name: string };
export const optionalSections = ["Tasks", "Timeline", "History"] as const;
export function milestoneCode(m:Milestone) {
  return m.sequence ? "MS-"+String(m.sequence).padStart(2,"0") : "";
}

// Allocate from a project-wide high-water mark, including rows predating codes.
export function numberMilestones(project:Pick<Project,"milestones"|"lastSequence"|"baseline">, rows:Milestone[]) {
  let lastSequence=Math.max(project.lastSequence||0,...project.milestones.map(m=>m.sequence||0));
  const existing=new Map(project.milestones.map(m=>[m.id,{
    sequence:m.sequence || ++lastSequence,
    originalDue:m.originalDue || project.baseline?.milestones.find(a=>a.id===m.id)?.due || m.due
  }]));
  const milestones=rows.map(m=>{
    const prior=existing.get(m.id);
    return {...m,sequence:prior?.sequence || ++lastSequence,originalDue:prior?.originalDue || m.due};
  });
  return {lastSequence,milestones};
}

export type Milestone = {
  sequence?:number; originalDue?:string; category?:string; priority?:"Standard"|"Major"|"Critical Gate";
  proof?:string;
  weight?: number; allocation?: number;
  hiddenSections?: (typeof optionalSections)[number][];
  id: string; title: string; due: string; done: boolean; inReview?: boolean; blocked?: boolean; start?: string; lead?: string;
  responsible?: string[]; files?: Attachment[]; createdBy?: string; createdAt?: string; acceptance?: string; dependsOn?: string[]; checklist?: string[]; checked?: number[];
  finishedAt?: string; signedBy?: string; evidence?: string;
};
export type Attachment = { id: string; name: string; size: number };
export type Mention = { id: string; name: string };
export type MilestoneComment = { authorId?:string; id: string; parentId?: string; milestone?: string; guest?: string; guestName?: string; mentions?: Mention[]; author: string; at: string; message: string; files: Attachment[] };
export const departmentThemes = {
  Ocean: "#0369a1", Sky: "#0284c7", Royal: "#1d4ed8", Navy: "#172554", Crimson: "#be123c",
  Coral: "#d54435", Teal: "#0f766e", Forest: "#15803d", Violet: "#6d28d9", Plum: "#9333a3",
  Amber: "#b45309", Graphite: "#334155",
} as const;
export type DepartmentTheme = keyof typeof departmentThemes;
export type ProjectDepartment = { id: string; name: string; members: string[]; theme?: DepartmentTheme; roles?: ProjectAssignment[] };
export type ProjectAssignment = { key: string; title: string; responsibilities: string };
export type UpdateLink = { label: string; url: string };
export const linkedUpdatesWarning = "This milestone has linked updates and cannot be deleted.";
export type UpdatePost = {
  authorId?:string; canEdit?:boolean; editedAt?:string; editVersion?:number;
  id: string; project: string; title: string; message: string; at: string; author: string; role: string;
  audience?: "management" | "team"; audiences?: string[]; recipients?: string[]; milestone?: string | null; nextSteps?: string;
  kind: "Progress" | "Decision" | "Risk" | "Handover"; links: (string | UpdateLink)[];
  files: Attachment[];
};
export type ProjectPlan = Pick<Project, "name" | "description" | "category" | "start" | "end" | "budget" | "milestones">;
export type ShareholderPolicy = "full" | "selected" | "hidden";
export type Project = {
  lastSequence?:number;
  phase?: number; department?: string; leadPosition?: string; workstreams?: { position: string; milestone: string }[]; definition?: Partial<Charter>; baseline?: Baseline;
  sharedView?: boolean; locked?: boolean; financials?: Financials; health?: { schedule: Health; budget?: Health; scope?: Health };
  update?: string; cancelled?: boolean; pending?: number;
  avatar?: string;
  budget?: number; budgetCurrency?: string; openTasks?: number; overdueTasks?: number;
  ownerPosition?: string; memberPositions?: string[]; assignments?: ProjectAssignment[]; departments?: ProjectDepartment[];
  ownerName?: string;
  id: string; name: string; description: string; category: string; owner: string; members: string[];
  start: string; end: string; objectives: string; milestones: Milestone[]; status: Status;
  progress: number; updatedAt: string; revision: number; managed: boolean;
};
export type Activity = { actorId?:string; at: string; actor: string; description: string };
export type ProjectTask = {
  hours?: number; weight?: number;
  correction?: string; reviewSince?: string;
  milestoneId?: string; peerReview?: string; technicalApproval?: string; confirmed?: string;
  logs?: { actor: string; at: string; message: string }[]; canUpdate?: boolean; canApprove?: boolean;
  _id: string; positionId?: string; title: string; description: string; dueDate?: string; priority: string;
  status: string; assignedTo: { userId: string; name: string };
};
export type ProjectDoc = { folder?: string; technical?: boolean; id: string; name: string; size: number; uploadedBy: string; date: string };
export const phases = ["Concept & Feasibility", "Charter Sign-Off", "Execution & Engineering",
  "QA & Compliance", "Handover & Closeout"] as const;
export const charterFields = {
  businessCase: "Strategic business case", objectives: "Objectives", kpis: "KPIs and targets",
  inScope: "In scope", outOfScope: "Out of scope", deliverables: "Key deliverables",
  acceptance: "Acceptance criteria", resources: "Resource allocation", raci: "Governance RACI",
  risks: "Initial risk register",
} as const;
export type Charter = Record<keyof typeof charterFields, string>;
export type Baseline = { definition: Charter; start: string; end: string; budget: number; currency: string;
  milestones: Milestone[]; approvedAt: string };
export type AutomaticSharing = { milestones: boolean; documents: boolean; updates: boolean };
export type Share = { automatic?: AutomaticSharing; position: string; holder: string; role: string; label: string; milestones: string[];
  documents: string[]; updates?: string[]; terms: "none" | "revenue" | "billing"; value?: number; currency?: string };
export function sharesMilestone(share: Share, id: string) {
  return share.automatic?.milestones || share.milestones.includes(id);
}

export type LedgerRow = { milestone?: string; id: string; kind: "CapEx" | "OpEx" | "Labor" | "Quote" | "PO";
  title: string; amount: number; date: string; department: string; vendor?: string };
export type Forecast = { revenue: number; direct: number; operating: number; depreciation: number;
  interest: number; tax: number };
export type Decision = { approver?:string; proof?:string; id: string; kind: "gate" | "change" | "capital" | "contract" | "acceptance" | "milestone" | "plan";
  plan?: ProjectPlan; title: string; reason: string; phase: number; target?: string; days?: number; cost?: number;
  definition?: Charter; requestedBy: string; requester: string; at: string;
  state: "Pending" | "Approved" | "Rejected" | "Withdrawn"; decidedBy?: string; decidedAt?: string; note?: string;
  overrideRole?: "Admin" | "Super Admin"; canOverrideMilestone?: boolean;
  canDecide?: boolean; canEdit?: boolean; reviewer?: string };
export type Blocker = { milestone?: string; kind?: "Risk" | "Issue"; severity?: string; owner?: string; due?: string; mitigation?: string;
  id: string; title: string; task?: string; escalated: boolean; reporter: string;
  resolved?: string; at: string };
export type Health = "Red" | "Amber" | "Green" | "Unrated";
export type Financials = { currency: string; budget: number; actual: number; burn: number | null;
  contract?: number; capital?: number; capex: number; opex: number; labor?: number;
  income?: number; expenses?: number; profit?: number; timeline: number | null;
  grossMargin?: number | null; netMargin?: number | null; ebitda?: number; forecast?: Forecast;
  commitments: number; otherCurrencies: string[] };
export type ProjectRights = {
  deletion?: "direct" | "request" | "pending";
  tier: number; role: string; manage: boolean; edit: boolean; execute: boolean; board: boolean;
  executive: boolean; finance: boolean; technical: boolean; share: boolean; readOnly: boolean;
  rawFinance: boolean; canGate: boolean; canRequest: boolean; canChange: boolean;
};
export type ProjectAudit = { at: string; actor: string; role: string; description: string; revision: number };
export type GateCheck = { label: string; ready: boolean; tab: string };
export type ProjectManager = { id: string; position: string; name: string; title: string };
export type ManagementItem = Pick<Decision,"id"|"title"|"state"|"at"|"requestedBy"|"decidedAt"|"decidedBy"> & {
  project: string; name: string; mine: boolean; canDecide: boolean; paused: boolean;
};
export type ProjectDetail = {
  managers?: Pick<ProjectManager, "id" | "name">[];
  templates?: import("./milestoneSections").SectionTemplate[];
  spaces?: import("./milestoneSections").MilestoneSpace[];
  taskAssignees?: string[];
  workstreams?: string[];
  planPending?: boolean;
  milestoneActivity?: (Activity & { milestoneId: string })[];
  readiness?: GateCheck[];
  project: Project; people: Member[]; tasks: ProjectTask[]; documents: ProjectDoc[]; folders?: string[];
  selected?: string; userId: string; admin: boolean; rights: ProjectRights;
  decisions: Decision[]; blockers: Blocker[]; ledger: LedgerRow[]; shares: Share[];
  posts: UpdatePost[]; autoTeamUpdates?: boolean; autoDocuments?: boolean; comments: MilestoneComment[]; contacts: Mention[]; conversationGuests: Mention[]; member: boolean; shareholderPolicy?: ShareholderPolicy; externalPeople: Member[]; audit: ProjectAudit[]; shared?: Pick<Share, "terms" | "value" | "currency">;
};
export type Portfolio = { management?: ManagementItem[]; projects: Project[]; people: Member[]; admin: boolean; rights: ProjectRights;
  inbox: { project: string; avatar?: string; name: string; title: string; tab: string; decision?: string }[] };
export function phaseOf(p: Pick<Project, "status" | "phase">) {
  if (p.phase) return p.phase;
  if (p.status === "Completed" || p.status === "Archived") return 5;
  if (p.status === "Active" || p.status === "On Hold") return 3;
  return 1;
}
// Assignment is independent of permission to start or review work.
export function canPlanTasks(project:Pick<Project,"phase"|"status"|"cancelled">,rights:Pick<ProjectRights,"manage">){
  return rights.manage && !project.cancelled && openProject(project) && [1,2].includes(phaseOf(project));
}

export const openProject = (p: Pick<Project, "status">) => !["On Hold", "Archived", "Completed"].includes(p.status);

export const businessDate = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
export const deadline = (date?: string) => date ? new Date(date + "T23:59:59.999+03:00") : undefined;
export const isLate = (project: Project) => {
  const today = businessDate();
  return !["Completed", "Archived", "Draft"].includes(project.status) && (
    (!!project.end && project.end < today) || project.milestones.some(m => !m.done && m.due && m.due < today) ||
    !!project.overdueTasks
  );
};
export function milestoneWork(m: Milestone, tasks: ProjectTask[], requirements = 0, pending = 0) {
  const linked = tasks.filter(t => t.milestoneId === m.id);
  const active = linked.filter(t => t.status !== "cancelled");
  const completed = active.filter(t => t.status === "completed");
  const technical = completed.filter(t => t.technicalApproval);
  const confirmed = technical.filter(t => t.confirmed);
  const checks = m.checklist?.length || 0;
  const checked = m.checklist?.filter((_, i) => m.checked?.includes(i)).length || 0;
  const weight = (list: ProjectTask[]) => list.reduce((sum,t) => sum + (t.weight || 1), 0);
  const steps = checks + weight(active) * 3 + requirements;
  const finished = checked + weight(completed) + weight(technical) + weight(confirmed) + requirements - pending;
  return { linked, active, completed, technical, confirmed, checks, checked,
    ready: finished === steps, progress: steps ? finished === steps ? 100 : Math.min(99, Math.round(100 * finished / steps)) : undefined };
}

export const isAdministrator = (role: string) => role === "admin" || role === "super_admin";
export function weightedProgress(milestones: Milestone[], progress: (m: Milestone) => number) {
  const total = milestones.reduce((sum,m) => sum + (m.weight || 1), 0);
  if (!total) return 0;
  const done = milestones.reduce((sum,m) => sum + (m.weight || 1) * progress(m), 0);
  return done === total * 100 ? 100 : Math.min(99, Math.round(done / total));
}
export const projectProgress = (p: Pick<Project, "milestones" | "status" | "progress">) =>
  p.status === "Completed" ? 100 : p.milestones.length
    ? weightedProgress(p.milestones, m => m.done ? 100 : 0) : p.progress;
