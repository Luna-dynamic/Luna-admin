"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { ChevronRight, CircleCheck, FolderTree, Plus, UserRound } from "lucide-react";
import { departments } from "@/lib/access";
import {
  reportingOptions, boardAppointment, projectRoles, appointmentMethods, canCreate, canPropose, founderCount, majority, nextReviewers, ranks, requiresFounderReview,
  type Audit, type Command, type Details, type Position, type Proposal,
} from "@/lib/organization";
import { canAssignRegistrationLevel } from "@/lib/registrations";
import { RegistrationQueue, type RegistrationReview } from "@/components/admin/RegistrationQueue";
import { Drawer, dates, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";

type Person = { _id: string; name: string; email?: string; pfNumber?: string };
type Data = {
  status?: "active" | "pending";
  companyEmail?: string;
  revision: number;
  actor: Position;
  people: Person[];
  positions: Position[];
  reporting: string[];
  supervisors: Pick<Position, "id" | "holder" | "department" | "title" | "rank">[];
  pending: Proposal[];
  decisions: string[];
  audit: Audit[]; more?: boolean;
};
type Editor = { rank: number; position?: Position; registration?: RegistrationReview };
const label = "block font-medium space-y-1";
const formatTime = (at: string) => new Date(at).toLocaleString("en-GB", {
  timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short",
});
const descriptions = [
  ["duties", "Day-to-day duties"], ["responsibilities", "Responsibilities and expected outcomes"],
  ["authority", "Decision-making authority"], ["timeline", "Deadlines and review schedule"],
  ["payment", "Proposed payment terms"],
] as const;

export default function OrganizationPage() {
  return <Suspense fallback={<p>Opening company structure…</p>}><Organization/></Suspense>;
}

function Organization() {
  const params = useSearchParams();
  const section = params.get("tab");
  const holder = params.get("holder") || undefined;
  const { user, checkAuth } = useAuth();
  const [data, setData] = useState<Data>();
  const [historyPage, setHistoryPage] = useState(1);
  const [historySearch, setHistorySearch] = useState("");
  const [tab, setTab] = useState("Positions");
  const [positionSearch, setPositionSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(page = 1, search = "") {
    const query = new URLSearchParams({ page: String(page), search });
    const response = await fetch("/api/organization?" + query, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    setData(result);
    setHistoryPage(page);
    setHistorySearch(search);
  }
  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);
  useEffect(() => {
    setTab(section && ["Registrations", "Requests", "Audit history"].includes(section) ? section : "Positions");
  }, [section]);

  async function save(action: Command) {
    if (!data || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/organization", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: editor?.registration?.revision ?? data.revision, action, registration: !!editor?.registration }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          await load();
          if (editor?.registration) setEditor(undefined);
        }
        throw new Error(result.message);
      }
      if (action.action === "setup") {
        window.location.replace("/dashboard");
        return;
      }
      setEditor(undefined);
      if (editor?.registration || action.action === "approve" || (action.action === "create" && action.details.holder === data.actor.holder)) {
        await checkAuth();
      }
      await load();
      if (action.action === "delete" || action.action === "change" || (action.action === "create" && action.rank === 1)) {
        setTab("Requests");
      }
      setMessage(result.message);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return <p role="status">{message || "Opening company structure…"}</p>;
  const feedback = message && <p className="text-sm p-3 bg-orange-50 rounded-lg text-orange-900" role="status">{message}</p>;
  if (data.status) return <main className="max-w-4xl mx-auto space-y-5 text-slate-900">
    <header>
      <h1 className="text-3xl font-bold tracking-tight">Company structure</h1>
      <p className="text-slate-600 mt-1">System administration</p>
    </header>
    <section className={panel + " space-y-3"}>
      <h2 className="text-xl font-semibold">{data.status === "pending" ? "Waiting for founder registration" : "Company structure active"}</h2>
      {data.status === "pending" ? <p className="text-slate-700">
        The company Super Admin account <strong>{data.companyEmail}</strong> can register the seven founders here.
        The founders then nominate and select one CEO with four votes.
      </p> : <p className="text-slate-700">Select a company position to view its reporting line and requests.</p>}
      {user?.access && user.access.choices.length > 1 &&
        <Link className={mainButton} href="/dashboard/position">Switch access level</Link>}
    </section>
    {data.status === "active" && <RegistrationQueue key={holder} holder={holder} refresh={load}/>}
    <section className={panel + " space-y-4"}>
      <h2 className="font-semibold text-lg">Reporting levels</h2>
      <ol className="divide-y divide-slate-100">
        {ranks.slice(0, 8).map((rank, index) => <li key={rank} className="flex flex-wrap items-center gap-3 py-3">
          <span className="text-sm text-slate-500 w-14">Level {index}</span>
          <span className="font-medium">{rank}</span>
        </li>)}
      </ol>
      <p className="border-t pt-4 text-sm text-slate-700">
        Supervisors can create positions at lower levels and leave them vacant or assign them to themselves or another person.
      </p>
      <p className="text-sm text-slate-700">
        The CEO can create special positions. Board access requires four founder votes. Partners and stakeholders need a project share.
      </p>
    </section>
  </main>;
  if (!data.revision) return <main className="max-w-2xl mx-auto">
    <form className={panel + " space-y-4"} onSubmit={e => {
      e.preventDefault();
      const founders = new FormData(e.currentTarget).getAll("founder").map(String);
      if (new Set(founders).size !== founderCount) return setMessage("Choose seven different accounts.");
      if (confirm("Register these seven founders and activate the company structure? Staff will need a position for company access.")) {
        void save({ action: "setup", founders });
      }
    }}>
      <h1 className="text-2xl font-bold">Register the seven founders</h1>
      <p className="text-slate-600">Choose verified accounts for the owners. Once registered, the founders can nominate and vote for one CEO. Staff will need a position to access company records.</p>
      {Array.from({ length: founderCount }, (_, i) => <label className={label} key={i}>Founder {i + 1}
        <select name="founder" required className={field}><option value="">Choose account</option>
          {data.people.map(p => <option key={p._id} value={p._id}>{p.name} · {p.email}</option>)}
        </select>
      </label>)}
      {feedback}
      <button className={mainButton} disabled={busy}>Register founders</button>
    </form>
  </main>;

  const { actor, positions, pending, decisions } = data;
  const current = positions.find(p => p.id === selected) ?? actor;
  const person = (id: string) => !id ? "Vacant" : data.people.find(p => p._id === id)?.name || "Unavailable";
  const matches = positions.filter(p => [p.title, p.department, person(p.holder)].join(" ").toLowerCase().includes(positionSearch.trim().toLowerCase()));
  const positionName = (id: string) => {
    const p = positions.find(p => p.id === id) || data.supervisors.find(p => p.id === id);
    return p ? p.title + " · " + person(p.holder) : "Reporting officer";
  };
  const waiting = pending.some(r => r.target === current.id);
  const ceoChosen = positions.some(p => p.rank === 1) || pending.some(r => r.kind === "appoint");
  const childrenOf = (id: string) => positions.filter(p => p.parent === id && p.rank > 0).sort((a, b) => a.rank - b.rank);
  const firstLevel = ranks.findIndex((_, rank) => rank >= 2 && rank < 8 && canCreate(actor, rank));
  const tree = (position: Position): React.ReactNode => {
    const children = childrenOf(position.id);
    const item = <button onClick={() => setSelected(position.id)} aria-pressed={current.id === position.id}
      className={"text-left flex-1 min-w-0 py-2 px-3 rounded-lg " + (current.id === position.id
        ? "bg-orange-50 text-orange-900" : "hover:bg-slate-50")}>
      <span className="font-medium block break-words">{position.title}</span>
      <span className="text-xs text-slate-500">{person(position.holder)} {position.ends && " · Ends " + position.ends}</span>
    </button>;
    return <div key={position.id}>
      {children.length ? <details open>
        <summary className="flex cursor-pointer items-center gap-1 group [&::-webkit-details-marker]:hidden">
          <ChevronRight className="shrink-0 group-open:rotate-90" size={16}/>{item}
        </summary>
        <div className="ml-2 pl-3 border-l border-slate-200">{children.map(tree)}</div>
      </details> : <div className="flex pl-5">{item}</div>}
    </div>;
  };

  function reason(action: "delete" | "reject", id: string) {
    const value = prompt(action === "delete" ? "Why should this position be removed?" : "Why are you rejecting this request?");
    if (value?.trim()) void save(action === "delete" ? { action, target: id, reason: value } : { action, request: id, reason: value });
  }

  return <main className="max-w-7xl mx-auto space-y-6 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="font-bold text-3xl tracking-tight">Company structure</h1>
        <p className="text-slate-500 mt-1">{actor.title} · {actor.department}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {actor.rank === 1 && <button className={plainButton} onClick={() => setEditor({ rank: 8 })}>Add special position</button>}
        {actor.rank === 0 && !ceoChosen && <button className={plainButton} onClick={() => setEditor({ rank: 1 })}>
          <Plus size={18}/>Nominate CEO
        </button>}
        {firstLevel !== -1 && <button className={mainButton} onClick={() => setEditor({ rank: firstLevel })}>
          <Plus size={18}/>Create position
        </button>}
      </div>
    </header>
    <nav className="flex flex-wrap gap-5 border-b" aria-label="Company structure">
      {["Positions", ...(user?.access?.registrations || tab === "Registrations" ? ["Registrations"] : []), "Requests", "Audit history"].map(name => <button key={name} aria-current={name === tab}
        className={"border-b-2 pb-3 text-sm font-semibold " + (name === tab ? "border-orange-600 text-orange-700" : "border-transparent text-slate-500")}
        onClick={() => {
          setTab(name);
          window.history.replaceState(null, "", name === "Positions" ? "/dashboard/organization" : "?tab=" + encodeURIComponent(name));
        }}>{name === "Registrations" ? "Registration approvals" : name}{name === "Requests" && decisions.length > 0 && " (" + decisions.length + ")"}</button>)}
    </nav>
    {feedback}
    {tab === "Registrations" && user?.access?.registrations && <RegistrationQueue key={data.revision + ":" + holder} holder={holder} refresh={load}
      complete={registration => {
        setMessage("");
        const rank = registration.referral?.rank ?? (registration.role === "partner" && actor.rank === 1 ? 8 : 7);
        setEditor({ registration, rank });
      }}/>}
    {tab === "Registrations" && !user?.access?.registrations && <p>You have no registrations awaiting your review.</p>}
    {tab === "Positions" && <div className="grid lg:grid-cols-[minmax(290px,1fr)_minmax(0,1.6fr)] gap-5 items-start">
      <section className={panel + " text-sm"}>
        <h2 className="font-semibold flex gap-2 items-center mb-3"><FolderTree size={18}/>Reporting lines</h2>
        <input className={field + " mb-3"} type="search" placeholder="Search title, person or department" aria-label="Search positions"
          value={positionSearch} onChange={e => setPositionSearch(e.target.value)}/>
        {positionSearch.trim() ? <div className="space-y-2">
          {matches.length ? matches.map(p => <button key={p.id} onClick={() => setSelected(p.id)}
            className="text-left w-full rounded-lg hover:bg-orange-50 p-2">{p.title} · {person(p.holder)}<span className="block text-slate-500">{p.department}</span></button>) : <p>No matching positions.</p>}
        </div> : actor.rank === 0 ? <>
          <details open><summary className="cursor-pointer font-medium">Founders and owners</summary>
            <div className="pl-2">{positions.filter(p => p.rank === 0).map(tree)}</div>
          </details>
          {childrenOf("").map(tree)}
        </> : tree(actor)}
      </section>
      <section className={panel + " space-y-4"}>
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <h2 className="text-2xl font-semibold">{current.title}</h2>
          {waiting && <button className="text-orange-700 text-sm" onClick={() => setTab("Requests")}>Pending request</button>}
        </div>
        <p className="flex gap-2 items-center text-sm"><UserRound size={17}/>{person(current.holder)} · {current.department}</p>
        {current.parent && <p className="text-sm text-slate-600">Reports to {positionName(current.parent)}</p>}
        {current.rank > 0 && <PositionDetails position={current} person={person} parent={positionName}/>}
        {current.rank > 0 && !waiting && <div className="flex flex-wrap gap-2 pt-3 border-t">
          {canPropose(actor, current) && <button className={plainButton} onClick={() => setEditor({ rank: current.rank, position: current })}>{current.holder ? "Propose changes" : "Assign person"}</button>}
          <button className="text-red-700 px-3 text-sm" onClick={() => reason("delete", current.id)}>Request deletion</button>
        </div>}
      </section>
    </div>}
    {tab === "Requests" && <section className="space-y-4">
      {!pending.length && <p className={panel}>No open requests.</p>}
      {pending.map(r => <article className={panel + " space-y-3"} key={r.id}>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className="font-bold text-lg">{r.kind === "appoint" ? "CEO nomination" : r.kind === "delete" ? "Delete position" : "Change position"} · {(r.after ?? r.before)!.title}</h2>
          <span className="text-sm text-slate-500">{formatTime(r.requestedAt)}</span>
        </div>
        <p className="text-sm">{positionName(r.initiatedBy)} · {r.reason}</p>
        {boardAppointment(r) || r.kind === "appoint" || (r.kind === "change" && r.before?.rank === 1)
          ? <p>{r.approved.length} of {majority} required founder votes</p>
          : <p className="text-sm text-orange-800">Awaiting {requiresFounderReview(r)
            ? "founder approval" : nextReviewers(r).map(positionName).join(" and ")}</p>}
        {r.approved.length > 0 && <p className="text-sm text-emerald-800 flex items-center gap-2"><CircleCheck size={16}/>Approved by {r.approved.map(positionName).join(", ")}</p>}
        {r.bypassed.length > 0 && <p className="text-sm">Covered by senior approval · {r.bypassed.map(positionName).join(", ")}</p>}
        <details open={decisions.includes(r.id)}>
          <summary className="cursor-pointer text-sm font-medium">Review position details</summary>
          <div className="grid md:grid-cols-2 gap-5 pt-3">
            {r.before && <div><h3 className="font-semibold mb-2">Current position</h3><PositionDetails position={r.before} person={person} parent={positionName}/></div>}
            {r.after && <div><h3 className="font-semibold mb-2">Proposed position</h3><PositionDetails position={r.after} person={person} parent={positionName}/></div>}
          </div>
        </details>
        {decisions.includes(r.id) && <div className="flex flex-wrap gap-3">
          <button className={mainButton} disabled={busy} onClick={() => {
            if (r.kind !== "delete" || confirm("Permanently remove this position from the company structure?")) {
              void save({ action: "approve", request: r.id });
            }
          }}>{r.kind === "delete" ? "Approve deletion" : "Approve"}</button>
          <button className={plainButton} disabled={busy} onClick={() => reason("reject", r.id)}>Reject</button>
        </div>}
      </article>)}
    </section>}
    {tab === "Audit history" && <section className={panel}>
      <h2 className="font-semibold mb-4">Recent activity · Nairobi time</h2>
      <form className="flex flex-wrap gap-2 mb-4" onSubmit={e => {
        e.preventDefault();
        void load(1, String(new FormData(e.currentTarget).get("search"))).catch(error => setMessage(error.message));
      }}>
        <input name="search" type="search" maxLength={100} className={field + " !w-auto"} placeholder="Find a position" aria-label="Search history by position"/>
        <button className={mainButton}>Search</button>
        <button type="button" disabled={historyPage === 1} onClick={() => load(historyPage - 1, historySearch)}>Previous</button>
        <span className="self-center">Page {historyPage}</span>
        <button type="button" disabled={!data.more} onClick={() => load(historyPage + 1, historySearch)}>Next</button>
      </form>
      {data.audit.map((event, index) => <details key={index} className="py-3 border-t text-sm">
        <summary className="cursor-pointer"><strong>{event.action}</strong> · {event.subject} · {event.actor} · {formatTime(event.at)}</summary>
        <p className="pt-2">{person(event.by)} {event.reason} {event.message}</p>
        <div className="grid md:grid-cols-2 gap-5 mt-3">
          {event.before && <PositionDetails position={event.before} person={person} parent={positionName}/>}
          {event.after && <PositionDetails position={event.after} person={person} parent={positionName}/>}
        </div>
      </details>)}
    </section>}
    {editor && <PositionEditor data={data} editor={editor} busy={busy} close={() => setEditor(undefined)}
      save={save} feedback={feedback}/>}
  </main>;
}

function PositionDetails({ position: p, person, parent }: {
  position: Position; person: (id: string) => string; parent: (id: string) => string;
}) {
  return <dl className="text-sm space-y-3">
    <div><dt className="text-slate-500">Position</dt><dd>{p.title} · {person(p.holder)} · {p.department}</dd></div>
    <div><dt className="text-slate-500">Position level</dt><dd>{ranks[p.rank]}</dd></div>
    <div><dt className="text-slate-500">Reporting line</dt><dd>{p.parent ? parent(p.parent) : "Founders and owners"}</dd></div>
    {p.projectRole && <div>Projects · {p.projectRole}</div>}
    {p.appointment && <div><dt className="text-slate-500">Appointment</dt><dd>{p.appointment}</dd></div>}
    <div><dt className="text-slate-500">Term</dt><dd>{dates(p.starts)} to {p.ends ? dates(p.ends) : "ongoing"}</dd></div>
    {descriptions.map(([key, name]) => <div key={key}><dt className="text-slate-500">{name}</dt>
      <dd className="whitespace-pre-wrap break-words">{p[key]}</dd></div>)}
    {p.paymentOfficer && <div>May record payments</div>}
    {p.externalRelations && <div>Partners and subscribers</div>}
    {p.financialApproval && <div>May approve financial records in this reporting line</div>}
  </dl>;
}

function PositionEditor({ data, editor, busy, save, close, feedback }: {
  data: Data; editor: Editor; busy: boolean; save: (action: Command) => Promise<void>; close: () => void;
  feedback: React.ReactNode;
}) {
  const { position: p, registration } = editor;
  const { actor, supervisors } = data;
  const eligible = registration?.supervisors || [];
  const initial = eligible.find(s => s.id === registration?.referral?.supervisor) ??
    eligible.find(s => s.id === actor.id) ?? eligible[0];

  const [department, setDepartment] = useState(registration?.referral?.department || p?.department || initial?.department || actor.department);
  const [rank, setRank] = useState(editor.rank);
  const candidates = registration
    ? eligible.filter(s => canAssignRegistrationLevel(actor, s, rank))
    : data.positions.filter(s => data.reporting.includes(s.id)).map(s => ({
      ...s, name: data.people.find(person => person._id === s.holder)?.name || "Unavailable",
    }));
  const matches = reportingOptions(candidates, rank, department);
  const supervisor = matches.length === 1 ? matches[0] : undefined;
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const departmentNames = [...new Set([...Object.keys(departments), ...data.positions.map(position => position.department)])];
  const [holder, setHolder] = useState(registration?.holder || p?.holder || "");
  const [search, setSearch] = useState("");
  const options = data.people.filter(person => person._id === holder ||
    [person.name, person.pfNumber, person.email].join(" ").toLowerCase().includes(search.toLowerCase()));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason"));
    form.delete("reason");
    if (!form.get("projectRole")) form.delete("projectRole");
    const details = {
      ...Object.fromEntries(form), holder, financialApproval: form.has("financialApproval"),
      paymentOfficer: form.has("paymentOfficer"), externalRelations: form.has("externalRelations"),
      parent: rank === 1 ? "" : form.get("parent") || supervisor?.id || actor.id,
    } as Details;
    const action: Command = p ? { action: "change", target: p.id, details, reason }
      : { action: "create", rank, details };
    void save(action);
  }

  function fillOnboarding(form: HTMLFormElement) {
    const title = String(new FormData(form).get("title") || ranks[rank]).trim();
    const defaults = {
      duties: "Carry out the tasks assigned by the supervisor for the " + title + " position.",
      responsibilities: "Report progress and raise issues with the supervisor in " + department + ".",
      authority: "Work within the assigned scope and refer decisions outside it to the supervisor.",
      timeline: "Follow the deadlines agreed for each assignment and review progress with the supervisor.",
      payment: "Payment terms are subject to a separate agreement.",
    };
    for (const [key] of descriptions) {
      const field = form.elements.namedItem(key);
      if (field instanceof HTMLTextAreaElement && !field.value.trim()) field.value = defaults[key];
    }
  }

  const chooseLevel = !p && rank > 1 && rank < 8;
  return <Drawer title={registration ? "Review registration" : chooseLevel ? "Create position" : (p ? "Change " : rank === 1 ? "Nominate " : "Create ") + ranks[rank]} close={close}>
    <form onSubmit={submit} className="space-y-4 text-sm">
      {registration && <div className="rounded-xl bg-blue-50 p-4 space-y-1">
        <p className="font-semibold">{registration.name} · {registration.pfNumber}</p>
        <p className="break-words">{registration.email}</p>
        <p>{registration.profileComplete ? "Profile complete" : "Profile completion is required before workspace access."}</p>
      </div>}
      {(chooseLevel || registration) && <label className={label}>Position level
        <select className={field} value={rank} onChange={e => setRank(Number(e.target.value))}>
          {ranks.map((name, level) => level > 1 && (registration
            ? eligible.some(s => canAssignRegistrationLevel(actor, s, level)) : level < 8 && canCreate(actor, level)) &&
            <option key={name} value={level}>{name}</option>)}
        </select>
      </label>}
      <label className={label}>Position title
        <input name="title" className={field} required maxLength={100} defaultValue={registration?.referral?.title ?? p?.title ?? (rank === 1 ? "CEO" : registration?.role === "partner" && rank === 8 ? "Partner" : "")}
          placeholder="Enter a position title"/>
      </label>
      {rank === 1 && <label className={label}>Selection method<select className={field} name="appointment" defaultValue={p?.appointment}>
        {appointmentMethods.map(t => <option key={t}>{t}</option>)}
      </select></label>}
      {!registration && <>
      <label className={label}>Find a verified account<input type="search" className={field} value={search}
        placeholder="Name or PF number" onChange={e => setSearch(e.target.value)}/></label>
      {rank > 1 && rank < 8 && <button type="button" className="text-orange-700 font-semibold hover:underline"
        onClick={() => setHolder(actor.holder)}>Assign to me</button>}
      <select className={field} required={!!p?.holder} aria-label="Position holder" value={holder} onChange={e => setHolder(e.target.value)}>
        <option value="">{p?.holder ? "Choose a person" : "Vacant (assign later)"}</option>
        {options.map(person => <option key={person._id} value={person._id}>{person.name} {person.pfNumber} {person.email}</option>)}
      </select>
      </>}
      {rank > 1 && rank < 8 && holder === actor.holder && <p className="text-slate-600">
        This position reports to your {actor.title} role. Use Switch access level to work in either position.
      </p>}
      {rank === 1 && <p className="text-slate-500">A new candidate can register at /auth and verify their email before nomination. Four founder votes are required.</p>}
      <label className={label}>Department
        <input name="department" list="departmentNames" required minLength={2} maxLength={100} className={field}
          value={department} onChange={event => setDepartment(event.target.value)} placeholder="Choose or enter a department"/>
        <datalist id="departmentNames">
          {departmentNames.map(d => <option key={d} value={d}/>)}
        </datalist>
        <span className="block text-slate-600 font-normal">Select an existing department or type a new name.</span>
      </label>
      {!p && rank > 1 && (rank < 8 || registration) && <div className={label}>
        <span>Reports to</span>
        {supervisor ? <p className="font-normal">{supervisor.title} &middot; {supervisor.department} &middot; {supervisor.name}</p>
          : matches.length ? <select name="parent" required className={field} key={matches.map(s => s.id).join(",")}>
            <option value="">Choose a senior officer</option>
            {matches.map(s => <option key={s.id} value={s.id}>{s.title} &middot; {s.name}</option>)}
          </select> : <p className="text-red-700 font-normal">No active senior officer is available in your reporting line for this department.</p>}
      </div>}
      {p && rank > 1 && <label className={label}>Reports to<select name="parent" className={field} defaultValue={p.parent}>
        {supervisors.filter(s => s.holder && canCreate(s, rank)).map(s =>
          <option key={s.id} value={s.id}>{s.title} · {s.department} · {data.people.find(a => a._id === s.holder)?.name}</option>)}
      </select></label>}
      <div className="grid sm:grid-cols-2 gap-3">
        <label className={label}>Start date<input className={field} required name="starts" type="date" defaultValue={p?.starts || today} max={registration ? today : undefined}/></label>
        <label className={label}>End date (optional)<input className={field} name="ends" type="date" defaultValue={p?.ends} min={registration ? today : undefined}/></label>
      </div>
      {registration && rank >= 3 && rank <= 7 && <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <h3 className="font-semibold">Position details</h3>
        <button type="button" className={plainButton} onClick={event => fillOnboarding(event.currentTarget.form!)}>
          Fill onboarding details
        </button>
        <p className="text-slate-600">Fill empty fields with a starting outline, then review and edit it before approval.</p>
      </div>}
      {descriptions.map(([key, name]) => <label className={label} key={key}>{name}
        <textarea name={key} className={field} rows={3} required minLength={3} maxLength={1500} defaultValue={p?.[key]}/>
      </label>)}
      {rank < 7 && <label className="flex gap-2 items-center"><input type="checkbox" name="financialApproval" defaultChecked={p?.financialApproval}/>
        Allow financial approvals in this reporting line</label>}
      {rank < 7 && <label className="flex gap-2 items-center"><input type="checkbox" name="paymentOfficer" defaultChecked={p?.paymentOfficer}/>
        Record payments after independent approval</label>}
      {rank < 7 && <label className="flex gap-2 items-center"><input type="checkbox" name="externalRelations" defaultChecked={p?.externalRelations}/>
        Manage partners and view subscribers</label>}
      {rank === 8 && <label className={label}>Project access
        <select className={field} name="projectRole" defaultValue={p?.projectRole || (registration?.role === "partner" ? "Partner" : "")}>
          <option value="">Sign-in only</option>
          {projectRoles.filter(role => p || !["Director", "Shareholder"].includes(role)).map(role => <option key={role}>{role}</option>)}
        </select>
        <span className="block font-normal text-slate-600">Create the position first to request Director or Shareholder access. Four founders must approve.</span>
      </label>}
      {p && <label className={label}>Reason for change<textarea name="reason" className={field} required minLength={3} maxLength={500}/></label>}
      {feedback}
      <button className={mainButton} disabled={busy || (!p && rank > 1 && (rank < 8 || !!registration) && !matches.length)}>{p ? "Submit for approval" : rank === 1 ? "Submit nomination" : registration ? "Approve registration" : "Create position"}</button>
    </form>
  </Drawer>;
}
