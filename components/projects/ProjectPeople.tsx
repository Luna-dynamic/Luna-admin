"use client";
import { PersonName, PersonPhoto } from "./PersonName";

import { useEffect, useState } from "react";
import { Building2, Trash2 } from "lucide-react";
import { starterTemplates } from "@/lib/milestoneSections";
import { milestoneCode, uniquePeople, optionalSections, departmentThemes, openProject, type ProjectDepartment, type ProjectDetail, type Member, type Milestone } from "@/lib/projects";
import { EditorWarning, SectionOptions, Drawer, field, mainButton, plainButton, request } from "./ProjectForms";
import { FilePicker } from "./Attachments";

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
  const [sending, setSending] = useState("");
  const [delivery, setDelivery] = useState<Record<string, string>>({});

  async function resend(person: Member) {
    if (sending || !confirm("Send the assignment email for " + p.name + " to " + person.name + " at their verified email address?")) return;
    setSending(person.id);
    try {
      const result = await request("/assignment-email", { project: p.id, recipient: person.id });
      setDelivery(current => ({ ...current, [person.id]: result.message }));
    } catch (error) {
      setDelivery(current => ({ ...current, [person.id]: (error as Error).message }));
    } finally {
      setSending("");
    }
  }
  const keyOf = (person: Member) => person.positionId || person.id;
  const members = uniquePeople(people.filter(person => p.memberPositions && person.positionId ?
    p.memberPositions.includes(person.positionId) : p.members.includes(person.id)), [p.ownerPosition, p.leadPosition, ...(p.departments || []).flatMap(d=>d.members)]);
  const owner = members.find(m => p.ownerPosition ? keyOf(m) === p.ownerPosition : m.id === p.owner);
  const chief = members.find(m => keyOf(m) === p.leadPosition);
  const departments = p.departments || [];
  const unassigned = members.filter(m => m !== owner && m !== chief && !departments.some(d => d.members.includes(keyOf(m))));
  const canConfigure = manage && !data.decisions.some(d => d.state === "Pending");
  function profile(person: Member) {
    const key = keyOf(person);
    return <article key={key} className="flex items-start gap-3 min-w-0">
      <PersonPhoto id={person.id} name={person.name} large/>
      <div className="min-w-0 flex-1 break-words">
        <h4 className="font-semibold">{person.name}</h4>
        <div className="mt-2 flex flex-wrap gap-3 text-sm font-medium text-blue-700">
          {manage && <button className="hover:underline" onClick={() => edit(key)}>Edit project role</button>}
          {(manage || person.id === data.userId) && <button className="hover:underline disabled:opacity-50" disabled={!!sending}
            onClick={() => resend(person)}>{sending === person.id ? "Sending..." : "Resend assignment email"}</button>}
        </div>
        {delivery[person.id] && <p className="mt-2 text-sm" role="status">{delivery[person.id]}</p>}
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
          <div className={"w-full max-w-md rounded-2xl border bg-white p-5 shadow-sm " + (i ? "border-blue-200" : "border-blue-200")}>
            <h3 className={"mb-3 text-sm font-semibold " + (i ? "text-slate-600" : "text-blue-800")}>{title}</h3>
            {person ? profile(person) : canConfigure ? <button onClick={configure} className="text-sm text-blue-700">Assign {title}</button> :
              <p className="text-sm text-slate-500">Unassigned</p>}
          </div>
        </div>)}
      {departments.length > 0 && <div className="w-px h-6 bg-slate-300"/>}
      <div className="grid gap-4 w-full sm:grid-cols-2 xl:grid-cols-3">
        {departments.map(d => {
          const team = members.filter(m => m !== owner && m !== chief && d.members.includes(keyOf(m)));
          const theme = departmentThemes[d.theme || "Ocean"];
          return <section key={d.id} className="rounded-2xl border border-blue-100 bg-white shadow-sm overflow-hidden"
            style={{ borderTop: "4px solid " + theme }}>
            <div className="flex gap-3 items-center p-4 border-b border-blue-100" style={{ backgroundColor: theme + "12" }}>
              <Building2 size={18} style={{ color: theme }} className="shrink-0"/>
              <h3 className="font-semibold flex-1 break-words min-w-0">{d.name}</h3>
              <span className="text-sm text-slate-600">{team.length}</span>
            </div>
            <div className="p-4 space-y-5">{team.length ? team.map(person => profile(person)) : <p className="text-sm text-slate-500">No members assigned</p>}</div>
          </section>;
        })}
      </div>
    </div>
    {unassigned.length > 0 && <section className="rounded-xl border border-dashed border-blue-300 p-5 space-y-4">
      <h3 className="font-semibold text-slate-600">Awaiting department assignment</h3>
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{unassigned.map(person => profile(person))}</div>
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
  const options = uniquePeople(people, [key, ...(data.project.memberPositions || [])]).filter(a => a.positionId === key || a.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <Drawer title={selected ? "Edit project role" : "Add member"} close={close}>
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true);
      const departmentRoles = assignable && departments.length ? form.getAll("department").map(id => ({
        departmentId: id, title: form.get("title-" + id), responsibilities: form.get("duties-" + id),
      })) : undefined;
      try { if (await save({ action: "member", key, departmentRoles, title: form.get("title"), responsibilities: form.get("responsibilities") })) close(); }
      finally { setBusy(false); }
    }}>
      {!selected && <input type="search" className={field} placeholder="Find a company member" value={search} onChange={e => setSearch(e.target.value)}/>}
      <label className="block">Member<select className={field} disabled={!!selected} required value={key} onChange={e => setKey(e.target.value)}>
        <option value="">Choose a person</option>
        {options.map(a => <option key={a.positionId} value={a.positionId}>{a.name}</option>)}
      </select></label>
      <div key={key} className="space-y-4">
        {assignable && departments.length > 0 && <fieldset className="space-y-3">
          <legend className="font-semibold">Departments and roles</legend>
          {departments.map(d => <DepartmentRole key={d.id} department={d} member={key} fallback={role}/>)}
        </fieldset>}
        <label className="block">Project role<input name="title" className={field} defaultValue={role?.title} maxLength={120}
          required={!assignable || !departments.length} placeholder="e.g. Site coordinator"/></label>
        <label className="block">Responsibilities and deliverables<textarea name="responsibilities" className={field}
          defaultValue={role?.responsibilities} maxLength={1500} rows={3} required={!assignable || !departments.length}/></label>
      </div>
      <p className="text-sm text-slate-600">This role describes work on this project. Company permissions follow the active position.</p>
      {(error || errorMessage) && <p role="alert" className="text-red-700">{error || errorMessage}</p>}
      <button className={mainButton} disabled={busy || !key}>{selected ? "Save role" : "Add member"}</button>
    </form>
  </Drawer>;
}

function DepartmentRole({ department, member, fallback }: {
  department: ProjectDepartment; member: string; fallback?: { title: string; responsibilities: string };
}) {
  const [selected, setSelected] = useState(department.members.includes(member));
  const role = department.roles?.find(r => r.key === member) || (selected ? fallback : undefined);
  return <div className="p-3 rounded-xl border border-blue-200 space-y-2">
    <label className="flex items-center gap-2 font-medium">
      <input type="checkbox" name="department" checked={selected} value={department.id} onChange={e => setSelected(e.target.checked)}/>
      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: departmentThemes[department.theme || "Ocean"] }}/>
      {department.name}
    </label>
    {selected && <div className="space-y-2">
      <label className="block text-sm">Role in {department.name}<input className={field} name={"title-" + department.id}
        required maxLength={120} defaultValue={role?.title}/></label>
      <label className="block text-sm">Responsibilities in {department.name}<textarea className={field} name={"duties-" + department.id}
        rows={2} maxLength={1500} defaultValue={role?.responsibilities}/></label>
    </div>}
  </div>;
}

export function MilestoneComposer({ data, close, publish, errorMessage, source, editing=false, viewUpdates }: {
  viewUpdates?:(ids:string[])=>void;
  errorMessage: string; source?: Milestone; editing?: boolean;
  data: ProjectDetail; close: () => void; publish: (form: FormData) => Promise<boolean>;
}) {
  const { project: p } = data;
  const { people: directory, error } = useDirectory(p.id);
  const [phase,setPhase]=useState(source?.category||"");
  const [due,setDue]=useState(editing?source?.due||"":"");
  const [batch,advance]=useState(0);
  const [lead, setLead] = useState(editing ? source?.lead || "" : "");
  const [responsible, setResponsible] = useState<string[]>(editing ? source?.responsible || [] : []);
  const [start,setStart] = useState(editing ? source?.start || "" : "");
  const [dirty,setDirty] = useState(false);
  const [warning,warn] = useState("");
  const [hidden,setHidden] = useState(source?.hiddenSections || []);
  const [depends,setDepends] = useState<string[]>(editing ? source?.dependsOn || [] : []);
  const earliest = p.milestones.filter(m=>depends.includes(m.id)).reduce((date,m)=>m.due>date?m.due:date,p.start || "");
  const [search, setSearch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const templates = [...starterTemplates(), ...(data.templates || [])];
  const [templateId,setTemplateId] = useState("");
  const template = templates.find(t => t.id === templateId);
  const roster = editing ? data.people.filter(a=>a.positionId && p.memberPositions?.includes(a.positionId)) : directory;
  const people = uniquePeople(roster, [lead, ...responsible, ...(p.memberPositions || []), data.selected])
    .sort((a,b)=>Number(p.members.includes(b.id))-Number(p.members.includes(a.id)) || a.name.localeCompare(b.name));
  const ownerChoice=people.find(a=>lead && a.positionId===lead);
  const shown = people.filter(a => a.positionId !== lead && a.name.toLowerCase().includes(search.trim().toLowerCase()));
  const added = people.filter(a => (a.positionId === lead || responsible.includes(a.positionId || "")) && !p.members.includes(a.id));
  const dismiss = () => {if(!busy && (!dirty || confirm("Discard these changes?")))close();};
  const canDelete=editing && source && data.rights.edit && !source.done && !source.inReview && !data.planPending;
  const [deleting,setDeleting]=useState(false);
  async function deleteMilestone(){
    if(!source || !canDelete || busy)return;
    if(!confirm("Delete “"+source.title+"”? This cannot be undone."))return;
    const form=new FormData();
    form.set("action","delete");
    form.set("project",p.id);
    form.set("revision",String(p.revision));
    form.set("milestone",source.id);
    warn("");
    setBusy(true);
    setDeleting(true);
    try {if(await publish(form))close();}
    finally {setBusy(false);setDeleting(false);}
  }
  const title = editing ? "Edit milestone" : source ? "Copy milestone" : "New milestone";
  return <Drawer title={title} close={dismiss}>
    <form key={batch} className="space-y-5 text-sm" onChange={()=>setDirty(true)} onSubmit={async e => {
      e.preventDefault();
      if(busy)return;
      const form = new FormData(e.currentTarget);
      const checks = String(form.get("checklist") || "").split("\n").map(x=>x.trim()).filter(Boolean);
      if(!String(form.get("title") || "").trim())return warn("Enter a milestone name.");
      if(checks.length>30 || checks.some(c=>c.length>300))return warn("Use up to 30 items, each under 301 characters.");
      if(new Set(checks).size!==checks.length)return warn("Remove repeated checklist items.");
      if(editing && source?.checked?.some(i=>!checks.includes(source.checklist?.[i] || "")) && !confirm("Remove or rename completed checklist items? Changed items will need checking again."))return;
      warn("");
      for (const section of hidden) form.append("hiddenSections", section);
      form.set("action", editing ? "edit" : "create");
      if(editing && source)form.set("milestone",source.id);
      form.set("project", p.id);
      form.set("revision", String(p.revision));
      for (const key of responsible) form.append("responsible", key);
      for (const file of files) form.append("file", file);
      setBusy(true);
      const again=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="again";
      if(again)form.set("stay","1");
      try {
        if(await publish(form)){
          if(!again)return close();
          setDirty(false);setLead("");setResponsible([]);setDepends([]);setStart("");setDue("");setSearch("");
          setTemplateId("");setFiles([]);setHidden([]);advance(n=>n+1);
        }
      }finally {setBusy(false);}
    }}>
      {batch>0 && <p className="text-emerald-700" role="status">Saved. Ready for the next milestone.</p>}
      <label className="block font-medium">Milestone name<input autoFocus placeholder="What needs to happen?" defaultValue={editing ? source?.title : source ? ("Copy of "+source.title).slice(0,200) : ""} name="title" className={field+" mt-1"} required maxLength={200}/></label>
      <div className="grid sm:grid-cols-[2fr_1.5fr_1fr] gap-2">
        <label>Phase<input className={field} name="category" value={phase} onChange={e=>setPhase(e.target.value)} list="phases" placeholder="General" maxLength={64}/></label>
        <datalist id="phases">{[...new Set(p.milestones.map(m=>m.category).filter(Boolean))].map(s=><option key={s} value={s}/>)}</datalist>
        <label>Priority<select className={field} name="priority" defaultValue={source?.priority||"Standard"}>
          <option>Standard</option><option>Major</option>{(data.rights.manage || source?.priority==="Critical Gate") && <option>Critical Gate</option>}
        </select></label>
        <label>Weight<input type="number" name="weight" required min={1} max={10000} defaultValue={source?.weight||1} className={field}/></label>
      </div>
      {!source && data.rights.manage && <label className="block">Template<select name="template" className={field} value={templateId} onChange={e => {
        const form = e.currentTarget.form!;
        const criteria = form.elements.namedItem("acceptance") as HTMLTextAreaElement;
        const checks = form.elements.namedItem("checklist") as HTMLTextAreaElement;
        if ((criteria.value !== (template?.acceptance || "") || checks.value !== (template?.checklist || []).join("\n")) &&
          !confirm("Replace the current checklist and acceptance criteria with this template?")) return;
        setTemplateId(e.target.value);
      }}>
        <option value="">Blank milestone</option>
        {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>}
      {template && <p>{template.sections.map(s => s.name + " (" + s.fields.length + " fields)").join(" · ")}</p>}
      <div className="grid sm:grid-cols-2 gap-3">
        <label>Start date<input type="date" name="start" className={field} value={start} onChange={e=>setStart(e.target.value)} min={earliest} max={p.end}/></label>
        <label>Due date<input type="date" name="due" className={field} value={due} onChange={e=>setDue(e.target.value)} min={start > earliest ? start : earliest} max={p.end} required/></label>
      </div>
      {editing && due!==source?.due && <label className="block">Reason for changing the date<input className={field} name="reason" required minLength={3} maxLength={500}/></label>}
      <label className="block">Owner<span className="flex items-center gap-2">{ownerChoice && <PersonPhoto id={ownerChoice.id} name={ownerChoice.name}/>}<select name="lead" className={field} value={lead} onChange={e => {setLead(e.target.value); setResponsible(responsible.filter(k=>k!==e.target.value));}}>
        <option value="">Project management</option>
        {lead && !people.some(a=>a.positionId===lead) && <option value={lead}>Current lead</option>}
        {people.map(a => <option value={a.positionId} key={a.positionId}>{a.name}</option>)}
      </select></span></label>
      <details className="rounded-xl border border-slate-200 p-3 space-y-3">
        <summary className="cursor-pointer font-medium">Team · {responsible.length} selected</summary>
        <input className={field} type="search" placeholder="Find by name" value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="max-h-44 overflow-y-auto rounded-lg border px-3 divide-y">
          {shown.map(a => <label key={a.positionId} className="flex items-start gap-2 py-2">
            <input className="mt-1" type="checkbox" checked={responsible.includes(a.positionId!)} onChange={e =>
              setResponsible(e.target.checked ? [...responsible, a.positionId!] : responsible.filter(k => k !== a.positionId))}/>
            <span><PersonName id={a.id} name={a.name}/>{!p.members.includes(a.id) && <span className="text-blue-700"> · Add to project</span>}</span>
          </label>)}
        </div>
        {!shown.length && <p className="text-slate-500">No other people found.</p>}
      </details>
      {added.length > 0 && <p className="text-blue-800">New project members · {added.map(a => a.name).join(", ")}</p>}
      <label className="block">What to deliver<textarea key={templateId} defaultValue={source?.acceptance || template?.acceptance} name="acceptance" className={field} rows={3} maxLength={1500}/></label>
      <label className="block">Checklist (one item per line)<textarea key={templateId} defaultValue={(source?.checklist || template?.checklist)?.join("\n")} name="checklist" className={field} rows={3}/></label>
      {p.milestones.some(m=>!editing || m.id!==source?.id) && <details className="rounded-xl border p-3 space-y-2">
        <summary className="cursor-pointer font-medium">Finish first · {depends.length}</summary>
        {p.milestones.filter(m=>!editing || m.id!==source?.id).map(m => <label className="block" key={m.id}>
          <input name="dependsOn" type="checkbox" value={m.id} checked={depends.includes(m.id)}
            onChange={e=>setDepends(e.target.checked ? [...depends,m.id] : depends.filter(k=>k!==m.id))}/> {milestoneCode(m)} {m.title} · {m.due}</label>)}
      </details>}
      <details className="rounded-xl border p-3 space-y-3"><summary className="cursor-pointer font-medium">Sections{!editing && " and files"}</summary>
        <SectionOptions hidden={hidden} change={setHidden}/>
        {!editing && <FilePicker files={files} change={setFiles}/>}
      </details>
      <div className="sticky bottom-0 border-t bg-white py-3 space-y-2">
        {(warning || (!editing && error) || errorMessage) && <EditorWarning message={warning || errorMessage || error}
          viewUpdates={viewUpdates} ids={editing && source?[source.id]:[]}/>}
        <div className="flex flex-wrap justify-end gap-2">
          {canDelete && <button type="button" className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-2 py-2 font-medium text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={busy} onClick={deleteMilestone}>
            <Trash2 size={16} aria-hidden="true"/>{deleting?"Deleting…":"Delete milestone"}
          </button>}
          <button type="button" className={plainButton} disabled={busy} onClick={dismiss}>Cancel</button>
          <button className={mainButton} disabled={busy}>{busy && !deleting?"Saving…":editing?"Save changes":"Create milestone"}</button>
          {!source && <button className={plainButton} disabled={busy} value="again">Save & add another</button>}</div>
      </div>
    </form>
  </Drawer>;
}
