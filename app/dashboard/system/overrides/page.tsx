"use client";

import { useEffect, useState } from "react";
import CompleteRegistration from "@/components/admin/CompleteRegistration";
import DepartmentPicker from "@/components/admin/DepartmentPicker";
import Link from "next/link";
import { ShieldCheck, RefreshCw } from "lucide-react";
import type { Waiting, assignmentRows } from "@/lib/pendingReviews";
import { ranks } from "@/lib/organization";
import type { Review } from "@/lib/approvalQueue";

const path = "/api/system/overrides";
const button = "rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium disabled:opacity-50";
const labels = { finance: "Finance", assign: "Registration", personnel: "Personnel", position: "Position", registration: "Registration", handover: "Handover",
  decision: "Project", projectDeletion: "Project deletion", technical: "Technical review", confirm: "Management review" };
type Entry = Pick<Review, "title" | "context" | "action"> & { at: string; actor: string; reason: string };
type Queue = { departmentNames?: string[]; rows: Review[]; waiting: Waiting[]; choices: ReturnType<typeof assignmentRows>["choices"]; history: Entry[] };

export default function Overrides() {
  const [queue, setQueue] = useState<Queue>();
  const [review, setReview] = useState<Review>();
  const [finishing, setFinishing] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [view, setView] = useState("All pending");
  const [category, setCategory] = useState("All categories");
  const [assignment, setAssignment] = useState({ rank: 7, supervisor: "", department: "", vicePresident: "" });
  const supervisor = queue?.choices.find(p => p.id === assignment.supervisor);
  const [filter, setFilter] = useState("");
  const [focus, setFocus] = useState("");
  async function load(success = "") {
    setBusy(true);
    setReview(undefined);
    setReplacement("");
    if (success) setFocus("");
    setReason("");
    try {
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 403 ? "Select Super Admin system access to review overrides." : "Could not load requests.");
      setQueue(await response.json());
      setMessage(success);
    } catch (error) {
      setQueue(undefined);
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("item");
    if (id) setFocus(id);
    void load();
  }, []);
  async function decide(approve: boolean) {
    if (!review || busy || reason.trim().length < 10) return;
    const action = approve ? review.deletion ? "Complete deletion" : review.action : "Reject request";
    if (!window.confirm(action + " for " + review.title + (approve && replacement ? " and transfer linked work to " + review.removal?.choices.find(c => c.id === replacement)?.label : "") + "? This will override the normal review and record your name and reason.")) return;
    setBusy(true);
    setMessage("");
    const { kind, project, id, revision } = review;
    try {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, project, id, revision, approve, reason: reason.trim(), ...(approve && review.deletion && replacement && { replacement }), ...(kind === "assign" && { assignment }) }) });
      const result = await response.json();
      if (response.ok || response.status === 409 || response.status === 403) await load(result.message);
      else setMessage(result.message || "Unable to save. Refresh the queue.");
    } catch { await load("Could not confirm the result. Check recent overrides before retrying."); }
    finally { setBusy(false); }
  }
  const matches = (group: string, ...parts: string[]) => (category === "All categories" || group === category) &&
    [group,...parts].join(" ").toLowerCase().includes(filter.trim().toLowerCase());
  const rows = queue?.rows.filter(r => (!focus || r.id === focus) && view !== "Waiting" && matches(labels[r.kind],r.context,r.title,r.action,r.details));
  const waiting = queue?.waiting.filter(r => (!focus || r.id === focus) && view !== "Available to me" && matches(r.category,r.title,r.context,r.next));
  const categories = queue ? Array.from(new Set([...queue.rows.map(r => labels[r.kind]), ...queue.waiting.map(r => r.category)])).sort() : [];
  return <main className="mx-auto max-w-4xl space-y-6 text-slate-900">
    <Link href="/dashboard/system" className="text-sm font-medium text-blue-800">Back to System overview</Link>
    <header className="space-y-2">
      <div className="flex flex-wrap justify-between gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2"><ShieldCheck className="text-blue-800"/>Approval overrides</h1>
        <button disabled={busy} className={button + " inline-flex items-center gap-2"} onClick={() => void load()}><RefreshCw size={15}/>Refresh</button>
      </div>
      <p className="text-sm text-slate-600">This queue includes requests awaiting other reviewers. Each override records your name, time and reason. You cannot approve your own request or task.</p>
      <p className="text-sm text-slate-600">Expense approval does not issue payment. Complete registration skips all remaining signup reviews. CEO and board votes and personal acceptance remain separate.</p>
    </header>
    {message && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    {!queue && busy && <p>Loading requests…</p>}
    {queue && rows && waiting && <>
      {focus && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 p-3 text-sm">
        {queue.rows.some(r => r.id === focus) ? "Opened from Notifications" : "This request is no longer available to review."}
        <button className={button} onClick={() => setFocus("")}>Show all requests</button>
      </div>}
      <section className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {["All pending","Available to me","Waiting"].map((label,i) =>
            <button key={label} aria-pressed={view === label} className={view === label ? "rounded-lg bg-blue-800 px-4 py-2 text-sm font-medium text-white" : button}
              onClick={() => {setFocus("");setView(label);setReview(undefined);setCategory("All categories");setFilter("");}}>
              {label} ({[queue.rows.length+queue.waiting.length,queue.rows.length,queue.waiting.length][i]})
            </button>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <select aria-label="Filter by category" className="rounded-lg border bg-white p-2 text-sm" value={category}
            onChange={e=> {setCategory(e.target.value);setReview(undefined);}}>
            {["All categories",...categories].map(c => <option key={c}>{c}</option>)}
          </select>
          <input type="search" aria-label="Filter reviews" disabled={busy} placeholder="Search requests" className="rounded-lg border p-2 text-sm"
            value={filter} onChange={e => {setFilter(e.target.value); setReview(undefined);}}/>
        </div>
        {!rows.length && !waiting.length && <p className="rounded-xl border bg-white p-5 text-slate-600">{category !== "All categories" || filter.trim() ? "No matching requests. Clear the filters to see other requests." : view === "Available to me" ? "No actions are available to you. Check All pending for other reviews." : view === "Waiting" ? "Nothing is waiting on another reviewer." : "No pending requests found."}</p>}
        {!!rows.length && <h2 className="font-semibold">Available to me ({rows.length})</h2>}
        {rows.map(row => <article key={[row.kind,row.project,row.id].join("-")} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 break-words">
              <p className="text-xs font-medium text-blue-800">{labels[row.kind]} · {row.context}</p>
              <h3 className="font-semibold">{row.title}</h3>
              <p className="text-sm text-slate-600">{row.action}</p>
            </div>
            <div className="flex flex-wrap gap-2">
            {(row.kind === "registration" || row.kind === "assign") && <button disabled={busy} aria-expanded={review === row && finishing}
              className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={() => { setReview(review === row && finishing ? undefined : row); setFinishing(true); setMessage(""); }}>
              {review === row && finishing ? "Close" : "Complete registration"}
            </button>}
            {row.deletion && <button disabled={busy} aria-expanded={review === row}
              className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={() => { setReview(review === row ? undefined : row); setFinishing(false); setReplacement(""); setReason(""); setMessage(""); }}>
              {review === row ? "Close" : "Complete deletion"}
            </button>}
            {!row.finishOnly && !row.deletion && <button className="shrink-0 rounded-lg bg-blue-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" aria-expanded={review === row && !finishing} disabled={busy}
              onClick={() => { setReview(review === row && !finishing ? undefined : row); setFinishing(false); setAssignment({rank:7,department:"",supervisor:"",vicePresident:""}); setReason(""); setMessage(""); }}>{review === row && !finishing ? "Close" : "Override"}</button>}
            </div>
          </div>
          {review === row && finishing && <CompleteRegistration holder={row.id} revision={row.revision}
            choices={queue.choices} departments={queue.departmentNames || []} saved={load} busy={busy} setBusy={setBusy}/>}
          {review === row && !finishing && <>
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm whitespace-pre-wrap break-words max-h-72 overflow-auto">{row.details}</div>
            {row.removal && <div className="space-y-2 text-sm">
              <p>Open projects ({row.removal.projects.length}) {row.removal.projects.join(", ")}</p>
              <p>Open tasks ({row.removal.tasks.length}) {row.removal.tasks.join(", ")}</p>
              {row.removal.blocker ? <p role="alert" className="text-red-800">{row.removal.blocker}</p> :
                !!(row.removal.projects.length || row.removal.tasks.length) && <label className="block font-medium">
                  Transfer linked work before deletion
                  <select className="mt-1 block w-full rounded-lg border p-2" value={replacement}
                    onChange={event => setReplacement(event.target.value)} disabled={busy}>
                    <option value="">{row.removal.choices.length ? "Choose a replacement position" : "No eligible replacement available"}</option>
                    {row.removal.choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </label>}
            </div>}
            {row.kind === "assign" && <fieldset disabled={busy} className="grid gap-3 text-sm sm:grid-cols-2">
              <label>Position level<select className="mt-1 block w-full rounded-lg border p-2" value={assignment.rank}
                onChange={e=>setAssignment({...assignment,rank:Number(e.target.value),supervisor:"",department:"",vicePresident:""})}>
                {[3,4,5,6,7].map(rank=><option key={rank} value={rank}>{ranks[rank]}</option>)}</select></label>
              <label>Supervisor<select className="mt-1 block w-full rounded-lg border p-2" value={assignment.supervisor}
                onChange={e=>{const selected=queue.choices.find(p=>p.id===e.target.value);
                  setAssignment({...assignment,supervisor:e.target.value,department:selected?.department || "",vicePresident:selected?.vp || ""});}}>
                <option value="">Choose supervisor</option>
                {queue.choices.filter(p=>p.rank < assignment.rank && queue.choices.some(v=>v.rank===3 && v.account!==p.account)).map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
              {supervisor && <DepartmentPicker key={supervisor.id} initial={supervisor.department}
                names={queue.departmentNames ?? queue.choices.map(p => p.department)}
                onChange={department => setAssignment(current => ({ ...current, department }))}/>}
              <label>Reviewing VP<select className="mt-1 block w-full rounded-lg border p-2" value={assignment.vicePresident} disabled={!supervisor || !!supervisor.vp}
                onChange={e=>setAssignment({...assignment,vicePresident:e.target.value})}>
                <option value="">Choose reviewing VP</option>
                {queue.choices.filter(p=>p.rank===3 && p.account!==supervisor?.account).map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
            </fieldset>}
            <label className="block text-sm font-medium">{row.deletion ? "Reason for deletion" : "Reason for override"}
              <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} disabled={busy}
                placeholder="Explain why the usual review cannot proceed (10–400 characters)" maxLength={400} className="mt-1 w-full rounded-lg border p-3"/>
            </label>
            <p className="text-xs text-slate-600">{reason.trim().length < 10 ? "Enter at least 10 characters to enable the decision buttons." : "Your name and reason will be recorded."}</p>
            <div className="flex flex-wrap gap-3">
              <button className={"rounded-lg text-white px-4 py-2 text-sm font-medium disabled:opacity-50 " + (row.deletion ? "bg-red-700" : "bg-blue-800")}
                disabled={busy || reason.trim().length < 10 || !!row.removal?.blocker ||
                  !!(row.removal?.projects.length || row.removal?.tasks.length) && !replacement || (row.kind === "assign" && (!supervisor || !assignment.vicePresident || assignment.department.trim().length < 2))} onClick={() => decide(true)}>{row.deletion ? "Confirm deletion" : row.action}</button>
              {row.reject && <button className={button + " text-red-800"} disabled={busy || reason.trim().length < 10}
                onClick={() => decide(false)}>Reject request</button>}
            </div>
          </>}
        </article>)}
        {!!waiting.length && <h2 className="pt-3 font-semibold">Waiting for another step ({waiting.length})</h2>}
        {waiting.map(row => <article key={row.category+row.id} className="space-y-1 rounded-xl border bg-white p-4 break-words">
          <div className="text-xs font-medium text-slate-600">{row.category} / {row.context}</div>
          <h3 className="font-semibold">{row.title}</h3>
          <p className="text-sm text-slate-700">{row.next}</p>
          {row.category === "Registration" && <Link className="inline-block text-sm text-blue-800 underline" href="/dashboard/organization?tab=Registrations">Registration approvals</Link>}
        </article>)}
      </section>
      <section className="rounded-xl border bg-white p-5">
        <h2 className="font-semibold mb-3">Recent overrides</h2>
        {!queue.history.length && <p className="text-sm text-slate-600">No overrides recorded yet.</p>}
        {queue.history.map((entry, i) => <div key={i} className="border-t py-3 text-sm break-words">
          <p className="font-medium">{entry.action} · {entry.title} · {entry.context}</p>
          <p className="text-slate-600">{entry.actor} · {new Date(entry.at).toLocaleString()}</p>
          <p className="mt-1">{entry.reason}</p>
        </div>)}
      </section>
    </>}
  </main>;
}
