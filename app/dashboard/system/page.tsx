"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw, ShieldCheck, UserPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";

type Summary = {
  counts: Record<string, number>;
  failures: number;
  structure: boolean;
  twoStep: boolean;
  recent: { _id: string; performedBy?: { name: string }; createdAt: string; action: string; status: string; entity: string; metadata?: { reason?: string } }[];
};

const cards = [
  ["total", "All accounts"], ["active", "Active accounts"], ["inactive", "Inactive accounts"],
  ["unverified", "Unverified emails"], ["incomplete", "Incomplete profiles"], ["privileged", "Administrators"],
] as const;

export default function SystemOverview() {
  const { user } = useAuth();
  const [data, setData] = useState<Summary>();
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch("/api/system", { cache: "no-store" });
      if (response.status === 401) return window.location.replace("/auth?auth=login");
      if (!response.ok) throw new Error();
      setData(await response.json());
    } catch {
      setMessage("Could not load account activity. Refresh to retry.");
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, []);
  return <main className="max-w-6xl mx-auto text-slate-900 space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">System overview</h1>
        <p className="text-slate-600 mt-1">{user?.role === "super_admin" ? "Super Admin" : "Admin"} · {user?.name}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {user?.role === "super_admin" && <Link href="/dashboard/system/overrides"
          className="inline-flex items-center gap-2 border border-blue-200 text-blue-900 rounded-lg bg-white px-4 py-2">
          <ShieldCheck size={16}/> Approval overrides
        </Link>}
        <Link href="/dashboard/system/policies" className="inline-flex items-center gap-2 border rounded-lg bg-white px-4 py-2">
          <ShieldCheck size={16}/> Signup policies
        </Link>
        <Link href="/dashboard/system/email-templates" className="inline-flex items-center gap-2 border rounded-lg bg-white px-4 py-2">
          Email templates
        </Link>
        <Link href="/dashboard/system/membership-documents" className="inline-flex items-center gap-2 border rounded-lg bg-white px-4 py-2">
          Membership documents and business cards
        </Link>
        <button disabled={loading} onClick={load} className="inline-flex items-center gap-2 border rounded-lg bg-white px-4 py-2">
          <RefreshCw size={16}/> Refresh
        </button>
        {data?.structure && <Link href="/dashboard/organization?tab=Registrations" className="inline-flex items-center gap-2 border rounded-lg bg-white px-4 py-2">
          Registration approvals
        </Link>}
        <Link href="/dashboard/users/new" className="inline-flex items-center gap-2 rounded-lg bg-orange-700 px-4 py-2 text-white">
          <UserPlus size={16}/> Create user
        </Link>
      </div>
    </header>
    {message && <p className="bg-red-50 text-red-800 rounded-lg p-4" role="alert">{message}</p>}
    {!data && loading && <p role="status">Loading system activity…</p>}
    {data && <>
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {cards.map(([key, name]) => <Link key={key} className="bg-white rounded-xl border p-4 hover:border-orange-500"
          href={"/dashboard/users" + (key === "total" ? "" : "?state=" + key)}>
          <div className="flex items-center justify-between gap-2 text-sm text-slate-600">{name}<ArrowRight size={16} className="shrink-0"/></div>
          <p className="mt-2 text-3xl font-bold">{data.counts?.[key] ?? 0}</p>
        </Link>)}
      </section>
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="bg-white p-5 rounded-xl border space-y-4">
          <h2 className="font-semibold text-lg flex items-center gap-2"><ShieldCheck size={20}/>Account security</h2>
          {user?.role === "super_admin" && <Link href="/dashboard/mail?accounts=1" className="flex items-center justify-between gap-3 py-3 border-b">
            Luna Mail accounts <ArrowRight size={16}/>
          </Link>}
          <Link href="/profile" className="flex items-center justify-between gap-3 py-3 border-b">
            Your two-step sign-in <span className={data.twoStep ? "text-green-700" : "text-orange-700"}>{data.twoStep ? "On" : "Turn on"}</span>
          </Link>
          <Link href="/dashboard/users?state=withoutTwoStep" className="flex items-center justify-between gap-3 py-3 border-b">
            Active admins without two-step sign-in <strong>{data.counts?.withoutTwoStep ?? 0}</strong>
          </Link>
          <Link href="/dashboard/logs?failed=true" className="flex items-center justify-between gap-3 py-3 border-b">
            Failed sign-ins in the last 7 days <strong>{data.failures}</strong>
          </Link>
          <Link href="/dashboard/organization" className="flex items-center justify-between gap-3 py-3">
            Company structure <span>{data.structure ? "Active" : "Pending setup"}</span>
          </Link>
        </section>
        <section className="bg-white p-5 rounded-xl border">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold text-lg">Recent activity</h2>
            <Link className="text-sm text-orange-700 font-medium" href="/dashboard/logs">Activity logs</Link>
          </div>
          {!data.recent.length && <p className="text-slate-500">No activity recorded yet.</p>}
          {data.recent.map(log => <div className="py-3 border-t text-sm" key={log._id}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-medium capitalize">{log.action} · {log.entity}{log.status === "failed" && <span className="text-red-700"> · Failed</span>}</span>
              <time className="text-xs text-slate-500">{new Date(log.createdAt).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "short", timeStyle: "short" })}</time>
            </div>
            <p className="text-slate-600 break-words">{log.performedBy?.name || "Former account"}{log.metadata?.reason && " · " + log.metadata.reason}</p>
          </div>)}
        </section>
      </div>
    </>}
  </main>;
}
