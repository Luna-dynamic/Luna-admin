import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { allowedFile } from "@/lib/privateFiles";
import { getProject, rightsFor } from "@/lib/projectAccess";
import { changeProject, requireProject } from "@/lib/projectMutation";
import { openProject } from "@/lib/projects";
import type { IUser } from "@/models/User";
import { randomUUID } from "node:crypto";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 403) => NextResponse.json({ message }, { status });
async function documents(request: Request) {
  const db = (await connectDB()).connection.db!;
  const project = request.nextUrl.searchParams.get("project") || "";
  const pathway = await getProject(request.user, project);
  if (!pathway) return fail("Project unavailable.");
  const files = db.collection("project_documents");
  if (request.method === "GET") {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return fail("Document unavailable.", 404);
    if (rightsFor(request.user, pathway).tier === 5 && !pathway.shares?.some(s =>
      s.position === request.user.organization?.selected && s.holder === String(request.user._id) &&
      s.role === request.user.organization?.current?.projectRole && s.documents.includes(id))) {
      return fail("Document unavailable.", 404);
    }
    const file = await files.findOne({ project, id, ...(rightsFor(request.user, pathway).tier === 4 ? { technical: true } : {}) });
    if (!file) return fail("Document unavailable.", 404);
    return new NextResponse(new Uint8Array(file.bytes.buffer), { headers: {
      "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
      "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    } });
  }
  if (!openProject(pathway) || !rightsFor(request.user, pathway).manage && !rightsFor(request.user, pathway).execute) return fail("Upload unavailable.");
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) return fail("Select a file up to 3 MB.", 400);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!allowedFile(file.type, bytes)) return fail("Choose a PDF, JPEG or PNG file.", 400);
  const name = file.name.slice(0, 180);
  const id = randomUUID();
  return changeProject(request.user, project, undefined, async (p, session) => {
    const rights = rightsFor(request.user, p);
    requireProject(openProject(p) && (rights.manage || rights.execute), "Upload unavailable.");
    const technical = rights.tier === 4 || form?.get("technical") === "true";
    await files.insertOne({ project, id, name, technical, size: file.size, date: new Date(), uploadedBy: request.user.name, bytes }, { session });
    return { description: "Uploaded " + name, result: { documentId: id } };
  }, 201);
}
export const GET = withAuth(documents);
export const POST = withAuth(documents);
