async function financeDocument(kind, id, documentData) {
  const url = "/api/finance-documents?kind=" + kind + (id ? "&id=" + encodeURIComponent(id) : "");
  const response = await fetch(url, documentData ? {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, document: documentData }),
  } : { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Could not access the document.");
  return result;
}
