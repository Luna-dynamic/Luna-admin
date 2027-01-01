"use client";
import { PersonName } from "./PersonName";
import { useState } from "react";
import { uniquePeople, businessDate, type Milestone, type ProjectDetail } from "@/lib/projects";
import { milestoneCosts, workload } from "@/lib/milestonePlanning";
import { money } from "./PortfolioMetrics";
import { NoteForm, type Actions } from "./ProjectGovernance";
import { dates, field, mainButton } from "./ProjectForms";

export function Capacity({ data, select }: { data: ProjectDetail; select: (id:string)=>void }) {
  const [capacity,setCapacity] = useState(40);
  const groups = workload(data.tasks,businessDate());
  if (!groups.length) return null;
  return <details className="bg-slate-50 rounded-xl p-4 text-sm space-y-3">
    <summary className="font-semibold cursor-pointer">Team workload · {groups.length} people · {groups.filter(g => g.hours>capacity).length} over capacity</summary>
    <label>Hours available per person over the next seven days
      <input type="number" min={0} max={168} className="ml-2 p-2 border rounded w-20" value={capacity}
        onChange={e => setCapacity(Math.max(0,Math.min(168,Number(e.target.value))))}/></label>
    {groups.map(g => <details key={g.id} className="border-t pt-2">
      <summary className="cursor-pointer"><PersonName id={g.id} name={g.name}/> · <b className={g.hours>capacity ? "text-red-700" : ""}>{g.hours} / {capacity} h</b> · {g.items.length} open · {g.late} overdue · {g.unknown} missing hours or deadline</summary>
      {g.items.map(t => <button key={t._id} className="block text-left text-blue-700 py-1 break-words"
        onClick={() => select(t.milestoneId!)}>{t.title} · {t.hours || "–"} h · {dates(t.dueDate || "")}</button>)}
    </details>)}
  </details>;
}

export function Planning({ data, m, busy, send, locked }: Actions & { m: Milestone; locked: boolean }) {
  const { rights, project: p } = data;
  const entries = data.blockers.filter(b => b.milestone === m.id);
  const costs = milestoneCosts(m,data.ledger);
  const amount = (n:number) => money(n,p.budgetCurrency || "");
  const people = data.people.filter(a => a.positionId && p.memberPositions?.includes(a.positionId) &&
    (!p.workstreams?.some(w => w.position === a.positionId) || p.workstreams.some(w => w.position === a.positionId && w.milestone === m.id)));
  return <>
    {rights.execute && !locked && !entries.some(b=>b.kind==="Issue" && !b.resolved) && <details className="text-sm">
      <summary className="cursor-pointer text-rose-700 font-medium">Flag as blocked</summary>
      <form className="space-y-2 mt-2" onSubmit={async e=>{
        e.preventDefault();
        const el=e.currentTarget;
        if(await send({action:"blocker",milestone:m.id,kind:"Issue",severity:"High",escalated:false,mitigation:"Review and resolve the reported blocker.",...Object.fromEntries(new FormData(el))}))el.reset();
      }}>
        <label className="block">What is blocking work?<input required name="title" minLength={3} maxLength={500} className={field}/></label>
        <label className="block">Who can help?<select className={field} name="owner"><option value="">Project management</option>
          {uniquePeople(people,p.memberPositions).map(a=><option key={a.id} value={a.positionId}>{a.name}</option>)}</select></label>
        <label className="block">Respond by<input name="due" type="date" required defaultValue={m.due} className={field}/></label>
        <button disabled={busy} className={mainButton}>Flag issue</button>
      </form>
    </details>}
    {rights.finance && p.budgetCurrency && <details className="border rounded-lg p-3 text-sm space-y-2">
      <summary className="cursor-pointer font-semibold">Budget · {amount(costs.spent)} spent of {amount(m.allocation || 0)}</summary>
      <p className={costs.balance<0 ? "text-red-700" : ""}>Remaining · {amount(costs.balance)} · Purchase orders · {amount(costs.committed)}</p>
      <p>Based on visible ledger entries linked to this milestone. Project-wide expenses and quotes are excluded.</p>
      <a href="?tab=Expenditure" className="text-blue-700 underline">Open financial ledger</a>
    </details>}
    {(entries.length>0 || rights.execute && !locked) && <details open={entries.some(b=>b.kind==="Issue" && !b.resolved)} className="border rounded-lg p-3 space-y-3 text-sm">
      <summary className="cursor-pointer font-semibold">Risks and issues · {entries.filter(b => !b.resolved).length} open</summary>
      {entries.map(b => <div key={b.id} className="border-t pt-2 space-y-1 break-words">
        <b>{b.kind} · {b.severity} · {b.title}</b>
        <p>{people.filter(a=>a.positionId===b.owner).map(a=><PersonName key={a.id} id={a.id} name={a.name}/>)[0] || "Project management"} · {dates(b.due || "")}{b.escalated && " · Escalated to executive"}</p>
        <p>{b.mitigation}</p>
        {b.resolved ? <p>Resolved · {b.resolved}</p> : rights.manage && (!b.escalated || rights.executive) &&
          <NoteForm title="Resolve" button="Record resolution" busy={busy} submit={note => send({ action:"resolve", id:b.id,note })}>Resolution</NoteForm>}
      </div>)}
      {rights.execute && !locked && <form className="grid gap-2 sm:grid-cols-2" onSubmit={async e => {
        e.preventDefault();
        const el = e.currentTarget;
        const body = new FormData(el);
        if (await send({ action:"blocker", milestone:m.id, ...Object.fromEntries(body), escalated:body.has("escalated") })) el.reset();
      }}>
        <label>Type<select className={field} name="kind"><option>Risk</option><option>Issue</option></select></label>
        <label>Severity<select name="severity" className={field} defaultValue="Medium">{["Low","Medium","High","Critical"].map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="sm:col-span-2">Description<input className={field} required name="title" minLength={3} maxLength={500}/></label>
        <label>Responsible<select className={field} name="owner"><option value="">Project management</option>
          {uniquePeople(people,p.memberPositions).map(a => <option key={a.positionId} value={a.positionId}>{a.name}</option>)}</select></label>
        <label>Respond by<input type="date" name="due" className={field} required/></label>
        <label className="sm:col-span-2">Response plan<textarea name="mitigation" className={field} minLength={3} maxLength={500} required/></label>
        <label><input type="checkbox" name="escalated"/> Escalate for executive resolution</label>
        <button disabled={busy} className={mainButton}>Report risk or issue</button>
        <p className="sm:col-span-2">Open issues prevent completion. Resolve all risks and issues before the next project review.</p>
      </form>}
    </details>}
  </>;
}
