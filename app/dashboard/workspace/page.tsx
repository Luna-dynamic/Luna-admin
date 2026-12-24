"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle, ClipboardList, Download, Plus } from "lucide-react";
import { rights, type Assignment, type Right } from "@/lib/access";
import { useAuth } from "@/context/AuthContext";

type Team = Assignment & { rights: Right[] };
type Task = { _id: string; title: string; description: string; status: string; department?: string;
  project?: string; assignedTo: { name: string; userId: string }; reviewedBy?: string };
type RecordRow = { _id: string; title: string; description: string; type: string; amount: number;
  hasReceipt?: boolean; status: string; submittedBy: string; project: string; documentNumber: string; assignedTo?: string; currency: string };
type Work = { id: string; name: string; full: boolean; teams: Team[]; tasks: Task[]; records: RecordRow[];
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
  const { user } = useAuth();
  const [work, setWork] = useState<Work>();
  const [selected, setSelected] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Partial<RecordRow>>();
  const [assigning, setAssigning] = useState(false);

  async function load() {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    setWork(result);
    if (!result.teams.length && result.tasks.length) setSelected(-1);
  }
  useEffect(() => { load().catch(e => setMessage(e.message)); }, []);
  const team = work?.teams[selected];
  const can = (key: Right) => !!team?.rights.includes(key);
  const tasks = work?.tasks.filter(t => t.department === team?.department && t.project === team?.project) ?? [];
  const records = team?.department === "Finance & Accounts" ? work?.records.filter(r => r.project === team.project) ?? [] : [];
  const people = work?.people.filter(p => p.teams.includes(selected)) ?? [];
  async function save(action: string, payload: object) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/workspace", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, department: team?.department, project: team?.project, ...payload }),
      });
      const result = await response.json();
      setMessage(result.message);
      if (response.ok) {
        setDraft(undefined);
        setAssigning(false);
        await load();
      }
    } catch { setMessage("Connection interrupted. Refresh to check the latest changes."); }
    finally { setBusy(false); }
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
    setSelected(index);
    setDraft(undefined);
    setAssigning(false);
    setMessage("");
  };
  return (
    <main className="max-w-5xl mx-auto space-y-5 text-gray-900">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-bold">My workspace</h1>
        {user?.canManageStaff && <Link href="/dashboard/access" className={button}>Staff & Access</Link>}
      </header>
      {message && <p role="status" className="bg-orange-50 rounded-lg p-3">{message}</p>}
      {work && <>
        <nav className="flex flex-wrap gap-2" aria-label="Assignments">
          {work.teams.map((a, i) => <button key={i} onClick={() => select(i)} aria-pressed={i === selected}
            className={i === selected ? "bg-orange-600 text-white rounded-lg px-4 py-2" : "bg-white border rounded-lg px-4 py-2"}>
            {a.department}{a.project && " · " + a.project}
          </button>)}
          {work.tasks.some(t => !t.department) && <button className="bg-white border rounded-lg px-4 py-2" onClick={() => select(-1)}>Other assigned tasks</button>}
        </nav>
        {team && <div className={panel}>
          <h2 className="font-semibold text-lg">{team.position} · {team.level}{team.lead && " · Project Lead"}</h2>
          <p className="text-sm text-gray-600">{team.scope === "assigned" ? "Own and assigned records" : "Team records"}{team.expires && " · Until " + team.expires}</p>
          <p className="text-sm text-gray-600">{team.rights.map(key => rights[key]).join(" · ") || "View only"}</p>
        </div>}
        {!team && !tasks.length && <div className={panel}>
          <h2 className="font-semibold">Welcome, {work.name}</h2>
          <p>Your account is verified. Your department and project assignments will appear here when granted.</p>
          <Link href="/profile" className={button}>My profile</Link>
          {work.full && <Link href="/dashboard" className="ml-4 text-orange-700">Dashboard</Link>}
        </div>}
        <fieldset disabled={busy} className="space-y-5">
          {(team || tasks.length > 0) && <section className={panel}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-xl flex items-center gap-2"><ClipboardList size={20}/> Tasks</h2>
              {can("assign") && <button className={button} onClick={() => setAssigning(!assigning)}>{assigning ? "Cancel" : "Assign task"}</button>}
            </div>
            {assigning && <form className="space-y-3" onSubmit={e => {
              e.preventDefault();
              void save("assign", Object.fromEntries(new FormData(e.currentTarget)));
            }}>
              <input className={input} name="title" required maxLength={200} placeholder="Task title"/>
              <textarea className={input} name="description" required maxLength={2000} placeholder="Instructions"/>
              <select className={input} required name="to"><option value="">Assign to</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button className={button}>Save task</button>
            </form>}
            {!tasks.length && <p className="text-gray-500">No tasks in this assignment.</p>}
            {tasks.map(t => <div key={t._id} className="border-t pt-3 space-y-1">
              <h3 className="font-semibold">{t.title}</h3>
              <p className="text-sm whitespace-pre-wrap">{t.description}</p>
              <p className="text-sm text-gray-500">{t.assignedTo.name} · {t.status.replace("_", " ")}{t.reviewedBy && " · Reviewed"}</p>
              {(can("update") || !team) && t.assignedTo.userId === work.id && ["pending", "in_progress"].includes(t.status) &&
                <div className="flex gap-4">
                  {t.status === "pending" && <button className={button} onClick={() => save("update", { id: t._id, status: "in_progress" })}>Start</button>}
                  <button className={button} onClick={() => save("update", { id: t._id, status: "completed" })}>Complete</button>
                </div>}
              {can("review") && t.status === "completed" && !t.reviewedBy && t.assignedTo.userId !== work.id &&
                <button className={button} onClick={() => save("review", { id: t._id })}>Mark reviewed</button>}
            </div>)}
          </section>}
          {(can("draft") || records.length > 0) && <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-xl">Invoices & expense claims</h2>
              {can("draft") && <button className={button} onClick={() => setDraft(draft ? undefined : { type: "expenditure" })}>
                <Plus size={16} className="inline"/> {draft ? "Cancel" : "New draft"}
              </button>}
              {can("export") && <button className={button} onClick={() => exportRecords(records)}><Download size={16} className="inline"/> Export</button>}
            </div>
            {draft && <form key={draft._id ?? "new"} className="space-y-3" onSubmit={e => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void save("draft", { id: draft._id, title: form.get("title"), description: form.get("description"),
                type: draft._id ? draft.type : form.get("type"), amount: Number(form.get("amount")) });
            }}>
              <select className={input} name="type" defaultValue={draft.type} disabled={!!draft._id}>
                <option value="expenditure">Expense claim</option><option value="income">Invoice</option>
              </select>
              <input className={input} name="title" required maxLength={200} placeholder="Client or claim title" defaultValue={draft.title}/>
              <input className={input} name="description" required maxLength={200} placeholder="Description" defaultValue={draft.description}/>
              <input className={input} name="amount" required min="0.01" step="0.01" type="number" placeholder="Amount in KES" defaultValue={draft.amount}/>
              <button className={button}>Save draft</button>
            </form>}
            {records.map(r => <div className="border-t pt-3 space-y-2" key={r._id}>
              <h3 className="font-semibold">{r.documentNumber} · {r.title}</h3>
              <p>{r.description} · {r.currency} {r.amount.toLocaleString()} · {r.status}</p>
              <div className="flex flex-wrap gap-4">
                {r.status === "draft" && can("draft") && (r.submittedBy === work.id || r.assignedTo === work.id) &&
                  <button className={button} onClick={() => setDraft(r)}>Edit draft</button>}
                {r.hasReceipt && <a href={"/api/workspace/receipt?id=" + r._id} className={button}>Download receipt</a>}
                {r.status === "draft" && can("draft") && (r.submittedBy === work.id || r.assignedTo === work.id) &&
                  <label className={button + " cursor-pointer"}>{r.hasReceipt ? "Replace receipt" : "Attach receipt"}
                    <input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png"
                      onChange={e => { const file = e.target.files?.[0]; if (file) void upload(r._id, file); }}/>
                  </label>}
                {r.status === "draft" && can("draft") && r.submittedBy === work.id &&
                  <button className={button} onClick={() => save("submit", { id: r._id })}>Submit for review</button>}
                {r.status === "pending" && r.type === "expenditure" && r.submittedBy !== work.id && can("approve") && r.currency === "KES" && r.amount <= team!.approvalLimit &&
                  <button className={button} onClick={() => save("approve", { id: r._id })}><CheckCircle size={16} className="inline"/> Approve</button>}
                {can("assign") && ["draft", "pending"].includes(r.status) && <select className="text-sm border rounded p-1"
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
