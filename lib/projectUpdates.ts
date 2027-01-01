import { z } from "zod";
import type { ClientSession } from "mongoose";
import type { IUser } from "@/models/User";
import Project from "@/models/Project";
import { rightsFor, projectMember, projectShare, type StoredProject } from "./projectAccess";
import { requireProject, type Mutation } from "./projectMutation";
import { openProject, sharesMilestone, type Share, type UpdatePost } from "./projects";

export const updateInput = z.object({
  id: z.string().uuid(), title: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(6000), nextSteps: z.string().trim().max(2000).optional(),
  kind: z.enum(["Progress", "Decision", "Risk", "Handover"]),
  audience: z.enum(["team", "management"]).optional(), audiences: z.array(z.enum(["team", "management", "guests"])).min(1).max(3).optional(),
  recipients: z.array(z.string().max(80)).max(250).optional(), milestone: z.string().uuid().optional(),
  links: z.array(z.object({ label: z.string().trim().min(1).max(120), url: z.string().trim().url().max(2048).refine(url => {
    try {
      const parsed = new URL(url);
      return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
    } catch { return false; }
  }) })).max(8),
});
export const updateFiles = () => Project.db.collection("project_update_files");
type StoredPost = UpdatePost & {revision:number;authorId?:string};
export const updates = () => Project.db.collection<StoredPost>("project_updates");

export function sharedPosts(p: StoredProject, share: Share) {
  const explicit = { id: { $in: share.updates || [] } };
  const visible = p.milestones.filter(m => sharesMilestone(share, m.id)).map(m => m.id);
  const automatic = {
    $and: [
      { $or: [{ audiences: "team" }, { audience: "team" as const, audiences: { $exists: false } }] },
      { audiences: { $nin: ["management", "guests"] }, audience: { $ne: "management" as const }, "recipients.0": { $exists: false } },
    ],
  };
  return {
    project: String(p._id), revision: { $lte: p.revision ?? 0 },
    $or: [{ milestone: null }, { milestone: { $in: visible } }],
    ...(share.automatic?.updates ? { $and: [{ $or: [explicit, automatic] }] } : explicit),
  };
}

export function postFilter(user: IUser, p: StoredProject) {
  const rights = rightsFor(user, p);
  const base = { project: String(p._id), revision: { $lte: p.revision ?? 0 } };
  if (rights.tier === 5) {
    const share = projectShare(user, p);
    return share ? sharedPosts(p, share) : { ...base, id: { $in: [] } };
  }
  if (!rights.finance) return { ...base, $or: [{ audience: "team" as const }, { audiences: "team" }] };
  return base;
}

// Match older posts to the original publishing event, never by display name.
async function resolveAuthors(p:StoredProject,posts:StoredPost[],session?:ClientSession){
  const legacy=posts.filter(post=>!post.authorId);
  if(!legacy.length)return;
  const entries=await Project.db.collection("project_audit").find({project:String(p._id),
    "evidence.post":{$in:legacy.map(post=>post.id)}},{session})
    .project<{revision:number;actorId:string;evidence:{post:string}}>({revision:1,actorId:1,"evidence.post":1}).toArray();
  const original=new Map(legacy.map(post=>[post.id,post]));
  for(const entry of entries){
    const post=original.get(entry.evidence.post);
    if(post && post.revision===entry.revision)post.authorId=entry.actorId;
  }
}

function editable(user:IUser,p:StoredProject,post:StoredPost){
  const rights=rightsFor(user,p);
  return post.authorId===String(user._id) && openProject(p) && !p.cancelled && !rights.readOnly && rights.tier!==5 &&
    (rights.canRequest || (projectMember(user,p) && post.kind!=="Decision" && !(post.audiences||[post.audience]).includes("management"))) &&
    (rights.share || !post.audiences?.includes("guests"));
}

export async function postHistory(user: IUser, p: StoredProject) {
  const rights = rightsFor(user, p);
  const posts = await updates().find(postFilter(user, p)).sort({ revision: -1 })
    .project<StoredPost>({ _id: 0 }).toArray();
  if(rights.tier!==5)await resolveAuthors(p,posts);
  if (rights.tier !== 5) return posts.map(({ recipients, revision, ...post }) => ({
    canEdit:editable(user,p,{...post,revision}),
    ...post, ...(rights.share && { recipients }),
    audiences: post.audiences || [post.audience || "team"],
  }));
  return posts.map(({ id, title, message, kind, at, editedAt, nextSteps, links, files, milestone }) =>
    ({ id, title, message, kind, at, editedAt, nextSteps, links, files, milestone, project: String(p._id),
      author: "", role: "" }));
}

export const editInput=updateInput.pick({id:true,title:true,message:true,nextSteps:true,kind:true,links:true})
  .extend({editVersion:z.coerce.number().int().nonnegative()});

export async function editUpdate(user:IUser,p:StoredProject,session:ClientSession,input:z.infer<typeof editInput>):Promise<Mutation>{
  const {id,editVersion,...content}=input;
  const filter={...postFilter(user,p),id};
  const post=await updates().findOne(filter,{session});
  requireProject(post && rightsFor(user,p).tier!==5,"Update unavailable.");
  await resolveAuthors(p,[post],session);
  requireProject(editable(user,p,post),"Only the author can edit an update they can still publish.");
  requireProject(content.kind!=="Decision" || rightsFor(user,p).canRequest,"Only managers can publish decisions.");
  const conflict="This update has changed. Close the editor and refresh before editing again.";
  requireProject((post.editVersion||0)===editVersion,conflict,409);
  const {title,message,kind,nextSteps,links}=post;
  const result=await updates().updateOne({...filter,editVersion:post.editVersion??{$exists:false}},
    {$set:{...content,authorId:String(user._id),editedAt:new Date().toISOString()},$inc:{editVersion:1}},{session});
  requireProject(result.modifiedCount,conflict,409);
  return {description:"Edited project update",evidence:{updateId:id,before:{title,message,kind,nextSteps,links},after:content}};
}

export async function postUpdate(user: IUser, p: StoredProject, session: ClientSession,
  input: z.infer<typeof updateInput>, files: { id: string; name: string; bytes: Buffer }[]): Promise<Mutation> {
  const rights = rightsFor(user, p);
  const audiences = [...new Set(input.audiences || (input.audience ? [input.audience] : []))];
  const recipients = [...new Set(input.recipients || [])];
  requireProject(rights.canRequest || (projectMember(user, p) && !rights.readOnly &&
    !["Completed", "Archived", "On Hold"].includes(p.status) && input.kind !== "Decision"), "Your position cannot post this update.");
  requireProject(audiences.length && (!audiences.includes("management") || rights.canRequest), "Choose an eligible audience.");
  requireProject(!input.milestone || p.milestones.some(m => m.id === input.milestone), "Select a project milestone.", 400);
  const guests = audiences.includes("guests");
  requireProject(guests ? rights.share && recipients.length > 0 && recipients.every(key =>
    p.shares?.some(s => s.position === key && (!input.milestone || sharesMilestone(s, input.milestone)))) : !recipients.length,
    "Choose named recipients with access to this project and milestone.");
  const project = String(p._id);
  const post = { ...input, audiences, recipients, project, authorId:String(user._id), author: user.name, role: rights.role, at: new Date().toISOString(),
    revision: (p.revision ?? 0) + 1, files: files.map(f => ({ id: f.id, name: f.name, size: f.bytes.length })) };
  requireProject(!await updates().findOne({ project, id: input.id }, { session }), "This update has already been published.", 409);
  await updates().insertOne(post, { session });
  if (files.length) await updateFiles().insertMany(files.map(f => ({ ...f, project, post: input.id })), { session });
  const shares = guests ? p.shares?.map(s => recipients.includes(s.position) ?
    { ...s, updates: [...new Set([...(s.updates || []), post.id])] } : s) : undefined;
  return { description: "Published " + input.kind.toLowerCase() + " update · " + input.title,
    fields: shares ? { shares } : undefined,
    milestoneEvents: input.milestone && audiences.includes("team") ? [input.milestone] : [],
    evidence: { post: input.id, audiences, recipients, milestone: input.milestone } };
}
