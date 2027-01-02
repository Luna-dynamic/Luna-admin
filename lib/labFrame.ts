import {validateFiles,type Files} from './labs';

function inline(js:string) {
  return '<script>'+js.replace(/<\/script/gi,'<\\/script')+'</script>';
}
async function resource(name:string) {
  const r=await fetch('/lab-runtime/'+name);
  if(!r.ok) throw Error('Cannot load '+name);
  return r.text();
}
// Only return a document for a sandboxed iframe. Never insert this HTML into the dashboard.
export async function labFrame(files:Files,state:unknown,channel:string) {
  validateFiles(files);
  const wind=!!files['engineering/Model.html'] && !!files['Scripts.html'];
  const [three,chart,bridge]=wind?await Promise.all(['three.min.js','chart.min.js','wind.js'].map(resource)):['','',''];
  function render(name:string,parents:string[]=[]):string {
    if(!Object.hasOwn(files,name)) name+='.html';
    if(parents.includes(name) || parents.length>24) throw Error('Recursive include: '+name);
    let source=files[name];
    if(source===undefined) throw Error('Missing file: '+name);
    if(/\.(js|gs)$/i.test(name)) return inline(source);
    if(name.endsWith('.css')) return '<style>'+source+'</style>';
    if(wind && name==='modules/Project.html') source=source
      .replace(/'<div class="grid g2">'\s*\+ '<div class="card"><h3>Database[\s\S]*?(?=\+ '<div class="card"><h3>Model state)/,
        "'<div class=\"grid g2\"><div class=\"card\"><h3>Project files</h3><p>Use the toolbar above the lab to save, view team files and restore previous versions. Prices and measurements are saved with this design.</p></div>' ")
      .replace('Write to database spreadsheet','Attach to design')
      .replace('BOQ written to sheet','BOQ attached to');
    if(wind && name==='modules/Twin.html') source=source.replace('<button id="tw-genkey">Generate endpoint key','<button disabled id="tw-genkey">No live device connection');
    if(wind && name==='modules/Experimental.html') source=source.replace(/This workspace needs the database [^<]+/,'Data is saved with this design.');
    return source.replace(/<\?!=\s*include\(['"]([^'"]+)['"]\);?\s*\?>/g,
      (_,child)=>render(child,[...parents,name]));
  }
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob:; worker-src blob:; form-action 'none'; base-uri 'none'";
  const setup=inline('window.Lab={state:'+JSON.stringify(state)+',save(data,manual=false,initial=false){parent.postMessage({channel:'+JSON.stringify(channel)+',data,manual,initial},"*")}};');
  const scripts=Object.entries(files).filter(([name])=>name.endsWith('.gs') && !Object.values(files).some(s=>s.includes("include('"+name+"')") || s.includes('include("'+name+'")'))).map(([,s])=>inline(s)).join('');
  let body=render('Index.html').replace(/<!doctype html>/i,'').replace(/<base[^>]*>/gi,'');
  body=body.replace('<?!= JSON.stringify(config) ?>',wind?'getConfig()':'{}')
    .replace(/<script src="https:\/\/cdnjs.cloudflare.com\/ajax\/libs\/three.js\/r128\/three.min.js"><\/script>/,()=>inline(three))
    .replace(/<script src="https:\/\/cdnjs.cloudflare.com\/ajax\/libs\/Chart.js\/4.4.1\/chart.umd.min.js"><\/script>/,()=>inline(chart));
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+
    setup+scripts+inline(bridge)+body+(wind?inline('connectWind()'):'');
}
