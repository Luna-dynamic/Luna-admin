import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { openProject } from "@/lib/projects";
import { getProject, projectMember, rightsFor } from "@/lib/projectAccess";
import { queueProjectAssignments, sendProjectAssignments } from "@/lib/projectAssignmentEmails";
import { projectFailure, requireProject } from "@/lib/projectMutation";
import { limitAuth } from "@/lib/security";
import Notification from "@/models/Notification";
import type { IUser } from "@/models/User";

const id = z.string().regex(/^[a-f0-9]{24}$/);
const input = z.object({ project: id, recipient: id }).strict();

export const POST = withAuth(async (request: NextRequest & { user: IUser }) => {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Choose a project member." }, { status: 400 });
  const { project, recipient } = parsed.data;
  const { user } = request;
  const blocked = await limitAuth(request, "project-assignment-resend", String(user._id), 15);
  if (blocked) return blocked;
  const { connection } = await connectDB();
  try {
    const notice = await connection.transaction(async session => {
      const current = await getProject(user, project, session);
      requireProject(current && current.members.includes(recipient), "Project member unavailable.");
      const rights = rightsFor(user, current);
      requireProject((rights.manage && openProject(current)) || (recipient === String(user._id) && projectMember(user, current)),
        "Only a project manager or the recipient can resend this assignment.");
      const noticeId = await queueProjectAssignments(session, user, current, undefined, undefined, recipient);
      requireProject(noticeId, "Check the member's active position and verified email address.", 409);
      return noticeId;
    });
    await sendProjectAssignments(project, notice);
    const result = await Notification.findById(notice).select("metadata.emailStatus metadata.emailProblem").lean();
    const status = result?.metadata?.emailStatus;
    return NextResponse.json({ status, message: status === "sent" ? "Email accepted by Resend. Check the recipient's inbox." :
      status === "failed" ? result?.metadata?.emailProblem || "Email failed. Contact an administrator." :
      status === "skipped" ? "The assignment or account changed before delivery." : [result?.metadata?.emailProblem, "Email queued for retry."].filter(Boolean).join(" ") });
  } catch (error) {
    return projectFailure(error);
  }
});
