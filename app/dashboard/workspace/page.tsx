"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle, ClipboardList, Download, Plus } from "lucide-react";
import { rights, type Assignment, type Right } from "@/lib/access";
import { useAuth } from "@/context/AuthContext";

type Team = Assignment & { rights: Right[] };
type Task = { _id: string; title: string; description: string; status: string; department?: string;
  project?: string; assignedTo: { name: string; userId: string }; assignedBy: { name: string }; reviewedBy?: string;
  dueDate?: string; priority: string; comments: { userName: string; message: string; createdAt: string }[] };
type RecordRow = { _id: string; title: string; description: string; type: string; amount: number;
  hasReceipt?: boolean; status: string; submittedBy: string; project: string; documentNumber: string; assignedTo?: string; currency: string };
type Work = { personal: boolean; id: string; name: string; full: boolean; teams: Team[]; tasks: Task[]; records: RecordRow[];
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
  const [work, setWork] = useState<Work>();
  const [choice, setChoice] = useState<number>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Partial<RecordRow>>();
  const [assigning, setAssigning] = useState(false);
  const [printing, setPrinting] = useState<RecordRow>();

  async function load() {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    const result = await response.json();
    if (response.status === 401) { window.location.replace("/auth?auth=login"); return; }
    if (!response.ok) throw new Error(result.message);
    setWork(result);
  }
  useEffect(() => { load().catch(e => setMessage(e.message)); }, []);
  useEffect(() => {
    setChoice(undefined);
    setDraft(undefined);
    setAssigning(false);
    setMessage("");
  }, [area, item]);
  const financeArea = ["invoices", "claims", "approvals", "export"].includes(area);
  const taskArea = ["tasks", "assign", "review"].includes(area);
  const choices = work?.teams.map((team, index) => ({ team, index })).filter(({ team }) => {
    if (financeArea && team.department !== "Finance & Accounts") return false;
    if (area === "approvals") return team.rights.includes("approve");
    if (area === "export") return team.rights.includes("export");
    if (area === "review" || area === "assign") return team.rights.includes(area);
    return true;
  }) ?? [];
  const linkedTask = work?.tasks.find(t => t._id === item);
  const linkedIndex = linkedTask ? work?.teams.findIndex(t => t.department === linkedTask.department && t.project === linkedTask.project) : undefined;
  const selected = choice ?? linkedIndex ?? (area === "tasks" ? -1 : choices[0]?.index ?? -1);
  const team = work?.teams[selected];
  const personal = !!work?.personal && area === "claims";
  const permitted = area === "overview" || !!user?.navigation?.[area as keyof typeof user.navigation];
  const can = (key: Right) => !!team?.rights.includes(key);
  const tasks = work?.tasks.filter(t => {
    if (item) return t._id === item;
    if (area === "review" && (t.status !== "completed" || t.reviewedBy || t.assignedTo.userId === work.id)) return false;
    if (area === "tasks" && choice === undefined) return t.assignedTo.userId === work.id;
    return t.department === team?.department && t.project === team?.project;
  }) ?? [];
  const records = work?.records.filter(r => {
    if (personal) return r.type === "expenditure" && r.submittedBy === work.id;
    if (team?.department !== "Finance & Accounts" || (r.project ?? "") !== team.project) return false;
    if (area === "invoices") return r.type === "income";
    if (area === "claims") return r.type === "expenditure";
    if (area === "approvals") return r.type === "expenditure" && r.status === "pending" &&
      r.submittedBy !== work.id && r.currency === "KES" && r.amount <= team.approvalLimit;
    return true;
  }) ?? [];
  const canDraft = personal || can("draft");
  const titles: Record<string, string> = {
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
        body: JSON.stringify({ action, department: personal ? undefined : team?.department, project: personal ? undefined : team?.project, personal, ...payload }),
      });
      const result = await response.json();
      if (response.status === 401) { window.location.replace("/auth?auth=login"); return; }
      setMessage(result.message);
      if (response.ok) {
        setDraft(undefined);
        setAssigning(false);
        await load();
        return true;
      }
    } catch { setMessage("Connection interrupted. Refresh to check the latest changes."); }
    finally { setBusy(false); }
    return false;
  }
  async function upload(id: string, file: File) {
    setBusy(true);
    const form = new FormData();
    form.append("receipt", file);
    try {
      const response = await fetch("/api/workspace/receipt?id=" + id, { method: "POST", body: form });
      const result = await response.json();
      setMessage(result.message);
      if (response.ok) await load();
    } catch { setMessage("Unable to upload receipt. Please retry."); }
    finally { setBusy(false); }
  }
  const select = (index: number) => {
    setChoice(index);
    setDraft(undefined);
    setAssigning(false);
    setMessage("");
  };
  function taskContext(task: Task) {
    return { id: task._id, department: task.department, project: task.project };
  }
  const taskRights = (task: Task) => work?.teams.find(a => a.department === task.department && a.project === task.project)?.rights;
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(undefined);
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);
  if (loading || (!work && !message)) return <p>Opening workspace...</p>;
  if (printing) return (
    <article className="space-y-6 text-gray-900">
      <h1 className="font-bold text-3xl">{printing.type === "income" ? "Invoice" : "Expense claim"}</h1>
      <p>{printing.documentNumber} / {printing.status}</p>
      <h2 className="font-semibold text-xl">{printing.title}</h2>
      <p>{printing.description}</p>
      <p className="font-bold">{printing.currency} {printing.amount.toLocaleString()}</p>
      <button className={button + " print:hidden"} onClick={() => setPrinting(undefined)}>Back</button>
    </article>
  );
  return (
    <main className="max-w-5xl mx-auto space-y-5 text-gray-900">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-bold">{titles[area] || "My workspace"}</h1>
        {user?.canManageStaff && <Link href="/dashboard/access" className={button}>Staff & Access</Link>}
      </header>
      {message && <p role="status" className="bg-orange-50 rounded-lg p-3">{message}</p>}
      {area !== "overview" && <Link className={button} href="/dashboard/workspace">Back to workspace</Link>}
      {work && !permitted && <p className={panel}>This area is outside your current access.</p>}
      {work && permitted && <>
        {area === "overview" && <section className={panel}>
          <h2 className="text-lg font-semibold">Welcome, {work.name}</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.entries(user?.navigation ?? {}).filter(([, enabled]) => enabled).map(([key]) =>
              <Link key={key} href={"/dashboard/workspace?area=" + key} className="rounded-lg border border-gray-200 p-4 hover:bg-orange-50">
                <span className="font-semibold text-orange-700">{titles[key]}</span>
                {key === "tasks" && <p className="text-sm text-gray-500">{work.tasks.filter(t => t.assignedTo.userId === work.id && t.status !== "completed").length} open tasks</p>}
                {key === "claims" && <p className="text-sm text-gray-500">Create and track claims</p>}
                {key === "approvals" && <p className="text-sm text-gray-500">Review eligible expenses</p>}
              </Link>)}
            <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/dashboard/notifications">Notifications</Link>
            <Link className="rounded-lg border p-4 hover:bg-orange-50" href="/profile">My profile</Link>
          </div>
        </section>}
        {!personal && !item && <nav className="flex flex-wrap gap-2" aria-label="Assignments">
          {area === "tasks" && <button className={button} aria-pressed={choice === undefined} onClick={() => setChoice(undefined)}>All my tasks</button>}
          {choices.map(({ team: a, index: i }) => <button key={i} onClick={() => select(i)} aria-pressed={i === selected}
            className={i === selected ? "bg-orange-600 text-white rounded-lg px-4 py-2" : "bg-white border rounded-lg px-4 py-2"}>
            {a.department}{a.project && " · " + a.project}
          </button>)}
          {area === "tasks" && work.tasks.some(t => !t.department) && <button className="bg-white border rounded-lg px-4 py-2" onClick={() => select(-1)}>Other assigned tasks</button>}
        </nav>}
        {team && !personal && <div className={panel}>
          <h2 className="font-semibold text-lg">{team.position} · {team.level}{team.lead && " · Project Lead"}</h2>
          <p className="text-sm text-gray-600">{team.scope === "assigned" ? "Own and assigned records" : "Team records"}{team.expires && " · Until " + team.expires}</p>
          <p className="text-sm text-gray-600">{team.rights.map(key => rights[key]).join(" · ") || "View only"}</p>
        </div>}
        {area === "overview" && !team && !tasks.length && <div className={panel}>
          <p>Your department and project assignments will appear here when granted.</p>
          {work.full && <Link href="/dashboard" className="ml-4 text-orange-700">Dashboard</Link>}
        </div>}
        <fieldset disabled={busy} className="space-y-5">
          {(taskArea || area === "overview" && (team || tasks.length)) && <section className={panel}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-xl flex items-center gap-2"><ClipboardList size={20}/> {area === "review" ? "Awaiting review" : "Tasks"}</h2>
              {can("assign") && area !== "assign" && area !== "review" && !item && <button className={button} onClick={() => setAssigning(!assigning)}>{assigning ? "Cancel" : "Assign task"}</button>}
            </div>
            {(assigning || area === "assign") && can("assign") && <form className="space-y-3" onSubmit={e => {
              e.preventDefault();
              const form = e.currentTarget;
              void save("assign", Object.fromEntries(new FormData(form))).then(ok => { if (ok) form.reset(); });
            }}>
              <input className={input} name="title" required maxLength={200} placeholder="Task title"/>
              <textarea className={input} name="description" required maxLength={2000} placeholder="Instructions"/>
              <select className={input} required name="to"><option value="">Assign to</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button className={button}>Save task</button>
            </form>}
            {!tasks.length && <p className="text-gray-500">{item ? "This task is unavailable in your current assignments." : area === "review" ? "No completed tasks awaiting review." : "No tasks in this view."}</p>}
            {tasks.map(t => <div key={t._id} className="border-t pt-3 space-y-1">
              <h3 className="font-semibold"><Link href={"/dashboard/workspace?area=tasks&item=" + t._id} className="hover:underline">{t.title}</Link></h3>
              <p className="text-sm text-gray-500">{t.department} {t.project} {t.dueDate && "Due " + new Date(t.dueDate).toLocaleDateString()}</p>
              <p className="text-sm whitespace-pre-wrap">{t.description}</p>
              <p className="text-sm text-gray-500">{t.assignedTo.name} · {t.status.replace("_", " ")}{t.reviewedBy && " · Reviewed"}</p>
              {(!t.department || taskRights(t)?.includes("update")) && t.assignedTo.userId === work.id && ["pending", "in_progress"].includes(t.status) &&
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
          {(financeArea || area === "overview" && (can("draft") || records.length > 0)) && <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-xl">{area === "overview" ? "Invoices & expense claims" : titles[area]}</h2>
              {canDraft && !["approvals", "export"].includes(area) && <button className={button} onClick={() => setDraft(draft ? undefined : { type: area === "invoices" ? "income" : "expenditure" })}>
                <Plus size={16} className="inline"/> {draft ? "Cancel" : "New draft"}
              </button>}
              {can("export") && <button className={button} disabled={!records.length} onClick={() => exportRecords(records)}><Download size={16} className="inline"/> Export</button>}
            </div>
            {draft && <form key={draft._id ?? "new"} className="space-y-3" onSubmit={e => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void save("draft", { id: draft._id, title: form.get("title"), description: form.get("description"),
                type: draft._id || area !== "overview" ? draft.type : form.get("type"), amount: Number(form.get("amount")) });
            }}>
              <select className={input} name="type" defaultValue={draft.type} disabled={!!draft._id || area !== "overview"}>
                <option value="expenditure">Expense claim</option><option value="income">Invoice</option>
              </select>
              <input className={input} name="title" required maxLength={200} placeholder="Client or claim title" defaultValue={draft.title}/>
              <input className={input} name="description" required maxLength={200} placeholder="Description" defaultValue={draft.description}/>
              <input className={input} name="amount" required min="0.01" step="0.01" type="number" placeholder="Amount in KES" defaultValue={draft.amount}/>
              <button className={button}>Save draft</button>
            </form>}
            {!records.length && !draft && <p className="text-gray-500">{area === "approvals" ? "No expenses awaiting your approval within your limit." : "No records in this view."}</p>}
            {records.map(r => <div className="border-t pt-3 space-y-2" key={r._id}>
              <h3 className="font-semibold">{r.documentNumber || (r.type === "income" ? "Income" : "Expense")} · {r.title}</h3>
              <p>{r.description} · {r.currency} {r.amount.toLocaleString()} · {r.status}</p>
              <div className="flex flex-wrap gap-4">
                {area !== "export" && r.status === "draft" && canDraft && (r.submittedBy === work.id || r.assignedTo === work.id) &&
                  <button className={button} onClick={() => setDraft(r)}>Edit draft</button>}
                <button className={button} onClick={() => setPrinting(r)}>Print</button>
                {r.hasReceipt && <a href={"/api/workspace/receipt?id=" + r._id} className={button}>Download receipt</a>}
                {area !== "export" && r.status === "draft" && canDraft && (r.submittedBy === work.id || r.assignedTo === work.id) &&
                  <label className={button + " cursor-pointer"}>{r.hasReceipt ? "Replace receipt" : "Attach receipt"}
                    <input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png"
                      onChange={e => { const file = e.target.files?.[0]; if (file) void upload(r._id, file); }}/>
                  </label>}
                {area !== "export" && r.status === "draft" && canDraft && r.submittedBy === work.id &&
                  <button className={button} onClick={() => save("submit", { id: r._id })}>Submit for review</button>}
                {area !== "export" && r.status === "pending" && r.type === "expenditure" && r.submittedBy !== work.id && can("approve") && r.currency === "KES" && r.amount <= team!.approvalLimit &&
                  <button className={button} onClick={() => save("approve", { id: r._id })}><CheckCircle size={16} className="inline"/> Approve</button>}
                {area !== "export" && can("assign") && !personal && ["draft", "pending"].includes(r.status) && <select className="text-sm border rounded p-1"
                  value={r.assignedTo ?? ""} onChange={e => save("allocate", { id: r._id, to: e.target.value })}>
                  <option value="" disabled>Assign to</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>}
              </div>
            </div>)}
          </section>}
        </fieldset>
      </>}
    </main>
  );
}
