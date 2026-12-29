"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardCheck, ChevronRight } from "lucide-react";

type Inbox = {
  reviews: { title: string; context: string; action: string; href: string }[];
  recent: { title: string; action: string; at: string }[];
};

export default function ReviewInbox({ system, refresh }: { system: boolean; refresh: number }) {
  const [inbox, setInbox] = useState<Inbox>();
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch(system ? "/api/system/overrides?inbox=1" : "/api/notifications/reviews",
          { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) { setInbox(result); setError(false); }
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { loading = false; }
    }
    void load();
    window.addEventListener("focus", load);
    const timer = window.setInterval(load, 60000);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", load); };
  }, [system, refresh]);
  const reviews = inbox?.reviews || [];
  const recent = inbox?.recent || [];
  return <section className="mb-6 overflow-hidden rounded-xl border border-blue-200 bg-white text-slate-900" aria-label="Approvals and reviews">
    <h2 className="flex items-center gap-2 bg-blue-50 px-4 py-3 font-semibold text-blue-950">
      <ClipboardCheck size={20}/> Awaiting your review
      {inbox && <span className="rounded-full bg-blue-800 px-2 text-sm text-white">{reviews.length}</span>}
    </h2>
    {error ? <p role="alert" className="p-4 text-sm text-red-800">Could not refresh reviews. Use the refresh button to try again.</p> :
      !inbox ? <p className="p-4 text-sm">Checking pending requests...</p> :
      !reviews.length && <p className="p-4 text-sm text-slate-600">No pending reviews for this access level.</p>}
    {reviews.slice(0, expanded ? reviews.length : 5).map((row, i) =>
      <Link key={row.href + i} href={row.href} className="flex items-center justify-between gap-3 border-t px-4 py-3 hover:bg-blue-50">
        <span className="min-w-0 break-words"><span className="block font-semibold">{row.title}</span>
          <span className="text-sm text-slate-600">{row.context} · {row.action}</span></span>
        <span className="inline-flex items-center gap-1 text-sm font-semibold text-blue-800">Review <ChevronRight size={16}/></span>
      </Link>)}
    {reviews.length > 5 && <button className="px-4 py-3 text-sm font-semibold text-blue-800" onClick={() => setExpanded(!expanded)}>
      {expanded ? "Show fewer" : "Show all " + reviews.length + " reviews"}</button>}
    {!!recent.length && <details className="border-t p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Your recent decisions</summary>
      {recent.map((item, i) => <p className="mt-3 break-words" key={i}>{item.title} · {item.action}
        <span className="block text-xs text-slate-600">{new Date(item.at).toLocaleString()}</span></p>)}
    </details>}
  </section>;
}
