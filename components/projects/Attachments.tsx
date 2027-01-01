"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FilePlus2, FileText, Pause, Play, X } from "lucide-react";
import { type Attachment } from "@/lib/projects";
import { plainButton } from "./ProjectForms";

const size = (n: number) => n < 1024 * 1024 ? Math.ceil(n / 1024) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB";

export function FilePicker({ files, change }: { files: File[]; change: (files: File[]) => void }) {
  const [error, setError] = useState("");
  const bytes = files.reduce((n, f) => n + f.size, 0);
  return <fieldset className="space-y-2">
    <legend className="font-medium">Attachments</legend>
    <label className={plainButton + " cursor-pointer"}><FilePlus2 size={16}/>Add files
      <input className="sr-only" type="file" multiple onChange={e => {
        const next = [...files, ...Array.from(e.target.files || [])];
        e.target.value = "";
        if (next.length > 5 || next.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024) {
          setError("Choose up to five files totaling 4 MB."); return;
        }
        change(next); setError("");
      }}/>
    </label>
    <p className="text-slate-600 text-xs">Any file type · Up to 5 files · {size(bytes)} of 4 MB</p>
    {files.map((f, i) => <div key={i} className="flex justify-between items-center gap-2">
      <span className="break-all">{f.name} · {size(f.size)}</span>
      <button type="button" aria-label={"Remove " + f.name} onClick={() => change(files.filter((_, j) => j !== i))}><X size={16}/></button>
    </div>)}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </fieldset>;
}

type Reader = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (options: object) => { promise: Promise<{
    numPages: number; destroy: () => Promise<void>; getPage: (n: number) => Promise<{
      getViewport: (options: { scale: number }) => { width: number; height: number };
      render: (options: object) => { promise: Promise<void> };
    }>;
  }> };
};
let reader: Promise<Reader> | undefined;
function pdfReader() {
  if (!reader) reader = new Promise<Reader>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/expense-claim/assets/vendor/pdf.min.js";
    script.onload = () => {
      const api = (window as Window & { pdfjsLib?: Reader }).pdfjsLib;
      if (!api) { reject(); return; }
      api.GlobalWorkerOptions.workerSrc = "/expense-claim/assets/vendor/pdf.worker.min.js";
      resolve(api);
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return reader;
}

async function renderPage(bytes: ArrayBuffer, pageNumber: number) {
  const api = await pdfReader();
  const pdf = await api.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true,
    maxImageSize: 16000000, useWorkerFetch: false }).promise;
  try {
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, 1400 / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    return { image: canvas.toDataURL("image/jpeg", 0.9), pages: pdf.numPages };
  } finally { await pdf.destroy(); }
}

// Only read the first worksheet or document text, with a hard limit on expanded XML.
async function officeText(bytes: ArrayBuffer, sheet: boolean) {
  const data = new DataView(bytes);
  const decoder = new TextDecoder();
  let end = data.byteLength - 22;
  while (end >= Math.max(0, data.byteLength - 65557) && data.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Invalid archive");
  const entries = new Map<string, number>();
  let cursor = data.getUint32(end + 16, true);
  while (cursor < end && data.getUint32(cursor, true) === 0x02014b50) {
    const length = data.getUint16(cursor + 28, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + length));
    entries.set(name, cursor);
    cursor += 46 + length + data.getUint16(cursor + 30, true) + data.getUint16(cursor + 32, true);
  }
  async function xml(path: string) {
    const record = entries.get(path);
    if (record === undefined) return null;
    const offset = data.getUint32(record + 42, true);
    const start = offset + 30 + data.getUint16(offset + 26, true) + data.getUint16(offset + 28, true);
    const raw = bytes.slice(start, start + data.getUint32(record + 20, true));
    const max = 1024 * 1024;
    if (data.getUint32(record + 24, true) > max) throw new Error("Large document");
    let text = "";
    if (data.getUint16(record + 10, true) === 0) text = decoder.decode(raw);
    else {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      let total = 0;
      try {
        for (;;) {
          const { value, done } = await stream.read();
          if (done) break;
          total += value.length;
          if (total > max) throw new Error("Large document");
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } finally { await stream.cancel(); }
    }
    if (/<!DOCTYPE/i.test(text)) throw new Error("Unsupported document");
    return new DOMParser().parseFromString(text, "application/xml");
  }
  if (!sheet) {
    const doc = await xml("word/document.xml");
    return Array.from(doc?.getElementsByTagNameNS("*", "p") || []).slice(0, 70).map(p => p.textContent).join("\n");
  }
  const strings = await xml("xl/sharedStrings.xml");
  const values = Array.from(strings?.getElementsByTagNameNS("*", "si") || []).map(s => s.textContent);
  const doc = await xml("xl/worksheets/sheet1.xml");
  return Array.from(doc?.getElementsByTagNameNS("*", "row") || []).slice(0, 30).map(row =>
    Array.from(row.getElementsByTagNameNS("*", "c")).slice(0, 12).map(cell => {
      const value = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || cell.textContent;
      return cell.getAttribute("t") === "s" ? values[Number(value)] : value;
    }).join("  |  ")).join("\n");
}

export function AttachmentPreview({ file, href, full }: { file: Pick<Attachment, "name">; href: string; full: boolean }) {
  const [content, setContent] = useState<{ image?: string; text?: string; pages?: number; failed?: boolean }>();
  const [page, setPage] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
    const controller = new AbortController();
    let imageUrl = "";
    setContent(undefined);
    async function read() {
      const response = await fetch(href, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Unavailable");
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      if (/\.(png|jpe?g|webp)$/i.test(file.name)) {
        const header = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
        const type = header[0] === 0xff && header[1] === 0xd8 ? "image/jpeg" :
          header[0] === 0x89 && header[1] === 0x50 ? "image/png" :
          String.fromCharCode(...header.slice(8)) === "WEBP" ? "image/webp" : "";
        if (!type) throw new Error("Unsupported image");
        imageUrl = URL.createObjectURL(new Blob([bytes], { type }));
        setContent({ image: imageUrl });
      } else if (/\.pdf$/i.test(file.name)) {
        const preview = await renderPage(bytes, page);
        if (!controller.signal.aborted) setContent(preview);
      } else if (/\.(xlsx|docx|txt|csv|md|log|json|tsv)$/i.test(file.name)) {
        const text = /\.(xlsx|docx)$/i.test(file.name) ?
          await officeText(bytes, /\.xlsx$/i.test(file.name)) : new TextDecoder().decode(bytes.slice(0, 12000));
        if (!controller.signal.aborted) setContent(text && !text.includes("\0") ? { text: text.slice(0, 12000) } : { failed: true });
      } else {
        setContent({ failed: true });
      }
    }
    read().catch(() => { if (!controller.signal.aborted) setContent({ failed: true }); });
    return () => { controller.abort(); if (imageUrl) URL.revokeObjectURL(imageUrl); };
  }, [href, file.name, page]);
  return <div ref={viewport} className={full ? "max-h-[72vh] overflow-auto" : "h-48 overflow-hidden"}>
    {content?.image && <img src={content.image} alt={"Preview of " + file.name}
      className={full ? "w-full object-contain" : "h-full w-full object-contain"}/>}
    {content?.text && <pre className={"whitespace-pre-wrap break-words text-left p-4 leading-5 text-blue-900 bg-white " + (full ? "text-sm" : "text-xs")}>{content.text}</pre>}
    {content?.failed && <p className="p-5 text-sm text-slate-600"><FileText className="mx-auto mb-2"/>Preview unavailable. Download the original file.</p>}
    {!content && <p role="status" className="p-5 text-sm text-slate-600">Loading preview…</p>}
    {full && !!content?.pages && content.pages > 1 && <div className="sticky bottom-0 flex gap-3 justify-center bg-white p-3">
      <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</button>
      <span>{page} / {content.pages}</span>
      <button disabled={page >= content.pages} onClick={() => setPage(page + 1)}>Next page</button>
    </div>}
  </div>;
}

export function Attachments({ project, files, work, milestone, conversation }: { work?: boolean; project: string; files: Attachment[]; milestone?: boolean; conversation?: boolean }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const file = files[index] || files[0];
  const path = "/api/projects/" + (work ? "milestones/work" : milestone ? "milestones" : conversation ? "conversations" : "updates") + "?project=" + project + "&file=";
  const href = path + file?.id;
  useEffect(() => {
    if (!frame.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [files.length]);
  useEffect(() => {
    if (!visible || paused || open || files.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % files.length), 2000);
    return () => clearInterval(timer);
  }, [paused, open, files.length, visible]);
  if (!file) return null;
  const controls = <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
    <span className="min-w-0 break-all font-medium">{file.name} · {size(file.size)}</span>
    <div className="flex items-center gap-3">
      {files.length > 1 && <>
        <button aria-label="Previous attachment" onClick={() => setIndex((index + files.length - 1) % files.length)}><ChevronLeft size={18}/></button>
        <span>{index + 1} / {files.length}</span>
        <button aria-label="Next attachment" onClick={() => setIndex((index + 1) % files.length)}><ChevronRight size={18}/></button>
        {!open && <button aria-label={paused ? "Play previews" : "Pause previews"} onClick={() => setPaused(!paused)}>
          {paused ? <Play size={16}/> : <Pause size={16}/>}</button>}
      </>}
      <a href={href} aria-label={"Download " + file.name}><Download size={18}/></a>
    </div>
  </div>;
  return <section className="space-y-2 rounded-lg border p-3">
    <button ref={frame} className="relative block h-48 w-full rounded-lg bg-blue-50 overflow-hidden" aria-label={"Open " + file.name}
      onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
      {visible && !open && files.map((f, i) => <span key={f.id} aria-hidden={i !== index}
        className={"absolute inset-0 motion-safe:transition-opacity motion-safe:duration-700 ease-in-out " +
          (i === index ? "opacity-100" : "opacity-0 invisible motion-safe:visible")}>
        <AttachmentPreview file={f} href={path + f.id} full={false}/>
      </span>)}
    </button>
    {!open && controls}
    <dialog ref={dialog} onClose={() => setOpen(false)} aria-label="Attachment viewer"
      className="m-auto max-w-4xl w-[95vw] bg-white rounded-xl p-4 backdrop:bg-slate-950/60">
      {open && <div className="space-y-3">
        <button className="float-right" aria-label="Close attachment" onClick={() => dialog.current?.close()}><X size={20}/></button>
        {controls}
        <AttachmentPreview key={file.id} file={file} href={href} full/>
        <div className="flex flex-wrap gap-2">{files.map((f, i) => <button key={f.id} aria-pressed={i === index}
          className={"text-xs rounded-md px-3 py-2 break-all " + (i === index ? "bg-blue-100" : "bg-blue-50")}
          onClick={() => setIndex(i)}>{f.name}</button>)}</div>
      </div>}
    </dialog>
  </section>;
}
