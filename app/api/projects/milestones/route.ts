import type { ImportRow } from "@/lib/milestoneImport";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import Project from "@/models/Project";
import { freshSections, starterTemplates, type MilestoneSpace } from "@/lib/milestoneSections";
import { saveComment } from "@/lib/projectConversations";
import { randomUUID } from "node:crypto";
import type { IUser } from "@/models/User";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject, projectMember, rightsFor, visibleWorkstreams } from "@/lib/projectAccess";
import { memberFields } from "@/lib/projectDirectory";
import { changeProject, projectFailure, requireProject } from "@/lib/projectMutation";
import { checkMilestoneRemoval, milestoneInput, validatePlan } from "@/lib/projectMilestones";
import { readFiles, storeFiles, download } from "@/lib/projectFiles";
import { updateFiles } from "@/lib/projectUpdates";
import { openProject, projectProgress } from "@/lib/projects";


type Request = NextRequest & { user: IUser };
const unavailable = () => NextResponse.json({ message: "Attachment unavailable." }, { status: 404 });
const input = milestoneInput.pick({ category:true, priority:true, weight:true, title: true, start: true, due: true, lead: true, responsible: true,
  hiddenSections: true, acceptance: true, dependsOn: true, checklist: true });

const templateOwner=(user:IUser)=>String(user._id)+":"+(user.organization?.selected||"");
const templates=()=>Project.db.collection<{_id:string;owner:string;name:string;rows:ImportRow[]}>("project_roadmaps");

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const id = nextUrl.searchParams.get("file");
  const p = await getProject(user, project);
  if(nextUrl.searchParams.has("templates")){
    if(!p || !rightsFor(user,p).manage)return unavailable();
    const entries=await templates().find({owner:templateOwner(user)}).project({_id:0,name:1,rows:1}).sort({name:1}).limit(20).toArray();
    return NextResponse.json({templates:entries},{headers:{"Cache-Control":"private, no-store"}});
  }
  if (!id || !p || !(projectMember(user, p) || rightsFor(user, p).manage)) return unavailable();
  const file = await updateFiles().findOne({ project, id, milestone: { $exists: true } });
  if (!file || visibleWorkstreams(user,p)?.includes(file.milestone||"")===false || !p.milestones.some(m => m.id === file.milestone)) return unavailable();
  return download({ bytes: file.bytes, name: file.name });
});

export const POST = withAuth(async (request: Request) => {
  const { user } = request;
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ message: "Check the milestone details." }, { status: 400 });
  const project = String(form.get("project") || "");
  const revision = Number(form.get("revision"));
  const action = form.get("action");
  if (!["comment","create","edit","delete","files","import","reschedule","saveTemplate","removeTemplate"].includes(String(action)) || !form.has("revision") || !Number.isSafeInteger(revision) || revision < 0) {
    return NextResponse.json({ message: "Check the milestone request." }, { status: 400 });
  }
  try {
    const uploads = await readFiles(form);
    return changeProject(user, project, action === "comment" ? undefined : revision, async (p, session) => {
      const rights = rightsFor(user, p);
      requireProject(projectMember(user, p) || rights.manage, "Join this project to participate.");
      requireProject(openProject(p), "This project is frozen or closed.", 409);
      if (action === "comment") {
        const milestone = z.string().uuid().safeParse(form.get("milestone"));
        requireProject(milestone.success, "Choose a milestone.", 400);
        return saveComment(user, p, form, uploads, session, milestone.data);
      }
      if(action==="saveTemplate" || action==="removeTemplate"){
        const name=String(form.get("name")||"").trim();
        requireProject(rights.manage && name && name.length<=80 && !uploads.length,"Check template name and management access.",400);
        const owner=templateOwner(user), _id=owner+":"+name.toLowerCase();
        if(action==="removeTemplate"){
          const removed=await templates().deleteOne({_id,owner},{session});
          requireProject(removed.deletedCount,"Template unavailable.",404);
          return {description:"Removed a personal milestone template"};
        }
        const {blueprint}=await import("@/lib/milestoneImport");
        const rows=blueprint(p.milestones);
        requireProject(rows.length && rows.every(r=>r.due) && JSON.stringify(rows).length<=500000,"Check the template size and milestone dates.",400);
        requireProject(!await templates().findOne({_id},{session}),"Template name already used.",409);
        requireProject(await templates().countDocuments({owner},{session})<20,"Remove a template before saving another.",409);
        await templates().insertOne({_id,owner,name,rows},{session});
        return {description:"Saved a personal milestone template"};
      }
      requireProject(!p.decisions?.some(d => d.state === "Pending" && ["gate", "plan"].includes(d.kind)),
        "Wait for the current project review to finish.", 409);
      if(action==="import"){
        requireProject(rights.manage && !uploads.length,"Only project managers can import a plan.");
        const raw=String(form.get("rows")||"");
        requireProject(raw.length<=500000,"Split this import into smaller batches.",400);
        let batch:unknown;
        try {batch=JSON.parse(raw);} catch {batch=null;}
        const parsed=z.array(input.extend({due:z.string().date(),dependencies:z.array(z.number().int().nonnegative()).max(50).optional()})).min(1).max(250).safeParse(batch);
        requireProject(parsed.success && parsed.data.length+p.milestones.length<=250,"Check the import. A project can have up to 250 milestones.",400);
        const ids=parsed.data.map(()=>randomUUID());
        const createdAt=new Date().toISOString();
        const added=parsed.data.map(({dependencies, ...row},i)=>{
          requireProject(!dependencies?.some(k=>!ids[k]),"Check the template dependencies.",400);
          return {...row,id:ids[i],dependsOn:dependencies?.map(k=>ids[k])||[],done:false,createdBy:user.name,createdAt};
        });
        const milestones=[...p.milestones,...added];
        validatePlan({...p,milestones},p.memberPositions||[],p);
        return {fields:{milestones},description:"Imported "+added.length+" milestones",evidence:{ids},result:{count:added.length}};
      }
      const target = p.milestones.find(m => m.id === form.get("milestone"));
      if (action === "files" || action === "edit" || action==="delete" || action==="reschedule") {
        requireProject(target && visibleWorkstreams(user,p)?.includes(target.id) !== false, "Milestone unavailable.");
        requireProject(!target.done && !p.decisions?.some(d => d.state === "Pending" && d.kind === "milestone" && d.target === target.id),
          "This milestone has been signed off or is under review.",409);
        if (action === "files") {
          const key = user.organization?.selected;
          requireProject(rights.manage || (key && (target.lead === key || target.responsible?.includes(key))),
            "Only the assigned team or a manager can add files.");
          const existing = target.files || [];
          requireProject(uploads.length && existing.length + uploads.length <= 5, "A milestone can hold up to five files.",400);
          const files = await storeFiles(project,{milestone:target.id},uploads,session);
          return {fields:{milestones:p.milestones.map(m=>m===target ? {...m,files:[...existing,...files]} : m)},
            milestoneId:target.id,description:"Added files to " + target.title,evidence:{files}};
        }
        requireProject(rights.edit, "Use Edit plan to request a change to the approved plan.");
        if(action==="delete"){
          requireProject(!uploads.length,"Do not include files when deleting a milestone.",400);
          const dependent=p.milestones.find(m=>m.dependsOn?.includes(target.id));
          requireProject(!dependent,"Remove this milestone from the prerequisites for “"+dependent?.title+"” first.",409);
          const milestones=p.milestones.filter(m=>m.id!==target.id);
          validatePlan({...p,milestones},p.memberPositions||[],p);
          await checkMilestoneRemoval(p,[target.id],session);
          return {fields:{milestones,progress:milestones.length?projectProgress({...p,milestones}):0},milestoneId:target.id,
            description:"Deleted milestone · "+target.title,evidence:{removed:target},result:{deletedId:target.id}};
        }
        if(action==="reschedule"){
          const due=z.string().date().safeParse(form.get("due"));
          const reason=String(form.get("reason")||"").trim();
          requireProject(due.success && reason.length>=3 && reason.length<=500 && due.data!==target.due,"Choose a different date and give a reason.",400);
          const milestones=p.milestones.map(m=>m===target?{...m,due:due.data}:m);
          validatePlan({...p,milestones},p.memberPositions||[],p);
          return {fields:{milestones},milestoneId:target.id,description:"Moved due date from "+target.due+" to "+due.data+" · "+reason};
        }
      }
      const parsed = input.safeParse({ ...Object.fromEntries(form),weight:form.has("weight")?Number(form.get("weight")):target?.weight, hiddenSections: form.getAll("hiddenSections"), responsible: form.getAll("responsible"),
        dependsOn: form.getAll("dependsOn"), checklist: String(form.get("checklist") || "").split("\n").map(t => t.trim()).filter(Boolean) });
      requireProject(parsed.success, "Check the milestone details, dates and assigned people.", 400);
      requireProject(rights.manage || parsed.data.priority!=="Critical Gate","Only project managers can create critical gates.");
      const { lead, responsible = [] } = parsed.data;
      const keys = [...new Set([lead, ...responsible].filter((key): key is string => !!key))];
      if (action === "edit" && target) {
        requireProject(!uploads.length && !form.get("template"), "Add files from the Files section.",400);
        const positions = p.memberPositions || [];
        requireProject(keys.every(k => positions.includes(k)), "Choose current project members.",400);
        const checklist = parsed.data.checklist || [];
        const checked = checklist.flatMap((label,i)=>target.checked?.includes(target.checklist?.indexOf(label) ?? -1) ? [i] : []);
        const reason=String(form.get("reason")||"").trim();
        requireProject(target.due===parsed.data.due || (reason.length>=3 && reason.length<=500),"Give a reason for the new date.",400);
        const updated = {...target,...parsed.data,responsible:[...new Set(responsible)],checked};
        const milestones = p.milestones.map(m=>m===target ? updated : m);
        validatePlan({...p,milestones},positions,p);
        updated.checked = checked;
        return {fields:{milestones},milestoneId:target.id,description:target.due===updated.due?"Edited "+updated.title:"Moved due date from "+target.due+" to "+updated.due+" · "+reason,
          evidence:{before:target,after:updated},result:{milestoneId:target.id}};
      }
      const membership = await memberFields(p, keys, session);
      const id = randomUUID();
      const milestone = { ...parsed.data, id, responsible: [...new Set(responsible)], done: false,
        createdBy: user.name, createdAt: new Date().toISOString(), files: await storeFiles(project, { milestone: id }, uploads, session) };
      const milestones = [...p.milestones, milestone];
      requireProject(milestones.length <= 250, "The project has reached its milestone limit.", 400);
      validatePlan({ ...p, milestones }, membership.memberPositions, p, true);
      const templateId = form.get("template");
      if (templateId) {
        const template = [...starterTemplates(), ...(p.sectionTemplates || [])].find(t => t.id === templateId);
        requireProject(rights.manage && template, "Choose an available project template.");
        await Project.db.collection<MilestoneSpace & { _id:string }>("milestone_spaces").insertOne({
          _id: project + ":" + id, project, milestone: id, attachments: [], layout: template.layout,
          sections: freshSections(template.sections,randomUUID),
        }, { session });
      }
      return { fields: { ...membership, milestones }, milestoneId: id, description: "Created milestone · " + milestone.title,
        evidence: milestone, milestoneEvents: [id], result: { milestoneId: id } };
    }, action==="create" || action==="comment" || action==="import" ? 201 : 200);
  } catch (error) { return projectFailure(error); }
});
