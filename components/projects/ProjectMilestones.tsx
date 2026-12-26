"use client";

import { useState } from "react";
import Link from "next/link";
import { businessDate, milestoneProgress, type Milestone } from "@/lib/projects";
import { type Actions, NoteForm } from "./ProjectGovernance";
import { field, panel, dates, mainButton, plainButton, Progress } from "./ProjectForms";
import { PostCard } from "./ProjectUpdates";

type Props = Actions & { selected?: string; edit: (id?: string) => void; task: (id: string) => void; post: (id: string) => void };

export function Milestones({ data, busy, send, edit, task, post, selected }: Props) {
  const { project: p, rights, tasks, decisions } = data;
  const [focus, setFocus] = useState(selected || "");
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const today = businessDate();
  const list = p.milestones.slice().sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const start = Date.parse(p.start || list.find(m => m.start)?.start || today);
  const finish = Date.parse(p.end || list.filter(m => m.due).at(-1)?.due || today);
  const range = Math.max(86400000, finish - start);
  const offset = (day: string) => Math.min(100, Math.max(0, (Date.parse(day) - start) / range * 100));
  const status = (m: Milestone) => m.done ? "Complete" :
    m.inReview ? "In review" :
    m.blocked || m.dependsOn?.some(id => !list.find(n => n.id === id)?.done) ? "Blocked" :
    m.due && m.due < today ? "Overdue" : m.start && m.start > today ? "Upcoming" : "Open";
  const counts = ["Complete", "Overdue", "Blocked", "In review"];
  const external = rights.tier === 5;
  const canEdit = rights.edit || rights.canChange;
  const gate = decisions.some(d => ["gate", "plan"].includes(d.kind) && d.state === "Pending");
  const rows = list.filter(m => (!filter || status(m) === filter) && m.title.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className={panel + " space-y-5"}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold text-lg">{external ? "Shared milestones" : "Milestone plan"}</h2>
      {canEdit && !gate && <button className={mainButton} onClick={() => edit()}>{list.length ? "Edit plan" : "Add milestones"}</button>}
    </header>
    <Progress value={p.progress}/>
    <div className="flex flex-wrap gap-2">
      {["", ...counts].map(key => <button className={"px-3 py-2 rounded-lg text-sm " + (filter === key ?
        "bg-orange-100 text-orange-900 font-semibold" : "bg-slate-50 text-slate-700")} key={key}
        aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "" : key)}>
        {key || "All"} · {key ? list.filter(m => status(m) === key).length : list.length}
      </button>)}
    </div>
    {list.length > 0 && <input className={field} type="search" placeholder="Find a milestone" aria-label="Find a milestone" value={search} onChange={e => setSearch(e.target.value)}/>}
    {gate && <p className="text-amber-900">The plan is awaiting review. <Link className="underline" href="?tab=Governance">View decision</Link></p>}
    {!rows.length && <p>{list.length ? "No matching milestones." : "No milestones yet."}</p>}
    {rows.length > 0 && !external && p.start && p.end && <div className="flex justify-between text-xs text-slate-600">
      <span>{dates(p.start)}</span><span>Planned schedule</span><span>{dates(p.end)}</span>
    </div>}
    {rows.map(m => {
      const state = status(m);
      const progress = milestoneProgress(m, tasks);
      const linked = tasks.filter(t => t.milestoneId === m.id && t.status !== "cancelled");
      const ready = !linked.some(t => t.status !== "completed" || !t.confirmed) &&
        (m.checklist?.length || 0) === (m.checked?.length || 0);
      const lead = m.lead && data.people.find(person => person.positionId === m.lead);
      const editable = rights.execute && (rights.manage || m.lead === data.selected) && !gate && !m.done &&
        state !== "In review" && state !== "Blocked";
      const baseline = p.baseline?.milestones.find(n => n.id === m.id);
      const delta = baseline?.due && m.due ? (Date.parse(m.due) - Date.parse(baseline.due)) / 86400000 : 0;
      const startAt = offset(m.start || m.due);
      const endAt = offset(m.due);
      const posts = data.posts.filter(post => post.milestone === m.id);
      return <article key={m.id} className="rounded-xl border border-slate-200 p-4 space-y-3">
        <button type="button" className="flex w-full items-start gap-3 text-left" aria-expanded={focus === m.id}
          onClick={() => setFocus(focus === m.id ? "" : m.id)}>
          <span className="flex-1 min-w-0"><b className="break-words">{m.title}</b>
            <span className="block text-sm text-slate-600 mt-1">{m.start && dates(m.start) + " – "}{dates(m.due)}
              {lead && " · " + lead.name}</span></span>
          <span className={"shrink-0 rounded-md px-2 py-1 text-xs font-semibold " + (state === "Complete" ?
            "bg-emerald-50 text-emerald-800" : ["Blocked", "Overdue"].includes(state) ? "bg-red-50 text-red-800" : "bg-slate-100 text-slate-700")}>{state}</span>
        </button>
        {!external && p.start && p.end && m.due && <div className="relative h-2 bg-slate-100 rounded-full" aria-label="Planned schedule">
          <span className={"absolute h-full rounded-full " + (m.done ? "bg-emerald-600" : state === "Overdue" ? "bg-red-500" : "bg-orange-500")}
            style={{ left: Math.min(98, startAt) + "%", width: Math.max(2, endAt - startAt) + "%" }}/>
          {today >= p.start && today <= p.end && <span className="absolute -top-1 h-4 border-l-2 border-slate-700" style={{ left: offset(today) + "%" }} title="Today"/>}
        </div>}
        {!external && <div className="flex flex-wrap gap-3 items-center text-xs text-slate-600">
          <span>{progress}% of work</span><span>{linked.filter(t => t.status === "completed").length}/{linked.length} tasks</span>
          {!!m.checklist?.length && <span>{m.checked?.length || 0}/{m.checklist.length} checks</span>}
          {!!delta && <span className="font-medium">{delta > 0 ? "+" : ""}{delta} days vs baseline</span>}
        </div>}
        {focus === m.id && <div className="space-y-4 pt-3 border-t">
          {m.acceptance && <div><h3 className="font-semibold">Acceptance criteria</h3><p className="text-sm whitespace-pre-wrap break-words">{m.acceptance}</p></div>}
          {!!m.dependsOn?.length && <div><h3 className="font-semibold">Prerequisites</h3>
            {m.dependsOn.map(id => {
              const dependency = list.find(n => n.id === id);
              return dependency && <button className="block text-orange-700 text-sm" key={id} onClick={() => setFocus(id)}>
                {dependency.title} · {status(dependency)}
              </button>;
            })}
          </div>}
          {m.checklist?.map((text, index) => <label className="flex gap-2 items-start text-sm" key={index}>
            <input className="mt-1" type="checkbox" checked={m.checked?.includes(index) || false} disabled={!editable || busy}
              onChange={e => send({ action: "milestone", id: m.id, index, checked: e.target.checked })}/>{text}</label>)}
          {linked.map(t => <Link key={t._id} href={"?tab=Tasks&milestone=" + m.id} className="flex justify-between gap-2 text-sm hover:text-orange-700">
            <span>{t.title} · {t.assignedTo.name}</span><span>{t.confirmed ? "Confirmed" : t.status.replace("_", " ")}</span>
          </Link>)}
          {m.finishedAt && <p>Signed by {m.signedBy} · {dates(m.finishedAt)}</p>}
          {m.evidence && <p className="text-sm whitespace-pre-wrap">{m.evidence}</p>}
          {posts.map(entry => <PostCard key={entry.id} post={entry} data={data}/>)}
          <div className="flex flex-wrap gap-2">
            {canEdit && !m.done && !gate && !m.inReview && <button className={plainButton} onClick={() => edit(m.id)}>Edit milestone</button>}
            {editable && rights.manage && <button className={plainButton} onClick={() => task(m.id)}>Add task</button>}
            {(rights.canRequest || rights.tier === 4 && rights.execute) && <button className={plainButton} onClick={() => post(m.id)}>Post an update</button>}
            {state === "In review" && rights.finance && <Link href="?tab=Governance" className={plainButton}>View review</Link>}
            {rights.manage && rights.execute && m.done && !gate && <button className={plainButton} disabled={busy}
              onClick={() => confirm("Reopen this milestone?") && send({ action: "milestone", id: m.id, done: false })}>Reopen</button>}
          </div>
          {editable && (ready ? <NoteForm title="Submit for review" button="Request sign-off" busy={busy}
            submit={evidence => send({ action: "milestone", id: m.id, done: true, evidence })}>Completion evidence</NoteForm> :
            <p className="text-sm text-slate-600">Finish the checklist and confirm linked tasks before requesting sign-off.</p>)}
        </div>}
      </article>;
    })}
  </section>;
}
