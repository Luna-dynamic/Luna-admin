"use client";
import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,FolderOpen,History,Save,Copy,Plus,Settings2} from 'lucide-react';
import {request} from './ProjectForms';
import type {LabInfo,Entry} from '@/lib/labs';
import {labFrame} from '@/lib/labFrame';

const btn='inline-flex gap-1.5 items-center rounded-md px-2 py-1.5 hover:bg-slate-700';
type Work={key:string;title:string;base:number;release:number;data:Record<string,unknown>};
function blank(release:number):Work{return {key:'',base:0,title:'Untitled design',data:{},release}}
export function LabDesk({id,info}:{id:string;info:LabInfo}){
  const back='/dashboard/projects/'+id, api='/lab?id='+id;
  const frame=useRef<HTMLIFrameElement>(null), token=useRef('');
  const work=useRef(blank(info.release)), dirty=useRef(false), writing=useRef(false), blocked=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const [src,display]=useState(''), [title,label]=useState(work.current.title);
  const [status,tell]=useState('Loading…'),[busy,lock]=useState(false);
  const [works,list]=useState<Entry[]|null>(null), [versions,history]=useState(false);
  const [release,latest]=useState(info.release);
  const [active,current]=useState(info.release);
  const [revision,setRevision]=useState(0);
  const pinned=useRef(false), lastAttempt=useRef(0);

  function schedule(){
    clearTimeout(timer.current);
    dirty.current=true;
    if(!blocked.current){tell('Unsaved changes');timer.current=setTimeout(()=>void save(),2400)}
  }
  async function save(copy=false){
    if(writing.current || !token.current)return;
    const w=work.current;
    if(copy){
      const name=prompt('Name the new copy',w.title+' (copy)')?.trim();
      if(!name)return;
      w.title=name.slice(0,120);label(w.title);w.key='';w.base=0;setRevision(0);
    }
    if(!w.key) w.key=crypto.randomUUID();
    clearTimeout(timer.current);
    writing.current=true;lock(true);dirty.current=false;tell('Saving…');
    try{
      const entry:Entry=await request(api,{...w,title:w.title.trim()||'Untitled design'});
      w.base=entry.version;blocked.current=false;setRevision(w.base);
      tell('Saved · v'+w.base);
      if(dirty.current)schedule();
    }catch(e){
      blocked.current=true;dirty.current=true;
      tell((e as Error).message);
    }finally{writing.current=false;lock(false)}
  }

  async function open(entry?:Entry,copy=false,original=false,upgrade=false){
    if(writing.current)return;
    if(dirty.current && !upgrade && !confirm('Leave without saving your latest changes?'))return;
    if(upgrade && dirty.current){tell('Save your changes before switching versions.');return}
    const old=token.current;
    if(!upgrade)token.current='';
    clearTimeout(timer.current);lock(true);tell('Opening…');
    try{
      const w=upgrade?{...work.current,release}:blank(release);
      if(entry){
        const r=await request(api+'&key='+entry.key+'&v='+entry.version);
        w.data=r.data;w.title=entry.title;
        if(original)w.release=entry.release;
        if(copy)w.title=(entry.title+' · copy').slice(0,120);
        else{w.key=entry.key;w.base=entry.version}
      }
      const code=await request(api+'&key=code&v='+w.release);
      const channel=crypto.randomUUID();
      if(upgrade) w.data=work.current.data;
      const html=await labFrame(code.data,w.data,channel);
      // Keep listening to the old frame during the download. Never discard edits made in flight.
      if(upgrade && (dirty.current || writing.current || blocked.current || work.current.data!==w.data)){
        tell('New lab available. Waiting for your changes to save.');
        lastAttempt.current=0;
        return;
      }
      pinned.current=original;
      token.current=channel;work.current=w;dirty.current=false;blocked.current=false;
      current(w.release);label(w.title);setRevision(w.base);display(html);list(null);
      tell(upgrade?'Updated to lab v'+w.release:w.base?'Saved · v'+w.base:copy?'Version opened as a new copy':'Autosave on');
    }catch(e){token.current=old;tell((e as Error).message)}
    finally{lock(false)}
  }

  useEffect(()=>{
    function receive(e:MessageEvent){
      if(!token.current || e.source!==frame.current?.contentWindow || e.origin!=='null' || e.data?.channel!==token.current)return;
      const {data,initial,manual}=e.data;
      if(!data || typeof data!=='object' || Array.isArray(data))return;
      try{
        const json=JSON.stringify(data);
        if(json.length>3500000)throw Error();
        work.current.data=JSON.parse(json);
      }catch{blocked.current=true;dirty.current=true;tell('Cannot save this data. Use a JSON object under 3.5 MB.');return}
      if(initial)return;
      schedule();
      if(manual && !blocked.current)void save();
    }
    function leave(e:BeforeUnloadEvent){if(dirty.current||writing.current){e.preventDefault();e.returnValue=true}}
    function hide(){if(document.hidden&&dirty.current&&!blocked.current)void save()}
    window.addEventListener('message',receive);
    window.addEventListener('beforeunload',leave);
    document.addEventListener('visibilitychange',hide);
    void open();
    let checking=false;
    async function refresh(){
      if(document.hidden||checking)return;
      checking=true;
      try{const r=await request(api);latest(v=>Math.max(v,r.release))}
      catch{/* A later poll will retry without interrupting the current design. */}
      finally{checking=false}
    }
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('project-lab-'+id):null;
    if(channel)channel.onmessage=refresh;
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    const poll=setInterval(refresh,15000);
    return ()=>{channel?.close();document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh);
      clearInterval(poll);clearTimeout(timer.current);window.removeEventListener('message',receive);
      window.removeEventListener('beforeunload',leave);document.removeEventListener('visibilitychange',hide)};
  },[id]);

  useEffect(()=>{
    if(!src || busy || works || pinned.current || active>=release || lastAttempt.current===release)return;
    const timer=setTimeout(()=>{
      if(dirty.current || writing.current || blocked.current)return;
      lastAttempt.current=release;
      void open(undefined,false,false,true);
    },1100);
    return ()=>clearTimeout(timer);
  },[release,active,busy,src,works,revision]);

  async function browse(past:boolean){
    try{
      const r=await request(api+(past?'&key='+work.current.key+'&history':'&list'));
      history(past);list(past?r:r.works);
      if(!past)latest(r.release);
    }catch(e){tell((e as Error).message)}
  }
  return <>
    <header className="bg-slate-950 text-white px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
      <a href={back} className={btn} title={info.name}><ArrowLeft size={15}/><span className="truncate max-w-44">{info.name}</span></a>
      <input aria-label="Design name" maxLength={120} disabled={!src||busy} className="bg-slate-800 px-2 py-1.5 rounded border border-slate-600 w-44 text-sm" value={title} onFocus={e=>e.target.select()} onChange={e=>{work.current.title=e.target.value;label(e.target.value);schedule()}}/>
      <fieldset disabled={busy} className="flex gap-1 flex-wrap">
        <button className={btn} onClick={()=>open()}><Plus size={14}/>New</button>
        <button className={btn} onClick={()=>browse(false)}><FolderOpen size={15}/>Team files</button>
        <button className={btn+' bg-blue-600'} disabled={!src} onClick={()=>save()}><Save size={14}/>Save</button>
        <button className={btn} disabled={!src} onClick={()=>save(true)}><Copy size={14}/>Save copy</button>
        <button className={btn+' disabled:opacity-50'} disabled={!revision} onClick={()=>browse(true)}><History size={15}/>History</button>
      </fieldset>
      <span role="status" className={'mr-auto '+(blocked.current?'text-amber-300':'text-sky-200')}>{status}</span>
      {release!==active&&<button className="text-amber-200 underline" onClick={()=>open(undefined,false,false,true)}>Switch to lab v{release}</button>}
      <a className={btn} href={back+'/lab?edit=1'}><Settings2 size={15}/>Lab v{active} settings</a>
    </header>
    {src&&<iframe ref={frame} title={info.name+' lab'} sandbox="allow-scripts allow-downloads allow-modals" referrerPolicy="no-referrer" className={'w-full min-h-0 flex-1 border-0 '+(busy&&!writing.current?'pointer-events-none':'')} srcDoc={src}/>}
    {works&&<div className="absolute inset-0 bg-slate-900/40 flex justify-end" onClick={()=>list(null)}>
      <aside onClick={e=>e.stopPropagation()} className="w-full max-w-lg bg-white p-5 overflow-auto shadow-xl">
        <button className="float-right text-blue-700" onClick={()=>list(null)}>Close</button>
        <h2 className="font-semibold text-xl">{versions?'Design history':'Team files'}</h2>
        <p className="text-slate-500 my-3">{versions?'Previous revisions open as copies so the original stays intact.':'Open a shared design to continue editing it, or make your own copy.'}</p>
        {!works.length&&<p>No files saved yet.</p>}
        {works.map(w=><section key={w.key+w.version} className="border-t py-4">
          <b>{w.title} · v{w.version}</b><p className="text-xs mt-1 text-slate-500">{w.author} · {new Date(w.at).toLocaleString()} · Lab v{w.release}</p>
          <div className="flex gap-4 mt-3 text-blue-700">
            {!versions&&<button onClick={()=>open(w)}>Open</button>}
            <button onClick={()=>open(w,true)}>Open as copy</button>
            {w.release!==release&&<button onClick={()=>open(w,true,true)}>Copy with original lab</button>}
          </div></section>)}
      </aside></div>}
  </>
}
