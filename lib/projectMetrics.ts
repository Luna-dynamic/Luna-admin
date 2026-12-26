import FinancialRecord from "@/models/FinancialRecord";
import type { StoredProject } from "@/lib/projectAccess";
import { businessDate, projectProgress, type Financials, type ProjectRights, type Health } from "@/lib/projects";

type Actual = { _id: { project: string; currency: string; type: string }; total: number };
const money = (n: number) => Math.round(n * 100) / 100;
const percentage = (value: number, total: number) => total > 0 ? money(value * 100 / total) : null;

export async function actuals(projects: StoredProject[]) {
  if (!projects.length) return [];
  return FinancialRecord.aggregate<Actual>([
    { $match: { project: { $in: projects.map(p => String(p._id)) }, status: { $in: ["approved", "paid"] } } },
    { $group: { _id: { project: "$project", currency: "$currency", type: "$type" }, total: { $sum: "$amount" } } },
  ]);
}

export function financials(p: StoredProject, rights: ProjectRights, records: Actual[]): Financials | undefined {
  if (!rights.finance) return;
  const currency = p.budgetCurrency || "";
  const relevant = records.filter(r => r._id.project === String(p._id));
  const total = (type: string) => relevant.find(r => r._id.currency === currency && r._id.type === type)?.total || 0;
  const sum = (kind: string) => money((p.ledger || []).filter(row => row.kind === kind).reduce((n, row) => n + row.amount, 0));
  const capex = sum("CapEx");
  const opex = sum("OpEx");
  const labor = sum("Labor");
  const income = money(total("income"));
  const expenses = money(total("expenditure"));
  const actual = money(expenses + capex + opex + labor);
  const budget = p.budget ?? 0;
  const start = Date.parse(p.start);
  const end = Date.parse(p.end);
  const timeline = end > start ? Math.min(100, Math.max(0, percentage(Date.parse(businessDate()) - start, end - start)!)) : null;
  const base = { currency, budget, actual, burn: percentage(actual, budget), capex, opex, timeline,
    commitments: sum("PO"), otherCurrencies: [...new Set(relevant.map(r => r._id.currency).filter(c => c !== currency))] };
  if (rights.tier === 3) return base;
  const rollup = { ...base, labor, contract: p.contract, capital: p.capital };
  if (rights.tier !== 1) return rollup;
  const f = p.forecast;
  const pnl = { ...rollup, income, expenses, profit: money(income - actual) };
  if (!f) return pnl;
  const gross = f.revenue - f.direct;
  const ebitda = gross - f.operating;
  return { ...pnl, forecast: f, ebitda: money(ebitda), grossMargin: percentage(gross, f.revenue),
    netMargin: percentage(ebitda - f.depreciation - f.interest - f.tax, f.revenue) };
}

export function projectHealth(p: StoredProject, finance?: Financials, overdueTasks = 0) {
  const today = businessDate();
  const late = p.status !== "Completed" && p.status !== "Archived" &&
    (overdueTasks || (p.end && p.end < today) || p.milestones.some(m => !m.done && m.due && m.due < today));
  const dueSoon = p.milestones.some(m => !m.done && m.due && Date.parse(m.due) - Date.parse(today) <= 604800000);
  const schedule: Health = late ? "Red" : p.status === "On Hold" || dueSoon ? "Amber" : p.end ? "Green" : "Unrated";
  const scope: Health = p.blockers?.some(b => b.escalated && !b.resolved) ? "Red" :
    p.blockers?.some(b => !b.resolved) || p.decisions?.some(d => d.kind === "change" && d.state === "Pending")
      ? "Amber" : p.baseline ? "Green" : "Unrated";
  if (!finance) return { schedule, scope };
  const budget: Health = !finance.budget || finance.otherCurrencies.length ? "Unrated" :
    finance.actual > finance.budget ? "Red" : finance.burn! >= 90 || finance.burn! > projectProgress(p) + 10 ? "Amber" : "Green";
  return { schedule, scope, budget };
}
