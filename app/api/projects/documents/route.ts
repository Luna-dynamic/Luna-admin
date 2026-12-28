import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { canWriteDocuments, validFolder } from "@/lib/projectFolders";
import { readFiles, download } from "@/lib/projectFiles";
import { getProject, projectMember, projectShare, rightsFor } from "@/lib/projectAccess";
import { changeProject, requireProject } from "@/lib/projectMutation";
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
  if (!canWriteDocuments(pathway, rightsFor(request.user, pathway), projectMember(request.user, pathway))) return fail("Upload unavailable.");
  const form = await request.formData().catch(() => null);
  if (!form) return fail("Invalid upload.", 400);
  const folder = form.get("folder") ?? "";
  const creating = form.get("action") === "mkdir";
  if (!validFolder(folder) || (creating && !folder)) return fail("Invalid folder path.", 400);
  if (form.getAll("file").length !== (creating ? 0 : 1)) return fail("Invalid file selection.", 400);
  const [file] = await readFiles(form).catch(() => []);
  if (!creating && !file) return fail("Choose a non-empty file up to 4 MB with a name up to 180 characters.", 400);
  return changeProject(request.user, project, undefined, async (p, session) => {
    const rights = rightsFor(request.user, p);
    requireProject(canWriteDocuments(p, rights, projectMember(request.user, p)), "Upload unavailable.");
    const technical = rights.tier === 4 || form?.get("technical") === "true";
    if (creating) {
      const folders = db.collection("project_folders");
      const filter = { project, path: folder, ...(rights.tier === 4 && { technical: true }) };
      requireProject(!await folders.findOne(filter, { session }), "Folder already exists.", 409);
      await folders.insertOne({ project, path: folder, technical }, { session });
      return { description: "Created folder " + folder };
    }
    const { id, name, bytes } = file;
    await files.insertOne({ project, id, name, folder, technical, size: bytes.length, date: new Date(), uploadedBy: request.user.name, bytes }, { session });
    return { description: "Uploaded " + name, result: { documentId: id } };
  }, 201);
}
export const GET = withAuth(documents);
export const POST = withAuth(documents);
