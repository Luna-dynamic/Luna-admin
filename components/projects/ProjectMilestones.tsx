"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Conversation } from "./ProjectDiscussion";
import { Attachments } from "./Attachments";
import { businessDate, openProject, milestoneWork, type Milestone } from "@/lib/projects";
import { type Actions, DecisionCard, NoteForm } from "./ProjectGovernance";
import { field, panel, dates, mainButton, plainButton, Progress } from "./ProjectForms";
import { PostCard } from "./ProjectUpdates";
import { MilestoneTasks, MilestoneHistory, type TaskActions } from "./MilestoneWork";
import { MilestoneTimeline } from "./MilestoneTimeline";

type Props = Actions & TaskActions & { selected?: string; commentId?: string; edit: (id?: string) => void; create: () => void; comment: (form: FormData) => Promise<boolean>; post: (id: string) => void };

export function Milestones({ data, busy, send, refresh, updateTask, edit, create, comment, post, selected, commentId }: Props) {
  const { project: p, rights, tasks, decisions } = data;
  const [focus, setFocus] = useState(selected || "");
  useEffect(() => {
    if (selected) document.getElementById("milestone-" + selected)?.scrollIntoView({ block: "start" });
  }, [selected]);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const today = businessDate();
  const list = p.milestones.slice().sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const select = (id: string) => {
    if (!rows.some(m => m.id === id)) { setFilter(""); setSearch(""); }
    setFocus(id);
    requestAnimationFrame(() => document.getElementById("milestone-" + id)?.scrollIntoView({ block: "start" }));
  };
  const status = (m: Milestone) => m.done ? "Complete" :
    m.inReview ? "In review" :
    m.blocked || m.dependsOn?.some(id => !list.find(n => n.id === id)?.done) ? "Blocked" :
    m.due && m.due < today ? "Overdue" : m.start && m.start > today ? "Upcoming" : "Open";
  const counts = ["Open", "Upcoming", "Blocked", "Overdue", "In review", "Complete"];
  const external = rights.tier === 5;
  const canEdit = rights.edit || rights.canChange;
  const gate = data.planPending;
  const matches = (m: Milestone, key: string) => key === "Overdue" ? !m.done && !!m.due && m.due < today : status(m) === key;
  const rows = list.filter(m => (!filter || matches(m, filter)) && m.title.toLowerCase().includes(search.trim().toLowerCase()));
  const signed = list.filter(m => m.done).length;
  return <section className={panel + " space-y-5"}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold text-lg">{external ? "Shared milestones" : "Milestone plan"}</h2>
      <div className="flex flex-wrap gap-2">
        {canEdit && !gate && <button className={plainButton} onClick={() => edit()}>Edit plan</button>}
        {(data.member || rights.manage) && openProject(p) && !gate && <button className={mainButton} onClick={create}>New milestone</button>}
      </div>
    </header>
    <div>
      <p className="text-sm">Milestones complete · {signed} of {list.length}</p>
      <Progress value={list.length ? Math.round(100 * signed / list.length) : 0}/>
    </div>
    <div className="flex flex-wrap gap-2">
      {["", ...counts].map(key => <button className={"px-3 py-2 rounded-lg text-sm " + (filter === key ?
        "bg-blue-100 text-blue-900 font-semibold" : "bg-sky-50 text-slate-700")} key={key}
        aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "" : key)}>
        {key || "All"} · {key ? list.filter(m => matches(m, key)).length : list.length}
      </button>)}
    </div>
    {list.length > 0 && <input className={field} type="search" placeholder="Find a milestone" aria-label="Find a milestone" value={search} onChange={e => setSearch(e.target.value)}/>}
    {gate && <p className="text-red-900">The plan is awaiting review. {decisions.some(d => d.state === "Pending" && ["gate","plan"].includes(d.kind)) && <Link className="underline" href="?tab=Governance">View decision</Link>}</p>}
    {!rows.length && <p>{list.length ? "No matching milestones." : "No milestones yet."}</p>}
    {!external && <MilestoneTimeline rows={rows} project={p} select={select}/>}
    {rows.map(m => {
      const state = status(m);
      const scoped = !external && (!data.workstreams || data.workstreams.includes(m.id));
      const work = milestoneWork(m, tasks);
      const review = decisions.filter(d => d.kind === "milestone" && d.target === m.id).at(-1);
      const locked = !!gate || m.done || !!m.inReview || state === "Blocked";
      const lead = m.lead && data.people.find(person => person.positionId === m.lead);
      const responsible = data.people.filter(person => m.responsible?.includes(person.positionId || person.id));
      const editable = scoped && openProject(p) && !locked && (rights.manage || data.member && !!data.selected &&
        (m.lead === data.selected || m.responsible?.includes(data.selected)));
      const baseline = p.baseline?.milestones.find(n => n.id === m.id);
      const delta = baseline?.due && m.due ? (Date.parse(m.due) - Date.parse(baseline.due)) / 86400000 : 0;
      const posts = data.posts.filter(post => post.milestone === m.id);
      return <article id={"milestone-" + m.id} key={m.id} className="scroll-mt-4 rounded-xl border border-blue-200 p-4 space-y-3">
        <button type="button" className="flex w-full items-start gap-3 text-left" aria-expanded={focus === m.id}
          onClick={() => setFocus(focus === m.id ? "" : m.id)}>
          <span className="flex-1 min-w-0"><b className="break-words">{m.title}</b>
            <span className="block text-sm text-slate-600 mt-1">{m.start && dates(m.start) + " – "}{dates(m.due)}
              {lead && " · " + lead.name}</span></span>
          <span className={"shrink-0 rounded-md px-2 py-1 text-xs font-semibold " + (state === "Complete" ?
            "bg-sky-50 text-blue-800" : ["Blocked", "Overdue"].includes(state) ? "bg-red-50 text-red-800" : "bg-blue-50 text-slate-700")}>{state}{state !== "Overdue" && matches(m, "Overdue") && " · Overdue"}</span>
        </button>
        {scoped && work.progress !== undefined && <div className="space-y-1">
          <p className="text-xs text-slate-600">Work progress · checklist, task completion and both reviews</p>
          <Progress value={m.done ? 100 : work.progress}/>
        </div>}
        {!external && <div className="flex flex-wrap gap-3 items-center text-xs text-slate-600">
          {scoped && work.active.length > 0 && <span>{work.confirmed.length}/{work.active.length} tasks confirmed</span>}
          <span>{data.comments.filter(c => c.milestone === m.id).length} comments</span>
          {responsible.length > 0 && <span>Responsible · {responsible.map(a => a.name).join(", ")}</span>}
          {!!m.checklist?.length && <span>{m.checked?.length || 0}/{m.checklist.length} checks</span>}
          {!!delta && <span className="font-medium">{delta > 0 ? "+" : ""}{delta} days vs baseline</span>}
        </div>}
        {focus === m.id && <div className="space-y-4 pt-3 border-t">
          {m.acceptance && <div><h3 className="font-semibold">Acceptance criteria</h3><p className="text-sm whitespace-pre-wrap break-words">{m.acceptance}</p></div>}
          {!!m.dependsOn?.length && <div><h3 className="font-semibold">Prerequisites</h3>
            {m.dependsOn.map(id => {
              const dependency = list.find(n => n.id === id);
              return dependency && <button className="block text-blue-700 text-sm" key={id} onClick={() => select(id)}>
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
          {scoped && <MilestoneTasks m={m} tasks={work.linked} data={data} locked={locked} busy={busy} refresh={refresh} updateTask={updateTask}/>}
          {scoped && !m.done && <section className="space-y-2 rounded-lg bg-blue-50 p-4 text-sm">
            <h3 className="font-semibold">Completion requirements</h3>
            {state === "Blocked" && <p>Finish the prerequisites above first.</p>}
            {!!work.checks && <p>Checklist · {work.checked}/{work.checks}</p>}
            {!!work.active.length && <>
              <p>Tasks completed · {work.completed.length}/{work.active.length}</p>
              <p>Technical approvals · {work.technical.length}/{work.active.length}</p>
              <p>Management confirmations · {work.confirmed.length}/{work.active.length}</p>
            </>}
            {m.inReview ? <p>Awaiting independent sign-off.</p> : !work.ready ? <p>Finish the outstanding items before submitting evidence.</p>
              : !locked && <p>{editable ? "Ready for evidence and independent sign-off." : "The lead, responsible members or management can submit evidence when the project is open."}</p>}
            {review && (review.state === "Pending" || !m.inReview && review.state === "Rejected") && <DecisionCard inline decision={review} data={data} busy={busy} send={send}/>}
            {editable && work.ready && <NoteForm title="Submit completion evidence" button="Request sign-off" busy={busy}
              submit={evidence => send({ action: "milestone", id: m.id, done: true, evidence })}>
              Describe how the work meets the acceptance criteria and reference supporting files.
            </NoteForm>}
          </section>}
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
          {scoped && !m.hiddenSections?.includes("History") && <MilestoneHistory data={data} m={m}/>}
          {(data.member || rights.manage) && <Conversation key={m.id} data={data} milestone={m.id} publish={comment} focus={commentId}/>}
        </div>}
      </article>;
    })}
  </section>;
}
