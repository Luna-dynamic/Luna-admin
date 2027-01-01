import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
import { z } from "zod";
import User, { type IUser } from "@/models/User";
import Project from "@/models/Project";
import Notification from "@/models/Notification";
import { projectMember, rightsFor, discussionAccess, type StoredProject } from "./projectAccess";
import { requireProject, type Mutation } from "./projectMutation";
import { storeFiles, type Upload } from "./projectFiles";
import { organizationStore } from "./organizationStore";
import { inTerm } from "./organization";
import { openProject, type Mention, type MilestoneComment } from "./projects";

type Comment = MilestoneComment & { project: string; userId: string; guestPosition?: string };
const comments = () => Project.db.collection<Comment>("milestone_comments");
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const input = z.object({
  message: z.string().trim().max(4000), parentId: z.string().uuid().optional(),
  mentions: z.array(id).max(20), guest: id.optional(),
});

async function participants(user: IUser, p: StoredProject, session?: ClientSession, existing: Comment[] = []) {
  const { guest, team } = discussionAccess(user, p);
  const ids = new Set([p.owner, ...p.members]);
  const recipients = !guest && team ? [...(p.shares || [])] : [];
  if (!guest && team && (!p.shareholderPolicy || p.shareholderPolicy === "full") && existing.length) {
    const { company } = await organizationStore();
    const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 }, session });
    for (const pos of state?.positions || []) {
      if (pos.projectRole === "Shareholder" && inTerm(pos) && existing.some(c => c.guest === pos.holder && c.guestPosition === pos.id)) {
        recipients.push({ holder: pos.holder, position: pos.id, role: "Shareholder", milestones: [], documents: [], label: "", terms: "none" });
      }
    }
  }
  const accounts = await User.find({ isActive: true, isEmailVerified: true,
    _id: { $in: [...ids, ...recipients.map(s => s.holder)] } })
    .select("name email").session(session || null).lean<IUser[]>();
  const staff = accounts.filter(a => ids.has(String(a._id)));
  const guests = accounts.filter(a => recipients.some(s => s.holder === String(a._id)) && !ids.has(String(a._id)));
  return { staff, guests, recipients };
}

export async function discussionView(user: IUser, p: StoredProject) {
  const { guest, team, allowed } = discussionAccess(user, p);
  const empty = { comments: [], contacts: [], conversationGuests: [] };
  if (!allowed) return empty;
  const filter = guest ? { guest: String(user._id), guestPosition: user.organization?.selected, milestone: { $exists: false } } :
    projectMember(user, p) || rightsFor(user, p).manage ? {} : { milestone: { $exists: false } };
  const rows = await comments().find({ project: String(p._id), ...filter }).sort({ at: 1, _id: 1 }).toArray();
  const { staff, guests } = await participants(user, p, undefined, rows);
  const person = (account: IUser): Mention => ({ id: String(account._id), name: account.name });
  return {
    comments: rows.map(({ userId, id, milestone, message, at, author, parentId, files, mentions, guest, guestName }) =>
      ({ authorId:team?userId:undefined,id, milestone, message, at, author, parentId, files, mentions, guest, guestName })),
    contacts: staff.filter(a => !guest || String(a._id) === p.owner).map(person),
    conversationGuests: team && !guest ? guests.map(person) : [],
  };
}

export async function saveComment(user: IUser, p: StoredProject, form: FormData, uploads: Upload[],
  session: ClientSession, milestone?: string): Promise<Mutation> {
  const project = String(p._id);
  const parsed = input.safeParse({ ...Object.fromEntries(form), mentions: form.getAll("mentions") });
  requireProject(parsed.success && (parsed.data.message || uploads.length), "Write a comment or attach a file.", 400);
  const { message, parentId, mentions } = parsed.data;
  const access = discussionAccess(user, p);
  requireProject(access.allowed && openProject(p), "This conversation is unavailable.");
  if (milestone) {
    requireProject(projectMember(user, p) || rightsFor(user, p).manage, "Join this project to participate.");
    requireProject(p.milestones.some(m => m.id === milestone), "Milestone unavailable.", 404);
    requireProject(!parsed.data.guest, "Milestone discussions are private.");
  }
  const parent = parentId ? await comments().findOne({ id: parentId, project,
    ...(milestone ? { milestone } : { milestone: { $exists: false } }),
    ...(access.guest && { guest: String(user._id), guestPosition: user.organization?.selected }),
  }, { session }) : null;
  requireProject(!parentId || parent, "The original comment is unavailable in this conversation.", 404);

  const { staff, guests, recipients } = await participants(user, p, session, parent ? [parent] : []);
  const guestId = access.guest ? String(user._id) : parent ? parent.guest : parsed.data.guest;
  const guest = access.guest ? user : guests.find(a => String(a._id) === guestId);
  const guestPosition = access.guest ? user.organization?.selected :
    recipients.find(s => s.holder === guestId && (!parent || s.position === parent.guestPosition))?.position;
  requireProject(!guestId || guest && guestPosition, "This guest no longer has access to the conversation.");
  const eligible = access.guest ? staff.filter(a => String(a._id) === p.owner) : [...staff, ...(guest ? [guest] : [])];
  const tagged = [...new Set(mentions)].map(key => {
    const account = eligible.find(a => String(a._id) === key);
    requireProject(account && key !== String(user._id) && message.includes("@" + account.name),
      "Mention people who can read this conversation.", 400);
    return account;
  });

  const commentId = randomUUID();
  const files = await storeFiles(project, milestone ? { milestone, comment: commentId } : { conversation: commentId }, uploads, session);
  const tags = tagged.map(a => ({ id: String(a._id), name: a.name }));
  await comments().insertOne({ id: commentId, project, ...(milestone && { milestone }), parentId, files, message,
    ...(guest && { guest: guestId, guestName: guest.name, guestPosition }), mentions: tags,
    author: user.name, at: new Date().toISOString(), userId: String(user._id),
  }, { session });

  const targets = milestone ? tagged : [...staff, ...(guest ? [guest] : [])];
  const url = "/dashboard/projects/" + project + (milestone ? "?tab=Milestones&milestone=" + milestone : "?tab=Conversations") +
    "&comment=" + commentId;
  const notifications = targets.filter(a => a && String(a._id) !== String(user._id)).map(a => {
    const mentioned = tags.some(t => t.id === String(a._id));
    return {
      type: mentioned ? "project_mention" : "project_message",
      title: mentioned ? "You were mentioned" : parent ? "New reply" : "New conversation",
      message: (user.name + (mentioned ? " just mentioned you in a comment." : parent ? " replied to a conversation." : " started a conversation.")).slice(0, 1000),
      recipient: { userId: a._id, name: a.name, email: a.email },
      actor: { userId: user._id, name: user.name, email: user.email },
      metadata: { project, milestone, comment: commentId, ...(a === guest && { position: guestPosition }),
        ...(mentioned && { emailStatus: "pending" }) },
      actionUrl: url,
    };
  });
  if (notifications.length) await Notification.insertMany(notifications, { session });
  const description = milestone ? (parent ? "Replied to a milestone comment" : "Added a milestone comment") :
    (parent ? "Replied to a project conversation" : "Started a project conversation");
  return { description, evidence: { milestone, comment: commentId, parentId, guest: guestId, mentions: tags },
    milestoneEvents: milestone ? [milestone] : [], mentionComment: tags.length ? commentId : undefined, result: { commentId } };
}

export async function canReadConversationFile(user: IUser, p: StoredProject, id: string) {
  const access = discussionAccess(user, p);
  if (!access.allowed) return false;
  return !!await comments().findOne({ project: String(p._id), id, milestone: { $exists: false },
    ...(access.guest && { guest: String(user._id), guestPosition: user.organization?.selected }),
  }, { projection: { _id: 1 } });
}
