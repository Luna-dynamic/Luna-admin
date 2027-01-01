"use client";
import { PersonName } from "@/components/projects/PersonName";

import { WorkNavigation } from "@/components/admin/WorkNavigation";
import { useAuth } from "@/context/AuthContext";
import { useState, useEffect } from "react";
import Link from "next/link";
import { Plus, Search, Users, CalendarDays, FolderKanban, CircleCheck, Clock3, Activity, ArrowUpRight } from "lucide-react";
import ProjectLogo from "@/components/projects/ProjectLogo";
import { HealthBar, Rollup } from "@/components/projects/PortfolioMetrics";
import { businessDate, isLate, statuses, type Project, type Portfolio } from "@/lib/projects";
import { Badge, Progress, ProjectAvatar, ProjectForm, TaskForm, request, field, panel, dates, mainButton, plainButton } from "@/components/projects/ProjectForms";

export default function ProjectsPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Portfolio>();
  const [drawer, setDrawer] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("updated");
  const [message, setMessage] = useState("");
  useEffect(() => { request("").then(setData).catch(error => setMessage(error.message)); }, []);
  const projects = data?.projects ?? [];
  const external = data?.rights.tier === 5;
  const owner = (p: Project) => external || p.sharedView ? "" : p.ownerName || "Owner needs reassignment";
  const cards = [
    { label: "Overdue", value: "Overdue", icon: Clock3 },
    { label: "Total projects", value: "", icon: FolderKanban },
    { label: "Active projects", value: "Active", icon: Activity },

    { label: "Completed", value: "Completed", icon: CircleCheck },
  ];
  const filtered = projects.filter(p => (!status || (status === "Overdue" ? isLate(p) : p.status === status)) && (!category || p.category === category) &&
    [p.name, p.description, p.category, owner(p)].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "progress" ? b.progress - a.progress :
      sort === "end" ? (a.end || "9999").localeCompare(b.end || "9999") : b.updatedAt.localeCompare(a.updatedAt));

  return <main className="max-w-7xl mx-auto space-y-6 text-blue-950">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-3xl font-bold tracking-tight text-blue-950">Pathways / Projects</h1>
        {data && <p className="text-sm text-slate-600">{external ? "Shared projects" : "Portfolio command center"} · {data.rights.role}</p>}
      </div>
      {data?.admin && <div className="flex flex-wrap gap-2">
        <button className={plainButton} onClick={() => setDrawer("task")}><Plus size={18}/>Standalone task</button>
        <button className={mainButton} onClick={() => setDrawer("project")}><Plus size={18}/>Create New Project</button>
      </div>}
    </div>
    <WorkNavigation user={user} active="projects"/>
    {message && <p role="status" className="bg-blue-50 rounded-lg px-4 py-3">{message}</p>}
    {data && <>
      {!external && !!data.management?.some(d => d.state === "Pending") &&
        <Link className={panel+" flex flex-wrap items-center justify-between gap-2"} href="/dashboard/projects/management">
          <strong>Project Management</strong>
          <span>{data.management.filter(d => d.canDecide).length} awaiting your review · {data.management.filter(d => d.mine && d.state === "Pending").length} submitted by you →</span>
        </Link>}
      <Rollup data={data}/>
      {!external && <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {cards.map(({ label, value, icon: Icon }) => <button key={label} aria-pressed={status === value} onClick={() => setStatus(status === value ? "" : value)}
          className={panel + " text-left hover:border-blue-400 transition-colors " + (status === value ? "ring-1 ring-blue-400" : "")}>
          <div className="flex justify-between gap-2 text-slate-600 text-sm"><span>{label}</span><Icon size={18}/></div>
          <div className="text-3xl font-bold mt-3">{projects.filter(p => !value || (value === "Overdue" ? isLate(p) : p.status === value)).length}</div>
        </button>)}
      </section>}
      <section className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <label className="relative xl:col-span-2"><Search size={18} className="absolute left-3 top-3 text-slate-400"/>
          <input type="search" aria-label="Search projects" className={field + " pl-10"} placeholder={external ? "Search shared projects" : "Search projects or owners"} value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
        <select className={field} aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option><option>Overdue</option>{statuses.map(s => <option key={s}>{s}</option>)}
        </select>
        {!external && <select className={field} aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">All categories</option>{[...new Set(projects.map(p => p.category).filter(Boolean))].sort().map(c => <option key={c}>{c}</option>)}
        </select>}
        <select className={field} aria-label="Sort projects" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="updated">Last updated</option><option value="name">Name A-Z</option>
          <option value="progress">Highest progress</option><option value="end">Completion date</option>
        </select>
      </section>
      {!filtered.length && <p className={panel}>{projects.length ? "No projects match these filters." : "No projects yet."}</p>}
      <div className="grid lg:grid-cols-2 2xl:grid-cols-3 gap-4">
        {filtered.map(p => <Link key={p.id} href={"/dashboard/projects/" + p.id}
          className={panel + " flex flex-col gap-4 hover:shadow-md hover:border-blue-300 transition-all border-t-4 border-t-blue-600"}>
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 break-words text-xs uppercase text-slate-500 font-medium">
              {p.sharedView ? "Shared project" : p.category || "Uncategorized"}
            </span>
            <ProjectLogo name={p.name} className="w-[30%] min-w-20 max-w-36 -my-2"/>
            <Badge status={p.status}/>
          </div>
          <div className="flex items-start gap-3 flex-1">
            <ProjectAvatar project={p}/>
            <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-xl flex justify-between gap-2"><span className="break-words min-w-0">{p.name}</span><ArrowUpRight size={18} className="shrink-0 text-slate-400"/></h2>
            <p className="text-sm text-slate-600 line-clamp-2 mt-2">{p.description}</p>
            </div>
          </div>
          {!p.sharedView && <div className="flex flex-wrap gap-3 justify-between text-sm"><span>{owner(p) && p.ownerName ? <PersonName id={p.owner} name={p.ownerName}/> : owner(p)}</span><span className="flex gap-1 items-center"><Users size={16}/>{p.members.length} members</span></div>}
          <HealthBar project={p}/>
          <Progress value={p.progress}/>
          <p className="text-sm">{p.milestones.filter(m => m.done).length} of {p.milestones.length} milestones complete
            {p.milestones.some(m => !m.done && m.due && m.due < businessDate()) && <strong className="text-red-700"> · Overdue</strong>}
          </p>
          <div className="border-t border-blue-100 pt-3 text-sm text-slate-600 space-y-2">
            {!p.sharedView && <p className="flex gap-2 items-center"><CalendarDays size={15}/>{dates(p.start)} to {dates(p.end)}</p>}
            <p className="text-xs text-slate-500">Updated {dates(p.updatedAt)}</p>
          </div>
        </Link>)}
      </div>
      {drawer === "project" && <ProjectForm admin people={data.people} close={() => setDrawer("")} saved={id => window.location.assign("/dashboard/projects/" + id)}/>}
      {drawer === "task" && <TaskForm people={data.people} close={() => setDrawer("")} saved={() => { setDrawer(""); setMessage("Standalone task created. The member can open it under My tasks."); }}/>}
    </>}
  </main>;
}
