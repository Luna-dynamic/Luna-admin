"use client";

import { useEffect, useState } from "react";
import { Download, Search, Users } from "lucide-react";
import Link from "next/link";
import { HolderPhoto } from "@/components/admin/OrganizationChart";
import { Drawer, field, mainButton, panel, plainButton } from "@/components/projects/ProjectForms";
import type { Directory } from "@/lib/people";

export default function PeoplePage() {
  const [data, setData] = useState<Directory>();
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/people", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    setData(result);
  }

  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);
  const person = data?.people.find(p => p.id === selected);
  const record = person?.record;
  const assigned = !!record && record.officer === data?.actor && record.officerHolder === data?.holder;
  const query = search.trim().toLowerCase();
  const people = data?.people.filter(p =>
    (!department || p.roles.some(role => role.department === department)) &&
    (!status || p.status === status) &&
    [p.name, p.email, p.pfNumber, ...p.roles.map(r => r.title)].join(" ").toLowerCase().includes(query)
  ) || [];

  async function save(action: object | "export") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/people", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "export" ? { action } : { holder: selected, revision: record?.revision || 0, action }),
      });
      if (!response.ok) throw new Error((await response.json()).message);
      if (action === "export") {
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = "LUNA-people.csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        await load();
        setMessage("Saved.");
      }
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-7xl space-y-5 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">People Directory</h1>
      <div className="flex flex-wrap gap-2">
        <Link className={plainButton} href="/dashboard/organization?view=company">Entire company</Link>
        {data?.leader && <button className={plainButton} disabled={busy} onClick={() => {
          if (confirm("Export all company accounts? This download is recorded in the audit history.")) void save("export");
        }}><Download size={16}/> Export directory</button>}
      </div>
    </header>
    {!person && message && <p role="status">{message}</p>}
    {data && <section className={panel + " space-y-4"}>
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <label className="relative"><Search className="absolute left-3 top-3 text-slate-400" size={18}/>
          <input className={field + " pl-10"} type="search" aria-label="Search people" placeholder="Search name, PF number, position or email"
            value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
        <select aria-label="Department" className={field} value={department} onChange={e => setDepartment(e.target.value)}>
          <option value="">All departments</option>
          {[...new Set(data.positions.map(p => p.department))].sort().map(d => <option key={d}>{d}</option>)}
        </select>
        <select aria-label="Account status" className={field} value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {[...new Set(data.people.map(p => p.status))].sort().map(s => <option key={s}>{s}</option>)}
        </select>
      </div>
      <p className="flex items-center gap-2 text-sm text-slate-600"><Users size={16}/> {people.length} of {data.people.length} people</p>
      <div className="divide-y">
        {people.map(p => <button key={p.id} className="grid w-full gap-3 rounded-lg p-4 text-left hover:bg-blue-50 md:grid-cols-[1.2fr_1.4fr_0.6fr]"
          onClick={() => { setSelected(p.id); setMessage(""); }}>
          <span className="flex items-center gap-3">
            <HolderPhoto holder={p.photo ? p.id : ""}/>
            <span className="min-w-0 break-words"><strong>{p.name}</strong>
              <span className="block text-sm text-slate-600">{p.pfNumber} {p.email}</span>
            </span>
          </span>
          <span className="space-y-2 text-sm">{p.roles.map((r, i) => <span className="block" key={i}>
            {r.title} &middot; {r.department}
            {r.supervisor && <span className="block text-slate-500">Reports to {r.supervisor}</span>}
          </span>)}</span>
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <span className={"rounded-full px-3 py-1 " + (p.status === "Active" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700")}>{p.status}</span>
            {p.record?.proposal && <span className="text-orange-800">Review pending</span>}
          </span>
        </button>)}
      </div>
      {!people.length && <p>No matching people.</p>}
    </section>}
    {person && data && <Drawer title={person.name} close={() => setSelected("")}>
      <div className="space-y-5">
        <p className="flex items-center gap-3"><HolderPhoto holder={person.photo ? person.id : ""}/>{person.pfNumber} {person.status}</p>
        <p className="break-words">{person.email}</p>
        {person.roles.map((r, i) => <div key={i} className="rounded-xl bg-slate-50 p-4">
          <strong>{r.title}</strong><p>{r.department} &middot; {r.status}</p>
          {r.supervisor && <p>Reports to {r.supervisor}</p>}
        </div>)}
        <section className="space-y-2">
          <h2 className="font-semibold">Work details</h2>
          <p>Location {record?.location || "Unspecified"}</p>
          <p>Extension {record?.extension || "Unspecified"}</p>
          <p>HR officer {data.officers.find(o => o.id === record?.officer)?.name || "Unassigned"}</p>
        </section>
        {data.leader && person.id !== data.holder && !record?.proposal && <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          void save({ type: "assign", officer: new FormData(e.currentTarget).get("officer") });
        }}>
          <label>Assign an HR officer<select name="officer" className={field} required defaultValue={record?.officer || ""}>
            <option value="">Choose an officer</option>
            {data.officers.map(o => <option key={o.id} value={o.id}>{o.name} &middot; {o.title}</option>)}
          </select></label>
          <button className={plainButton} disabled={busy}>Assign record</button>
        </form>}
        {assigned && !record?.proposal && <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          void save({ type: "propose", location: values.get("location"), extension: values.get("extension") });
        }}>
          <label>Work location<input name="location" className={field} maxLength={120} defaultValue={record?.location}/></label>
          <label>Extension<input name="extension" className={field} maxLength={25} defaultValue={record?.extension}/></label>
          <button className={mainButton} disabled={busy}>Submit for approval</button>
        </form>}
        {record?.proposal && <div className="space-y-3 rounded-xl bg-orange-50 p-4">
          <h3 className="font-semibold">Proposed changes by {data.people.find(p => p.id === record.proposal?.by)?.name}</h3>
          <p>Location {record.proposal.location || "Unspecified"}</p>
          <p>Extension {record.proposal.extension || "Unspecified"}</p>
          {data.leader && record.proposal.by !== data.holder && person.id !== data.holder && <div className="flex gap-2">
            <button disabled={busy} className={mainButton} onClick={() => save({ type: "approve" })}>Approve</button>
            <button disabled={busy} className={plainButton} onClick={() => save({ type: "reject" })}>Reject</button>
          </div>}
        </div>}
        {message && <p role="status">{message}</p>}
      </div>
    </Drawer>}
  </main>;
}
