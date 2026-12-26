"use client";

import { useState } from "react";
import { ExternalLink, MessageSquarePlus, X } from "lucide-react";
import { sharesMilestone, openProject, type ProjectDetail, type UpdatePost } from "@/lib/projects";
import { Drawer, field, panel, plainButton, mainButton } from "./ProjectForms";

import { Attachments, FilePicker } from "./Attachments";
const types = ["Progress", "Decision", "Risk", "Handover"];
const audienceLabels: Record<string, string> = { team: "Project team", management: "Management and board", guests: "Selected guests" };

export function PostCard({ post, data }: { post: UpdatePost; data: ProjectDetail }) {
  const milestone = data.project.milestones.find(m => m.id === post.milestone);
  return <article className="space-y-3 border-t border-slate-200 pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <div className="flex flex-wrap gap-2 items-center">
        <span className="rounded-md bg-slate-100 px-2 py-1 font-semibold">{post.kind}</span>
        {post.author && <span>{post.author} · {post.role}</span>}
        {data.rights.tier !== 5 && <span>{(post.audiences || [post.audience || "team"]).map(a => audienceLabels[a]).join(" · ")}</span>}
      </div>
      <time dateTime={post.at}>{new Date(post.at).toLocaleString()}</time>
    </div>
    <h3 className="font-semibold break-words">{post.title}</h3>
    {milestone && <a className="text-orange-700 text-sm" href={"?tab=Milestones&milestone=" + milestone.id}>{milestone.title}</a>}
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{post.message}</p>
    {post.nextSteps && <div className="rounded-lg bg-slate-50 p-3 text-sm"><b>Next steps</b>
      <p className="whitespace-pre-wrap break-words">{post.nextSteps}</p></div>}
    {post.links.map((link, i) => {
      const url = typeof link === "string" ? link : link.url;
      const label = typeof link === "string" ? new URL(link).hostname : link.label;
      return <a key={i} target="_blank" rel="noopener noreferrer" href={url}
        className="flex gap-2 text-sm text-blue-700 hover:underline break-words">
        <ExternalLink size={16} className="shrink-0"/><span><b>{label}</b> · <span className="break-all">{url}</span></span>
      </a>;
    })}
    <Attachments files={post.files} project={data.project.id}/>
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
      {(rights.canRequest || data.member && openProject(project)) && <button className={plainButton} onClick={compose}>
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
  const [links, setLinks] = useState([{ label: "", url: "" }]);
  const [busy, setBusy] = useState(false);
  const [guests, setGuests] = useState(false);
  const [target, setTarget] = useState(milestone || "");
  const { rights, project } = data;
  const [id] = useState(() => crypto.randomUUID());
  const shares = data.shares.filter(s => !target || sharesMilestone(s, target));
  return <Drawer title="Post an update" close={close}>
    <form className="space-y-4 text-sm" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      form.set("project", project.id);
      form.set("id", id);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try { if (await publish(form)) close(); }
      finally { setBusy(false); }
    }}>
      <label className="block font-medium">Title<input required name="title" maxLength={150} className={field} placeholder="What changed?"/></label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>Update type<select className={field} name="kind">{types.filter(t => rights.manage || t !== "Decision").map(t => <option key={t}>{t}</option>)}</select></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Audience</legend>
        <label className="block"><input type="checkbox" name="audiences" value="team" defaultChecked={!rights.manage}/> Project team</label>
        {rights.manage && <label className="block"><input type="checkbox" name="audiences" value="management" defaultChecked/> Management and board</label>}
        {rights.share && <label className="block"><input type="checkbox" name="audiences" value="guests" checked={guests}
          onChange={e => setGuests(e.target.checked)}/> Selected guests</label>}
        {guests && <div className="space-y-2 pl-4">
          {!shares.length && <p>Give a recipient access in Project visibility first.</p>}
          {shares.map(s => <label className="block" key={s.position}><input name="recipients" type="checkbox" value={s.position}/>
            {" "}{data.externalPeople.find(a => a.positionId === s.position)?.name || s.label} · {s.role}</label>)}
        </div>}
        {data.autoTeamUpdates && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
          Team-only updates and their attachments are shared automatically with recipients who follow this project.
        </p>}
      </fieldset>
      <label className="block">Milestone<select className={field} name="milestone" value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">Whole project</option>{project.milestones.map(m => <option value={m.id} key={m.id}>{m.title}</option>)}
      </select></label>
      <label className="block">Update<textarea name="message" required className={field} rows={5} maxLength={6000} placeholder="Progress, decisions, issues and evidence"/></label>
      <label className="block">Next steps<textarea name="nextSteps" className={field} rows={2} maxLength={2000} placeholder="Who will do what and by when?"/></label>
      <FilePicker files={files} change={setFiles}/>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Links</legend>
        <datalist id="link-types">{["LinkedIn", "Website", "Event", "Twitter / X", "Project site", "Document", "Video", "Meeting"].map(t => <option key={t} value={t}/>)}</datalist>
        {links.map(({ label, url }, i) => <div key={i} className="flex flex-wrap gap-2 items-center">
          <input name="linkLabel" aria-label={"Link label " + (i + 1)} placeholder="Website, event, LinkedIn…" list="link-types" maxLength={120} className={field + " sm:!w-44"} required={!!url} value={label}
            onChange={e => setLinks(links.map((l, j) => j === i ? { ...l, label: e.target.value } : l))}/>
          <input name="link" aria-label={"Link " + (i + 1)} className={field + " flex-1 min-w-40"} type="url" placeholder="https://" maxLength={2048} value={url} required={!!label}
            onChange={e => setLinks(links.map((l, j) => j === i ? { ...l, url: e.target.value } : l))}/>
          <button aria-label={"Remove link " + (i + 1)} type="button" onClick={() => setLinks(links.filter((_, j) => j !== i))}><X size={16}/></button>
        </div>)}
        {links.length < 8 && <button type="button" className="text-orange-700" onClick={() => setLinks([...links, { label: "", url: "" }])}>Add link</button>}
      </fieldset>

      {errorMessage && <p role="alert" className="text-red-700">{errorMessage}</p>}
      <button className={mainButton} disabled={busy}>{busy ? "Publishing…" : "Publish update"}</button>
    </form>
  </Drawer>;
}
