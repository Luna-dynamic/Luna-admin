"use client";

import Link from "next/link";
import { useEffect } from "react";
import { DecisionCard, type Actions } from "./ProjectGovernance";
import { panel, plainButton } from "./ProjectForms";
import { openProject } from "@/lib/projects";

export function ManagementPanel(props: Actions & { decisionId: string }) {
  const { data, decisionId } = props;
  const { project, decisions, managers = [], userId, selected, rights } = data;
  const requests = decisions.filter(d => d.kind === "milestone");
  const pending = requests.filter(d => d.state === "Pending");
  const past = requests.filter(d => d.state !== "Pending").reverse();
  const focused = requests.find(d => d.id === decisionId);
  const otherPositions = managers.filter(m => m.id === userId && m.position !== selected);
  useEffect(() => {
    if (decisionId) document.getElementById("decision-" + decisionId)?.scrollIntoView({block:"center"});
  },[decisionId,focused?.state]);
  return <section className="space-y-4">
    <div className={panel+" space-y-3"}>
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h2 className="text-xl font-bold">Project Management</h2>
        <Link className={plainButton} href="/dashboard/projects/management">All my milestone requests</Link>
      </div>
      <p className="text-sm">Active position · {rights.role}. {rights.manage ? "You can review requests from other people." :
        "You can track your own requests here."} {pending.some(d => d.canOverrideMilestone) ? "Use Admin override on your own request to approve it with a recorded reason." : "Standard sign-off requires an independent reviewer."}</p>
      {!rights.manage && !!otherPositions.length && <p className="text-sm text-blue-800">For management access, switch to {otherPositions.map(m => m.title).join(" or ")}.</p>}
      {!openProject(project) && <p>Reviews are paused while the project is on hold or closed.</p>}
      <h3 className="font-semibold">Project managers</h3>
      <p className="text-sm text-slate-600">These positions have approval rights for this project. Any one independent manager can sign.</p>
      <div className="grid sm:grid-cols-2 gap-2">
        {managers.map(m => <div key={m.position || m.id} className="bg-slate-50 p-3 rounded-lg text-sm">
          <strong>{m.name}{m.id === userId ? " (you)" : ""}</strong>
          <p>{m.title}{m.position && m.position === selected ? " · Active position" : ""}</p>
        </div>)}
      </div>
      {!managers.length && <p className="text-amber-900">No active manager was found. Check the project department, owner and company positions.</p>}
    </div>
    {decisionId && !focused && <p role="status">This request is unavailable under the active position.</p>}
    <div className={panel+" space-y-4"}>
      <h3 className="font-semibold">Milestone sign-offs · {pending.length} pending · {pending.filter(d=>d.canDecide).length} for you</h3>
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
