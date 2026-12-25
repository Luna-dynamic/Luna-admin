"use client";

import { useEffect, useState, Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import ProjectFinance from "@/components/projects/ProjectFinance";
import { ArrowLeft, Plus, Upload, Download, Pencil } from "lucide-react";
import { businessDate, type Project, type ProjectDoc, type ProjectTask, type Activity, type Member, statuses } from "@/lib/projects";
import { Badge, Progress, ProjectAvatar, ProjectForm, TaskForm, request, field, panel, dates, mainButton, plainButton } from "@/components/projects/ProjectForms";

const tabs = ["Overview", "Milestones", "Tasks", "Expenditure", "Members", "Documents", "Activity History"];
type Detail = { project: Project & { activity: Activity[] }; people: Member[]; tasks: ProjectTask[];
  documents: ProjectDoc[]; admin: boolean; userId: string; selected?: string };

export default function ProjectPage() {
  return <Suspense fallback={<p>Opening project...</p>}><Details/></Suspense>;
}

function Details() {
  const id = useParams().id as string;
  const search = useSearchParams();
  const tab = tabs.find(t => t === search.get("tab")) || tabs[0];
  const [data, setData] = useState<Detail>();
  const [drawer, setDrawer] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => request("?id=" + id).then(setData).catch(e => setMessage(e.message));
  useEffect(() => { setData(undefined); void load(); }, [id]);
  const refresh = () => { setDrawer(""); void load(); };
  async function save(path: string, payload: object | FormData, method = "POST") {
    setBusy(true);
    setMessage("");
    try { await request(path, payload, method); await load(); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  if (!data) return <div className={panel}>{message || "Loading project..."}</div>;
  const { project: p, people, admin, tasks, documents, userId } = data;
  const members = people.filter(person => p.memberPositions && person.positionId ? p.memberPositions.includes(person.positionId) : p.members.includes(person.id));
  const name = (id: string) => people.find(person => person.id === id)?.name || "Unavailable";
  const open = !["Archived", "Completed"].includes(p.status);
  const manage = p.managed && open;
  const change = (values: Partial<Project>) => save("", { ...p, ...values });
  const documentPath = "/documents?project=" + p.id;
  return <main className="max-w-6xl mx-auto space-y-5 text-slate-900">
    <Link href="/dashboard/projects" className="flex gap-2 items-center text-sm text-slate-600"><ArrowLeft size={18}/>Pathways / Projects</Link>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-3 items-center min-w-0"><ProjectAvatar project={p}/><div className="min-w-0"><p className="text-sm text-slate-500">{p.category}</p><h1 className="text-3xl font-bold break-words">{p.name}</h1></div></div>
      <div className="flex flex-wrap gap-2 items-center">
        {p.managed && (admin || p.status !== "Archived") ? <select aria-label="Project status" disabled={busy} value={p.status}
          className={field + " !w-auto"} onChange={e => change({ status: e.target.value as Project["status"] })}>
          {statuses.filter(s => admin || s !== "Archived").map(s => <option key={s}>{s}</option>)}
        </select> : <Badge status={p.status}/>}
        {p.managed && (admin || open) && <button className={plainButton} onClick={() => setDrawer("project")}><Pencil size={16}/>Edit project</button>}
      </div>
    </header>
    <nav className="flex overflow-x-auto gap-4 border-b border-slate-200" aria-label="Project sections">
      {tabs.map(t => <Link key={t} href={"?tab=" + encodeURIComponent(t)} aria-current={t === tab ? "page" : undefined}
        className={"px-2 py-3 text-sm whitespace-nowrap font-medium border-b-2 " + (tab === t ? "border-orange-600 text-orange-700" : "border-transparent text-slate-600 hover:text-orange-700")}>{t}</Link>)}
    </nav>
    {message && <div className="p-4 bg-orange-50 rounded-lg" role="alert">{message}</div>}
    {tab === "Overview" && <div className="grid lg:grid-cols-3 gap-4">
      <div className={panel + " lg:col-span-2 space-y-4"}>
        <h2 className="text-lg font-semibold">Project summary</h2>
        <p className="whitespace-pre-wrap text-slate-600">{p.description || "No description yet."}</p>
        <h2 className="text-lg font-semibold">Objectives</h2>
        <p className="whitespace-pre-wrap text-slate-600">{p.objectives || "No objectives yet."}</p>
      </div>
      <div className={panel + " space-y-4"}>
        <div className="flex items-center justify-between"><h2 className="font-semibold">Progress</h2><Badge status={p.status}/></div>
        <Progress value={p.progress}/>
        <dl className="text-sm space-y-3">
          {[
            ["Owner", name(p.owner)], ["Start", dates(p.start)], ["Target", dates(p.end)], ["Last updated", dates(p.updatedAt)],
            ["Milestones", p.milestones.filter(m => m.done).length + " / " + p.milestones.length],
            ["Tasks completed", tasks.filter(t => t.status === "completed").length + " / " + tasks.length],
            ["Members", p.members.length],
          ].map(([key, value]) => <div key={key} className="flex justify-between gap-2"><dt className="text-slate-500">{key}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
    </div>}
    {tab === "Milestones" && <section className={panel + " space-y-4"}>
      <div className="flex items-center justify-between"><h2 className="font-semibold">Milestones</h2>
        {manage && <button className={plainButton} onClick={() => setDrawer("project")}>Manage milestones</button>}
      </div>
      <Progress value={p.progress}/>
      {!p.milestones.length && <p>No milestones yet.</p>}
      {p.milestones.map(m => <label key={m.id} className="flex gap-3 items-center border-t pt-3">
        <input type="checkbox" checked={m.done} disabled={!manage || busy}
          onChange={e => change({ milestones: p.milestones.map(old => old.id === m.id ? { ...old, done: e.target.checked } : old) })}/>
        <span className="flex-1">{m.title}</span><span className="text-sm text-slate-500">{!m.done && m.due && m.due < businessDate() && <strong className="text-red-700">Overdue · </strong>}{dates(m.due)}</span>
      </label>)}
    </section>}
    {tab === "Tasks" && <section className={panel + " space-y-4"}>
      <div className="flex justify-between items-center"><h2 className="font-semibold">Project tasks</h2>
        {manage && <button className={mainButton} onClick={() => setDrawer("task")}><Plus size={16}/>New task</button>}
      </div>
      {!tasks.length && <p>No tasks assigned to this project.</p>}
      {tasks.map(t => <div key={t._id} className="flex flex-wrap gap-3 items-center border-t pt-4">
        <div className="flex-1 min-w-48">
          <h3 className="font-semibold">{t.title}</h3><p className="whitespace-pre-wrap text-sm">{t.description}</p>
          <p className="text-sm text-slate-500 mt-2">{t.assignedTo.name} / {t.priority} / {t.dueDate && new Date(t.dueDate) < new Date() && ["pending", "in_progress"].includes(t.status) && <strong className="text-red-700">Overdue · </strong>}Due {dates(t.dueDate || "")}</p>
        </div>
        {manage || (open && t.assignedTo.userId === userId && (!t.positionId || t.positionId === data.selected) && ["pending", "in_progress"].includes(t.status)) ?
          <select aria-label={"Status of " + t.title} className={field + " !w-auto"} disabled={busy} value={t.status}
            onChange={e => save("/tasks", { task: t._id, project: p.id, status: e.target.value }, "PUT")}>
            {["pending", "in_progress", "completed", "cancelled"].filter(s => manage || s === t.status || ["in_progress", "completed"].includes(s))
              .map(s => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </select> : <span className="capitalize">{t.status.replace("_", " ")}</span>}
      </div>)}
    </section>}
    {tab === "Expenditure" && <ProjectFinance project={p} />}
    {tab === "Members" && <section className={panel + " space-y-4"}>
      <div className="flex justify-between items-center"><h2 className="font-semibold">{members.length} members</h2>
        {admin && <button className={plainButton} onClick={() => setDrawer("project")}>Manage members</button>}
      </div>
      {members.map(m => <div key={m.positionId || m.id} className="flex justify-between gap-2 border-t pt-3">
        <span>{m.name} {m.title} <span className="text-sm text-slate-500">{m.pfNumber}</span></span>
        <span className="font-medium">{(p.ownerPosition ? m.positionId === p.ownerPosition : m.id === p.owner) ? "Owner" : "Member"}</span>
      </div>)}
    </section>}
    {tab === "Documents" && <section className={panel + " space-y-4"}>
      <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">Documents</h2>
        {open && <label className={plainButton + " cursor-pointer"}><Upload size={16}/>Upload file
          <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" disabled={busy} onChange={e => {
            const file = e.target.files?.[0];
            if (file) { const form = new FormData(); form.set("file", file); void save(documentPath, form); }
            e.target.value = "";
          }}/>
        </label>}
      </div>
      {!documents.length && <p>No uploaded documents.</p>}
      {documents.map(d => <a key={d.id} className="flex items-center justify-between gap-3 border-t pt-3 hover:text-orange-700" href={"/api/projects" + documentPath + "&id=" + d.id}>
        <div className="min-w-0"><p className="font-medium break-words">{d.name}</p><p className="text-sm text-slate-500">{d.uploadedBy} / {dates(d.date)} / {Math.ceil(d.size / 1024)} KB</p></div><Download size={18}/>
      </a>)}
    </section>}
    {tab === "Activity History" && <section className={panel + " space-y-4"}>
      {p.activity.slice().reverse().map((a, i) => <div key={i} className="border-b pb-3"><p className="font-medium">{a.description}</p>
        <p className="text-sm text-slate-500">{a.actor} / {new Date(a.at).toLocaleString()}</p></div>)}
    </section>}
    {drawer === "project" && <ProjectForm project={p} people={people} admin={admin} close={() => setDrawer("")} saved={refresh}/>}
    {drawer === "task" && <TaskForm project={p.id} people={members} close={() => setDrawer("")} saved={refresh}/>}
  </main>;
}
