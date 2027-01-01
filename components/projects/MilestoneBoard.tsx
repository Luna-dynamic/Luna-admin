"use client";

import type { Panel } from "@/lib/milestoneSections";
import { useEffect, useState } from "react";
import { canPlanTasks, milestoneCode, openProject, businessDate, type Milestone, type ProjectTask, type ProjectDetail } from "@/lib/projects";
import { nextStep, stages, prerequisitePending, workSummary } from "@/lib/milestonePlanning";
import { dates, plainButton } from "./ProjectForms";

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
    <span>Export</span>
    {["PDF","Excel"].map(f=><button key={f} className={plainButton} disabled={!!pending}
      onClick={()=>generate(f)}>{pending===f ? "Preparing…" : f}</button>)}
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </div>;
}

const taskStages = ["To do","In progress","In review","Complete"];
const priorities = ["urgent","high","medium","low"];
const colors: Record<string,string> = {
  "Complete":"#059669","In progress":"#2563eb","In review":"#7c3aed","Blocked":"#e11d48",
  "Ready for sign-off":"#0d9488","Upcoming":"#64748b","Open":"#0284c7","To do":"#64748b"
};
const control = "rounded-lg bg-white px-2.5 py-2 text-sm border border-slate-200 text-slate-700";
type Card = {id:string; title:string; m:Milestone; task?:ProjectTask; owner:string; ownerId?:string;
  due:string; stage:string; percent?:number; detail:string; locked:boolean};
type BoardProps = Props & {
  select:(id:string, section?:Panel, task?:string)=>void;
  updateTask:(payload:object)=>Promise<boolean>; busy:boolean; query:string; tasks?:boolean;
};

export function taskMove(t:ProjectTask, stage:string, data:ProjectDetail) {
  const {rights,userId} = data;
  if (!rights.execute) return;
  if (t.canUpdate && t.status === "pending" && stage === "In progress") return {status:"in_progress"};
  if (t.canUpdate && ["pending","in_progress"].includes(t.status) && stage === "In review") return {status:"completed"};
  if (stage === "Complete" && t.status === "completed" && t.canApprove && rights.manage &&
      t.technicalApproval && !t.confirmed && t.assignedTo.userId !== userId) return {action:"confirm"};
}

export function boardCards(data:ProjectDetail, rows:Milestone[], status:Props["status"], tasks:boolean) {
  const cards: Card[] = [];
  for (const m of rows) {
    const scoped = !data.workstreams || data.workstreams.includes(m.id);
    const locked = !openProject(data.project) || !scoped || !!data.planPending || m.done || !!m.inReview || prerequisitePending(m,data.project.milestones);
    const {work} = workSummary(data,m);
    if (tasks) {
      if (!scoped || m.hiddenSections?.includes("Tasks")) continue;
      for (const task of work.active) {
        const stage = task.confirmed ? "Complete" : task.status === "completed" ? "In review" :
          task.status === "in_progress" ? "In progress" : "To do";
        cards.push({id:task._id,title:task.title,m,task,stage,owner:task.assignedTo.name,ownerId:task.assignedTo.userId,
          due:task.dueDate?.slice(0,10) || "",locked,detail:stage==="In review" ? task.technicalApproval ? "Manager review" : "Technical review" :
            task.correction && !task.confirmed ? "Changes requested" : ""});
      }
    } else {
      const lead = m.lead ? data.people.find(a=>a.positionId===m.lead) : undefined;
      const checks = work.checks ? work.checked+"/"+work.checks+" checks" : "";
      const count = work.active.length ? work.confirmed.length+"/"+work.active.length+" tasks" : "";
      cards.push({id:m.id,title:m.title,m,stage:status(m),owner:lead?.name || "Unassigned",ownerId:lead?.id,
        due:m.due,locked,percent:scoped ? m.done ? 100 : work.progress : undefined,detail:scoped ? [checks,count].filter(Boolean).join(" · ") : ""});
    }
  }
  return cards;
}

export function MilestoneBoard({data,rows,status,select,updateTask,busy,query="",tasks=false}:BoardProps) {
  const [compact,setCompact] = useState(false);
  const [group,setGroup] = useState(tasks?"Milestone":"None");
  const [sort,setSort] = useState("Due date");
  const [empty,setEmpty] = useState(false);
  const [mine,setMine] = useState(false);
  const [hidden,hide] = useState<string[]>([]);
  const [closed,collapse] = useState<string[]>([]);
  const [drag,setDrag] = useState("");
  const [hint,setHint] = useState("");
  const [order,reorder] = useState<string[]>([]);
  const key = ["luna-board",data.project.id,data.userId,tasks].join(".");
  useEffect(()=>{
    try {
      const ids = JSON.parse(localStorage.getItem(key) || "[]");
      reorder(Array.isArray(ids) ? ids.filter(id=>typeof id==="string") : []);
    } catch { reorder([]); }
  },[key]);
  const today = businessDate();
  const all = boardCards(data,rows,status,tasks);
  const cards = all.filter(c=>(!mine || c.ownerId===data.userId ||
    !tasks && data.people.some(person=>person.id===data.userId && c.m.responsible?.includes(person.positionId || person.id))) &&
    [c.title,c.owner,c.m.title,milestoneCode(c.m),c.m.category,...data.people.filter(a=>!tasks && c.m.responsible?.includes(a.positionId||a.id)).map(a=>a.name)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const index = (c:Card) => order.includes(c.id) ? order.indexOf(c.id) : Infinity;
  const priority = (c:Card)=>priorities.indexOf(c.task?.priority || "medium");
  cards.sort((a,b)=>(sort==="Manual" ? index(a)-index(b) : sort==="Name" ? a.title.localeCompare(b.title) :
    sort==="Owner" ? a.owner.localeCompare(b.owner) : sort==="Priority" ? priority(a)-priority(b) :
    sort==="Progress" ? (b.percent||0)-(a.percent||0) : 0) || (a.due||"9999").localeCompare(b.due||"9999") || a.title.localeCompare(b.title));
  const groupKey = (c:Card)=>group==="Owner" ? c.ownerId || "no-owner" : group==="Milestone" ? c.m.id :
    group==="Priority" ? c.task!.priority : group==="Due date" ? c.stage==="Complete" ? "Complete" : !c.due ? "No date" :
    c.due<today ? "Overdue" : c.due===today ? "Today" : "Upcoming" : "All";
  const groups = new Map<string,string>();
  if(group==="None") groups.set("All","All");
  if(group==="Priority") priorities.forEach(k=>groups.set(k,k));
  if(group==="Due date") ["Overdue","Today","Upcoming","No date","Complete"].forEach(k=>groups.set(k,k));
  if(group==="Milestone") rows.filter(m=>!m.hiddenSections?.includes("Tasks") && (!data.workstreams || data.workstreams.includes(m.id))).forEach(m=>groups.set(m.id,m.title));
  for(const c of all) if(!groups.has(groupKey(c))) groups.set(groupKey(c),c.owner);
  const columns = tasks ? taskStages : [...stages];
  const lanes = columns.filter(s=>!hidden.includes(s) && (empty || tasks || (s==="In review" && cards.some(c=>c.stage==="Ready for sign-off")) || cards.some(c=>c.stage===s)));
  const visible = cards.filter(c=>lanes.includes(c.stage));
  const planning=canPlanTasks(data.project,data.rights);
  const canAdd = (m:Milestone)=>data.rights.manage && !m.hiddenSections?.includes("Tasks") && !m.done && !m.inReview && !data.planPending &&
    (planning || data.rights.execute && !prerequisitePending(m,data.project.milestones));
  const sections = [...groups].filter(([id])=>visible.some(c=>groupKey(c)===id) ||
    (!mine && !query.trim() && (empty || (group==="Milestone" && rows.some(m=>m.id===id && canAdd(m))))));
  const dragged = cards.find(c=>c.id===drag);
  const toggle = (keys:string[],k:string)=>keys.includes(k)?keys.filter(x=>x!==k):[...keys,k];
  function movable(c:Card,s:string) {
    if (busy || c.locked || c.stage===s) return false;
    if(c.task) return !!taskMove(c.task,s,data);
    return s==="In review" && c.stage==="Ready for sign-off" && (data.rights.manage ||
      data.member && !!data.selected && (c.m.lead===data.selected || c.m.responsible?.includes(data.selected)));
  }
  async function move(c:Card,s:string) {
    setDrag("");
    if(!movable(c,s)) return;
    if(!c.task) return select(c.m.id,"Sign-off");
    const patch = taskMove(c.task,s,data);
    if(!patch || (s!=="In progress" && !confirm((s==="Complete"?"Confirm completion of ":"Submit for technical review · ")+c.title+"?"))) return;
    setHint(await updateTask({task:c.id,...patch}) ? "Moved to "+s : "Could not move this task. Check the project message.");
  }
  function recipient(c:Card,id:string) {
    if(group!=="Owner" || !c.task || !data.rights.manage || busy || id===c.ownerId) return;
    if(planning){
      if(c.task.status!=="pending" || !canAdd(c.m))return;
    }else if(!c.task.canUpdate || !data.rights.execute || c.locked || !["pending","in_progress"].includes(c.task.status))return;
    const eligible = data.people.filter(person=>{
      const key = person.positionId || person.id;
      const streams = data.project.workstreams?.filter(w=>w.position===person.positionId);
      return person.id===id && data.project.members.includes(id) && data.taskAssignees?.includes(key) &&
        (!streams?.length || streams.some(w=>w.milestone===c.m.id));
    });
    if(eligible.length===1) return eligible[0];
  }
  async function reassign(c:Card,id:string) {
    const to = recipient(c,id);
    setDrag("");
    if(!to || !confirm("Assign "+c.title+" to "+to.name+" and move it to To do?"))return;
    setHint(await updateTask({action:"reassign",task:c.id,to:to.positionId || to.id}) ? "Assigned to "+to.name : "Could not reassign the task.");
  }
  function arrange(c:Card,target:Card) {
    if(c.id===target.id) return;
    const ids = [...new Set([...cards.map(x=>x.id),...order])];
    const dest = ids.indexOf(target.id);
    ids.splice(ids.indexOf(c.id),1);
    ids.splice(dest,0,c.id);
    reorder(ids);
    try {localStorage.setItem(key,JSON.stringify(ids));} catch {setHint("Order saved for this session only.");}
  }
  function card(c:Card) {
    const targets = columns.filter(s=>movable(c,s));
    const late = !!c.due && c.due<today && c.stage!=="Complete";
    const finished = c.stage==="Complete" && !c.task && c.m.finishedAt;
    const date = finished || c.due;
    const initials = c.owner.split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase();
    const manual = sort==="Manual" && dragged && dragged.stage===c.stage && groupKey(dragged)===groupKey(c);
    const step = !c.task && nextStep(data,c.m);
    return <article key={c.id}
      className={"min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-blue-300 hover:shadow-md "+(drag===c.id?"opacity-50 ":"")+(compact?"flex flex-wrap items-center":"")}
      draggable={!busy && (sort==="Manual" || !!targets.length || (group==="Owner" && tasks && sections.some(([id])=>recipient(c,id))))}
      onDragStart={e=>{e.dataTransfer.setData("text/plain",c.id);setDrag(c.id);setHint("");}}
      onDragEnd={()=>setDrag("")}
      onDragOver={e=>{if(manual)e.preventDefault();}}
      onDrop={e=>{if(manual && dragged){e.preventDefault();e.stopPropagation();arrange(dragged,c);setDrag("");}}}>
      <button type="button" onClick={()=>select(c.m.id,c.task?"Tasks":undefined,c.task?._id)}
        className={"w-full min-w-0 p-4 text-left text-sm "+(compact?"flex flex-1 flex-wrap items-center gap-3 min-w-48":"space-y-3")}>
        <span className="block min-w-0 flex-1">
          {!c.task && <span className="block mb-1 text-xs text-slate-500 break-words">{[milestoneCode(c.m),c.m.category,c.m.priority!=="Standard" && c.m.priority].filter(Boolean).join(" · ")}</span>}
          <strong className="block break-words text-slate-900">{c.title}</strong>
          {c.task && group!=="Milestone" && <span className="block truncate text-xs text-slate-500">{c.m.title}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs">
          {compact && <span className="font-medium" style={{color:colors[c.stage]}}>{c.stage}</span>}
          {c.task && <span className={"rounded px-1.5 py-0.5 capitalize "+(priority(c)<2?"bg-orange-50 text-orange-800":"bg-slate-100 text-slate-600")}>{c.task.priority}</span>}
          {c.detail && <span className="text-slate-600">{c.detail}</span>}
          {c.percent!==undefined && <span className="font-semibold text-blue-800">{c.percent}%</span>}
        </span>
        {!compact && c.percent!==undefined && <span className="block h-1 overflow-hidden rounded-full bg-slate-100">
          <span className="block h-full rounded-full" style={{width:c.percent+"%",backgroundColor:colors[c.stage]}}/>
        </span>}
        <span className="flex flex-wrap gap-2 items-center justify-between text-xs">
          <span title={c.owner} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className="grid h-7 w-7 place-items-center shrink-0 rounded-full bg-indigo-50 font-semibold text-indigo-800">{c.ownerId?initials:"–"}</span>
            <span className="truncate max-w-36">{c.owner}</span>
          </span>
          {date && <span className={finished?"text-emerald-700":late?"text-red-700":"text-slate-600"}>{finished?"✓ ":late?"Late · ":"Due "}{dates(date)}</span>}
        </span>
      </button>
      {step && <button className="flex items-center justify-between gap-2 flex-auto px-4 py-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 rounded-b-xl border-t border-slate-100 max-w-full" style={{width:compact?"auto":"100%"}}
        onClick={()=>select(c.m.id,step.panel,step.task)}>{step.label}<span aria-hidden="true">→</span></button>}
      {c.task && !!targets.length && <select aria-label={"Move "+c.title} className="mx-3 mb-2 bg-transparent text-xs text-blue-700 py-1" disabled={busy} value=""
        onChange={e=>void move(c,e.target.value)}>
        <option value="">Move to…</option>{targets.map(s=><option key={s}>{s}</option>)}
      </select>}
    </article>;
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs font-medium text-slate-600 mr-auto" aria-live="polite">{visible.length} {tasks?"tasks":"milestones"}{hidden.length>0 && " · "+hidden.length+" columns hidden"}</span>
      <button className={control+(mine?" bg-blue-50 text-blue-700 ring-1 ring-blue-400":"")} aria-pressed={mine} onClick={()=>setMine(!mine)}>{mine?"✓ ":""}Mine</button>
      <details className="relative" onKeyDown={e=>{if(e.key==="Escape")e.currentTarget.open=false;}}
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}}>
        <summary className={control+" cursor-pointer"}>View options</summary>
        <div className="absolute right-0 z-20 mt-1 rounded-xl bg-white shadow-lg border p-4 w-64 flex flex-col gap-3">
        <label className={control}>Group <select aria-label="Group by" value={group} onChange={e=>{setGroup(e.target.value);collapse([]);}}>
          {["None","Owner","Due date",...(tasks?["Priority","Milestone"]:[])].map(k=><option key={k}>{k}</option>)}</select></label>
        <label className={control}>Sort <select aria-label="Sort by" value={sort} onChange={e=>setSort(e.target.value)}>
          {["Due date","Name","Owner",tasks?"Priority":"Progress","Manual"].map(k=><option key={k}>{k}</option>)}</select></label>
          <div className="space-y-2">
            <label className="block border-b pb-2"><input type="checkbox" checked={empty} onChange={()=>setEmpty(!empty)}/> Empty groups</label>
            {columns.map(k=><label className="block" key={k}><input type="checkbox" checked={!hidden.includes(k)} onChange={()=>hide(toggle(hidden,k))}/> {k}</label>)}
          </div>
        <div className="flex gap-2">{["Columns","Rows"].map((s,i)=><button key={s} className={control+(compact===!!i?" ring-1 ring-blue-600 font-semibold":"")} aria-pressed={compact===!!i} onClick={()=>setCompact(!!i)}>{s}</button>)}</div>
          <button className="text-blue-700" onClick={e=>e.currentTarget.closest("details")!.open=false}>Done</button>
        </div>
      </details>
    </div>
    {sort==="Manual" && <p className="text-xs text-slate-600">Drag cards within a group to set your order on this device.</p>}
    {hint && <p role="status" className="text-sm">{hint}</p>}
    {group!=="None" && sections.length>1 && <button className="text-sm text-blue-700" onClick={()=>collapse(closed.length?[]:sections.map(([id])=>id))}>{closed.length?"Expand all":"Collapse all"}</button>}
    {!visible.length && <p className="text-sm text-slate-600">{tasks && !all.length ? planning && !data.planPending ? "Use + Task to assign work before the project starts." : "No active tasks yet." : "No matching cards."}
      {(mine || hidden.length>0) && <button className="ml-2 text-blue-700" onClick={()=>{hide([]);setMine(false);}}>Reset view</button>}</p>}
    <div className="overflow-x-auto pb-3 space-y-4">
      {sections.map(([id,label])=>{
        const items = visible.filter(c=>groupKey(c)===id);
        const m = group==="Milestone" && rows.find(m=>m.id===id);
        const add = m && canAdd(m);
        return <section key={id} className="space-y-2">
          {group!=="None" && <header className="sticky left-0 flex items-center justify-between gap-2 bg-white border rounded-lg px-3 py-2 text-sm">
            <button className="font-semibold text-left break-words" aria-expanded={!closed.includes(id)} onClick={()=>collapse(toggle(closed,id))}>{closed.includes(id)?"▸ ":"▾ "}{label} · {items.length}</button>
            {add && m && <button className="shrink-0 text-blue-700" onClick={()=>select(m.id,"Tasks","new")}>+ Task</button>}
          </header>}
          {!closed.includes(id) && (!!items.length || empty || !!dragged) && (compact ? <div className="space-y-2">{items.map(card)}</div> :
            <div className="grid gap-3" style={{maxWidth:lanes.length===1?undefined:lanes.length*420,gridTemplateColumns:"repeat("+Math.max(1,lanes.length)+", minmax(min(260px,78vw),1fr))"}}>
              {lanes.map(s=>{
                const lane = items.filter(c=>c.stage===s);
                const transfer = dragged && s==="To do" && recipient(dragged,id);
                const allow = dragged && (transfer || groupKey(dragged)===id && movable(dragged,s));
                return <div key={s} className={"min-h-28 rounded-xl p-2 space-y-2 "+(allow?"bg-blue-100 ring-1 ring-inset ring-blue-400":"bg-slate-100")}
                  onDragOver={e=>{if(allow)e.preventDefault();}} onDrop={e=>{if(allow && dragged){e.preventDefault();if(transfer)void reassign(dragged,id);else void move(dragged,s);}}}>
                  <h3 className="flex items-center gap-2 p-1 text-sm font-semibold">
                    <span className="w-2.5 h-2.5 rounded-full" style={{backgroundColor:colors[s]}}/>{s} · {lane.length}
                  </h3>
                  {!!lane.length && <div className={lanes.length===1?"grid gap-3 sm:grid-cols-2 xl:grid-cols-3":"space-y-2"}>{lane.map(card)}</div>}
                  {!lane.length && <div className="rounded-lg border border-dashed border-slate-300 py-4 text-center text-xs text-slate-500">{transfer?"Reassign":allow?"Drop here":"—"}</div>}
                </div>;
              })}
            </div>)}
        </section>;
      })}
    </div>
  </div>;
}
