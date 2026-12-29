"use client";

import { useState } from "react";
import { departments } from "@/lib/access";

export function departmentOptions(names: string[]) {
  const unique = new Map<string, string>();
  for (const value of [...names, ...Object.keys(departments)]) {
    const name = value?.trim();
    if (name && !unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}

export default function DepartmentPicker({ names, initial, onChange }: {
  names: string[]; initial: string; onChange?: (name: string) => void;
}) {
  const [choice, setChoice] = useState(initial.trim() ? "name:" + initial.trim() : "");
  const [custom, setCustom] = useState("");
  const other = choice === "other";
  const field = "mt-1 block w-full rounded-lg border border-blue-300 bg-white p-2.5 text-sm font-normal text-blue-950";
  return <div className="space-y-2">
    <label className="block font-medium">Department
      <select className={field} required value={choice} onChange={e => {
        const next = e.target.value;
        setChoice(next);
        onChange?.(next === "other" ? custom.trim() : next.slice(5));
      }}>
        <option value="" disabled>Choose a department</option>
        {departmentOptions([initial, ...names]).map(name =>
          <option key={name} value={"name:" + name}>{name}</option>)}
        <option value="other">Other</option>
      </select>
    </label>
    {other ? <label className="block font-medium">Department name
      <input autoFocus required className={field} name="department" minLength={2} maxLength={100}
        pattern=".*\S.*\S.*" title="Enter at least two non-space characters" placeholder="Type the department name"
        value={custom} onChange={e => { setCustom(e.target.value); onChange?.(e.target.value.trim()); }}/>
    </label> : <input type="hidden" name="department" value={choice.slice(5)}/>}
  </div>;
}
