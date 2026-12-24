import { financialProject } from "@/lib/financialAudit";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import User, { IUser } from "@/models/User";
import FinancialRecord from "@/models/FinancialRecord";
import { activeAssignments, external } from "@/lib/access";

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const input = z.object({ record: id, to: id, project: z.string().max(80) });
const unavailable = () => NextResponse.json({ message: "This record or finance assignment is unavailable." }, { status: 403 });

async function recipients(request: NextRequest) {
  const recordId = request.nextUrl.searchParams.get("id");
  if (!id.safeParse(recordId).success) return unavailable();
  await connectDB();
  const record = await FinancialRecord.findById(recordId).select("assignedTo project status");
  if (!record) return unavailable();
  const staff = await User.find({
    isActive: true, isEmailVerified: true, "assignments.department": "Finance & Accounts",
  }).select("name role assignments").lean<IUser[]>();
  const people = staff.filter(p => !external(p.role)).flatMap(p => activeAssignments(p)
    .filter(a => a.department === "Finance & Accounts" && (!record.project || record.project === a.project))
    .map(a => ({ id: String(p._id), name: p.name, position: a.position, project: a.project })));
  return NextResponse.json({ people, assignedTo: record.assignedTo, project: record.project || "" });
}

async function allocate(request: NextRequest & { user: IUser }) {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return unavailable();
  const { record, to, project } = parsed.data;
  await connectDB();
  if (project && !await financialProject(request.user, project, true)) return unavailable();
  const person = await User.findOne({ _id: to, isActive: true, isEmailVerified: true });
  if (!person || external(person.role) || !activeAssignments(person).some(a =>
    a.department === "Finance & Accounts" && a.project === project)) return unavailable();
  const result = await FinancialRecord.updateOne({
    _id: record, status: { $in: ["draft", "pending"] }, project: { $in: [null, "", project] },
  }, { $set: { assignedTo: person._id, project } });
  if (!result.matchedCount) return unavailable();
  return NextResponse.json({ message: "Assignment saved." });
}

export const GET = withAuth(recipients, { roles: ["admin", "super_admin"] });
export const PUT = withAuth(allocate, { roles: ["admin", "super_admin"] });
