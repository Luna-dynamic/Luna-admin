"use client";

import { useEffect, useState } from "react";

type Recipient = { id: string; name: string; position: string; project: string };

export default function AssignRecord({ id, status }: { id: string; status?: string }) {
  const [people, setPeople] = useState<Recipient[]>();
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const editable = status === "draft" || status === "pending";
  useEffect(() => {
    if (!editable) return;
    const controller = new AbortController();
    fetch("/api/workspace/assignments?id=" + id, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message);
        setPeople(data.people);
        const index = data.people.findIndex((p: Recipient) => p.id === data.assignedTo && p.project === data.project);
        setSelected(index < 0 ? "" : String(index));
      }).catch(error => { if (!controller.signal.aborted) setMessage(error.message); });
    return () => controller.abort();
  }, [id, editable]);

  if (!editable) return null;
  return (
    <section className="p-4 bg-white border border-gray-200 rounded-xl space-y-2">
      <h2 className="font-semibold">Assign to Finance & Accounts</h2>
      {people?.length === 0 && <p className="text-sm text-gray-600">No active finance assignments match this record.</p>}
      {!!people?.length && <form className="flex flex-wrap items-center gap-3" onSubmit={async e => {
        e.preventDefault();
        const person = people[Number(selected)];
        if (!person || saving) return;
        setSaving(true);
        try {
          const response = await fetch("/api/workspace/assignments", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ record: id, to: person.id, project: person.project }),
          });
          const data = await response.json();
          setMessage(data.message);
          if (response.ok && person.project) {
            const matching = people.filter(p => p.project === person.project);
            setPeople(matching);
            setSelected(String(matching.indexOf(person)));
          }
        } catch { setMessage("Unable to assign the record. Please retry."); }
        finally { setSaving(false); }
      }}>
        <select aria-label="Finance staff member" required value={selected} onChange={e => setSelected(e.target.value)}
          className="border rounded-lg p-2 min-w-0 max-w-full">
          <option value="">Select staff member</option>
          {people.map((p, index) => <option key={p.id + p.project} value={index}>{p.name} - {p.position}{p.project && " / " + p.project}</option>)}
        </select>
        <button disabled={saving || !selected} className="px-4 py-2 rounded-lg bg-orange-600 text-white disabled:opacity-50">
          {saving ? "Saving..." : "Assign record"}
        </button>
      </form>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  );
}
