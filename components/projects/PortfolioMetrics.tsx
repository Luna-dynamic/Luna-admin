import Link from "next/link";
import { phases, type Health, type Portfolio, type Project } from "@/lib/projects";
import { panel, ProjectAvatar } from "./ProjectForms";

export const money = (value: number, currency: string) => (currency ? currency + " " : "") +
  value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
export const percent = (n?: number | null) => n == null ? "—" : n.toLocaleString("en-GB", { maximumFractionDigits: 1 }) + "%";
const colors: Record<Health, string> = {
  Green: "bg-sky-50 text-blue-800", Amber: "bg-red-50 text-red-900",
  Red: "bg-red-50 text-red-800", Unrated: "bg-blue-50 text-slate-700",
};

export function HealthBar({ project }: { project: Project }) {
  if (!project.health) return null;
  return <div className="space-y-2">
    <p className="text-sm font-medium">{phases[(project.phase || 1) - 1]}</p>
    <div className="flex flex-wrap gap-2">
      {Object.entries(project.health).map(([name, status]) => <span key={name}
        className={"px-2 py-1 text-xs font-semibold rounded-md capitalize " + colors[status as Health]}>
        {name} · {status}
      </span>)}
    </div>
  </div>;
}

export function Rollup({ data }: { data: Portfolio }) {
  if (!data.rights.finance) return null;
  const currencies = [...new Set(data.projects.map(p => p.financials?.currency).filter(Boolean))] as string[];
  const counts = data.projects.filter(p => p.status === "Active").length;
  const pending = data.projects.reduce((sum, p) => sum + (p.pending || 0), 0);
  return <>
    <section className={panel + " grid gap-4 sm:grid-cols-2 xl:grid-cols-4"}>
      <div><p className="text-sm text-slate-600">Active projects</p><p className="text-2xl font-semibold">{counts}</p></div>
      <div><p className="text-sm text-slate-600">Pending approvals</p><p className="text-2xl font-semibold">{pending}</p></div>
      {data.rights.tier <= 2 && <div><p className="text-sm text-slate-600">Signed contracts</p>
        {currencies.map(c => {
          const amounts = data.projects.filter(p => p.financials?.currency === c && p.financials.contract != null);
          return <p key={c} className="text-lg font-semibold">{amounts.length ?
            money(amounts.reduce((sum, p) => sum + p.financials!.contract!, 0), c) : c + " —"}</p>;
        })}
        {!currencies.length && <p>—</p>}
      </div>}
      <div><p className="text-sm text-slate-600">Budget burn</p>
        {currencies.map(c => {
          const rows = data.projects.filter(p => p.financials?.currency === c);
          const total = rows.reduce((sum, p) => sum + p.financials!.budget, 0);
          const spent = rows.reduce((sum, p) => sum + p.financials!.actual, 0);
          return <p key={c} className="font-semibold">{c} {percent(total ? spent * 100 / total : null)}
            <span className="ml-2 text-sm text-slate-600 font-normal">{money(spent, "")} / {money(total, "")}</span></p>;
        })}
        {!currencies.length && <p>—</p>}
      </div>
    </section>
    {data.rights.executive && currencies.length > 0 && <details className={panel}>
      <summary className="font-semibold cursor-pointer">Department budgets and labor</summary>
      {currencies.map(c => {
        const rows = data.projects.filter(p => p.financials?.currency === c);
        return [...new Set(rows.map(p => p.department || "Unassigned"))].map(d => {
          const items = rows.filter(p => (p.department || "Unassigned") === d);
          const sum = (key: "actual" | "budget" | "labor") => items.reduce((n, p) => n + (p.financials?.[key] || 0), 0);
          return <div key={c + d} className="flex flex-wrap justify-between gap-2 border-t py-3 mt-2 text-sm">
            <b>{d}</b><span>{money(sum("actual"), c)} of {money(sum("budget"), c)}</span>
            <span>Burn {percent(sum("budget") ? sum("actual") * 100 / sum("budget") : null)}</span>
            <span>Labor {money(sum("labor"), c)}</span>
          </div>;
        });
      })}
    </details>}
    {!data.rights.readOnly && <section className={panel + " space-y-3"}>
      <h2 className="font-semibold">Governance & escalation inbox</h2>
      {!data.inbox.length && <p className="text-sm text-slate-600">No decisions or escalations awaiting your review.</p>}
      {data.inbox.map((item, index) => <Link key={index} className="flex flex-wrap gap-2 justify-between border-t pt-3 hover:text-blue-700"
        href={"/dashboard/projects/" + item.project + "?tab=" + item.tab + (item.decision ? "&decision=" + item.decision : "")}><span className="flex gap-3 items-center"><ProjectAvatar project={item} compact/>{item.name}</span><b>{item.title}</b></Link>)}
    </section>}
  </>;
}
