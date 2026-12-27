"use client";

import { useEffect, useState } from "react";
import { Drawer, field, mainButton, plainButton } from "@/components/projects/ProjectForms";
import type { Handover } from "@/lib/handovers";
import type { Position } from "@/lib/organization";

const endpoint = "/api/user/handovers";
const buttons: Record<string, string> = {
  release: "Hand over position", authorize: "Authorize handover", accept: "Accept position",
  decline: "Decline", cancel: "Cancel handover",
};

type Item = Handover & { title: string; department: string; required: number; actions: string[]; supervisor?: string };
type Inbox = { revision: number; items: Item[]; names: Record<string, string> };
type Candidate = { id: string; name: string; pfNumber?: string };

async function request(path: string, body?: object) {
  const response = await fetch(endpoint + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Could not load handovers.");
  return result;
}

export function Handovers({ showEmpty = false }: { showEmpty?: boolean }) {
  const [data, setData] = useState<Inbox>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    try { setData(await request("")); }
    catch (err) { setError((err as Error).message); }
  }
  useEffect(() => { void load(); }, []);

  async function decide(item: Item, action: string) {
    if (!data || !confirm(buttons[action] + " for " + item.title + "?")) return;
    setBusy(true);
    setError("");
    try {
      await request("", { revision: data.revision, action: { action, request: item.id } });
      window.location.assign(action === "accept" ? "/dashboard" : window.location.href);
    } catch (err) {
      setError((err as Error).message);
      await load();
      setBusy(false);
    }
  }

  if (!showEmpty && !data?.items.length && !error) return null;
  return <section className="space-y-3">
    <h2 className="font-semibold text-lg">Position handovers</h2>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {data?.items.length === 0 && <p>No open handovers.</p>}
    {data?.items.map(item => <article key={item.id} className="rounded-xl border bg-white p-4 space-y-3">
      <h3 className="font-semibold">{item.title} &middot; {item.department}</h3>
      <p>{data.names[item.from]} &rarr; {data.names[item.to]}</p>
      <p className="text-sm text-slate-600">Requested by {data.names[item.startedBy]} on {new Date(item.requestedAt).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" })}</p>
      <p className="text-sm font-medium text-orange-800">{!item.releasedAt ? "Waiting for the current holder to hand over" :
        item.approvals.length < item.required ? item.required > 1 ? "Founder approval " + item.approvals.length + " of " + item.required :
          "Waiting for supervisor authorization" : "Waiting for the incoming person to accept"}</p>
      {item.supervisor && <p className="text-sm">Reports to {item.supervisor}</p>}
      {item.approvals.map(v => <p key={v.by} className="text-sm text-emerald-800">Authorized by {data.names[v.by]}</p>)}
      <p className="whitespace-pre-wrap break-words text-sm">{item.notes}</p>
      <div className="flex flex-wrap gap-2">{item.actions.map(action => <button key={action}
        disabled={busy} onClick={() => decide(item, action)}
        className={["cancel", "decline"].includes(action) ? plainButton : mainButton}>{buttons[action]}</button>)}</div>
    </article>)}
  </section>;
}

export function HandoverForm({ position, close, saved }: { position: Position; close: () => void; saved: () => void }) {
  const [search, setSearch] = useState("");
  const [people, setPeople] = useState<Candidate[]>([]);
  const [to, setTo] = useState("");
  const [revision, setRevision] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const vacant = !position.holder;
  const title = vacant ? "Assign person" : "Transfer ownership";
  useEffect(() => {
    let cancelled = false;
    setTo("");
    setRevision(undefined);
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ target: position.id, search });
      request("?" + query).then(result => {
        if (!cancelled) {
          setPeople(result.candidates);
          setRevision(result.revision);
          setError("");
        }
      }).catch(err => { if (!cancelled) setError(err.message); });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [position.id, search]);

  return <Drawer title={title} close={close}>
    <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      const notes = new FormData(event.currentTarget).get("notes");
      const action = vacant ? { action: "assign", target: position.id, to } : { action: "start", target: position.id, to, notes };
      setBusy(true);
      try { await request("", { revision, action }); saved(); }
      catch (err) { setError((err as Error).message); setBusy(false); }
    }}>
      <h3 className="font-semibold">{position.title} &middot; {position.department}</h3>
      <p className="text-sm text-slate-600">{vacant ? "This person will take the vacant position immediately." :
        "The current holder hands over, a supervisor authorizes, and the incoming person accepts. Access changes on acceptance."}</p>
      <label className="block">Find by name or PF number<input className={field} type="search" maxLength={80}
        value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label className="block">Incoming person<select required className={field} value={to} onChange={event => setTo(event.target.value)}>
        <option value="">{people.length ? "Choose a person" : "No matching accounts"}</option>
        {people.map(p => <option key={p.id} value={p.id}>{p.name} {p.pfNumber}</option>)}
      </select></label>
      {!vacant && <label className="block">Handover notes<textarea name="notes" required minLength={3} maxLength={1500}
        className={field} rows={5} placeholder="Outstanding work, deadlines and records to hand over"/></label>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={busy || !to || revision === undefined} className={mainButton}>{vacant ? title : "Start handover"}</button>
    </form>
  </Drawer>;
}
