"use client";

import { useRef, useState } from "react";
import { ChevronRight, Download, Folder, FolderPlus, FolderUp, Upload } from "lucide-react";
import { openProject, type ProjectDetail } from "@/lib/projects";
import { directoryEntries, type Directory, canWriteDocuments, folderContents, joinFolder, uploadFolder, validFolder } from "@/lib/projectFolders";
import { dates, field, mainButton, panel, plainButton, request } from "./ProjectForms";
import { DocumentPreview } from "./DocumentPreview";

type Props = { data: ProjectDetail; refresh: () => Promise<void>; busy: boolean; setBusy: (busy: boolean) => void };

export function ProjectDocuments({ data, refresh, busy, setBusy }: Props) {
  const { project, rights, documents, folders = [] } = data;
  const writable = canWriteDocuments(project, rights, data.member);
  const endpoint = "/documents?project=" + encodeURIComponent(project.id);
  const [path, setPath] = useState("");
  const [creating, setCreating] = useState(false);
  const [technical, setTechnical] = useState(false);
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const items = folderContents(path, folders, documents);
  const crumbs = path ? path.split("/") : [];

  function navigate(next: string) {
    setPath(next);
    setCreating(false);
    setErrors([]);
    setStatus("");
  }

  async function submit(entries: { file?: File; folder: string }[], name?: string) {
    if (busy || !entries.length) return;
    if (name && (name.includes("/") || !validFolder(joinFolder(path, name)) || items.folders.includes(name))) {
      setErrors(["Choose a valid, unused folder name."]);
      return;
    }
    setBusy(true);
    setErrors([]);
    setStatus("");
    const failures: string[] = [];
    let saved = 0;
    try {
      // Each file gets its own request so the size limit applies per file.
      for (const { file, folder } of entries) {
        const label = file ? joinFolder(folder, file.name) : folder;
        setStatus(`Saving ${saved + failures.length + 1} of ${entries.length} - ${label}`);
        const form = new FormData();
        form.set("folder", folder);
        form.set("technical", String(technical));
        if (file) {
          form.set("file", file, file.name);
          if (!file.size || file.size > 4 * 1024 * 1024) {
            failures.push(label + " — file is empty or exceeds 4 MB.");
            continue;
          }
        } else {
          form.set("action", "mkdir");
        }
        try {
          await request(endpoint, form);
          saved++;
        } catch (error) {
          failures.push(label + " — " + (error as Error).message);
        }
      }
      if (saved) {
        setCreating(false);
        await refresh();
      }
      setErrors(failures);
      setStatus(name ? "" : `Uploaded ${saved} of ${entries.length} ${entries.length === 1 ? "item" : "items"}.`);
    } finally {
      setBusy(false);
    }
  }

  function pick(input: HTMLInputElement) {
    const files = Array.from(input.files || []);
    input.value = "";
    void submit(files.map(file => ({ file, folder: uploadFolder(path, file.webkitRelativePath || "") })));
  }

  async function pickFolder() {
    const picker = window as Window & { showDirectoryPicker?: () => Promise<Directory> };
    if (!picker.showDirectoryPicker) return folderInput.current?.click();
    setBusy(true);
    setErrors([]);
    setStatus("");
    try {
      const directory = await picker.showDirectoryPicker();
      setStatus("Reading " + directory.name + "...");
      const { files, empty } = await directoryEntries(directory, path);
      await submit([...files, ...empty.map(folder => ({ folder }))]);
    } catch (error) {
      setStatus("");
      if ((error as Error).name !== "AbortError") setErrors(["Could not read the folder. Try the standard folder picker."]);
    } finally {
      setBusy(false);
    }
  }

  return <section className={panel + " space-y-4"}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">{rights.tier === 5 ? "Shared deliverables" : "Documents"}</h2>
      {writable && <fieldset disabled={busy} className="flex flex-wrap gap-2 text-sm disabled:opacity-60">
        <button className={plainButton} onClick={() => { setCreating(!creating); setErrors([]); setStatus(""); }}>
          <FolderPlus size={16}/>New folder</button>
        <button className={plainButton} onClick={pickFolder}><FolderUp size={16}/>Upload folder</button>
        <button className={mainButton} onClick={() => fileInput.current?.click()}><Upload size={16}/>Upload files</button>
        <input hidden ref={folderInput} type="file" multiple {...{ webkitdirectory: "" }} onChange={e => pick(e.target)}/>
        <input hidden ref={fileInput} type="file" multiple onChange={e => pick(e.target)}/>
      </fieldset>}
    </div>
    {!writable && rights.tier !== 5 && <p className="text-sm text-slate-600">
      {openProject(project) ? "View only. Project members and managers can create folders and upload files." :
        "Uploads and new folders are unavailable while the project is " + project.status.toLowerCase() + "."}
    </p>}
    {writable && <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
      {rights.manage && <label><input type="checkbox" checked={technical} disabled={busy}
        onChange={e => setTechnical(e.target.checked)}/> Share with technical team</label>}
      <span>Any file type · 4 MB per file</span>
    </div>}
    {data.autoDocuments && writable && <p className="text-sm text-red-900 bg-red-50 rounded-lg p-3">
      New documents are shared automatically with recipients who follow this project’s documents.
    </p>}
    {errors.length > 0 && writable && <button disabled={busy} className="text-sm text-blue-700 underline"
      onClick={() => folderInput.current?.click()}>Use standard folder picker (skips empty folders)</button>}
    <nav aria-label="Document folders" className="flex flex-wrap items-center gap-1 border-t pt-4 text-sm">
      {["All files", ...crumbs].map((part, i) => <span key={i} className="flex items-center min-w-0 gap-1">
        {i > 0 && <ChevronRight size={15} className="shrink-0 text-slate-400"/>}
        <button className="break-all text-blue-700 hover:underline disabled:text-slate-700" disabled={busy || i === crumbs.length}
          onClick={() => navigate(crumbs.slice(0, i).join("/"))}>{part}</button>
      </span>)}
    </nav>
    {creating && writable && <form className="flex flex-wrap gap-2 text-sm" onSubmit={e => {
      e.preventDefault();
      const name = String(new FormData(e.currentTarget).get("name")).trim();
      if (name) void submit([{ folder: joinFolder(path, name) }], name);
      else setErrors(["Enter a folder name."]);
    }}>
      <input className={field + " flex-1 min-w-40"} name="name" required autoFocus disabled={busy} maxLength={255}
        placeholder="Folder name" aria-label="Folder name"/>
      <button disabled={busy} className={mainButton}>Create</button>
      <button disabled={busy} type="button" className={plainButton} onClick={() => navigate(path)}>Cancel</button>
    </form>}
    {status && <p role="status" className="break-all text-sm text-blue-700">{status}</p>}
    {!!errors.length && <div role="alert" className="max-h-36 overflow-auto break-all text-sm text-red-800">{errors.map((error,i) => <p key={i}>{error}</p>)}</div>}
    {!!items.folders.length && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.folders.map(name => <button key={name} disabled={busy} onClick={() => navigate(joinFolder(path, name))}
        className="flex items-center gap-3 rounded-xl border border-blue-100 bg-sky-50/60 p-3 hover:bg-sky-100">
        <Folder className="shrink-0 fill-blue-200 text-blue-600" size={22}/><span className="truncate" title={name}>{name}</span>
      </button>)}
    </div>}
    {!items.files.length && !items.folders.length && <p className="py-6 text-center text-slate-500">{path ? "This folder is empty." : "No documents available."}</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {items.files.map(d => {
        const url = "/api/projects" + endpoint + "&id=" + encodeURIComponent(d.id);
        return <a key={d.id} href={url} title={"Download " + d.name}
          className="group min-w-0 overflow-hidden rounded-xl border border-slate-200 hover:border-blue-400 hover:shadow-sm">
          <DocumentPreview name={d.name} url={url}/>
          <div className="p-3 text-sm">
            <div className="flex items-center justify-between gap-2 font-medium group-hover:text-blue-700">
              <span className="break-all">{d.name}</span><Download size={16} className="shrink-0"/>
            </div>
            <p className="mt-1 text-xs text-slate-500">{[d.uploadedBy, d.technical && "Technical team", dates(d.date), Math.ceil(d.size / 1024) + " KB"].filter(Boolean).join(" · ")}</p>
          </div>
        </a>;
      })}
    </div>
  </section>;
}
