"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, FileText, Receipt, TrendingDown, TrendingUp } from "lucide-react";
import { type Project } from "@/lib/projects";
import { type FinancialRecord } from "@/types/expenditure";
import ExpenseTable from "@/components/expenditure/ExpenseTable";
import ExpenseForm from "@/components/expenditure/ExpenseForm";
import DocumentGenerator from "@/app/dashboard/expenditure/DocumentGenerator";
import { createFinancialRecord, getFinancialRecords } from "@/lib/expenditure";
import { prepareAttachments, validateFiles } from "@/lib/attachments";
import { panel, plainButton } from "./ProjectForms";

const actions = [
  { id: "invoice", name: "Generate Invoice", icon: FileText, color: "bg-orange-600" },
  { id: "claim", name: "Expense Claim", icon: Receipt, color: "bg-blue-600" },
  { id: "income", name: "Add Income", icon: TrendingUp, color: "bg-green-600" },
  { id: "expenditure", name: "Add Expense", icon: TrendingDown, color: "bg-orange-500" },
] as const;
type Action = typeof actions[number]["id"];

export default function ProjectFinance({ project }: { project: Project }) {
  const [records, setRecords] = useState<FinancialRecord[]>();
  const [action, setAction] = useState<Action>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const open = !["Completed", "Archived"].includes(project.status);
  const load = () => getFinancialRecords({ project: project.id }).then(setRecords)
    .catch(error => setMessage(error.message));
  useEffect(() => { void load(); }, [project.id]);
  function back() {
    setMessage("");
    setAction(undefined);
    void load();
  }
  async function submit(data: Partial<FinancialRecord>, files: File[]) {
    if (busy) return;
    setBusy(true);
    try {
      const validation = validateFiles(files, true);
      if (files.length && !validation.valid) throw new Error(validation.errors.join(" "));
      const attachments = files.length ? await prepareAttachments(files, true) : [];
      await createFinancialRecord({ ...data, project: project.id, attachments });
      back();
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className={panel + " space-y-5"}>
    {message && <p role="alert" className="text-red-700">{message}</p>}
    {action ? <>
      <button type="button" className={plainButton} disabled={busy} onClick={back}><ArrowLeft size={16}/>Back to project expenditure</button>
      {action === "invoice" || action === "claim" ?
        <DocumentGenerator kind={action} project={project.id}/> :
        <ExpenseForm projectFiles type={action} onSubmit={submit} onCancel={back} isSubmitting={busy}/>}
    </> : <>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 className="font-semibold text-lg">Project expenditure & income</h2>
        {open && <div className="flex flex-wrap gap-2">
          {actions.map(({ id, icon: Icon, name, color }) => <button key={id} onClick={() => setAction(id)}
            className={color + " rounded-lg px-3 py-2 inline-flex gap-2 items-center text-white text-sm font-medium hover:brightness-95"}>
            <Icon size={16}/>{name}
          </button>)}
        </div>}
      </div>
      {!open && <p className="text-sm text-slate-600">This project is closed to new financial entries.</p>}
      {records ? <ExpenseTable records={records} showType/> : <p>Loading project records...</p>}
    </>}
  </section>;
}
