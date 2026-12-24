import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function DocumentGenerator({ kind }: { kind: "invoice" | "claim" }) {
  const invoice = kind === "invoice";
  const title = invoice ? "Generate Invoice" : "Expense Claim";
  const base = "/dashboard/expenditure";
  const linkStyle = "flex items-center gap-2 px-3 py-2 rounded-lg text-gray-700 hover:bg-gray-100";

  return (
    <div className="space-y-4">
      <nav aria-label="Finance" className="flex flex-wrap gap-2">
        <Link href={base} className={linkStyle}>
          <ArrowLeft size={20} /> Back to Expense Dashboard
        </Link>
        <Link href={base + "/expenses"} className={linkStyle}>Expenses</Link>
        <Link href={base + (invoice ? "/claims" : "/invoices")} className={linkStyle}>
          {invoice ? "Claims" : "Invoices"}
        </Link>
      </nav>
      <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
      <iframe
        src={invoice ? "/invoice-generator/index.html" : "/expense-claim/index.html"}
        title={title}
        className="w-full rounded-xl border border-gray-200 bg-white"
        style={{ height: "calc(100vh - 200px)", minHeight: 480 }}
      />
    </div>
  );
}
