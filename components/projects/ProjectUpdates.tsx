"use client";

import { useState } from "react";
import { Download, ExternalLink, FilePlus2, MessageSquarePlus, X } from "lucide-react";
import { type ProjectDetail, type UpdatePost } from "@/lib/projects";
import { Drawer, field, panel, plainButton, mainButton } from "./ProjectForms";

const allowed = ".pdf,.docx,.xlsx,.csv,.txt,.jpg,.jpeg,.png,.webp";
const types = ["Progress", "Decision", "Risk", "Handover"];
const size = (n: number) => n < 1024 * 1024 ? Math.ceil(n / 1024) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB";

export function PostCard({ post, data }: { post: UpdatePost; data: ProjectDetail }) {
  const milestone = data.project.milestones.find(m => m.id === post.milestone);
  return <article className="space-y-3 border-t border-slate-200 pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <div className="flex flex-wrap gap-2 items-center">
        <span className="rounded-md bg-slate-100 px-2 py-1 font-semibold">{post.kind}</span>
        {post.author && <span>{post.author} · {post.role}</span>}
        {data.rights.tier !== 5 && <span>{post.audience === "team" ? "Project team" : "Management"}</span>}
      </div>
      <time dateTime={post.at}>{new Date(post.at).toLocaleString()}</time>
    </div>
    <h3 className="font-semibold break-words">{post.title}</h3>
    {milestone && <a className="text-orange-700 text-sm" href={"?tab=Milestones&milestone=" + milestone.id}>{milestone.title}</a>}
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{post.message}</p>
    {post.nextSteps && <div className="rounded-lg bg-slate-50 p-3 text-sm"><b>Next steps</b>
      <p className="whitespace-pre-wrap break-words">{post.nextSteps}</p></div>}
    {post.links.map(link => <a key={link} target="_blank" rel="noopener noreferrer" href={link}
      className="flex gap-2 text-sm text-blue-700 hover:underline break-all"><ExternalLink size={16} className="shrink-0"/>{link}</a>)}
    {post.files.map(file => <a key={file.id} className="flex justify-between gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-slate-50"
      href={"/api/projects/updates?project=" + data.project.id + "&file=" + file.id}>
      <span className="break-all">{file.name}</span><span className="flex items-center gap-2 shrink-0">{size(file.size)}<Download size={16}/></span>
    </a>)}
  </article>;
}

export function Updates({ data, latest, compose }: { data: ProjectDetail; latest?: boolean; compose: () => void }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [target, setTarget] = useState("");
  const { rights, posts, project } = data;
  const results = posts.filter(p => (!kind || kind === p.kind) && (!target || target === p.milestone) &&
    [p.title, p.message, p.author, p.nextSteps, ...p.files.map(f => f.name)].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <section className={(latest ? "" : panel) + " space-y-4"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-lg">{latest ? "Latest update" : "Project updates"}</h2>
      {(rights.canRequest || rights.tier === 4 && rights.execute) && <button className={plainButton} onClick={compose}>
        <MessageSquarePlus size={16}/>Post an update
      </button>}
    </div>
    {!latest && <div className="grid gap-3 md:grid-cols-3">
      <input type="search" className={field} placeholder="Search updates or files" aria-label="Search updates" value={search} onChange={e => setSearch(e.target.value)}/>
      <select className={field} aria-label="Update type" value={kind} onChange={e => setKind(e.target.value)}>
        <option value="">All types</option>{types.map(type => <option key={type}>{type}</option>)}
      </select>
      <select className={field} aria-label="Update milestone" value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">All milestones</option>{project.milestones.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
      </select>
    </div>}
    {(latest ? results.slice(0, 1) : results).map(p => <PostCard key={p.id} post={p} data={data}/>)}
    {project.update && (!latest || !results.length) && !kind && !target && !search &&
      <p className="whitespace-pre-wrap break-words text-sm">{project.update}</p>}
    {!results.length && !(project.update && !kind && !target && !search) && <p className="text-slate-500 text-sm">No updates in this view.</p>}
    {latest && posts.length > 0 && <a className="text-sm font-medium text-orange-700" href="?tab=Updates">View all updates ({posts.length})</a>}
  </section>;
}

export function UpdateComposer({ data, close, publish, milestone, errorMessage }: {
  errorMessage: string; data: ProjectDetail; close: () => void; publish: (form: FormData) => Promise<boolean>; milestone?: string;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState([""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { rights, project } = data;
  const [id] = useState(() => crypto.randomUUID());
  const bytes = files.reduce((n, f) => n + f.size, 0);
  return <Drawer title="Post an update" close={close}>
    <form className="space-y-4 text-sm" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      form.set("project", project.id);
      form.set("revision", String(project.revision));
      form.set("id", id);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try { if (await publish(form)) close(); }
      finally { setBusy(false); }
    }}>
      <label className="block font-medium">Title<input required name="title" maxLength={150} className={field} placeholder="What changed?"/></label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>Update type<select className={field} name="kind">{types.filter(t => rights.manage || t !== "Decision").map(t => <option key={t}>{t}</option>)}</select></label>
        <label>Audience<select className={field} name="audience" defaultValue={rights.manage ? "management" : "team"}>
          {rights.manage && <option value="management">Management and board</option>}
          <option value="team">Project team</option>
        </select></label>
      </div>
      <label className="block">Milestone<select className={field} name="milestone" defaultValue={milestone || ""}>
        <option value="">Whole project</option>{project.milestones.map(m => <option value={m.id} key={m.id}>{m.title}</option>)}
      </select></label>
      <label className="block">Update<textarea name="message" required className={field} rows={5} maxLength={6000} placeholder="Progress, decisions, issues and evidence"/></label>
      <label className="block">Next steps<textarea name="nextSteps" className={field} rows={2} maxLength={2000} placeholder="Who will do what and by when?"/></label>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Attachments</legend>
        <label className={plainButton + " cursor-pointer"}><FilePlus2 size={16}/>Add files
          <input className="sr-only" type="file" accept={allowed} multiple onChange={e => {
            const next = [...files, ...Array.from(e.target.files || [])];
            e.target.value = "";
            if (next.length > 5 || next.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024) {
              setError("Up to five files totaling 4 MB."); return;
            }
            setFiles(next); setError("");
          }}/>
        </label>
        <p className="text-slate-600 text-xs">PDF, Word, Excel, CSV, TXT and photos · {size(bytes)} of 4 MB</p>
        {files.map((f, i) => <div key={i} className="flex justify-between items-center gap-2">
          <span className="break-all">{f.name} · {size(f.size)}</span>
          <button type="button" aria-label={"Remove " + f.name} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={16}/></button>
        </div>)}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Links</legend>
        {links.map((url, i) => <div key={i} className="flex gap-2">
          <input name="link" aria-label={"Link " + (i + 1)} className={field} type="url" placeholder="https://" maxLength={2048} value={url}
            onChange={e => setLinks(links.map((l, j) => j === i ? e.target.value : l))}/>
          <button aria-label={"Remove link " + (i + 1)} type="button" onClick={() => setLinks(links.filter((_, j) => j !== i))}><X size={16}/></button>
        </div>)}
        {links.length < 8 && <button type="button" className="text-orange-700" onClick={() => setLinks([...links, ""])}>Add link</button>}
      </fieldset>
      <p className="text-slate-600">Partners and stakeholders receive updates only when an authorized person shares them.</p>
      {(error || errorMessage) && <p role="alert" className="text-red-700">{error || errorMessage}</p>}
      <button className={mainButton} disabled={busy}>{busy ? "Publishing…" : "Publish update"}</button>
    </form>
  </Drawer>;
}
