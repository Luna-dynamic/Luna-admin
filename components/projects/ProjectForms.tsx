"use client";
import { PersonName, PersonPhoto } from "./PersonName";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { teamChoices } from "@/lib/projectTeam";
import type { ProjectRights } from "@/lib/projects";
import { X, Plus, Trash2, Layers3, Check } from "lucide-react";
import { linkedUpdatesWarning, uniquePeople, optionalSections, type Member, type Project, type Milestone, type ProjectDepartment, type ProjectAssignment, departmentThemes, type DepartmentTheme } from "@/lib/projects";

export const field = "w-full rounded-lg border border-blue-300 px-3 py-2.5 bg-white text-sm text-blue-950 focus:outline-2 focus:outline-blue-500";
export const mainButton = "inline-flex items-center justify-center gap-2 bg-blue-700 text-white hover:bg-blue-800 font-semibold rounded-lg px-4 py-2.5 shadow-sm disabled:opacity-50";
export const plainButton = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 border border-blue-300 bg-white hover:bg-sky-50 text-blue-900 font-medium";
export const panel = "bg-white rounded-2xl border border-blue-100 p-5 shadow-sm shadow-blue-950/5";
export const dates = (date: string) => date ? new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Not set";

const colors = {
  Draft: "bg-blue-50 text-slate-600", Planning: "bg-blue-50 text-blue-700",
  Active: "bg-blue-100 text-blue-900", "On Hold": "bg-red-50 text-red-800",
  Completed: "bg-sky-50 text-blue-800", Archived: "bg-slate-200 text-slate-700",
};
export function ProjectAvatar({ project, compact = false }: { project: Pick<Project, "name" | "avatar">; compact?: boolean }) {
  const initials = project.name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join("").toUpperCase();
  const frame = "shrink-0 ring-1 ring-black/5 shadow-sm " + (compact ? "h-9 w-9 rounded-xl text-xs" : "h-16 w-16 rounded-2xl text-xl");
  return project.avatar
    ? <img className={frame + " object-cover bg-white"} src={project.avatar} alt="" />
    : <span aria-hidden className={frame + " grid place-items-center bg-gradient-to-br from-sky-100 to-blue-100 text-blue-900 font-bold"}>
      {initials || <Layers3 size={24}/>}
    </span>;
}

async function thumbnail(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error("Choose a JPEG, PNG or WebP image up to 8 MB.");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 192, 192);
    const size = Math.min(image.width, image.height);
    context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 192, 192);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally { image.close(); }
}

export function Badge({ status }: { status: Project["status"] }) {
  return <span className={"inline-flex rounded-full font-medium px-3 py-1 text-xs whitespace-nowrap " + colors[status]}>{status}</span>;
}
export function Progress({ value }: { value: number }) {
  return <div className="flex items-center gap-3 text-sm font-semibold">
    <progress className="min-w-0 flex-1 h-2 accent-blue-500 rounded-full overflow-hidden" max={100} value={value} aria-label="Progress"/>
    {value}%
  </div>;
}
export async function request(path: string, body?: object | FormData, method = "POST") {
  const response = await fetch("/api/projects" + path, body ? {
    method, headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
  } : { cache: "no-store" });
  const data = await response.json().catch(() => ({ message: response.status === 413 ? "The upload is too large." : "Unable to complete the request." }));
  if (!response.ok) throw Object.assign(new Error(data.message || "Unable to complete the request."),{status:response.status});
  return data;
}
export function Drawer({ title, close, children, wide }: { wide?: boolean; title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();close();}} className={"fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full bg-white backdrop:bg-slate-950/40 text-blue-950 "+(wide?"max-w-3xl":"max-w-xl")}>
    <header className="flex justify-between items-center p-5 border-b sticky top-0 bg-white z-10">
      <h2 className="text-xl font-bold min-w-0 break-words">{title}</h2>
      <button onClick={close} aria-label="Close"><X size={20}/></button>
    </header>
    <div className="p-5">{children}</div>
  </dialog>;
}

export function EditorWarning({message,ids,viewUpdates}:{
  message:string; ids:string[]; viewUpdates?:(ids:string[])=>void;
}){
  return <div role="alert" className="text-sm text-red-700">
    {message===linkedUpdatesWarning && ids.length>0 && viewUpdates ?
      <button type="button" className="w-full rounded-lg bg-red-50 px-3 py-2 text-left hover:bg-red-100 focus-visible:outline-2"
        onClick={()=>viewUpdates(ids)}>
        {message} <span className="inline-block font-semibold underline underline-offset-2">View updates →</span>
      </button> : message}
  </div>;
}

type Props = { people: Member[]; close: () => void; saved: (id: string) => void };
function ProjectDeletion({ project, mode, cancel, saved }: {
  project: Project; mode: NonNullable<ProjectRights["deletion"]>; cancel: () => void; saved: Props["saved"];
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (mode === "pending") return <p role="status">Deletion of <strong>{project.name}</strong> is awaiting Super Admin review.</p>;
  async function submit(action: "delete" | "request") {
    if (busy || reason.trim().length < 10) return;
    if (action === "delete" && !window.confirm("Permanently delete “" + project.name + "” and its linked work? This cannot be undone.")) return;
    setBusy(true);
    try {
      const result = await request("", { id: project.id, revision: project.revision, action, reason }, "DELETE");
      if (result.requested) saved(project.id);
      else window.location.replace("/dashboard/projects");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return <section className="space-y-4 text-sm">
    <h3 className="text-lg font-semibold">Delete {project.name}?</h3>
    <p>This permanently removes the project, its tasks, files, discussions, updates and Lab versions.
      Audit history and financial records are retained.</p>
    <p>{mode === "request" ? "Pending decisions require another account with Super Admin access to complete deletion." :
      "You can delete directly or send a request to a different Super Admin account for review."}</p>
    <label className="block">Reason for deletion (10–400 characters)
      <textarea className={field + " mt-2"} rows={3} maxLength={400} disabled={busy} value={reason} onChange={e => setReason(e.target.value)}/>
    </label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={plainButton} disabled={busy} onClick={cancel}>Cancel</button>
      <button className={plainButton + " disabled:opacity-50"} disabled={busy || reason.trim().length < 10}
        onClick={() => submit("request")}>Request Super Admin deletion</button>
      {mode === "direct" && <button className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
        disabled={busy || reason.trim().length < 10} onClick={() => submit("delete")}>Delete permanently</button>}
    </div>
  </section>;
}

export function ProjectForm({ people: directory, close, saved, project, admin, initialTab, initialMilestone, viewUpdates, deletion, deletionOnly }: Props & {
  deletion?: ProjectRights["deletion"]; deletionOnly?: boolean;
  viewUpdates?:(ids:string[])=>void;
  project?: Project; admin: boolean; initialTab?: string; initialMilestone?: string;
}) {
  const [deleting, setDeleting] = useState(false);
  const [value, set] = useState<Partial<Project>>(project ?? {
    name: "", category: "", description: "", owner: "", members: [], start: "", end: "", objectives: "",
    milestones: [], status: "Draft", progress: 0, budgetCurrency: "KES",
  });
  const [tab, select] = useState(initialTab || "Details");
  const [focus, setFocus] = useState(initialMilestone || "");
  const [search, setSearch] = useState("");
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const change = (patch: Partial<Project>) => { set({ ...value, ...patch }); setError(""); };
  const milestones = value.milestones ?? [];
  const key = (p: Member) => p.positionId || p.id;
  const label = (p: Member) => p.name;
  const { people, owner, members, unavailable } = teamChoices(directory, value);
  const displayed = uniquePeople(people, [owner, value.leadPosition, ...members]);
  const owners = uniquePeople(people.filter(p => !p.positionId || p.positionId !== p.id), [owner,...members]);
  const tabs = ["Details", "Schedule & budget", "Team", "Milestones", "Review"];
  const locked = !!project?.locked;
  const plan = (p: Partial<Project>) => ({
    name: p.name, description: p.description, category: p.category, start: p.start, end: p.end,
    budget: p.budget, milestones: p.milestones,
  });
  const planChanged = !!project && JSON.stringify(plan(project)) !== JSON.stringify(plan(value));
  const teamChanged = !!project && (value.leadPosition !== project.leadPosition ||
    JSON.stringify(value.departments) !== JSON.stringify(project.departments) || JSON.stringify(value.memberPositions) !== JSON.stringify(project.memberPositions) ||
    JSON.stringify(value.members) !== JSON.stringify(project.members) || value.avatar !== project.avatar);
  const rosterChanged = !project || project.owner !== value.owner || project.memberPositions !== value.memberPositions || project.members !== value.members;
  const invalid = !value.name?.trim() ? "Enter a project name." : !value.owner ? (people.length ? "Select a project owner." : "No eligible project owners are available for your current position.") :
    rosterChanged && unavailable.length ? "Open Team to review unavailable assignments before saving." :
    value.start && value.end && value.end < value.start ? "Check the project dates." :
    value.departments?.some(d => d.roles?.some(r => !r.title.trim() && r.responsibilities.trim())) ? "Add a role for each set of responsibilities." :
    value.departments?.some(d => !d.name.trim()) ? "Name each department in Team." :
    milestones.some(m => !m.title.trim()) ? "Give each milestone a title." :
    locked && planChanged && teamChanged ? "Save team or image changes separately from the plan approval." : "";
  function membership(ownerKey: string, memberKeys: string[]) {
    const lead = people.find(p => key(p) === ownerKey);
    const chosen = [...new Set([ownerKey, ...memberKeys])].filter(Boolean);
    const selected = people.filter(p => chosen.includes(key(p)));
    change({
      owner: lead?.id || (ownerKey === owner ? value.owner : ""), ownerPosition: lead?.positionId || (ownerKey === owner ? value.ownerPosition : undefined),
      members: [...new Set([...selected.map(p => p.id), ...(value.members || []).filter(id => chosen.includes(id) && unavailable.some(item => item.key === id))])],
      memberPositions: people.some(p => p.positionId) ? chosen : undefined,
      leadPosition: value.leadPosition && chosen.includes(value.leadPosition) && value.leadPosition !== ownerKey ? value.leadPosition : "",
      departments: value.departments?.map(d => ({ ...d, members: d.members.filter(k => chosen.includes(k) && k !== ownerKey),
        roles: d.roles?.filter(r => chosen.includes(r.key) && r.key !== ownerKey) })),
    });
  }
  async function submit() {
    if (busy || processing || invalid) return;
    if (locked && planChanged && reason.trim().length < 3) { select("Review"); setError("Enter the reason for the plan change."); return; }
    setBusy(true);
    try {
      const result = locked && planChanged ? await request("/governance", { project: project!.id, revision: project!.revision,
        command: { action: "plan", plan: plan(value), reason } }) : await request("", { ...value, departments: value.departments?.map(d => ({ ...d,
          roles: d.roles?.filter(r => r.title.trim()),
        })) });
      saved(result.id);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const editMilestone = (id: string, patch: Partial<Milestone>) => change({
    milestones: milestones.map(m => m.id === id ? { ...m, ...patch } : m),
  });
  const assigned = people.filter(p => members.includes(key(p)) || owner === key(p));
  const memberChoices = uniquePeople(assigned,[owner,value.leadPosition,...members]);
  const memberCount = memberChoices.length + unavailable.length;
  const ownerField = (
    <label className="block font-medium">
      Project owner <span className="text-red-700">*</span>
      <select required className={field} disabled={!admin || locked} value={owner} onChange={e => membership(e.target.value, members)}>
        <option value="">Select a project owner</option>
        {owner && !people.some(p => key(p) === owner) && <option value={owner}>{project?.ownerName || "Current owner"}</option>}
        {owners.map(p => <option key={key(p)} value={key(p)}>{label(p)}</option>)}
      </select>
    </label>
  );
  if (project && deletion && (deleting || deletionOnly)) return <Drawer title="Edit project" close={close}>
    <ProjectDeletion project={project} mode={deletion} saved={saved} cancel={deletionOnly ? close : () => setDeleting(false)}/>
  </Drawer>;
  return <Drawer title={project ? "Edit project" : "Create new project"} close={close}>
    <form className="space-y-4 text-sm" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <nav className="flex flex-wrap gap-1 border-b pb-3" aria-label="Project editor">
        {tabs.map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => select(t)}
          className={"rounded-md px-3 py-2 font-medium " + (tab === t ? "bg-blue-100 text-blue-900" : "hover:bg-blue-50")}>{t}</button>)}
      </nav>
      {!project && ownerField}
      {locked && <p className="text-slate-600">Plan changes require executive approval. Team and image edits can be saved separately.</p>}
      {tab === "Details" && <>
        <div className="flex items-center gap-4">
          <ProjectAvatar project={{ name: value.name || "", avatar: value.avatar }}/>
          <div className="min-w-0">
            <label className="font-medium">Project image
              <input className="block w-full mt-1 text-xs" type="file" accept="image/png,image/jpeg,image/webp" disabled={processing}
                onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setProcessing(true);
                  try { change({ avatar: await thumbnail(file) }); }
                  catch { setError("Choose a valid JPEG, PNG or WebP image up to 8 MB."); }
                  finally { setProcessing(false); }
                }}/>
            </label>
            {value.avatar && <button type="button" className="text-red-700 mt-1 text-xs" onClick={() => change({ avatar: "" })}>Remove image</button>}
          </div>
        </div>
        <label className="block font-medium">Project name<input className={field} maxLength={150} required value={value.name} onChange={e => change({ name: e.target.value })}/></label>
        <label className="block">Category<input className={field} maxLength={100} value={value.category} onChange={e => change({ category: e.target.value })}/></label>
        <label className="block">Description<textarea className={field} rows={4} maxLength={4000} value={value.description} onChange={e => change({ description: e.target.value })}/></label>
        {!locked && <label className="block">Objectives<textarea className={field} rows={3} maxLength={5000} value={value.objectives} onChange={e => change({ objectives: e.target.value })}/></label>}
        <p className="text-slate-600">Status · {value.status}</p>
      </>}
      {tab === "Schedule & budget" && <div className="grid sm:grid-cols-2 gap-4">
        <label>Start date<input className={field} type="date" value={value.start} onChange={e => change({ start: e.target.value })}/></label>
        <label>Target completion<input className={field} type="date" min={value.start} value={value.end} onChange={e => change({ end: e.target.value })}/></label>
        <label>Project budget<input className={field} type="number" min="0" max="1000000000000" step="0.01" value={value.budget ?? ""}
          onChange={e => change({ budget: e.target.value === "" ? undefined : Number(e.target.value), budgetCurrency: value.budgetCurrency || "KES" })}/></label>
        <label>Budget currency<select disabled={locked} className={field} value={value.budgetCurrency || "KES"}
          onChange={e => change({ budgetCurrency: e.target.value })}>
          {[...new Set([value.budgetCurrency || "KES", "KES", "USD", "EUR", "GBP", "UGX", "TZS", "ZAR", "KRW"])].map(c => <option key={c}>{c}</option>)}
        </select></label>
      </div>}
      {tab === "Team" && <>
        {project && ownerField}
        <label className="block">Chief Specialist<select className={field} value={value.leadPosition || ""} onChange={e => {
          const chief = e.target.value;
          change({ leadPosition: chief, departments: value.departments?.map(d => ({ ...d, members: d.members.filter(k => k !== chief), roles: d.roles?.filter(r => r.key !== chief) })) });
        }}>
          <option value="">Select a team member</option>
          {memberChoices.filter(p => key(p) !== owner).map(p => <option value={key(p)} key={key(p)}>{label(p)}</option>)}
        </select></label>
        <p className="text-xs text-slate-600">Add someone to the team below to make them available as Chief Specialist.</p>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Assigned members ({memberCount})</legend>
          {unavailable.length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-amber-950">
            <p>These assignments have no matching active position. To change the team, remove the old entries and select the correct positions below.</p>
            {unavailable.map(item => <div key={item.key} className="flex items-center justify-between gap-2 py-1">
              <span>{item.name}</span>
              {item.key === owner ? <span>Review project owner</span> :
                <button type="button" className={plainButton} onClick={() => membership(owner || "", members.filter(k => k !== item.key))}>Remove</button>}
            </div>)}
          </div>}
          <input className={field} type="search" placeholder="Find by name" value={search} onChange={e => setSearch(e.target.value)}/>
          <div className="max-h-48 overflow-y-auto divide-y">
            {displayed.filter(p => label(p).toLowerCase().includes(search.toLowerCase())).map(p =>
              <label key={key(p)} className="flex items-center gap-2 py-2">
                <input type="checkbox" disabled={owner === key(p)} checked={owner === key(p) || members.includes(key(p))}
                  onChange={e => membership(owner || "", e.target.checked ? [...members, key(p)] : members.filter(m => !people.some(a=>a.id===p.id && key(a)===m)))}/>
                <PersonName id={p.id} name={label(p)}/>
              </label>)}
          </div>
        </fieldset>
        <Departments departments={value.departments || []} people={memberChoices.filter(p => key(p) !== owner && key(p) !== value.leadPosition)}
          change={departments => change({ departments })}/>
      </>}
      {tab === "Milestones" && <>
        <div className="flex justify-between items-center">
          <h3 className="font-semibold">Milestones ({milestones.length})</h3>
          <button type="button" className="text-blue-700 flex items-center gap-1" onClick={() => {
            const id = crypto.randomUUID();
            change({ milestones: [...milestones, { id, title: "", due: "", done: false }] }); setFocus(id);
          }}><Plus size={16}/>Add milestone</button>
        </div>
        {milestones.map((m, i) => <div key={m.id} className="border rounded-lg p-3 space-y-3">
          <button type="button" className="w-full flex justify-between gap-3 font-semibold text-left" aria-expanded={focus === m.id}
            onClick={() => setFocus(focus === m.id ? "" : m.id)}><span>{m.title || "New milestone " + (i + 1)}</span>
            <span className="text-slate-500 text-xs shrink-0">{m.done ? "Completed" : dates(m.due)}</span></button>
          {focus === m.id && <fieldset disabled={m.done} className="space-y-3">
            <label className="block">Milestone name<input className={field} value={m.title} required maxLength={200} onChange={e => editMilestone(m.id, { title: e.target.value })}/></label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label>Start<input className={field} type="date" min={value.start} max={m.due || value.end} value={m.start || ""} onChange={e => editMilestone(m.id, { start: e.target.value })}/></label>
              <label>Due date<input className={field} type="date" min={m.start || value.start} max={value.end} value={m.due} onChange={e => editMilestone(m.id, { due: e.target.value })}/></label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label>Phase<input className={field} maxLength={64} value={m.category||""} onChange={e=>editMilestone(m.id,{category:e.target.value})}/></label>
              <label>Priority<select className={field} value={m.priority||"Standard"} onChange={e=>editMilestone(m.id,{priority:e.target.value as Milestone["priority"]})}>
                <option>Standard</option><option>Major</option><option>Critical Gate</option></select></label>
            </div>
            <label className="block">Responsible lead<select className={field} value={m.lead || ""} onChange={e => editMilestone(m.id, { lead: e.target.value })}>
              <option value="">Project management</option>
              {uniquePeople(assigned.filter(p => p.positionId),[m.lead,...members]).map(p => <option key={key(p)} value={p.positionId}>{label(p)}</option>)}
            </select></label>
            <label className="block">Acceptance criteria<textarea className={field} rows={3} maxLength={1500} value={m.acceptance || ""}
              placeholder="What evidence will demonstrate completion?" onChange={e => editMilestone(m.id, { acceptance: e.target.value })}/></label>
            <label className="block">Checklist <span className="text-slate-500">One item per line</span>
              <textarea className={field} rows={3} defaultValue={m.checklist?.join("\n")} onChange={e =>
                editMilestone(m.id, { checklist: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })}/>
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label>Relative weight<input className={field} type="number" min={1} max={10000} step={1} value={m.weight ?? ""}
                placeholder="1" onChange={e => editMilestone(m.id,{ weight: e.target.value ? Number(e.target.value) : undefined })}/></label>
              <label>Budget allocation ({value.budgetCurrency})<input className={field} type="number" min={0} step="0.01" value={m.allocation ?? ""}
                onChange={e => editMilestone(m.id,{ allocation: e.target.value ? Number(e.target.value) : undefined })}/></label>
            </div>
            <p className="text-xs text-slate-600">Weights default to 1. A weight of 2 counts twice as much. Allocated across all milestones · {value.budgetCurrency} {milestones.reduce((n,a) => n+(a.allocation || 0),0).toLocaleString()} of {value.budget?.toLocaleString() || 0}.</p>
            <SectionOptions hidden={m.hiddenSections} change={hiddenSections => editMilestone(m.id, { hiddenSections })}/>
            {milestones.length > 1 && <fieldset className="space-y-1"><legend className="font-medium">Prerequisites</legend>
              {milestones.filter(other => other.id !== m.id).map(other => <label key={other.id} className="block">
                <input type="checkbox" checked={m.dependsOn?.includes(other.id) || false} onChange={e => editMilestone(m.id, {
                  dependsOn: e.target.checked ? [...(m.dependsOn || []), other.id] : m.dependsOn?.filter(id => id !== other.id),
                })}/> {other.title || "Untitled milestone"}</label>)}
            </fieldset>}
            <button type="button" className="flex items-center gap-1 text-red-700" onClick={() => {
              const dependent=milestones.find(other=>other.dependsOn?.includes(m.id));
              if(dependent)return alert("Remove this prerequisite from “"+dependent.title+"” first.");
              if(project?.milestones.some(old=>old.id===m.id) && !confirm("Remove “"+m.title+"” from this plan? "+(locked?"Deletion requires approval.":"The change takes effect when you save.")))return;
              change({milestones:milestones.filter(a=>a.id!==m.id)});
            }}>
              <Trash2 size={16}/>{locked?"Request milestone deletion":"Delete milestone"}</button>
          </fieldset>}
        </div>)}
      </>}
      {tab === "Review" && <div className="space-y-3">
        <div className="flex items-center gap-3"><ProjectAvatar project={{ name: value.name || "", avatar: value.avatar }}/>
          <h3 className="text-lg font-semibold">{value.name || "Untitled project"}</h3>
        </div>
        <p>{value.category} · {dates(value.start || "")} to {dates(value.end || "")}</p>
        <p>{value.budgetCurrency} {value.budget?.toLocaleString() || "—"}</p>
        <p>{memberChoices.find(p => key(p) === owner)?.name || project?.ownerName} · {memberCount} members</p>
        {milestones.map(m => <p key={m.id}>{m.title} · {dates(m.due)}</p>)}
        {locked && planChanged && <label className="block">Reason for change<textarea className={field} value={reason} required minLength={3} maxLength={500} rows={3} onChange={e => setReason(e.target.value)}/></label>}
      </div>}
      {(error || invalid) && <EditorWarning message={error || invalid} viewUpdates={viewUpdates}
        ids={project?.milestones.filter(m=>!milestones.some(row=>row.id===m.id)).map(m=>m.id) || []}/>}
      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t bg-white py-4">
        {tab !== "Details" && <button type="button" className={plainButton} onClick={() => select(tabs[tabs.indexOf(tab) - 1])}>Back</button>}
        {tab !== "Review" && <button type="button" className={plainButton} onClick={() => select(tabs[tabs.indexOf(tab) + 1])}>Next</button>}
        <button disabled={busy || processing || !!invalid} className={mainButton}>{busy ? "Saving…" : locked && planChanged ? "Request approval" : project ? "Save changes" : "Create project"}</button>
        {project && deletion && (deletion === "pending" ? <span className="self-center">Deletion awaiting Super Admin review</span> :
          <button type="button" disabled={busy || processing} onClick={() => setDeleting(true)}
            className="ml-auto inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 font-medium text-red-700 hover:bg-red-50">
            <Trash2 size={16}/>Delete project</button>)}
      </div>
    </form>
  </Drawer>;
}

function Departments({ departments, people, change }: {
  departments: ProjectDepartment[]; people: Member[]; change: (departments: ProjectDepartment[]) => void;
}) {
  const update = (d: ProjectDepartment, patch: Partial<ProjectDepartment>) => change(
    departments.map(item => item.id === d.id ? { ...item, ...patch } : item),
  );
  return <fieldset className="space-y-3 border-t border-blue-100 pt-4">
    <legend className="font-semibold">Departments</legend>
    <p className="text-sm text-slate-600">People can work in several departments. Set their role in each one.</p>
    {departments.map((d, index) => {
      const color = departmentThemes[d.theme || "Ocean"];
      return <section key={d.id} className="rounded-xl border border-blue-100 p-3 space-y-3" style={{ borderTop: "4px solid " + color }}>
        <div className="flex gap-2 items-center">
          <input aria-label={"Department name " + (index + 1)} className={field} value={d.name} required maxLength={100}
            placeholder="Department name" onChange={e => update(d, { name: e.target.value })}/>
          <button type="button" className="p-2 text-slate-500 hover:text-red-700" aria-label={"Remove " + (d.name || "department")}
            onClick={() => change(departments.filter(a => a.id !== d.id))}><Trash2 size={16}/></button>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs font-semibold">Theme · {d.theme || "Ocean"}</span>
          {Object.entries(departmentThemes).map(([name, shade]) => <button type="button" key={name}
            title={name} aria-label={name + " theme for " + (d.name || "department " + (index + 1))}
            aria-pressed={(d.theme || "Ocean") === name} onClick={() => update(d, { theme: name as DepartmentTheme })}
            className="h-7 w-7 rounded-full grid place-items-center text-white focus-visible:outline-2 outline-offset-2 outline-blue-900"
            style={{ backgroundColor: shade }}>{(d.theme || "Ocean") === name && <Check size={15}/>}</button>)}
        </div>
        <details open={!d.name} className="space-y-2">
          <summary className="cursor-pointer font-semibold text-blue-800">Members ({d.members.length})</summary>
          {people.map(person => {
            const key = person.positionId || person.id;
            const selected = d.members.includes(key);
            const role = d.roles?.find(r => r.key === key);
            const edit = (patch: Partial<ProjectAssignment>) => update(d, { roles: [
              ...(d.roles || []).filter(r => r.key !== key), { key, title: "", responsibilities: "", ...role, ...patch },
            ] });
            return <div key={key} className="border-t border-blue-100 pt-2">
              <label className="flex gap-2 items-center"><input type="checkbox" checked={selected}
                aria-label={person.name + " in " + d.name} onChange={e => update(d, {
                  members: e.target.checked ? [...d.members, key] : d.members.filter(k => k !== key),
                  roles: d.roles?.filter(r => r.key !== key),
                })}/><PersonName id={person.id} name={person.name}/></label>
              {selected && <div className="pl-5 mt-2 space-y-2">
                <input className={field} aria-label={"Role for " + person.name + " in " + d.name} placeholder="Department role"
                  value={role?.title || ""} maxLength={120} onChange={e => edit({ title: e.target.value })}/>
                <textarea className={field} aria-label={"Responsibilities for " + person.name + " in " + d.name}
                  placeholder="Responsibilities" rows={2} value={role?.responsibilities || ""} maxLength={1500}
                  onChange={e => edit({ responsibilities: e.target.value })}/>
              </div>}
            </div>;
          })}
        </details>
      </section>;
    })}
    <button type="button" className={plainButton} disabled={departments.length >= 100}
      onClick={() => change([...departments, { id: crypto.randomUUID(), name: "", theme: "Ocean", members: [] }])}>
      <Plus size={16}/>Add department
    </button>
  </fieldset>;
}

export function SectionOptions({ hidden = [], change }: {
  hidden?: Milestone["hiddenSections"]; change?: (value: NonNullable<Milestone["hiddenSections"]>) => void;
}) {
  return <fieldset className="space-y-2 rounded-lg border p-3 text-sm">
    <legend className="px-1 font-medium">Milestone sections</legend>
    <div className="flex flex-wrap gap-4">{optionalSections.map(section =>
      <label key={section}><input type="checkbox" name="sections" value={section}
        {...(change ? { checked: !hidden.includes(section), onChange: () => change(hidden.includes(section)
          ? hidden.filter(s => s !== section) : [...hidden, section]) } : { defaultChecked: true })}/> {section}</label>)}</div>
    <p className="text-slate-600">Turning off Tasks stops new assignments. Existing tasks and required reviews stay visible.</p>
  </fieldset>;
}

export function TaskForm({ people, close, saved, project, milestones, initialMilestone }: Props & { project?: string; milestones?: Milestone[]; initialMilestone?: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [target,setTarget]=useState("");
  const assignee=people.find(p=>(p.positionId||p.id)===target);
  return <Drawer title={project ? "New project task" : "New standalone task"} close={close}>
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      setBusy(true);
      try {
        const result = await request("/tasks", { ...Object.fromEntries(new FormData(e.currentTarget)), project });
        saved(result.taskId || result.id);
      } catch (error) { setMessage((error as Error).message); }
      finally { setBusy(false); }
    }}>
      {initialMilestone && milestones?.length===1 ? <>
        <input type="hidden" name="milestoneId" value={initialMilestone}/>
        <p className="text-sm text-slate-600 break-words">{milestones[0].title}</p>
      </> : milestones && <label className="block">Milestone<select name="milestoneId" className={field} required defaultValue={initialMilestone || ""}>
        <option value="">Choose an open milestone</option>
        {milestones.filter(m => !m.done).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
      </select></label>}
      <label className="block">Task name<input required className={field} name="title" maxLength={200}/></label>
      <label className="block">Instructions<textarea required className={field} name="description" rows={5} maxLength={2000}/></label>
      <label className="block">Assign to<span className="flex gap-2 items-center">
        {assignee && <PersonPhoto id={assignee.id} name={assignee.name}/>}
        <select className={field} required name="to" value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">Choose member</option>
        {uniquePeople(people).map(p => <option key={p.positionId || p.id} value={p.positionId || p.id}>{p.name}</option>)}
      </select></span></label>
      <div className="grid grid-cols-2 gap-3">
        <label>Due date<input type="date" name="due" className={field} defaultValue={milestones?.find(m => m.id === initialMilestone)?.due}/></label>
        <label>Priority<select className={field} defaultValue="medium" name="priority">
          {["low", "medium", "high", "urgent"].map(p => <option key={p}>{p}</option>)}
        </select></label>
      </div>
      {project && <details><summary className="cursor-pointer text-sm text-slate-600">Hours and weight</summary>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <label>Estimated hours<input type="number" min="0" max="10000" step="0.25" name="hours" className={field}/></label>
          <label>Relative weight<input type="number" min="1" max="10000" defaultValue={1} name="weight" className={field}/></label>
        </div>
      </details>}
      {message && <p className="text-red-700" role="alert">{message}</p>}
      <button disabled={busy} className={mainButton}>{busy?"Creating…":"Create task"}</button>
    </form>
  </Drawer>;
}
