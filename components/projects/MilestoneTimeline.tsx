"use client";
import { useState } from "react";
import { milestoneCode, businessDate, type ProjectTask, type Milestone, type Project } from "@/lib/projects";
import { dates } from "./ProjectForms";

const day = 86400000;
export function MilestoneTimeline({ project, rows, select, tasks = [] }: { tasks?: ProjectTask[];
  project: Project; rows: Milestone[]; select: (id: string) => void;
}) {
  const [zoom,setZoom] = useState(0);
  const [expanded,setExpanded] = useState(false);
  const visible = rows.filter(m => !m.hiddenSections?.includes("Timeline") && (m.start || m.due));
  if (!visible.length) return null;
  const baseline = new Map(project.baseline?.milestones.map(m => [m.id, m.due]));
  for(const m of visible)if(m.originalDue)baseline.set(m.id,m.originalDue);
  const work = tasks.filter(t => t.status !== "cancelled" && t.dueDate && visible.some(m => m.id === t.milestoneId));
  const times = [project.start, project.end, ...(expanded ? work.map(t => t.dueDate?.slice(0,10)) : []), ...visible.flatMap(m => [m.start, m.due, baseline.get(m.id)])]
    .filter((s): s is string => !!s).map(Date.parse);
  const start = Math.min(...times);
  const end = Math.max(...times);
  const span = (end-start)/day;
  const widthPx = Math.min(24000,Math.max(540,190+zoom*(span+1)));
  const ticks = Math.min(span, Math.floor((widthPx-190)/120));
  const today = businessDate();
  const offset = (date: string) => 100 * (Date.parse(date) - start) / (end - start + day);
  const now = offset(today);
  return <details open className="rounded-xl bg-slate-50 p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Timeline · {visible.length} scheduled</summary>
    <div className="flex flex-wrap items-center mt-3 gap-3">
      <label>Scale <select className="border rounded p-1" value={zoom} onChange={e => setZoom(Number(e.target.value))}>
        <option value={0}>Fit</option><option value={5}>Weeks</option><option value={26}>Days</option></select></label>
      {work.length>0 && <label><input type="checkbox" checked={expanded} onChange={e=>setExpanded(e.target.checked)}/> Task deadlines</label>}
    </div>
    <div className="overflow-x-auto">
      <div style={{minWidth:widthPx}} className="min-w-[540px] grid grid-cols-[11rem_1fr] gap-x-3 gap-y-2 mt-4 items-center">
        <span>Milestone</span>
        <div className="flex justify-between text-xs text-slate-600">
          {Array.from(new Set([start, ...Array.from({length:Math.max(0,ticks-1)},(_,i)=>start+Math.round((i+1)*span/ticks)*day), end]))
            .map(t => <span key={t}>{dates(new Date(t).toISOString())}</span>)}
        </div>
        {visible.map(m => {
          const due = m.due || m.start!;
          const left = offset(m.start || due);
          const width = offset(due) - left + 100 * day / (end - start + day);
          const original = baseline.get(m.id);
          const label = m.title + " · " + (m.start ? dates(m.start) + " – " : "") + dates(m.due);
          const predecessors = (m.dependsOn || []).map(id => project.milestones.find(n => n.id === id)).filter(Boolean);
          return <div className="contents" key={m.id}><button className="col-span-2 grid grid-cols-[11rem_1fr] items-center gap-3 text-left hover:bg-blue-50"
            title={label} aria-label={label} onClick={() => select(m.id)}>
            <span className="truncate sticky left-0 bg-slate-50 z-10">{milestoneCode(m)} {m.title}<small className="block">{dates(due)}</small></span>
            <span className="relative h-6 bg-slate-200/60 rounded overflow-hidden">
              <span className={"absolute top-1 h-4 rounded min-w-[2px] " + (m.done ? "bg-emerald-600" :
                m.due && m.due < today ? "bg-red-600" : "bg-blue-600")} style={{ left: left + "%", width: width + "%" }}/>
              {original && original !== m.due && <span className="absolute h-full border-l-2 border-dashed border-slate-900"
                style={{ left: offset(original) + "%" }} title={"Original deadline " + dates(original)}/>}
              {now >= 0 && now < 100 && <span className="absolute h-full border-l-2 border-amber-500" style={{ left: now + "%" }}/>}
            </span>
          </button>
          {predecessors.length>0 && <div className="col-span-2 flex gap-2 text-xs">
            <span>After</span>{predecessors.map(n => n && <button className={n.done ? "text-emerald-700" : "text-amber-800"} key={n.id} onClick={()=>select(n.id)}>{n.title} · {n.done ? "Complete" : "Waiting"}</button>)}
          </div>}
          {expanded && work.filter(t=>t.milestoneId===m.id).map(t=><button key={t._id} title={t.title+" · "+dates(t.dueDate!)} onClick={()=>select(m.id)}
            className="col-span-2 grid grid-cols-[11rem_1fr] gap-3 text-xs text-left">
            <span className="pl-3 truncate sticky left-0 bg-slate-50 z-10">{t.title}</span>
            <span className="relative border-b"><span className="absolute text-blue-800" style={{left:offset(t.dueDate!.slice(0,10))+"%"}}>◆</span></span>
          </button>)}
          </div>;
        })}
      </div>
    </div>
    <p className="mt-3 text-xs text-slate-600">Blue · planned　 Green · complete　 Red · overdue
      {now >= 0 && now < 100 && "　 Amber line · today"}{baseline.size > 0 && "　 Dashed line · original deadline"}</p>
  </details>;
}
