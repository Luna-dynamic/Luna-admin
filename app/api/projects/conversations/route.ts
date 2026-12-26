import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject } from "@/lib/projectAccess";
import { canReadConversationFile, saveComment } from "@/lib/projectConversations";
import { readFiles, download } from "@/lib/projectFiles";
import { changeProject, projectFailure } from "@/lib/projectMutation";
import { updateFiles } from "@/lib/projectUpdates";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const unavailable = () => NextResponse.json({ message: "Attachment unavailable." }, { status: 404 });

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  await connectDB();
  const project = nextUrl.searchParams.get("project") || "";
  const id = nextUrl.searchParams.get("file");
  const p = await getProject(user, project);
  if (!p || !id) return unavailable();
  const file = await updateFiles().findOne({ project, id, conversation: { $exists: true } });
  if (!file || !await canReadConversationFile(user, p, file.conversation)) return unavailable();
  return download({ bytes: file.bytes, name: file.name });
});

export const POST = withAuth(async (request: Request) => {
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ message: "Check your message." }, { status: 400 });
  const project = String(form.get("project") || "");
  try {
    const uploads = await readFiles(form);
    return changeProject(request.user, project, undefined, (p, session) =>
      saveComment(request.user, p, form, uploads, session), 201);
  } catch (error) { return projectFailure(error); }
});
