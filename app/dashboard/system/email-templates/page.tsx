"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { defaults, kinds, labels, problem, renderEmail, sender, tokens, type Copy, type Kind, type Templates } from "@/lib/assignmentTemplates";

const path = "/api/system/email-templates";
const field = "mt-1 block w-full rounded-lg border border-slate-300 p-3 text-sm font-normal leading-6 focus:outline-blue-600";
const button = "rounded-lg border border-blue-200 px-3 py-2 text-sm font-medium text-blue-900 hover:bg-blue-50 disabled:opacity-50";

export default function EmailTemplates() {
  const [published, setPublished] = useState<Templates>();
  const [draft, setDraft] = useState(defaults);
  const [kind, setKind] = useState<Kind>("member");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const body = useRef<HTMLTextAreaElement>(null);
  const subject = useRef<HTMLInputElement>(null);
  const active = useRef<keyof Copy>("body");
  useEffect(() => {
    fetch(path, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      setPublished(data);
      setDraft(data);
    }).catch(() => setMessage("Unable to load templates. Open System access as an Admin or Super Admin and reload."));
  }, []);

  const copy = draft[kind];
  const changed = (key: Kind) => published && (draft[key].body !== published[key].body || draft[key].subject !== published[key].subject);
  const issue = problem(kind, copy);
  const role = kind === "member" ? "Technical Support (Engineering)" : labels[kind];
  const preview = kind === "appointment" ? renderEmail(copy, {
    name: "Enock Kiptoo", role: "Chief Technical Officer", department: "Engineering",
  }, "https://admin.lunadynamic.com/dashboard/position") : renderEmail(copy, {
    name: "Enock Kiptoo", role, roles: role, project: "Luna Flight Systems",
  }, "https://admin.lunadynamic.com/dashboard/projects");

  function update(patch: Partial<Copy>) {
    setDraft({ ...draft, [kind]: { ...copy, ...patch } });
    setMessage("");
  }
  function insert(name: string) {
    const key = active.current;
    const node = key === "body" ? body.current : subject.current;
    if (!node) return;
    const start = node.selectionStart ?? copy[key].length;
    const end = node.selectionEnd ?? start;
    const token = "{{" + name + "}}";
    const value = copy[key].slice(0, start) + token + copy[key].slice(end);
    if (value.length > node.maxLength) return setMessage("Shorten the text before inserting this field.");
    update({ [key]: value });
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(start + token.length, start + token.length);
    });
  }
  async function publish() {
    if (!published || busy || issue || !changed(kind)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, version: published.version, ...copy }) });
      const result = await response.json();
      if (!response.ok) { setMessage(result.message || "Could not publish changes."); return; }
      setPublished(result);
      setDraft({ ...draft, [kind]: result[kind], version: result.version });
      setMessage(labels[kind] + " template published. No emails were sent.");
    } catch { setMessage("Could not confirm publication. Copy your draft and reload to check."); }
    finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-6xl space-y-5 text-slate-900">
    <Link href="/dashboard/system" className="text-sm font-medium text-blue-800">Back to System overview</Link>
    <header>
      <h1 className="text-3xl font-bold tracking-tight">Email templates</h1>
      <p className="mt-2 text-sm text-slate-600">Edit assignment emails sent from {sender}. Changes apply to future sends and resends.</p>
    </header>
    {!published ? <p role="status">{message || "Loading templates..."}</p> : <>
      <nav aria-label="Email type" className="flex flex-wrap gap-2">
        {kinds.map(k => <button key={k} disabled={busy} aria-pressed={kind === k}
          className={kind === k ? "rounded-lg bg-blue-800 px-3 py-2 text-sm font-medium text-white" : button}
          onClick={() => { setKind(k); active.current = "body"; setMessage(""); }}>{labels[k]}{changed(k) ? " *" : ""}</button>)}
      </nav>
      <div className="grid gap-5 lg:grid-cols-2">
        <fieldset disabled={busy} className="min-w-0 space-y-4 rounded-2xl border border-blue-100 bg-white p-5">
          <label className="block font-semibold">Subject
            <input className={field} ref={subject} maxLength={180} value={copy.subject}
              onFocus={() => active.current = "subject"} onChange={e => update({ subject: e.target.value })}/>
          </label>
          <div>
            <p className="mb-2 text-sm text-slate-600">Place the cursor in the subject or message, then insert a field.</p>
            <div className="flex flex-wrap gap-2">{tokens(kind).map(t =>
              <button key={t} className={button} onClick={() => insert(t)}>{'{{' + t + '}}'}</button>)}</div>
            {kind !== "appointment" && <p className="mt-2 text-xs text-slate-600">Use {"{{role}}"} for the first role or {"{{roles}}"} for all new roles.</p>}
          </div>
          <label className="block font-semibold">Message
            <textarea ref={body} className={field} rows={12} maxLength={6000} value={copy.body}
              onFocus={() => active.current = "body"} onChange={e => update({ body: e.target.value })}/>
          </label>
          <p className="text-xs text-slate-600">The dashboard button is included automatically. Drafts marked * are lost if you leave this page.</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!!issue || !changed(kind)} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={publish}>{busy ? "Publishing..." : "Publish template"}</button>
            <button className={button} disabled={!changed(kind)} onClick={() => update(published[kind])}>Discard edits</button>
            <button className={button} onClick={() => update(defaults[kind])}>Load default</button>
          </div>
          {issue && <p role="alert" className="text-sm text-red-700">{issue}</p>}
          {message && <p role="status" className="text-sm font-medium">{message}</p>}
        </fieldset>
        <section className="min-w-0 self-start rounded-2xl border border-blue-100 bg-slate-50 p-4">
          <h2 className="font-bold">Live preview</h2>
          <p className="mb-4 mt-1 text-sm text-slate-600">Sample details only. Previewing sends no email.</p>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b p-4">
              <p className="break-words font-semibold">{preview.subject}</p>
              <p className="mt-1 text-sm text-slate-600">From {sender}</p>
            </div>
            <iframe sandbox="" title="Sample assignment email" srcDoc={preview.html} className="h-[30rem] w-full"/>
          </div>
        </section>
      </div>
    </>}
  </main>;
}
