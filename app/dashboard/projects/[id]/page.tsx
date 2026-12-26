"use client";

import { useEffect, useState, Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Plus, Upload, Download, Pencil } from "lucide-react";
import { businessDate, openProject, type ProjectDetail, type ProjectTask } from "@/lib/projects";
import { Badge, Progress, ProjectAvatar, ProjectForm, TaskForm, request, field, panel, dates, mainButton, plainButton } from "@/components/projects/ProjectForms";
import { HealthBar, money } from "@/components/projects/PortfolioMetrics";
import { CharterPanel, GovernancePanel, NoteForm, Sharing, type Actions } from "@/components/projects/ProjectGovernance";
import { Milestones } from "@/components/projects/ProjectMilestones";
import { UpdateComposer, Updates } from "@/components/projects/ProjectUpdates";
import { Ledger } from "@/components/projects/ProjectLedger";

export default function ProjectPage() {
  return <Suspense fallback={<p>Opening project...</p>}><Details/></Suspense>;
}

function Details() {
  const id = useParams().id as string;
  const search = useSearchParams();
  const [data, setData] = useState<ProjectDetail>();
  const [drawer, setDrawer] = useState("");
  const [target, setTarget] = useState("");
  const [editorTab, setEditorTab] = useState("Details");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [technical, setTechnical] = useState(false);
  const load = () => request("?id=" + id).then(setData).catch(e => {
    setData(undefined);
    setMessage(e.message);
  });
  useEffect(() => { setData(undefined); setDrawer(""); setMessage(""); void load(); }, [id]);
  const refresh = () => { setDrawer(""); setTarget(""); void load(); };
  async function save(path: string, payload: object | FormData, method = "POST") {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try { await request(path, payload, method); await load(); return true; }
    catch (e) { setMessage((e as Error).message); return false; }
    finally { setBusy(false); }
  }
  if (!data || data.project.id !== id) return <div className={panel}>{message || "Loading project..."}</div>;
  const { project: p, people, rights, tasks, documents, shared } = data;
  const send = (command: object) => save("/governance", { project: p.id, revision: p.revision, command });
  const actions = { data, send, busy };
  const members = people.filter(person => p.memberPositions && person.positionId ?
    p.memberPositions.includes(person.positionId) : p.members.includes(person.id));
  const external = rights.tier === 5;
  const open = openProject(p);
  const manage = rights.manage && open;
  const tabs = external ? ["Overview", "Milestones", "Updates", "Documents", ...(!rights.readOnly ? ["Governance"] : [])] :
    ["Overview", "Milestones", "Updates", "Charter", "Tasks", ...(rights.finance ? ["Governance", "Expenditure"] : []),
      "Members", "Documents", ...(rights.share ? ["Sharing"] : []), ...(rights.finance ? ["Activity History"] : [])];
  const tab = tabs.find(t => t === search.get("tab")) || tabs[0];
  const openEditor = (section: string, milestone = "") => { setEditorTab(section); setTarget(milestone); setDrawer("project"); };
  const compose = (milestone = "") => { setTarget(milestone); setDrawer("update"); };
  const documentPath = "/documents?project=" + p.id;
  return <main className="max-w-6xl mx-auto space-y-5 text-slate-900">
    <Link href="/dashboard/projects" className="flex gap-2 items-center text-sm text-slate-600"><ArrowLeft size={18}/>Pathways / Projects</Link>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-3 items-center min-w-0"><ProjectAvatar project={p}/><div className="min-w-0">
        <p className="text-sm text-slate-500">{external ? "Shared project" : p.category}</p>
        <h1 className="text-3xl font-bold break-words">{p.name}</h1>
      </div></div>
      <div className="flex flex-wrap gap-2 items-center">
        {p.cancelled ? <span className="text-red-700">Cancelled</span> : <Badge status={p.status}/>}
        {rights.share && <Link href="?tab=Sharing" className={plainButton}>Project visibility</Link>}
        {manage && !data.decisions.some(d => d.state === "Pending") && <button className={plainButton} onClick={() => openEditor("Details")}><Pencil size={16}/>Edit project</button>}
      </div>
    </header>
    <nav className="flex flex-wrap gap-x-4 gap-y-1 border-b border-slate-200" aria-label="Project sections">
      {tabs.map(t => <Link key={t} href={"?tab=" + encodeURIComponent(t)} aria-current={t === tab ? "page" : undefined}
        className={"px-2 py-3 text-sm whitespace-nowrap font-medium border-b-2 " + (tab === t ? "border-orange-600 text-orange-700" : "border-transparent text-slate-600 hover:text-orange-700")}>
        {t === "Expenditure" ? "Financial ledger" : t === "Activity History" ? "Audit log" : t === "Governance" && external ? "Acceptance" : t}
      </Link>)}
    </nav>
    {message && !drawer && <div className="p-4 bg-orange-50 rounded-lg" role="alert">{message}</div>}
    {tab === "Overview" && <div className="grid lg:grid-cols-3 gap-4">
      <section className={panel + " lg:col-span-2 space-y-4"}>
        {!external && <>
          <HealthBar project={p}/>
          <p className="whitespace-pre-wrap break-words text-slate-600">{p.description || "No description yet."}</p>
          <h2 className="font-semibold">Objectives & KPIs</h2>
          <p className="whitespace-pre-wrap break-words">{p.objectives || "No objectives yet."}</p>
          {p.definition?.kpis && <p className="whitespace-pre-wrap break-words">{p.definition.kpis}</p>}
          <h2 className="font-semibold">Active blockers</h2>
          {data.blockers.filter(b => !b.resolved).map(b => <article key={b.id} className="border-t pt-3 space-y-2">
            <p>{b.title} {b.escalated && <b className="text-red-700">Escalated</b>}</p>
            <p className="text-sm text-slate-500">{b.reporter} · {dates(b.at)}</p>
            {manage && (!b.escalated || rights.executive) && <NoteForm title="Resolve" button="Mark resolved" busy={busy}
              submit={note => send({ action: "resolve", id: b.id, note })}>Resolution</NoteForm>}
          </article>)}
          {!data.blockers.some(b => !b.resolved) && <p>No active blockers.</p>}
          {rights.execute && <BlockerForm {...actions}/>}
        </>}
        {shared?.terms === "revenue" && <p>Agreed revenue share {shared.value}%</p>}
        {shared?.terms === "billing" && <p>Agreed milestone billing {money(shared.value!, shared.currency || "")}</p>}
        <Updates latest data={data} compose={() => compose()}/>
        <h2 className="font-semibold">Milestone timeline</h2>
        {p.milestones.map(m => <Link href={"?tab=Milestones&milestone=" + m.id} key={m.id} className="flex flex-wrap gap-3 justify-between border-t pt-3 text-sm hover:text-orange-700">
          <span>{m.title}</span><span>{m.done ? "Complete" : "Planned"} · {dates(m.due)}</span>
        </Link>)}
        {external && data.decisions.some(d => d.canDecide) && <Link href="?tab=Governance" className={mainButton}>Review acceptance</Link>}
      </section>
      <section className={panel + " space-y-4"}>
        <h2 className="font-semibold">Progress</h2><Progress value={p.progress}/>
        <dl className="text-sm space-y-3">
          {[["Milestones", p.milestones.filter(m => m.done).length + " / " + p.milestones.length],
            ...(!external ? [["Owner", p.ownerName || "Owner needs reassignment"], ["Start", dates(p.start)], ["Target", dates(p.end)],
              ["Tasks completed", tasks.filter(t => t.status === "completed").length + " / " + tasks.length],
              ["Members", p.members.length]] : [])].map(([key, value]) =>
            <div key={key} className="flex justify-between gap-2"><dt className="text-slate-500">{key}</dt><dd>{value}</dd></div>)}
        </dl>
        {rights.canRequest && !p.locked && <Link className={plainButton} href="?tab=Charter">Complete the charter</Link>}
        {data.decisions.some(d => d.canDecide) && !external && <Link className={mainButton} href="?tab=Governance">Review decisions</Link>}
      </section>
    </div>}
    {tab === "Charter" && <CharterPanel {...actions}/>}
    {tab === "Governance" && <GovernancePanel {...actions}/>}
    {tab === "Sharing" && <Sharing {...actions}/>}
    {tab === "Updates" && <Updates data={data} compose={() => compose()}/>}
    {tab === "Milestones" && <Milestones {...actions} key={search.get("milestone") || ""}
      selected={search.get("milestone") || undefined} edit={id => openEditor("Milestones", id)}
      task={id => { setTarget(id); setDrawer("task"); }} post={compose}/>}
    {tab === "Tasks" && <section className={panel + " space-y-4"}>
      <div className="flex justify-between items-center"><h2 className="font-semibold">Work breakdown & tasks</h2>
        {manage && rights.execute && (!p.locked || p.milestones.some(m => !m.done && !m.inReview)) && <button className={mainButton} onClick={() => { setTarget(""); setDrawer("task"); }}><Plus size={16}/>New task</button>}
      </div>
      {search.get("milestone") && <Link className="text-sm text-orange-700" href="?tab=Tasks">Show all tasks</Link>}
      {!tasks.length && <p>No tasks assigned to this project.</p>}
      {[...p.milestones, { id: "", title: "Unlinked tasks" }].map(m => {
        if (search.get("milestone") && search.get("milestone") !== m.id) return null;
        const rows = tasks.filter(t => (t.milestoneId || "") === m.id);
        if (!rows.length) return null;
        return <div key={m.id} className="space-y-4"><h3 className="font-medium bg-slate-100 px-3 py-2 rounded-lg">{m.title}</h3>
          {rows.map(t => <Work key={t._id} task={t} {...actions} update={body =>
            save("/tasks", { project: p.id, revision: p.revision, task: t._id, ...body }, "PUT")}/>)}
        </div>;
      })}
    </section>}
    {tab === "Expenditure" && <Ledger {...actions}/>}
    {tab === "Members" && <section className={panel + " space-y-4"}>
      <div className="flex justify-between items-center"><h2 className="font-semibold">{members.length} members</h2>
        {manage && !data.decisions.some(d => d.state === "Pending") && <button className={plainButton} onClick={() => openEditor("Team")}>Manage team</button>}</div>
      {members.map(m => <div key={m.positionId || m.id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
        <span>{m.name} {m.title} <span className="text-sm text-slate-500">{m.pfNumber}</span></span>
        <span className="font-medium">{(p.ownerPosition ? m.positionId === p.ownerPosition : m.id === p.owner) ? "Owner" : "Member"}
          {m.positionId && p.leadPosition === m.positionId && " · Team lead"}</span>
        {manage && m.positionId && m.rank !== 7 && m.positionId !== p.leadPosition && <button className="text-orange-700 text-sm" disabled={busy}
          onClick={() => send({ action: "lead", position: m.positionId })}>Assign lead</button>}
        {manage && m.positionId && (m.rank === 6 || m.rank === 7) && p.milestones.length > 0 && <details className="w-full">
          <summary className="text-orange-700 cursor-pointer text-sm">Workstream access</summary>
          <form className="space-y-2 pt-3" onSubmit={e => {
            e.preventDefault();
            void send({ action: "workstreams", position: m.positionId, milestones: new FormData(e.currentTarget).getAll("milestone") });
          }}>
            <p className="text-sm">Leave all unchecked for project-wide work access.</p>
            {p.milestones.map(milestone => <label className="block" key={milestone.id}>
              <input type="checkbox" name="milestone" value={milestone.id}
                defaultChecked={p.workstreams?.some(w => w.position === m.positionId && w.milestone === milestone.id)}/> {milestone.title}
            </label>)}
            <button className={plainButton} disabled={busy}>Save workstreams</button>
          </form>
        </details>}
      </div>)}
    </section>}
    {tab === "Documents" && <section className={panel + " space-y-4"}>
      <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">{external ? "Shared deliverables" : "Documents"}</h2>
        {manage && <label className="text-sm"><input type="checkbox" checked={technical} onChange={e => setTechnical(e.target.checked)}/> Share with technical team</label>}
        {(manage || rights.execute) && <label className={plainButton + " cursor-pointer"}><Upload size={16}/>Upload file
          <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" disabled={busy} onChange={e => {
            const file = e.target.files?.[0];
            if (file) { const form = new FormData(); form.set("file", file); form.set("technical", String(technical)); void save(documentPath, form); }
            e.target.value = "";
          }}/>
        </label>}
      </div>
      {!documents.length && <p>No documents available.</p>}
      {documents.map(d => <a key={d.id} className="flex items-center justify-between gap-3 border-t pt-3 hover:text-orange-700" href={"/api/projects" + documentPath + "&id=" + d.id}>
        <div className="min-w-0"><p className="font-medium break-words">{d.name}</p>
          <p className="text-sm text-slate-500">{[d.uploadedBy, d.technical && "Technical team", dates(d.date), Math.ceil(d.size / 1024) + " KB"].filter(Boolean).join(" · ")}</p></div><Download size={18}/>
      </a>)}
    </section>}
    {tab === "Activity History" && <section className={panel + " space-y-4"}>
      <h2 className="font-semibold">Audit log</h2>
      {data.audit.map((a, i) => <div key={i} className="border-b pb-3"><p className="font-medium break-words">{a.description}</p>
        <p className="text-sm text-slate-500">{a.actor} · {a.role} · {new Date(a.at).toLocaleString()}</p></div>)}
    </section>}
    {drawer === "project" && <ProjectForm project={p} people={people} admin={manage} initialTab={editorTab} initialMilestone={target} close={() => setDrawer("")} saved={refresh}/>}
    {drawer === "update" && <UpdateComposer data={data} milestone={target} close={() => { setDrawer(""); setMessage(""); }}
      publish={form => save("/updates", form)} errorMessage={message}/> }
    {drawer === "task" && <TaskForm project={p.id} initialMilestone={target} milestones={p.milestones.length ? p.milestones.filter(m => !m.inReview && !m.dependsOn?.some(id => !p.milestones.find(a => a.id === id)?.done)) : undefined} people={members} close={() => setDrawer("")} saved={refresh}/>}
  </main>;
}

function BlockerForm({ busy, send, task }: Actions & { task?: string }) {
  return <details className="space-y-3">
    <summary className="cursor-pointer font-medium text-orange-700">Flag a blocker</summary>
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const values = new FormData(form);
      if (await send({ action: "blocker", title: values.get("title"), escalated: values.has("escalate"), task })) form.reset();
    }}>
      <label>Blocker<input className={field} name="title" required minLength={3} maxLength={500}/></label>
      <label className="block"><input type="checkbox" name="escalate"/> Escalate to executives</label>
      <button className={mainButton} disabled={busy}>Report blocker</button>
    </form>
  </details>;
}

function Work({ task: t, update, ...props }: Actions & { task: ProjectTask; update: (body: object) => Promise<boolean> }) {
  const { data, busy } = props;
  const { rights } = data;
  return <article className="border-t pt-4 space-y-2">
    <div className="flex flex-wrap justify-between gap-2">
      <div className="min-w-0 flex-1"><h3 className="font-semibold">{t.title}</h3><p className="whitespace-pre-wrap break-words text-sm">{t.description}</p>
        <p className="text-sm text-slate-500 mt-2">{t.assignedTo.name} · {t.priority} · Due {dates(t.dueDate || "")}</p>
      </div>
      {t.canUpdate && !data.project.milestones.find(m => m.id === t.milestoneId)?.done && (rights.manage || ["pending", "in_progress"].includes(t.status)) ?
        <select aria-label={"Status of " + t.title} className={field + " !w-auto self-start"} disabled={busy} value={t.status}
          onChange={e => update({ status: e.target.value })}>
          {["pending", "in_progress", "completed", "cancelled"].filter(s => rights.manage || s === t.status || ["in_progress", "completed"].includes(s))
            .map(s => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </select> : <span className="capitalize">{t.status.replace("_", " ")}</span>}
    </div>
    {t.logs?.map((entry, i) => <p className="text-sm break-words" key={i}>{entry.actor} · {dates(entry.at)} · {entry.message}</p>)}
    {t.peerReview && <p className="text-sm">Peer review · {t.peerReview}</p>}
    {t.technicalApproval && <p className="text-sm">Technical approval · {t.technicalApproval}</p>}
    {t.confirmed && <p className="text-sm">Management review · {t.confirmed}</p>}
    {t.canUpdate && <div className="flex flex-wrap gap-4">
      <NoteForm title="Log progress" button="Save progress" busy={busy} submit={message => update({ action: "log", message })}>Progress</NoteForm>
      <BlockerForm {...props} task={t._id}/>
    </div>}
    {rights.execute && t.status === "completed" && !t.confirmed && t.assignedTo.userId !== data.userId && <>
      {rights.tier === 4 && !t.technicalApproval && <NoteForm title="Peer review" busy={busy} button="Submit review"
        submit={message => update({ action: "peer", message })}>Review notes</NoteForm>}
      {rights.technical && !t.technicalApproval && <button className={plainButton} disabled={busy} onClick={() => update({ action: "technical" })}>Approve technical work</button>}
      {rights.manage && t.technicalApproval && <button className={plainButton} disabled={busy} onClick={() => update({ action: "confirm" })}>Confirm deliverable</button>}
    </>}
  </article>;
}
