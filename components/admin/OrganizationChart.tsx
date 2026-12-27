"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown, Maximize2, Minus, Plus, Search, UserRound } from "lucide-react";
import { inTerm, ranks, type Proposal } from "@/lib/organization";
import type { ChartPosition } from "@/lib/people";
import { field, panel, plainButton } from "@/components/projects/ProjectForms";
import styles from "./OrganizationChart.module.css";

type ChartProps = {
  positions: ChartPosition[];
  pending: Proposal[];
  handovers?: string[];
  person: (holder: string) => string;
  supervisor?: string;
  selected: string;
  select: (id: string) => void;
};

export function HolderPhoto({ holder }: { holder: string }) {
  const [missing, setMissing] = useState(false);
  if (!holder || missing) return <UserRound size={18} aria-hidden className="shrink-0 text-blue-700"/>;
  return <img src={"/api/user/photo?id=" + holder} alt="" loading="lazy" width={28} height={28}
    className="size-7 shrink-0 rounded-full object-cover" onError={() => setMissing(true)}/>;
}

export function ReportingLevels() {
  return <div className="flex flex-wrap justify-center items-start gap-8">
    <ol aria-label="Reporting levels" className="flex flex-col items-center">
      {ranks.slice(0, 8).map((rank, index) => <li key={rank} className="flex flex-col items-center">
        {index > 0 && <span className={styles.arrow} aria-hidden="true"/>}
        <div className={"w-56 rounded-lg border px-4 py-2 text-center font-semibold " +
          (index === 0 ? "bg-blue-950 text-white" : "bg-white border-blue-200 text-blue-950")}>{rank}</div>
      </li>)}
    </ol>
    <div className="w-56 rounded-lg border border-dashed border-blue-300 bg-blue-50 p-4 text-blue-950">
      <h3 className="font-semibold">Special positions</h3>
      <p className="mt-1 text-sm">Partners, shareholders, directors and other external roles</p>
    </div>
  </div>;
}

export function OrganizationChart({ positions, pending, handovers, person, supervisor, selected, select }: ChartProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [scale, setScale] = useState(100);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const byId = new Map(positions.map(p => [p.id, p]));
  const children = new Map<string, ChartPosition[]>();
  const roots: ChartPosition[] = [];
  const owners = positions.filter(p => p.rank === 0);
  const waiting = new Set(pending.map(r => r.target));

  for (const p of positions) {
    if (!p.rank) continue;
    if (!byId.has(p.parent)) {
      roots.push(p);
      continue;
    }
    const reports = children.get(p.parent) ?? [];
    reports.push(p);
    children.set(p.parent, reports);
  }
  for (const reports of children.values()) reports.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));

  const matches = new Set<string>();
  const visible = new Set<string>();
  for (const p of positions) {
    const text = [p.title, person(p.holder), p.department, ranks[p.rank], p.projectRole].join(" ").toLowerCase();
    if (!text.includes(term)) continue;
    matches.add(p.id);
    let parent: ChartPosition | undefined = p;
    while (parent && !visible.has(parent.id)) {
      visible.add(parent.id);
      parent = byId.get(parent.parent);
    }
  }
  const activeRoots = roots.filter(p => visible.has(p.id));
  const standard = activeRoots.filter(p => p.rank !== 8);
  const special = activeRoots.filter(p => p.rank === 8);
  const showOwners = owners.length > 0 && (standard.length > 0 || owners.some(p => matches.has(p.id)));

  function fitWidth() {
    if (!viewport.current || !canvas.current) return;
    const fit = Math.floor(100 * viewport.current.clientWidth / canvas.current.offsetWidth);
    setScale(Math.max(60, Math.min(100, fit)));
  }

  useEffect(() => {
    if (viewport.current && viewport.current.clientWidth >= 720) fitWidth();
  }, []);

  useEffect(() => {
    const frame = viewport.current;
    if (!frame) return;
    const target = term ? frame.querySelector<HTMLElement>("[data-match]") : null;
    frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2;
    if (target) {
      const box = target.getBoundingClientRect();
      const outer = frame.getBoundingClientRect();
      frame.scrollLeft += box.left - outer.left - (outer.width - box.width) / 2;
      frame.scrollTop += box.top - outer.top - (outer.height - box.height) / 2;
    } else if (!term && frame.scrollTop > frame.scrollHeight - frame.clientHeight) {
      frame.scrollTop = 0;
    }
  }, [term, scale, positions.length]);

  function toggle(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  }

  function card(p: ChartPosition) {
    const active = selected === p.id;
    const match = !!term && matches.has(p.id);
    const name = person(p.holder);
    const highlight = active ? "border-blue-700 ring-2 ring-blue-300 bg-blue-50" :
      match ? "border-red-500 ring-2 ring-red-200 bg-white" : "border-blue-200 bg-white";
    return <button type="button" aria-pressed={active} data-match={match || undefined} onClick={() => select(p.id)}
      className={"block w-full rounded-xl border p-3 text-left shadow-sm hover:border-blue-600 focus-visible:outline-2 focus-visible:outline-blue-700 " + highlight}>
      {p.rank !== 0 && p.title !== ranks[p.rank] && <span className="block text-xs font-medium text-blue-700">{p.projectRole || ranks[p.rank]}</span>}
      {p.rank !== 0 && <span className="block font-bold text-blue-950 break-words">{p.title}</span>}
      <span className="flex gap-2 items-center mt-1 text-sm font-medium text-slate-800">
        <HolderPhoto key={p.holder} holder={p.holder}/><span className="min-w-0 break-words">{name}</span>
      </span>
      {p.rank !== 0 && <span className="block text-xs mt-1 text-slate-600 break-words">{p.department}</span>}
      {p.holder && !inTerm(p, today) && <span className="block text-xs text-red-700 mt-1">{p.starts > today ? "Scheduled" : "Term ended"}</span>}
      {waiting.has(p.id) && <span className="block text-xs text-red-700 mt-1">Pending request</span>}
      {handovers?.includes(p.id) && <span className="block text-xs text-red-700 mt-1">Handover in progress</span>}
    </button>;
  }

  function branch(p: ChartPosition): React.ReactNode {
    const reports = (children.get(p.id) ?? []).filter(child => visible.has(child.id));
    const expanded = !!term || !collapsed.has(p.id);
    return <div className={styles.branch} key={p.id}>
      <div className="w-56">
        {card(p)}
        {!!reports.length && !term && <button onClick={() => toggle(p.id)} aria-expanded={expanded}
          aria-label={(expanded ? "Collapse " : "Expand ") + p.title + " reporting line"}
          className="mx-auto mt-1 flex items-center gap-1 rounded-full border border-blue-200 bg-white px-2.5 py-1 text-xs text-blue-800 hover:bg-blue-50">
          {expanded ? <Minus size={13}/> : <Plus size={13}/>}
          {reports.length} {reports.length === 1 ? "direct report" : "direct reports"}
        </button>}
      </div>
      {expanded && !!reports.length && <div className={styles.children}>{reports.map(branch)}</div>}
    </div>;
  }

  return <section className={panel + " min-w-0 overflow-hidden !p-0"} aria-label="Company reporting flowchart">
    <div className="flex flex-wrap items-center gap-3 border-b border-blue-100 p-4">
      <label className="relative min-w-0 flex-1 basis-56">
        <Search size={16} className="absolute left-3 top-3 text-blue-700"/>
        <input className={field + " pl-9"} type="search" aria-label="Search positions" placeholder="Search title, person or department"
          value={query} onChange={event => setQuery(event.target.value)}/>
      </label>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button className={plainButton + " !px-3"} disabled={!!term || !children.size} onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(children.keys()))}>
          {collapsed.size ? <><ChevronsUpDown size={16}/>Expand all</> : <><ChevronsDownUp size={16}/>Collapse all</>}
        </button>
        <div className="flex items-center border border-blue-200 rounded-lg text-blue-900">
          <button aria-label="Fit chart to width" title="Fit chart to width" className="p-2.5 border-r border-blue-200" onClick={fitWidth}><Maximize2 size={16}/></button>
          <button aria-label="Zoom out" disabled={scale <= 60} onClick={() => setScale(Math.max(60, scale - 10))} className="p-2.5 disabled:opacity-40"><Minus size={16}/></button>
          <button aria-label="Reset zoom" onClick={() => setScale(100)} className="px-1 py-2 tabular-nums">{scale}%</button>
          <button aria-label="Zoom in" disabled={scale >= 140} onClick={() => setScale(Math.min(140, scale + 10))} className="p-2.5 disabled:opacity-40"><Plus size={16}/></button>
        </div>
      </div>
    </div>
    {term && <p role="status" className="px-4 py-2 text-sm text-slate-600">{matches.size ? matches.size + (matches.size === 1 ? " matching position" : " matching positions") : "No matching positions."}</p>}
    {matches.size > 0 && <div ref={viewport} className={styles.viewport} tabIndex={0} aria-label="Reporting lines">
      <div ref={canvas} className={styles.canvas} style={{ zoom: scale / 100 }}>
        {showOwners && <div className={styles.owners}>
          <h2 className="mb-3 font-semibold text-white">Founders / Owners</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {owners.map(p => <div key={p.id}>{card(p)}</div>)}
          </div>
        </div>}
        {!showOwners && supervisor && <div className="w-56 rounded-xl border border-blue-200 bg-white p-3 text-center text-sm text-blue-900 break-words">
          <span className="block text-xs text-slate-500">Reports to</span>{supervisor}
        </div>}
        {!!standard.length && <div className={showOwners || supervisor ? styles.children : styles.roots}>{standard.map(branch)}</div>}
        {!!special.length && <section className="mt-6 border-t border-dashed border-blue-300 pt-4">
          <h2 className="text-center font-semibold text-blue-950">Special positions</h2>
          <div className={styles.roots}>{special.map(branch)}</div>
        </section>}
      </div>
    </div>}
  </section>;
}
