import { businessDate, type Milestone, type ProjectDetail } from "./projects";
import { milestoneCosts, workSummary } from "./milestonePlanning";

type Cell = string | number;
export type Report = { title: string; tables: { name: string; rows: Cell[][] }[] };

export function milestoneReport(data: ProjectDetail, rows: Milestone[], status: (m: Milestone) => string): Report {
  const { project:p, rights } = data;
  const allowed = rows.filter(m => !data.workstreams || data.workstreams.includes(m.id));
  const names = new Map(allowed.map(m => [m.id,m.title]));
  const person = (key?:string) => key && data.people.find(a => a.positionId === key)?.name || "Management";
  const tables: Report["tables"] = [
    { name: "Milestones", rows: [["Milestone","Lead","Start","Due","Status","Weight","Work %","Signed by"],
      ...allowed.map(m => [m.title,person(m.lead),m.start || "",m.due,status(m) + (!m.done && m.due && m.due<businessDate() ? " - Overdue" : ""),m.weight || 1,
        m.done ? 100 : workSummary(data,m).work.progress ?? "",m.signedBy || ""])] },
    { name: "Tasks", rows: [["Milestone","Task","Assignee","Due","Status","Hours","Weight","Technical","Management"],
      ...data.tasks.filter(t => names.has(t.milestoneId || "")).map(t => [names.get(t.milestoneId!)!,t.title,t.assignedTo.name,
        t.dueDate?.slice(0,10) || "", t.confirmed ? "Confirmed" : t.correction && t.status === "in_progress" ? "Changes requested" :
        t.status === "completed" ? t.technicalApproval ? "Management review" : "Technical review" : t.status.replace("_"," "),
        t.hours || "",t.weight || 1,t.technicalApproval || "",t.confirmed || ""])] },
    { name: "Risks and issues", rows: [["Milestone","Type","Severity","Description","Owner","Due","Response","Resolution"],
      ...data.blockers.filter(b => names.has(b.milestone || "")).map(b => [names.get(b.milestone!)!, b.kind || "Issue", b.severity || "",
        b.title,person(b.owner),b.due || "",b.mitigation || "",b.resolved || "Open"])] },
    { name: "Deliverables", rows: [["Milestone","Section","Deliverable","Version","Submitted by","Submitted","Review"],
      ...allowed.flatMap(m => data.spaces?.find(s => s.milestone === m.id)?.sections.flatMap(s =>
        s.fields.filter(f => f.kind === "Deliverable").map(f => {
          const v = f.versions?.at(-1);
          return [m.title,s.name,f.label,f.versions?.length || 0,v?.author || "",v?.at.slice(0,10) || "",
            !v ? "Not submitted" : !v.review ? "Pending" : v.review.approved ? "Approved" : "Returned"];
        })) || [])] },
  ];
  if (rights.finance && p.budgetCurrency) tables.push({ name: "Budget", rows: [
    ["Milestone","Currency","Allocation","Linked ledger costs","Purchase orders","Balance"],
    ...allowed.map(m => {
      const c = milestoneCosts(m,data.ledger);
      return [m.title,p.budgetCurrency!,m.allocation || 0,c.spent,c.committed,c.balance];
    })] });
  return { title: p.name + " | Milestones | " + businessDate(), tables: tables.filter(t => t.rows.length>1) };
}

const escapeXml = (value:string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"")
  .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

export async function excelBytes(report: Report) {
  const { zipSync, strToU8 } = await import("fflate");
  const files: Record<string,Uint8Array> = {};
  const add = (path:string,xml:string) => { files[path] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+xml); };
  const root = "http://schemas.openxmlformats.org";
  const ns = root+"/spreadsheetml/2006/main";
  const rel = root+"/officeDocument/2006/relationships";
  const links = (s:string) => '<Relationships xmlns="'+root+'/package/2006/relationships">'+s+'</Relationships>';
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const each = (fn:(i:number)=>string) => report.tables.map((_,i)=>fn(i+1)).join("");
  add("_rels/.rels",links('<Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/>'));
  add("[Content_Types].xml",'<Types xmlns="'+root+'/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+mime+'sheet.main+xml"/>'+
    each(i=>'<Override PartName="/xl/worksheets/sheet'+i+'.xml" ContentType="'+mime+'worksheet+xml"/>')+'</Types>');
  add("xl/workbook.xml",'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+
    each(i=>'<sheet name="'+escapeXml(report.tables[i-1].name)+'" sheetId="'+i+'" r:id="rId'+i+'"/>')+'</sheets></workbook>');
  add("xl/_rels/workbook.xml.rels",links(each(i=>'<Relationship Id="rId'+i+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+i+'.xml"/>')));
  report.tables.forEach(({rows},i)=>{
    const cols = rows[0].map((_,j)=>{
      const width = rows.reduce((n,row)=>Math.max(n,String(row[j]).length+3),14);
      return '<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+Math.min(width,55)+'" customWidth="1"/>';
    }).join("");
    const body = rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>{
      const ref = String.fromCharCode(65+c)+(r+1);
      return typeof v === "number" ? '<c r="'+ref+'"><v>'+v+'</v></c>' :
        '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+escapeXml(v)+'</t></is></c>';
    }).join("")+'</row>').join("");
    const range = "A1:"+String.fromCharCode(64+rows[0].length)+rows.length;
    add("xl/worksheets/sheet"+(i+1)+".xml",'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+body+'</sheetData><autoFilter ref="'+range+'"/></worksheet>');
  });
  return zipSync(files);
}

export async function pdfDocument(report: Report) {
  const [{jsPDF},{autoTable}] = await Promise.all([import("jspdf"),import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation:"landscape", compress:true });
  doc.setProperties({ title: report.title });
  report.tables.forEach(({name,rows},index)=>{
    if (index) doc.addPage();
    autoTable(doc,{ head:[rows[0]],body:rows.slice(1), margin:{ top:31, bottom:16 }, rowPageBreak:"avoid",
      styles:{fontSize:9,cellPadding:3,overflow:"linebreak"}, headStyles:{fillColor:[23,55,105]},
      alternateRowStyles:{fillColor:[241,246,253]},
      willDrawPage:()=>{
        doc.setTextColor(25,57,107).setFontSize(10).text(doc.splitTextToSize(report.title,265)[0],14,12);
        doc.setFontSize(17).text(name,14,23);
      } });
  });
  for (let i=1;i<=doc.getNumberOfPages();i++) {
    doc.setPage(i);
    doc.setTextColor(75,91,115).setFontSize(9).text("LUNA   /   Project report",14,202)
      .text(i+" / "+doc.getNumberOfPages(),282,202,{align:"right"});
  }
  return doc;
}
