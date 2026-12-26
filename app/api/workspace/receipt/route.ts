import { allowedFile } from "@/lib/privateFiles";
import { projectRecordScope, financialScope, financialProject } from "@/lib/financialAudit";
import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import type { IUser } from "@/models/User";
import FinancialRecord from "@/models/FinancialRecord";

type Request = NextRequest & { user: IUser };
const denied = () => NextResponse.json({ message: "Receipt unavailable." }, { status: 403 });

// Keep receipts out of the public static directory. Check the parent record on every request.
async function receipt(request: Request) {
  const { user, nextUrl } = request;
  const id = nextUrl.searchParams.get("id");
  if (!id || !/^[a-f0-9]{24}$/i.test(id)) return denied();
  await connectDB();
  const scope = { ...financialScope(user), ...await projectRecordScope(user) };
  const record = await FinancialRecord.findOne({ _id: id, ...scope }).select("project submittedBy assignedTo status type").lean<{
    project: string; submittedBy: string; assignedTo?: string; status: string; type: string;
  }>();
  if (!record) return denied();
  const owner = String(record.submittedBy) === String(user._id) || String((record.submittedBy as unknown as { _id: string })?._id) === String(user._id);

  if (request.method === "GET") {
    const file = await FinancialRecord.findOne({ _id: id, ...scope }).select("+receipt");
    if (!file?.receipt) return NextResponse.json({ message: "No receipt attached." }, { status: 404 });
    return new NextResponse(new Uint8Array(file.receipt.data), {
      headers: { "Content-Type": file.receipt.type, "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  }
  if (!owner || record.status !== "draft" || (record.project && !await financialProject(user, record.project, true))) return denied();
  const form = await request.formData().catch(() => null);
  const file = form?.get("receipt");
  if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024 ||
      !record.project && !["application/pdf", "image/png", "image/jpeg"].includes(file.type)) {
    return NextResponse.json({ message: record.project ? "Choose a non-empty file up to 3 MB." : "Choose a PDF, PNG or JPEG up to 3 MB." }, { status: 400 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!record.project && !allowedFile(file.type, bytes)) return denied();
  const result = await FinancialRecord.updateOne(
    { _id: id, status: "draft", ...financialScope(user, true) },
    { $set: { receipt: { data: bytes, type: record.project ? "application/octet-stream" : file.type }, hasReceipt: true } },
  );
  return result.matchedCount ? NextResponse.json({ message: "Receipt saved." }) : denied();
}

export const GET = withAuth(receipt);
export const POST = withAuth(receipt);
