import type { ClientSession } from "mongoose";
import { recordProjectAction } from "@/lib/projectMutation";
import type { Audit } from "@/lib/organization";
import type { IUser } from "@/models/User";
import Project from "@/models/Project";
import Notification from "@/models/Notification";

export async function preserveGuestAccess(user: IUser, event: Audit, session: ClientSession) {
  const position = event.after;
  if (position?.rank !== 8 || !["Partner", "Guest"].includes(position.projectRole || "")) return;
  const holder = position.holder;
  // A named guest grant belongs to this account. Move it to the new position without widening its scope.
  const projects = await Project.find({ shares: { $elemMatch: { holder, position: holder, role: "Guest" } } })
    .select("revision shares decisions").session(session).lean<import("@/lib/projectAccess").StoredProject[]>();
  for (const project of projects) {
    const id = String(project._id);
    const shares = project.shares!.map(s => s.holder === holder && s.position === holder && s.role === "Guest" ?
      { ...s, role: position.projectRole, position: position.id } : s);
    const decisions = project.decisions?.map(d => d.kind === "acceptance" && d.target === holder ? { ...d, target: position.id } : d);
    const description = "Transferred existing guest access to " + position.title;
    await Project.updateOne({ _id: project._id }, {
      $set: { shares, decisions }, $inc: { revision: 1 },
      $push: { activity: { at: new Date(), actor: user.name, description } },
    }, { session });
    await Project.db.collection("milestone_comments").updateMany({ project: id, guest: holder, guestPosition: holder },
      { $set: { guestPosition: position.id } }, { session });
    await Project.db.collection("project_updates").updateMany({ project: id, recipients: holder },
      { $set: { "recipients.$": position.id } }, { session });
    await Notification.updateMany({ "recipient.userId": holder, "metadata.project": id, "metadata.position": holder },
      { $set: { "metadata.position": position.id } }, { session });
    await recordProjectAction(session, user, id, (project.revision || 0) + 1, description, { holder, position: position.id });
  }
}
