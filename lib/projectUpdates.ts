import { z } from "zod";
import type { ClientSession } from "mongoose";
import type { IUser } from "@/models/User";
import Project from "@/models/Project";
import { rightsFor, projectMember, projectShare, type StoredProject } from "./projectAccess";
import { requireProject, type Mutation } from "./projectMutation";
import type { UpdatePost } from "./projects";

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
export const updates = () => Project.db.collection<UpdatePost & { revision: number }>("project_updates");

export function postFilter(user: IUser, p: StoredProject) {
  const rights = rightsFor(user, p);
  const base = { project: String(p._id), revision: { $lte: p.revision ?? 0 } };
  if (rights.tier === 5) {
    const share = projectShare(user, p);
    return { ...base, id: { $in: share?.updates || [] } };
  }
  if (!rights.finance) return { ...base, $or: [{ audience: "team" as const }, { audiences: "team" }] };
  return base;
}

export async function postHistory(user: IUser, p: StoredProject) {
  const rights = rightsFor(user, p);
  const posts = await updates().find(postFilter(user, p)).sort({ revision: -1 })
    .project<UpdatePost>({ _id: 0, revision: 0 }).toArray();
  if (rights.tier !== 5) return posts.map(({ recipients, ...post }) => ({
    ...post, ...(rights.share && { recipients }),
    audiences: post.audiences || [post.audience || "team"],
  }));
  return posts.map(({ id, title, message, kind, at, nextSteps, links, files, milestone }) =>
    ({ id, title, message, kind, at, nextSteps, links, files, milestone, project: String(p._id),
      author: "", role: "" }));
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
    p.shares?.some(s => s.position === key && (!input.milestone || s.milestones.includes(input.milestone)))) : !recipients.length,
    "Choose named recipients with access to this project and milestone.");
  const project = String(p._id);
  const post = { ...input, audiences, recipients, project, author: user.name, role: rights.role, at: new Date().toISOString(),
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

export function validUpdateFile(name: string, bytes: Buffer) {
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return false;
  const extension = name.split(".").pop()?.toLowerCase();
  const magic = bytes.subarray(0, 8).toString("hex");
  if (extension === "pdf") return bytes.subarray(0, 5).toString() === "%PDF-";
  if (extension === "png") return magic === "89504e470d0a1a0a";
  if (extension === "jpg" || extension === "jpeg") return magic.startsWith("ffd8ff");
  if (extension === "webp") return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (extension === "txt" || extension === "csv") return !bytes.includes(0) && !bytes.toString("utf8").includes("\uFFFD");
  if (extension === "docx" || extension === "xlsx") {
    const content = extension === "docx" ? "word/document.xml" : "xl/workbook.xml";
    return magic.startsWith("504b0304") && bytes.includes("[Content_Types].xml") &&
      bytes.includes(content) && !bytes.includes("vbaProject.bin");
  }
  return false;
}
