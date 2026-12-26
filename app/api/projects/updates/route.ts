import { NextRequest, NextResponse } from "next/server";
import { readFiles, download } from "@/lib/projectFiles";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject } from "@/lib/projectAccess";
import { projectFailure, changeProject } from "@/lib/projectMutation";
import { postFilter, postUpdate, updateFiles, updateInput, updates } from "@/lib/projectUpdates";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const error = (message: string, status = 400) => NextResponse.json({ message }, { status });
const unavailable = () => error("Attachment unavailable.", 404);

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const id = nextUrl.searchParams.get("file");
  const p = await getProject(user, project);
  if (!p || !id) return unavailable();
  const post = await updates().findOne({ ...postFilter(user, p), "files.id": id });
  if (!post) return unavailable();
  const file = await updateFiles().findOne({ project, post: post.id, id });
  if (!file) return unavailable();
  return download({ bytes: file.bytes, name: file.name });
});

export const POST = withAuth(async (request: Request) => {
  const body = await request.formData().catch(() => null);
  if (!body) return error("Check the update and attachments.");
  const project = String(body.get("project") || "");
  const labels = body.getAll("linkLabel");
  const links = body.getAll("link").map((url, i) => ({ url, label: labels[i] || "" })).filter(l => l.url || l.label);
  const parsed = updateInput.safeParse({ ...Object.fromEntries(body), milestone: body.get("milestone") || undefined,
    audiences: body.has("audiences") ? body.getAll("audiences") : undefined, recipients: body.getAll("recipients"), links });
  if (!parsed.success) return error("Check the title, update and milestone. Each link needs a label and a complete HTTP or HTTPS address.");
  try {
    const files = await readFiles(body);
    // Recheck recipients and permissions against the current project when appending a post.
    return changeProject(request.user, project, undefined, (p, session) => postUpdate(request.user, p, session, parsed.data, files), 201);
  } catch (e) { return projectFailure(e); }
});
