"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import BusinessCard from "@/components/BusinessCard";
import { defaultCard, type CardTemplate, documentLabels, documentTypes, fields, type DocumentType, type Templates } from "@/lib/membershipTemplates";

const path = "/api/system/membership-documents";
const input = "mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 text-sm font-normal leading-6 focus:outline-2 focus:outline-blue-600";
const button = "rounded-lg border border-blue-300 bg-white px-4 py-2 font-medium text-blue-900 disabled:opacity-50";
type TextField = Exclude<keyof Templates, "version" | "card">;

export default function MembershipTemplates() {
  const [draft, setDraft] = useState<Templates>();
  const [tab, setTab] = useState<DocumentType | "card">("certificate");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    fetch(path, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error();
      setDraft(await response.json());
    }).catch(() => setMessage("Open System access as an Admin or Super Admin to edit membership documents."));
  }, []);

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function change(key: TextField, value: string) {
    setDraft(previous => previous && { ...previous, [key]: value });
    setPreview("");
    setMessage("");
  }

  function changeCard(values: Partial<CardTemplate>) {
    setDraft(previous => previous && { ...previous, card: { ...previous.card, ...values } });
    setMessage("");
  }

  function insert(token: string) {
    const target = active.current;
    if (!target || !target.isConnected) return setMessage("Select a text field before inserting a value.");
    const start = target.selectionStart || 0;
    const end = target.selectionEnd || 0;
    const value = "{{" + token + "}}";
    change(target.name as TextField, target.value.slice(0, start) + value + target.value.slice(end));
    requestAnimationFrame(() => {
      target.focus();
      target.setSelectionRange(start + value.length, start + value.length);
    });
  }

  async function save(showPreview: boolean) {
    if (!draft || busy || (!showPreview && !window.confirm("Publish all template changes? Card changes apply to all members on their next preview. Previously issued PDF originals stay unchanged."))) return;
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch(path + (showPreview ? "?preview=" + tab : ""), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
      });
      if (!response.ok) return setMessage((await response.json()).message);
      if (showPreview) {
        setPreview(URL.createObjectURL(await response.blob()));
      } else {
        const result = await response.json();
        setDraft(result);
        setMessage("Version " + result.version + " published.");
      }
    } catch {
      setMessage("Unable to confirm the result. Check the published version before retrying.");
    } finally {
      setBusy(false);
    }
  }

  function field(key: TextField, label: string, rows = 1) {
    if (!draft) return null;
    const props = { name: key, className: input, value: draft[key], disabled: busy, required: true,
      onFocus: (e: React.FocusEvent<HTMLTextAreaElement | HTMLInputElement>) => { active.current = e.currentTarget; },
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => change(key, e.currentTarget.value) };
    return <label className="block font-medium">{label}
      {rows === 1 ? <input {...props}/> : <textarea {...props} rows={rows}/>}
    </label>;
  }

  return <main className="mx-auto max-w-5xl space-y-5 text-slate-900">
    <Link href="/dashboard/system" className="text-blue-800">Back to System overview</Link>
    <h1 className="text-3xl font-bold">Membership documents</h1>
    {draft && <>
      <p>Published version {draft.version}. Card changes apply to all members. Certificate and agreement changes apply to future issues only.</p>
      <div className="flex flex-wrap gap-2">
        {documentTypes.map(type => <button key={type} aria-pressed={tab === type} disabled={busy}
          className={tab === type ? "rounded-lg bg-blue-800 px-4 py-2 font-medium text-white" : button}
          onClick={() => { setTab(type); setPreview(""); setMessage(""); active.current = null; }}>{documentLabels[type]}</button>)}
        <button aria-pressed={tab === "card"} disabled={busy}
          className={tab === "card" ? "rounded-lg bg-blue-800 px-4 py-2 font-medium text-white" : button}
          onClick={() => { setTab("card"); setMessage(""); setPreview(""); active.current = null; }}>Business card</button>
      </div>
      {tab === "card" ? <section className="space-y-4 rounded-2xl border border-blue-100 bg-white p-5">
        <p className="text-sm text-slate-600">Each card uses the member's saved name, phone number and full position. Both QR codes link to www.lunadynamic.com.</p>
        <fieldset className="grid gap-4 sm:grid-cols-2" disabled={busy}>
          <label>Company name<input className={input} value={draft.card.company} maxLength={36}
            onChange={e => changeCard({ company: e.target.value })}/></label>
          <label>Contact email<input className={input} type="email" value={draft.card.email} maxLength={52}
            onChange={e => changeCard({ email: e.target.value })}/></label>
          <label><input type="checkbox" checked={draft.card.uppercaseName}
            onChange={e => changeCard({ uppercaseName: e.target.checked })}/> Uppercase member name</label>
          <label><input type="checkbox" checked={draft.card.showDepartment}
            onChange={e => changeCard({ showDepartment: e.target.checked })}/> Include department after position</label>
          <div className="flex flex-wrap gap-5 sm:col-span-2">
            {(["nameColor", "titleColor", "contactColor"] as const).map((key, i) =>
              <label key={key} className="flex items-center gap-2 text-sm">
                <input type="color" value={draft.card[key]} onChange={e => changeCard({ [key]: e.target.value })}/>
                {["Name and company", "Position", "Phone and email"][i]}</label>)}
            <button className={button} onClick={() => changeCard(defaultCard)}>Restore card defaults</button>
          </div>
        </fieldset>
        <BusinessCard sample template={draft.card} name="Alex Morgan" phone="+254700000000" positions={[
          { id: "support", title: "Technical Support", department: "Engineering" },
          { id: "vp", title: "Vice President of Human Resources", department: "Human Resources" },
          { id: "chief", title: "Chief Technical Officer", department: "Technical Operations" },
        ]}/>
      </section> : <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_250px]">
        <section className="space-y-4 rounded-2xl border border-blue-100 bg-white p-5">
          {tab === "certificate" ? <>
            {field("certificateTitle", "Certificate title")}
            {field("certificateBody", "Certificate wording", 7)}
            <p className="text-sm text-slate-600">Luna prints the member’s name, PF number and issue date on every certificate.</p>
          </> : <>
            {field("agreementTitle", "Letter title")}
            {field("subject", "Subject")}
            {field("agreementBody", "Agreement text", 19)}
            <p className="text-sm text-slate-600">Start each clause with its heading and a colon. Leave a blank line between paragraphs.</p>
          </>}
          <details className="space-y-4 border-t pt-4">
            <summary className="cursor-pointer font-semibold">Company details and sign-off</summary>
            {field("company", "Company name")}
            {field("contact", "Letterhead contact details", 5)}
            {field("closing", "Closing and printed signatory", 3)}
          </details>
        </section>
        <aside className="space-y-3">
          <h2 className="font-semibold">Insert a value</h2>
          <p className="text-sm text-slate-600">Select a field, then choose a value to insert at the cursor.</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(fields).map(([key, label]) => <button key={key} disabled={busy}
              className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-sm text-blue-900 hover:bg-blue-100"
              onClick={() => insert(key)}>{label}</button>)}
          </div>
        </aside>
      </div>}
      <div className="flex flex-wrap items-center gap-3">
        {tab !== "card" && <button onClick={() => save(true)} disabled={busy} className={button}>Preview with sample data</button>}
        {preview && <a className="font-medium text-blue-800 underline" href={preview} target="_blank" rel="noreferrer">Open PDF preview</a>}
        <button onClick={() => save(false)} disabled={busy} className="rounded-lg bg-blue-800 px-5 py-2 text-white disabled:opacity-50">
          {busy ? "Preparing PDFs…" : "Publish template changes"}
        </button>
      </div>
    </>}
    <p role="status">{message}</p>
  </main>;
}
