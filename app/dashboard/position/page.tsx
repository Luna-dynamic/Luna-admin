"use client";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { ArrowRight, LogOut, UserRound } from "lucide-react";
import { panel, plainButton } from "@/components/projects/ProjectForms";

export default function PositionPage() {
  const { user, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const access = user?.access;
  if (!user) return <p>Checking your account…</p>;

  async function select(id: string) {
    setBusy(true);
    try {
      const result = await fetch("/api/auth/position", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (!result.ok) throw new Error((await result.json()).message);
      window.location.replace("/dashboard");
    } catch (error) {
      setMessage((error as Error).message);
      setBusy(false);
    }
  }

  const selected = access?.choices.find(c => c.id === access.selected);
  return <main className="max-w-lg mx-auto pt-10">
    <section className={panel + " space-y-5"}>
      <div className="flex items-center gap-3">
        {user.avatar ? <img alt="" className="w-12 h-12 rounded-full object-cover" src={user.avatar}/> : <UserRound size={32}/>}
        <div><p className="font-semibold">{user.name}</p><p className="text-sm text-slate-500">{user.email}</p></div>
      </div>
      <h1 className="text-2xl font-bold">{access?.mode === "waiting" ? "Awaiting a position" :
        access?.mode === "special" ? selected?.label : "Choose your access level"}</h1>
      {access?.mode === "waiting" && <>
        <p>Your email is verified. A company supervisor can now assign your position.</p>
        <div className="flex flex-wrap gap-2">
          <a href="/profile" className={plainButton}>{user.profileComplete ? "My profile" : "Complete your profile"}</a>
          <button className={plainButton} onClick={() => window.location.replace("/dashboard")}>Check assignment</button>
        </div>
      </>}
      {access?.projectRole && <a href="/dashboard/projects" className={plainButton}>Open Projects</a>}
      {access?.mode === "special" && !access.projectRole && <p>You’re signed in. This position currently has sign-in access only.</p>}
      {access && access.choices.length > 1 && <div className="space-y-2">
        {access.choices.map(choice => <button key={choice.id} disabled={busy} onClick={() => select(choice.id)}
          className={plainButton + " w-full justify-between text-left " + (choice.id === selected?.id ? "border-orange-500" : "")}>
          {choice.label}<ArrowRight size={17} className="shrink-0"/>
        </button>)}
      </div>}
      {message && <p role="alert" className="text-red-700">{message}</p>}
      <button className="text-sm flex items-center gap-2 text-slate-600" onClick={logout}><LogOut size={16}/>Sign out</button>
    </section>
  </main>;
}
