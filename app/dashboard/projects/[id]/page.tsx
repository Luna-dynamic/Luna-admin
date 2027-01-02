"use client";
import { LabGate } from '@/components/projects/LabGate';
import { PersonName } from "@/components/projects/PersonName";

import { useEffect, useRef, useState, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";
import { milestoneCode, businessDate, openProject, type ProjectDetail } from "@/lib/projects";
import { Badge, Progress, ProjectAvatar, ProjectForm, request, field, panel, dates, mainButton, plainButton } from "@/components/projects/ProjectForms";
import { HealthBar, money } from "@/components/projects/PortfolioMetrics";
import { CharterPanel, GovernancePanel, NoteForm, Sharing, type Actions } from "@/components/projects/ProjectGovernance";
import { MemberEditor, MilestoneComposer, ProjectTeam } from "@/components/projects/ProjectPeople";
import ProjectLogo from "@/components/projects/ProjectLogo";
import { Conversation } from "@/components/projects/ProjectDiscussion";
import { ManagementPanel } from "@/components/projects/ManagementPanel";
import { Milestones } from "@/components/projects/ProjectMilestones";
import { LinkedUpdates, UpdateComposer, Updates } from "@/components/projects/ProjectUpdates";
import { ProjectDocuments } from "@/components/projects/ProjectDocuments";
import { Ledger } from "@/components/projects/ProjectLedger";

export default function ProjectPage() {
  return <Suspense fallback={<p>Opening project...</p>}><Details/></Suspense>;
}

function Details() {
  const id = useParams().id as string;
  const search = useSearchParams();
  const [data, setData] = useState<ProjectDetail>();
  const [linkedIds,viewUpdates]=useState<string[]>([]);
  const [drawer, setDrawer] = useState("");
  const [target, setTarget] = useState("");
  const [editorTab, setEditorTab] = useState("Details");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const latest = useRef(0);
  const load = () => {
    const version = ++latest.current;
    return request("?id=" + id).then(result=>{
      if(version===latest.current){
        setData(result);
        setMessage(previous=>previous.startsWith("Refresh failed.")?"":previous);
      }
    }).catch(e => {
      if(version!==latest.current)return;
      if(e.status && e.status<500){
        setData(undefined);
        setMessage(e.message);
      } else setMessage("Refresh failed. "+e.message);
    });
  };
  useEffect(() => { viewUpdates([]); setData(undefined); setDrawer(""); setMessage(""); void load(); }, [id]);
  const refresh = () => { setDrawer(""); setTarget(""); void load(); };
  useEffect(() => {
    if (drawer || busy || !["Milestones", "Management", "Updates", "Documents", "Conversations", "Governance"].includes(search.get("tab") || "")) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.activeElement?.matches("input,textarea,select,[contenteditable=true]")) void load();
    }, 15000);
    return () => clearInterval(timer);
  }, [id, drawer, busy, search]);
  async function save(path: string, payload: object | FormData, method = "POST") {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      const result = await request(path, payload, method);
      await load();
      if(path==="/milestones" && result.deletedId===search.get("milestone"))
        router.replace("?tab=Milestones",{scroll:false});
      if(path==="/milestones" && result.milestoneId && payload instanceof FormData && !payload.has("stay") && ["edit","create"].includes(String(payload.get("action"))))
        router.replace("?tab=Milestones&milestone="+encodeURIComponent(result.milestoneId),{scroll:false});
      return true;
    }
    catch (e) { setMessage((e as Error).message); return false; }
    finally { setBusy(false); }
  }
  if (!data || data.project.id !== id) return <div className={panel}>{message || "Loading project..."}{message && <button className={plainButton} onClick={()=>void load()}>Retry</button>}</div>;
  const { project: p, people, rights, shared } = data;
  const send = (command: object) => save("/governance", { project: p.id, revision: p.revision, command });
  const actions = { data, send, busy };
  const external = rights.tier === 5;
  const open = openProject(p);
  const manage = rights.manage && open;
  const canEdit = manage && !data.decisions.some(d => d.state === "Pending");
  const tabs = external ? ["Overview", "Milestones", "Updates", "Conversations", "Documents", ...(!rights.readOnly ? ["Governance"] : [])] :
    ["Overview", "Milestones", ...(rights.manage || data.member || data.decisions.some(d=>d.kind==="milestone") ? ["Management"] : []), "Updates", ...(data.member || rights.manage || rights.board || rights.readOnly ? ["Conversations"] : []), "Charter", ...(rights.finance || data.decisions.length ? ["Governance"] : []), ...(rights.finance ? ["Expenditure"] : []),
      "Members", "Documents", ...(rights.share ? ["Sharing"] : []), ...(rights.finance ? ["Activity History"] : [])];
  const tab = search.get("tab") === "Tasks" && !external ? "Milestones" : tabs.find(t => t === search.get("tab")) || tabs[0];
  const openEditor = (section: string, milestone = "") => { setEditorTab(section); setTarget(milestone); setDrawer("project"); };
  const compose = (milestone = "") => { setTarget(milestone); setDrawer("update"); };
  const attention=p.milestones.filter(m=>!m.done && data.blockers.some(b=>b.milestone===m.id && b.kind==="Issue" && !b.resolved));
  const workspace = tab==="Milestones";
  return <main className={"mx-auto text-blue-950 "+(workspace?"max-w-[1440px] space-y-3":"max-w-6xl space-y-5")}>
    <Link href="/dashboard/projects" className="flex gap-2 items-center text-sm text-slate-600"><ArrowLeft size={18}/>Pathways / Projects</Link>
    {workspace ? <div className="flex gap-3 items-center">
      <h1 className="min-w-0 break-words text-xl font-bold tracking-tight">{p.name}</h1>
      {p.cancelled ? <span>Cancelled</span> : <Badge status={p.status}/>}
    </div> : <header className="rounded-2xl border border-blue-200 bg-gradient-to-r from-sky-50 via-white to-blue-50 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-3 items-center min-w-0 flex-1 basis-80">
        <ProjectAvatar project={p}/>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-slate-500">{external ? "Shared project" : p.category}</p>
          <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-blue-950 break-words">{p.name}</h1>
        </div>
        <ProjectLogo name={p.name} className="w-20 sm:w-[7.75rem]"/>
      </div>
      <div className="flex flex-wrap gap-2 items-center max-sm:text-sm">
        {p.cancelled ? <span className="text-red-700">Cancelled</span> : <Badge status={p.status}/>}
        {rights.share && <Link href="?tab=Sharing" className={plainButton + " max-sm:px-2"}>Project visibility</Link>}
        {(canEdit || rights.deletion) && <button className={plainButton + " max-sm:px-2"} onClick={() => openEditor("Details")}><Pencil size={16}/>Edit project</button>}
      </div>
      {!external && !rights.readOnly && <LabGate key={id} id={id} name={p.name}/>}
    </header>}
    <nav className="flex overflow-x-auto gap-x-3 border-b border-slate-200" aria-label="Project sections">
      {tabs.map(t => <Link key={t} href={"?tab=" + encodeURIComponent(t)} aria-current={t === tab ? "page" : undefined}
        className={"px-2 py-3 text-sm whitespace-nowrap font-medium border-b-2 " + (tab === t ? "border-blue-600 text-blue-800 font-semibold" : "border-transparent text-slate-600 hover:text-blue-700")}>
        {t === "Management" ? "Project Management" + (data.decisions.some(d=>d.kind==="milestone" && d.canDecide) ? " (" + data.decisions.filter(d=>d.kind==="milestone" && d.canDecide).length + ")" : "") : t === "Expenditure" ? "Financial ledger" : t === "Activity History" ? "Audit log" : t === "Governance" && external ? "Acceptance" : t}
      </Link>)}
    </nav>
    {rights.deletion === "pending" && <p role="status" className="rounded-lg bg-amber-50 p-4 text-amber-900">Project deletion is awaiting Super Admin review.</p>}
    {message && !drawer && <div className="p-4 bg-red-50 text-red-900 rounded-lg border border-red-200" role="alert">{message}</div>}
    {tab==="Overview" && !!attention.length && <aside className="flex flex-wrap gap-3 rounded-xl bg-rose-50 p-4 text-sm text-rose-900">
      <strong>Needs attention · {attention.length}</strong>
      {attention.slice(0,4).map(m=><Link key={m.id} className="underline max-w-56 truncate" href={"?tab=Milestones&milestone="+m.id}>{milestoneCode(m)} {m.title}</Link>)}
      {attention.length>4 && <Link href="?tab=Milestones" className="underline">View all</Link>}
    </aside>}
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
        <Updates latest data={data} refresh={refresh} compose={() => compose()}/>
        <h2 className="font-semibold">Milestone timeline</h2>
        {p.milestones.map(m => <Link href={"?tab=Milestones&milestone=" + m.id} key={m.id} className="flex flex-wrap gap-3 justify-between border-t pt-3 text-sm hover:text-blue-700">
          <span>{m.title}</span><span>{m.done ? "Complete" : "Planned"} · {dates(m.due)}</span>
        </Link>)}
        {external && data.decisions.some(d => d.canDecide) && <Link href="?tab=Governance" className={mainButton}>Review acceptance</Link>}
      </section>
      <section className={panel + " space-y-4"}>
        <h2 className="font-semibold">Progress</h2><Progress value={p.progress}/>
        <dl className="text-sm space-y-3">
          {[["Milestones", p.milestones.filter(m => m.done).length + " / " + p.milestones.length],
            ...(!external ? [["Owner", p.ownerName || "Owner needs reassignment"], ["Start", dates(p.start)], ["Target", dates(p.end)],
              ["Updates", data.posts.length],
              ["Members", p.members.length]] : [])].map(([key, value]) =>
            <div key={key} className="flex justify-between gap-2"><dt className="text-slate-500">{key}</dt><dd>{key==="Owner" && p.ownerName ? <PersonName id={p.owner} name={p.ownerName}/> : value}</dd></div>)}
        </dl>
        {rights.canRequest && !p.locked && <Link className={plainButton} href="?tab=Governance">Check approval requirements</Link>}
        {data.decisions.some(d => d.canDecide) && !external && <Link className={mainButton} href="?tab=Governance">Review decisions</Link>}
      </section>
    </div>}
    {tab === "Charter" && <CharterPanel {...actions}/>}
    {tab === "Governance" && <GovernancePanel {...actions} key={search.get("decision") || "approvals"}
      decisionId={search.get("decision") || undefined} edit={() => openEditor("Details")}/>}
    {tab === "Sharing" && <Sharing {...actions}/>}
    {tab === "Conversations" && <Conversation data={data} focus={search.get("comment") || undefined}
      publish={form => save("/conversations", form)}/>}
    {tab === "Updates" && <Updates data={data} refresh={refresh} compose={() => compose()}/>}
    {tab === "Management" && <ManagementPanel {...actions} decisionId={search.get("decision") || ""}/>}
    {tab === "Milestones" && <Milestones {...actions} refresh={refresh} saveWork={form => save("/milestones/work", form)}
      updateTask={payload => save("/tasks", { project: p.id, revision: p.revision, ...payload }, "PUT")} key={search.get("milestone") || ""}
      selected={search.get("milestone") || undefined} commentId={search.get("comment") || undefined} errorMessage={drawer?"":message} edit={id => {
        if(!id || !rights.edit)return openEditor("Milestones",id);
        setTarget(id);setMessage("");setDrawer("editMilestone");
      }}
      create={copyId => { setTarget(copyId || ""); setMessage(""); setDrawer("milestone"); }} post={compose}
      comment={form => save("/milestones", form)}/>}
    {tab === "Expenditure" && <Ledger {...actions}/>}
    {tab === "Members" && <ProjectTeam data={data} manage={manage} configure={() => openEditor("Team")}
      add={() => { setTarget(""); setDrawer("member"); }}
      edit={key => { setTarget(key); setDrawer("member"); }}/>}
    {tab === "Documents" && <ProjectDocuments data={data} refresh={load} busy={busy} setBusy={setBusy}/>}
    {tab === "Activity History" && <section className={panel + " space-y-4"}>
      <h2 className="font-semibold">Audit log</h2>
      {data.audit.map((a, i) => <div key={i} className="border-b pb-3"><p className="font-medium break-words">{a.description}</p>
        <p className="text-sm text-slate-500">{a.actor} · {new Date(a.at).toLocaleString()}</p></div>)}
    </section>}
    {drawer === "project" && <ProjectForm deletion={rights.deletion} deletionOnly={!canEdit && !!rights.deletion}
      viewUpdates={viewUpdates} project={p} people={people} admin={manage} initialTab={editorTab} initialMilestone={target}
      close={() => setDrawer("")} saved={refresh}/>}
    {drawer === "update" && <UpdateComposer data={data} milestone={target} close={() => { setDrawer(""); setMessage(""); }}
      publish={form => save("/updates", form)} errorMessage={message}/> }
    {(drawer === "milestone" || drawer==="editMilestone") && <MilestoneComposer viewUpdates={viewUpdates} editing={drawer==="editMilestone"} source={p.milestones.find(m=>m.id===target)} data={data} publish={form => save("/milestones", form)}
      close={() => {setDrawer("");setMessage("");}} errorMessage={message}/>}
    {!!linkedIds.length && <LinkedUpdates data={data} ids={linkedIds} close={()=>viewUpdates([])}/>}
    {drawer === "member" && <MemberEditor data={data} selected={target} save={send} close={() => setDrawer("")} errorMessage={message}/>}
  </main>;
}

function BlockerForm({ busy, send, task }: Actions & { task?: string }) {
  return <details className="space-y-3">
    <summary className="cursor-pointer font-medium text-blue-700">Flag a blocker</summary>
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
