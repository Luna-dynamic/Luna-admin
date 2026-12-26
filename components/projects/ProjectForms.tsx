"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, Plus, Trash2 } from "lucide-react";
import { type Member, type Project, type Milestone } from "@/lib/projects";

export const field = "w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white text-sm text-slate-900 focus:outline-2 focus:outline-orange-500";
export const mainButton = "inline-flex items-center justify-center gap-2 bg-orange-600 text-white hover:bg-orange-700 font-medium rounded-lg px-4 py-2.5 disabled:opacity-50";
export const plainButton = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-medium";
export const panel = "bg-white rounded-xl border border-slate-200 p-5 shadow-sm";
export const dates = (date: string) => date ? new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Not set";

const colors = {
  Draft: "bg-slate-100 text-slate-600", Planning: "bg-blue-50 text-blue-700",
  Active: "bg-emerald-50 text-emerald-700", "On Hold": "bg-amber-50 text-amber-800",
  Completed: "bg-indigo-50 text-indigo-700", Archived: "bg-slate-200 text-slate-700",
};
export function ProjectAvatar({ project }: { project: Pick<Project, "name" | "avatar"> }) {
  return project.avatar
    ? <img className="h-14 w-14 rounded-xl object-cover shrink-0" src={project.avatar} alt="" />
    : <span className="h-14 w-14 shrink-0 flex items-center justify-center rounded-xl bg-orange-50 text-orange-700 font-bold text-xl">{project.name.trim().slice(0, 1).toUpperCase() || "P"}</span>;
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
    <progress className="flex-1 h-2 accent-orange-500 rounded-full overflow-hidden" max={100} value={value} aria-label="Progress"/>
    {value}%
  </div>;
}
export async function request(path: string, body?: object | FormData, method = "POST") {
  const response = await fetch("/api/projects" + path, body ? {
    method, headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
  } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Unable to complete the request.");
  return data;
}
export function Drawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={close} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-xl bg-white backdrop:bg-slate-950/40 text-slate-900">
    <header className="flex justify-between items-center p-5 border-b sticky top-0 bg-white z-10">
      <h2 className="text-xl font-bold">{title}</h2>
      <button onClick={close} aria-label="Close"><X size={20}/></button>
    </header>
    <div className="p-5">{children}</div>
  </dialog>;
}

type Props = { people: Member[]; close: () => void; saved: (id: string) => void };
export function ProjectForm({ people, close, saved, project, admin }: Props & { project?: Project; admin: boolean }) {
  const [value, set] = useState<Partial<Project>>(project ?? {
    name: "", category: "", description: "", owner: "", members: [], start: "", end: "", objectives: "",
    milestones: [], status: "Draft", progress: 0,
  });
  const [search, setSearch] = useState("");
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (patch: Partial<Project>) => set({ ...value, ...patch });
  const milestones = value.milestones ?? [];
  const key = (p: Member) => p.positionId || p.id;
  const label = (p: Member) => [p.name, p.title, p.pfNumber].filter(Boolean).join(" · ");
  const owner = value.ownerPosition || people.find(p => p.id === value.owner)?.positionId || value.owner;
  const members = value.memberPositions ?? (value.members ?? []).map(id => people.find(p => p.id === id)?.positionId || id);
  function membership(ownerKey: string, memberKeys: string[]) {
    const lead = people.find(p => key(p) === ownerKey);
    const selected = people.filter(p => memberKeys.includes(key(p)) || memberKeys.includes(p.id) && !p.positionId);
    change({
      owner: lead?.id || "", ownerPosition: lead?.positionId,
      members: [...new Set(selected.map(p => p.id))],
      memberPositions: people.some(p => p.positionId) ? selected.map(p => p.positionId!) : undefined,
    });
  }
  async function submit(status: Project["status"]) {
    if (busy || processing) return;
    setBusy(true);
    try {
      const result = await request("", { ...value, status });
      saved(result.id);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Drawer title={project ? "Edit project" : "Create new project"} close={close}>
    <form className="space-y-4 text-sm" onSubmit={e => { e.preventDefault(); void submit(value.status!); }}>
      <div className="flex items-center gap-4">
        <ProjectAvatar project={{ name: value.name || "", avatar: value.avatar }}/>
        <div className="min-w-0">
          <label className="font-medium">Project image
            <input className="block w-full mt-1 text-xs" type="file" accept="image/png,image/jpeg,image/webp" disabled={processing}
              onChange={async event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setProcessing(true);
                setError("");
                try {
                  const avatar = await thumbnail(file);
                  set(previous => ({ ...previous, avatar }));
                } catch { setError("Choose a valid JPEG, PNG or WebP image up to 8 MB."); }
                finally { setProcessing(false); }
              }}/>
          </label>
          {value.avatar && <button type="button" className="text-red-700 mt-1 text-xs" disabled={processing} onClick={() => change({ avatar: "" })}>Remove image</button>}
        </div>
      </div>
      <label className="block font-medium">Project name<input disabled={!!project?.locked} className={field} maxLength={150} required value={value.name} onChange={e => change({ name: e.target.value })}/></label>
      <label className="block font-medium">Description<textarea disabled={!!project?.locked} className={field} rows={3} maxLength={4000} value={value.description} onChange={e => change({ description: e.target.value })}/></label>
      <fieldset disabled={!!project?.locked} className="grid sm:grid-cols-2 gap-4">
        <label>Category<input className={field} maxLength={100} value={value.category} onChange={e => change({ category: e.target.value })}/></label>
        <p className="text-slate-600">Status · {value.status}</p>
        <label>Start date<input className={field} type="date" value={value.start} onChange={e => change({ start: e.target.value })}/></label>
        <label>Target completion<input className={field} type="date" min={value.start} value={value.end} onChange={e => change({ end: e.target.value })}/></label>
      </fieldset>
      <fieldset disabled={!!project?.locked} className="grid grid-cols-2 gap-3">
        <label>Project budget<input className={field} type="number" min="0" max="1000000000000" step="0.01" value={value.budget ?? ""}
          onChange={e => change({ budget: Number(e.target.value), budgetCurrency: value.budgetCurrency || "KES" })}/></label>
        <label>Budget currency<select className={field} value={value.budgetCurrency || "KES"}
          onChange={e => change({ budgetCurrency: e.target.value })}>
          {["KES", "USD", "EUR", "GBP", "UGX", "TZS", "ZAR", "KRW"].map(c => <option key={c}>{c}</option>)}
        </select></label>
      </fieldset>
      <label className="block">Project owner<select required className={field} disabled={!admin || !!project?.locked} value={owner} onChange={e => membership(e.target.value, members)}>
        <option value="">Select owner</option>
        {owner && !people.some(p => key(p) === owner) && <option value={owner} disabled>{project?.ownerName || "Former owner"} · choose a new owner</option>}
        {people.map(person => <option key={key(person)} value={key(person)}>{label(person)}</option>)}
      </select></label>
      {admin && <fieldset className="border rounded-lg p-3 space-y-2">
        <legend className="font-semibold px-1">Assigned members</legend>
        <input className={field} type="search" placeholder="Find staff by name or PF number" value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="max-h-40 overflow-auto space-y-2">
          {people.filter(p => label(p).toLowerCase().includes(search.toLowerCase())).map(p =>
            <label key={key(p)} className="flex items-center gap-2">
              <input type="checkbox" disabled={owner === key(p)} checked={owner === key(p) || members.includes(key(p))}
                onChange={e => membership(owner || "", e.target.checked ? [...members, key(p)] : members.filter(m => m !== key(p)))}/>
              {label(p)}
            </label>)}
        </div>
      </fieldset>}
      {!project?.locked && <>
      <label className="block">Objectives<textarea className={field} rows={3} maxLength={5000} value={value.objectives} onChange={e => change({ objectives: e.target.value })}/></label>
      <div className="flex justify-between items-center">
        <h3 className="font-semibold">Milestones</h3>
        <button type="button" className="text-orange-700 flex items-center gap-1" onClick={() => change({ milestones: [...milestones, { id: crypto.randomUUID(), title: "", due: "", done: false }] })}><Plus size={16}/>Add milestone</button>
      </div>
      {milestones.map((m, i) => <div key={m.id} className="flex flex-wrap gap-2 items-center">
        <input className={field + " flex-1 min-w-36"} value={m.title} required placeholder="Milestone" onChange={e => change({ milestones: milestones.map((old, j) => j === i ? { ...old, title: e.target.value } : old) })}/>
        <input aria-label="Due date" className={field + " !w-auto"} type="date" value={m.due} onChange={e => change({ milestones: milestones.map((old, j) => j === i ? { ...old, due: e.target.value } : old) })}/>
        <button type="button" aria-label="Remove milestone" onClick={() => change({ milestones: milestones.filter(old => old.id !== m.id) })}><Trash2 size={16}/></button>
      </div>)}
      {!milestones.length && <label>Progress (%)<input className={field} type="number" min="0" max="100" value={value.progress} onChange={e => change({ progress: Number(e.target.value) })}/></label>}
      </>}
      {project?.locked && <p>Use the charter change process to amend the approved scope, dates or budget.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-3 flex-wrap pt-3">
        {!project && <button type="button" className={plainButton} disabled={busy || processing} onClick={() => submit("Draft")}>Save draft</button>}
        <button disabled={busy || processing} className={mainButton}>{busy ? "Saving..." : project ? "Save changes" : "Create project"}</button>
      </div>
    </form>
  </Drawer>;
}

export function TaskForm({ people, close, saved, project, milestones }: Props & { project?: string; milestones?: Milestone[] }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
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
      {milestones && <label className="block">Milestone<select name="milestoneId" className={field} required>
        <option value="">Choose an open milestone</option>
        {milestones.filter(m => !m.done).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
      </select></label>}
      <label className="block">Task name<input required className={field} name="title" maxLength={200}/></label>
      <label className="block">Instructions<textarea required className={field} name="description" rows={5} maxLength={2000}/></label>
      <label className="block">Assign to<select className={field} required name="to">
        <option value="">Choose member</option>
        {people.map(p => <option key={p.positionId || p.id} value={p.positionId || p.id}>{p.name} {p.title} {p.pfNumber}</option>)}
      </select></label>
      <div className="grid grid-cols-2 gap-3">
        <label>Due date<input type="date" name="due" className={field}/></label>
        <label>Priority<select className={field} defaultValue="medium" name="priority">
          {["low", "medium", "high", "urgent"].map(p => <option key={p}>{p}</option>)}
        </select></label>
      </div>
      {message && <p className="text-red-700" role="alert">{message}</p>}
      <button disabled={busy} className={mainButton}>Create task</button>
    </form>
  </Drawer>;
}
