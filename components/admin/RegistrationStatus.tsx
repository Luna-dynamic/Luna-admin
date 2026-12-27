"use client";

import { useEffect, useState } from "react";
import { field, mainButton, plainButton } from "@/components/projects/ProjectForms";
import { requests, stages, type Registration, type Stage } from "@/lib/registrations";

const endpoint = "/api/user/registration";
type Status = {
  active: boolean; revision: number; profileComplete: boolean; stage: Stage;
  request?: Registration["request"]; responses: NonNullable<Registration["responses"]>;
};

export function RegistrationStatus() {
  const [status, setStatus] = useState<Status>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setStatus(await response.json());
    } catch { setMessage("Unable to check your registration. Refresh to try again."); }
  }
  useEffect(() => { void load(); }, []);
  const current = status?.request;
  const canRespond = current && !["hold", "declined"].includes(current.kind);
  return <section className="space-y-4 text-sm">
    {status?.active && <div className="rounded-xl bg-blue-50 p-4 space-y-2">
      <h2 className="font-semibold text-blue-950">{current ? requests[current.kind] : stages[status.stage]}</h2>
      {current ? <p className="whitespace-pre-wrap break-words">{current.message}</p> :
        <p>{status.stage === "intake" ? "Your registration is awaiting supervisor assignment." : "Your registration is under review."}</p>}
      {current?.meeting && <p className="font-medium">{new Date(current.meeting).toLocaleString("en-GB",
        { timeZone: "Africa/Nairobi", dateStyle: "long", timeStyle: "short" })} · Nairobi time</p>}
    </div>}
    <div className="flex flex-wrap gap-2">
      <a href="/profile" className={plainButton}>{status?.profileComplete ? "My profile" : "Complete Profile Verification"}</a>
      <button className={plainButton} onClick={() => window.location.replace("/dashboard")}>Check registration status</button>
    </div>
    {canRespond && status && <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      form.set("revision", String(status.revision));
      if (!form.getAll("file").some(f => f instanceof File && f.size)) form.delete("file");
      setBusy(true);
      setMessage("");
      try {
        const response = await fetch(endpoint, { method: "POST", body: form });
        const result = await response.json();
        setMessage(result.message);
        if (response.ok || response.status === 409) await load();
      } catch { setMessage("Unable to send your response. Try again."); }
      finally { setBusy(false); }
    }}>
      {current.kind === "profile" && <p>Save the requested changes in your profile, then submit it for review.</p>}
      <label className="block space-y-1 font-medium">Your response
        <textarea className={field} name="message" maxLength={1500} rows={3} required={current.kind === "details" || current.kind === "meeting"}/>
      </label>
      <label className="block space-y-1 font-medium">Documents
        <input className={field} name="file" type="file" multiple required={current.kind === "documents"}/>
        <span className="font-normal text-slate-600">Up to five files totaling 4 MB</span>
      </label>
      <button className={mainButton} disabled={busy || current.kind === "profile" && !status.profileComplete}>
        {busy ? "Sending…" : current.kind === "profile" ? "Submit updated profile" : "Send response"}
      </button>
    </form>}
    {status?.responses?.map(response => <div key={response.at} className="border-t pt-3 text-slate-600">
      <p className="font-medium">Your reply</p><p className="break-words whitespace-pre-wrap">{response.message}</p>
      {response.files.map(file => <a className="block text-blue-700 underline break-words" key={file.id} href={endpoint + "?file=" + file.id} download>{file.name}</a>)}
    </div>)}
    {message && <p role="status">{message}</p>}
  </section>;
}
