"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { WorkNavigation } from "@/components/admin/WorkNavigation";
import { request, panel, field, dates, plainButton } from "@/components/projects/ProjectForms";
import type { Portfolio } from "@/lib/projects";

export default function ProjectManagement() {
  const {user} = useAuth();
  const [data,setData] = useState<Portfolio>();
  const [error,setError] = useState("");
  const [filter,setFilter] = useState("");
  const [query,setQuery] = useState("");
  const [refresh,setRefresh] = useState(0);
  useEffect(()=>{
    let active = true;
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const result: Portfolio = await request("");
        if (active) { setData(result); setError(""); }
      } catch (e) {
        if (active) { setData(undefined); setError((e as Error).message); }
      } finally { loading = false; }
    }
    setData(undefined);
    void load();
    const timer = window.setInterval(load,30000);
    document.addEventListener("visibilitychange",load);
    return ()=>{ active=false; clearInterval(timer); document.removeEventListener("visibilitychange",load); };
  },[user?.access?.selected,refresh]);
  const all = data?.management || [];
  const groups = [
    { name:"For my review", rows:all.filter(d=>d.canDecide) },
    { name:"My submissions", rows:all.filter(d=>d.state==="Pending" && d.mine) },
    { name:"All pending", rows:all.filter(d=>d.state==="Pending") },
    { name:"History", rows:all.filter(d=>d.state!=="Pending") },
  ];
  const group = groups.find(g=>g.name===filter) || groups.find(g=>g.rows.length) || groups[0];
  const match = (s:string)=>s.toLowerCase().includes(query.trim().toLowerCase());
  const rows = group.rows.filter(d=>match([d.name,d.title,d.requestedBy,d.state,d.decidedBy].join(" ")))
    .sort((a,b)=> group.name==="History" ? Date.parse(b.decidedAt || b.at)-Date.parse(a.decidedAt || a.at) : Date.parse(a.at)-Date.parse(b.at));
  const projects = data?.projects.filter(p=>!p.sharedView && (p.managed || p.members.includes(user?.id || "") || all.some(d=>d.project===p.id)) && match(p.name)) || [];
  return <main className="max-w-6xl mx-auto space-y-5 text-blue-950">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">Project Management</h1>
      <button className={plainButton} onClick={()=>setRefresh(v=>v+1)}>Refresh</button>
    </div>
    <WorkNavigation user={user} active="projectManagement"/>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Loading milestone requests…</p>}
    {data && (data.rights.tier===5 ? <p>Project management is unavailable for shared access.</p> : <>
      <p className="text-sm">Active position · {data.rights.role}. Review milestone evidence or track submissions across your projects. Standard sign-off requires another reviewer. Eligible admins can override their own requests under My submissions.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {groups.map(g=><button key={g.name} aria-pressed={group===g} onClick={()=>setFilter(g.name)}
          className={panel+" text-left "+(group===g?"ring-2 ring-blue-600":"")}>
          <span className="block text-sm">{g.name}</span><b className="text-2xl">{g.rows.length}</b>
        </button>)}
      </div>
      <section className={panel+" space-y-4"}>
        <h2 className="font-semibold">{group.name}</h2>
        <input className={field} type="search" aria-label="Search milestone requests" placeholder="Search projects, milestones or people"
          value={query} onChange={e=>setQuery(e.target.value)}/>
        {!rows.length && <p>{query ? "No matching requests." : "No requests in this view."}</p>}
        {rows.map(d=><Link key={d.id} className="border-t pt-4 flex items-center justify-between gap-3 flex-wrap hover:text-blue-700"
          href={"/dashboard/projects/"+d.project+"?tab=Management&decision="+d.id}>
          <div className="min-w-0 break-words"><p className="text-sm text-slate-600">{d.name}</p>
            <b>{d.title}</b><p className="text-sm">{d.requestedBy} · {dates(d.at)}{d.decidedBy && " · "+d.state+" by "+d.decidedBy}</p></div>
          <span className={plainButton}>{d.canDecide?"Review evidence":d.state!=="Pending"?d.state:d.paused?"Paused":"Track request"} →</span>
        </Link>)}
      </section>
      <section className={panel+" space-y-3"}>
        <h2 className="font-semibold">Projects and reviewers</h2>
        {!projects.length && <p className="text-sm">No matching projects for the active position.</p>}
        {projects.map(p=>
          <Link key={p.id} className="block text-sm text-blue-700 hover:underline" href={"/dashboard/projects/"+p.id+"?tab=Management"}>{p.name} · View managers →</Link>)}
      </section>
    </>)}
  </main>;
}
