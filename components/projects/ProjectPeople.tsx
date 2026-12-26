"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, Reply } from "lucide-react";
import { openProject, type ProjectDetail, type Member, type Milestone, type MilestoneComment } from "@/lib/projects";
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

export function ProjectTeam({ data, manage, edit, add, configure }: {
  data: ProjectDetail; manage: boolean; edit: (key: string) => void; add: () => void; configure: () => void;
}) {
  const { project: p, people } = data;
  const keyOf = (person: Member) => person.positionId || person.id;
  const members = people.filter(person => p.memberPositions && person.positionId ?
    p.memberPositions.includes(person.positionId) : p.members.includes(person.id));
  const owner = members.find(m => p.ownerPosition ? keyOf(m) === p.ownerPosition : m.id === p.owner);
  const chief = members.find(m => keyOf(m) === p.leadPosition);
  const departments = p.departments || [];
  const unassigned = members.filter(m => m !== owner && m !== chief && !departments.some(d => d.members.includes(keyOf(m))));
  const canConfigure = manage && !data.decisions.some(d => d.state === "Pending");
  function profile(person: Member) {
    const key = keyOf(person);
    const role = p.assignments?.find(a => a.key === key);
    return <article key={key} className="flex items-start gap-3 min-w-0">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 font-semibold text-xs text-slate-700">
        {person.name.split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase()}
      </span>
      <div className="min-w-0 flex-1 break-words">
        <h4 className="font-semibold">{person.name}</h4>
        <p className="text-xs text-slate-500">{person.title} {person.pfNumber}</p>
        {role && <div className="mt-2 text-sm"><b>{role.title}</b><p className="whitespace-pre-wrap">{role.responsibilities}</p></div>}
        {manage && <button className="mt-2 text-orange-700 text-sm font-medium hover:underline" onClick={() => edit(key)}>Edit project role</button>}
      </div>
    </article>;
  }
  return <section className="space-y-5">
    <div className="flex flex-wrap gap-3 justify-between items-center">
      <h2 className="font-semibold text-lg">Project team <span className="text-sm font-normal text-slate-500">· {members.length} members</span></h2>
      <div className="flex gap-2">
        {canConfigure && <button className={plainButton} onClick={configure}>Manage team</button>}
        {manage && <button className={mainButton} onClick={add}>Add member</button>}
      </div>
    </div>
    <div className="grid justify-items-center">
      {[{ title: "Project owner", person: owner }, { title: "Chief Specialist", person: chief }].map(({ title, person }, i) =>
        <div key={title} className="grid justify-items-center w-full">
          {i > 0 && <div className="w-px h-6 bg-slate-300"/>}
          <div className={"w-full max-w-md rounded-2xl border bg-white p-5 shadow-sm " + (i ? "border-slate-200" : "border-orange-200")}>
            <h3 className={"mb-3 text-sm font-semibold " + (i ? "text-slate-600" : "text-orange-800")}>{title}</h3>
            {person ? profile(person) : canConfigure ? <button onClick={configure} className="text-sm text-orange-700">Assign {title}</button> :
              <p className="text-sm text-slate-500">Unassigned</p>}
          </div>
        </div>)}
      {departments.length > 0 && <div className="w-px h-6 bg-slate-300"/>}
      <div className="grid gap-4 w-full sm:grid-cols-2 xl:grid-cols-3">
        {departments.map(d => {
          const team = members.filter(m => m !== owner && m !== chief && d.members.includes(keyOf(m)));
          return <section key={d.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex gap-3 items-center bg-slate-50 p-4 border-b border-slate-200">
              <Building2 size={18} className="text-slate-500 shrink-0"/>
              <h3 className="font-semibold flex-1 break-words min-w-0">{d.name}</h3>
              <span className="text-sm text-slate-600">{team.length}</span>
            </div>
            <div className="p-4 space-y-5">{team.length ? team.map(profile) : <p className="text-sm text-slate-500">No members assigned</p>}</div>
          </section>;
        })}
      </div>
    </div>
    {unassigned.length > 0 && <section className="rounded-xl border border-dashed border-slate-300 p-5 space-y-4">
      <h3 className="font-semibold text-slate-600">Awaiting department assignment</h3>
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{unassigned.map(profile)}</div>
    </section>}
  </section>;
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
  const departments = data.project.departments || [];
  const assignable = key !== (data.project.ownerPosition || data.project.owner) && key !== data.project.leadPosition;
  const options = people.filter(a => a.positionId === key || (a.name + " " + a.title).toLowerCase().includes(search.trim().toLowerCase()));
  return <Drawer title={selected ? "Edit project role" : "Add member"} close={close}>
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true);
      try { if (await save({ action: "member", key, departmentId: form.get("department") ?? undefined, title: form.get("title"), responsibilities: form.get("responsibilities") })) close(); }
      finally { setBusy(false); }
    }}>
      {!selected && <input type="search" className={field} placeholder="Find a company member" value={search} onChange={e => setSearch(e.target.value)}/>}
      <label className="block">Member<select className={field} disabled={!!selected} required value={key} onChange={e => setKey(e.target.value)}>
        <option value="">Choose a person</option>
        {options.map(a => <option key={a.positionId} value={a.positionId}>{a.name} · {a.title}</option>)}
      </select></label>
      <div key={key} className="space-y-4">
        {assignable && departments.length > 0 && <label className="block">Department
          <select className={field} name="department" defaultValue={departments.find(d => d.members.includes(key))?.id || ""}>
            <option value="">Unassigned</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>}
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
  const [parentId, setParentId] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const comments = data.comments.filter(c => c.milestone === milestone.id);
  const project = data.project.id;
  const writable = data.member && openProject(data.project);
  const byId = new Map(comments.map(c => [c.id, c]));
  const parent = byId.get(parentId);
  const threads = new Map<string, MilestoneComment[]>();
  const roots = new Map<string, string>();
  for (const comment of comments) {
    const root = roots.get(comment.parentId || "") || comment.id;
    roots.set(comment.id, root);
    const thread = threads.get(root) || [];
    thread.push(comment);
    threads.set(root, thread);
  }
  function reply(id: string) {
    setParentId(id);
    input.current?.focus();
  }
  return <section className="space-y-3 border-t pt-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">Discussion ({comments.length})</h3>
      {writable && <button className="text-sm font-semibold text-orange-700" disabled={busy} onClick={() => reply("")}>New comment</button>}
    </div>
    {[...threads].map(([root, thread]) => <section key={root} className="rounded-xl border border-slate-200 p-3 sm:p-4">
      {thread.map(c => <article key={c.id} className={"space-y-2 " + (c.id === root ? "" : "mt-3 border-l-2 border-orange-200 pl-3 sm:ml-5")}>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><b>{c.author}</b>
          <time className="text-xs text-slate-500">{new Date(c.at).toLocaleString()}</time>
        </div>
        {c.parentId && <p className="text-xs text-slate-500">In reply to {byId.get(c.parentId)?.author}</p>}
        <p className="whitespace-pre-wrap break-words text-sm">{c.message}</p>
        <Attachments project={project} files={c.files} milestone/>
        {writable && <button disabled={busy} onClick={() => reply(c.id)} className="flex gap-1 items-center text-sm font-semibold text-orange-700">
          <Reply size={15}/>Reply
        </button>}
      </article>)}
    </section>)}
    {writable && <form className="space-y-2" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      form.set("action", "comment");
      form.set("project", project);
      form.set("revision", String(data.project.revision));
      form.set("milestone", milestone.id);
      if (parent) form.set("parentId", parent.id);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try { if (await publish(form)) { setMessage(""); setFiles([]); setParentId(""); } }
      finally { setBusy(false); }
    }}>
      {parent && <div className="flex items-center justify-between gap-3 rounded-lg bg-orange-50 p-3 text-sm">
        <div className="min-w-0"><b>Replying to {parent.author}</b><p className="truncate">{parent.message || parent.files[0]?.name}</p></div>
        <button type="button" disabled={busy} className="shrink-0 text-orange-800" onClick={() => reply("")}>Cancel reply</button>
      </div>}
      <textarea ref={input} className={field} rows={2} aria-label="Milestone comment" name="message" value={message}
        onChange={e => setMessage(e.target.value)} disabled={busy} maxLength={4000} placeholder={parent ? "Write a reply" : "Message the project team"}/>
      <FilePicker files={files} change={setFiles}/>
      <button className={plainButton} disabled={busy || !message.trim() && !files.length}>{parent ? "Send reply" : "Send comment"}</button>
    </form>}
  </section>;
}
