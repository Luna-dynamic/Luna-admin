import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { roleLabels } from "@/lib/access";
import type { User } from "@/lib/types";

type Props = { target: User; actorId: string; isSuper: boolean; close: () => void; refresh: () => void };

export function AccountDetails({ target, actorId, isSuper, close, refresh }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const own = actorId === target._id;
  const rows = [
    ["Staff number", target.pfNumber || "Awaiting allocation"],
    ["System role", roleLabels[target.role]],
    ["Account", target.isActive ? "Active" : "Inactive"],
    ["Email verification", target.isEmailVerified ? "Verified" : "Pending"],
    ["Profile", target.profileComplete ? "Complete" : "Incomplete"],
    ["Two-step sign-in", target.multifactorAuthentication ? "On" : "Off"],
    ["Last sign-in", target.lastLogin ? new Date(target.lastLogin).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" }) : "Never"],
  ];

  async function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/users/" + target._id + "/sessions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: target.sessionVersion, password: data.get("password"), reason: data.get("reason") }),
      });
      const result = await response.json();
      setMessage(result.message);
      if (response.ok) { setDone(true); refresh(); }
    } catch { setMessage("Could not revoke sessions. Refresh the account before retrying."); }
    finally { setBusy(false); form.reset(); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-w-md bg-white max-h-[92dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{target.name}</DialogTitle>
        <p className="text-sm text-slate-600 break-all">{target.email}</p>
      </DialogHeader>
      <dl className="text-sm divide-y">
        {rows.map(([key, value]) => <div className="flex items-center justify-between gap-3 py-2" key={key}>
          <dt className="text-slate-500">{key}</dt><dd className="text-right font-medium">{value}</dd>
        </div>)}
      </dl>
      <section className="space-y-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
        <h3 className="font-semibold">Company access</h3>
        {target.companyPositions?.map((position, index) => <p key={index}>
          {position.title} · {position.department} · {position.active ? "Active" : "Outside active dates"}
        </p>)}
        {target.positionProtected && !target.companyPositions?.length && <p>Appointment awaiting approval.</p>}
        {target.projectAccessOnly && <p>Project access has been shared with this account.</p>}
        {target.registrationPending && <>
          <p>Awaiting a first company position.</p>
          <Link className="inline-flex rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white"
            href={"/dashboard/organization?tab=Registrations&holder=" + target._id}>
            Manage assignment
          </Link>
        </>}
        {!target.profileComplete && target.isActive && target.isEmailVerified &&
          <p>The account holder must complete their personal profile before opening the workspace or projects.</p>}
      </section>
      <div className="flex flex-wrap gap-3 text-sm font-medium text-orange-700">
        <Link href={"/dashboard/logs?account=" + target._id}>Account activity</Link>
        {own && <Link href="/profile">My profile</Link>}
      </div>
      {message && <p role="status" className="text-sm rounded-lg p-3 bg-orange-50">{message}</p>}
      {!done && !own && isSuper && target.role !== "super_admin" && <details className="border-t pt-3">
        <summary className="font-semibold text-sm cursor-pointer text-red-700">Revoke all sessions</summary>
        <form className="mt-3 space-y-3 text-sm" onSubmit={revoke}>
          <p>This signs the user out on every device and invalidates outstanding sign-in codes and password reset links.</p>
          <label className="block">Reason<input required name="reason" minLength={3} maxLength={500} className="block w-full border rounded-lg mt-1 p-2"/></label>
          <label className="block">Your current password<input required type="password" autoComplete="current-password" name="password" className="block w-full border rounded-lg mt-1 p-2"/></label>
          <button disabled={busy} className="bg-red-700 text-white font-medium rounded-lg px-4 py-2">{busy ? "Revoking…" : "Confirm revocation"}</button>
        </form>
      </details>}
    </DialogContent>
  </Dialog>;
}
