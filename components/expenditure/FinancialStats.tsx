import type { FinancialSummary } from "@/types/expenditure";

export default function FinancialStats({ summary }: { summary: FinancialSummary }) {
  const cards = [
    ["Approved and paid income", summary.totalIncome, "text-green-700"],
    ["Approved and paid expenses", summary.totalExpenditure, "text-red-700"],
    ["Net balance", summary.balance, summary.balance < 0 ? "text-red-700" : "text-slate-900"],
    ["Pending expenses", summary.pendingExpenditure, "text-orange-700"],
  ] as const;
  return <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
    {cards.map(([title, value, color]) => <div key={title} className="bg-white border rounded-xl p-4">
      <p className="text-sm text-slate-600">{title}</p>
      <p className={"font-semibold text-lg mt-2 break-words " + color}>{summary.currency} {value.toLocaleString()}</p>
    </div>)}
  </section>;
}
