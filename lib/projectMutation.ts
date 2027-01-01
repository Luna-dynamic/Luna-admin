import { NextResponse, after } from "next/server";
import { queueProjectAssignments, sendProjectAssignments } from "./projectAssignmentEmails";
import { sendMentionEmails } from "./projectMentionEmails";
import type { ClientSession } from "mongoose";
import { connectDB } from "@/lib/db";
import { notifyProjectChange } from "./projectNotifications";
import { getProject, projectRole, event, type StoredProject } from "@/lib/projectAccess";
import type { IUser } from "@/models/User";
import Project from "@/models/Project";

export class ProjectError extends Error {
  constructor(message: string, readonly status = 403) { super(message); }
}

export function requireProject(ok: unknown, message: string, status = 403): asserts ok {
  if (!ok) throw new ProjectError(message, status);
}

export const projectFailure = (error: unknown) => error instanceof ProjectError
  ? NextResponse.json({ message: error.message }, { status: error.status })
  : NextResponse.json({ message: "Unable to save the project." }, { status: 500 });

export async function recordProjectAction(session: ClientSession, user: IUser, id: string,
  revision: number, description: string, evidence?: object, milestoneId?: string) {
  const { role, tier } = projectRole(user);
  const entry = { _id: id + ":" + revision, ...event(user, description), project: id, revision, role, tier, position: user.organization?.selected,
    actorId: String(user._id), milestoneId, evidence };
  await Project.db.collection<typeof entry>("project_audit").insertOne(entry, { session });
}

export type Mutation = { milestoneId?: string; description: string; fields?: object; evidence?: object; result?: object; milestoneEvents?: string[]; mentionComment?: string };
export async function saveProjectMutation(session: ClientSession, user: IUser, project: StoredProject, mutation: Mutation) {
  const id = String(project._id);
  const revision = (project.revision ?? 0) + 1;
  const { fields, description, evidence, milestoneEvents } = mutation;
  const saved = await Project.updateOne({ _id: id, revision: project.revision ?? { $exists: false } },
    { $set: fields || {}, $inc: { revision: 1 }, $push: { activity: event(user, description) } }, { session });
  requireProject(saved.modifiedCount, "The project changed. Reload and try again.", 409);
  await recordProjectAction(session, user, id, revision, description, evidence, mutation.milestoneId);
  if (fields && ["owner", "ownerPosition", "leadPosition", "members", "memberPositions", "assignments", "departments"].some(k => k in fields)) {
    await queueProjectAssignments(session, user, { ...project, ...fields }, project);
  }
  await notifyProjectChange(session, user, project, fields || {}, description, milestoneEvents);
  return revision;
}

export async function changeProject(user: IUser, id: string, revision: number | undefined,
  apply: (project: StoredProject, session: ClientSession) => Promise<Mutation>, status = 200) {
  const { connection } = await connectDB();
  try {
    const { response, mentionComment } = await connection.transaction(async session => {
      const project = await getProject(user, id, session);
      requireProject(project, "Project unavailable.", 404);
      const current = project.revision ?? 0;
      requireProject(revision === undefined || revision === current, "The project changed. Reload and try again.", 409);
      const mutation = await apply(project, session);
      const nextRevision = await saveProjectMutation(session, user, project, mutation);
      return { response: NextResponse.json({ id, revision: nextRevision, ...mutation.result }, { status }), mentionComment: mutation.mentionComment };
    });
    after(() => sendProjectAssignments(id));
    if (mentionComment) after(() => sendMentionEmails(mentionComment));
    return response;
  } catch (error) { return projectFailure(error); }
}
