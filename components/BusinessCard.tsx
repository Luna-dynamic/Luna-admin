"use client";

import { useEffect, useState } from "react";
import type { CardTemplate } from "@/lib/membershipTemplates";
import { Download } from "lucide-react";
import { cardPDF, drawContact, type CardPosition } from "@/lib/businessCard";

const base = "/business-card/";
async function imageFile(name: string) {
  const image = new Image();
  image.src = base + name + ".png";
  await image.decode();
  return image;
}
async function loadArt() {
  const fonts = [["CardName", "Outfit.ttf"], ["CardTitle", "Oregano-Regular.ttf"], ["CardPhone", "Lato-Italic.ttf"]];
  await Promise.all(fonts.map(async ([family, file]) => {
    const face = new FontFace(family, "url(" + base + file + ")");
    document.fonts.add(await face.load());
  }));
  return Promise.all([imageFile("brand"), imageFile("contact-editable")]);
}
let artwork: ReturnType<typeof loadArt> | undefined;

type Props = { template: CardTemplate; sample?: boolean; positions: CardPosition[]; name: string; phone: string };
export default function BusinessCard({ positions, name, phone, template, sample = false }: Props) {
  const [choice, setChoice] = useState(positions[0]?.id);
  const [open, setOpen] = useState(sample);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ brand: string; contact: string }>();
  const current = positions.find(p => p.id === choice);
  const title = current && template.showDepartment && current.department &&
    !current.title.toLowerCase().includes(current.department.toLowerCase())
    ? current.title + " - " + current.department : current?.title || "";
  useEffect(() => {
    if (!open || !title || !phone) return;
    let cancelled = false;
    setPreview(undefined);
    setError("");
    (artwork ??= loadArt()).then(([brand, contact]) => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = 2160;
      canvas.height = 1200;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(brand, 0, 0, 2160, 1200);
      const front = canvas.toDataURL();
      drawContact(ctx, contact, { name, title, phone }, template);
      setPreview({ brand: front, contact: canvas.toDataURL() });
    }).catch(() => {
      artwork = undefined;
      if (!cancelled) setError("Unable to load the card. Close the preview and try again.");
    });
    return () => { cancelled = true; };
  }, [open, title, phone, name, choice, template]);

  async function download() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const pdf = await cardPDF(preview.brand, preview.contact);
      pdf.save("Luna Dynamics - " + name.replace(/[^\p{L}\p{N} -]/gu, "") + ".pdf");
    } catch {
      setError("Could not generate the PDF. Please try again.");
    } finally { setBusy(false); }
  }

  return <div className="border-t border-slate-200 pt-3 space-y-3 text-sm">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div><h3 className="font-semibold text-blue-950">Business card</h3>
        <p className="text-slate-600">Double-sided PDF · 90 × 50 mm</p></div>
      {!sample && title && phone && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="rounded-lg border border-blue-200 px-4 py-2 text-blue-800 font-medium hover:bg-blue-50">
        {open ? "Hide preview" : "View business card"}</button>}
    </div>
    {!title ? <p>An active position is required for a business card.</p> : !phone ?
      <p>Save your phone number below to preview your card.</p> : open && <>
      {positions.length > 1 && <label className="block font-medium">Position on card
        <select value={choice} disabled={busy} className="mt-1 block w-full rounded-lg border p-2"
          onChange={e => { setPreview(undefined); setChoice(e.target.value); }}>
          {positions.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select></label>}
      {preview ? <div className="grid gap-3 sm:grid-cols-2">
        <img className="w-full rounded-md border" src={preview.brand} alt="Luna Dynamics logo and website QR code"/>
        <img className="w-full rounded-md border" src={preview.contact} alt={[name, title, phone, template.email, "www.lunadynamic.com"].join(", ")}/>
      </div> : !error && <p role="status">Preparing your card…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!preview || busy} onClick={download}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-800 px-4 py-2 text-white disabled:opacity-50">
          <Download size={16}/>{busy ? "Preparing PDF…" : sample ? "Download sample PDF" : "Download business card"}</button>
        <span className="text-slate-600">Print at actual size (100%).</span>
      </div>
    </>}
  </div>;
}
