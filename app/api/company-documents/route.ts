import { NextRequest, NextResponse } from "next/server";
import { mongo } from "mongoose";
import { z } from "zod";
import { isCompanyOwner } from "@/lib/access";
import { withAuth } from "@/lib/api-middleware";
import { documentCategories, maxDocumentBytes, maxDocumentTitle, type CompanyDocument } from "@/lib/companyDocuments";
import { connectDB } from "@/lib/db";
import { download, readFiles } from "@/lib/projectFiles";
import type { IUser } from "@/models/User";

type OwnerRequest = NextRequest & { user: IUser };
type StoredDocument = CompanyDocument & {
  bytes: mongo.Binary;
  uploaderId: string;
  statusChangedBy?: string;
  statusChangedAt?: Date;
  renamedBy?: string;
  renamedAt?: Date;
};

const metadata = z.object({
  title: z.string().trim().max(maxDocumentTitle),
  category: z.enum(documentCategories),
});
const archiveChange = z.object({ id: z.string().uuid(), archived: z.boolean() }).strict();
const renameChange = z.object({
  id: z.string().uuid(),
  previousTitle: z.string().max(maxDocumentTitle),
  title: metadata.shape.title.min(1),
}).strict();

async function documents(request: OwnerRequest) {
  const { user } = request;
  if (!isCompanyOwner(user)) {
    return NextResponse.json({ message: "Company owner access required." }, { status: 403 });
  }

  const db = (await connectDB()).connection.db!;
  const records = db.collection<StoredDocument>("company_documents");
  if (request.method === "GET") {
    const id = request.nextUrl.searchParams.get("file");
    if (id !== null) {
      const file = z.string().uuid().safeParse(id).success
        ? await records.findOne({ _id: id }, { projection: { name: 1, bytes: 1 } })
        : null;
      if (!file) return NextResponse.json({ message: "Document unavailable." }, { status: 404 });
      return download(file);
    }

    const items = await records.find({}, {
      projection: { title: 1, name: 1, category: 1, size: 1, uploadedBy: 1, uploadedAt: 1, archived: 1 },
    }).sort({ uploadedAt: -1 }).toArray();
    return NextResponse.json({ documents: items });
  }

  if (request.method === "PATCH") {
    const change = z.union([archiveChange, renameChange]).safeParse(await request.json().catch(() => null));
    if (!change.success) return NextResponse.json({ message: "Check the document title or archive request." }, { status: 400 });
    const update = change.data;
    const actor = String(user._id);
    const now = new Date();
    const result = "title" in update
      ? await records.updateOne({ _id: update.id, title: update.previousTitle }, {
          $set: { title: update.title, renamedBy: actor, renamedAt: now },
        })
      : await records.updateOne({ _id: update.id, archived: !update.archived }, {
          $set: { archived: update.archived, statusChangedBy: actor, statusChangedAt: now },
        });
    if (!result.matchedCount) {
      return NextResponse.json({ message: "This document has changed. Refresh the list and try again." }, { status: 409 });
    }
    return NextResponse.json("title" in update ? { title: update.title } : { archived: update.archived });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || form.getAll("file").length !== 1 || !(file instanceof File) || !file.size || file.size > maxDocumentBytes) {
    return NextResponse.json({ message: "Choose one non-empty file up to 4 MB." }, { status: 400 });
  }
  const input = metadata.safeParse({ title: form.get("title") ?? "", category: form.get("category") });
  if (!input.success) return NextResponse.json({ message: "Check the document title and category." }, { status: 400 });
  const [upload] = await readFiles(form).catch(() => []);
  if (!upload) return NextResponse.json({ message: "Use a filename of up to 180 characters." }, { status: 400 });

  const document: CompanyDocument = {
    _id: upload.id,
    name: upload.name,
    title: input.data.title || upload.name,
    category: input.data.category,
    size: upload.bytes.length,
    uploadedBy: user.name,
    uploadedAt: new Date().toISOString(),
    archived: false,
  };
  await records.insertOne({ ...document, bytes: new mongo.Binary(upload.bytes), uploaderId: String(user._id) });
  return NextResponse.json({ document }, { status: 201 });
}

export const GET = withAuth(documents);
export const POST = withAuth(documents);
export const PATCH = withAuth(documents);
