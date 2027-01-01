"use client";

import { useState } from "react";
import { businessDate } from "@/lib/projects";
import { type Actions } from "./ProjectGovernance";
import { field, mainButton, panel, dates } from "./ProjectForms";
import { money, percent } from "./PortfolioMetrics";
import ProjectFinance from "./ProjectFinance";

const fields = {
  revenue: "Projected revenue", direct: "Direct costs", operating: "Operating costs",
  depreciation: "Depreciation and amortization", interest: "Interest", tax: "Tax",
};

export function Ledger({ data, busy, send }: Actions) {
  const { project: p, rights, ledger } = data;
  const f = p.financials!;
  const currency = f.currency;
  const amount = (v: number) => money(v, currency);
  const [kind, setKind] = useState("OpEx");
  const metrics = [
    ["Budget", amount(f.budget)], ["Actual spend", amount(f.actual)], ["Burn rate", percent(f.burn)],
    ["Timeline elapsed", percent(f.timeline)], ["CapEx", amount(f.capex)], ["OpEx", amount(f.opex)],
    ["Purchase orders", amount(f.commitments)], ["Remaining", amount(f.budget - f.actual)],
  ];
  if (f.labor !== undefined) metrics.push(["Labor", amount(f.labor)]);
  if (f.contract !== undefined) metrics.push(["Signed contract", amount(f.contract)]);
  if (f.capital !== undefined) metrics.push(["Approved capital", amount(f.capital)]);
  if (f.income !== undefined) metrics.push(["Recognized income", amount(f.income)], ["Project P&L", amount(f.profit!)]);
  if (f.forecast) metrics.push(["Forecast gross margin", percent(f.grossMargin)], ["Forecast net margin", percent(f.netMargin)],
    ["Forecast EBITDA impact", amount(f.ebitda!)]);
  return <div className="space-y-4">
    <section className={panel + " space-y-4"}>
      <h2 className="font-semibold text-lg">Financial ledger</h2>
      <dl className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {metrics.map(([key, value]) => <div key={key}><dt className="text-sm text-slate-600">{key}</dt>
          <dd className="font-semibold text-lg">{value}</dd></div>)}
      </dl>
      {f.otherCurrencies.length > 0 && <p className="text-red-800">Excluded transactions in {f.otherCurrencies.join(", ")}. Totals use {currency || "the project currency"}.</p>}
      <p className="text-sm text-slate-600">Actual spend includes approved and paid expenses plus separate ledger costs. Quotes and purchase orders are commitments. Record each cost once.</p>
      {rights.canRequest && currency && <details className="space-y-4">
        <summary className="font-semibold cursor-pointer text-blue-700">Record a cost, quote or purchase order</summary>
        <form className="grid sm:grid-cols-2 gap-3" onSubmit={async e => {
          e.preventDefault();
          const form = e.currentTarget;
          const input = Object.fromEntries(new FormData(form));
          if (!input.milestone) delete input.milestone;
          if (await send({ action: "ledger", ...input, amount: Number(input.amount) })) form.reset();
        }}>
          <label>Milestone<select className={field} name="milestone">
            <option value="">Project-wide</option>
            {p.milestones.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select></label>
          <label>Type<select name="kind" className={field} value={kind} onChange={e => setKind(e.target.value)}>
            {["CapEx", "OpEx", "Quote", "PO", ...(rights.executive ? ["Labor"] : [])].map(k => <option key={k}>{k}</option>)}
          </select></label>
          <label>Date<input name="date" type="date" className={field} required defaultValue={businessDate()}/></label>
          <label>Description<input name="title" className={field} minLength={3} maxLength={500} required/></label>
          <label>Amount in {currency}<input name="amount" className={field} type="number" min="0.01" step="0.01" required/></label>
          {["PO", "Quote"].includes(kind) && <label>Vendor<input name="vendor" className={field} maxLength={150} required/></label>}
          <button className={mainButton} disabled={busy}>Record entry</button>
        </form>
      </details>}
      {rights.executive && rights.canRequest && currency && <details className="space-y-3">
        <summary className="cursor-pointer font-semibold text-blue-700">Update margin forecast</summary>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => {
          e.preventDefault();
          const inputs = Object.entries(Object.fromEntries(new FormData(e.currentTarget))).map(([key, v]) => [key, Number(v)]);
          void send({ action: "forecast", ...Object.fromEntries(inputs) });
        }}>
          {Object.entries(fields).map(([key, name]) => <label key={key}>{name} ({currency})
            <input name={key} required className={field} type="number" min="0" step="0.01" defaultValue={f.forecast?.[key as keyof typeof fields]}/>
          </label>)}
          <button className={mainButton} disabled={busy}>Save forecast</button>
        </form>
      </details>}
      {ledger.slice().reverse().map(row => <div className="flex flex-wrap justify-between items-center gap-2 border-t pt-3" key={row.id}>
        <p>{row.title} <span className="text-slate-600 text-sm">{[row.kind, p.milestones.find(m => m.id === row.milestone)?.title, row.vendor, row.department, dates(row.date)].filter(Boolean).join(" · ")}</span></p>
        <b>{amount(row.amount)}</b>
      </div>)}
    </section>
    {rights.rawFinance && <ProjectFinance project={p}/>}
  </div>;
}
