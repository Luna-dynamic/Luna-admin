import { milestoneWork, weightedProgress, type ProjectDetail, type Milestone, type LedgerRow, type ProjectTask } from "./projects";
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
