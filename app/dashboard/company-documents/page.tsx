"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Download, Eye, FileText, FolderLock, Pencil, Search, Upload } from "lucide-react";
import { AttachmentPreview } from "@/components/projects/Attachments";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Drawer, dates, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";
import { useAuth } from "@/context/AuthContext";
import { documentCategories, maxDocumentBytes, maxDocumentTitle, type CompanyDocument } from "@/lib/companyDocuments";

const endpoint = "/api/company-documents";

async function request(options?: RequestInit) {
  const response = await fetch(endpoint, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(response.status === 413 ? "Choose a file up to 4 MB." :
      data?.message || "Unable to complete the request. Try again.");
  }
  return data;
}

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.ceil(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function DocumentDownload({ doc }: { doc: CompanyDocument }) {
  return <a className={plainButton} href={endpoint + "?file=" + doc._id} download aria-label={"Download " + doc.title}>
    <Download size={16}/>Download
  </a>;
}

function DocumentViewer({ doc }: { doc: CompanyDocument }) {
  const excerpt = /\.xlsx$/i.test(doc.name) ? "First worksheet, up to 30 rows and 12 columns" :
    /\.docx$/i.test(doc.name) ? "First 70 paragraphs" : "";
  return <Dialog>
    <DialogTrigger className={mainButton} aria-label={"View " + doc.title}>
      <Eye size={16}/>View
    </DialogTrigger>
    <DialogContent className="max-h-[94dvh] max-w-[95vw] overflow-y-auto p-4 text-blue-950 sm:max-w-5xl sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 pr-7">
        <div className="min-w-0 flex-1 basis-52 break-words">
          <DialogTitle className="leading-snug">{doc.title}</DialogTitle>
          <DialogDescription className="mt-1 text-slate-600">
            {doc.name} · {fileSize(doc.size)}{excerpt && " · " + excerpt}
          </DialogDescription>
        </div>
        <DocumentDownload doc={doc}/>
      </header>
      <div className="overflow-hidden rounded-lg border border-blue-100 bg-slate-50">
        <AttachmentPreview file={doc} href={endpoint + "?file=" + doc._id} full/>
      </div>
    </DialogContent>
  </Dialog>;
}

function RenameDocument({ doc, saved }: { doc: CompanyDocument; saved: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title")).trim();
    if (!title) {
      setError("Enter a document title.");
      return;
    }
    if (title === doc.title) {
      setOpen(false);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await request({
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc._id, previousTitle: doc.title, title }),
      });
      saved(result.title);
      setOpen(false);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (saving) return;
    setError("");
    setOpen(next);
  }}>
    <DialogTrigger className={plainButton} aria-label={"Rename " + doc.title}>
      <Pencil size={16}/>Rename
    </DialogTrigger>
    <DialogContent className="text-blue-950" showCloseButton={!saving}>
      <DialogTitle>Rename document</DialogTitle>
      <DialogDescription className="break-words text-slate-600">Original filename {doc.name}</DialogDescription>
      <form onSubmit={submit} className="space-y-4">
        <label className="block space-y-2 text-sm font-medium">
          <span>Document title</span>
          <input className={field} name="title" defaultValue={doc.title} maxLength={maxDocumentTitle}
            required disabled={saving} onFocus={event => event.currentTarget.select()}/>
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button className={mainButton} disabled={saving}>{saving ? "Saving…" : "Save title"}</button>
          <DialogClose className={plainButton} disabled={saving}>Cancel</DialogClose>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function UploadDocument({ close, saved }: { close: () => void; saved: (document: CompanyDocument) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file") as File;
    if (!file.size || file.size > maxDocumentBytes || file.name.length > 180) {
      setError("Choose a non-empty file up to 4 MB with a filename of up to 180 characters.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const { document } = await request({ method: "POST", body: form });
      saved(document);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <Drawer title="Upload document" close={() => { if (!saving) close(); }}>
    <form onSubmit={submit} className="space-y-5">
      <label className="block space-y-2 text-sm font-medium">
        <span>File</span>
        <input className={field} type="file" name="file" required disabled={saving}/>
        <span className="block font-normal text-slate-600">Up to 4 MB per file. All file types are accepted.</span>
      </label>
      <label className="block space-y-2 text-sm font-medium">
        <span>Document title</span>
        <input className={field} name="title" placeholder="Use the filename by default" maxLength={maxDocumentTitle} disabled={saving}/>
      </label>
      <label className="block space-y-2 text-sm font-medium">
        <span>Category</span>
        <select className={field} name="category" defaultValue="Other" disabled={saving}>
          {documentCategories.map(category => <option key={category}>{category}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button className={mainButton} disabled={saving}><Upload size={17}/>{saving ? "Uploading…" : "Upload"}</button>
        <button type="button" className={plainButton} disabled={saving} onClick={close}>Cancel</button>
      </div>
    </form>
  </Drawer>;
}

function Library() {
  const [documents, setDocuments] = useState<CompanyDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [upload, setUpload] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [archived, setArchived] = useState(false);
  const [changing, setChanging] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    request({ signal: controller.signal })
      .then(data => setDocuments(data.documents))
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const term = search.trim().toLowerCase();
  const visible = documents.filter(doc => doc.archived === archived && (!category || doc.category === category) &&
    [doc.title, doc.name, doc.uploadedBy].some(value => value.toLowerCase().includes(term)));

  function saved(document: CompanyDocument) {
    setDocuments(current => [document, ...current]);
    setUpload(false);
    setSearch("");
    setCategory("");
    setArchived(false);
    setNotice("Document uploaded.");
  }

  function renamed(id: string, title: string) {
    setDocuments(current => current.map(item => item._id === id ? { ...item, title } : item));
    setNotice("Document renamed.");
  }

  async function toggleArchive(doc: CompanyDocument) {
    setError("");
    setNotice("");
    setChanging(doc._id);
    try {
      const { archived } = await request({
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc._id, archived: !doc.archived }),
      });
      setDocuments(current => current.map(item => item._id === doc._id ? { ...item, archived } : item));
      setNotice(archived ? "Document moved to the archive." : "Document restored to active records.");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setChanging("");
    }
  }

  return <main className="mx-auto max-w-6xl space-y-5 text-blue-950">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <FolderLock className="shrink-0 text-blue-700" size={30}/>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Company Documents</h1>
          <p className="text-sm text-slate-600">Company owners only</p>
        </div>
      </div>
      <button className={mainButton} onClick={() => setUpload(true)} disabled={loading || !!changing}>
        <Upload size={17}/>Upload document
      </button>
    </header>
    <section className={panel + " space-y-4"} aria-label="Company records">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg bg-blue-50 p-1">
          {["Active", "Archived"].map((label, index) => <button key={label} aria-pressed={archived === Boolean(index)}
            className="rounded-md px-3 py-2 text-sm font-medium aria-pressed:bg-blue-700 aria-pressed:text-white"
            onClick={() => { setArchived(Boolean(index)); setNotice(""); }}>{label}</button>)}
        </div>
        <label className="relative min-w-48 flex-1">
          <Search size={17} className="absolute left-3 top-3 text-blue-600"/>
          <input type="search" aria-label="Search documents" className={field + " pl-10"} placeholder="Search by title, file or owner"
            value={search} onChange={event => setSearch(event.target.value)}/>
        </label>
        <select aria-label="Filter by category" value={category} onChange={event => setCategory(event.target.value)}
          className={field + " sm:w-auto"}>
          <option value="">All categories</option>
          {documentCategories.map(category => <option key={category}>{category}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-blue-800">{notice}</p>}
      {loading ? <p role="status">Loading documents…</p> : visible.length ? <ul className="divide-y divide-blue-100">
        {visible.map(doc => <li key={doc._id} className="flex flex-wrap items-center gap-3 py-4">
          <FileText size={22} className="text-blue-700"/>
          <div className="min-w-0 flex-1 basis-48 break-words">
            <h2 className="font-semibold">{doc.title}</h2>
            <p className="text-sm text-slate-600">{doc.title !== doc.name && doc.name + " · "}{fileSize(doc.size)}</p>
            <p className="mt-1 text-xs text-slate-600">{doc.category} · {doc.uploadedBy} · {dates(doc.uploadedAt)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <DocumentViewer doc={doc}/>
            <DocumentDownload doc={doc}/>
            <RenameDocument doc={doc} saved={title => renamed(doc._id, title)}/>
            <button className="inline-flex items-center gap-2 rounded-lg px-3 py-2.5 font-medium text-blue-800 hover:bg-blue-50 disabled:opacity-50"
              disabled={!!changing} onClick={() => toggleArchive(doc)} aria-label={(doc.archived ? "Restore " : "Archive ") + doc.title}>
              {doc.archived ? <><ArchiveRestore size={16}/>Restore</> : <><Archive size={16}/>Archive</>}
            </button>
          </div>
        </li>)}
      </ul> : !error && <p className="py-12 text-center text-slate-600">
        {term || category ? "No documents match your filters." : archived ? "The archive is empty." : "No company documents yet."}
      </p>}
    </section>
    {upload && <UploadDocument close={() => setUpload(false)} saved={saved}/>}
  </main>;
}

export default function CompanyDocuments() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">Checking access…</p>;
  if (!user?.navigation?.companyDocuments) return <p>Company owner access required.</p>;
  return <Library key={user.id}/>;
}
