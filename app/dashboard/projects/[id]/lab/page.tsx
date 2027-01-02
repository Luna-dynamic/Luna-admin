"use client";
import { Suspense, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import {request} from '@/components/projects/ProjectForms';
import {LabEditor} from '@/components/projects/LabEditor';
import {LabDesk} from '@/components/projects/LabDesk';
import type {LabInfo} from '@/lib/labs';

function Workspace(){
  const {id}=useParams<{id:string}>(), edit=useSearchParams().has('edit');
  const [info,set]=useState<LabInfo>();
  const [message,error]=useState('Opening project lab…');
  useEffect(()=>{request('/lab?id='+id+'&list').then(set).catch(e=>error(e.message))},[id]);
  const back='/dashboard/projects/'+id;
  if(!info || (!edit && !info.release)) return <div className="p-6">{info?'No published lab yet.':message} <a href={back} className="underline">Back to project</a></div>;
  return <div className="fixed inset-0 z-[200] flex flex-col bg-slate-50 text-slate-900 text-sm">
    {edit?<LabEditor id={id} info={info}/>:<LabDesk id={id} info={info}/>}
  </div>
}
export default function Page(){return <Suspense><Workspace/></Suspense>}
