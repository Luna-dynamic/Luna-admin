"use client";
import { PersonName } from "./PersonName";

import { useEffect, useState } from "react";
import { canPlanTasks, uniquePeople, businessDate, type Milestone, type ProjectDetail, type ProjectTask, type Activity } from "@/lib/projects";
import { field, TaskForm, plainButton, mainButton, dates } from "./ProjectForms";
import { Attachments } from "./Attachments";
import { TaskUpload, type WorkSave } from "./MilestoneSections";
import { NoteForm } from "./ProjectGovernance";

export type TaskActions = { refresh: () => void; updateTask: (payload: object) => Promise<boolean> };

export function MilestoneTasks({ focusTask, data, m, save, tasks, locked, busy, refresh, updateTask }: TaskActions & {
  focusTask?: string; data: ProjectDetail; m: Milestone; save: WorkSave; tasks: ProjectTask[]; locked: boolean; busy: boolean;
}) {
  const [query,search]=useState("");
  const [filter,choose]=useState("All");
  const shown=tasks.filter(t=>{
    const open=t.status==="pending" || t.status==="in_progress";
    return (filter==="All" || (filter==="Mine" ? t.assignedTo.userId===data.userId :
      filter==="Open" ? open : filter==="Review" ? t.status==="completed" && !t.confirmed :
      filter==="Confirmed" ? t.confirmed : t.status==="cancelled")) &&
      [t.title,t.assignedTo.name].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  });
  const [creating, setCreating] = useState(false);
  useEffect(()=>{if(focusTask==="new")setCreating(true);},[focusTask]);
  const { project: p, rights } = data;
  const enabled = rights.execute && !locked;
  const planning = canPlanTasks(p,rights) && !locked && !data.planPending && !m.done && !m.inReview;
  const assign = (enabled || planning) && rights.manage && !m.hiddenSections?.includes("Tasks");
  const people = data.people.filter(person => {
    if (!p.members.includes(person.id) || !data.taskAssignees?.includes(person.positionId || person.id)) return false;
    const streams = p.workstreams?.filter(w => w.position === person.positionId);
    return !streams?.length || streams.some(w => w.milestone === m.id);
  });
  if (!tasks.length && !assign) return null;
  return <section className="space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Tasks ({tasks.length})</h3>
      {assign && (people.length ? <button className={mainButton} disabled={busy} onClick={() => setCreating(true)}>New task</button>
        : <span className="text-sm">Add an eligible member to assign work.</span>)}
    </header>
    {planning && <p className="text-sm text-slate-600">Assigned tasks stay pending until project work starts.</p>}
    {(tasks.length>2 || query || filter!=="All") && <div className="flex gap-2 text-sm">
      <input type="search" className={field+" min-w-0"} aria-label="Find a task or person" placeholder="Find a task or person" value={query} onChange={e=>search(e.target.value)}/>
      <select className="rounded-lg border p-2" aria-label="Show tasks" value={filter} onChange={e=>choose(e.target.value)}>
        {["All","Mine","Open","Review","Confirmed","Cancelled"].map(label=><option key={label}>{label}</option>)}
      </select>
    </div>}
    {!!tasks.length && !shown.length && <button className="text-sm text-blue-700" onClick={()=>{choose("All");search("");}}>No matches · Clear filters</button>}
    {creating && assign && !!people.length && <TaskForm project={p.id} milestones={[m]} initialMilestone={m.id} people={people}
      close={() => setCreating(false)} saved={() => { setCreating(false); search(""); choose("All"); refresh(); }}/>}
    {shown.sort((a,b)=>Number(b._id===focusTask)-Number(a._id===focusTask)).map(t => {
      const open = ["pending", "in_progress"].includes(t.status);
      const review = t.status === "completed" && !t.confirmed;
      const independent = enabled && review && t.assignedTo.userId !== data.userId;
      const alternatives = uniquePeople(people.filter(a => a.id !== t.assignedTo.userId),p.memberPositions);
      const canWork = enabled && t.canUpdate;
      const change = (payload: object) => updateTask({ task: t._id, ...payload });
      const status = t.correction && open ? "Changes requested" : t.confirmed ? "Confirmed" : review ? t.technicalApproval ? "Awaiting management" : "Awaiting technical review"
        : t.status === "in_progress" ? "In progress" : t.status === "pending" ? "Pending" : "Cancelled";
      return <details open={focusTask===t._id} key={t._id} className="rounded-lg border p-3 text-sm space-y-3">
        <summary className="cursor-pointer break-words">
          <b>{t.title}</b> <span className={"inline-block rounded-full px-2 py-1 text-xs font-medium "+(t.confirmed?"bg-emerald-50 text-emerald-800":review?"bg-violet-50 text-violet-800":t.correction && open?"bg-amber-50 text-amber-900":"bg-slate-100 text-slate-700")}>{status}</span>
          <span className="block text-slate-600 mt-1"><PersonName id={t.assignedTo.userId} name={t.assignedTo.name}/> · {t.priority} priority
            {t.dueDate && <span className={open && t.dueDate.slice(0, 10) < businessDate() ? "text-red-700" : ""}> · Due {dates(t.dueDate)}</span>}
          </span>
        </summary>
        <p className="whitespace-pre-wrap break-words">{t.description}</p>
        <p>Weight · {t.weight || 1} · {t.hours ? t.hours + " hours" : "Hours not estimated"}</p>
        {canWork && open && rights.manage && <details><summary className="cursor-pointer text-blue-700">Edit estimate</summary>
          <form className="grid sm:grid-cols-3 gap-2 items-end" onSubmit={e => {
            e.preventDefault();
            void change({ action: "estimate", ...Object.fromEntries(new FormData(e.currentTarget)) });
          }}>
            <label>Hours<input type="number" name="hours" defaultValue={t.hours || 0} min={0} max={10000} step="0.25" className={field}/></label>
            <label>Weight<input type="number" name="weight" defaultValue={t.weight || 1} min={1} max={10000} required className={field}/></label>
            <button disabled={busy} className={plainButton}>Save estimate</button>
          </form></details>}
        {t.correction && open && <p className="rounded bg-amber-50 p-3 break-words text-amber-900">Corrections requested · {t.correction}</p>}
        {data.spaces?.find(s => s.milestone === m.id)?.attachments.filter(a => a.task === t._id).map(a =>
          <div key={a.at}><p>{a.author} · {new Date(a.at).toLocaleString()}</p><Attachments project={p.id} files={a.files} work/></div>)}
        {canWork && open && (data.member || rights.manage) && <TaskUpload task={t._id} save={save} busy={busy}/>}
        {t.logs?.map((log, i) => <p key={i} className="break-words">{log.actor} · {dates(log.at)} · {log.message}</p>)}
        {t.peerReview && <p className="break-words">Peer review · {t.peerReview}</p>}
        {t.technicalApproval && <p>Technical approval · {t.technicalApproval}</p>}
        {t.confirmed && <p>Management confirmation · {t.confirmed}</p>}
        {((canWork && open) || (planning && t.status==="pending")) && rights.manage && alternatives.length > 0 && <form className="flex flex-wrap gap-2 items-end"
          onSubmit={e => {
            e.preventDefault();
            const to = new FormData(e.currentTarget).get("to");
            if (confirm(t.status==="pending" ? "Reassign this task?" : "Reassign this task and reset its status to pending?")) void change({ action: "reassign", to });
          }}>
          <label className="flex-1 min-w-0">Reassign to<select required className={field} name="to" defaultValue="">
            <option value="">Choose a member</option>
            {alternatives.map(a => <option key={a.positionId || a.id} value={a.positionId || a.id}>{a.name}</option>)}
          </select></label>
          <button disabled={busy} className={plainButton}>Reassign</button>
        </form>}
        {canWork && open && <NoteForm title="Log progress" button="Save update" busy={busy}
          submit={message => change({ action: "log", message })}>Progress update</NoteForm>}
        {independent && rights.tier === 4 && !t.technicalApproval && <NoteForm title="Peer review" button="Save feedback"
          busy={busy} submit={message => change({ action: "peer", message })}>Review feedback</NoteForm>}
        {independent && t.canApprove && (t.technicalApproval ? rights.manage : rights.technical) &&
          <NoteForm title="Request corrections" button="Return to assignee" busy={busy}
            submit={message => change({ action: "return", message })}>Explain what needs to change</NoteForm>}
        <div className="flex flex-wrap gap-2">
          {canWork && t.status === "pending" && <button className={plainButton} disabled={busy}
            onClick={() => change({ status: "in_progress" })}>Start task</button>}
          {canWork && open && <button className={mainButton} disabled={busy}
            onClick={() => change({ status: "completed" })}>{t.correction ? "Resubmit for technical review" : "Submit for technical review"}</button>}
          {canWork && rights.manage && !open && <button className={plainButton} disabled={busy}
            onClick={() => confirm("Reopen this task and clear its reviews?") && change({ status: "pending" })}>Reopen task</button>}
          {canWork && rights.manage && open && <button className={plainButton} disabled={busy}
            onClick={() => confirm("Cancel this task and exclude it from progress?") && change({ status: "cancelled" })}>Cancel task</button>}
          {independent && t.canApprove && rights.technical && !t.technicalApproval && <button className={mainButton} disabled={busy}
            onClick={() => confirm("Sign the technical approval?") && change({ action: "technical" })}>Approve technical work</button>}
          {independent && t.canApprove && rights.manage && t.technicalApproval && <button className={mainButton} disabled={busy}
            onClick={() => confirm("Confirm this deliverable?") && change({ action: "confirm" })}>Confirm deliverable</button>}
        </div>
      </details>;
    })}
  </section>;
}

export function MilestoneHistory({ data, m }: { data: ProjectDetail; m: Milestone }) {
  const events: Activity[] = (data.milestoneActivity || []).filter(e => e.milestoneId === m.id);
  if (m.createdAt) events.push({ actor: m.createdBy || "", at: m.createdAt, description: "Created milestone" });
  for (const d of data.decisions.filter(d => d.kind === "milestone" && d.target === m.id)) {
    events.push({ actorId:d.requester,actor: d.requestedBy, at: d.at, description: "Requested completion" });
    if (d.decidedAt) events.push({ actor: d.decidedBy || "", at: d.decidedAt, description: d.state + (d.note ? " · " + d.note : "") });
  }
  if (m.finishedAt && !events.some(e => e.at === m.finishedAt)) {
    events.push({ at: m.finishedAt, actor: m.signedBy || "", description: "Milestone completed" });
  }
  for (const post of data.posts.filter(post => post.milestone === m.id))
    events.push({ actorId:post.authorId,actor: post.author, at: post.at, description: "Posted " + post.title });
  for (const comment of data.comments.filter(c => c.milestone === m.id))
    events.push({ actorId:comment.authorId,actor: comment.author, at: comment.at, description: "Added a comment" });
  if (!events.length) return <p className="text-sm text-slate-600">No activity recorded for this milestone yet.</p>;
  return <details open className="text-sm">
    <summary className="cursor-pointer font-semibold">Activity history ({events.length})</summary>
    <ol className="mt-3 max-h-80 overflow-auto border-l pl-4 space-y-3">
      {events.sort((a,b) => Date.parse(b.at) - Date.parse(a.at)).map((e,i) =>
        <li key={i} className="break-words"><p>{e.description}</p>
          <p className="text-slate-600">{e.actor && <PersonName id={e.actorId} name={e.actor}/>} · {new Date(e.at).toLocaleString()}</p></li>)}
    </ol>
  </details>;
}
