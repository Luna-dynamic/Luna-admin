"use client";

import { useState } from "react";
import Link from "next/link";
import { Conversation } from "./ProjectDiscussion";
import { Attachments } from "./Attachments";
import { businessDate, openProject, milestoneProgress, type Milestone } from "@/lib/projects";
import { type Actions, NoteForm } from "./ProjectGovernance";
import { field, panel, dates, mainButton, plainButton, Progress } from "./ProjectForms";
import { PostCard } from "./ProjectUpdates";

type Props = Actions & { selected?: string; commentId?: string; edit: (id?: string) => void; create: () => void; comment: (form: FormData) => Promise<boolean>; post: (id: string) => void };

export function Milestones({ data, busy, send, edit, create, comment, post, selected, commentId }: Props) {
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
      <div className="flex flex-wrap gap-2">
        {canEdit && !gate && <button className={plainButton} onClick={() => edit()}>Edit plan</button>}
        {(data.member || rights.manage) && openProject(p) && !gate && <button className={mainButton} onClick={create}>New milestone</button>}
      </div>
    </header>
    <Progress value={p.progress}/>
    <div className="flex flex-wrap gap-2">
      {["", ...counts].map(key => <button className={"px-3 py-2 rounded-lg text-sm " + (filter === key ?
        "bg-blue-100 text-blue-900 font-semibold" : "bg-sky-50 text-slate-700")} key={key}
        aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "" : key)}>
        {key || "All"} · {key ? list.filter(m => status(m) === key).length : list.length}
      </button>)}
    </div>
    {list.length > 0 && <input className={field} type="search" placeholder="Find a milestone" aria-label="Find a milestone" value={search} onChange={e => setSearch(e.target.value)}/>}
    {gate && <p className="text-red-900">The plan is awaiting review. <Link className="underline" href="?tab=Governance">View decision</Link></p>}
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
      const responsible = data.people.filter(person => m.responsible?.includes(person.positionId || person.id));
      const editable = openProject(p) && (rights.manage || data.member && (m.lead === data.selected || !!data.selected && m.responsible?.includes(data.selected))) && !gate && !m.done &&
        state !== "In review" && state !== "Blocked";
      const baseline = p.baseline?.milestones.find(n => n.id === m.id);
      const delta = baseline?.due && m.due ? (Date.parse(m.due) - Date.parse(baseline.due)) / 86400000 : 0;
      const startAt = offset(m.start || m.due);
      const endAt = offset(m.due);
      const posts = data.posts.filter(post => post.milestone === m.id);
      return <article key={m.id} className="rounded-xl border border-blue-200 p-4 space-y-3">
        <button type="button" className="flex w-full items-start gap-3 text-left" aria-expanded={focus === m.id}
          onClick={() => setFocus(focus === m.id ? "" : m.id)}>
          <span className="flex-1 min-w-0"><b className="break-words">{m.title}</b>
            <span className="block text-sm text-slate-600 mt-1">{m.start && dates(m.start) + " – "}{dates(m.due)}
              {lead && " · " + lead.name}</span></span>
          <span className={"shrink-0 rounded-md px-2 py-1 text-xs font-semibold " + (state === "Complete" ?
            "bg-sky-50 text-blue-800" : ["Blocked", "Overdue"].includes(state) ? "bg-red-50 text-red-800" : "bg-blue-50 text-slate-700")}>{state}</span>
        </button>
        {!external && p.start && p.end && m.due && <div className="relative h-2 bg-blue-50 rounded-full" aria-label="Planned schedule">
          <span className={"absolute h-full rounded-full " + (m.done ? "bg-blue-600" : state === "Overdue" ? "bg-red-500" : "bg-sky-500")}
            style={{ left: Math.min(98, startAt) + "%", width: Math.max(2, endAt - startAt) + "%" }}/>
          {today >= p.start && today <= p.end && <span className="absolute -top-1 h-4 border-l-2 border-slate-700" style={{ left: offset(today) + "%" }} title="Today"/>}
        </div>}
        {!external && <div className="flex flex-wrap gap-3 items-center text-xs text-slate-600">
          <span>{progress}% of work</span><span>{data.comments.filter(c => c.milestone === m.id).length} comments</span>
          {responsible.length > 0 && <span>Responsible · {responsible.map(a => a.name).join(", ")}</span>}
          {!!m.checklist?.length && <span>{m.checked?.length || 0}/{m.checklist.length} checks</span>}
          {!!delta && <span className="font-medium">{delta > 0 ? "+" : ""}{delta} days vs baseline</span>}
        </div>}
        {focus === m.id && <div className="space-y-4 pt-3 border-t">
          {m.acceptance && <div><h3 className="font-semibold">Acceptance criteria</h3><p className="text-sm whitespace-pre-wrap break-words">{m.acceptance}</p></div>}
          {!!m.dependsOn?.length && <div><h3 className="font-semibold">Prerequisites</h3>
            {m.dependsOn.map(id => {
              const dependency = list.find(n => n.id === id);
              return dependency && <button className="block text-blue-700 text-sm" key={id} onClick={() => setFocus(id)}>
                {dependency.title} · {status(dependency)}
              </button>;
            })}
          </div>}
          {m.checklist?.map((text, index) => <label className="flex gap-2 items-start text-sm" key={index}>
            <input className="mt-1" type="checkbox" checked={m.checked?.includes(index) || false} disabled={!editable || busy}
              onChange={e => send({ action: "milestone", id: m.id, index, checked: e.target.checked })}/>{text}</label>)}
          {m.createdBy && <p className="text-sm text-slate-600">Created by {m.createdBy} · {dates(m.createdAt || "")}</p>}
          {lead && <p className="text-sm">Lead · {lead.name} · {lead.title}</p>}
          {responsible.map(a => <p key={a.positionId || a.id} className="text-sm">Responsible · {a.name} · {a.title}</p>)}
          {m.files?.length ? <Attachments project={p.id} files={m.files} milestone/> : null}
          {m.finishedAt && <p>Signed by {m.signedBy} · {dates(m.finishedAt)}</p>}
          {m.evidence && <p className="text-sm whitespace-pre-wrap">{m.evidence}</p>}
          {posts.map(entry => <PostCard key={entry.id} post={entry} data={data}/>)}
          <div className="flex flex-wrap gap-2">
            {canEdit && !m.done && !gate && !m.inReview && <button className={plainButton} onClick={() => edit(m.id)}>Edit milestone</button>}
            {(rights.canRequest || data.member && openProject(p)) && <button className={plainButton} onClick={() => post(m.id)}>Post an update</button>}
            {state === "In review" && decisions.some(d => d.target === m.id && d.state === "Pending") &&
              <Link href={"?tab=Governance&decision=" + decisions.find(d => d.target === m.id && d.state === "Pending")!.id}
                className={plainButton}>View review</Link>}
            {rights.manage && openProject(p) && m.done && !gate && <button className={plainButton} disabled={busy}
              onClick={() => confirm("Reopen this milestone?") && send({ action: "milestone", id: m.id, done: false })}>Reopen</button>}
          </div>
          {editable && (ready ? <NoteForm title="Submit for review" button="Request sign-off" busy={busy}
            submit={evidence => send({ action: "milestone", id: m.id, done: true, evidence })}>Completion evidence</NoteForm> :
            <p className="text-sm text-slate-600">Finish the checklist and confirm any existing work before requesting sign-off.</p>)}
          {(data.member || rights.manage) && <Conversation key={m.id} data={data} milestone={m.id} publish={comment} focus={commentId}/>}
        </div>}
      </article>;
    })}
  </section>;
}
