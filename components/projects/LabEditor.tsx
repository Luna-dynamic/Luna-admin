"use client";
import {useEffect,useState} from 'react';
import {FileCode2, Plus, History, Eye, UploadCloud, Save} from 'lucide-react';
import {request} from './ProjectForms';
import {starter,validFile,type Files,type LabInfo,type Entry} from '@/lib/labs';
import {labFrame} from '@/lib/labFrame';

const button="rounded-md px-3 py-2 flex items-center justify-center gap-1.5 hover:bg-slate-700 text-sm";
export function LabEditor({id,info}:{id:string;info:LabInfo}){
  const api='/lab?id='+id, back='/dashboard/projects/'+id;
  const [files,set]=useState<Files>(starter), [name,select]=useState('Index.html');
  const [base,version]=useState(info.latest), [live,published]=useState(info.release);
  const [message,status]=useState(''),[dirty,change]=useState(false),[busy,lock]=useState(false);
  const [ready,loaded]=useState(!info.latest),[history,list]=useState<Entry[]|null>(null);
  const [preview,show]=useState(''),[filter,search]=useState('');
  const [saved,baseline]=useState<Files>({});
  const changed=Object.keys({...saved,...files}).filter(n=>saved[n]!==files[n]);
  useEffect(()=>{
    if(info.latest) request(api+'&key=code&v='+info.latest).then(r=>{set(r.data);baseline(r.data);loaded(true)}).catch(e=>status(e.message));
  },[api,info.latest]);
  useEffect(()=>{
    function guard(e:BeforeUnloadEvent){if(dirty){e.preventDefault();e.returnValue=true}}
    window.addEventListener('beforeunload',guard);
    return ()=>window.removeEventListener('beforeunload',guard);
  },[dirty]);
  function update(next:Files){change(true);set(next);status('Unsaved changes')}
  function add(){
    const n=prompt('File name, including extension (for example modules/Blade.html or Tools.gs)')?.trim();
    if(!n)return;
    if(!validFile.test(n)||n.includes('..')||Object.hasOwn(files,n))return status('Choose a new .html, .gs, .js, .css, .svg, .json or .txt file.');
    update({...files,[n]:''});select(n);search('');
  }
  async function action(fn:()=>Promise<void>){
    if(busy)return;
    lock(true);status('');
    try{await fn()}catch(e){status((e as Error).message)}finally{lock(false)}
  }
  function save(publish:boolean){
    if(!changed.length && (!publish || base===live)){
      status(publish?'No changes to publish. Your files match live v'+live+'.':'No changes to save.');
      return;
    }
    const summary=changed.length?changed.slice(0,3).join(', ')+(changed.length>3?' +'+(changed.length-3)+' more':''):'Publish draft v'+base;
    const title=prompt(publish?'Describe this release':'Draft description',base?summary.slice(0,120):'Initial lab');
    if(!title?.trim())return;
    void action(async()=>{
      if(publish) await labFrame(files,{},'preview');
      const r=await request(api,{key:'code',base,title:title.trim(),publish,data:files});
      version(r.version);baseline(files);change(false);
      if(publish){
        published(r.version);
        if(typeof BroadcastChannel==='function'){
          const channel=new BroadcastChannel('project-lab-'+id);
          channel.postMessage(r.version);channel.close();
        }
      }
      status((publish?'Published · v':'Draft only · v')+r.version+' · '+summary);
    });
  }
  return <>
    <div className="bg-slate-950 text-white flex flex-wrap items-center gap-1 px-4 py-2">
      <div className="mr-auto min-w-0"><a href={back} className="text-xs text-sky-300 hover:underline">← {info.name}</a>
        <h1 className="font-semibold">Lab settings · {base?'v'+base:'New lab'} {live?' / live v'+live:''}</h1></div>
      <fieldset disabled={!ready||busy} className="flex flex-wrap gap-1">
        <button className={button} onClick={add}><Plus size={16}/>New file</button>
        <button className={button} onClick={()=>action(async()=>list(await request(api+'&key=code&history')))}><History size={16}/>Versions</button>
        <button className={button} onClick={()=>action(async()=>show(await labFrame(files,{},'preview')))}><Eye size={16}/>Preview</button>
        <button className={button} onClick={()=>save(false)}><Save size={16}/>Save draft</button>
        <button className={button+' bg-blue-600 font-semibold'} onClick={()=>save(true)}><UploadCloud size={16}/>Save &amp; publish</button>
      </fieldset>
      {live>0&&<a className={button} href={back+'/lab'}>Open lab ↗</a>}
    </div>
    <div className="flex flex-1 min-h-0">
      <aside className="w-[32%] max-w-72 flex flex-col border-r bg-white">
        <div className="p-3 space-y-2"><b>Files · {Object.keys(files).length}</b>
        <input value={filter} onChange={e=>search(e.target.value)} placeholder="Filter files" className="w-full rounded border px-2 py-1.5"/></div>
        <div className="overflow-auto flex-1">{Object.keys(files).sort().filter(n=>n.toLowerCase().includes(filter.toLowerCase())).map(n=>
          <button key={n} title={n} className={'w-full text-left px-3 py-1.5 flex gap-2 items-center text-xs break-all '+(name===n?'bg-blue-100 text-blue-900 font-semibold':'hover:bg-slate-100')} onClick={()=>select(n)}><FileCode2 size={15} className="shrink-0"/>{n}{ready&&changed.includes(n)&&<span className="text-blue-700" aria-label="Changed">●</span>}</button>)}</div>
        <div className="border-t p-3 text-xs space-y-2 text-slate-600">
          <label className="cursor-pointer block text-blue-700">Import lab JSON<input className="hidden" disabled={busy||!ready} type="file" accept=".json" onChange={e=>{
            const f=e.target.files?.[0];if(!f)return;
            void action(async()=>{const obj=JSON.parse(await f.text());
              if(!obj?.['Index.html']||Object.values(obj).some(x=>typeof x!=='string'))throw Error('Expected a lab source bundle.');
              if(dirty&&!confirm('Replace unsaved edits?'))return;
              update(obj);select('Index.html');search('')});
          }}/></label>
          <button onClick={()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(files)],{type:'application/json'}));a.download='lab-source.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}}>Export source</button>
        </div>
      </aside>
      <section className="flex-1 min-w-0 flex flex-col">
        <div className="px-4 py-2 border-b bg-white flex flex-wrap gap-2"><b className="mr-auto">{name}</b><span role="status" className="text-blue-800">{busy?'Working…':message||(!ready?'Loading…':'')}</span></div>
        <textarea key={name} disabled={!ready||busy} aria-label={'Source for '+name} value={files[name]??''} spellCheck={false} autoCapitalize="off" wrap="off" onChange={e=>update({...files,[name]:e.target.value})} className="min-h-0 flex-1 w-full resize-none bg-[#101a2c] p-4 font-mono text-[13px] leading-6 text-sky-50 outline-none"/>
        <div className="p-2 text-xs text-slate-600">Index.html opens first. Use {String("<?!= include('File'); ?>")} to include files. Scripts and .gs run inside the isolated browser lab. Use Lab.state and Lab.save(data) for team storage. Google services are unavailable.</div>
      </section>
    </div>
    {history&&<aside className="absolute right-0 inset-y-0 max-w-full w-96 bg-white shadow-2xl p-5 overflow-auto">
      <button className="float-right" onClick={()=>list(null)}>Close</button><h2 className="font-bold text-lg mb-3">Code versions</h2>
      <p>Opening an older version loads it into the editor. Publish it to restore it as a new release.</p>
      {history.map(h=><button key={h.version} className="block w-full text-left border-b py-3 hover:bg-blue-50" onClick={()=>action(async()=>{
        if(dirty&&!confirm('Replace unsaved edits?'))return;
        const r=await request(api+'&key=code&v='+h.version);update(r.data);select('Index.html');list(null);status('Editing a copy of v'+h.version)
      })}><b>v{h.version} · {h.published?'Published':'Draft'}</b><p>{h.title}</p><small>{h.author} · {new Date(h.at).toLocaleString()}</small></button>)}
    </aside>}
    {preview&&<div className="absolute inset-0 flex flex-col bg-white"><button className="bg-blue-800 text-white p-2" onClick={()=>show('')}>Close preview · changes here are temporary</button><iframe title="Lab preview" sandbox="allow-scripts allow-downloads allow-modals" className="flex-1 w-full" srcDoc={preview}/></div>}
  </>
}
