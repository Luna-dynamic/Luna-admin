"use client";
import { useAuth } from "@/context/AuthContext";
import { deleteFinancialRecord } from "@/lib/expenditure";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function DocumentGenerator({ kind, id, recordId, project }: { kind: "invoice" | "claim"; id?: string; recordId?: string; project?: string }) {
  const { user } = useAuth();
  const invoice = kind === "invoice";
  const title = invoice ? "Generate Invoice" : "Expense Claim";
  const base = "/dashboard/expenditure";
  const params = new URLSearchParams();
  if (id) params.set("id", id);
  if (project) params.set("project", project);
  const linkStyle = "flex items-center gap-2 px-3 py-2 rounded-lg text-gray-700 hover:bg-gray-100";

  return (
    <div className="space-y-4">
      {!project && <nav aria-label="Finance" className="flex flex-wrap gap-2">
        <Link href={base} className={linkStyle}>
          <ArrowLeft size={20} /> Back to Expense Dashboard
        </Link>
        <Link href={base + "/expenses"} className={linkStyle}>Expenses</Link>
        <Link href={base + (invoice ? "/claims" : "/invoices")} className={linkStyle}>
          {invoice ? "Claims" : "Invoices"}
        </Link>
      </nav>}
      <div className="flex justify-between items-center gap-3">
        <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
        {recordId && !user?.access && user?.role === "super_admin" && <button className="text-red-700" onClick={async () => {
          if (!confirm("Permanently delete this financial record?")) return;
          try { await deleteFinancialRecord(recordId); window.location.assign(base); }
          catch { alert("Unable to delete this record."); }
        }}>Delete record</button>}
      </div>
      <iframe
        src={(invoice ? "/invoice-generator/index.html" : "/expense-claim/index.html") + "?" + params.toString()}
        title={title}
        className="w-full rounded-xl border border-gray-200 bg-white"
        style={{ height: "calc(100vh - 200px)", minHeight: 480 }}
      />
    </div>
  );
}
