"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ranks, type Details } from "@/lib/organization";
import { stages, requests, type Registration, type Stage } from "@/lib/registrations";
import type { assignmentRows } from "@/lib/pendingReviews";
import DepartmentPicker from "./DepartmentPicker";

type Data = Pick<Registration, "rank" | "title" | "department" | "request" | "project"> & {
  name: string; email: string; profile: string; profileComplete: boolean; stage: Stage; revision: number;
  supervisor: string; details?: Details;
  options: { id: string; name: string; departments: { id: string; name: string }[] }[];
};
const path = "/api/system/overrides/registration";
const field = "mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2.5 font-normal";
const terms = {
  duties: ["Duties", "Carry out the tasks assigned for this position."],
  responsibilities: ["Responsibilities", "Report progress and raise issues with the supervisor."],
  authority: ["Authority", "Work within the assigned scope and refer other decisions to the supervisor."],
  timeline: ["Timeline", "Follow agreed deadlines and review progress with the supervisor."],
  payment: ["Payment terms", "Payment terms are subject to a separate agreement."],
} as const;

export default function CompleteRegistration({ holder, revision, choices, departments, saved, setBusy, busy }: {
  holder: string; revision: number; choices: ReturnType<typeof assignmentRows>["choices"]; departments: string[];
  saved: (message: string) => Promise<void>; setBusy: (busy: boolean) => void; busy: boolean;
}) {
  const [data, setData] = useState<Data>();
  const [rank, setRank] = useState(7);
  const [supervisor, setSupervisor] = useState("");
  const [options, setOptions] = useState<Data["options"]>([]);
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const manager = choices.find(p => p.id === supervisor);
  const project = options.find(p => p.id === projectId);
  const today = new Date(Date.now() + 10800000).toISOString().slice(0,10);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ holder, ...(supervisor && { supervisor }) });
    setLoading(true);
    setError("");
    fetch(path + "?" + query, { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      const next: Data = result;
      if (next.revision !== revision || (data && data.profile !== next.profile))
        throw new Error("Registration changed. Refresh the queue.");
      if (controller.signal.aborted) return;
      if (!data) {
        setData(next);
        setRank(next.rank || 7);
        setSupervisor(next.supervisor);
        setProjectId(next.project?.id || "");
      }
      setOptions(next.options);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message || "Unable to load registration."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
  }, [holder, revision, supervisor, data]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !data || !manager || loading || (projectId && !project)) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) || "").trim();
    const reason = value("reason");
    if (reason.length < 10) return setError("Enter at least 10 characters for the reason.");
    const details = { holder, parent: supervisor, department: value("department"), title: value("title"),
      starts: value("starts"), ends: value("ends"), financialApproval: false,
      ...Object.fromEntries(Object.keys(terms).map(k => [k, value(k)])) };
    if (!window.confirm("Complete registration for " + data.name + " as " + details.title + " in " + details.department +
        " under " + manager.label + (project ? " and add them to " + project.name : "") +
        "? This skips all remaining reviews, issues membership documents and sends notifications.")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holder, revision, profile: data.profile, reason, proposal: { action: "create", rank, details },
          project: project && { id: project.id, title: value("projectTitle") || details.title,
            responsibilities: value("projectResponsibilities") || value("responsibilities"),
            departmentId: value("projectDepartment") || undefined } }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to complete registration.");
      await saved(result.message);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return <p role="status">{error || "Loading applicant..."}</p>;
  return <form onSubmit={submit} className="border-t pt-4 text-sm">
    <fieldset disabled={busy} className="space-y-4">
      <div className="rounded-xl bg-blue-50 p-4 text-blue-950 space-y-1">
        <h3 className="font-semibold">{data.name} · {data.email}</h3>
        <p>Current step · {stages[data.stage]}</p>
        <p>Completing registration skips the remaining supervisor, VP and HR approvals. It issues membership documents and notifies the member and supervisor.</p>
        {!data.profileComplete && <p className="font-medium text-amber-900">Profile incomplete. The member will still need to complete their personal details at sign-in.</p>}
        {data.request && <p className="font-medium text-amber-900">This will resolve the outstanding request · {requests[data.request.kind]} · {data.request.message}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>Position level<select className={field} value={rank} onChange={e => {
          const next = Number(e.target.value);
          setRank(next);
          if (manager && manager.rank >= next) { setSupervisor(""); setOptions([]); }
        }}>{[3,4,5,6,7].map(r => <option key={r} value={r}>{ranks[r]}</option>)}</select></label>
        <label>Supervisor<select required className={field} value={supervisor} onChange={e => {
          setSupervisor(e.target.value); setOptions([]); setLoading(true);
        }}>
          <option value="">Choose a supervisor</option>
          {choices.filter(p => p.rank < rank).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select></label>
        <label>Full position title<input className={field} required name="title" maxLength={100} defaultValue={data.title || data.details?.title}/></label>
        <DepartmentPicker key={supervisor} initial={data.department || manager?.department || ""} names={departments}/>
        <label>Start date<input name="starts" className={field} type="date" required max={today} defaultValue={data.details?.starts || today}/></label>
        <label>End date (optional)<input name="ends" className={field} type="date" min={today} defaultValue={data.details?.ends}/></label>
      </div>
      <details className="rounded-lg border p-3" open>
        <summary className="cursor-pointer font-medium">Appointment details and payment terms</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(Object.keys(terms) as (keyof typeof terms)[]).map(k => <label key={k}>{terms[k][0]}
            <textarea name={k} className={field} required minLength={3} maxLength={1500} rows={2}
              defaultValue={data.details?.[k] || terms[k][1]}/>
          </label>)}
        </div>
      </details>
      <label className="block">Project membership (optional)
        <select className={field} value={projectId} disabled={!manager || loading} onChange={e => setProjectId(e.target.value)}>
          <option value="">No project</option>
          {projectId && !project && <option value={projectId} disabled>Previous project unavailable. Choose again.</option>}
          {options.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {project && <div key={project.id} className="space-y-3">
        <label className="block">Project department<select className={field} name="projectDepartment"
          defaultValue={data.project?.id === project.id ? data.project.departmentId : ""}>
          <option value="">No department</option>
          {project.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label className="block">Project role<input className={field} name="projectTitle" maxLength={120}
          placeholder="Use the position title" defaultValue={data.project?.id === project.id ? data.project.title : ""}/></label>
        <label className="block">Project responsibilities<textarea className={field} name="projectResponsibilities" maxLength={1500}
          placeholder="Use the appointment responsibilities" defaultValue={data.project?.id === project.id ? data.project.responsibilities : ""}/></label>
      </div>}
      <label className="block">Reason for overriding the remaining reviews
        <textarea required name="reason" minLength={10} maxLength={400} className={field} placeholder="Enter at least 10 characters"/>
      </label>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <button disabled={busy || loading || (!!projectId && !project)} className="rounded-lg bg-blue-800 px-4 py-2 font-semibold text-white disabled:opacity-50">
        {busy ? "Completing registration..." : "Override all steps and finish"}
      </button>
    </fieldset>
  </form>;
}
