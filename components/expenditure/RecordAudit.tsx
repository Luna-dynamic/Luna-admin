import type { FinancialRecord } from "@/types/expenditure";

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi", day: "2-digit", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function stamp(value?: string | Date) {
  if (!value || Number.isNaN(new Date(value).getTime())) return "Time unavailable";
  return time.format(new Date(value)) + " EAT";
}

export default function RecordAudit({ record }: { record: FinancialRecord }) {
  const created = record.creatorName || record.submittedBy?.name || "Unknown";
  const reviewer = record.reviewerName || record.approvedBy?.name;
  const reviewTime = record.reviewedAt || record.dateApproved;
  return <div className="mt-2 text-xs text-slate-600 space-y-1 leading-5">
    <p><span className="font-medium">Created by {created}</span> ? {stamp(record.createdAt || record.dateSubmitted)}</p>
    {record.dateSubmitted && record.createdAt && new Date(record.dateSubmitted).getTime() !== new Date(record.createdAt).getTime() &&
      <p>Submitted {stamp(record.dateSubmitted)}</p>}
    {(reviewer || reviewTime) && <p><span className="font-medium">{record.status === "rejected" ? "Rejected" : "Approved"} by {reviewer || "Unknown"}</span> ? {stamp(reviewTime)}</p>}
    {record.paymentReference && <p>Payment reference {record.paymentReference}</p>}
    {record.datePaid && <p>Paid{record.paidByName && " by " + record.paidByName} ? {stamp(record.datePaid)}</p>}
  </div>;
}
