import type { ClientSession } from "mongoose";
import type { Organization, Audit } from "./organization";
import User, { type IUser } from "@/models/User";
import Task from "@/models/Task";
import Project from "@/models/Project";
import FinancialRecord from "@/models/FinancialRecord";
import { PolicyError } from "./positionWorkflow";
import { queueProjectAssignments } from "./projectAssignmentEmails";
import { recordProjectAction } from "./projectMutation";

export async function reconcileWork(user: IUser, state: Organization, event: Audit, person: IUser | undefined, session: ClientSession) {
  const positionId = event.position;
  const open = { positionId, status: { $in: ["pending", "in_progress"] } };
  const projects = { memberPositions: positionId, status: { $nin: ["Completed", "Archived"] } };
  if (event.action === "Deleted") {
    if (await Task.exists(open).session(session) || await Project.exists(projects).session(session) ||
        await FinancialRecord.exists({ positionId, status: { $in: ["draft", "pending", "approved"] } }).session(session)) {
      throw new PolicyError("Resolve open tasks, projects and financial records before removing this position.");
    }
    if (event.before?.holder) {
      await User.updateOne({ _id: event.before.holder, activePosition: positionId }, { $set: { activePosition: "" } }, { session });
    }
    return;
  }
  if (event.action !== "Changed" || !person || !event.after || !event.before) return;
  if (event.before.department !== event.after.department || event.before.holder !== event.after.holder) {
    await Task.updateMany(open, { $set: {
      assignedTo: { userId: person._id, name: person.name, email: person.email, role: person.role },
      department: event.after.department,
    } }, { session });
  }
  if (event.before.holder === event.after.holder) return;
  const byPosition = new Map(state.positions.map(p => [p.id, p.holder]));
  for (const project of await Project.find(projects).session(session)) {
    const members = project.memberPositions.map((id: string) => byPosition.get(id) ?? (/^[0-9a-f]{24}$/i.test(id) ? id : undefined));
    if (members.some((id: string | undefined) => !id)) throw new PolicyError("Review project membership before this handover.");
    await queueProjectAssignments(session, user, { ...project.toObject(), members: [...new Set(members)] },
      project.toObject(), { key: positionId, holder: event.after.holder });
    await recordProjectAction(session, user, String(project._id), project.revision + 1, "Position handover to " + person.name);
    await Project.updateOne({ _id: project._id }, {
      $set: { members: [...new Set(members)], ...(project.ownerPosition === positionId ? { owner: event.after.holder } : {}) },
      $inc: { revision: 1 },
      $push: { activity: { at: new Date(), actor: event.actor, description: "Position handover to " + person.name } },
    }, { session });
  }
  if (event.before.holder) {
    await User.updateOne({ _id: event.before.holder, activePosition: positionId }, { $set: { activePosition: "" } }, { session });
  }
}
