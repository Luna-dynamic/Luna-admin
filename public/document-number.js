async function assignDocumentNumber(kind, documentData) {
  try {
    const response = await fetch("/api/document-numbers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id: documentData.id, date: documentData.date }),
    });
    if (!response.ok) throw new Error();
    const { number } = await response.json();
    if (!number) throw new Error();
    documentData.number = number;
  } catch {
    throw new Error("Could not assign a number. Check the document date, connection and login, then retry.");
  }
}
