"use client";

import { useEffect, useState } from "react";
import { openProject, type ProjectDetail, type Member, type Milestone } from "@/lib/projects";
import { Drawer, field, mainButton, plainButton, request } from "./ProjectForms";
import { FilePicker, Attachments } from "./Attachments";

type Choice = Member & { positionId: string; guestRole?: string };
export function useDirectory(project: string, guests = false) {
  const [people, setPeople] = useState<Choice[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    request("/people?project=" + project + (guests ? "&guests=true" : "")).then(result => {
      if (current) setPeople(result.people);
    }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [project, guests]);
  return { people, error };
}

export function MemberEditor({ data, selected, close, save, errorMessage }: {
  errorMessage: string;
  data: ProjectDetail; selected?: string; close: () => void; save: (command: object) => Promise<boolean>;
}) {
  const { people, error } = useDirectory(data.project.id);
  const [search, setSearch] = useState("");
  const [key, setKey] = useState(selected || "");
  const [busy, setBusy] = useState(false);
  const role = data.project.assignments?.find(a => a.key === key);
  const options = people.filter(a => a.positionId === key || (a.name + " " + a.title).toLowerCase().includes(search.trim().toLowerCase()));
  return <Drawer title={selected ? "Edit project role" : "Add member"} close={close}>
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true);
      try { if (await save({ action: "member", key, title: form.get("title"), responsibilities: form.get("responsibilities") })) close(); }
      finally { setBusy(false); }
    }}>
      {!selected && <input type="search" className={field} placeholder="Find a company member" value={search} onChange={e => setSearch(e.target.value)}/>}
      <label className="block">Member<select className={field} disabled={!!selected} required value={key} onChange={e => setKey(e.target.value)}>
        <option value="">Choose a person</option>
        {options.map(a => <option key={a.positionId} value={a.positionId}>{a.name} · {a.title}</option>)}
      </select></label>
      <div key={key} className="space-y-4">
        <label className="block">Project role<input name="title" className={field} defaultValue={role?.title} maxLength={120}
          required placeholder="e.g. Site coordinator"/></label>
        <label className="block">Responsibilities and deliverables<textarea name="responsibilities" className={field}
          defaultValue={role?.responsibilities} maxLength={1500} rows={5} required/></label>
      </div>
      <p className="text-sm text-slate-600">This role describes work on this project. Company permissions follow the active position.</p>
      {(error || errorMessage) && <p role="alert" className="text-red-700">{error || errorMessage}</p>}
      <button className={mainButton} disabled={busy || !key}>{selected ? "Save role" : "Add member"}</button>
    </form>
  </Drawer>;
}

export function MilestoneComposer({ data, close, publish, errorMessage }: {
  errorMessage: string;
  data: ProjectDetail; close: () => void; publish: (form: FormData) => Promise<boolean>;
}) {
  const { project: p } = data;
  const { people, error } = useDirectory(p.id);
  const [lead, setLead] = useState("");
  const [responsible, setResponsible] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const shown = people.filter(a => (a.name + " " + a.title).toLowerCase().includes(search.trim().toLowerCase()));
  const added = people.filter(a => (a.positionId === lead || responsible.includes(a.positionId)) && !p.members.includes(a.id));
  return <Drawer title="New milestone" close={close}>
    <form className="space-y-4 text-sm" onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      form.set("action", "create");
      form.set("project", p.id);
      form.set("revision", String(p.revision));
      for (const key of responsible) form.append("responsible", key);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try { if (await publish(form)) close(); }
      finally { setBusy(false); }
    }}>
      <label className="block">Milestone name<input name="title" className={field} required maxLength={200}/></label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>Start date<input type="date" name="start" className={field} min={p.start} max={p.end}/></label>
        <label>Due date<input type="date" name="due" className={field} min={p.start} max={p.end} required/></label>
      </div>
      <label className="block">Responsible lead<select name="lead" className={field} value={lead} onChange={e => setLead(e.target.value)}>
        <option value="">Project management</option>
        {people.map(a => <option value={a.positionId} key={a.positionId}>{a.name} · {a.title}</option>)}
      </select></label>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Responsible people ({responsible.length})</legend>
        <input className={field} type="search" placeholder="Find people across the company" value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="max-h-44 overflow-y-auto rounded-lg border px-3 divide-y">
          {shown.map(a => <label key={a.positionId} className="flex items-start gap-2 py-2">
            <input className="mt-1" type="checkbox" checked={responsible.includes(a.positionId)} onChange={e =>
              setResponsible(e.target.checked ? [...responsible, a.positionId] : responsible.filter(k => k !== a.positionId))}/>
            <span>{a.name} · {a.title}{!p.members.includes(a.id) && <span className="text-orange-700"> · Add to project</span>}</span>
          </label>)}
        </div>
        {added.length > 0 && <p className="text-orange-800">New project members · {added.map(a => a.name).join(", ")}</p>}
      </fieldset>
      <label className="block">Acceptance criteria<textarea name="acceptance" className={field} rows={3} maxLength={1500}/></label>
      <label className="block">Checklist (one item per line)<textarea name="checklist" className={field} rows={3}/></label>
      {p.milestones.length > 0 && <details className="space-y-2">
        <summary className="cursor-pointer font-medium">Prerequisites</summary>
        {p.milestones.map(m => <label className="block" key={m.id}><input name="dependsOn" type="checkbox" value={m.id}/> {m.title}</label>)}
      </details>}
      <FilePicker files={files} change={setFiles}/>
      {(error || errorMessage) && <p role="alert" className="text-red-700">{error || errorMessage}</p>}
      <button className={mainButton} disabled={busy}>Create milestone</button>
    </form>
  </Drawer>;
}

export function Conversation({ data, milestone, publish }: {
  data: ProjectDetail; milestone: Milestone; publish: (form: FormData) => Promise<boolean>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const comments = data.comments.filter(c => c.milestone === milestone.id);
  const project = data.project.id;
  return <section className="space-y-3 border-t pt-3">
    <h3 className="font-semibold">Discussion ({comments.length})</h3>
    {comments.map(c => <article key={c.id} className="rounded-lg bg-slate-50 p-3 space-y-2">
      <div className="flex justify-between gap-3 text-sm"><b>{c.author}</b><time className="text-slate-500">{new Date(c.at).toLocaleString()}</time></div>
      <p className="whitespace-pre-wrap break-words text-sm">{c.message}</p>
      <Attachments project={project} files={c.files} milestone/>
    </article>)}
    {data.member && openProject(data.project) && <form className="space-y-2" onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      form.set("action", "comment");
      form.set("project", project);
      form.set("revision", String(data.project.revision));
      form.set("milestone", milestone.id);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try { if (await publish(form)) { setMessage(""); setFiles([]); } }
      finally { setBusy(false); }
    }}>
      <textarea className={field} rows={2} aria-label="Milestone comment" name="message" value={message} onChange={e => setMessage(e.target.value)}
        maxLength={4000} placeholder="Message the project team"/>
      <FilePicker files={files} change={setFiles}/>
      <button className={plainButton} disabled={busy || !message.trim() && !files.length}>Send comment</button>
    </form>}
  </section>;
}
