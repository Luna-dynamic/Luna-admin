"use client";

import { useState } from "react";
import { businessDate, type Milestone, type ProjectDetail } from "@/lib/projects";
import { workSummary } from "@/lib/milestonePlanning";
import { dates, plainButton, Progress } from "./ProjectForms";

type Props = { data: ProjectDetail; rows: Milestone[]; status: (m: Milestone) => string };

export function ReportButtons({ data, rows, status }: Props) {
  const [pending,setPending] = useState("");
  const [error,setError] = useState("");
  if (!rows.some(m => !data.workstreams || data.workstreams.includes(m.id))) return null;
  async function generate(format:string) {
    setPending(format);
    setError("");
    try {
      const { milestoneReport, excelBytes, pdfDocument } = await import("@/lib/milestoneReports");
      const report = milestoneReport(data,rows,status);
      const name = data.project.name.replace(/[^\p{L}\p{N} _-]/gu,"").slice(0,65)+" milestones "+businessDate();
      if (format==="PDF") (await pdfDocument(report)).save(name+".pdf");
      else {
        const bytes = await excelBytes(report);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)],{ type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
        a.download = name+".xlsx";
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      }
    } catch { setError("Export failed. Please try again."); }
    finally { setPending(""); }
  }
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span>Export filtered milestones</span>
    {["PDF","Excel"].map(f=><button key={f} className={plainButton} disabled={!!pending}
      onClick={()=>generate(f)}>{pending===f ? "Preparing…" : f}</button>)}
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </div>;
}

export function MilestoneBoard({data,rows,status,select}: Props & {select:(id:string)=>void}) {
  const groups = ["Upcoming","Open","In progress","Blocked","In review","Complete"];
  const cards = rows.map(m=>{
    const visible = !data.workstreams || data.workstreams.includes(m.id);
    const {work,issues} = workSummary(data,m);
    const state = status(m);
    const started = work.progress || work.linked.some(t=>["in_progress","completed"].includes(t.status));
    const column = ["Blocked","In review","Complete"].includes(state) ? state :
      visible && issues.length ? "Blocked" : visible && started ? "In progress" : state==="Upcoming" ? state : "Open";
    return {m,column,visible,work};
  });
  return <div>
    <p className="text-sm text-slate-600 mb-3">Open a card to manage work. Cards move automatically as work and approvals change.</p>
    <div className="flex gap-3 overflow-x-auto pb-4 snap-x">
      {groups.map(group=>{
        const items = cards.filter(c=>c.column===group);
        return <section key={group} className="shrink-0 snap-start w-60 rounded-xl bg-slate-100 p-3 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <span className={"rounded-full h-2 w-2 "+(group==="Complete"?"bg-emerald-600":group==="Blocked"?"bg-red-600":"bg-blue-500")}/>
            {group} · {items.length}</h3>
          {items.map(({m,visible,work})=>{
            const late = !m.done && !!m.due && m.due < businessDate();
            const lead = data.people.find(a=>a.positionId===m.lead);
            return <button key={m.id} onClick={()=>select(m.id)} className="w-full bg-white rounded-lg shadow-sm text-left p-3 space-y-2 text-sm border border-slate-200 hover:border-blue-500">
              <strong className="block break-words">{m.title}</strong>
              <span className={"block "+(late?"text-red-700":"text-slate-600")}>{late?"Overdue · ":"Due · "}{dates(m.due)}</span>
              {lead && <span className="block break-words">{lead.name}</span>}
              {visible && work.active.length>0 && <span className="block">{work.confirmed.length}/{work.active.length} tasks confirmed</span>}
              {visible && work.progress!==undefined && <Progress value={m.done?100:work.progress}/>}
            </button>;
          })}
        </section>;
      })}
    </div>
  </div>;
}
