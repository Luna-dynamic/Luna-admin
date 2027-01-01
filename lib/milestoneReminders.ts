import { ancestors, inTerm, type Position } from "./organization";
import type { StoredProject } from "./projectAccess";
import type { MilestoneSpace } from "./milestoneSections";
import { deadline, type ProjectTask } from "./projects";

type Alert = { id: string; milestone: string; message: string; recipients: string[] };
export type ScheduledTask = ProjectTask & { pathwayId: string; completedAt?: string };
const day = 86400000;

export function milestoneAlerts(p: StoredProject, positions: Position[], tasks: ScheduledTask[], spaces: MilestoneSpace[], now: Date) {
  const alerts: Alert[] = [];
  const project = String(p._id);
  const date = new Date(now.getTime() + 3 * 3600000).toISOString().slice(0,10);
  const team = positions.filter(a => a.rank < 8 && inTerm(a, date) && p.members.includes(a.holder) &&
    (!p.memberPositions || p.memberPositions.includes(a.id)));
  const management = team.filter(a => a.rank <= 5 && a.rank > 0);
  for (const m of p.milestones) {
    if (m.done) continue;
    function queue(key: string, since: string | Date | undefined, title: string, position?: string, exclude?: string, technical = false, managersOnly = false) {
      if (!since) return;
      const elapsed = now.getTime() - new Date(since).getTime();
      if (!Number.isFinite(elapsed) || elapsed < day) return;
      const level = elapsed >= 3 * day ? 2 : 1;
      const person = team.find(a => a.id === position);
      const supervisors = person ? ancestors(positions,person).filter(a => management.includes(a) && a.holder !== exclude) : [];
      const reviewers = technical ? team.filter(a => a.rank === 6 && (!p.workstreams?.some(w => w.position === a.id) ||
        p.workstreams.some(w => w.position === a.id && w.milestone === m.id))) : [];
      const primary = supervisors[0] || management.find(a => a.id === p.leadPosition && a.holder !== exclude);
      const targets = new Set(reviewers.map(a => a.holder));
      if (primary) targets.add(primary.holder);
      if (!primary || level === 2) {
        if (supervisors[1]) targets.add(supervisors[1].holder);
        if (!managersOnly || management.some(a => a.holder === p.owner)) targets.add(p.owner);
      }
      if (exclude) targets.delete(exclude);
      if (!targets.size) management.filter(a => a.holder !== exclude).forEach(a => targets.add(a.holder));
      const recipients = [...targets].filter(Boolean);
      if (recipients.length) alerts.push({ id: [project, m.id, key, new Date(since).toISOString(), level].join(":"),
        milestone: m.id, recipients, message: (level === 2 ? "Escalation · " : "Reminder · ") + title });
    }
    if (m.due) queue("deadline", deadline(m.due), "Milestone overdue since " + m.due, m.lead);
    const pending = p.decisions?.find(d => d.kind === "milestone" && d.target === m.id && d.state === "Pending");
    if (pending) queue(pending.id, pending.at, "Milestone awaiting approval", m.lead, pending.requester);
    for (const t of tasks.filter(t => t.milestoneId === m.id)) {
      if (t.status === "completed" && !t.confirmed) {
        const stage = t.technicalApproval ? "Management" : "Technical";
        queue(t._id + stage, t.reviewSince || t.completedAt, stage + " review pending · " + t.title,
          t.positionId, String(t.assignedTo.userId), !t.technicalApproval);
      } else if (["pending","in_progress"].includes(t.status)) {
        queue(t._id + ":due", t.dueDate, "Task overdue · " + t.title, t.positionId, String(t.assignedTo.userId));
      }
    }
    for (const s of spaces.find(a => a.milestone === m.id)?.sections || []) {
      for (const f of s.fields) {
        const last = f.versions?.at(-1);
        if (last && !last.review) queue(f.id, last.at, "Deliverable awaiting management review", f.owner || m.lead, last.user, false, true);
      }
    }
  }
  return alerts;
}
