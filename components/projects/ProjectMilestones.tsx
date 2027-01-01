"use client";
import { PersonName } from "./PersonName";

import { type ReactNode, useEffect, useState } from "react";
import { Entry, Road, Groups, Feed } from "./MilestoneRoadmap";
import { shift } from "@/lib/milestoneImport";
import { CalendarDays, History, CheckCircle2, ChevronDown, Columns3, List, Search, ListChecks } from "lucide-react";
import Link from "next/link";
import { Conversation } from "./ProjectDiscussion";
import { Attachments, FilePicker } from "./Attachments";
import { canPlanTasks, milestoneCode, uniquePeople, businessDate, openProject, type Milestone } from "@/lib/projects";
import { type Actions, CompletedTasks, DecisionCard } from "./ProjectGovernance";
import { Drawer, panel, dates, mainButton, plainButton, Progress } from "./ProjectForms";
import { PostCard } from "./ProjectUpdates";
import { MilestoneTasks, MilestoneHistory, type TaskActions } from "./MilestoneWork";
import { panels, type Panel } from "@/lib/milestoneSections";
import { PanelOrder, MilestoneSections, type WorkSave } from "./MilestoneSections";
import { Capacity, Planning } from "./MilestonePlanning";
import { nextStep, milestoneStage, prerequisitePending, stages, workSummary, weightedWork } from "@/lib/milestonePlanning";
import { MilestoneBoard, ReportButtons } from "./MilestoneBoard";
import { MilestoneTimeline } from "./MilestoneTimeline";

type Props = Actions & TaskActions & { saveWork: WorkSave; selected?: string; commentId?: string; edit: (id?: string) => void; errorMessage?:string; create: (copyId?:string) => void; comment: (form: FormData) => Promise<boolean>; post: (id: string) => void };

function UploadFiles({save,busy,capacity}:{save:Props["comment"];busy:boolean;capacity:number}) {
  const [files,change]=useState<File[]>([]);
  return <form className="rounded-xl border border-slate-200 p-4 space-y-3 text-sm" onSubmit={async e=>{
    e.preventDefault();
    const form=new FormData();
    form.set("action","files");
    files.forEach(file=>form.append("file",file));
    if(await save(form))change([]);
  }}>
    <fieldset disabled={busy}><FilePicker files={files} change={change}/></fieldset>
    {files.length>capacity && <p role="alert">Space for {capacity} more. Remove extra files.</p>}
    {!!files.length && <button className={mainButton} disabled={busy || files.length>capacity}>Upload {files.length===1?"file":"files"}</button>}
  </form>;
}

function MilestoneLink({id}:{id:string}) {
  const [status,setStatus]=useState("Copy link");
  return <button className={plainButton} onClick={async()=>{
    const url=new URL(location.pathname,location.origin);
    url.search=new URLSearchParams({tab:"Milestones",milestone:id}).toString();
    try{await navigator.clipboard.writeText(url.href);setStatus("Link copied");}
    catch{window.prompt("Copy this link",url.href);}
  }}>{status}</button>;
}

function OrderedPanels({ counts, step, order = panels, items, visible, initial }: {
  counts:Partial<Record<Panel,string|number>>; step:ReturnType<typeof nextStep>; order?: readonly Panel[]; items: Record<Panel, ReactNode | ((go:(panel:Panel)=>void)=>ReactNode)>; visible: Record<Panel, boolean>; initial?: Panel;
}) {
  const [selected, choose] = useState<Panel | undefined>(initial);
  const names = order.filter(name => visible[name]);
  const active = selected && names.includes(selected) ? selected : names[0];
  return <>
    {step && active!=="Sign-off" && step.panel!==active && names.includes(step.panel) && !step.task &&
      <button className="text-sm font-semibold text-blue-700 hover:underline" onClick={()=>choose(step.panel)}>{step.label} →</button>}
    <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2" role="group" aria-label="Milestone sections">
      {names.map(name => <button key={name} type="button" aria-pressed={active === name} onClick={() => choose(name)}
        className={"rounded-lg px-3 py-2 text-sm font-medium " + (active === name ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
        <span>{name==="Sign-off"?"Completion":name}</span>{!!counts[name] && <span className="ml-1.5 text-xs tabular-nums opacity-80">{counts[name]}</span>}
      </button>)}
    </div>
    {names.map(name => {
      const content=items[name];
      return <div key={name} hidden={name!==active} className="space-y-3">
        {typeof content==="function" ? content(choose) : content}
      </div>;
    })}
  </>;
}

export function Milestones({ data, busy, send, refresh, updateTask, saveWork, edit, create, comment, post, selected, commentId, errorMessage }: Props) {
  const { project: p, rights, tasks, decisions } = data;
  const [focus, setFocus] = useState(selected || "");
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [view,setView] = useState("List");
  const viewKey = ["milestone-view",p.id,data.userId].join(".");
  const taskView = rights.tier!==5 && p.milestones.some(m=>!m.hiddenSections?.includes("Tasks") && (!data.workstreams || data.workstreams.includes(m.id)));
  useEffect(()=>{
    if(selected || rights.tier===5)return;
    try {
      const saved=localStorage.getItem(viewKey);
      if(saved && ["Board","List","Timeline",...(taskView?["Tasks"]:[])].includes(saved))setView(saved);
    } catch {}
  },[viewKey,selected,rights.tier,taskView]);
  const [detail,openDetail] = useState<{id:string;section?:Panel;task?:string} | undefined>(selected?{id:selected}:undefined);
  const open=(id:string,section?:Panel,task?:string)=>openDetail({id,section,task});
  const [moving,move]=useState<Milestone>();
  const closeDetail = () => openDetail(undefined);
  useEffect(() => {
    if (!selected) return;
    setFilter("");
    setSearch("");
    setView("List");
    setFocus(selected);
    if(rights.tier!==5){openDetail({id:selected});return;}
    if (!commentId) requestAnimationFrame(() => document.getElementById("milestone-" + selected)?.scrollIntoView({ block: "start" }));
  }, [selected,commentId]);
  const today = businessDate();
  const list = p.milestones.slice().sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const select = (id: string) => {
    if(board){openDetail({id});return;}
    if (!rows.some(m => m.id === id)) { setFilter(""); setSearch(""); }
    setView("List");
    setFocus(id);
    requestAnimationFrame(() => document.getElementById("milestone-" + id)?.scrollIntoView({ block: "start" }));
  };
  const states = new Map(list.map(m => [m.id,milestoneStage(data,m,today)]));
  const status = (m: Milestone) => states.get(m.id)!;
  const external = rights.tier === 5;
  const horizon = new Date(Date.parse(today)+7*86400000).toISOString().slice(0,10);
  const counts = ["Open work","Due in 7 days","Overdue",...stages].filter(key=>!external || ["Open work","Due in 7 days","Overdue"].includes(key) || list.some(m=>status(m)===key));
  const canEdit = rights.edit || rights.canChange;
  const gate = data.planPending;
  const canCreate = (data.member || rights.manage) && openProject(p) && !gate;
  const matches = (m: Milestone, key: string) => key==="Open work" ? !m.done : key==="Due in 7 days" ? !m.done && m.due>=today && m.due<=horizon : key === "Overdue" ? !m.done && !!m.due && m.due < today : status(m) === key;
  const mode = external ? "List" : view==="Tasks" && !taskView ? "Board" : view;
  const cards = mode==="Board" || mode==="Tasks";
  const board = !external;
  const rows = list.filter(m => (!filter || matches(m, filter)) && (cards || [m.title,m.category,milestoneCode(m),m.lead && data.people.find(a=>a.positionId===m.lead)?.name].join(" ").toLowerCase().includes(search.trim().toLowerCase())));
  const signed = list.filter(m => m.done).length;
  const timeline = rows.some(m => !m.hiddenSections?.includes("Timeline") && (m.start || m.due));
  const late = list.filter(m => matches(m,"Overdue")).length;
  return <section className="space-y-4">
    <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 space-y-4 shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-bold text-xl">{external ? "Shared milestones" : "Milestones"}</h2>
          {!!list.length && <p className="text-sm text-slate-600 mt-1">{signed} of {list.length} complete
            {!!late && <button className="ml-3 text-red-700 hover:underline" onClick={() => {setFilter("Overdue"); setSearch("");setView("List");}}>{late} overdue</button>}
          </p>}
        </div>
        {!!list.length && <div className="min-w-40 flex-1 max-w-sm text-xs text-slate-600 sm:mx-4">
          {external ? "Completed" : "Work done"}<Progress value={external?p.progress:weightedWork(data)}/>
        </div>}
        <div className="flex flex-wrap gap-2 text-sm">
          {canEdit && !gate && <button className={plainButton} onClick={() => edit()}>Edit plan</button>}
          {canCreate && <button className={mainButton} onClick={()=>create()}>+ New milestone</button>}
        </div>
      </header>
      {!!list.length && <>
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          {!external && <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="View">
            {([{label:"List",Icon:List},{label:"Board",Icon:Columns3},...(taskView?[{label:"Tasks",Icon:ListChecks}]:[]),{label:"Timeline",Icon:CalendarDays},...(list.some(m=>!m.hiddenSections?.includes("History"))?[{label:"Activity",Icon:History}]:[])]).map(({label,Icon}) =>
              <button key={label} aria-pressed={mode===label} onClick={()=>{setView(label);try{localStorage.setItem(viewKey,label);}catch{}}}
                className={"flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-sm font-medium " + (mode===label ? "bg-white text-blue-800 shadow-sm" : "text-slate-600 hover:text-blue-700")}>
                <Icon className="hidden sm:block" size={16} aria-hidden="true"/>{label}
              </button>)}
          </div>}
          <label className="relative flex-1 min-w-40">
            <Search className="absolute left-3 top-3 text-slate-400" size={17} aria-hidden="true"/>
            <input className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm" type="search" placeholder={board?"Find a card or person":"Find a milestone"} aria-label={board?"Find a card or person":"Find a milestone"} value={search} onChange={e => setSearch(e.target.value)}/>
          </label>
          <select className="rounded-xl border border-slate-200 bg-white p-2.5 text-sm" aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="">All milestones ({list.length})</option>
            {counts.map(key => <option key={key} value={key}>{key} ({list.filter(m=>matches(m,key)).length})</option>)}
          </select>
          {(filter || search) && <button className="text-sm text-blue-700" onClick={()=>{setFilter("");setSearch("");}}>Clear</button>}
        </div>
      </>}
      {canCreate && <Entry data={data} busy={busy} save={comment} error={errorMessage}/>}
      {gate && <p className="text-amber-900">Plan under review. {decisions.some(d => d.state === "Pending" && ["gate","plan"].includes(d.kind)) && <Link className="underline" href="?tab=Governance">View request</Link>}</p>}
    </div>
    {!rows.length && <div className={panel + " text-center text-slate-600"}>{list.length ? <>No matches. <button className="text-blue-700 underline" onClick={()=>{setFilter("");setSearch("");}}>Clear filters</button></> : <div className="py-10 space-y-2"><CalendarDays className="mx-auto text-blue-600" size={32}/><h3 className="font-semibold text-slate-900">No milestones yet</h3>{canCreate && <p className="text-sm">Start with a name and a due date. Add the team and tasks as you go.</p>}</div>}</div>}
    {!external && !cards && !!rows.length && <Road data={data} rows={rows} open={open}/>}
    {!external && mode==="List" && <Groups data={data} rows={rows} open={open} bump={move}/>}
    {mode==="Activity" && <Feed data={data} rows={rows} open={open}/>}
    {moving && <Drawer title="Move due date" close={()=>move(undefined)}>
      <form className="space-y-4" onSubmit={async e=>{
        e.preventDefault();
        const form=new FormData(e.currentTarget);
        const reason=String(form.get("reason")).trim(),due=String(form.get("due"));
        if(!rights.edit){
          const {name,description,category,start,end,budget}=p;
          if(await send({action:"plan",reason,plan:{name,description,category,start,end,budget,
            milestones:p.milestones.map(m=>m.id===moving.id?{...m,due}:m)}}))move(undefined);
        }else{
          form.set("action","reschedule");
          form.set("project",p.id);form.set("milestone",moving.id);form.set("revision",String(p.revision));
          if(await comment(form))move(undefined);
        }
      }}>
        <p>{moving.title} · Due {dates(moving.due)}</p>
        <label className="block">New date<input className="block border rounded-lg p-2" type="date" name="due" min={moving.start||p.start} max={p.end} defaultValue={shift(moving.due,7)} required/></label>
        <label className="block">Reason<textarea className="block w-full rounded-lg border p-3" name="reason" minLength={3} maxLength={500} required/></label>
        {errorMessage && <p role="alert" className="text-red-700">{errorMessage}</p>}
        <button className={mainButton} disabled={busy}>{rights.edit?"Save date":"Request approval"}</button>
      </form>
    </Drawer>}
    {cards && !!rows.length && <MilestoneBoard key={mode} tasks={mode==="Tasks"} data={data} rows={rows} status={status} busy={busy} updateTask={updateTask} query={search}
      select={(id,section,task)=>openDetail({id,section,task})}/>}
    {mode === "Timeline" && !!rows.length && (timeline ? <MilestoneTimeline tasks={tasks} rows={rows} project={p} select={select}/> : <p>No scheduled milestones to show.</p>)}
    {(external ? rows : list.filter(m=>m.id===detail?.id)).map(m => {
      const state = status(m);
      const scoped = !external && (!data.workstreams || data.workstreams.includes(m.id));
      const { space, remaining, work, issues, ready } = workSummary(data,m);
      const save = (form: FormData) => {
        form.set("project", p.id);
        form.set("revision", String(p.revision));
        form.set("milestone", m.id);
        return saveWork(form);
      };
      const review = decisions.filter(d => d.kind === "milestone" && d.target === m.id).at(-1);
      const prerequisites = prerequisitePending(m,list);
      const locked = !!gate || m.done || !!m.inReview || prerequisites;
      const pending: {label:string; panel?:Panel; dependency?:string}[]=[];
      if(scoped && !m.done && !m.inReview){
        for(const id of m.dependsOn || []){
          const previous=list.find(n=>n.id===id);
          if(!previous?.done)pending.push(previous ? {label:"Complete milestone · "+previous.title,dependency:id} : {label:"Complete the earlier milestone."});
        }
        if(prerequisites && !pending.length)pending.push({label:"Complete the earlier milestones.",panel:"Overview"});
        for(const issue of issues)pending.push({label:"Resolve issue · "+issue.title,panel:"Overview"});
        m.checklist?.forEach((text,i)=>{
          if(!m.checked?.includes(i))pending.push({label:"Complete checklist item · "+text,panel:"Checklist"});
        });
        for(const t of work.active){
          const action=t.status!=="completed" ? (t.correction?"Update and resubmit task":"Finish task") :
            !t.technicalApproval ? "Get technical approval" : !t.confirmed ? "Get manager approval" : "";
          if(action)pending.push({label:action+" · "+t.title,panel:"Tasks"});
        }
        for(const f of remaining){
          const version=f.versions?.at(-1);
          const action=f.kind!=="Deliverable"?"Complete field":!version?"Submit deliverable":version.review?"Resubmit deliverable":"Get approval";
          pending.push({label:action+" · "+f.label,panel:data.member||rights.manage?"Custom sections":undefined});
        }
        if(space?.privatePending)pending.push({label:"Management needs to complete its remaining requirements."});
      }
      const lead = m.lead && data.people.find(person => person.positionId === m.lead);
      const responsible = uniquePeople(data.people.filter(person => (!lead || person.id !== lead.id) && m.responsible?.includes(person.positionId || person.id)));
      const planning=canPlanTasks(p,rights);
      const tasksLocked=!!gate || m.done || !!m.inReview || (!planning && prerequisites);
      const editable = scoped && openProject(p) && !locked && (rights.manage || data.member && !!data.selected &&
        (m.lead === data.selected || m.responsible?.includes(data.selected)));
      const baseline = p.baseline?.milestones.find(n => n.id === m.id);
      const delta = baseline?.due && m.due ? (Date.parse(m.due) - Date.parse(baseline.due)) / 86400000 : 0;
      const posts = data.posts.filter(post => post.milestone === m.id);
      const expanded = board || focus === m.id;
      const overdue = matches(m,"Overdue");
      const percent = m.done ? 100 : scoped ? work.progress : undefined;
      const tone = m.done ? "bg-emerald-50 text-emerald-800" : overdue || state === "Blocked" ? "bg-rose-50 text-rose-800" :
        m.inReview ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800";
      const content = <article id={"milestone-" + m.id} key={m.id} className={"scroll-mt-4 rounded-2xl bg-white border shadow-sm " + (expanded ? "border-blue-300" : "border-slate-200 hover:border-blue-300")}>
        {!board && <button type="button" className="flex w-full items-center gap-3 p-4 sm:p-5 text-left" aria-expanded={expanded}
          onClick={() => setFocus(expanded ? "" : m.id)}>
          <span className={"hidden sm:grid place-items-center rounded-full w-12 h-12 shrink-0 " + tone}
            style={percent === undefined ? undefined : {background:"conic-gradient(currentColor " + percent + "%, #e2e8f0 0)"}}>
            <span className="bg-white rounded-full w-10 h-10 grid place-items-center font-semibold text-xs">
              {m.done ? <CheckCircle2 size={20}/> : percent === undefined ? <CalendarDays size={17}/> : percent + "%"}
            </span>
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <span className="flex-1 min-w-[min(100%,14rem)]">
              <span className="block font-semibold break-words text-slate-900">{m.title}</span>
              <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                {m.due && <span className={overdue ? "text-rose-700" : ""}>{m.start ? dates(m.start) + " – " : "Due "}{dates(m.due)}</span>}
                {lead && <span className="break-words"><PersonName id={lead.id} name={lead.name}/></span>}
                {scoped && !!work.active.length && <span>{work.confirmed.length}/{work.active.length} tasks</span>}
                {percent !== undefined && <span className="sm:hidden">{percent}%</span>}
              </span>
            </span>
            <span className={"rounded-full px-3 py-1 text-xs font-semibold " + tone}>{state}{overdue && " · Overdue"}</span>
          </span>
          <ChevronDown aria-hidden="true" size={18} className={"shrink-0 text-slate-500 transition-transform " + (expanded ? "rotate-180" : "")}/>
        </button>}
        {expanded && <div className="space-y-4 p-4 sm:px-5">
          {board && <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className={"rounded-full px-3 py-1 font-medium "+tone}>{state}</span>
            {m.due && <span className={overdue?"text-red-700":""}>{overdue?"Overdue":"Due"} · {dates(m.due)}</span>}
            {percent!==undefined && <span className="ml-auto font-semibold">{percent}%</span>}
          </div>}
          {board && errorMessage && <p role="alert" className="rounded-lg bg-red-50 text-red-800 p-3 text-sm">{errorMessage}</p>}
          <OrderedPanels step={nextStep(data,m)} counts={{Tasks:work.active.length,Checklist:work.checked+"/"+work.checks,Files:m.files?.length,Updates:posts.length}} key={commentId || m.id} order={space?.layout} initial={detail?.section || (commentId && selected === m.id ? "Discussion" : m.inReview ? "Sign-off" : undefined)}
            visible={{
              Overview:true, Checklist:!!m.checklist?.length, Files:!!m.files?.length || !!editable,
              "Custom sections":scoped && !!(data.member || rights.manage) && (!!space?.sections.length || (rights.manage && openProject(p) && !m.done && !m.inReview && !gate)),
              Tasks:scoped && (!!work.linked.length || !!(rights.manage && !tasksLocked && !m.hiddenSections?.includes("Tasks") && (rights.execute || planning))),
              "Sign-off":scoped || !!m.finishedAt || !!m.evidence,
              Updates:!!posts.length, History:scoped && !m.hiddenSections?.includes("History"),
              Discussion:!!(data.member || rights.manage)
            }} items={{
            "Overview": <>
              {scoped && (data.member||rights.manage) && openProject(p) && <form className="flex gap-2" onSubmit={async e=>{
                e.preventDefault();
                const el=e.currentTarget,form=new FormData(el);
                form.set("action","comment");form.set("milestone",m.id);form.set("project",p.id);form.set("revision",String(p.revision));
                if(await comment(form))el.reset();
              }}>
                <input className="min-w-0 flex-1 border rounded-lg p-2 text-sm" name="message" aria-label="Progress note" placeholder="Add a progress note to Discussion" required maxLength={500}/>
                <button disabled={busy} className={plainButton}>Post</button>
              </form>}
              {scoped && <Planning data={data} m={m} send={send} busy={busy} locked={locked}/>}
              {m.acceptance && <div><h3 className="font-semibold">What to deliver</h3><p className="text-sm whitespace-pre-wrap break-words">{m.acceptance}</p></div>}
              {!!m.dependsOn?.length && <div><h3 className="font-semibold">Finish first</h3>
                {m.dependsOn.map(id => {
                  const dependency = list.find(n => n.id === id);
                  return dependency && <button className="block text-blue-700 text-sm" key={id} onClick={() => select(id)}>
                    {dependency.title} · {status(dependency)}
                  </button>;
                })}
              </div>}
              {m.createdBy && <p className="text-sm text-slate-600">Created by {m.createdBy} · {dates(m.createdAt || "")}</p>}
              {lead && <p className="text-sm">Lead · <PersonName id={lead.id} name={lead.name}/></p>}
              {!!responsible.length && <p className="text-sm">Team · {responsible.map(a=><span className="mr-3" key={a.id}><PersonName id={a.id} name={a.name}/></span>)}</p>}
              {!external && <p className="text-sm text-slate-500">Weight · {m.weight || 1}{!!delta && " · " + Math.abs(delta) + " days " + (delta > 0 ? "later" : "earlier") + " than planned"}</p>}
              {!m.acceptance && !m.createdBy && !lead && !responsible.length && external && <p>{state}</p>}
            </>,
            "Checklist": <>
              {m.checklist?.map((text, index) => {
                const complete = !!m.checked?.includes(index);
                const action = complete ? "Undo" : "Mark complete";
                return <div key={index} className={"flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-sm " +
                  (complete ? "border-emerald-100 bg-emerald-50 text-emerald-900" : "border-slate-200")}>
                  <span className="min-w-0 flex-1 basis-44 break-words">{text}</span>
                  <div className="ml-auto flex items-center gap-3">
                    <span role="status" className="inline-flex items-center gap-1.5 text-xs font-medium">
                      {complete ? <><CheckCircle2 size={16} aria-hidden="true"/>Completed</> : !editable ? "Pending" : null}
                    </span>
                    {editable && <button type="button" disabled={busy} aria-label={action+" · "+text}
                      className={"min-h-10 rounded-lg px-3 font-medium focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50 " +
                        (complete ? "text-emerald-800 underline underline-offset-4 hover:bg-emerald-100" : "bg-blue-700 text-white hover:bg-blue-800")}
                      onClick={()=>send({action:"milestone",id:m.id,index,checked:!complete})}>{action}</button>}
                  </div>
                </div>;
              })}
            </>,
            "Files": <>
              {editable && (m.files?.length || 0)<5 && <UploadFiles busy={busy} capacity={5-(m.files?.length || 0)} save={form=>{
                form.set("project",p.id);
                form.set("revision",String(p.revision));
                form.set("milestone",m.id);
                return comment(form);
              }}/>}
              {m.files?.length ? <Attachments project={p.id} files={m.files} milestone/> : null}
            </>,
            "Custom sections": <>
              {scoped && (data.member || rights.manage) && <MilestoneSections data={data} m={m} save={save} busy={busy} locked={locked || !openProject(p)}/>}
            </>,
            "Tasks": <>
              {scoped && <MilestoneTasks focusTask={detail?.task} save={save} m={m} tasks={work.linked} data={data} locked={tasksLocked} busy={busy} refresh={refresh} updateTask={updateTask}/>}
            </>,
            "Sign-off": go => <>
              {!!pending.length && <section className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <h3 className="font-semibold">Finish the items below first.</h3>
                <ul className="mt-2 divide-y divide-amber-200">
                  {pending.map(({label,panel,dependency},i)=><li key={i} className="break-words">
                    {dependency || panel ? <button type="button" className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:underline"
                      onClick={()=>dependency?select(dependency):panel && go(panel)}>
                      <span className="min-w-0">{label}</span><span aria-hidden="true">→</span>
                    </button> : <p className="py-2">{label}</p>}
                  </li>)}
                </ul>
              </section>}
              {scoped && <CompletedTasks data={data} id={m.id}/>}
              {scoped && !m.done && <section className="space-y-3 text-sm">
                {m.inReview ? <p className="font-medium text-blue-800">Awaiting approval.</p> :
                  gate ? <p>The project plan is under review.</p> :
                  ready && !locked && !editable && openProject(p) && <p>The assigned team or a manager can request completion.</p>}
                {review && (review.state === "Pending" || !m.inReview && review.state === "Rejected") && <DecisionCard inline decision={review} data={data} busy={busy} send={send}/>}
                {editable && ready && <p>{data.managers?.some(a=>a.id !== data.userId) ?
              "A manager must approve your request before the milestone is complete." : "No other manager is available to approve this request."} <Link className="underline" href="?tab=Management">See reviewers</Link></p>}
                {editable && ready && <form className="space-y-2 pt-3" onSubmit={async e=>{
                  e.preventDefault();
                  const form=e.currentTarget;
                  if(await send({action:"milestone",id:m.id,done:true,...Object.fromEntries(new FormData(form))}))form.reset();
                }}>
                  <label className="block font-medium">Completion evidence
                    <textarea name="evidence" className="mt-1 w-full rounded-lg border bg-white p-3 font-normal" rows={3} required minLength={3} maxLength={500} placeholder="What was delivered? Include any file references."/>
                  </label>
                  <label className="block">Evidence link (optional)<input className="block w-full rounded-lg border p-2 bg-white" type="url" pattern="https?://.+" name="proof" maxLength={1500} placeholder="https://"/></label>
                  <label className="block">Approver<select name="approver" className="block w-full rounded-lg border p-2 bg-white">
                    <option value="">Any eligible manager</option>
                    {uniquePeople(data.managers||[]).filter(a=>a.id!==data.userId).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
                  </select></label>
                  <button className={mainButton} disabled={busy}>Mark milestone as complete</button>
                </form>}
              </section>}
              {m.proof && <a className="text-blue-700 underline" href={m.proof} target="_blank" rel="noopener noreferrer">Open evidence</a>}
              {m.finishedAt && <p>Approved by {m.signedBy} · {dates(m.finishedAt)}</p>}
              {m.evidence && <p className="text-sm whitespace-pre-wrap">{m.evidence}</p>}
            </>,
            "Updates": <>
              {posts.map(entry => <PostCard key={entry.id} post={entry} data={data} refresh={refresh}/>)}
            </>,
            "History": <>
              {scoped && !m.hiddenSections?.includes("History") && <MilestoneHistory data={data} m={m}/>}
            </>,
            "Discussion": <>
              {(data.member || rights.manage) && <Conversation key={m.id} data={data} milestone={m.id} publish={comment} focus={commentId}/>}
            </>,
          }}/>
          {rights.manage && openProject(p) && !m.done && !m.inReview && !gate &&
            <PanelOrder data={data} m={m} busy={busy} save={save}/>}
          <div className="flex flex-wrap gap-2 text-sm pt-3 border-t border-slate-100">
            <MilestoneLink id={m.id}/>
            {canCreate && <button className={plainButton} onClick={()=>{closeDetail();create(m.id);}}>Copy milestone</button>}
            {canEdit && !m.done && !gate && !m.inReview && <button className={plainButton} onClick={() => {closeDetail();edit(m.id);}}>{rights.edit?"Edit milestone":"Request a change"}</button>}
            {(rights.canRequest || data.member && openProject(p)) && <button className={plainButton} onClick={() => {closeDetail();post(m.id);}}>Post an update</button>}
            {state === "In review" && decisions.some(d => d.target === m.id && d.state === "Pending") &&
              <Link href={"?tab=Management&decision=" + decisions.find(d => d.target === m.id && d.state === "Pending")!.id}
                className={plainButton}>Open Project Management</Link>}
            {rights.manage && openProject(p) && m.done && !gate && <button className={plainButton} disabled={busy}
              onClick={() => confirm("Reopen this milestone?") && send({ action: "milestone", id: m.id, done: false })}>Reopen</button>}
          </div>
        </div>}
      </article>;
      return board ? <Drawer wide key={m.id} title={[milestoneCode(m),m.title].filter(Boolean).join(" · ")} close={closeDetail}>{content}</Drawer> : content;
    })}
    {!external && !!list.length && <footer className="space-y-3">
      <Capacity data={data} select={select}/>
      {(!cards || !search) && <div className="flex justify-end"><ReportButtons data={data} rows={rows} status={status}/></div>}
    </footer>}
  </section>;
}
