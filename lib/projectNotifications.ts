import type { ClientSession } from "mongoose";
import Notification from "@/models/Notification";
import User, { type IUser } from "@/models/User";
import type { StoredProject } from "./projectAccess";
import { eligibleManagers, projectManagers } from "./projectReviewers";
import type { Milestone } from "./projects";

export async function notifyMilestones(session: ClientSession, project: string, members: string[],
  milestones: Milestone[], ids: string[], message: string, actor?: IUser, decision?: string) {
  const changes = milestones.filter(m => ids.includes(m.id));
  if (!changes.length) return;
  const recipients = await User.find({ _id: { $in: members }, isActive: true, isEmailVerified: true })
    .select("name email").session(session).lean<IUser[]>();
  const notifications = changes.flatMap(m => recipients.map(user => ({
    type: "project_milestone", title: m.title.slice(0, 200), message: message.slice(0, 1000),
    recipient: { userId: user._id, name: user.name, email: user.email },
    actor: actor && { userId: actor._id, name: actor.name, email: actor.email },
    metadata: { project, milestone: m.id },
    actionUrl: "/dashboard/projects/" + project + (decision ? "?tab=Management&decision=" + decision : "?tab=Milestones&milestone=" + m.id),
  })));
  if (notifications.length) await Notification.insertMany(notifications, { session });
}

export async function notifyProjectChange(session: ClientSession, user: IUser, p: StoredProject,
  fields: Partial<StoredProject>, description: string, events: string[] = []) {
  const changes = new Set(events);
  if (fields.milestones) {
    for (const m of fields.milestones) {
      const old = p.milestones.find(row => row.id === m.id);
      const content=({sequence,originalDue,...rest}:Milestone)=>JSON.stringify(rest);
      if (!old || content(old)!==content(m)) changes.add(m.id);
    }
  }
  for (const d of fields.decisions || []) {
    if (d.kind !== "milestone" || !d.target || p.decisions?.find(row => row.id === d.id)?.state === d.state) continue;
    changes.add(d.target);
    if (d.state === "Pending") {
      const managers = eligibleManagers(await projectManagers(p, session),d.requester).filter(a=>!d.approver || a.id===d.approver);
      const outside = managers.filter(a => !(fields.members || p.members).includes(a.id));
      if (outside.length) await notifyMilestones(session,String(p._id),outside.map(a=>a.id),p.milestones,
        [d.target],"Milestone completion requested · Open Project Management to review",user,d.id);
    }
  }
  if (!changes.size) return;
  if(changes.size>5){
    const recipients=await User.find({_id:{$in:fields.members || p.members},isActive:true,isEmailVerified:true}).select("name email").session(session).lean<IUser[]>();
    if(recipients.length)await Notification.insertMany(recipients.map(a=>({
      type:"project_milestone",title:p.name.slice(0,200),message:user.name+" updated "+changes.size+" milestones",
      recipient:{userId:a._id,name:a.name,email:a.email},actor:{userId:user._id,name:user.name,email:user.email},
      metadata:{project:String(p._id)},actionUrl:"/dashboard/projects/"+p._id+"?tab=Milestones"
    })),{session});
    return;
  }
  await notifyMilestones(session, String(p._id), fields.members || p.members, fields.milestones || p.milestones,
    [...changes], user.name + " · " + description, user);
}
