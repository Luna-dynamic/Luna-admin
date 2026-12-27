"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Documents = { version: number; terms: string; privacy: string };

export default function Policies() {
  const [draft, setDraft] = useState<Documents>();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/policies", { cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(setDraft)
      .catch(() => setMessage("Could not load policies. Reload to retry."));
  }, []);

  async function publish() {
    if (!draft || !window.confirm("Publish both documents for new signups?")) return;
    setSaving(true);
    try {
      const response = await fetch("/api/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const result = await response.json();
      if (!response.ok) return setMessage(result.message || "Publication failed.");
      setDraft(result);
      setMessage("Version " + result.version + " published.");
    } catch {
      setMessage("Could not confirm publication. Check the published version before retrying.");
    } finally {
      setSaving(false);
    }
  }

  return <main className="mx-auto max-w-5xl space-y-5 text-slate-900">
    <Link href="/dashboard/system" className="text-orange-800">Back to System overview</Link>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">Signup policies</h1>
      <Link className="font-medium text-blue-800" href="/dashboard/system/membership-documents">Edit membership documents</Link>
    </div>
    {draft && <>
      <p>Published version {draft.version}. Publishing replaces both documents for new signups.</p>
      <div className="grid gap-5 lg:grid-cols-2">
        {(["terms", "privacy"] as const).map(key => <label key={key} className="font-semibold">
          {key === "terms" ? "Terms of Service" : "Privacy Policy"}
          <textarea rows={22} maxLength={50000} disabled={saving} value={draft[key]}
            onChange={event => setDraft({ ...draft, [key]: event.target.value })}
            className="mt-2 w-full rounded-xl border bg-white p-4 text-sm font-normal leading-6"/>
        </label>)}
      </div>
      <button disabled={saving || !draft.terms.trim() || !draft.privacy.trim()} onClick={publish}
        className="rounded-lg bg-orange-700 px-5 py-3 text-white disabled:opacity-50">
        {saving ? "Publishing..." : "Publish policies"}
      </button>
    </>}
    <p role="status">{message}</p>
  </main>;
}
