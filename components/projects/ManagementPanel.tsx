"use client";
import { PersonName } from "./PersonName";

import Link from "next/link";
import { useEffect } from "react";
import { DecisionCard, type Actions } from "./ProjectGovernance";
import { panel, plainButton } from "./ProjectForms";
import { openProject } from "@/lib/projects";

export function ManagementPanel(props: Actions & { decisionId: string }) {
  const { data, decisionId } = props;
  const { project, decisions, managers = [] } = data;
  const requests = decisions.filter(d => d.kind === "milestone");
  const pending = requests.filter(d => d.state === "Pending");
  const past = requests.filter(d => d.state !== "Pending").reverse();
  const focused = requests.find(d => d.id === decisionId);
  const reviewers = [...new Map(managers.map(m => [m.id, m.name])).entries()];
  useEffect(() => {
    if (decisionId) document.getElementById("decision-" + decisionId)?.scrollIntoView({block:"center"});
  },[decisionId,focused?.state]);
  return <section className="space-y-4">
    <div className={panel+" space-y-3"}>
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h2 className="text-xl font-bold">Project Management</h2>
        <Link className={plainButton} href="/dashboard/projects/management">All my milestone requests</Link>
      </div>
      {!openProject(project) && <p>Reviews are paused while the project is on hold or closed.</p>}
      <h3 className="font-semibold">Project managers</h3>
      <div className="flex flex-wrap gap-2">{reviewers.map(([id,name]) =>
        <span key={id} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm"><PersonName id={id} name={name}/></span>)}</div>
      {!managers.length && <p className="text-amber-900">No active manager was found. Check the project department, owner and company positions.</p>}
    </div>
    {decisionId && !focused && <p role="status">This request is unavailable under the active position.</p>}
    <div className={panel+" space-y-4"}>
      <h3 className="font-semibold">Milestone completion requests · {pending.length} pending · {pending.filter(d=>d.canDecide).length} for you</h3>
      {!pending.length && <p>No pending requests for this position.</p>}
      {pending.sort((a,b)=>Number(b.canDecide)-Number(a.canDecide)).map(d=>
        <DecisionCard key={d.id} {...props} decision={d}/>)}
    </div>
    {!!past.length && <details className={panel+" space-y-3"} open={!!focused && focused.state !== "Pending"}>
      <summary className="cursor-pointer font-semibold">Decision history ({past.length})</summary>
      {past.map(d=><DecisionCard key={d.id} {...props} decision={d}/>)}
    </details>}
  </section>;
}
