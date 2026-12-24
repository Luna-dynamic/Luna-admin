import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { activeAssignments, external, permissions, workspaceTeams } from "@/lib/access";
import type { IUser } from "@/models/User";
import FinancialRecord from "@/models/FinancialRecord";

type Request = NextRequest & { user: IUser };
const denied = () => NextResponse.json({ message: "Receipt unavailable." }, { status: 403 });

// Keep receipts out of the public static directory. Check the parent record on every request.
async function receipt(request: Request) {
  const { user, nextUrl } = request;
  const id = nextUrl.searchParams.get("id");
  if (!id || !/^[a-f0-9]{24}$/i.test(id) || external(user.role)) return denied();
  await connectDB();
  const record = await FinancialRecord.findById(id).select("project submittedBy assignedTo status type").lean<{
    project: string; submittedBy: string; assignedTo?: string; status: string; type: string;
  }>();
  if (!record) return denied();
  const assignment = activeAssignments(user).find(a => a.department === "Finance & Accounts" && a.project === (record.project ?? ""));
  const assigned = [record.submittedBy, record.assignedTo].some(person => String(person) === String(user._id));
  const personal = !assignment && workspaceTeams(user).personal && record.type === "expenditure" &&
    String(record.submittedBy) === String(user._id);
  if (!personal && (!assignment || (!assigned && assignment.scope !== "team"))) return denied();
  const scope = personal ? { submittedBy: user._id, type: "expenditure" } : {
    project: assignment!.project || { $in: ["", null] },
    ...(assignment!.scope === "team" ? {} : { $or: [{ submittedBy: user._id }, { assignedTo: user._id }] }),
  };

  if (request.method === "GET") {
    const file = await FinancialRecord.findOne({ _id: id, ...scope }).select("+receipt");
    if (!file?.receipt) return NextResponse.json({ message: "No receipt attached." }, { status: 404 });
    return new NextResponse(new Uint8Array(file.receipt.data), {
      headers: { "Content-Type": file.receipt.type, "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  }
  if (!assigned || record.status !== "draft" || (!personal && !permissions(assignment!, user.role).includes("draft"))) return denied();
  const form = await request.formData().catch(() => null);
  const file = form?.get("receipt");
  if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024 ||
      !["application/pdf", "image/png", "image/jpeg"].includes(file.type)) {
    return NextResponse.json({ message: "Choose a PDF, PNG or JPEG up to 3 MB." }, { status: 400 });
  }
  const result = await FinancialRecord.updateOne(
    { _id: id, status: "draft", ...scope, $or: [{ submittedBy: user._id }, { assignedTo: user._id }] },
    { $set: { receipt: { data: Buffer.from(await file.arrayBuffer()), type: file.type }, hasReceipt: true } },
  );
  return result.matchedCount ? NextResponse.json({ message: "Receipt saved." }) : denied();
}

export const GET = withAuth(receipt);
export const POST = withAuth(receipt);
