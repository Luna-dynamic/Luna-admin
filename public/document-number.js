async function financeDocument(kind, id, documentData) {
  const project = new URLSearchParams(location.search).get("project");
  const url = "/api/finance-documents?kind=" + kind + (id ? "&id=" + encodeURIComponent(id) : "") +
    (project ? "&project=" + encodeURIComponent(project) : "");
  const response = await fetch(url, documentData ? {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, document: documentData, project }),
  } : { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Could not access the document.");
  return result;
}

function financeAudit(row) {
  const stamp = value => value ? new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" }) + " EAT" : "";
  const creator = "Created by " + (row.creatorName || "Unknown") + " " + stamp(row.createdAt);
  if (!row.reviewerName && !row.reviewedAt) return creator;
  return creator + " / " + (row.status === "rejected" ? "Rejected" : "Approved") +
    " by " + (row.reviewerName || "Unknown") + " " + stamp(row.reviewedAt);
}
