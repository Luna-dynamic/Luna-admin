"use client";
import { PersonName } from "./PersonName";
import {useEffect,useState} from "react";
import {businessDate,milestoneCode,uniquePeople,type Milestone,type ProjectDetail} from "@/lib/projects";
import {parseSheet,shift,spreadsheet,type ImportRow} from "@/lib/milestoneImport";
import {milestoneStage,nextStep,workSummary} from "@/lib/milestonePlanning";
import {request,Drawer,dates,field,mainButton,plainButton} from "./ProjectForms";
import type {Panel} from "@/lib/milestoneSections";

type Save=(form:FormData)=>Promise<boolean>;
function team(data:ProjectDetail){
  const ids=data.project.memberPositions||[];
  return uniquePeople(data.people.filter(p=>p.positionId && ids.includes(p.positionId)),ids);
}
function payload(data:ProjectDetail,action:string){
  const form=new FormData();
  form.set("project",data.project.id);
  form.set("revision",String(data.project.revision));
  form.set("action",action);
  return form;
}
export function Entry({data,save,busy,error}:{data:ProjectDetail;save:Save;busy:boolean;error?:string}){
  const p=data.project;
  const [mode,set]=useState("");
  const people=team(data);
  return <div className="text-sm">
    <div className="flex gap-4 text-blue-700 font-medium">
      <button aria-expanded={mode==="quick"} onClick={()=>set(mode==="quick"?"":"quick")}>+ Quick add</button>
      {data.rights.manage && <button onClick={()=>set("import")}>Import & templates</button>}
    </div>
    {mode==="quick" && <form className="mt-3 grid gap-2 md:grid-cols-[2fr_1fr_1fr_auto]" onSubmit={async e=>{
      e.preventDefault();
      const el=e.currentTarget,form=payload(data,"create");
      new FormData(el).forEach((v,k)=>form.set(k,v));
      form.set("stay","1");
      if(await save(form)){el.reset();el.querySelector("input")?.focus();}
    }}>
      <input autoFocus name="title" className={field} aria-label="Milestone name" placeholder="Milestone name" maxLength={200} required/>
      <input type="date" name="due" min={p.start} max={p.end} className={field} aria-label="Due date" required/>
      <select name="lead" className={field} aria-label="Owner"><option value="">Project management</option>
        {people.map(a=><option key={a.id} value={a.positionId}>{a.name}</option>)}</select>
      <button disabled={busy} className={mainButton}>Add</button>
    </form>}
    {mode==="import" && <ImportPlan data={data} close={()=>set("")} save={save} busy={busy} error={error}/>}
  </div>;
}

function ImportPlan({data,save,busy,error,close}:{data:ProjectDetail;save:Save;busy:boolean;error?:string;close:()=>void}){
  const p=data.project;
  const [version,reload]=useState(0);
  const [templates,store]=useState<{name:string;rows:ImportRow[]}[]>([]);
  const [source,choose]=useState("");
  const [text,write]=useState("");
  const [notice,tell]=useState("");
  const [start,move]=useState("");
  useEffect(()=>{
    let active=true;
    request("/milestones?templates=1&project="+encodeURIComponent(p.id)).then(result=>{
      if(active)store(result.templates);
    }).catch(()=>{if(active)tell("Saved templates unavailable.");});
    return ()=>{active=false;};
  },[p.id,data.userId,data.selected,version]);
  const template=templates.find(t=>t.name===source);
  const people=team(data);
  let rows:ImportRow[]=[],warning="";
  try{
    const raw=template?.rows || parseSheet(text,people);
    const first=raw.map(r=>r.start||r.due).filter(Boolean).sort()[0];
    const days=start && first?(Date.parse(start)-Date.parse(first))/86400000:0;
    rows=raw.map(r=>days?{...r,start:r.start?shift(r.start,days):undefined,due:shift(r.due,days)}:r);
    if(rows.length+p.milestones.length>250)warning="This would exceed 250 milestones.";
    if(rows.some(r=>!r.due || (r.start||r.due)<p.start || p.end && r.due>p.end))warning="Keep dates within the project. Adjust the first date below.";
  }catch(e){warning=(e as Error).message;}
  return <Drawer title="Import milestones" close={close} wide>
    <div className="space-y-4 text-sm">
      <label className="block">Source<select className={field} value={source} onChange={e=>{choose(e.target.value);move("");tell("");}}>
        <option value="">Spreadsheet</option>{templates.map(t=><option key={t.name}>{t.name}</option>)}
      </select></label>
      {!!p.milestones.length && <details><summary className="cursor-pointer text-blue-700">Save this project as a template</summary>
        <p className="my-2">Saved for your account and current position. Includes dates, dependencies and checklists. People, files and progress are left out.</p>
        <form className="flex gap-2" onSubmit={async e=>{
          e.preventDefault();
          const name=String(new FormData(e.currentTarget).get("name")).trim();
          if(!name || templates.some(t=>t.name===name))return tell("Enter a unique template name.");
          const form=payload(data,"saveTemplate");form.set("name",name);
          if(await save(form)){reload(n=>n+1);tell("Template saved.");}
        }}>
          <input className={field} name="name" required maxLength={80} placeholder="Template name"/>
          <button className={plainButton} disabled={busy}>Save</button>
        </form>
      </details>}
      {template && <button disabled={busy} className="text-red-700" onClick={async()=>{
        if(!confirm("Remove this saved template? Current milestones will stay in place."))return;
        const form=payload(data,"removeTemplate");form.set("name",template.name);
        if(await save(form)){choose("");reload(n=>n+1);tell("Template removed.");}
      }}>Remove template</button>}
      {!template && <>
        <p>Paste cells or upload CSV or Excel (.xlsx). Use the first sheet and dates like 2027-05-14.</p>
        <input type="file" accept=".csv,.tsv,.xlsx" aria-label="Spreadsheet" onChange={async e=>{
          const file=e.target.files?.[0];if(!file)return;
          write("");tell("Reading file…");
          try{write(await spreadsheet(file));tell("");}catch{tell("Could not read the file. Paste the cells instead.");}
        }}/>
        <label className="block">Title, Phase, Due Date, Owner, Weight
          <textarea className={field} rows={4} maxLength={500000} placeholder="Design approved,Planning,2027-05-14,,10" value={text} onChange={e=>{write(e.target.value);tell("");}}/>
        </label>
      </>}
      {notice && <p role="status">{notice}</p>}
      {!!rows.length && <>
        <label className="block">Shift schedule to start on<input type="date" className={field} min={p.start} max={p.end} value={start} onChange={e=>move(e.target.value)}/></label>
        <div className="divide-y max-h-72 overflow-auto">{rows.map((r,i)=><div key={i} className="flex flex-wrap gap-2 py-2">
          <b className="flex-1 break-words">{r.title}</b><span>{r.category}</span><span>{people.find(a=>a.positionId===r.lead)?.name}</span><span>{r.due}</span></div>)}</div>
      </>}
      {(warning||error) && <p role="alert" className="text-red-700">{warning||error}</p>}
      <button className={mainButton} disabled={busy||!rows.length||!!warning} onClick={async()=>{
        const form=payload(data,"import");
        form.set("rows",JSON.stringify(rows));
        if(await save(form))close();
      }}>Import {rows.length} milestones</button>
    </div>
  </Drawer>;
}

type Open=(id:string,section?:Panel,task?:string)=>void;
type View={data:ProjectDetail;rows:Milestone[];open:Open};
export function Road({data,rows,open}:View){
  const today=businessDate();
  const visible=rows.filter(m=>!m.hiddenSections?.includes("Timeline"));
  const blocked=rows.filter(m=>milestoneStage(data,m,today)==="Blocked");
  return <>
    {!!blocked.length && <div className="flex flex-wrap gap-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
      <b>Needs attention · {blocked.length}</b>
      {blocked.slice(0,4).map(m=><button key={m.id} className="underline truncate max-w-48" onClick={()=>open(m.id,"Overview")}>{milestoneCode(m)} {m.title}</button>)}
    </div>}
    {visible.length>1 && <div aria-label="Milestone sequence" className="sticky top-0 z-10 rounded-xl overflow-x-auto flex bg-white border border-slate-200 px-2">
      {visible.map((m,i)=>{
        const state=milestoneStage(data,m,today);
        const tone=m.done?"bg-emerald-600":state==="Blocked" || m.due && m.due<today?"border-2 border-rose-600":state==="Upcoming"?"border-2 border-slate-300":"bg-blue-600 motion-safe:animate-pulse";
        return <button className="flex items-center gap-2 whitespace-nowrap text-xs font-medium text-slate-700 py-3 px-2 hover:bg-blue-50" key={m.id}
          title={m.title+" · "+state} aria-label={milestoneCode(m)+" "+m.title+" "+state} onClick={()=>open(m.id)}>
          {i>0 && <span className="h-px w-5 bg-slate-200"/>}<span className={"size-3 rounded-full "+tone}/>{milestoneCode(m)}
        </button>;
      })}
    </div>}
  </>;
}

export function Groups({data,rows,open,bump}:{bump:(m:Milestone)=>void}&View){
  const groups=new Map<string,Milestone[]>();
  for(const m of rows){
    const key=m.category||"General";
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(m);
  }
  const today=businessDate();
  const total=data.project.milestones.reduce((sum,m)=>sum+(m.weight||1),0);
  return <div className="space-y-3">
    {[...groups].map(([phase,items])=>{
      const done=items.filter(m=>m.done).length;
      return <details key={phase} open={done!==items.length} className="rounded-xl bg-white border border-slate-200">
        <summary className="cursor-pointer px-4 py-3 font-semibold text-sm">{phase} <span className="ml-2 text-xs text-slate-500">{done}/{items.length} complete</span></summary>
        {items.map(m=>{
          const late=m.due && !m.done && m.due<today?Math.round((Date.parse(today)-Date.parse(m.due))/86400000):0;
          const state=milestoneStage(data,m,today);
          const next=nextStep(data,m);
          const owner=data.people.find(a=>a.positionId && a.positionId===m.lead);
          const note=data.comments.filter(c=>c.milestone===m.id && !c.parentId && c.message && !c.guest).sort((a,b)=>b.at.localeCompare(a.at))[0];
          const progress=m.done?100:next?workSummary(data,m).work.progress:undefined;
          return <div key={m.id} className="group flex flex-wrap gap-2 items-center border-t border-slate-100 px-4 py-3 text-sm hover:bg-slate-50">
            <button className="grid flex-1 min-w-[min(100%,24rem)] grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr] text-left items-center gap-3" onClick={()=>open(m.id)}>
              <span className="min-w-0 col-span-2 lg:col-span-1">
                <span className="text-xs text-slate-500">{milestoneCode(m)} · {Number((100*(m.weight||1)/total).toFixed(1))}% weight
                  {m.priority && m.priority!=="Standard" && <b className="ml-2 text-amber-800">{m.priority}</b>}</span>
                <strong className="block break-words text-slate-900">{m.title}</strong>
                {note && <span className="block text-xs text-slate-500 truncate mt-1">{note.author} · {note.message}</span>}
              </span>
              <span className="truncate text-slate-600">{owner?<PersonName id={owner.id} name={owner.name}/>:"Project management"}</span>
              <span className={late?"text-rose-700":"text-slate-600"}>
                {m.originalDue && m.due>m.originalDue && <del className="block text-xs text-slate-400">{dates(m.originalDue)}</del>}
                {dates(m.due)}{late>0 && <span className="block text-xs font-semibold">{late}d overdue</span>}
              </span>
              <span className={"text-xs font-semibold "+(m.done?"text-emerald-700":state==="Blocked"?"text-rose-700":"text-blue-700")}>
                {state}{progress!==undefined && !m.done && " · "+progress+"%"}
                {progress!==undefined && <span className="mt-1.5 block rounded-full bg-slate-100 h-1"><span className="block bg-current h-full rounded-full" style={{width:progress+"%"}}/></span>}
              </span>
            </button>
            <div className="flex lg:w-36 gap-2 justify-end text-blue-700 text-xs font-medium lg:opacity-70 group-hover:opacity-100 focus-within:opacity-100">
              {(data.rights.edit||data.rights.canChange) && !m.done && !m.inReview && m.due && <button className="p-1 shrink-0" title="Move due date by seven days" onClick={()=>bump(m)}>+7d</button>}
              {next && <button className="text-right" onClick={()=>open(m.id,next.panel,next.task)}>{next.label} →</button>}
            </div>
          </div>;
        })}
      </details>;
    })}
  </div>;
}

export function Feed({data,rows,open}:View){
  const events=rows.filter(m=>!m.hiddenSections?.includes("History") && (!data.workstreams||data.workstreams.includes(m.id))).flatMap(m=>{
    const list=(data.milestoneActivity||[]).filter(e=>e.milestoneId===m.id).map(e=>({...e,m}));
    if(m.createdAt && !list.some(e=>e.description.startsWith("Created milestone")))list.push({m,milestoneId:m.id,at:m.createdAt,actor:m.createdBy||"",description:"Created milestone"});
    for(const c of data.comments.filter(c=>c.milestone===m.id && !c.guest))list.push({m,milestoneId:m.id,at:c.at,actorId:c.authorId,actor:c.author,description:c.message||"Added files"});
    for(const post of data.posts.filter(post=>post.milestone===m.id))list.push({m,milestoneId:m.id,at:post.at,actorId:post.authorId,actor:post.author,description:"Posted "+post.title});
    for(const d of data.decisions.filter(d=>d.kind==="milestone" && d.target===m.id)){
      if(!list.some(e=>e.description.startsWith("Submitted ") && Math.abs(Date.parse(e.at)-Date.parse(d.at))<5000))
        list.push({m,milestoneId:m.id,at:d.at,actorId:d.requester,actor:d.requestedBy,description:"Requested completion"});
      if(d.decidedAt && !list.some(e=>e.description.includes(d.state) && Math.abs(Date.parse(e.at)-Date.parse(d.decidedAt!))<5000))
        list.push({m,milestoneId:m.id,at:d.decidedAt,actor:d.decidedBy||"",description:d.state});
    }
    if(m.finishedAt && !list.some(e=>e.description.includes("Approved")))list.push({m,milestoneId:m.id,at:m.finishedAt,actor:m.signedBy||"",description:"Milestone completed"});
    return list;
  }).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  return <ol className="divide-y rounded-xl border bg-white px-4 text-sm">
    {!events.length && <li className="py-4 text-slate-500">No activity yet.</li>}
    {events.map((e,i)=><li key={i} className="py-3 break-words">
      <button className="font-semibold text-blue-700" onClick={()=>open(e.m.id,"History")}>{milestoneCode(e.m)} · {e.m.title}</button>
      <p>{e.description}</p><p className="text-xs text-slate-500 mt-1">{e.actor && <PersonName id={e.actorId} name={e.actor}/>} · {new Date(e.at).toLocaleString()}</p>
    </li>)}
  </ol>;
}
