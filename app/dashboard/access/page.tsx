"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Trash2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import {
  activeAssignments, availableRights, defaultAssignment, departments, external, levels,
  permissions, rights, roleLabels, roles, type Assignment, type Department, type Right,
} from "@/lib/access";

type Person = {
  id: string; name: string; email: string; pfNumber?: string; role: keyof typeof roleLabels;
  verified: boolean; isActive: boolean; editable: boolean; version: number;
  assignments: Assignment[];
  history: { at: string; name: string; reason: string; after: { role: string; assignments: Assignment[] } }[];
};
type Directory = { reservePF: boolean; projects: { _id: string; name: string; members: string[] }[]; supervisors: { id: string; name: string; email: string }[]; people: Person[]; full: boolean; superAdmin: boolean };
const input = "block w-full border border-gray-300 rounded-lg px-3 py-2 bg-white text-sm mt-1";
const button = "rounded-lg px-4 py-2 bg-orange-600 text-white disabled:opacity-50";
const today = () => new Date().toISOString().slice(0, 10);

function AssignmentForm({ value, onChange, person, directory, remove }: {
  value: Assignment; onChange: (next: Assignment) => void;
  person: Person; directory: Directory; remove: () => void;
}) {
  const intern = value.level === "Intern";
  const outside = external(person.role);
  const elevated = directory.superAdmin && !intern && !outside;
  const allowed = permissions(value, person.role);
  const change = (patch: Partial<Assignment>) => onChange({ ...value, ...patch });
  const positions: string[] = [...(departments[value.department as Department] ?? [])];
  const custom = !positions.includes(value.position);
  const changeRight = (key: Right, enabled: boolean) => {
    const extras = value.extras.filter(r => r !== key);
    const blocked = value.blocked.filter(r => r !== key);
    const baseline = permissions({ ...value, extras: [], blocked: [] }, person.role).includes(key);
    if (enabled && !baseline) extras.push(key);
    if (!enabled && baseline) blocked.push(key);
    change({ extras, blocked, approvalLimit: key === "approve" && !enabled ? 0 : value.approvalLimit });
  };

  return (
    <fieldset className="border border-gray-200 rounded-xl p-4 space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="font-semibold">{value.department}</h3>
        <button type="button" onClick={remove} className="text-red-700 flex gap-1 items-center text-sm">
          <Trash2 size={16}/> Remove
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <label>Department
          <select className={input} value={value.department} onChange={e => onChange(defaultAssignment(e.target.value as Department))}>
            {Object.keys(departments).map(d => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label>Position
          <select className={input} value={custom ? "custom" : value.position} onChange={e => change({ position: e.target.value === "custom" ? "" : e.target.value })}>
            {positions.map(p => <option key={p}>{p}</option>)}
            <option value="custom">Other position</option>
          </select>
          {custom && <input className={input} required maxLength={80} placeholder="Position title" value={value.position} onChange={e => change({ position: e.target.value })}/>}
        </label>
        <label>Access level
          <select className={input} value={value.level} onChange={e => {
            const level = e.target.value as Assignment["level"];
            change({ level, scope: level === "Intern" ? "assigned" : value.scope, lead: false, extras: [], blocked: [], approvalLimit: 0 });
          }}>
            {levels.slice(0, directory.full ? 5 : 3).map(l => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label>Records
          <select className={input} value={value.scope} disabled={intern || outside || !directory.full} onChange={e => change({ scope: e.target.value as Assignment["scope"] })}>
            <option value="assigned">Own and assigned records</option>
            <option value="team">Entire department or project</option>
          </select>
        </label>
        <label>Project {outside || value.lead ? "(required)" : "(optional)"}
          <select className={input} required={outside || value.lead} value={value.project}
            onChange={e => change({ project: e.target.value, lead: !!e.target.value && value.lead, extras: value.extras.filter(r => r !== "staff") })}>
            <option value="">No project</option>
            {directory.projects.filter(p => directory.full || p.members.includes(person.id)).map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
          <Link className="text-xs text-orange-700" href="/dashboard/projects">Manage project membership</Link>
        </label>
        <label>Supervisor {intern && "(required)"}
          <select className={input} required={intern} value={value.supervisor} onChange={e => change({ supervisor: e.target.value })}>
            <option value="">Select supervisor</option>
            {directory.supervisors.filter(p => p.id !== person.id).map(p => <option key={p.id} value={p.id}>{p.name} · {p.email}</option>)}
          </select>
        </label>
        <label>End date {intern ? "(required)" : "(optional)"}
          <input className={input} type="date" required={intern} value={value.expires} onChange={e => change({ expires: e.target.value })}/>
          {value.expires && value.expires < today() && <span className="text-red-700">Expired</span>}
        </label>
        {elevated && <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.lead} disabled={!value.project.trim()} onChange={e => change({ lead: e.target.checked, scope: e.target.checked ? "team" : "assigned" })}/>
          Project lead
        </label>}
      </div>
      <details className="rounded-lg bg-gray-50 p-3">
        <summary className="cursor-pointer font-medium">Customize access</summary>
        <div className="grid sm:grid-cols-2 gap-3 mt-3">
          {availableRights(value).map(key => <label key={key} className="flex gap-2 items-center">
            <input type="checkbox" checked={allowed.includes(key)} disabled={!elevated && !allowed.includes(key)}
              onChange={e => changeRight(key, e.target.checked)}/>
            {rights[key]}
          </label>)}
        </div>
        {allowed.includes("approve") && <label className="block mt-3">Maximum approval (KES)
          <input type="number" className={input} required min="0.01" step="0.01" value={value.approvalLimit || ""} onChange={e => change({ approvalLimit: Number(e.target.value) })}/>
        </label>}
      </details>
      <div className="text-sm text-gray-600">
        {allowed.includes("staff") && !directory.superAdmin && <p>Staff administration requires Super Admin approval.</p>}
        {value.lead && <p>Project leads can assign and review tasks in this project.</p>}
        <strong>Access preview</strong> · {value.scope === "team" ? "Team records" : "Own and assigned records"}
        {value.project && " / " + directory.projects.find(p => p._id === value.project)?.name}
        <p>{allowed.map(key => rights[key]).join(" · ") || "View only"}</p>
      </div>
    </fieldset>
  );
}

export default function StaffAccess() {
  const [directory, setDirectory] = useState<Directory>();
  const [person, setPerson] = useState<Person>();
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    const response = await fetch("/api/access", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    setDirectory(data);
  }
  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);
  const people = directory?.people ?? [];
  const filtered = people.filter(p => (p.name + " " + p.email + " " + (p.pfNumber || "")).toLowerCase().includes(search.toLowerCase()));

  async function save() {
    if (!person || busy) return;
    setBusy(true);
    try {
      const { id, role, version, assignments, isActive } = person;
      const response = await fetch("/api/access", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, role, version, assignments, isActive, reason }),
      });
      const result = await response.json();
      setMessage(result.message);
      if (response.ok) {
        setPerson(undefined);
        setReason("");
        await load();
      }
    } catch { setMessage("Connection interrupted. Refresh to check the saved access."); }
    finally { setBusy(false); }
  }
  return (
    <main className="max-w-5xl mx-auto space-y-5 text-gray-900">
      <Link className="flex items-center gap-2 text-gray-600" href="/dashboard"><ArrowLeft size={18}/> Back to dashboard</Link>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-3xl font-bold">Staff & Access</h1>
        {directory && <Link href="/dashboard/users/new" className={button}>Add user</Link>}
      </div>
      {message && <p role="status" className="bg-orange-50 p-3 rounded-lg">{message}</p>}
      {directory && !person && <>
        <input type="search" className={input} placeholder="Search by name, email or PF number" value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="divide-y bg-white rounded-xl border border-gray-200">
          {filtered.map(p => <div key={p.id} className="p-4 flex flex-wrap items-center gap-3 justify-between">
            <div><strong>{p.name} {p.pfNumber && " / " + p.pfNumber}</strong><p className="text-sm text-gray-500">{p.email}</p></div>
            <div className="text-sm">
              {roleLabels[p.role]} · {!p.verified ? "Awaiting verification" : p.isActive ? "Active" : "Inactive"}
              <p className="text-gray-600">{activeAssignments(p).map(a => a.department + " · " + a.level).join(", ")}</p>
            </div>
            <button type="button" className="text-orange-700 font-medium" onClick={() => { setPerson(p); setMessage(""); setReason(""); }}>
              {p.editable ? "Manage access" : "View access"}
            </button>
          </div>)}
          {!filtered.length && <p className="p-4">No matching accounts.</p>}
        </div>
      </>}
      {directory && person && <form className="space-y-5 rounded-xl bg-white p-5 border border-gray-200" onSubmit={e => { e.preventDefault(); void save(); }}>
        <button type="button" onClick={() => { setPerson(undefined); setMessage(""); }} className="text-orange-700">Back to staff</button>
        <h2 className="text-xl font-bold">{person.name} {person.pfNumber} · {person.email}</h2>
        {!person.verified && <p className="text-orange-700">Email verification is required before access can be granted.</p>}
        <fieldset disabled={!person.editable || busy} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <label>Main role
              <select className={input} value={person.role} onChange={e => {
                const role = e.target.value as Person["role"];
                setPerson({ ...person, role, assignments: external(role) ? [] : person.assignments });
              }}>
                {roles.filter(r => r === person.role || r === "normal" || r === "moderator" ||
                  (directory.full && external(r)) || (directory.superAdmin && r === "admin")).map(r => <option key={r} value={r}>{roleLabels[r]}</option>)}
              </select>
            </label>
            <label className="flex gap-2 items-center"><input type="checkbox" checked={person.isActive} onChange={e => setPerson({ ...person, isActive: e.target.checked })}/> Account active</label>
          </div>
          {person.verified && !person.isActive && <p className="text-sm text-orange-700">Enable Account active to allow sign-in. Leave it off for suspended staff.</p>}

          {person.assignments.map((a, index) => <AssignmentForm key={index} value={a} person={person} directory={directory}
            onChange={next => setPerson({ ...person, assignments: person.assignments.map((old, i) => i === index ? next : old) })}
            remove={() => setPerson({ ...person, assignments: person.assignments.filter((_, i) => i !== index) })}/>)}
          {person.editable && <>
            <button type="button" className="flex gap-2 text-orange-700 items-center" onClick={() => setPerson({ ...person, assignments: [...person.assignments, defaultAssignment()] })}>
              <Plus size={18}/>{person.assignments.length ? "Add another assignment" : "Add department"}
            </button>
            <label className="block">Reason for change<input className={input} required minLength={3} maxLength={400} value={reason} onChange={e => setReason(e.target.value)}/></label>
            <button className={button} disabled={busy}><ShieldCheck className="inline mr-2" size={18}/>{busy ? "Saving..." : "Save access"}</button>
          </>}
        </fieldset>
        {directory.reservePF && person.verified && person.pfNumber !== "LD0000" && <details>
          <summary className="cursor-pointer font-medium">Assign a reserved PF number</summary>
          <div className="flex flex-wrap gap-2 mt-3">
            <input id="reserved-pf" className={input} placeholder="LD1000" />
            <input id="pf-reason" className={input} placeholder="Reason for reservation" />
            <button type="button" className={button} onClick={async () => {
              const pfNumber = (document.getElementById("reserved-pf") as HTMLInputElement).value.trim().toUpperCase();
              const reason = (document.getElementById("pf-reason") as HTMLInputElement).value;
              const response = await fetch("/api/user/pf", { method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: person.id, pfNumber, reason }) });
              setMessage((await response.json()).message);
              if (response.ok) { setPerson({ ...person, pfNumber }); await load(); }
            }}>Reserve PF</button>
          </div>
        </details>}
        {person.history.length > 0 && <details><summary>Recent access changes</summary>
          {person.history.slice().reverse().map(item => <p className="text-sm mt-2" key={item.at}>{new Date(item.at).toLocaleString()} · {item.name} · {item.reason}</p>)}
        </details>}
      </form>}
    </main>
  );
}
