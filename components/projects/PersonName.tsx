"use client";

import { useState } from "react";

type Props = { id?:string; name:string; large?:boolean };

export function PersonPhoto({id,name,large}:Props) {
  const [missing,setMissing]=useState("");
  const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();
  return <span aria-hidden="true" className={"relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-blue-50 font-semibold text-blue-800 ring-1 ring-inset ring-blue-900/5 "+(large?"size-10 text-sm":"size-7 text-[11px]")}>
    {initials}
    {id && /^[a-f0-9]{24}$/i.test(id) && missing!==id &&
      <img key={id} src={"/api/user/photo?id="+id} alt="" width={large?40:28} height={large?40:28}
        loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onError={()=>setMissing(id)}/>}
  </span>;
}

export function PersonName({id,name,large}:Props){
  return <span className="inline-flex max-w-full min-w-0 items-center gap-2 align-middle">
    <PersonPhoto id={id} name={name} large={large}/>
    <span className="min-w-0 break-words">{name}</span>
  </span>;
}
