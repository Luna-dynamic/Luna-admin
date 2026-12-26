"use client";

import { useState, type ReactNode } from "react";
import { charterFields, phases, sharesMilestone, type AutomaticSharing, type ProjectDetail, type Decision, type Charter } from "@/lib/projects";
import { mainButton, field, panel, plainButton, dates } from "./ProjectForms";
import { money } from "./PortfolioMetrics";
import { useDirectory } from "./ProjectPeople";

export type Actions = { data: ProjectDetail; busy: boolean; send: (command: object) => Promise<boolean> };
const values = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>;
const label = "block text-sm font-medium space-y-1";
const item = "rounded-lg border border-slate-200 p-4 space-y-3";
const requestButton = "text-sm font-semibold text-orange-700 hover:underline disabled:opacity-50";

export function NoteForm({ title, button, busy, submit, children }: {
  title: string; button: string; busy: boolean; submit: (note: string) => Promise<boolean>; children?: ReactNode;
}) {
  return <details className="space-y-3">
    <summary className="cursor-pointer font-medium text-orange-700">{title}</summary>
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      if (await submit(values(form).message)) form.reset();
    }}>
      <label className={label}>{children || "Reason"}
        <textarea className={field} required name="message" minLength={3} maxLength={500} rows={2}/>
      </label>
      <button className={mainButton} disabled={busy}>{button}</button>
    </form>
  </details>;
}

function DefinitionFields({ definition }: { definition: Partial<Charter> }) {
  return <dl className="grid gap-4 md:grid-cols-2">
    {Object.entries(charterFields).filter(([key]) => key in definition).map(([key, title]) => <div key={key} className="border-t pt-3">
      <dt className="font-semibold">{title}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm text-slate-700">{definition[key as keyof Charter] || "—"}</dd>
    </div>)}
  </dl>;
}

function DecisionCard({ decision: d, data, send, busy }: Actions & { decision: Decision }) {
  const p = data.project;
  const currency = p.budgetCurrency || "";
  return <article className={item}>
    <header className="flex items-start justify-between gap-3">
      <h3 className="font-semibold">{d.title}</h3>
      <span className={d.state === "Approved" ? "text-green-700" : d.state === "Rejected" ? "text-red-700" : "text-amber-800"}>{d.state}</span>
    </header>
    <p className="text-sm text-slate-600">{[d.requestedBy, dates(d.at)].filter(Boolean).join(" · ")}</p>
    <p className="whitespace-pre-wrap break-words">{d.reason}</p>
    {d.kind === "change" && <p>Schedule impact {d.days} days · Budget impact {money(d.cost!, currency)}</p>}
    {d.kind !== "change" && d.cost !== undefined && <p>{money(d.cost, currency)}</p>}
    {d.plan && <details className="space-y-2" open={d.state === "Pending"}>
      <summary className="cursor-pointer font-medium">Proposed project plan</summary>
      <p>{d.plan.name} · {d.plan.category}</p><p>{d.plan.description}</p>
      <p>{dates(d.plan.start)} to {dates(d.plan.end)} · {money(d.plan.budget || 0, currency)}</p>
      <p>Schedule impact {d.days} days · Budget impact {money(d.cost || 0, currency)}</p>
      {d.plan.milestones.map(m => <div key={m.id} className="border-t pt-2 text-sm">
        <b>{m.title}</b> · {dates(m.due)}<p>{m.acceptance}</p>
        {m.checklist?.map((item, i) => <p key={i}>{item}</p>)}
      </div>)}
    </details>}
    {d.definition && <details className="space-y-2"><summary className="cursor-pointer font-medium">Proposed definition</summary>
      <DefinitionFields definition={d.definition}/></details>}
    {d.kind === "milestone" && <a className={requestButton} href={"?tab=Milestones&milestone=" + d.target}>View milestone and evidence</a>}
    {d.kind === "gate" && d.state === "Pending" && <a className={requestButton} href="?tab=Charter">Review the charter</a>}
    {d.decidedAt && <p className="text-sm">{[d.decidedBy, new Date(d.decidedAt).toLocaleString(), d.note].filter(Boolean).join(" · ")}</p>}
    {d.canDecide && <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const approve = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "approve";
      if (confirm((approve ? "Sign and approve " : "Reject ") + d.title + " as " + data.rights.role + "?")) {
        await send({ action: "decide", id: d.id, approve, note: values(form).note });
      }
    }}>
      <label className={label}>Decision note<textarea className={field} name="note" required minLength={3} maxLength={500} rows={2}/></label>
      <div className="flex flex-wrap gap-2">
        <button className={mainButton} disabled={busy} value="approve">Sign and approve</button>
        <button className={plainButton} disabled={busy} value="reject">Reject</button>
      </div>
    </form>}
  </article>;
}

export function CharterPanel(props: Actions) {
  const { data, busy, send } = props;
  const { project: p, rights } = data;
  const [editing, setEditing] = useState(false);
  const current = { objectives: p.objectives, ...p.definition };
  const changes = data.decisions.filter(d => d.kind === "change");
  const locked = !!p.baseline;
  return <section className={panel + " space-y-5"}>
    <header className="flex flex-wrap gap-3 justify-between items-center">
      <h2 className="font-semibold text-lg">{locked ? "Approved charter" : rights.finance ? "Project definition" : "Technical scope"}</h2>
      {(rights.edit || rights.canChange) && <button className={plainButton} onClick={() => setEditing(!editing)}>
        {editing ? "Cancel" : locked ? "Request a change" : "Edit charter"}
      </button>}
    </header>
    {rights.finance && <p className="text-sm text-slate-600">{locked ? "Locked baseline · " + dates(p.baseline!.approvedAt) :
      "Complete all fields, set the budget and add dated milestones before requesting sign-off."}</p>}
    {editing ? <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      const { days, cost, reason, ...definition } = values(e.currentTarget);
      if (await send(locked ? { action: "change", days: Number(days), cost: Number(cost), reason, definition } :
        { action: "definition", definition })) setEditing(false);
    }}>
      <div className="grid md:grid-cols-2 gap-4">
        {Object.entries(charterFields).map(([key, title]) => <label key={key} className={label}>{title}
          <textarea name={key} defaultValue={current[key as keyof Charter]} required className={field} rows={3} maxLength={3000}/>
        </label>)}
      </div>
      {locked && <>
        <label className={label}>Reason for change<textarea name="reason" className={field} required minLength={3} maxLength={500}/></label>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className={label}>Schedule impact in days<input className={field} name="days" type="number" required defaultValue={0}/></label>
          <label className={label}>Budget impact in {p.budgetCurrency}<input className={field} name="cost" type="number" step="0.01" required defaultValue={0}/></label>
        </div>
      </>}
      <button className={mainButton} disabled={busy}>{locked ? "Submit change request" : "Save charter"}</button>
    </form> : <DefinitionFields definition={rights.finance ? current : Object.fromEntries(Object.entries(current).filter(([, v]) => !!v))}/>}
    {rights.finance && <p className="font-medium">Budget {money(p.budget || 0, p.budgetCurrency || "")} · {dates(p.start)} to {dates(p.end)}</p>}
    {p.milestones.map(m => <p className="text-sm" key={m.id}>{m.title} · {dates(m.due)}</p>)}
    {p.baseline && <details className="space-y-3">
      <summary className="cursor-pointer font-medium">Original signed baseline</summary>
      <p>{money(p.baseline.budget, p.baseline.currency)} · {dates(p.baseline.start)} to {dates(p.baseline.end)}</p>
      <DefinitionFields definition={p.baseline.definition}/>
      {p.baseline.milestones.map(m => <p key={m.id}>{m.title} · {dates(m.due)}</p>)}
    </details>}
    {rights.finance && <><h3 className="font-semibold">Change requests</h3>
      {changes.length ? changes.map(d => <DecisionCard key={d.id} decision={d} {...props}/>) : <p>No change requests.</p>}</>}
  </section>;
}

export function GovernancePanel(props: Actions) {
  const { data, busy, send } = props;
  const { project: p, rights } = data;
  const phase = p.phase || 1;
  const current = data.decisions.filter(d => d.state === "Pending");
  const next = !p.locked && phase > 1 ? "Charter sign-off" : phase === 5 ? "Closeout" : phases[phase];
  return <section className={panel + " space-y-5"}>
    {rights.tier !== 5 && <>
      <h2 className="text-lg font-semibold">Phase gates</h2>
      <ol className="grid sm:grid-cols-5 gap-2 text-sm">
        {phases.map((name, index) => <li key={name} className={"rounded-lg px-3 py-3 " +
          (phase === index + 1 ? "bg-orange-100 font-semibold" : index + 1 < phase ? "bg-emerald-50" : "bg-slate-100")}>
          {name}</li>)}
      </ol>
      {rights.canGate && <NoteForm title={"Request " + next} busy={busy} button="Submit for approval"
        submit={reason => send({ action: "gate", reason })}>Review evidence and reason</NoteForm>}
      {rights.board && !["Completed", "Archived"].includes(p.status) && <div className="flex flex-wrap gap-4">
        {[p.status === "On Hold" ? "Resume" : "On Hold", "Cancel"].map(status => <NoteForm key={status}
          title={status === "On Hold" ? "Freeze project" : status + " project"} busy={busy} button="Confirm"
          submit={reason => confirm(status + " this project?") ? send({ action: "control", status, reason }) : Promise.resolve(false)}/>)}
      </div>}
      {rights.executive && rights.canRequest && <details className="space-y-3">
        <summary className="cursor-pointer font-medium text-orange-700">Request board sign-off</summary>
        <form className="space-y-3" onSubmit={async e => {
          e.preventDefault();
          const form = e.currentTarget;
          const { kind, amount, reason } = values(form);
          if (await send({ action: "funding", kind, amount: Number(amount), reason })) form.reset();
        }}>
          <select name="kind" aria-label="Approval type" className={field}><option value="contract">Contract value</option>
            <option value="capital">Strategic capital</option></select>
          <label className={label}>Total in {p.budgetCurrency}<input className={field} name="amount" type="number" step="0.01" min="0.01" required/></label>
          <label className={label}>Business justification<textarea className={field} name="reason" required minLength={3} maxLength={500}/></label>
          <button className={mainButton} disabled={busy}>Submit to board</button>
        </form>
      </details>}
    </>}
    <h2 className="text-lg font-semibold">{rights.tier === 5 ? "Acceptance" : "Decisions"}</h2>
    {!data.decisions.length && <p>No requests yet.</p>}
    {[...current, ...data.decisions.filter(d => d.state !== "Pending").reverse()].map(d =>
      <DecisionCard key={d.id} decision={d} {...props}/>)}
  </section>;
}

export function Sharing({ data, busy, send }: Actions) {
  const { project: p, externalPeople, shares, shareholderPolicy } = data;
  const [selection, select] = useState("");
  const [filter, setFilter] = useState("");
  const directory = useDirectory(p.id, true);
  const shareholder = directory.people.find(a => a.positionId === selection)?.guestRole === "Shareholder";
  return <section className={panel + " space-y-4"}>
    <h2 className="text-lg font-semibold">Project visibility</h2>
    <div className={item}>
      <label className={label}>Shareholder access
        <select className={field} disabled={busy} value={shareholderPolicy} onChange={async e => {
          const policy = e.target.value;
          if (confirm("Change shareholder visibility? This clears existing individual shareholder grants.")) {
            select("");
            await send({ action: "visibility", policy });
          }
        }}>
          <option value="full">Full read-only portfolio and financials</option>
          <option value="selected">Selected shareholders and published items only</option>
          <option value="hidden">Hide this project from shareholders</option>
        </select>
      </label>
    </div>
    <h3 className="font-semibold">Individual access</h3>
    <p className="text-sm text-slate-600">Choose who can follow this project and which items appear automatically.</p>
    {shares.map(s => <div key={s.position} className={item}>
      <p className="font-medium">{s.label} · {externalPeople.find(a => a.positionId === s.position)?.name || s.role}</p>
      <p className="text-sm">{s.automatic?.milestones ? "All" : s.milestones.length} milestones · {s.automatic?.documents ? "All" : s.documents.length} documents · {s.automatic?.updates ? "Automatic team" : s.updates?.length || 0} updates</p>
      <div className="flex gap-3">
        <button className={requestButton} onClick={() => select(s.position)}>Edit share</button>
        <button className={requestButton} disabled={busy} onClick={() => confirm("Revoke access?") && send({ action: "revoke", position: s.position })}>Revoke</button>
      </div>
      {s.role !== "Shareholder" && p.milestones.some(m => sharesMilestone(s, m.id)) && p.phase === 5 && data.rights.manage && <NoteForm title="Request acceptance" button="Send for signature" busy={busy}
        submit={reason => send({ action: "acceptance", target: s.position, reason })}>Acceptance terms visible to recipient</NoteForm>}
    </div>)}
    {directory.error && <p role="alert">{directory.error}</p>}
    <input className={field} type="search" placeholder="Find a partner, stakeholder, advisor or consultancy" value={filter} onChange={e => setFilter(e.target.value)}/>
      <label className={label}>Recipient<select className={field} value={selection} onChange={e => select(e.target.value)}>
        <option value="">Choose a recipient</option>
        {directory.people.filter(a => (a.guestRole !== "Shareholder" || shareholderPolicy === "selected") &&
          (a.positionId === selection || [a.name, a.title, a.guestRole].join(" ").toLowerCase().includes(filter.trim().toLowerCase())))
          .map(a => <option key={a.positionId} value={a.positionId}>{a.name} · {a.guestRole} · {a.title}</option>)}
      </select></label>
      {selection && <ShareEditor key={selection} data={data} position={selection} shareholder={shareholder} busy={busy}
        save={async command => { if (await send(command)) select(""); }}/>}
  </section>;
}

function ShareEditor({ data, position, shareholder, busy, save }: {
  data: ProjectDetail; position: string; shareholder: boolean; busy: boolean; save: (command: object) => Promise<void>;
}) {
  const { project: p, documents, posts } = data;
  const share = data.shares.find(s => s.position === position);
  const [automatic, setAutomatic] = useState<AutomaticSharing>(share?.automatic || {
    milestones: !share, documents: false, updates: false,
  });
  const [milestones, setMilestones] = useState(share?.milestones || []);
  const followsAll = automatic.milestones && automatic.documents && automatic.updates;
  const visiblePosts = posts.filter(post => !post.milestone || automatic.milestones || milestones.includes(post.milestone));
  const options = [
    { key: "milestones", name: "Milestones", description: "All milestone names, dates and progress. Discussions stay private." },
    { key: "documents", name: "Documents", description: "Every file in Documents, including technical files." },
    { key: "updates", name: "Team updates", description: "Team-only posts and attachments for visible milestones and the whole project." },
  ] as const;
  return <form className="space-y-4 rounded-2xl border border-slate-200 p-4 sm:p-5" onSubmit={async e => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await save({ action: "share", position, automatic, label: form.get("label"),
      milestones: automatic.milestones ? [] : milestones,
      documents: form.getAll("documents"), updates: form.getAll("updates"),
      terms: shareholder ? "none" : form.get("terms"), value: Number(form.get("value")) });
  }}>
    <label className={label}>Public project name<input className={field} required name="label" maxLength={150} defaultValue={share?.label || p.name}/></label>
    <fieldset className="space-y-3">
      <legend className="font-semibold">Automatic sharing</legend>
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <p className="text-sm text-slate-600">Include current and future items for this person.</p>
        <button type="button" className={requestButton} onClick={() =>
          setAutomatic({ milestones: !followsAll, documents: !followsAll, updates: !followsAll })}>
          {followsAll ? "Choose items manually" : "Follow all three"}
        </button>
      </div>
      <div className="grid gap-2 md:grid-cols-3">
        {options.map(({ key, name, description }) => <label key={key} className={"cursor-pointer rounded-xl border p-3 space-y-1 " +
          (automatic[key] ? "border-orange-300 bg-orange-50" : "border-slate-200")}>
          <span className="flex items-center gap-2 font-semibold text-sm">
            <input type="checkbox" checked={automatic[key]} onChange={e => setAutomatic({ ...automatic, [key]: e.target.checked })}/>{name}
          </span>
          <span className="block text-sm text-slate-600">{description}</span>
        </label>)}
      </div>
      <p className="text-xs text-slate-600">Management posts and updates addressed to specific guests require explicit sharing.</p>
    </fieldset>
    {!automatic.milestones && <details open className={item}>
      <summary className="cursor-pointer font-semibold">Choose milestones ({milestones.length})</summary>
      {p.milestones.map(m => <label key={m.id} className="block text-sm"><input type="checkbox" checked={milestones.includes(m.id)}
        onChange={e => setMilestones(e.target.checked ? [...milestones, m.id] : milestones.filter(id => id !== m.id))}/> {m.title}</label>)}
    </details>}
    {!automatic.documents && documents.length > 0 && <details className={item}>
      <summary className="cursor-pointer font-semibold">Choose documents</summary>
      {documents.map(d => <label key={d.id} className="block text-sm"><input type="checkbox" name="documents" value={d.id}
        defaultChecked={share?.documents.includes(d.id)}/> {d.name}</label>)}
    </details>}
    {visiblePosts.length > 0 && <details className={item}>
      <summary className="cursor-pointer font-semibold">{automatic.updates ? "Additional updates" : "Choose updates and attachments"}</summary>
      {visiblePosts.filter(post => !automatic.updates || post.audiences?.some(a => a !== "team")).map(post =>
        <label key={post.id} className="block text-sm"><input type="checkbox" name="updates" value={post.id}
          defaultChecked={share?.updates?.includes(post.id)}/> {post.title} · {dates(post.at)} · {post.files.length} files</label>)}
    </details>}
    {!shareholder && <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Agreed terms<select className={field} name="terms" defaultValue={share?.terms}>
        <option value="none">No financial access</option><option value="revenue">Revenue share (%)</option>
        <option value="billing">Milestone billing ({p.budgetCurrency})</option>
      </select></label>
      <label className={label}>Agreed value<input className={field} name="value" type="number" step="0.01" min="0" defaultValue={share?.value}/></label>
    </div>}
    <button className={mainButton} disabled={busy}>Save visibility</button>
  </form>;
}
