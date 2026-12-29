"use client";

import { useEffect, useState } from "react";
import { Camera, ArrowLeft, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { roleLabels } from "@/lib/access";
import type { PersonalIssue } from "@/lib/membershipDocuments";
import { documentLabels, documentTypes, type CardTemplate } from "@/lib/membershipTemplates";
import BusinessCard from "@/components/BusinessCard";
import type { CardPosition } from "@/lib/businessCard";
import Link from "next/link";

type Profile = {
  name: string; phone: string; email: string; dateOfBirth: string; country: string; city: string;
  postalCode: string; idKind: string; avatar: string; profileComplete: boolean; pfNumber: string;
  multifactorAuthentication: boolean;
  issues: PersonalIssue[]; cardTemplate: CardTemplate;
  cardPositions: CardPosition[];
  role: keyof typeof roleLabels;
};
const field = "mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm w-full focus:outline-2 focus:outline-orange-500";
const primary = "bg-orange-600 hover:bg-orange-700 rounded-lg font-semibold text-white px-5 py-3 disabled:opacity-50";

export default function ProfilePage() {
  const { logout } = useAuth();
  const [profile, setProfile] = useState<Profile>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    fetch("/api/user/profile", { cache: "no-store" }).then(async response => {
      if (response.status === 401) return window.location.replace("/auth?auth=login");
      if (!response.ok) throw new Error();
      setProfile((await response.json()).user);
    }).catch(() => setMessage("Unable to load your profile. Refresh to try again."));
  }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  async function save(form: HTMLFormElement) {
    setBusy(true);
    try {
      const response = await fetch("/api/user/profile", { method: "PUT", body: new FormData(form) });
      const result = await response.json();
      if (response.ok) window.location.assign("/dashboard");
      else setMessage(result.message);
    } catch { setMessage("Unable to save your profile. Please retry."); }
    finally { setBusy(false); }
  }
  return (
    <main className="min-h-screen bg-slate-50 py-8 px-4 text-slate-900">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex justify-between items-center">
          {profile?.profileComplete ? <Link href="/dashboard" className="flex gap-2 items-center"><ArrowLeft size={18}/> Dashboard</Link> :
            <span className="font-bold text-orange-700">LUNA ADMIN</span>}
          <button className="text-sm flex items-center gap-2" onClick={logout}><LogOut size={16}/> Sign out on all devices</button>
        </div>
        {message && <p role="status" className="bg-orange-50 rounded-lg p-3">{message}</p>}
        {profile && <section id="membership-documents" className="rounded-2xl border border-blue-100 bg-white p-5 space-y-3">
          <h2 className="font-semibold text-blue-950">Membership documents</h2>
          {profile.issues.map(issue => <div key={issue.key} className="space-y-2 text-sm">
            <p className="font-medium">{issue.title || profile.cardPositions.find(p => p.id === issue.position)?.title || "Issued documents"}
              {issue.date && " \u00b7 " + new Date(issue.date).toLocaleDateString("en-GB")}</p>
            <div className="flex flex-wrap gap-3 text-blue-800">
              {documentTypes.map(type => issue[type] && <a key={type} className="underline"
                href={"/api/user/membership-documents?document=" + type + "&issue=" + encodeURIComponent(issue.key)}>
                Download {documentLabels[type].toLowerCase()}</a>)}
            </div>
          </div>)}
          {!profile.issues.length && <p className="text-sm text-slate-600">No originals have been issued yet. Contact HR for official copies.</p>}
          {profile.profileComplete && profile.cardPositions.map(position => {
            const missing = documentTypes.filter(type => !profile.issues.some(issue => issue.position === position.id && issue[type]));
            return missing.length > 0 && <div key={position.id} className="rounded-lg bg-slate-50 p-3 text-sm">
              <p className="font-medium">{position.title}</p>
              <p className="mb-2 text-slate-600">Preview only. HR has not issued these documents for this position.</p>
              <div className="flex flex-wrap gap-3">
                {missing.map(type => <a key={type} target="_blank" rel="noreferrer" className="text-blue-800 underline"
                  href={"/api/user/membership-documents?document=" + type + "&preview=" + encodeURIComponent(position.id)}>
                  Preview {documentLabels[type].toLowerCase()}</a>)}
              </div>
            </div>;
          })}
          {profile.profileComplete ? <BusinessCard name={profile.name} phone={profile.phone} positions={profile.cardPositions} template={profile.cardTemplate}/> :
            <p className="text-sm text-slate-600">Complete your profile below to access previews and your business card.</p>}
        </section>}
        {profile && <form onSubmit={e => { e.preventDefault(); void save(e.currentTarget); }} className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 sm:p-8 space-y-6">
          <div>
            <h1 className="text-2xl font-bold">{profile.profileComplete ? "My profile" : "Complete your profile"}</h1>
            <p className="text-sm text-slate-500 mt-1">{profile.email} / {roleLabels[profile.role]} / {profile.pfNumber}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {preview || profile.profileComplete && profile.avatar ?
              <img src={preview || profile.avatar} alt="Profile photo" className="w-20 h-20 rounded-full object-cover"/> :
              <div className="rounded-full bg-orange-50 text-orange-700 w-20 h-20 flex items-center justify-center"><Camera size={28}/></div>}
            <label className="font-medium text-sm">Profile photo
              <input name="photo" type="file" className="block text-sm mt-2 max-w-full" required={!profile.profileComplete} accept="image/jpeg,image/png"
                onChange={e => setPreview(e.target.files?.[0] ? URL.createObjectURL(e.target.files[0]) : "")}/>
              <span className="text-xs text-slate-500">JPEG or PNG, up to 2 MB</span>
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-4 text-sm font-medium">
            <label>Full name<input required className={field} name="name" defaultValue={profile.name} minLength={2} maxLength={50}/></label>
            <label>Phone number<input required className={field} name="phone" type="tel" defaultValue={profile.phone} placeholder="+254..." pattern="\+?[0-9]{7,15}"/></label>
            <label>Date of birth<input required className={field} type="date" name="dateOfBirth" defaultValue={profile.dateOfBirth} max={new Date().toISOString().slice(0, 10)}/></label>
            <label>Country<input required className={field} name="country" defaultValue={profile.country} maxLength={80}/></label>
            <label>City or town<input required className={field} name="city" defaultValue={profile.city} maxLength={80}/></label>
            <label>Postal code<input required className={field} name="postalCode" defaultValue={profile.postalCode} maxLength={16}/></label>
            <label>Identity document<select className={field} required name="idKind" defaultValue={profile.idKind || ""}>
              <option value="">Select document</option><option>Kenyan ID</option><option>Passport</option>
            </select></label>
            <label>Document number<input name="idNumber" className={field} required={!profile.profileComplete} maxLength={20} autoComplete="off"
              placeholder={profile.profileComplete ? "Leave blank to keep current number" : "ID or passport number"}/></label>
          </div>
          <button className={primary} disabled={busy}>{busy ? "Saving..." : "Save and continue"}</button>
        </form>}
        {profile?.profileComplete && <details className="bg-white rounded-xl border p-5">
          <summary className="font-semibold cursor-pointer">Two-step sign-in · {profile.multifactorAuthentication ? "On" : "Off"}</summary>
          <form className="space-y-3 mt-3" onSubmit={async e => {
            e.preventDefault();
            const password = new FormData(e.currentTarget).get("password");
            setBusy(true);
            try {
              const response = await fetch("/api/user/security", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password, enabled: !profile.multifactorAuthentication }),
              });
              if (response.ok) window.location.replace("/auth?auth=login");
              else setMessage((await response.json()).message);
            } catch { setMessage("Could not update your security settings. Please retry."); }
            finally { setBusy(false); }
          }}>
            <p className="text-sm text-slate-600">Receive a one-time code at {profile.email} when you sign in. Changing this setting signs you out on all devices.</p>
            <label>Current password<input name="password" type="password" autoComplete="current-password" className={field} required/></label>
            <button className={primary} disabled={busy}>{profile.multifactorAuthentication ? "Turn off" : "Turn on"} two-step sign-in</button>
          </form>
        </details>}
        {profile?.profileComplete && <details className="bg-white rounded-xl border p-5">
          <summary className="font-semibold cursor-pointer"><ShieldCheck className="inline mr-2" size={18}/>Change password</summary>
          <form className="space-y-3 mt-3" onSubmit={async e => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            const response = await fetch("/api/auth/password/change", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
            if (response.ok) window.location.replace("/auth?auth=login");
            else setMessage((await response.json()).message);
          }}>
            <label>Current password<input name="currentPassword" type="password" className={field} required/></label>
            <label>New password<input name="newPassword" type="password" className={field} required minLength={12} placeholder="At least 12 characters"/></label>
            <button className={primary}>Change password</button>
          </form>
        </details>}
      </div>
    </main>
  );
}
