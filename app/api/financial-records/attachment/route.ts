import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { financialScope, projectRecordScope } from "@/lib/financialAudit";
import FinancialRecord from "@/models/FinancialRecord";
import type { IUser } from "@/models/User";

export const GET = withAuth(async (request: NextRequest & { user: IUser }) => {
  const id = request.nextUrl.searchParams.get("id") || "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse(null, { status: 404 });
  const record = await FinancialRecord.findOne({ ...financialScope(request.user), ...await projectRecordScope(request.user), "privateFiles.id": id }).select("+privateFiles");
  const file = record?.privateFiles?.find((p: { id: string }) => p.id === id);
  if (!file) return new NextResponse(null, { status: 404 });
  const name = record.attachments.find((a: { url: string }) => a.url.endsWith(id))?.filename || "attachment";
  return new NextResponse(new Uint8Array(file.data), { headers: {
    "Content-Type": file.type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)),
  } });
});
