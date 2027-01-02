"use client";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FlaskConical, Settings2, Plus } from 'lucide-react';
import {request} from './ProjectForms';
import type {LabInfo} from '@/lib/labs';

export function LabGate({id,name}:{id:string;name:string}) {
  const [info,set]=useState<LabInfo>();
  const [error,failed]=useState('');
  useEffect(()=>{
    let active=true;
    function refresh(){
      if(document.hidden)return;
      request('/lab?id='+id).then(result=>{if(active){set(result);failed('')}})
        .catch(e=>{if(active)failed(e.status===403?'hidden':'Lab unavailable. Refresh to retry.')});
    }
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>{active=false;window.removeEventListener('focus',refresh)};
  },[id]);
  const url='/dashboard/projects/'+id+'/lab';
  if(error==='hidden')return null;
  return <div className="basis-full flex flex-wrap items-center justify-end gap-3 border-t border-blue-100 pt-3">
    {!info?<span className="text-sm text-slate-500">{error||'Checking lab…'}</span>:
    info.release?<><Link href={url} className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800">
      <FlaskConical size={18} className="shrink-0"/>Open {name} Lab</Link>
      <Link className="flex items-center gap-1 text-sm text-slate-600 hover:underline" href={url+'?edit=1'} title={name+' lab settings'}><Settings2 size={15}/>Lab settings · Edit code</Link></>:
      <><span className="text-sm text-slate-600">{info.latest?'Lab draft awaiting publication.':'There is no lab for this project.'}</span>
      <Link className="flex items-center gap-1 rounded-lg bg-blue-700 px-4 py-2 text-sm text-white" href={url+'?edit=1'}><Plus size={16}/>{info.latest?'Continue lab setup':'Create lab'}</Link></>}
  </div>
}
