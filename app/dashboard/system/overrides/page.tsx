"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck, RefreshCw } from "lucide-react";
import type { Review } from "@/lib/approvalQueue";

const path = "/api/system/overrides";
const button = "rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium disabled:opacity-50";
const labels = { position: "Position", registration: "Registration", handover: "Handover",
  decision: "Project", technical: "Technical review", confirm: "Management review" };
type Entry = Pick<Review, "title" | "context" | "action"> & { at: string; actor: string; reason: string };
type Queue = { rows: Review[]; history: Entry[] };

export default function Overrides() {
  const [queue, setQueue] = useState<Queue>();
  const [review, setReview] = useState<Review>();
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [filter, setFilter] = useState("");
  async function load(success = "") {
    setBusy(true);
    setReview(undefined);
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
  useEffect(() => { void load(); }, []);
  async function decide(approve: boolean) {
    if (!review || busy || reason.trim().length < 10) return;
    const action = approve ? review.action : "Reject request";
    if (!window.confirm(action + " for " + review.title + "? This will override the normal review and record your name and reason.")) return;
    setBusy(true);
    setMessage("");
    const { kind, project, id, revision } = review;
    try {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, project, id, revision, approve, reason: reason.trim() }) });
      const result = await response.json();
      if (response.ok || response.status === 409 || response.status === 403) await load(result.message);
      else setMessage(result.message || "Unable to save. Refresh the queue.");
    } catch { await load("Could not confirm the result. Check recent overrides before retrying."); }
    finally { setBusy(false); }
  }
  const rows = queue?.rows.filter(r => [r.context, r.title, r.action, labels[r.kind]].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  return <main className="mx-auto max-w-4xl space-y-6 text-slate-900">
    <Link href="/dashboard/system" className="text-sm font-medium text-blue-800">Back to System overview</Link>
    <header className="space-y-2">
      <div className="flex flex-wrap justify-between gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2"><ShieldCheck className="text-blue-800"/>Approval overrides</h1>
        <button disabled={busy} className={button + " inline-flex items-center gap-2"} onClick={() => void load()}><RefreshCw size={15}/>Refresh</button>
      </div>
      <p className="text-sm text-slate-600">Only eligible pending reviews appear here. Each override records your name, time and reason. You cannot approve your own request or task.</p>
      <p className="text-sm text-slate-600">Founder votes, financial commitments, HR verification and personal acceptance keep their usual approval process.</p>
    </header>
    {message && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    {!queue && busy && <p>Loading requests…</p>}
    {queue && rows && <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Pending reviews ({rows.length})</h2>
          <input type="search" aria-label="Filter reviews" disabled={busy} placeholder="Search requests" className="rounded-lg border p-2 text-sm"
            value={filter} onChange={e => {setFilter(e.target.value); setReview(undefined);}}/>
        </div>
        {!rows.length && <p className="rounded-xl border bg-white p-5 text-slate-600">{queue.rows.length ? "No matching requests." : "No eligible approvals are pending."}</p>}
        {rows.map(row => <article key={[row.kind,row.project,row.id].join("-")} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 break-words">
              <p className="text-xs font-medium text-blue-800">{labels[row.kind]} · {row.context}</p>
              <h3 className="font-semibold">{row.title}</h3>
              <p className="text-sm text-slate-600">{row.action}</p>
            </div>
            <button className={button} aria-expanded={review === row} disabled={busy}
              onClick={() => { setReview(review === row ? undefined : row); setReason(""); setMessage(""); }}>{review === row ? "Close" : "Review"}</button>
          </div>
          {review === row && <>
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm whitespace-pre-wrap break-words max-h-72 overflow-auto">{row.details}</div>
            <label className="block text-sm font-medium">Reason for override
              <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} disabled={busy}
                placeholder="Explain why the usual review cannot proceed (10–400 characters)" maxLength={400} className="mt-1 w-full rounded-lg border p-3"/>
            </label>
            <div className="flex flex-wrap gap-3">
              <button className="rounded-lg bg-blue-800 text-white px-4 py-2 text-sm font-medium disabled:opacity-50"
                disabled={busy || reason.trim().length < 10} onClick={() => decide(true)}>{row.action}</button>
              {row.reject && <button className={button + " text-red-800"} disabled={busy || reason.trim().length < 10}
                onClick={() => decide(false)}>Reject request</button>}
            </div>
          </>}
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
