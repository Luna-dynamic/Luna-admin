import type { Member, Milestone } from "./projects";

export type ImportRow=Pick<Milestone,"title"|"category"|"priority"|"start"|"due"|"weight"|"checklist"|"acceptance"|"lead"|"hiddenSections"> & {dependencies?:number[]};
export function shift(date:string, days:number){
  return new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
}

export function blueprint(rows:Milestone[]):ImportRow[]{
  return rows.map(({title,category,priority,start,due,weight,checklist,acceptance,hiddenSections,dependsOn})=>({
    title,category,priority,start,due,weight,checklist,acceptance,hiddenSections,
    dependencies:dependsOn?.map(id=>rows.findIndex(m=>m.id===id)).filter(i=>i>=0)
  }));
}

export function parseSheet(text:string,people:Member[]):ImportRow[]{
  if(!text.trim())return [];
  const sep=text.split("\n")[0].includes("\t")?"\t":",";
  const rows:string[][]=[];
  let row:string[]=[],value="",quoted=false;
  const src=text.replace(/\r\n?/g,"\n")+"\n";
  for(let i=0;i<src.length;i++){
    const c=src[i];
    if(c==='"'){
      if(quoted && src[i+1]==='"'){value+='"';i++;}
      else quoted=!quoted;
    }else if(!quoted && (c===sep || c==="\n")){
      row.push(value.trim());value="";
      if(c==="\n"){if(row.some(Boolean))rows.push(row);row=[];}
    }else value+=c;
  }
  if(quoted)throw Error("Close the quotation marks in the spreadsheet.");
  const header=rows[0]?.map(k=>k.toLowerCase().replace(/[ _]/g,""));
  const names=header?.includes("title") && header.includes("duedate") ? header:undefined;
  if(names)rows.shift();
  if(rows.length>250)throw Error("Import at most 250 milestones.");
  return rows.map((cells,i)=>{
    const get=(k:string,n:number)=>cells[names?names.indexOf(k):n]||"";
    const title=get("title",0),category=get("phase",1),owner=get("owner",3),weight=Number(get("weight",4).replace(/%$/,"")||1);
    const raw=get("duedate",2);
    const due=/^\d{5}$/.test(raw)?shift("1899-12-30",Number(raw)):raw;
    const error=(msg:string)=>Error("Row "+(i+1+(names?1:0))+" · "+msg);
    if(!title || title.length>200 || category.length>64)throw error("Check the title and phase.");
    if(!/^\d{4}-\d\d-\d\d$/.test(due)||!Number.isFinite(Date.parse(due))||shift(due,0)!==due)throw error("Use YYYY-MM-DD for the due date.");
    if(!Number.isInteger(weight)||weight<1||weight>10000)throw error("Use a whole weight from 1 to 10000.");
    const matches=people.filter(p=>p.name.trim().toLowerCase()===owner.toLowerCase());
    if(owner && matches.length!==1)throw error("Choose a unique project member name or leave Owner blank.");
    return {title,category,due,weight,lead:owner?matches[0].positionId:""};
  });
}

export async function spreadsheet(file:File){
  if(file.size>2_000_000)throw Error("Choose a file under 2 MB.");
  if(!/\.xlsx$/i.test(file.name))return file.text();
  const {unzipSync,strFromU8}=await import("fflate");
  let bytes=0;
  const parts=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>{
    if(!/^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/.test(entry.name))return false;
    bytes+=entry.originalSize;
    if(bytes>4000000)throw Error("Use a smaller workbook.");
    return true;
  }});
  const xml=(key:string)=>{
    const src=strFromU8(parts[key]||new Uint8Array());
    if(/<!DOCTYPE/i.test(src))throw Error("Unsupported workbook.");
    return new DOMParser().parseFromString(src,"application/xml");
  };
  const strings=Array.from(xml("xl/sharedStrings.xml").querySelectorAll("si"),s=>s.textContent||"");
  const rows=Array.from(xml("xl/worksheets/sheet1.xml").querySelectorAll("row"));
  if(!rows.length)throw Error("Use the first worksheet or paste the cells.");
  return rows.map(row=>{
    const cells=Array(5).fill("");
    for(const cell of row.querySelectorAll("c")){
      const ref=cell.getAttribute("r")||"";
      if(!/^[A-E]\d+$/.test(ref))continue;
      const raw=cell.querySelector("v")?.textContent||"";
      const val=cell.getAttribute("t")==="s"?strings[Number(raw)]||"":cell.querySelector("is")?.textContent||raw;
      cells[ref.charCodeAt(0)-65]=val;
    }
    return cells.map(v=>'"'+v.replace(/"/g,'""')+'"').join("\t");
  }).join("\n");
}
