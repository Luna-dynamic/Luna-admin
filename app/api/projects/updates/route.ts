import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject } from "@/lib/projectAccess";
import { changeProject } from "@/lib/projectMutation";
import { postFilter, postUpdate, updateFiles, updateInput, updates, validUpdateFile } from "@/lib/projectUpdates";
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
  return new NextResponse(new Uint8Array(file.bytes.buffer), { headers: {
    "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
    "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
  } });
});

export const POST = withAuth(async (request: Request) => {
  const body = await request.formData().catch(() => null);
  if (!body) return error("Check the update and attachments.");
  const project = String(body.get("project") || "");
  const revision = Number(body.get("revision"));
  if (!body.has("revision") || !Number.isSafeInteger(revision) || revision < 0) return error("Reload the project before posting.");
  const parsed = updateInput.safeParse({ ...Object.fromEntries(body), milestone: body.get("milestone") || undefined,
    links: body.getAll("link").filter(Boolean) });
  if (!parsed.success) return error("Check the title, update, milestone and web links. Use complete HTTP or HTTPS addresses.");
  const attachments = body.getAll("file");
  if (attachments.length > 5 || attachments.some(f => !(f instanceof File)) ||
    (attachments as File[]).reduce((n, file) => n + file.size, 0) > 4 * 1024 * 1024) {
    return error("Attach up to five files totaling 4 MB.");
  }
  const files: { id: string; bytes: Buffer; name: string }[] = [];
  for (const file of attachments as File[]) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const name = file.name.replace(/[\/\\\x00-\x1f]/g, "_");
    if (!name || name.length > 180 || !validUpdateFile(name, bytes)) {
      return error("Check " + name + ". Use PDF, DOCX, XLSX, CSV, TXT, JPG, PNG or WebP files.");
    }
    files.push({ id: randomUUID(), bytes, name });
  }
  return changeProject(request.user, project, revision, (p, session) => postUpdate(request.user, p, session, parsed.data, files), 201);
});
