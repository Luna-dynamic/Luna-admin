import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { allowedFile } from "@/lib/privateFiles";
import { event, getProject } from "@/lib/projectAccess";
import Project from "@/models/Project";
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
    const file = await files.findOne({ project, id: request.nextUrl.searchParams.get("id") });
    if (!file) return fail("Document unavailable.", 404);
    return new NextResponse(new Uint8Array(file.bytes.buffer), { headers: {
      "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
      "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    } });
  }
  if (["Completed", "Archived"].includes(pathway.status)) return fail("This project is closed.");
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) return fail("Select a file up to 3 MB.", 400);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!allowedFile(file.type, bytes)) return fail("Choose a PDF, JPEG or PNG file.", 400);
  const name = file.name.slice(0, 180);
  const id = randomUUID();
  await files.insertOne({ project, id, name, size: file.size, date: new Date(), uploadedBy: request.user.name,
    bytes });
  await Project.updateOne({ _id: project }, { $push: { activity: event(request.user, "Uploaded " + name) }, $inc: { revision: 1 } });
  return NextResponse.json({ id }, { status: 201 });
}
export const GET = withAuth(documents);
export const POST = withAuth(documents);
