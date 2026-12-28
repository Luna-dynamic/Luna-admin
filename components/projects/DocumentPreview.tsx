"use client";

import { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";

type Viewport = { width: number; height: number };
type PdfLibrary = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: { data: ArrayBuffer; isEvalSupported: false }): {
    destroy(): Promise<void>;
    promise: Promise<{ getPage(index: number): Promise<{
      getViewport(options: { scale: number }): Viewport;
      render(options: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void> };
    }> }>;
  };
};

let library: Promise<PdfLibrary> | undefined;
function loadPdf() {
  // Reuse the PDF.js bundle already shipped with expense claims.
  return library ??= new Promise<PdfLibrary>((resolve, reject) => {
    const base = "/expense-claim/assets/vendor/";
    const script = document.createElement("script");
    script.src = base + "pdf.min.js";
    script.onload = () => {
      const pdf = (window as Window & { pdfjsLib?: PdfLibrary }).pdfjsLib;
      if (!pdf) return reject();
      pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.js";
      resolve(pdf);
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

function previewKind(ext: string) {
  if (/^(png|jpe?g|gif|webp|bmp|avif|ico)$/.test(ext)) return "image";
  if (/^(mp4|webm|mov|m4v|ogv)$/.test(ext)) return "video";
  if (/^(svg|txt|md|csv|tsv|json|xml|ya?ml|log|ini|html?|css|[jt]sx?|py|java|c|cpp|h|sh|sql|rs|go|toml|tex|ino|m|r|ps1|bat|kt|swift|cs|php|vue|svelte|graphql|conf|properties|srt)$/.test(ext)) return "text";
  if (/^(docx|pptx|xlsx)$/.test(ext)) return "office";
  if (ext === "pdf") return "pdf";
}

export function DocumentPreview({ name, url }: { name: string; url: string }) {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const kind = previewKind(ext);
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [content, setContent] = useState("");
  useEffect(() => {
    if (!kind) return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl = "";
    let task: ReturnType<PdfLibrary["getDocument"]> | undefined;
    async function preview() {
      const response = await fetch(url, { signal });
      if (!response.ok || response.headers.get("content-type") !== "application/octet-stream") return;
      const blob = await response.blob();
      if (signal.aborted) return;
      if (kind === "office") {
        const { officePreview } = await import("@/lib/officePreview");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!signal.aborted) setContent(officePreview(bytes, ext));
      } else if (kind === "text") {
        const text = await blob.slice(0, 1500).text();
        if (!signal.aborted && !text.includes("\0")) setContent(text.trim());
      } else if (kind === "pdf") {
        const [pdf, data] = await Promise.all([loadPdf(), blob.arrayBuffer()]);
        if (signal.aborted) return;
        task = pdf.getDocument({ data, isEvalSupported: false });
        const page = await (await task.promise).getPage(1);
        const target = canvas.current;
        if (!target || signal.aborted) return;
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 600 / Math.max(size.width, size.height) });
        target.width = viewport.width;
        target.height = viewport.height;
        await page.render({ canvasContext: target.getContext("2d")!, viewport }).promise;
        if (!signal.aborted) setContent("rendered");
      } else {
        const type = kind === "image" ? "image/" + (ext === "jpg" ? "jpeg" : ext)
          : ext === "webm" ? "video/webm" : ext === "ogv" ? "video/ogg" : ext === "mov" ? "video/quicktime" : "video/mp4";
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, type));
        setContent(objectUrl);
      }
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void preview().catch(() => {}).finally(() => { void task?.destroy(); });
      }
    }, { rootMargin: "160px" });
    observer.observe(container.current!);
    return () => {
      observer.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [kind, ext, url]);

  return <div ref={container} aria-hidden="true" className="flex h-36 items-center justify-center overflow-hidden border-b bg-slate-50">
    {!content && <div className="flex flex-col items-center gap-2 text-sm font-semibold text-slate-500">
      <FileText size={34} strokeWidth={1.4}/>{ext.slice(0, 12).toUpperCase() || "FILE"}
    </div>}
    {kind === "pdf" && <canvas ref={canvas} className={content ? "max-h-full max-w-full shadow" : "hidden"}/>}
    {(kind === "text" || kind === "office") && content && <pre className="h-full w-full overflow-hidden whitespace-pre-wrap break-all bg-white p-3 text-[11px] leading-4 text-slate-600">{content}</pre>}
    {kind === "image" && content && <img alt="" src={content} className="h-full w-full object-contain" onError={() => setContent("")}/>}
    {kind === "video" && content && <video muted playsInline src={content + "#t=0.1"} className="h-full w-full object-contain" onError={() => setContent("")}/>}
  </div>;
}
