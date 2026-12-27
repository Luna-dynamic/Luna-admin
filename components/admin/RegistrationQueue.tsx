"use client";

import { useEffect, useState, type FormEvent } from "react";
import { RefreshCw, UserRound, UserRoundPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { canCreate, ranks, type Details } from "@/lib/organization";
import { requests, stages, type Stage, type Registration, type RequestKind } from "@/lib/registrations";
import { dates, Drawer, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";

const endpoint = "/api/organization/registrations";
const label = "block space-y-1 font-medium";
type Candidate = {
  holder: string; name: string; email: string; pfNumber?: string; createdAt: string;
  profileComplete: boolean; current: boolean; stage: Stage; status?: RequestKind; reviewer?: string; advice: boolean;
};
type Officer = { id: string; name: string; title: string; department: string; rank: number };
type Profile = {
  name: string; email: string; phone?: string; createdAt: string; pfNumber?: string; complete: boolean;
  photo: boolean; country?: string; city?: string; postalCode?: string; dateOfBirth?: string;
  idKind?: string; identitySubmitted: boolean;
};
type Review = {
  revision: number; review: string; stage: Stage; current: boolean; warning: string; profile: Profile;
  assignment?: { rank?: number; title?: string; department?: string; supervisor?: Officer; vp?: Officer; details?: Details; advice?: string };
  request?: Registration["request"]; responses: NonNullable<Registration["responses"]>;
  supervisors: (Officer & { vp: Officer })[];
};

const fields = [
  ["duties", "Day-to-day duties"], ["responsibilities", "Responsibilities and expected outcomes"],
  ["authority", "Decision-making authority"], ["timeline", "Deadlines and review schedule"], ["payment", "Proposed payment terms"],
] as const;

async function request(path: string, body?: object) {
  const response = await fetch(endpoint + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.message || "Unable to load the registration. Try again.");
  return result;
}

export function RegistrationQueue({ refresh, holder }: { holder?: string; refresh: () => Promise<void> }) {
  const { checkAuth } = useAuth();
  const [queue, setQueue] = useState<{ oversight: boolean; rows: Candidate[] }>();
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [filterId, setFilterId] = useState(holder);
  const [selected, setSelected] = useState<{ holder: string; review: Review }>();
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setQueue(await request("")); }
    catch (error) { setMessage((error as Error).message); }
  }

  useEffect(() => {
    if (selected) return;
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => clearInterval(timer);
  }, [selected]);

  async function open(id: string) {
    setBusy(true);
    setMessage("");
    try { setSelected({ holder: id, review: await request("?holder=" + id) }); }
    catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  async function submit(action: object) {
    if (busy || !selected) return;
    setBusy(true);
    setMessage("");
    const { holder, review } = selected;
    try {
      const result = await request("", { holder, revision: review.revision, review: review.review, action });
      setSelected(undefined);
      setMessage(result.message);
      await Promise.all([refresh(), checkAuth()]);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  const rows = queue?.rows.filter(person => (!filterId || person.holder === filterId) &&
    [person.name, person.email, person.pfNumber].join(" ").toLowerCase().includes(search.trim().toLowerCase())) || [];
  return <section className={panel + " space-y-4"}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-semibold text-xl"><UserRoundPlus size={20} className="text-blue-700"/>
        Registration approvals {queue && <span className="text-sm bg-blue-50 text-blue-900 rounded-full px-3 py-1">{queue.rows.length}</span>}
      </h2>
      <button className={plainButton} disabled={busy} onClick={load}><RefreshCw size={16}/>Refresh</button>
    </div>
    <p className="text-sm text-slate-600">{queue?.oversight
      ? "Registration status is available here. Select a company position to review profiles and make decisions."
      : "Open the applicant’s profile first. The assigned supervisor, their Vice President and the HR Vice President review the registration in order."}</p>
    {filterId && <button className="text-sm text-blue-700 font-medium" onClick={() => setFilterId(undefined)}>Show all registrations</button>}
    {!filterId && !!queue?.rows.length && <input type="search" aria-label="Search registrations" className={field}
      placeholder="Search by name, staff number or email" value={search} onChange={e => setSearch(e.target.value)}/>}
    {message && !selected && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    {queue && !rows.length && <p className="text-sm text-slate-600">{filterId ? "This registration is no longer in your queue." : search ? "No matching registrations." : "No registrations awaiting review."}</p>}
    {rows.map(person => <article key={person.holder} className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-100 pt-4">
      <div className="min-w-0 space-y-1">
        <h3 className="font-semibold break-words">{person.name}</h3>
        <p className="text-sm text-slate-600 break-words">{[person.pfNumber, person.email, dates(person.createdAt)].filter(Boolean).join(" · ")}</p>
        <p className="text-sm text-blue-900">{person.status ? requests[person.status] : stages[person.stage]}
          {person.reviewer && " · " + person.reviewer}{person.current && !person.status && " · Your review"}</p>
        {!person.profileComplete && <p className="text-sm text-red-700">Profile incomplete</p>}
        {person.advice && <p className="text-sm text-blue-700">Recommendations received</p>}
      </div>
      {!queue?.oversight && <button className={person.current ? mainButton : plainButton} disabled={busy} onClick={() => open(person.holder)}>
        <UserRound size={16}/>View profile
      </button>}
    </article>)}
    {selected && <ProfileReview {...selected} submit={submit} busy={busy} message={message} close={() => {
      if (!busy) { setSelected(undefined); setMessage(""); }
    }}/>}
  </section>;
}

type ActionProps = { review: Review; holder: string; submit: (action: object) => Promise<void>; busy: boolean };

function ProfileReview({ review, holder, submit, busy, close, message }: ActionProps & { close: () => void; message: string }) {
  const { profile, stage, assignment, current, warning } = review;
  const [decision, setDecision] = useState<"refer" | "supervisor" | "request" | "advise">();
  const path = endpoint + "?holder=" + holder;
  const details = [
    ["Email", profile.email], ["Phone", profile.phone], ["Staff number", profile.pfNumber],
    ["Date of birth", profile.dateOfBirth && dates(profile.dateOfBirth)],
    ["Location", [profile.city, profile.country, profile.postalCode].filter(Boolean).join(", ")],
    ["Identity document", profile.idKind && profile.identitySubmitted ? profile.idKind + " submitted" : ""],
    ["Registered", dates(profile.createdAt)],
  ];
  const blocked = !profile.complete || !!review.request || !!warning;
  return <Drawer title="Applicant profile" close={close}>
    <div className="space-y-5 text-sm">
      <header className="flex items-center gap-4">
        {profile.photo ? <img src={path + "&photo=1"} alt="Applicant photo" className="h-20 w-20 rounded-2xl object-cover"/> :
          <UserRound className="h-16 w-16 rounded-2xl bg-blue-50 p-3 text-blue-700"/>}
        <div className="min-w-0 break-words">
          <h3 className="font-bold text-xl">{profile.name}</h3>
          <p className="text-blue-700">{stages[stage]}</p>
          <p className={profile.complete ? "text-emerald-700" : "text-red-700"}>{profile.complete ? "Profile complete" : "Profile incomplete"}</p>
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4">
        {details.map(([key, value]) => <div key={key} className="min-w-0 break-words">
          <dt className="text-slate-500">{key}</dt><dd className="font-medium">{value || "Not provided"}</dd>
        </div>)}
      </dl>
      {assignment?.title && <section className="space-y-1 rounded-xl bg-blue-50 p-4">
        <h3 className="font-semibold">{assignment.title} · {assignment.department}</h3>
        <p>Supervisor · {assignment.supervisor?.name || "Unavailable"} · {assignment.supervisor?.title}</p>
        <p>Vice President · {assignment.vp?.name || "Unavailable"} · {assignment.vp?.title}</p>
        {assignment.details && <details open className="pt-2">
          <summary className="cursor-pointer font-semibold">Position details</summary>
          <p className="pt-2">Starts {dates(assignment.details.starts)}{assignment.details.ends && " · Ends " + dates(assignment.details.ends)}</p>
          {fields.map(([key, text]) => <div key={key} className="mt-2"><p className="font-medium">{text}</p>
            <p className="whitespace-pre-wrap break-words">{assignment.details?.[key]}</p></div>)}
        </details>}
      </section>}
      {assignment?.advice && <p className="rounded-lg bg-blue-50 p-3 whitespace-pre-wrap break-words">Recommendations · {assignment.advice}</p>}
      {review.request && <div className="rounded-lg bg-orange-50 p-3">
        <h3 className="font-semibold">{requests[review.request.kind]}</h3>
        <p className="whitespace-pre-wrap break-words">{review.request.message}</p>
        {review.request.meeting && <p>{new Date(review.request.meeting).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" })} · Nairobi time</p>}
      </div>}
      {review.responses.map(reply => <div key={reply.at} className="rounded-lg border border-blue-100 p-3">
        <h3 className="font-semibold">Applicant response · {dates(reply.at)}</h3>
        <p className="whitespace-pre-wrap break-words">{reply.message}</p>
        {reply.files.map(file => <a key={file.id} href={path + "&file=" + file.id} download className="block text-blue-700 underline break-words">{file.name}</a>)}
      </div>)}
      {warning && <p className="text-red-700">{warning}</p>}
      {message && <p role="alert" className="text-red-700">{message}</p>}
      {!current && !review.request && <p className="text-slate-600">This review is with another officer.</p>}
      {current && !decision && <div className="flex flex-wrap gap-2 border-t pt-4">
        {!blocked && stage === "intake" && <button className={mainButton} onClick={() => setDecision("refer")}>Assign supervisor</button>}
        {!blocked && stage === "supervisor" && <button className={mainButton} onClick={() => setDecision("supervisor")}>Review position and approve</button>}
        {!blocked && (stage === "vp" || stage === "hr") && <button className={mainButton} disabled={busy} onClick={() => submit({ type: "approve" })}>
          {stage === "vp" ? "Approve and send to HR" : "Verify and complete registration"}
        </button>}
        {review.request && ["hold", "meeting"].includes(review.request.kind) && <button className={mainButton} disabled={busy}
          onClick={() => submit({ type: "resume" })}>Resume review</button>}
        {stage !== "intake" && <button className={plainButton} disabled={busy} onClick={() => setDecision("advise")}>Recommend changes</button>}
        <button className={plainButton} disabled={busy} onClick={() => setDecision("request")}>Request information, hold or decline</button>
      </div>}
      {decision === "refer" && <Assignment review={review} holder={holder} submit={submit} busy={busy}/>}
      {decision === "supervisor" && <SupervisorApproval review={review} holder={holder} submit={submit} busy={busy}/>}
      {(decision === "advise" || decision === "request") && <Feedback advise={decision === "advise"} incomplete={!profile.complete} submit={submit} busy={busy}/>}
      {decision && <button className={plainButton} onClick={() => setDecision(undefined)} disabled={busy}>Back to profile</button>}
    </div>
  </Drawer>;
}

function Assignment({ review, submit, busy }: ActionProps) {
  const previous = review.assignment;
  const [id, setId] = useState(previous?.supervisor?.id || "");
  const supervisor = review.supervisors.find(p => p.id === id);
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit({ type: "refer", supervisor: id, rank: Number(form.get("rank")), title: form.get("title"), department: form.get("department") });
  }}>
    <label className={label}>Supervisor
      <select required className={field} value={id} onChange={e => setId(e.target.value)}>
        <option value="">Choose a supervisor</option>
        {review.supervisors.map(s => <option key={s.id} value={s.id}>{s.name} ? {s.title} ? {s.department}</option>)}
      </select>
    </label>
    {supervisor && <div key={id} className="space-y-4">
      <p>Next reviewer ? {supervisor.vp.name} ? {supervisor.vp.title}</p>
      <label className={label}>Position level
        <select required className={field} name="rank" defaultValue={previous?.rank && canCreate(supervisor, previous.rank) ? previous.rank : 7}>
          {ranks.map((name, rank) => canCreate(supervisor, rank) && <option key={rank} value={rank}>{name}</option>)}
        </select>
      </label>
      <label className={label}>Position title<input required className={field} name="title" maxLength={100} defaultValue={previous?.title}/></label>
      <label className={label}>Department<input required className={field} name="department" minLength={2} maxLength={100}
        defaultValue={previous?.department || supervisor.department}/></label>
    </div>}
    <button className={mainButton} disabled={!supervisor || busy}>Send to supervisor</button>
  </form>;
}

function SupervisorApproval({ review, holder, submit, busy }: ActionProps) {
  const assignment = review.assignment!;
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const defaults = {
    duties: "Carry out the tasks assigned for the " + assignment.title + " position.",
    responsibilities: "Report progress and raise issues with the supervisor in " + assignment.department + ".",
    authority: "Work within the assigned scope and refer decisions outside it to the supervisor.",
    timeline: "Follow agreed deadlines and review progress with the supervisor.",
    payment: "Payment terms are subject to a separate agreement.",
  };
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const details = { ...Object.fromEntries(form), holder, parent: assignment.supervisor?.id, title: assignment.title,
      department: assignment.department, financialApproval: false };
    void submit({ type: "approve", proposal: { action: "create", rank: assignment.rank, details } });
  }}>
    <div className="grid grid-cols-2 gap-3">
      <label className={label}>Start date<input className={field} type="date" name="starts" required max={today} defaultValue={today}/></label>
      <label className={label}>End date (optional)<input className={field} type="date" name="ends" min={today}/></label>
    </div>
    <button type="button" className={plainButton} onClick={event => {
      for (const [key] of fields) {
        const area = event.currentTarget.form?.elements.namedItem(key);
        if (area instanceof HTMLTextAreaElement && !area.value.trim()) area.value = defaults[key];
      }
    }}>Fill onboarding details</button>
    {fields.map(([key, name]) => <label key={key} className={label}>{name}
      <textarea className={field} name={key} rows={2} required minLength={3} maxLength={1500}/>
    </label>)}
    <button className={mainButton} disabled={busy}>Approve and send to Vice President</button>
  </form>;
}

function Feedback({ advise, incomplete, submit, busy }: { advise: boolean; incomplete: boolean; submit: ActionProps["submit"]; busy: boolean }) {
  const [kind, setKind] = useState<RequestKind>(incomplete ? "profile" : "details");
  const labels = { details: "Request additional details", documents: "Request documents", meeting: "Request a meeting",
    profile: "Request profile completion", hold: "Place on hold", declined: "Decline registration" };
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const message = String(form.get("message"));
    const meeting = kind === "meeting" ? String(form.get("meeting")) + ":00+03:00" : undefined;
    void submit(advise ? { type: "advise", message } : { type: "request", kind, message, meeting });
  }}>
    {!advise && <label className={label}>Decision
      <select className={field} value={kind} onChange={e => setKind(e.target.value as RequestKind)}>
        {Object.entries(labels).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
      </select>
    </label>}
    {!advise && kind === "meeting" && <label className={label}>Meeting time (Nairobi)
      <input type="datetime-local" name="meeting" required className={field}/>
    </label>}
    <label className={label}>{advise ? "Recommendations for the assigning officer" : "Message to the applicant"}
      <textarea className={field} name="message" rows={4} required minLength={3} maxLength={750}
        placeholder={advise ? "Explain what should change" : kind === "meeting" ? "Include the location or meeting link and the purpose" :
          kind === "documents" ? "List each document you need" : "Explain the decision and what the applicant should do next"}/>
    </label>
    <p className="text-slate-600">{advise ? "This returns the case for supervisor assignment." :
      "The applicant will receive this message by email."}</p>
    <button className={advise || kind !== "declined" ? mainButton : mainButton + " bg-red-700 hover:bg-red-800"} disabled={busy}>
      {advise ? "Send recommendations" : labels[kind]}
    </button>
  </form>;
}
