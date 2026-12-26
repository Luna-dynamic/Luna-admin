"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClipboardList, Download } from "lucide-react";
import { rights, type Assignment, type Right } from "@/lib/access";
import { WorkNavigation, workLabel } from "@/components/admin/WorkNavigation";
import { ProjectAvatar } from "@/components/projects/ProjectForms";
import { useAuth } from "@/context/AuthContext";

type Team = Assignment & { rights: Right[] };
type Task = { _id: string; positionId?: string; title: string; description: string; status: string; department?: string;
  project?: string; assignedTo: { name: string; userId: string }; assignedBy: { name: string }; reviewedBy?: string;
  dueDate?: string; priority: string; comments: { userName: string; message: string; createdAt: string }[] };
type RecordRow = { _id: string; title: string; description: string; type: string; amount: number;
  hasReceipt?: boolean; status: string; submittedBy: string; project: string; documentNumber: string; assignedTo?: string; currency: string };
type Work = { rank?: string; unread: number; decisions: number; openTasks: number; overdue: number; projects: { _id: string; name: string; avatar?: string; status: string }[]; personal: boolean; id: string; name: string; full: boolean; teams: Team[]; tasks: Task[]; records: RecordRow[];
  people: { id: string; name: string; teams: number[] }[] };
const input = "border border-gray-300 rounded-lg px-3 py-2 w-full bg-white text-sm";
const button = "text-orange-700 font-semibold text-sm hover:underline disabled:opacity-50";
const panel = "p-5 rounded-xl border border-gray-200 bg-white space-y-4";

function exportRecords(rows: RecordRow[]) {
  const escape = (value: string | number) => {
    const text = String(value ?? "");
    return '"' + (/^\s*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
  };
  const csv = [["Number", "Title", "Amount", "Currency", "Status"],
    ...rows.map(r => [r.documentNumber, r.title, r.amount, r.currency, r.status])]
    .map(row => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "financial-records.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function Workspace() {
  return <Suspense fallback={<p>Opening workspace...</p>}><WorkspaceContent /></Suspense>;
}

function WorkspaceContent() {
  const query = useSearchParams();
  const area = query.get("area") || "overview";
  const item = query.get("item");
  const { user, loading } = useAuth();
  const showTeam = area === "tasks" && query.get("team") === "true" && user?.navigation?.review === true;
  const [work, setWork] = useState<Work>();
  const [choice, setChoice] = useState<number>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const [taskSearch, setTaskSearch] = useState("");
  const [taskFilter, setTaskFilter] = useState("open");
  const [assigning, setAssigning] = useState(false);
  const [logging, setLogging] = useState(false);


  async function load() {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    const result = await response.json();
    if (response.status === 401) { window.location.replace("/auth?auth=login"); return; }
    if (!response.ok) throw new Error(result.message);
    setWork(result);
  }
  useEffect(() => { load().catch(e => setMessage(e.message)); }, []);
  useEffect(() => {
    setChoice(showTeam ? 0 : undefined);

    setAssigning(false);
    setLogging(false);
    setMessage("");
  }, [area, item, showTeam]);
  const financeArea = area === "export";
  const taskArea = ["tasks", "assign", "review"].includes(area);
  const choices = work?.teams.map((team, index) => ({ team, index })).filter(({ team }) => {
    if (financeArea && !user?.access && team.department !== "Finance & Accounts") return false;
    if (area === "approvals") return team.rights.includes("approve");
    if (area === "export") return team.rights.includes("export");
    if (area === "review" || area === "assign") return team.rights.includes(area);
    return true;
  }) ?? [];
  const linkedTask = work?.tasks.find(t => t._id === item);
  const linkedIndex = user?.access ? 0 : linkedTask ? work?.teams.findIndex(t => t.department === linkedTask.department && t.project === linkedTask.project) : undefined;
  const selected = choice ?? linkedIndex ?? (area === "tasks" && !user?.access ? -1 : choices[0]?.index ?? -1);
  const team = work?.teams[selected];
  const project = work?.projects.find(p => p._id === team?.project);

  const permitted = area === "overview" || !!user?.navigation?.[area as keyof typeof user.navigation];
  const can = (key: Right) => !!team?.rights.includes(key);
  const isMine = (t: Task) => t.assignedTo.userId === work?.id && (!t.positionId || t.positionId === user?.access?.selected);
  const late = (t: Task) => !!t.dueDate && new Date(t.dueDate) < new Date() && ["pending", "in_progress"].includes(t.status);
  const tasks = work?.tasks.filter(t => {
    if (item) return t._id === item;
    if (!t.title.toLowerCase().includes(taskSearch.trim().toLowerCase())) return false;
    if (area !== "review" && taskFilter === "open" && !["pending", "in_progress"].includes(t.status)) return false;
    if (area !== "review" && taskFilter === "overdue" && !late(t)) return false;
    if (area !== "review" && taskFilter === "completed" && t.status !== "completed") return false;
    if (area === "review" && (t.status !== "completed" || t.reviewedBy || t.assignedTo.userId === work.id)) return false;
    if (area === "tasks" && choice === undefined) return isMine(t);
    return !!user?.access || (t.department === team?.department && t.project === team?.project);
  }) ?? [];
  const records = work?.records ?? [];
  const titles: Record<string, string> = {
    payments: "Record payments", relations: "Partners and subscribers",
    overview: "My workspace", tasks: "My tasks", assign: "Assign tasks", review: "Task reviews",
    claims: "Expense claims", invoices: "Invoices", approvals: "Expense approvals", export: "Financial exports",
  };
  const people = work?.people.filter(p => p.teams.includes(selected)) ?? [];
  async function save(action: string, payload: object) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/workspace", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, department: team?.department, project: team?.project, ...payload }),
      });
      const result = await response.json();
      if (response.status === 401) { window.location.replace("/auth?auth=login"); return; }
      setMessage(result.message);
      if (response.ok) {

        setAssigning(false);
    setLogging(false);
        await load();
        return true;
      }
    } catch { setMessage("Connection interrupted. Refresh to check the latest changes."); }
    finally { setBusy(false); }
    return false;
  }
  const select = (index: number) => {
    setChoice(index);

    setAssigning(false);
    setLogging(false);
    setMessage("");
  };
  function taskContext(task: Task) {
    if (user?.access) return { id: task._id, department: work?.teams[0].department, project: "" };
    return { id: task._id, department: task.department, project: task.project };
  }
  const taskRights = (task: Task) => user?.access ? work?.teams[0]?.rights : work?.teams.find(a => a.department === task.department && a.project === task.project)?.rights;
  if (loading || (!work && !message)) return <p>Opening workspace...</p>;
  if (["invoices", "claims", "approvals", "payments"].includes(area) && permitted) {
    const path = area === "claims" ? "claims" : area === "invoices" ? "invoices" : "approval";
    return <Link href={"/dashboard/expenditure/" + path} className={button}>Open {titles[area]}</Link>;
  }
  return (
    <main className="max-w-5xl mx-auto space-y-5 text-gray-900">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-bold">{showTeam && choice !== undefined ? "Team tasks" : titles[area] || "My workspace"}</h1>
        {user?.canManageStaff && <Link href="/dashboard/access" className={button}>Staff & Access</Link>}
      </header>
      {taskArea && permitted && <WorkNavigation user={user} active={area}/>}
      {message && <p role="status" className="bg-orange-50 rounded-lg p-3">{message}</p>}
      {area !== "overview" && <Link className={button} href="/dashboard/workspace">Back to workspace</Link>}
      {work && !permitted && <p className={panel}>This area is outside your current access.</p>}
      {work && permitted && <>
        {area === "overview" && <section className={panel}>
          <div className="flex flex-wrap justify-between gap-3">
            <div><h2 className="text-lg font-semibold">Welcome, {work.name}</h2>
              {team && <p className="text-sm text-gray-500">{team.position} · {team.department}</p>}
            </div>
            <Link href="/dashboard/notifications" className="text-orange-700">{work.unread} unread notifications</Link>
          </div>
          <div className="border rounded-xl p-4 space-y-3">
            <h3 className="font-semibold text-orange-700">{workLabel}</h3>
            <WorkNavigation user={user} counts={{ projects: work.projects.length, openTasks: work.openTasks, overdue: work.overdue }}/>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.entries(user?.navigation ?? {}).filter(([key, enabled]) => enabled && !["tasks", "assign", "review"].includes(key)).map(([key]) =>
              <Link key={key} href={key === "invoices" || key === "claims" ? "/dashboard/expenditure/" + key : key === "approvals" || key === "payments" ? "/dashboard/expenditure/approval" : key === "relations" ? "/dashboard/partners" : "/dashboard/workspace?area=" + key} className="rounded-lg border border-gray-200 p-4 hover:bg-orange-50">
                <span className="font-semibold text-orange-700">{titles[key]}</span>
                {key === "claims" && <p className="text-sm text-gray-500">Create and track claims</p>}
                {key === "approvals" && <p className="text-sm text-gray-500">Review eligible transactions</p>}
                {key === "relations" && <p className="text-sm text-gray-500">Applications and follow-ups</p>}
              </Link>)}
            {user?.access && <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/dashboard/organization">Company structure {work.decisions > 0 && <span className="text-orange-700">· {work.decisions} to review</span>}</Link>}
            <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/dashboard/expenditure">Expenditure</Link>
            <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/dashboard/notifications">Notifications · {work.unread}</Link>
            <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/profile">My profile</Link>
          </div>
        </section>}
        {!item && <nav className="flex flex-wrap gap-2" aria-label="Assignments">
          {area === "tasks" && <button className={button} aria-pressed={choice === undefined} onClick={() => setChoice(undefined)}>All my tasks</button>}
          {choices.map(({ team: a, index: i }) => {
            const item = work.projects.find(p => p._id === a.project);
            return <button key={i} onClick={() => select(i)} aria-pressed={i === selected}
            className={i === selected ? "bg-orange-600 text-white rounded-lg px-4 py-2" : "bg-white border rounded-lg px-4 py-2"}>
            <span className="inline-flex items-center gap-2">{item && <ProjectAvatar project={item} compact/>}
              {a.department}{a.project && " / " + (item?.name || "Unavailable")}
            </span>
          </button>;
          })}
          {area === "tasks" && work.tasks.some(t => !t.department) && <button className="bg-white border rounded-lg px-4 py-2" onClick={() => select(-1)}>Other assigned tasks</button>}
        </nav>}
        {team && <div className={panel}>
          <h2 className="font-semibold text-lg">{team.position} · {work.rank || team.level}{team.lead && " · Project Lead"}</h2>
          <p className="text-sm text-gray-600">{team.scope === "assigned" ? "Own and assigned records" : "Team records"}{team.expires && " · Until " + team.expires}</p>
          <p className="text-sm text-gray-600">{team.rights.map(key => rights[key]).join(" · ") || "View only"}</p>
        </div>}
        {area === "overview" && !team && !tasks.length && <div className={panel}>
          <p>Your department and project assignments will appear here when granted.</p>
          {work.full && <Link href="/dashboard" className="ml-4 text-orange-700">Dashboard</Link>}
        </div>}
        {work.projects.length > 0 && (area === "tasks" || area === "overview") && <section className={panel}>
          <h2 className="font-semibold mb-3">Project milestones</h2>
          <div className="flex flex-wrap gap-3">{work.projects.map(p => <Link key={p._id} href={"/dashboard/projects/" + p._id + "?tab=Milestones"} className={button + " inline-flex items-center gap-2"}><ProjectAvatar project={p} compact/>{p.name}</Link>)}</div>
        </section>}
        {team?.project && <p className={panel}>{project ? <Link href={"/dashboard/projects/" + project._id + "?tab=Milestones"} className={button + " inline-flex items-center gap-2"}><ProjectAvatar project={project} compact/>Open {project.name} milestones</Link> : "This project is unavailable."}</p>}
        <fieldset disabled={busy} className="space-y-5">
          {!team?.project && (taskArea || area === "overview" && (team || tasks.length)) && <section className={panel}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-xl flex items-center gap-2"><ClipboardList size={20}/> {area === "review" ? "Awaiting review" : "Tasks"}</h2>
              {can("update") && !item && !["review", "assign"].includes(area) && (user?.access || (user?.role !== "corporate" && user?.role !== "partner")) && <button className={button} onClick={() => setLogging(!logging)}>{logging ? "Cancel" : "Add my work"}</button>}
              {can("assign") && area !== "assign" && area !== "review" && !item && <button className={button} onClick={() => setAssigning(!assigning)}>{assigning ? "Cancel" : "Assign task"}</button>}
            </div>
            {(logging || assigning || area === "assign") && <form className="space-y-3" onSubmit={e => {
              e.preventDefault();
              const form = e.currentTarget;
              void save(logging ? "log" : "assign", Object.fromEntries(new FormData(form))).then(ok => { if (ok) form.reset(); });
            }}>
              <input className={input} name="title" required maxLength={200} placeholder="Task title"/>
              <textarea className={input} name="description" required maxLength={2000} placeholder="Instructions"/>
              {!logging && <select className={input} required name="to"><option value="">Assign to</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>}
              <div className="grid sm:grid-cols-2 gap-3">
                <label>Due date<input className={input} name="due" type="date"/></label>
                <label>Priority<select className={input} name="priority" defaultValue="medium">
                  <option value="low">Low</option><option value="medium">Normal</option>
                  <option value="high">High</option><option value="urgent">Urgent</option>
                </select></label>
              </div>
              <button className={button}>Save task</button>
            </form>}
            {!item && <div className="flex flex-wrap gap-2">
              <input className={input} type="search" aria-label="Search tasks" placeholder="Find a task" value={taskSearch} onChange={e => setTaskSearch(e.target.value)}/>
              {area !== "review" && <select className={input} aria-label="Task status" value={taskFilter} onChange={e => setTaskFilter(e.target.value)}>
                <option value="open">Open</option><option value="overdue">Overdue</option>
                <option value="completed">Completed</option><option value="all">All statuses</option>
              </select>}
            </div>}
            {!tasks.length && <p className="text-gray-500">{item ? "This task is unavailable in your current assignments." : area === "review" ? "No completed tasks awaiting review." : "No tasks in this view."}</p>}
            {tasks.map(t => <div key={t._id} className="border-t pt-3 space-y-1">
              <h3 className="font-semibold"><Link href={(user?.access || user?.fullAdmin ? "/dashboard/tasks/" : "/dashboard/workspace?area=tasks&item=") + t._id} className="hover:underline">{t.title}</Link></h3>
              <p className="text-sm text-gray-500">{t.department} {t.project} · {t.priority} {late(t) && <strong className="text-red-700"> · Overdue</strong>} {t.dueDate && " · Due " + new Date(t.dueDate).toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi" })}</p>
              <p className="text-sm whitespace-pre-wrap">{t.description}</p>
              <p className="text-sm text-gray-500">{t.assignedTo.name} · {t.status.replace("_", " ")}{t.reviewedBy && " · Reviewed"}</p>
              {(!t.department || taskRights(t)?.includes("update")) && isMine(t) && ["pending", "in_progress"].includes(t.status) &&
                <div className="flex gap-4">
                  {t.status === "pending" && <button className={button} onClick={() => save("update", { ...taskContext(t), status: "in_progress" })}>Start</button>}
                  <button className={button} onClick={() => save("update", { ...taskContext(t), status: "completed" })}>Complete</button>
                </div>}
              {taskRights(t)?.includes("review") && t.status === "completed" && !t.reviewedBy && t.assignedTo.userId !== work.id &&
                <button className={button} onClick={() => save("review", taskContext(t))}>Mark reviewed</button>}
              <details open={!!item} className="text-sm pt-2">
                <summary className="cursor-pointer text-orange-700">Comments ({t.comments?.length ?? 0})</summary>
                {t.comments?.map((comment, i) => <p key={i} className="py-1"><strong>{comment.userName}</strong> {comment.message}</p>)}
                {(!t.department || taskRights(t)?.includes("update")) && <form className="flex gap-3 mt-2" onSubmit={e => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  void save("comment", { ...taskContext(t), message: new FormData(form).get("message") }).then(ok => { if (ok) form.reset(); });
                }}>
                  <input name="message" className={input} required maxLength={1000} placeholder="Add a comment"/>
                  <button className={button}>Send</button>
                </form>}
              </details>
            </div>)}
          </section>}
          {area === "export" && <section className={panel}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Financial records</h2>
              <button className={button} disabled={!records.length} onClick={() => exportRecords(records)}><Download size={16} className="inline"/> Export</button>
            </div>
            {records.map(r => <div className="border-t pt-3" key={r._id}>
              <Link href={"/dashboard/expenditure/" + (r.type === "income" ? "income" : "expenses") + "/" + r._id} className={button}>{r.title}</Link>
              <p>{r.currency} {r.amount.toLocaleString()} / {r.status}</p>
            </div>)}
          </section>}
        </fieldset>
      </>}
    </main>
  );
}
