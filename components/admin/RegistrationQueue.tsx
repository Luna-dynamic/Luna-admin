"use client";

import DepartmentPicker from "./DepartmentPicker";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Mail, RefreshCw, UserRound, UserRoundPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { canCreate, ranks, type Details } from "@/lib/organization";
import { documentLabels, documentTypes, type DocumentType } from "@/lib/membershipTemplates";
import { requests, stages, type Stage, type Registration, type RequestKind } from "@/lib/registrations";
import { dates, Drawer, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";

const endpoint = "/api/organization/registrations";
const label = "block space-y-1 font-medium";
type Candidate = {
  holder: string; name: string; email?: string; pfNumber?: string; createdAt: string;
  nomination: boolean; chooseVP: boolean; canAssign: boolean; completed?: boolean;
  profileComplete: boolean; current: boolean; stage: Stage; status?: RequestKind; reviewer?: string; advice: boolean;
};
type Officer = { id: string; name: string; title: string; department: string; rank: number };
type Profile = {
  name: string; email?: string; phone?: string; createdAt: string; pfNumber?: string; complete: boolean;
  photo: boolean; country?: string; city?: string; postalCode?: string; dateOfBirth?: string;
  idKind?: string; identitySubmitted: boolean;
};
type Review = {
  revision: number; review: string; stage: Stage; current: boolean; warning: string; profile: Profile;
  assignment?: { rank?: number; title?: string; department?: string; supervisor?: Officer; vp?: Officer; details?: Details; advice?: string; project?: Registration["project"] };
  projectOptions: { id: string; name: string; relationship: string; departments: { id: string; name: string }[] }[];
  request?: Registration["request"]; responses: NonNullable<Registration["responses"]>;
  departmentNames?: string[];
  supervisors: (Officer & { vp?: Officer; reviewingVPs: string[] })[];
  canAssign: boolean; reviewers: Officer[]; recipients: Officer[];
  actor: string; intake: boolean; hr: boolean; completedAt?: string; documentVersion?: number; documentPosition?: string; canResend?: boolean; suggestionOnly: boolean; canSuggest: boolean; chooseVP: boolean;
  nominations: { kind: "nominate" | "consult"; by: Officer; target: Officer; message: string; at: string }[];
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
  const [queue, setQueue] = useState<{ oversight: boolean; intake: boolean; hr: boolean; rows: Candidate[] }>();
  const [archive, setArchive] = useState(false);
  const [documents, setDocuments] = useState(false);
  const [delivery, setDelivery] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [filterId, setFilterId] = useState(holder);
  const [selected, setSelected] = useState<{ holder: string; review: Review }>();
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setQueue(await request(archive ? "?archive=1" : "")); }
    catch (error) { setMessage((error as Error).message); }
  }

  useEffect(() => {
    if (selected) return;
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => clearInterval(timer);
  }, [selected, archive]);

  async function open(id: string) {
    setBusy(true);
    setMessage("");
    try { setSelected({ holder: id, review: await request("?holder=" + id + (archive ? "&archive=1" : "")) }); }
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
        {archive ? "Completed registrations" : "Registration approvals"} {queue && <span className="text-sm bg-blue-50 text-blue-900 rounded-full px-3 py-1">{queue.rows.length}</span>}
      </h2>
      <div className="flex flex-wrap gap-2">
        {queue?.hr && <button className={mainButton} onClick={() => setDocuments(true)}>Membership documents</button>}
        <button className={plainButton} onClick={() => setDelivery(true)}><Mail size={16}/>Email delivery</button>
        <button className={plainButton} disabled={busy} onClick={load}><RefreshCw size={16}/>Refresh</button>
      </div>
    </div>
    {queue?.hr && <button className={plainButton}
      onClick={() => { setArchive(!archive); setSearch(""); setFilterId(undefined); setMessage(""); }}>
      {archive ? "Back to approvals" : "Completed registrations"}
    </button>}
    <p className="text-sm text-slate-600">{queue?.oversight
      ? "System access shows registration status. Choose a company position to review profiles and make decisions."
      : queue?.hr ? "HR can view applicant profiles and documents throughout registration and after completion."
      : queue?.intake ? "Open a profile to assign a supervisor anywhere in the company, request advice or review a recommendation."
      : "Open an applicant summary to request supervision or recommend an officer. Assigned supervisors can review the full profile."}</p>
    {queue?.oversight && <a className={plainButton} href="/dashboard/position">Switch access level</a>}
    {filterId && <button className="text-sm text-blue-700 font-medium" onClick={() => setFilterId(undefined)}>Show all registrations</button>}
    {!filterId && !!queue?.rows.length && <input type="search" aria-label="Search registrations" className={field}
      placeholder="Search by name, staff number or email" value={search} onChange={e => setSearch(e.target.value)}/>}
    {message && !selected && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    {queue && !rows.length && <p className="text-sm text-slate-600">{filterId ? "This registration is no longer in your queue." : search ? "No matching registrations." : archive ? "No completed registrations." : "No registrations awaiting review."}</p>}
    {rows.map(person => <article key={person.holder} className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-100 pt-4">
      <div className="min-w-0 space-y-1">
        <h3 className="font-semibold break-words">{person.name}</h3>
        <p className="text-sm text-slate-600 break-words">{[person.pfNumber, person.email, dates(person.createdAt)].filter(Boolean).join(" · ")}</p>
        <p className="text-sm text-blue-900">{person.completed ? "Registration completed" : person.status ? requests[person.status] : stages[person.stage]}
          {person.reviewer && " · " + person.reviewer}{person.current && !person.status && " · Your review"}</p>
        {!person.profileComplete && <p className="text-sm text-red-700">Profile incomplete · Required for final HR verification</p>}
        {person.canAssign && !person.current && <p className="text-sm text-blue-700">{person.stage === "intake" ? "You can assign a supervisor" : "You can change the supervisor"}</p>}
        {person.chooseVP && <p className="text-sm text-blue-700">Choose a reviewing Vice President</p>}
        {(person.advice || person.nomination) && <p className="text-sm text-blue-700">Supervision requests and recommendations</p>}
      </div>
      {!queue?.oversight && <button className={person.current ? mainButton : plainButton} disabled={busy} onClick={() => open(person.holder)}>
        <UserRound size={16}/>{queue?.hr || queue?.intake || person.current ? "View profile" : "View applicant summary"}
      </button>}
    </article>)}
    {documents && <MemberDocuments close={() => setDocuments(false)}/>}
    {delivery && <EmailDelivery close={() => setDelivery(false)}/>}
    {selected && <ProfileReview {...selected} submit={submit} busy={busy} message={message} close={() => {
      if (!busy) { setSelected(undefined); setMessage(""); }
    }}/>}
  </section>;
}

type Delivery = {
  id: string; title: string; recipient: string; at: string; status: string; problem: string; event: string; retry: boolean;
};
const deliveryLabels: Record<string, string> = {
  superseded: "Replaced by a newer message",
  failed: "Failed", retry: "Awaiting retry", pending: "Queued", sending: "Sending", skipped: "Skipped",
  sent: "Accepted by Resend", delivered: "Delivered to recipient’s mail server", bounced: "Recipient server rejected the email",
  delivery_delayed: "Delivery delayed", opened: "Opened", clicked: "Link clicked", complained: "Reported as spam",
  queued: "Queued by Resend", suppressed: "Suppressed by Resend", canceled: "Cancelled",
};

function EmailDelivery({ close }: { close: () => void }) {
  const [log, setLog] = useState<{ records: Delivery[]; provider: string }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(id?: string) {
    setBusy(true);
    setMessage("");
    try {
      if (id) setMessage((await request("/delivery", { id })).message);
      setLog(await request("/delivery"));
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);

  return <Drawer title="Email delivery" close={close}>
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <p className="text-slate-600">Recent registration emails</p>
        <button className={plainButton} disabled={busy} onClick={() => load()}><RefreshCw size={16}/>Refresh</button>
      </div>
      {message && <p role="status">{message}</p>}
      {log?.provider && <p className="rounded-lg bg-orange-50 p-3 text-orange-900">{log.provider}</p>}
      {log?.records.length === 0 && <p>No registration emails found.</p>}
      {log?.records.map(item => <article key={item.id} className="space-y-1 border-t border-blue-100 pt-3">
        <h3 className="font-semibold break-words">{item.title}</h3>
        <p className="text-slate-600">{item.recipient} · {new Date(item.at).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" })}</p>
        <p className={item.problem || ["bounced", "failed", "suppressed"].includes(item.event) ? "text-red-700" : "text-blue-900"}>
          {deliveryLabels[item.event || item.status] || item.event || item.status}
          {item.status === "sent" && (!item.event || item.event === "sent") && " · Delivery unconfirmed"}
        </p>
        {item.problem && <p className="text-red-700">{item.problem}</p>}
        {item.retry && <button disabled={busy} className="text-blue-700 underline" onClick={() => load(item.id)}>Retry email</button>}
      </article>)}
    </div>
  </Drawer>;
}

type ActionProps = { review: Review; holder: string; submit: (action: object) => Promise<void>; busy: boolean };

function Recipients({ officers, heading }: { officers: Officer[]; heading: string }) {
  return <section className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-blue-950">
    <h4 className="text-sm font-medium text-blue-800">{heading}</h4>
    {officers.map(officer => <div key={officer.id} className="flex items-start gap-2">
      <UserRound size={18} className="mt-0.5 shrink-0 text-blue-700"/>
      <div className="min-w-0 break-words">
        <p className="font-semibold">{officer.name}</p>
        <p className="text-sm">{officer.title} · {officer.department}</p>
      </div>
    </div>)}
  </section>;
}

function IdentityNumber({ path }: { path: string }) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    if (number) { setNumber(""); return; }
    setBusy(true);
    setError("");
    try { setNumber((await request(path.slice(endpoint.length) + "&identity=1")).number); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-3">
    <button type="button" className={plainButton} disabled={busy} onClick={toggle}>
      {number ? "Hide identity number" : "View identity number"}
    </button>
    {number && <span className="font-semibold break-all">{number}</span>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </div>;
}

type Member = {
  id: string; name: string; email: string; pfNumber?: string; version?: number; position?: string; blocked: string;
  roles: { id: string; title: string; department: string }[];
};

function MemberDocuments({ close, initial }: { close: () => void; initial?: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initial || "");
  const [message, setMessage] = useState("");
  async function load() {
    try { setMembers((await request("/documents")).rows); setMessage(""); }
    catch (error) { setMessage((error as Error).message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const rows = members.filter(p => [p.name, p.pfNumber, p.email].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <Drawer title="Membership documents" close={close}>
    <div className="space-y-4">
      <input type="search" aria-label="Search members" placeholder="Search name, PF number or email" className={field}
        value={query} onChange={event => setQuery(event.target.value)}/>
      {message && <p role="alert">{message}</p>}
      {rows.map(p => <article key={p.id} className="border-b pb-4 space-y-2">
        <button className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
          aria-expanded={selected === p.id} onClick={() => setSelected(selected === p.id ? "" : p.id)}>
          <span><strong>{p.name}</strong><span className="block text-sm text-slate-600">{p.pfNumber} {p.email}</span></span>
          <span className="text-sm text-blue-800">{p.version ? "Issued documents" : "Not issued"}</span>
        </button>
        {selected === p.id && <IssuedDocuments member={p} refresh={load}/>}
      </article>)}
      {!rows.length && !message && <p>{loading ? "Loading members..." : members.length ? "No matching members." : "No members to show."}</p>}
    </div>
  </Drawer>;
}

function IssuedDocuments({ member, refresh }: { member: Member; refresh?: () => Promise<void> }) {
  const { id: holder, email, name, version, blocked, roles } = member;
  const [choice, setPosition] = useState(roles.length === 1 ? roles[0].id : "");
  const position = member.position || choice;
  const path = endpoint + "/documents?holder=" + holder;
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DocumentType[]>([...documentTypes]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef<string | undefined>(undefined);


  async function send() {
    if (busy || !selected.length || blocked || !position) return;
    setBusy(true);
    setMessage("");
    requestId.current ??= crypto.randomUUID();
    try {
      const result = await request("/delivery", { holder, position, email, issue: !version,
        documents: selected, requestId: requestId.current });
      setMessage(result.message);
      requestId.current = undefined;
      setOpen(false);
      await refresh?.();
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }

  return <section className="space-y-3 rounded-xl border border-blue-100 p-3">
    <h4 className="font-semibold">{version ? "Issued documents - Version " + version : "Documents not yet issued"}</h4>
    {version ? <div className="flex flex-wrap gap-3 font-medium text-blue-800">
      {documentTypes.map(type => <a key={type} className="underline" href={path + "&document=" + type}>{documentLabels[type]}</a>)}
    </div> : <label className={label}>Position for the certificate and agreement
      <select className={field} disabled={busy || open} value={position} onChange={event => setPosition(event.target.value)}>
        <option value="">Choose a position</option>
        {roles.map(role => <option value={role.id} key={role.id}>{role.title} &middot; {role.department}</option>)}
      </select>
    </label>}
    {blocked ? <p className="text-amber-800">{blocked}</p> :
      !open ? <button type="button" disabled={!position} className={plainButton} onClick={() => { setOpen(true); setMessage(""); }}>
        <Mail size={16}/>{version ? "Resend documents" : "Issue and send"}
      </button> : <div className="space-y-3 rounded-xl bg-blue-50 p-3">
        <p className="break-words">{version ? "Send the original PDFs" : "Generate both PDFs using the current templates and send them"} to <strong>{name}</strong> at <strong>{email}</strong>.</p>
        {version && <fieldset className="space-y-2">
          <legend className="font-medium">Choose attachments</legend>
          {documentTypes.map(type => <label key={type} className="flex items-center gap-2">
            <input type="checkbox" checked={selected.includes(type)} disabled={busy} onChange={event => {
              setSelected(event.target.checked ? [...selected, type] : selected.filter(value => value !== type));
              requestId.current = undefined;
            }}/>{documentLabels[type]}
          </label>)}
        </fieldset>}
        <div className="flex flex-wrap gap-2">
          <button className={mainButton} type="button" disabled={!selected.length || busy} onClick={send}>
            {busy ? "Sending…" : version ? "Send selected documents" : "Confirm issue and send"}
          </button>
          <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </div>}
    {message && <p role="status" className="break-words text-blue-900">{message}</p>}
  </section>;
}

function ProfileReview({ review, holder, submit, busy, close, message }: ActionProps & { close: () => void; message: string }) {
  const { profile, stage, assignment, current, warning } = review;
  const [documents, setDocuments] = useState(false);
  const { user } = useAuth();
  const [decision, setDecision] = useState<"refer" | "supervisor" | "request" | "advise" | "self" | "nominate" | "consult" | "resolve">();
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (decision || message) actions.current?.scrollIntoView({ block: "start" });
  }, [decision, message]);
  const [preferred, setPreferred] = useState("");
  const path = endpoint + "?holder=" + holder + (review.completedAt ? "&archive=1" : "");
  const details = [
    ["Email", profile.email], ["Phone", profile.phone], ["Staff number", profile.pfNumber],
    ["Date of birth", profile.dateOfBirth && dates(profile.dateOfBirth)],
    ["Location", [profile.city, profile.country, profile.postalCode].filter(Boolean).join(", ")],
    ["Identity document", profile.idKind && profile.identitySubmitted ? profile.idKind + " submitted" : ""],
    ["Registered", dates(profile.createdAt)],
  ];
  const blocked = !!review.request || !!warning || stage === "hr" && !profile.complete;
  const reviewer = review.reviewers.find(p => user?.access?.choices.some(c => c.id === p.id)) || review.reviewers[0];
  const switchRole = reviewer && !current && user?.access?.choices.some(c => c.id === reviewer.id);
  const pending = review.request && !["hold", "meeting", "declined"].includes(review.request.kind);
  return <Drawer title={review.suggestionOnly ? "Applicant summary" : "Applicant profile"} close={close}>
    <div className="space-y-5 text-sm">
      <header className="flex items-center gap-4">
        {profile.photo ? <img src={path + "&photo=1"} alt="Applicant photo" className="h-20 w-20 rounded-2xl object-cover"/> :
          <UserRound className="h-16 w-16 rounded-2xl bg-blue-50 p-3 text-blue-700"/>}
        <div className="min-w-0 break-words">
          <h3 className="font-bold text-xl">{profile.name}</h3>
          <p className="text-blue-700">{review.completedAt ? "Completed · " + dates(review.completedAt) : review.request?.kind === "declined" ? requests.declined : stages[stage]}</p>
          <p className={profile.complete ? "text-emerald-700" : "text-red-700"}>{profile.complete ? "Profile complete" : "Profile incomplete"}</p>
        </div>
      </header>
      {!review.suggestionOnly && <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4">
        {details.map(([key, value]) => <div key={key} className="min-w-0 break-words">
          <dt className="text-slate-500">{key}</dt><dd className="font-medium">{value || "Not provided"}</dd>
        </div>)}
      </dl>}
      {review.hr && profile.identitySubmitted && <IdentityNumber path={path}/>}
      {review.hr && review.completedAt && (review.documentVersion
        ? <IssuedDocuments member={{ id: holder, name: profile.name, email: profile.email!, version: review.documentVersion,
          position: review.documentPosition, blocked: review.canResend ? "" : "An active account and verified email are required.", roles: [] }}/>
        : <button className={mainButton} onClick={() => setDocuments(true)}>Issue membership documents</button>)}
      {documents && <MemberDocuments initial={holder} close={() => setDocuments(false)}/>}
      {review.suggestionOnly && <p className="text-slate-600">Registered {dates(profile.createdAt)}. Full profile access begins when you are assigned to review this applicant.</p>}
      {!review.completedAt && review.request?.kind !== "declined" && !review.suggestionOnly && !decision && <button className={plainButton} type="button"
        onClick={() => actions.current?.scrollIntoView({ block: "start" })}>View review actions</button>}
      {assignment?.supervisor && <section className="space-y-1 rounded-xl bg-blue-50 p-4">
        <h3 className="font-semibold">{assignment.title || "Position title to be confirmed"} · {assignment.department}</h3>
        <p>Supervisor · {assignment.supervisor.name} · {assignment.supervisor.title}</p>
        <p>Reviewing VP · {assignment.vp ? assignment.vp.name + " · " + assignment.vp.title : "To be selected"}</p>
        {assignment.project && <div className="mt-3 rounded-lg border border-blue-200 bg-white p-3 space-y-1 break-words">
          <h4 className="font-semibold">Project after HR verification</h4>
          <p>{assignment.project.name}{assignment.project.departmentName && " · " + assignment.project.departmentName}</p>
          <p className="font-medium">{assignment.project.title}</p>
          <p className="whitespace-pre-wrap">{assignment.project.responsibilities}</p>
        </div>}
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
      {review.nominations.length > 0 && <section className="space-y-3">
        <h3 className="font-semibold">Supervision requests and recommendations</h3>
        {review.nominations.map(entry => <div className="rounded-lg border border-blue-100 p-3" key={entry.at + entry.target.id}>
          <p className="font-medium">{entry.kind === "consult" ? entry.by.name + " requested advice from " + entry.target.name :
            entry.by.id === entry.target.id ? entry.by.name + " offered to supervise" : entry.by.name + " recommended " + entry.target.name}</p>
          <p className="text-slate-600">{entry.target.title} · {entry.target.department}</p>
          <p className="whitespace-pre-wrap break-words">{entry.message}</p>
          {!decision && review.canAssign && stage === "intake" && entry.kind === "nominate" &&
            <button className="mt-2 font-medium text-blue-700 underline" onClick={() => { setPreferred(entry.target.id); setDecision("refer"); }}>Use recommendation</button>}
        </div>)}
      </section>}
      <div ref={actions} className="space-y-3 scroll-mt-24 border-t pt-4">
        {!profile.complete && !review.suggestionOnly && <p className="text-amber-800">
          {stage === "hr" ? "Ask the applicant to complete their profile before activating membership." :
            "Review can continue. The applicant must complete their profile before HR activates membership."}
        </p>}
        {warning && <p className="text-red-700">{warning}</p>}
        {message && <p role="alert" className="text-red-700">{message}</p>}
        {!review.completedAt && review.request?.kind !== "declined" && !current && !review.canSuggest && !review.chooseVP && !review.suggestionOnly && <p className="text-slate-700">
          {reviewer ? "Next reviewer · " + reviewer.name + " · " + reviewer.title : "Waiting for an eligible reviewer."}
          {switchRole && <a className="block text-blue-700 underline" href="/dashboard/position">Switch to {reviewer.title} to continue</a>}
        </p>}
        {review.chooseVP && !decision && <form className="space-y-3" onSubmit={event => {
          event.preventDefault();
          void submit({ type: "selectVP", vicePresident: new FormData(event.currentTarget).get("vicePresident") });
        }}>
          <VPSelection review={review} supervisorId={assignment?.supervisor?.id} required busy={busy}/>
        </form>}
        {!decision && current && !blocked && stage === "vp" && <Recipients officers={review.recipients} heading="Send to HR for final verification"/>}
        {!decision && current && !blocked && stage === "hr" && <p className="text-slate-700">
          Welcome email with the membership certificate and service agreement to <strong>{profile.name}</strong>.
          {" "}Registration notice to <strong>{assignment?.supervisor?.name}</strong>.
        </p>}
        {!decision && (current || review.canAssign) && <div className="flex flex-wrap gap-2">
          {current && !blocked && stage === "supervisor" && <button className={mainButton} onClick={() => setDecision("supervisor")}>Review position and approve</button>}
          {current && !blocked && (stage === "vp" || stage === "hr") && <button className={mainButton} disabled={busy} onClick={() => submit({ type: "approve" })}>
            {stage === "vp" ? "Approve and send to " + (review.recipients.length === 1 ? review.recipients[0].name :
              review.recipients.length + " HR reviewers") : "Verify and complete registration"}
          </button>}
          {review.canAssign && <button className={stage === "intake" || !current ? mainButton : plainButton}
            onClick={() => { setPreferred(""); setDecision("refer"); }}>
            {stage === "intake" ? "Assign supervisor" : "Change supervisor"}
          </button>}
          {current && review.request && ["hold", "meeting"].includes(review.request.kind) && <button className={mainButton} disabled={busy}
            onClick={() => submit({ type: "resume" })}>Resume review</button>}
          {current && pending && <button className={plainButton} onClick={() => setDecision("resolve")}>Close request and resume review</button>}
          {current && stage !== "intake" && <button className={plainButton} disabled={busy} onClick={() => setDecision("advise")}>Recommend changes</button>}
          {current && <button className={plainButton} disabled={busy} onClick={() => setDecision("request")}>Request information, hold or decline</button>}
        </div>}
        {current && pending && !decision && <p className="text-slate-600">
          The applicant can respond from their registration page. If you already have the information, close the request and record your reason.
        </p>}
      </div>
      {decision === "resolve" && <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        void submit({ type: "resume", reason: new FormData(event.currentTarget).get("reason") });
      }}>
        <p>Closing this request ends the applicant’s opportunity to respond to it. They will receive a review update.</p>
        <label className={label}>Reason for closing the request
          <textarea name="reason" className={field} required rows={3} minLength={3} maxLength={750}/>
        </label>
        <button className={mainButton} disabled={busy}>Confirm and resume review</button>
      </form>}
      {review.canSuggest && !decision && <div className="flex flex-wrap gap-2">
        <button className={plainButton} disabled={busy} onClick={() => setDecision("self")}>Request to supervise</button>
        <button className={plainButton} disabled={busy} onClick={() => setDecision("nominate")}>Recommend a supervisor</button>
        {review.intake && <button className={plainButton} disabled={busy} onClick={() => setDecision("consult")}>Ask a director or manager</button>}
      </div>}
      {decision === "refer" && <Assignment review={review} holder={holder} submit={submit} busy={busy} preferred={preferred}/>}
      {(decision === "self" || decision === "nominate" || decision === "consult") &&
        <SupervisionForm review={review} holder={holder} submit={submit} busy={busy} kind={decision}/>}
      {decision === "supervisor" && <SupervisorApproval review={review} holder={holder} submit={submit} busy={busy}/>}
      {(decision === "advise" || decision === "request") && <Feedback advise={decision === "advise"} incomplete={!profile.complete} submit={submit} busy={busy}/>}
      {decision && <button className={plainButton} onClick={() => setDecision(undefined)} disabled={busy}>Back to profile</button>}
    </div>
  </Drawer>;
}

function SupervisionForm({ review, submit, busy, kind }: ActionProps & { kind: "nominate" | "consult" | "self" }) {
  const consult = kind === "consult";
  const options = review.supervisors.filter(p => consult ? [4, 5].includes(p.rank) && p.id !== review.actor : true);
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void submit({ type: consult ? "consult" : "nominate", target: kind === "self" ? review.actor : data.get("target"),
      message: data.get("message") });
  }}>
    {kind !== "self" && <label className={label}>{consult ? "Ask a director or manager" : "Recommended supervisor"}
      <select className={field} required name="target">
        <option value="">Choose an officer</option>
        {options.map(p => <option key={p.id} value={p.id}>{p.name} · {p.title} · {p.department}</option>)}
      </select>
    </label>}
    <label className={label}>{consult ? "What would you like advice on?" : "Reason for the recommendation"}
      <textarea className={field} name="message" required rows={3} minLength={3} maxLength={750}
        placeholder={consult ? "Describe the position or team you have in mind" : "Describe the proposed role and why this supervisor is a good fit"}/>
    </label>
    <p className="text-slate-600">{consult ? "The officer can respond with a recommendation from this profile." :
      "A Vice President or more senior officer will review the request and choose the supervisor."}</p>
    <button className={mainButton} disabled={busy || kind !== "self" && !options.length}>
      {consult ? "Request advice" : kind === "self" ? "Send supervision request" : "Send recommendation"}
    </button>
  </form>;
}

function VPSelection({ review, supervisorId, required, busy }: { review: Review; supervisorId?: string; required?: boolean; busy?: boolean }) {
  const [selectedId, select] = useState("");
  const officer = review.supervisors.find(p => p.id === supervisorId);
  const options = review.supervisors.filter(p => officer?.reviewingVPs.includes(p.id));
  const selected = options.find(p => p.id === selectedId);
  return <div className="space-y-2 rounded-xl bg-blue-50 p-3">
    <p>{required ? "Select the VP who will review this registration." :
      "This supervisor has no separate VP in their reporting line. You can assign the supervisor now and select a reviewing VP later."}</p>
    <label className={label}>Reviewing Vice President
      <select className={field} name="vicePresident" required={required} value={selectedId} onChange={e => select(e.target.value)}>
        <option value="">{required ? "Choose a Vice President" : "Choose later"}</option>
        {options.map(p => <option key={p.id} value={p.id}>{p.name} · {p.title} · {p.department}</option>)}
      </select>
    </label>
    {!options.length && <p>Another VP must be available before this registration can advance to HR.</p>}
    {required && <button className={mainButton} disabled={!selected || busy}>{selected ? "Send to " + selected.name : "Select a Vice President"}</button>}
  </div>;
}

function Assignment({ review, submit, busy, preferred }: ActionProps & { preferred: string }) {
  const previous = review.assignment;
  const replacing = review.stage !== "intake" && !!previous?.supervisor;
  const options = review.supervisors.filter(s => !replacing || s.id !== previous?.supervisor?.id);
  const [id, setId] = useState(preferred || (replacing ? "" : previous?.supervisor?.id) || "");
  const supervisor = review.supervisors.find(p => p.id === id);
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit({ type: "refer", supervisor: id, rank: Number(form.get("rank")), title: form.get("title"),
      department: form.get("department"), vicePresident: form.get("vicePresident") || undefined });
  }}>
    {replacing && <p className="rounded-lg bg-blue-50 p-3 text-blue-950">
      The new supervisor will review the position and confirm any project role. VP and HR review will follow again.
    </p>}
    {review.request && <p className="text-amber-800">{review.request.kind === "hold" ? "The registration will stay on hold until the new supervisor resumes it." :
      "The outstanding request stays open and the selected supervisor will review the response."}</p>}
    <label className={label}>Supervisor
      <select required className={field} value={id} onChange={e => setId(e.target.value)}>
        <option value="">Choose a supervisor</option>
        {options.map(s => <option key={s.id} value={s.id}>{s.name} · {s.title} · {s.department}</option>)}
      </select>
    </label>
    {supervisor && <div key={id} className="space-y-4">
      {supervisor.vp ? <p>Next reviewer · {supervisor.vp.name} · {supervisor.vp.title}</p> :
        <VPSelection review={review} supervisorId={supervisor.id}/>}
      <label className={label}>Position level
        <select required className={field} name="rank" defaultValue={previous?.rank && canCreate(supervisor, previous.rank) ? previous.rank : 7}>
          {ranks.map((name, rank) => rank >= 3 && rank <= 7 && canCreate(supervisor, rank) && <option key={rank} value={rank}>{name}</option>)}
        </select>
      </label>
      <label className={label}>Position title (optional)
        <input className={field} name="title" maxLength={100} defaultValue={previous?.title} placeholder="Let the supervisor confirm the title"/>
      </label>
      <DepartmentPicker initial={previous?.department || supervisor.department}
        names={review.departmentNames ?? review.supervisors.map(s => s.department)}/>
    </div>}
    {supervisor && <Recipients officers={[supervisor]} heading={replacing ? "Restart review with" : "Send to supervisor"}/>}
    <button className={mainButton} disabled={!supervisor || busy}>{replacing ? "Change supervisor and restart review" : "Send to supervisor"}</button>
  </form>;
}

function SupervisorApproval({ review, holder, submit, busy }: ActionProps) {
  const assignment = review.assignment!;
  const [projectId, setProjectId] = useState("");
  const project = review.projectOptions.find(p => p.id === projectId);
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const defaults = {
    duties: "Carry out the tasks assigned for this position.",
    responsibilities: "Report progress and raise issues with the supervisor in " + assignment.department + ".",
    authority: "Work within the assigned scope and refer decisions outside it to the supervisor.",
    timeline: "Follow agreed deadlines and review progress with the supervisor.",
    payment: "Payment terms are subject to a separate agreement.",
  };
  return <form className="space-y-4 border-t pt-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const placement = project && {
      id: project.id, title: form.get("projectTitle") || assignment.title || form.get("title"),
      responsibilities: form.get("projectResponsibilities") || form.get("responsibilities"),
      departmentId: form.get("projectDepartment") || undefined,
    };
    form.delete("projectTitle");
    form.delete("projectResponsibilities");
    form.delete("projectDepartment");
    const details = { ...Object.fromEntries(form), holder, parent: assignment.supervisor?.id, title: assignment.title || form.get("title"),
      department: assignment.department, financialApproval: false };
    void submit({ type: "approve", proposal: { action: "create", rank: assignment.rank, details }, project: placement });
  }}>
    {!assignment.title && <label className={label}>Position title
      <input className={field} required name="title" maxLength={100} defaultValue={ranks[assignment.rank!]}/>
    </label>}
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
    <fieldset className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
      <legend className="px-1 font-semibold">Project membership (optional)</legend>
      {review.projectOptions.length ? <>
        <label className={label}>Project
          <select className={field} value={projectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">No project for now</option>
            {review.projectOptions.map(p => <option key={p.id} value={p.id}>{p.name} · {p.relationship}</option>)}
          </select>
        </label>
        {project && <div key={project.id} className="space-y-3">
          {project.departments.length > 0 && <label className={label}>Project department
            <select className={field} name="projectDepartment">
              <option value="">Project team only</option>
              {project.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>}
          <label className={label}>Project role
            <input className={field} name="projectTitle" maxLength={120} placeholder={assignment.title || "Use the position title"}/>
          </label>
          <label className={label}>Project responsibilities
            <textarea className={field} name="projectResponsibilities" maxLength={1500} rows={3}
              placeholder="Use the position responsibilities"/>
          </label>
          <p className="text-slate-700">Leave either field blank to use the position details above. The applicant joins the project after HR verification.</p>
        </div>}
      </> : <p className="text-slate-600">Your current position has no eligible projects. You can continue with the registration.</p>}
    </fieldset>
    {review.recipients.length > 0 && <Recipients officers={review.recipients}
      heading={assignment.vp ? "Send to Vice President for review" : "Notify this officer to select a Vice President"}/>}
    {!assignment.vp && !review.recipients.length && <p className="text-amber-800">
      A senior officer will need to select a reviewing VP after you record your approval.
    </p>}
    <button className={mainButton} disabled={busy}>
      {assignment.vp ? "Approve and send to " + assignment.vp.name :
        review.recipients.length ? "Approve and notify " + review.recipients[0].name : "Record supervisor approval"}
    </button>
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
      "This message will appear in the applicant’s registration status and be sent by email."}</p>
    <button className={advise || kind !== "declined" ? mainButton : mainButton + " bg-red-700 hover:bg-red-800"} disabled={busy}>
      {advise ? "Send recommendations" : labels[kind]}
    </button>
  </form>;
}
