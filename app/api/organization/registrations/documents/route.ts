import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { registrationAccess } from "@/lib/registrations";
import { inTerm } from "@/lib/organization";
import { membershipFiles, pdfResponse, type CompletedRegistration, type MembershipIssue } from "@/lib/membershipDocuments";
import User, { type IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  const { company, connection } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state || !registrationAccess(user, state).hr) return NextResponse.json({ message: "Select an active HR position." }, { status: 403 });
  const holder = nextUrl.searchParams.get("holder");
  const document = nextUrl.searchParams.get("document");
  if (holder || document) {
    if (!holder || !/^[a-f0-9]{24}$/.test(holder) || (document !== "certificate" && document !== "agreement")) {
      return new NextResponse(null, { status: 400 });
    }
    const file = (await membershipFiles(holder))?.[document];
    return file ? pdfResponse(document, file.buffer) : new NextResponse(null, { status: 404 });
  }
  const db = connection.db!;
  const projection = { holder: 1, position: 1, documentVersion: 1, _id: 0 };
  const [registrations, issued] = await Promise.all([
    db.collection<CompletedRegistration>("registration_records").find({}, { projection }).sort({ completedAt: 1 }).toArray(),
    db.collection<MembershipIssue>("membership_issues").find({}, { projection }).toArray(),
  ]);
  const byHolder = new Map<string, Pick<CompletedRegistration, "position" | "documentVersion">>(issued.map(item => [item.holder, item]));
  for (const item of registrations) {
    if (item.documentVersion) byHolder.set(item.holder, item);
  }
  const positions = state.positions.filter(p => p.rank > 0 && p.rank < 8 && inTerm(p));
  const members = new Set([...positions.map(p => p.holder), ...registrations.map(r => r.holder), ...byHolder.keys()]);
  const users = await User.find({ _id: { $in: [...members] } })
    .select("name email pfNumber isActive isEmailVerified profileComplete").sort({ name: 1 }).lean<IUser[]>();
  const rows = users.map(person => {
    const id = String(person._id);
    const record = byHolder.get(id);
    const roles = positions.filter(p => p.holder === id).map(p => ({ id: p.id, title: p.title, department: p.department }));
    const blocked = !person.isActive || !person.isEmailVerified ? "An active account and verified email are required." :
      !record && !roles.length ? "An active company position is required." :
      !record && (!person.profileComplete || !person.pfNumber) ? "Complete the member profile and PF number first." : "";
    return { id, name: person.name, email: person.email, pfNumber: person.pfNumber, roles, blocked,
      position: record?.position, version: record?.documentVersion };
  });
  return NextResponse.json({ rows }, { headers: { "Cache-Control": "private, no-store" } });
});
