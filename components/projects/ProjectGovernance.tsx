"use client";
import { PersonName } from "./PersonName";

import { useEffect, useState, type ReactNode } from "react";
import { uniquePeople, charterFields, phases, sharesMilestone, type AutomaticSharing, type ProjectDetail, type Decision, type Charter } from "@/lib/projects";
import { mainButton, field, panel, plainButton, dates } from "./ProjectForms";
import { money } from "./PortfolioMetrics";
import { useDirectory } from "./ProjectPeople";

export type Actions = { data: ProjectDetail; busy: boolean; send: (command: object) => Promise<boolean> };
const values = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Record<string, string>;
const label = "block text-sm font-medium space-y-1";
const item = "rounded-lg border border-blue-200 p-4 space-y-3";
const requestButton = "text-sm font-semibold text-blue-700 hover:underline disabled:opacity-50";

export function NoteForm({ title, button, busy, submit, children }: {
  title: string; button: string; busy: boolean; submit: (note: string) => Promise<boolean>; children?: ReactNode;
}) {
  return <details className="space-y-3">
    <summary className="cursor-pointer font-medium text-blue-700">{title}</summary>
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

export function CompletedTasks({data,id}:{data:ProjectDetail;id:string}) {
  if(data.rights.tier===5 || (data.workstreams && !data.workstreams.includes(id)))return null;
  const completed=data.tasks.filter(t=>t.milestoneId===id && t.status==="completed");
  return <section className="space-y-2 text-sm">
    <h4 className="font-semibold text-slate-900">Completed tasks ({completed.length})</h4>
    {completed.length ? <ul className="divide-y divide-emerald-100 rounded-xl border border-emerald-100 bg-emerald-50 px-3">
      {completed.map(t=><li key={t._id} className="flex items-start gap-2 py-2">
        <span aria-hidden="true" className="font-semibold text-emerald-700">✓</span>
        <span className="min-w-0 flex-1 break-words text-emerald-950">{t.title}
          <span className="block text-xs text-slate-600"><PersonName id={t.assignedTo.userId} name={t.assignedTo.name}/> · {t.confirmed && t.technicalApproval ? "Approved" : "Awaiting approval"}</span>
        </span>
      </li>)}
    </ul> : <p className="text-slate-500">No completed tasks yet.</p>}
  </section>;
}

export function DecisionCard({ decision: d, data, send, busy, inline }: Actions & { decision: Decision; inline?: boolean }) {
  const p = data.project;
  const currency = p.budgetCurrency || "";
  return <article id={"decision-" + d.id} className={item + " scroll-mt-6"}>
    <header className="flex items-start justify-between gap-3">
      <h3 className="font-semibold">{d.title}</h3>
      <span className={d.state === "Approved" ? "text-blue-800" : d.state === "Rejected" ? "text-red-700" : "text-slate-600"}>{d.state}</span>
    </header>
    <p className="text-sm text-slate-600">{d.requestedBy && <PersonName id={d.requester} name={d.requestedBy}/>} {dates(d.at)}</p>
    {d.state === "Pending" && <p className="text-sm font-medium text-blue-800">{d.canDecide ? "Your review is needed" :
      d.kind === "milestone" && !d.reviewer ? "No independent project manager is available. An independent Super Admin can use System → Approval overrides while the project is open." :
      d.canEdit ? "Your request · awaiting " + d.reviewer : "Awaiting " + (d.reviewer || "your organization’s approval")}</p>}
    <p className="whitespace-pre-wrap break-words">{d.reason}</p>
    {d.proof && <a className="text-blue-700 underline" href={d.proof} target="_blank" rel="noopener noreferrer">Open evidence</a>}
    {d.kind === "change" && <p>Schedule impact {d.days} days · Budget impact {money(d.cost!, currency)}</p>}
    {d.kind !== "change" && d.cost !== undefined && <p>{money(d.cost, currency)}</p>}
    {d.plan && <details className="space-y-2" open={d.state === "Pending"}>
      <summary className="cursor-pointer font-medium">Proposed project plan</summary>
      <p>{d.plan.name} · {d.plan.category}</p><p>{d.plan.description}</p>
      <p>{dates(d.plan.start)} to {dates(d.plan.end)} · {money(d.plan.budget || 0, currency)}</p>
      <p>Schedule impact {d.days} days · Budget impact {money(d.cost || 0, currency)}</p>
      {d.plan.milestones.map(m => <div key={m.id} className="border-t pt-2 text-sm">
        <b>{m.title}</b> · {dates(m.due)}
        <p>Weight · {m.weight || 1} · Allocation · {money(m.allocation || 0,currency)}</p>
        {!!m.hiddenSections?.length && <p>Disabled sections · {m.hiddenSections.join(", ")}</p>}<p>{m.acceptance}</p>
        {m.checklist?.map((item, i) => <p key={i}>{item}</p>)}
      </div>)}
    </details>}
    {d.definition && <details className="space-y-2"><summary className="cursor-pointer font-medium">Proposed definition</summary>
      <DefinitionFields definition={d.definition}/></details>}
    {!inline && d.kind==="milestone" && d.state==="Pending" && d.target && <CompletedTasks data={data} id={d.target}/>}
    {!inline && d.kind === "milestone" && <a className={requestButton} href={"?tab=Milestones&milestone=" + d.target}>View milestone and evidence</a>}
    {d.kind === "gate" && d.state === "Pending" && <a className={requestButton} href={d.phase <= 2 ? "?tab=Charter" : "?tab=Milestones"}>
      {d.phase <= 2 ? "Review the charter" : "Review milestones"}
    </a>}
    {d.overrideRole && <p className="font-semibold text-amber-900">{d.overrideRole} override · Approved by the requester</p>}
    {d.canOverrideMilestone && <details className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
      <summary className="cursor-pointer font-semibold">Admin override</summary>
      <form className="mt-3 space-y-3" onSubmit={async e => {
        e.preventDefault();
        const note = values(e.currentTarget).note.trim();
        if (note.length < 10) return alert("Enter at least 10 characters explaining the override.");
        if (confirm("Approve your own request and complete " + d.title + " without an independent review? Your name and reason will be recorded.")) {
          await send({ action: "overrideMilestone", id: d.id, note });
        }
      }}>
        <p className="text-sm">This completes the milestone without an independent review. The decision history will show your name, role and reason.</p>
        <label className={label}>Reason for override
          <textarea className={field} required minLength={10} maxLength={500} rows={3} name="note"/>
        </label>
        <button className={mainButton} disabled={busy}>Override and approve</button>
      </form>
    </details>}
    {d.decidedAt && <p className="text-sm">{[d.decidedBy, new Date(d.decidedAt).toLocaleString(), d.note].filter(Boolean).join(" · ")}</p>}
    {d.canEdit && <EditRequest decision={d} data={data} busy={busy} send={send}/>}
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
        <button className={plainButton + " text-red-700 border-red-200"} disabled={busy} value="reject">Reject</button>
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

function EditRequest({ decision: d, data, send, busy }: Actions & { decision: Decision }) {
  const [editing, setEditing] = useState(false);
  const currency = data.project.budgetCurrency || "";
  return <div className="border-t border-blue-100 pt-3 space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <button className={plainButton} onClick={() => setEditing(!editing)}>{editing ? "Cancel edit" : "Edit request"}</button>
      <button className="text-sm font-semibold text-red-700" disabled={busy} onClick={() => {
        if (confirm("Withdraw this request? It will stay in the decision history.")) void send({ action: "withdraw", id: d.id });
      }}>Withdraw request</button>
    </div>
    {editing && <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      const form = values(e.currentTarget);
      const update = {
        action: "revise", id: d.id, reason: form.reason,
        ...(d.kind === "change" && { days: Number(form.days), cost: Number(form.cost),
          definition: Object.fromEntries(Object.keys(charterFields).map(key => [key, form[key]])) }),
        ...(d.plan && { plan: { ...d.plan, name: form.name, description: form.description, category: form.category,
          start: form.start, end: form.end, budget: Number(form.budget) } }),
        ...(["capital", "contract"].includes(d.kind) && { amount: Number(form.amount) }),
      };
      if (await send(update)) setEditing(false);
    }}>
      <label className={label}>Reason or evidence<textarea className={field} name="reason" required minLength={3} maxLength={500} rows={3} defaultValue={d.reason}/></label>
      {d.kind === "change" && <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Schedule impact in days<input className={field} name="days" type="number" required defaultValue={d.days}/></label>
        <label className={label}>Budget impact in {currency}<input className={field} name="cost" type="number" step="0.01" required defaultValue={d.cost}/></label>
        {Object.entries(charterFields).map(([key, name]) => <label key={key} className={label}>{name}
          <textarea name={key} required className={field} maxLength={3000} rows={3} defaultValue={d.definition?.[key as keyof Charter]}/>
        </label>)}
      </div>}
      {d.plan && <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Project name<input name="name" className={field} required defaultValue={d.plan.name}/></label>
        <label className={label}>Category<input name="category" className={field} required defaultValue={d.plan.category}/></label>
        <label className={label}>Start<input name="start" className={field} type="date" required defaultValue={d.plan.start}/></label>
        <label className={label}>End<input name="end" className={field} type="date" required defaultValue={d.plan.end}/></label>
        <label className={label}>Budget in {currency}<input name="budget" className={field} type="number" required min={0} step="0.01" defaultValue={d.plan.budget}/></label>
        <label className={label}>Description<textarea name="description" className={field} required defaultValue={d.plan.description}/></label>
      </div>}
      {["capital", "contract"].includes(d.kind) && <label className={label}>Amount in {currency}
        <input className={field} name="amount" type="number" min="0.01" step="0.01" required defaultValue={d.cost}/>
      </label>}
      <button className={mainButton} disabled={busy}>Save request</button>
    </form>}
  </div>;
}

export function GovernancePanel(props: Actions & { decisionId?: string; edit: () => void }) {
  const { data, busy, send, decisionId, edit } = props;
  const { project: p, rights, readiness } = data;
  const phase = p.phase || 1;
  const pending = data.decisions.filter(d => d.state === "Pending");
  const history = data.decisions.filter(d => d.state !== "Pending").reverse();
  const focused = data.decisions.find(d => d.id === decisionId);
  const external = rights.tier === 5;
  const next = !p.locked && phase > 1 ? "Charter sign-off" : phase === 5 ? "Project closeout" : phases[phase];
  const [view, setView] = useState(focused && focused.state !== "Pending" ? "History" : pending.length || external || !rights.finance ? "Requests" : "Progress");
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const list = view === "History" ? history : pending;
  const visible = list.filter(d => (!filter || d.state === filter || filter === "mine" && d.canEdit || filter === "review" && d.canDecide) &&
    [d.title, d.requestedBy, d.reason].join(" ").toLowerCase().includes(search.toLowerCase().trim()));
  const sections = [...(rights.finance ? ["Progress"] : []), "Requests", "History",
    ...(rights.board || rights.executive && rights.canRequest ? ["Project controls"] : [])];
  const gatePending = pending.find(d => d.kind === "gate");
  const complete = p.status === "Completed" || p.status === "Archived";
  const missing = readiness?.filter(check => !check.ready) || [];
  const signed = p.status === "Completed";
  const requestCount = pending.filter(d => d.canDecide).length;
  useEffect(() => {
    if (decisionId) document.getElementById("decision-" + decisionId)?.scrollIntoView({ block: "center" });
  }, [decisionId]);
  return <section className="space-y-4">
    <div className={panel + " space-y-4"}>
      <header className="flex flex-wrap gap-2 justify-between items-center">
        <h2 className="font-semibold text-xl">{external ? "Handover acceptance" : "Project approvals"}</h2>
        {requestCount > 0 && <button onClick={() => { setView("Requests"); setFilter("review"); setSearch(""); }}
          className="text-red-800 text-sm font-semibold bg-red-50 px-3 py-2 rounded-full">{requestCount} awaiting your review</button>}
      </header>
      {rights.finance && <ol className="grid gap-2 sm:grid-cols-5">
        {phases.map((name, i) => {
          const done = i + 1 < phase || signed;
          const active = !complete && phase === i + 1;
          return <li key={name} aria-current={active ? "step" : undefined}
            className={"rounded-xl text-sm px-3 py-3 border " + (active ? "border-blue-800 bg-blue-800 text-white" :
              done ? "bg-sky-50 border-sky-200 text-blue-900" : "border-blue-100 text-slate-600")}>
            <span className="text-xs block mb-1">{done ? "Complete" : active ? "Current stage" : "Stage " + (i + 1)}</span>
            <strong>{name}</strong>
          </li>;
        })}
      </ol>}
      <nav aria-label="Approval sections" className="flex flex-wrap gap-2">
        {sections.map(section => <button key={section} aria-pressed={view === section}
          onClick={() => { setView(section); setFilter(""); setSearch(""); }}
          className={"px-3 py-2 text-sm font-semibold rounded-lg " + (view === section ? "bg-blue-100 text-blue-950" : "hover:bg-blue-50 text-slate-600")}>
          {section}{section === "Requests" ? " (" + pending.length + ")" : section === "History" ? " (" + history.length + ")" : ""}
        </button>)}
      </nav>
    </div>
    {view === "Progress" && <section className={panel + " space-y-4"}>
      <h3 className="text-lg font-semibold">{complete ? p.status : "Next approval · " + next}</h3>
      {!complete && <>
        {gatePending ? <p>Waiting for {gatePending.reviewer?.toLowerCase()} to review {gatePending.title}.</p> :
          p.status === "On Hold" ? <p>The project is paused. The board can resume it in Project controls.</p> :
          <p className="text-sm text-slate-600">{!rights.manage ? "Project management submits the next request." :
            missing.length ? "Complete the outstanding items before submitting." :
            !rights.canGate ? "Resolve pending requests first." : "Ready for review. Submit the evidence for the next stage."}</p>}
        {readiness?.map(check => <div key={check.label} className="flex flex-wrap items-center gap-2 border-t border-blue-100 pt-3">
          <span className={"shrink-0 text-xs font-semibold rounded-lg py-1 px-2 " + (check.ready ? "bg-sky-50 text-blue-900" : "bg-red-50 text-red-800")}>
            {check.ready ? "Ready" : "Required"}
          </span>
          <p className="flex-1 min-w-40 text-sm">{check.label}</p>
          {!check.ready && (check.tab === "Details" && rights.edit ? <button className={requestButton} onClick={edit}>Edit project</button> :
            check.tab === "Sharing" && !rights.share ? <span className="text-xs text-slate-600">CEO or board</span> :
            <a className={requestButton} href={"?tab=" + check.tab}>Open {check.tab}</a>)}
        </div>)}
        {rights.canGate && !missing.length && <NoteForm title={"Request " + next} busy={busy} button="Submit for approval"
          submit={async reason => {
            const sent = await send({ action: "gate", reason });
            if (sent) setView("Requests");
            return sent;
          }}>Evidence and reason for advancing</NoteForm>}
        {pending.length > 0 && <button className={plainButton} onClick={() => setView("Requests")}>View pending requests</button>}
      </>}
      <div className="flex flex-wrap gap-3 text-sm">
        <a className={requestButton} href="?tab=Charter">{rights.canChange ? "Request a charter change" : "View charter"}</a>
        <a className={requestButton} href="?tab=Milestones">View milestones</a>
        {rights.canChange && <button onClick={edit} className={requestButton}>Propose plan changes</button>}
      </div>
    </section>}
    {view === "Project controls" && <section className={panel + " space-y-5"}>
      {rights.board && !complete && <div className="space-y-3">
        <h3 className="font-semibold">Board actions</h3>
        {[p.status === "On Hold" ? "Resume" : "On Hold", "Cancel"].map(status => <NoteForm key={status}
          title={status === "On Hold" ? "Freeze project" : status + " project"} busy={busy} button="Confirm"
          submit={reason => confirm(status + " this project?") ? send({ action: "control", status, reason }) : Promise.resolve(false)}/>)}
      </div>}
      {rights.executive && rights.canRequest && <form className="space-y-3" onSubmit={async e => {
        e.preventDefault();
        const { kind, amount, reason } = values(e.currentTarget);
        if (await send({ action: "funding", kind, amount: Number(amount), reason })) setView("Requests");
      }}>
        <h3 className="font-semibold">Request board sign-off</h3>
        <select name="kind" aria-label="Approval type" className={field}><option value="contract">Contract value</option>
          <option value="capital">Strategic capital</option></select>
        <label className={label}>Total in {p.budgetCurrency}<input className={field} name="amount" type="number" step="0.01" min="0.01" required/></label>
        <label className={label}>Business justification<textarea className={field} name="reason" required minLength={3} maxLength={500}/></label>
        <button className={mainButton} disabled={busy}>Submit to board</button>
      </form>}
      {complete && <p>This project is {p.status.toLowerCase()}.</p>}
    </section>}
    {(view === "Requests" || view === "History") && <section className={panel + " space-y-4"}>
      <div className="grid sm:grid-cols-2 gap-3">
        <input className={field} type="search" placeholder="Search requests" aria-label="Search requests" value={search} onChange={e => setSearch(e.target.value)}/>
        <select className={field} value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter requests">
          <option value="">All {view === "History" ? "decisions" : "requests"}</option>
          {view === "History" ? ["Approved", "Rejected", "Withdrawn"].map(s => <option key={s}>{s}</option>) :
            <><option value="review">Needs my review</option><option value="mine">My requests</option></>}
        </select>
      </div>
      {!visible.length && <p className="text-slate-600 text-sm">{list.length ? "No matching requests." : view === "History" ?
        "No decisions yet." : external ? "No handover requests awaiting your signature." : "No pending requests."}</p>}
      {visible.map(d => <DecisionCard key={d.id} decision={d} {...props}/>)}
    </section>}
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
      <p className="font-medium">{externalPeople.find(a => a.positionId === s.position)?.name || s.label}</p>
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
        {uniquePeople(directory.people.filter(a => (a.guestRole !== "Shareholder" || shareholderPolicy === "selected") &&
          (a.positionId === selection || a.name.toLowerCase().includes(filter.trim().toLowerCase()))),[selection,...shares.map(s=>s.position)])
          .map(a => <option key={a.positionId} value={a.positionId}>{a.name}</option>)}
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
  return <form className="space-y-4 rounded-2xl border border-blue-200 p-4 sm:p-5" onSubmit={async e => {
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
          (automatic[key] ? "border-blue-300 bg-blue-50" : "border-blue-200")}>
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
        defaultChecked={share?.documents.includes(d.id)}/> {d.folder && d.folder + '/'}{d.name}</label>)}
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
