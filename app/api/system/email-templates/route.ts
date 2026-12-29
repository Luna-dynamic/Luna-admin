import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { assignmentStore, getAssignmentTemplates } from "@/lib/assignmentTemplateStore";
import { problem, publication } from "@/lib/assignmentTemplates";
import type { IUser } from "@/models/User";

const access = { roles: ["admin", "super_admin"] };
const conflict = () => NextResponse.json({ message: "Another admin published changes. Copy your draft and reload before publishing." }, { status: 409 });

export const GET = withAuth(async () => NextResponse.json(await getAssignmentTemplates(), {
  headers: { "Cache-Control": "private, no-store" },
}), access);

export const POST = withAuth(async (request: NextRequest & { user: IUser }) => {
  const parsed = publication.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Check the template, subject and message length." }, { status: 400 });
  const { kind, version, subject, body } = parsed.data;
  const message = problem(kind, { subject, body });
  if (message) return NextResponse.json({ message }, { status: 400 });
  const current = await getAssignmentTemplates();
  if (version !== current.version) return conflict();
  const published = { ...current, version: version + 1, [kind]: { subject, body } };
  try {
    const store = await assignmentStore();
    await store.insertOne({ ...published, _id: published.version, publisher: String(request.user._id), publishedAt: new Date() });
    return NextResponse.json(published);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return conflict();
    throw error;
  }
}, access);
