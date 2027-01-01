"use client";

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { starterTemplates, panels, fieldKinds, mayFill, satisfied, type CustomField, type WorkSection } from "@/lib/milestoneSections";
import { openProject, type Milestone, type ProjectDetail } from "@/lib/projects";
import { field, mainButton } from "./ProjectForms";
import { Attachments, FilePicker } from "./Attachments";

export type WorkSave = (body: FormData) => Promise<boolean>;
type Props = { data: ProjectDetail; m: Milestone; save: WorkSave; busy: boolean };
type FormProps = { save: WorkSave; busy: boolean; action: string; target?: Record<string,string>; button: string;
  children?: ReactNode; upload?: boolean; title?: string };

function WorkForm({ save, busy, action, target, button, children, upload, title }: FormProps) {
  const [files,setFiles] = useState<File[]>([]);
  const [failed,setFailed] = useState(false);
  const form = <form className="space-y-3 text-sm" onSubmit={async e => {
    e.preventDefault();
    const el = e.currentTarget;
    const body = new FormData(el);
    body.set("action", action);
    for (const [k,v] of Object.entries(target || {})) body.set(k,v);
    for (const file of files) body.append("file",file);
    setFailed(false);
    if (await save(body)) {
      if (upload || title && (!target || action === "field" && !target.field)) { el.reset(); setFiles([]); }
      if (title && el.parentElement instanceof HTMLDetailsElement) el.parentElement.open = false;
    } else setFailed(true);
  }}>
    {children}
    {upload && <FilePicker files={files} change={setFiles}/>}
    {failed && <p role="alert" className="text-red-700">Could not save. See the project notice above.</p>}
    <button className={mainButton} disabled={busy || upload && !files.length}>{button}</button>
  </form>;
  return title ? <details className="space-y-3"><summary className="cursor-pointer text-sm text-blue-700 font-medium">{title}</summary>{form}</details> : form;
}

export function TaskUpload({ save, task, busy }: { save: WorkSave; task: string; busy: boolean }) {
  return <WorkForm save={save} busy={busy} action="attach" target={{ task }} upload title="Attach task files" button="Upload files"/>;
}

function Arrange({ save, busy, section, item, index, count, removable }: Pick<Props,"save"|"busy"> & {
  section: string; item?: string; index: number; count: number; removable: boolean;
}) {
  const apply = (direction: string) => {
    if (!direction && !confirm("Remove this empty item?")) return;
    const body = new FormData();
    body.set("section", section);
    if (item) body.set("field", item);
    body.set("action", direction ? "move" : "remove");
    if (direction) body.set("direction", direction);
    void save(body);
  };
  return <div className="flex gap-1 text-blue-800">
    <button className="p-2 disabled:opacity-30" disabled={busy || !index} aria-label="Move up" onClick={() => apply("up")}><ArrowUp size={16}/></button>
    <button className="p-2 disabled:opacity-30" disabled={busy || index === count-1} aria-label="Move down" onClick={() => apply("down")}><ArrowDown size={16}/></button>
    {removable && <button className="p-2 text-red-700" disabled={busy} aria-label="Remove" onClick={() => apply("")}><Trash2 size={16}/></button>}
  </div>;
}

function SectionForm({ save, busy, section }: Pick<Props,"save"|"busy"> & { section?: WorkSection }) {
  return <WorkForm save={save} busy={busy} action="section" target={section ? { section: section.id } : undefined}
    title={section ? "Section settings" : "+ Add custom section"} button={section ? "Save section" : "Create section"}>
    <label className="block">Section name<input className={field} required name="name" maxLength={100} defaultValue={section?.name}/></label>
    <div className="grid sm:grid-cols-2 gap-3">
      <label>Visible to<select name="visibility" className={field} defaultValue={section?.visibility}>
        <option value="Team">Project team</option><option>Management</option></select></label>
      <label>Who can update<select className={field} name="editors" defaultValue={section?.editors || "Leads"}>
        <option value="Team">Project team</option><option value="Leads">Lead and responsible members</option><option>Management</option></select></label>
    </div>
    <p className="text-slate-600">Managers can always update. Private sections are only accessible to management. Visibility locks once work is saved.</p>
  </WorkForm>;
}

function FieldForm({ data, m, save, busy, section, item }: Props & { section: WorkSection; item?: CustomField }) {
  const [kind, setKind] = useState<string>(item?.kind || "Text");
  const p = data.project;
  const target: Record<string,string> = { section: section.id };
  if (item) target.field = item.id;
  return <WorkForm save={async body => {
    const ok = await save(body);
    if (ok && !item) setKind("Text");
    return ok;
  }} busy={busy} action="field" target={target} title={item ? "Field settings" : "+ Add field or deliverable"} button={item ? "Save settings" : "Add field"}>
    <label className="block">Label<input name="label" className={field} defaultValue={item?.label} maxLength={100} required/></label>
    {item ? <input type="hidden" name="kind" value={item.kind}/> : <label className="block">Field type<select className={field} name="kind" value={kind}
      onChange={e => setKind(e.target.value)}>{fieldKinds.map(k => <option key={k}>{k}</option>)}</select></label>}
    {kind === "Deliverable" && section.visibility === "Team" && section.editors !== "Management" &&
      <label className="block">Assigned submitter<select className={field} name="owner" defaultValue={item?.owner}>
        <option value="">Anyone allowed to edit this section</option>
        {data.people.filter(a => a.positionId && p.memberPositions?.includes(a.positionId) &&
          (!p.workstreams?.some(w => w.position === a.positionId) || p.workstreams.some(w => w.position === a.positionId && w.milestone === m.id)))
          .map(a => <option key={a.positionId} value={a.positionId}>{a.name} · {a.title}</option>)}
      </select></label>}
    <label className="block"><input type="checkbox" name="required" defaultChecked={item?.required}/> Required for sign-off</label>
  </WorkForm>;
}

function Deliverable({ item, section, edit, data, save, busy, locked }: Props & {
  item: CustomField; section: WorkSection; edit: boolean; locked: boolean;
}) {
  const versions = item.versions || [];
  const last = versions.at(-1);
  const target = { section: section.id, field: item.id };
  return <div className="space-y-3 text-sm">
    {item.owner && <p>Assigned to {data.people.find(a => a.positionId === item.owner)?.name || "unavailable member"}</p>}
    {!last && <p>Awaiting first submission</p>}
    {versions.map((v,i) => <div className="border-l-2 border-sky-300 pl-3 space-y-2" key={v.at}>
      <p className="font-medium">Version {i+1} · {v.review ? v.review.approved ? "Approved" : "Changes requested" : "Awaiting review"}</p>
      <p>{v.author} · {new Date(v.at).toLocaleString()}</p>
      <p className="whitespace-pre-wrap break-words">{v.note}</p>
      <Attachments work project={data.project.id} files={v.files}/>
      {v.review && <p className="break-words">{v.review.by} · {new Date(v.review.at).toLocaleString()} · {v.review.note}</p>}
    </div>)}
    {edit && (!last || last.review && !last.review.approved) &&
      <WorkForm busy={busy} save={save} target={target} action="submit" title={last ? "Submit corrected version" : "Submit deliverable"} upload button={"Submit version " + (versions.length+1)}>
        <label className="block">Submission notes<textarea required maxLength={1000} name="note" className={field}/></label>
      </WorkForm>}
    {!locked && last && !last.review && data.rights.manage && last.user !== data.userId &&
      <WorkForm busy={busy} save={save} target={target} action="review" title="Review submission" button="Record decision">
        <select name="decision" required aria-label="Review decision" className={field} defaultValue="">
          <option value="">Choose decision</option><option value="approve">Approve</option><option value="return">Request corrections</option>
        </select>
        <label className="block">Feedback<textarea className={field} name="note" required minLength={3} maxLength={1000}/></label>
      </WorkForm>}
  </div>;
}

export function PanelOrder({ data, m, busy, save }: Props) {
  const layout = data.spaces?.find(s => s.milestone === m.id)?.layout || panels;
  return <details className="bg-slate-50 p-3 rounded-lg text-sm">
    <summary className="font-medium text-blue-700 cursor-pointer">Arrange milestone sections</summary>
    <p className="text-slate-600 my-2">Empty sections appear when they have content. Access rules still apply.</p>
    {layout.map((name,i) => <div key={name} className="flex gap-1 items-center border-t">
      <span className="flex-1">{name}</span>
      {["up","down"].map(direction => <button key={direction} aria-label={"Move " + name + " " + direction}
        className="p-2 disabled:opacity-25" disabled={busy || (direction === "up" ? !i : i === layout.length-1)}
        onClick={() => {
          const body = new FormData();
          body.set("action","layout");
          body.set("panel",name);
          body.set("direction",direction);
          void save(body);
        }}>{direction === "up" ? <ArrowUp size={16}/> : <ArrowDown size={16}/>}</button>)}
    </div>)}
  </details>;
}

export function MilestoneSections(props: Props & { locked: boolean }) {
  const { data, m, save, busy, locked } = props;
  const sections = data.spaces?.find(s => s.milestone === m.id)?.sections || [];
  const configure = data.rights.manage && openProject(data.project) && !m.done && !m.inReview && !data.planPending;
  const lead = !!data.selected && (m.lead === data.selected || !!m.responsible?.includes(data.selected));
  if (!configure && !sections.length) return null;
  return <div className="space-y-3">
    {configure && <details className="rounded-lg border p-3 text-sm space-y-3">
      <summary className="cursor-pointer font-medium text-blue-700">Milestone templates</summary>
      <p>Templates reuse section order, visibility, field definitions and requirements within this project. New milestones also inherit the checklist and acceptance criteria. Field values, assignments, files and decisions stay with the original milestone.</p>
      {!sections.length ? <WorkForm save={save} busy={busy} action="applyTemplate" button="Apply template">
        <label className="block">Choose a template<select className={field} name="template" required defaultValue="">
          <option value="">Choose a layout</option>
          {[...starterTemplates(), ...(data.templates || [])].map(t => <option key={t.id} value={t.id}>{t.name} · {t.sections.length} sections</option>)}
        </select></label>
      </WorkForm> : <p>Apply a template on a milestone with no custom sections to keep saved work intact.</p>}
      <WorkForm save={save} busy={busy} action="saveTemplate" title="Save current layout as a template" button="Save project template">
        <label className="block">Template name<input className={field} name="name" maxLength={100} required/></label>
      </WorkForm>
    </details>}
    {sections.map((s,i) => <section key={s.id} className="border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex justify-between items-center gap-2">
        <h3 className="font-semibold break-words min-w-0">{s.name}{s.visibility === "Management" && " · Management only"}</h3>
        {configure && <Arrange save={save} busy={busy} section={s.id} index={i} count={sections.length} removable={!s.fields.length}/>}
      </div>
      {configure && <SectionForm key={JSON.stringify([s.name,s.visibility,s.editors])} section={s} save={save} busy={busy}/>}
      {s.fields.map((f,j) => {
        const edit = !locked && mayFill(s,data.rights.manage,lead,f.owner,data.selected);
        return <div key={f.id} className="border-t pt-3 space-y-2 text-sm">
          <div className="flex justify-between items-center gap-2">
            <h4 className="font-medium min-w-0 break-words">{f.label} {f.required && (satisfied(f) ? "· Complete" : "· Required")}</h4>
            {configure && <Arrange save={save} busy={busy} section={s.id} item={f.id} index={j} count={s.fields.length} removable={!f.value && !f.versions?.length}/>}
          </div>
          {f.kind === "Deliverable" ? <Deliverable {...props} section={s} item={f} edit={edit}/> :
            edit ? <WorkForm key={f.value || ""} save={save} busy={busy} action="value" target={{ section: s.id, field: f.id }} button="Save value">
              {f.kind === "Checkbox" ? <select aria-label={f.label} name="value" className={field} defaultValue={f.value}><option value="">Unchecked</option><option value="yes">Checked</option></select> :
                f.kind === "Text" ? <textarea aria-label={f.label} name="value" className={field} maxLength={2000} defaultValue={f.value}/> :
                <input aria-label={f.label} type={f.kind.toLowerCase()} step={f.kind === "Number" ? "any" : undefined} name="value" className={field} defaultValue={f.value}/>}
            </WorkForm> : <p className="break-words whitespace-pre-wrap">{f.value || "Not set"}</p>}
          {configure && <FieldForm key={JSON.stringify([f.label,f.owner,f.required])} {...props} section={s} item={f}/>}
        </div>;
      })}
      {configure && <FieldForm {...props} section={s}/>}
    </section>)}
    {configure && <SectionForm save={save} busy={busy}/>}
  </div>;
}
