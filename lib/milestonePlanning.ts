import { canPlanTasks, openProject, milestoneWork, weightedProgress, type ProjectDetail, type Milestone, type LedgerRow, type ProjectTask } from "./projects";
import { outstanding } from "./milestoneSections";

export function workSummary(data: ProjectDetail, m: Milestone) {
  const space = data.spaces?.find(s => s.milestone === m.id);
  const remaining = outstanding(space?.sections || []);
  const required = space?.sections.flatMap(s => s.fields.filter(f => f.required || f.versions?.length)).length || 0;
  const privateCheck = space?.privatePending ? 1 : 0;
  const work = milestoneWork(m, data.tasks, required + privateCheck, remaining.length + privateCheck);
  const issues = data.blockers.filter(b => b.milestone === m.id && b.kind === "Issue" && !b.resolved);
  return { space, remaining, work, issues, ready: work.ready && !issues.length };
}

export const stages = ["Upcoming","Open","In progress","Blocked","Ready for approval","In review","Complete"] as const;
export function prerequisitePending(m: Milestone, list: Milestone[]) {
  return !!m.blocked || !!m.dependsOn?.some(id => !list.find(n => n.id === id)?.done);
}

export function milestoneStage(data: ProjectDetail, m: Milestone, today: string): typeof stages[number] {
  if (m.done) return "Complete";
  if (m.inReview) return "In review";
  if (prerequisitePending(m,data.project.milestones)) return "Blocked";
  if (data.rights.tier !== 5 && (!data.workstreams || data.workstreams.includes(m.id))) {
    const { work, issues } = workSummary(data,m);
    if (issues.length) return "Blocked";
    if (work.progress === 100) return "Ready for approval";
    if (work.progress || work.active.some(t => t.status !== "pending")) return "In progress";
  }
  return m.start && m.start > today ? "Upcoming" : "Open";
}

export function nextStep(data:ProjectDetail,m:Milestone) {
  if(data.rights.tier===5 || (data.workstreams && !data.workstreams.includes(m.id)))return;
  if(m.done)return {label:"View completion",panel:"Sign-off"} as const;
  if(m.inReview)return {label:"Track approval",panel:"Sign-off"} as const;
  if(canPlanTasks(data.project,data.rights) && !data.planPending && !m.hiddenSections?.includes("Tasks") &&
      !data.tasks.some(t=>t.milestoneId===m.id && t.status!=="cancelled"))
    return {label:"Add a task",panel:"Tasks",task:"new"} as const;
  if(prerequisitePending(m,data.project.milestones))return {label:"View dependencies",panel:"Overview"} as const;
  const {issues,work,remaining,space}=workSummary(data,m);
  if(issues.length)return {label:"View open issues",panel:"Overview"} as const;
  if(work.checked<work.checks)return {label:"Open checklist",panel:"Checklist"} as const;
  if(work.confirmed.length<work.active.length)return {
    label:work.completed.length<work.active.length?"Open tasks":work.technical.length<work.active.length?"Technical review":"Manager review",
    panel:"Tasks"
  } as const;
  if(remaining.length)return {label:"Open requirements",panel:"Custom sections"} as const;
  if(space?.privatePending)return {label:"View requirements",panel:"Sign-off"} as const;
  if(!work.checks && !work.active.length && !space?.sections.length && data.rights.manage && data.rights.execute && !m.hiddenSections?.includes("Tasks") && !data.planPending)
    return {label:"Add a task",panel:"Tasks",task:"new"} as const;
  const assigned=data.rights.manage || (data.member && data.selected && (m.lead===data.selected || m.responsible?.includes(data.selected)));
  return {label:assigned && !data.planPending && openProject(data.project)?"Mark milestone as complete":"View completion",panel:"Sign-off"} as const;
}

export function weightedWork(data: ProjectDetail) {
  return weightedProgress(data.project.milestones.filter(m => !data.workstreams || data.workstreams.includes(m.id)),
    m => m.done ? 100 : workSummary(data,m).work.progress ?? 0);
}

export function milestoneCosts(m: Milestone, ledger: LedgerRow[]) {
  const rows = ledger.filter(r => r.milestone === m.id);
  const sum = (kinds: string[]) => rows.filter(r => kinds.includes(r.kind)).reduce((n,r) => n+Math.round(r.amount*100),0)/100;
  const spent = sum(["OpEx","CapEx","Labor"]);
  return { spent, committed: sum(["PO"]), balance: Math.round(((m.allocation || 0)-spent)*100)/100 };
}

export function workload(tasks: ProjectTask[], today: string) {
  const end = new Date(Date.parse(today)+6*86400000).toISOString().slice(0,10);
  const groups = new Map<string,ProjectTask[]>();
  for (const t of tasks) {
    if (!["in_progress","pending"].includes(t.status) || !t.milestoneId) continue;
    const key = t.assignedTo.userId;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(t);
  }
  return [...groups].map(([id,items]) => {
    const due = items.filter(t => t.dueDate && t.dueDate.slice(0,10) <= end);
    return { id, name: items[0].assignedTo.name, items, hours: due.reduce((n,t) => n+(t.hours || 0),0),
      late: items.filter(t => t.dueDate && t.dueDate.slice(0,10)<today).length,
      unknown: items.filter(t => !t.hours || !t.dueDate).length };
  }).sort((a,b) => b.hours-a.hours);
}
