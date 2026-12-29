import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { getTemplates, pdfResponse, templateStore } from "@/lib/membershipDocuments";
import { membershipPDFs } from "@/lib/membershipPDF";
import { sampleMember, templateSchema } from "@/lib/membershipTemplates";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const access = { roles: ["admin", "super_admin"] };
const conflict = () => NextResponse.json({ message: "Another administrator published a new version. Save your edits and reload." }, { status: 409 });

export const GET = withAuth(async () => NextResponse.json(await getTemplates(), {
  headers: { "Cache-Control": "private, no-store" },
}), access);

export const POST = withAuth(async (request: Request) => {
  const body = await request.json().catch(() => null);
  const parsed = templateSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ message: "Check " + (issue.path[0] || "the template") + ". " + issue.message }, { status: 400 });
  }
  const preview = request.nextUrl.searchParams.get("preview");
  if (preview && preview !== "certificate" && preview !== "agreement") {
    return NextResponse.json({ message: "Choose a document to preview." }, { status: 400 });
  }
  const current = await getTemplates();
  const draft = { ...parsed.data, card: body.card ?? current.card };
  if (!preview && current.version !== draft.version) return conflict();
  if (!preview && JSON.stringify(draft) === JSON.stringify(templateSchema.parse(current))) {
    return NextResponse.json({ message: "No changes to publish." }, { status: 400 });
  }
  let files;
  try {
    files = await membershipPDFs(draft, sampleMember);
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error && error.message.startsWith("Shorten ") ?
      error.message : "Unable to generate the PDFs. Check the template and try again." }, { status: 400 });
  }
  if (preview === "certificate" || preview === "agreement") return pdfResponse(preview, files[preview]);
  const published = { ...draft, version: draft.version + 1 };
  try {
    const collection = await templateStore();
    await collection.insertOne({ ...published, _id: published.version, publisher: String(request.user._id), publishedAt: new Date() });
    return NextResponse.json(published);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return conflict();
    throw error;
  }
}, access);
