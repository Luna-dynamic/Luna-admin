import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { IUser } from "@/models/User";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject, projectMember, rightsFor } from "@/lib/projectAccess";
import { memberFields } from "@/lib/projectDirectory";
import { changeProject, projectFailure, requireProject } from "@/lib/projectMutation";
import { milestoneInput, validatePlan } from "@/lib/projectMilestones";
import { readFiles, storeFiles, download } from "@/lib/projectFiles";
import { updateFiles } from "@/lib/projectUpdates";
import { openProject } from "@/lib/projects";
import Project from "@/models/Project";

type Request = NextRequest & { user: IUser };
const unavailable = () => NextResponse.json({ message: "Attachment unavailable." }, { status: 404 });
const input = milestoneInput.pick({ title: true, start: true, due: true, lead: true, responsible: true,
  acceptance: true, dependsOn: true, checklist: true });
const comment = z.object({ milestone: z.string().uuid(), parentId: z.string().uuid().optional(), message: z.string().trim().max(4000) });

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const id = nextUrl.searchParams.get("file");
  const p = await getProject(user, project);
  if (!id || !p || !(projectMember(user, p) || rightsFor(user, p).manage)) return unavailable();
  const file = await updateFiles().findOne({ project, id, milestone: { $exists: true } });
  if (!file || !p.milestones.some(m => m.id === file.milestone)) return unavailable();
  return download({ bytes: file.bytes, name: file.name });
});

export const POST = withAuth(async (request: Request) => {
  const { user } = request;
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ message: "Check the milestone details." }, { status: 400 });
  const project = String(form.get("project") || "");
  const revision = Number(form.get("revision"));
  const action = form.get("action");
  if (action !== "comment" && action !== "create" || !form.has("revision") || !Number.isSafeInteger(revision) || revision < 0) {
    return NextResponse.json({ message: "Check the milestone request." }, { status: 400 });
  }
  try {
    const uploads = await readFiles(form);
    return changeProject(user, project, action === "comment" ? undefined : revision, async (p, session) => {
      const rights = rightsFor(user, p);
      requireProject(projectMember(user, p) || rights.manage, "Join this project to participate.");
      requireProject(openProject(p), "This project is frozen or closed.", 409);
      if (action === "comment") {
        const parsed = comment.safeParse(Object.fromEntries(form));
        requireProject(parsed.success && (parsed.data.message || uploads.length), "Write a comment or attach a file.", 400);
        const { milestone, message, parentId } = parsed.data;
        requireProject(p.milestones.some(m => m.id === milestone), "Milestone unavailable.", 404);
        const comments = Project.db.collection("milestone_comments");
        if (parentId) {
          requireProject(await comments.findOne({ project, milestone, id: parentId }, { session, projection: { _id: 1 } }),
            "The original comment is unavailable on this milestone.", 404);
        }
        const id = randomUUID();
        const files = await storeFiles(project, { milestone, comment: id }, uploads, session);
        await comments.insertOne({
          id, project, milestone, parentId, files, message, author: user.name, at: new Date().toISOString(), userId: String(user._id),
        }, { session });
        return { description: parentId ? "Replied to a milestone comment" : "Added a milestone comment", evidence: { milestone, comment: id, parentId },
          milestoneEvents: [milestone], result: { commentId: id } };
      }
      requireProject(!p.decisions?.some(d => d.state === "Pending" && ["gate", "plan"].includes(d.kind)),
        "Wait for the current project review to finish.", 409);
      const parsed = input.safeParse({ ...Object.fromEntries(form), responsible: form.getAll("responsible"),
        dependsOn: form.getAll("dependsOn"), checklist: String(form.get("checklist") || "").split("\n").map(t => t.trim()).filter(Boolean) });
      requireProject(parsed.success, "Check the milestone details, dates and assigned people.", 400);
      const { lead, responsible = [] } = parsed.data;
      const keys = [...new Set([lead, ...responsible].filter((key): key is string => !!key))];
      const membership = await memberFields(p, keys, session);
      const id = randomUUID();
      const milestone = { ...parsed.data, id, responsible: [...new Set(responsible)], done: false,
        createdBy: user.name, createdAt: new Date().toISOString(), files: await storeFiles(project, { milestone: id }, uploads, session) };
      const milestones = [...p.milestones, milestone];
      requireProject(milestones.length <= 250, "The project has reached its milestone limit.", 400);
      validatePlan({ ...p, milestones }, membership.memberPositions, p, true);
      return { fields: { ...membership, milestones }, description: "Created milestone · " + milestone.title,
        evidence: milestone, milestoneEvents: [id], result: { milestoneId: id } };
    }, 201);
  } catch (error) { return projectFailure(error); }
});
