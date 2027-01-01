import { businessDate, type Milestone, type Project } from "@/lib/projects";
import { dates } from "./ProjectForms";

const day = 86400000;
export function MilestoneTimeline({ project, rows, select }: {
  project: Project; rows: Milestone[]; select: (id: string) => void;
}) {
  const visible = rows.filter(m => !m.hiddenSections?.includes("Timeline") && (m.start || m.due));
  if (!visible.length) return null;
  const baseline = new Map(project.baseline?.milestones.map(m => [m.id, m.due]));
  const times = [project.start, project.end, ...visible.flatMap(m => [m.start, m.due, baseline.get(m.id)])]
    .filter((s): s is string => !!s).map(Date.parse);
  const start = Math.min(...times);
  const end = Math.max(...times);
  const today = businessDate();
  const offset = (date: string) => 100 * (Date.parse(date) - start) / (end - start + day);
  const now = offset(today);
  return <details open className="rounded-xl bg-slate-50 p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Timeline · {visible.length} scheduled</summary>
    <div className="overflow-x-auto">
      <div className="min-w-[540px] grid grid-cols-[11rem_1fr] gap-x-3 gap-y-2 mt-4 items-center">
        <span>Milestone</span>
        <div className="flex justify-between text-xs text-slate-600">
          {Array.from(new Set([start, ...(end - start >= 10 * day ? [start + Math.floor((end - start) / (2 * day)) * day] : []), end]))
            .map(t => <span key={t}>{dates(new Date(t).toISOString())}</span>)}
        </div>
        {visible.map(m => {
          const due = m.due || m.start!;
          const left = offset(m.start || due);
          const width = offset(due) - left + 100 * day / (end - start + day);
          const original = baseline.get(m.id);
          const label = m.title + " · " + (m.start ? dates(m.start) + " – " : "") + dates(m.due);
          return <button key={m.id} className="col-span-2 grid grid-cols-[11rem_1fr] items-center gap-3 text-left hover:bg-blue-50"
            title={label} aria-label={label} onClick={() => select(m.id)}>
            <span className="truncate">{m.title}</span>
            <span className="relative h-6 bg-slate-200/60 rounded overflow-hidden">
              <span className={"absolute top-1 h-4 rounded min-w-[2px] " + (m.done ? "bg-emerald-600" :
                m.due && m.due < today ? "bg-red-600" : "bg-blue-600")} style={{ left: left + "%", width: width + "%" }}/>
              {original && original !== m.due && <span className="absolute h-full border-l-2 border-dashed border-slate-900"
                style={{ left: offset(original) + "%" }} title={"Original deadline " + dates(original)}/>}
              {now >= 0 && now < 100 && <span className="absolute h-full border-l-2 border-amber-500" style={{ left: now + "%" }}/>}
            </span>
          </button>;
        })}
      </div>
    </div>
    <p className="mt-3 text-xs text-slate-600">Blue · planned　 Green · complete　 Red · overdue
      {now >= 0 && now < 100 && "　 Amber line · today"}{baseline.size > 0 && "　 Dashed line · original deadline"}</p>
  </details>;
}
