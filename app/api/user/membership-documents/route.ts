import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { membershipFiles, personalFile, pdfResponse, renderMembership, type CompletedRegistration } from "@/lib/membershipDocuments";
import { organizationStore } from "@/lib/organizationStore";
import { inTerm, guestRoles } from "@/lib/organization";
import User, { type IUser } from "@/models/User";

export const GET = withAuth(async ({ user, nextUrl }: NextRequest & { user: IUser }) => {
  const type = nextUrl.searchParams.get("document");
  if (type !== "certificate" && type !== "agreement") return new NextResponse(null, { status: 400 });
  const holder = String(user._id);
  const key = nextUrl.searchParams.get("issue");
  const preview = nextUrl.searchParams.get("preview");
  if (preview) {
    const { company, connection } = await organizationStore();
    const state = await company.findOne({ _id: "company" }, { projection: { positions: 1 } });
    const role = state?.positions.find(p => p.id === preview && p.holder === holder && inTerm(p));
    if (!role || !user.profileComplete || !user.pfNumber ||
        (role.projectRole && (guestRoles as readonly string[]).includes(role.projectRole))) {
      return new NextResponse(null, { status: 403 });
    }
    const parent = state?.positions.find(p => p.id === role.parent);
    const supervisor = parent?.holder ? await User.findById(parent.holder).select("name") : null;
    const registration = await connection.db!.collection<CompletedRegistration>("registration_records")
      .findOne({ holder, position: role.id }, { projection: { project: 1 }, sort: { completedAt: -1 } });
    const draft = await renderMembership(undefined, user, role,
      supervisor?.name || parent?.title || "Founders", new Date().toISOString(), registration?.project, true);
    const response = pdfResponse(type, draft.documents[type].buffer);
    response.headers.set("Content-Disposition", 'inline; filename="' + type + '-preview.pdf"');
    return response;
  }
  const file = key ? await personalFile(holder, key, type) : (await membershipFiles(holder))?.[type];
  return file ? pdfResponse(type, file.buffer) : new NextResponse(null, { status: 404 });
}, { setup: true });
