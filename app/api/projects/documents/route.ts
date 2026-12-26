import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { readFiles, download } from "@/lib/projectFiles";
import { getProject, projectShare, rightsFor } from "@/lib/projectAccess";
import { changeProject, requireProject } from "@/lib/projectMutation";
import { openProject } from "@/lib/projects";
import type { IUser } from "@/models/User";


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
    const share = projectShare(request.user, pathway);
    if (rightsFor(request.user, pathway).tier === 5 && !share?.automatic?.documents && !share?.documents.includes(id)) {
      return fail("Document unavailable.", 404);
    }
    const file = await files.findOne({ project, id, ...(rightsFor(request.user, pathway).tier === 4 ? { technical: true } : {}) });
    if (!file) return fail("Document unavailable.", 404);
    return download({ bytes: file.bytes, name: file.name });
  }
  if (!openProject(pathway) || !rightsFor(request.user, pathway).manage && !rightsFor(request.user, pathway).execute) return fail("Upload unavailable.");
  const form = await request.formData().catch(() => null);
  if (!form || form.getAll("file").length !== 1) return fail("Choose one document.", 400);
  const [file] = await readFiles(form).catch(() => []);
  if (!file) return fail("Choose a non-empty file up to 4 MB with a name up to 180 characters.", 400);
  const { id, name, bytes } = file;
  return changeProject(request.user, project, undefined, async (p, session) => {
    const rights = rightsFor(request.user, p);
    requireProject(openProject(p) && (rights.manage || rights.execute), "Upload unavailable.");
    const technical = rights.tier === 4 || form?.get("technical") === "true";
    await files.insertOne({ project, id, name, technical, size: bytes.length, date: new Date(), uploadedBy: request.user.name, bytes }, { session });
    return { description: "Uploaded " + name, result: { documentId: id } };
  }, 201);
}
export const GET = withAuth(documents);
export const POST = withAuth(documents);
