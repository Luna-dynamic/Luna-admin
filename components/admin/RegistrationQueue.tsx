"use client";

import { useEffect, useState } from "react";
import { RefreshCw, UserRoundPlus } from "lucide-react";
import { roleLabels } from "@/lib/access";
import { canCreate, ranks } from "@/lib/organization";
import { dates, Drawer, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";

export type Candidate = {
  holder: string; name: string; role: keyof typeof roleLabels; email?: string; pfNumber?: string; createdAt?: string;
  profileComplete: boolean; canAssign: boolean; canReturn: boolean;
  referral?: { supervisor: string; title: string; rank: number; department: string; name?: string };
};
type Supervisor = { id: string; rank: number; title: string; name: string; department: string };
type Queue = { revision: number; intake: boolean; actor?: string; rows: Candidate[]; supervisors: Supervisor[] };
export type RegistrationReview = Candidate & { revision: number; supervisors: Supervisor[] };

export function RegistrationQueue({ complete, refresh, holder }: {
  holder?: string;
  complete?: (person: RegistrationReview) => void;
  refresh: () => Promise<void>;
}) {
  const [queue, setQueue] = useState<Queue>();
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [filterId, setFilterId] = useState(holder);
  const [selected, setSelected] = useState<Candidate>();
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/organization/registrations", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    setQueue(result);
  }
  useEffect(() => {
    const update = () => load().catch(error => setMessage(error.message));
    void update();
    const timer = window.setInterval(() => {
      if (!document.hidden && !selected && !busy) void update();
    }, 15000);
    return () => clearInterval(timer);
  }, [selected, busy]);

  async function submit(holder: string, action: object) {
    if (busy || !queue) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/organization/registrations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: queue.revision, holder, action }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) await load();
        throw new Error(result.message);
      }
      setSelected(undefined);
      setMessage(result.message);
      await Promise.all([load(), refresh()]);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  const rows = queue?.rows.filter(person => (!filterId || person.holder === filterId) &&
    [person.name, person.email, person.pfNumber].join(" ").toLowerCase().includes(search.trim().toLowerCase())) || [];
  return <section className={panel + " space-y-4"}>
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <h2 className="flex items-center gap-2 font-semibold text-xl"><UserRoundPlus size={20} className="text-blue-700"/>
        Registration approvals {queue && <span className="text-sm text-blue-800 bg-blue-50 rounded-full px-3 py-1">{queue.rows.length}</span>}
      </h2>
      <button className={plainButton} disabled={busy} onClick={() => load().catch(error => setMessage(error.message))}>
        <RefreshCw size={16}/>Refresh
      </button>
    </div>
    <p className="text-sm text-slate-600">{complete
      ? "Review verified signups, assign a supervisor and approve the first company position. The account holder must complete their profile to access the workspace."
      : "Select a supervisor to review each verified signup. A company executive or the assigned supervisor can approve the registration."}</p>
    {filterId && <button className="text-sm text-blue-700 font-medium" onClick={() => setFilterId(undefined)}>Show all registrations</button>}
    {!filterId && queue && queue.rows.length > 0 && <input type="search" aria-label="Search registrations" className={field}
      placeholder="Search by name, staff number or email" value={search} onChange={e => setSearch(e.target.value)}/>}
    {message && !selected && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    {queue && !rows.length && <p className="text-sm text-slate-600">{filterId ? "This account is no longer awaiting approval." : search ? "No matching registrations." : "No registrations awaiting approval."}</p>}
    {rows.map(person => <article key={person.holder} className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-100 pt-4">
      <div className="min-w-0 space-y-1">
        <h3 className="font-semibold break-words">{person.name}</h3>
        <p className="text-sm text-slate-600 break-words">{[person.pfNumber, person.email, person.createdAt && dates(person.createdAt)].filter(Boolean).join(" · ")}</p>
        <p className="text-sm">{roleLabels[person.role]} · {person.profileComplete ? "Profile complete" : "Profile pending"}</p>
        {person.referral && <p className="text-blue-800 text-sm">
          {person.referral.supervisor === queue?.actor ? "Assigned to you" : "Assigned to " + (person.referral.name || "a supervisor")}
          {" · "}{person.referral.title} · {person.referral.department}
        </p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {person.canAssign && complete && queue && <button className={mainButton} disabled={busy}
          onClick={() => complete({ ...person, revision: queue.revision, supervisors: queue.supervisors })}>
          Review and approve
        </button>}
        {queue?.intake && !person.referral && <button className={person.canAssign ? plainButton : mainButton}
          disabled={busy || !queue.supervisors.length} onClick={() => { setSelected(person); setMessage(""); }}>Assign supervisor</button>}
        {person.canReturn && <button className={plainButton} disabled={busy} onClick={() => submit(person.holder, { type: "return" })}>
          Return to queue
        </button>}
      </div>
    </article>)}
    {selected && queue && <SupervisorForm person={selected} supervisors={queue.supervisors} busy={busy} message={message}
      close={() => setSelected(undefined)} submit={action => submit(selected.holder, action)}/>}
  </section>;
}

function SupervisorForm({ person, supervisors, submit, close, busy, message }: {
  person: Candidate; supervisors: Supervisor[]; submit: (action: object) => Promise<void>; close: () => void; busy: boolean; message: string;
}) {
  const [supervisor, setSupervisor] = useState("");
  const officer = supervisors.find(s => s.id === supervisor);
  const partner = person.role === "partner" && officer?.rank === 1;
  return <Drawer title="Assign supervisor" close={close}>
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      void submit({ type: "refer", supervisor, rank: Number(form.get("rank")), title: form.get("title"), department: form.get("department") });
    }}>
      <p className="font-semibold">{person.name} · {person.pfNumber}</p>
      <label className="block">Supervisor<select required className={field} value={supervisor} onChange={e => setSupervisor(e.target.value)}>
        <option value="">Choose a supervisor</option>
        {supervisors.map(s => <option key={s.id} value={s.id}>{s.name} · {s.title} · {s.department}</option>)}
      </select></label>
      {officer && <div key={officer.id} className="space-y-4">
        <label className="block">Position level<select className={field} name="rank" required defaultValue={partner ? 8 : undefined}>
          {ranks.map((name, rank) => canCreate(officer, rank) && <option key={name} value={rank}>{name}</option>)}
        </select></label>
        <label className="block">Position title<input className={field} name="title" maxLength={100} required defaultValue={partner ? "Partner" : ""}/></label>
        <label className="block">Department<input className={field} name="department" defaultValue={officer.department} minLength={2} maxLength={100} required/></label>
      </div>}
      <p className="text-sm text-slate-600">Send the proposed position for review. Access begins after approval and profile completion.</p>
      {message && <p role="alert" className="text-red-700">{message}</p>}
      <button className={mainButton} disabled={!officer || busy}>Send to supervisor</button>
    </form>
  </Drawer>;
}
