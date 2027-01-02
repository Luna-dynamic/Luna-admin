// Runs only inside the opaque-origin frame, alongside the editable project files.
const tables = Lab.state.tables || {};
const Utilities = { getUuid: () => crypto.randomUUID() };
const PropertiesService = { getScriptProperties: () => ({getProperty: ()=>'true'}) };
const Session = { getActiveUser: () => ({getEmail: ()=>'Project member'}) };
function audit_(){}
function dbReadAll(name){return tables[name] || []}
function dbFind(name,key,value){return dbReadAll(name).filter(row=>row[key]===value)}
function dbReplaceWhere(name,key,value,items){
  tables[name]=dbReadAll(name).filter(row=>row[key]!==value).concat(items);
}
function dbAppend(name,items){tables[name]=dbReadAll(name).concat(items)}
function dbUpsert(name,row){
  const key=SCHEMA[name][0];
  dbReplaceWhere(name,key,row[key],[row]);
}
function workSnapshot(){
  const model=APP.model;
  if(!model) throw Error('Model is not ready.');
  return {...Lab.state, values:model.snapshot().values, stations:model.stations,
    modelVersion:model.modelVersion, tables};
}
let previous='';
function capture(manual=false){
  const state=workSnapshot(), next=JSON.stringify(state);
  if(manual || previous!==next) Lab.save(state,manual);
  previous=next;
}
async function adminServer(name,args=[]){
  if(name==='telemetryStatus') return {units:[],packetCount:0,keyConfigured:false,
    endpointNote:'No live device connected. Import measurements in Experimental Testing.'};
  if(name==='telemetryRecent'||name==='api_listProjects')return [];
  if(name==='api_exportBOQToSheet')return {sheetName:'Current design',rows:args[1].length};
  if(!['api_getConfig','api_saveAirfoil','api_listAirfoils','api_getPriceLibrary','api_setComponentPrice',
    'api_importPriceCsv','api_saveBOQ','api_importExperimentalCsv','api_listExperimentalData'].includes(name))
    throw Error('This Google service is unavailable. Use the project toolbar.');
  const result=window[name](...args);
  if(!result.ok) throw Error(result.error);
  return result.data;
}
function connectWind(){
  server=adminServer;
  saveCurrent=()=>capture(true);
  APP.panels.settings.after=()=>{};
  window.addEventListener('DOMContentLoaded',()=>{
    if(!APP.model) return;
    APP.revision='design';
    if(Lab.state.values){
      const result=APP.model.restore(Lab.state);
      if(Lab.state.stations) APP.model.stations=Lab.state.stations;
      APP.model.touchStations();
      if(result.errors.length || result.warnings.length)
        toast([...result.errors,...result.warnings].join(' '),'warn',12000);
      evaluate(()=>go('dashboard'));
    }
    previous=JSON.stringify(workSnapshot());
    Lab.save(workSnapshot(),false,true);
    setInterval(()=>capture(),800);
    window.addEventListener('change',()=>setTimeout(()=>capture(),0));
  });
}
