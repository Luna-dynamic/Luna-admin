import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { allocateNumber } from "@/lib/documentNumbers";
import type { IUser } from "@/models/User";

async function issueNumber(request: NextRequest & { user: IUser }) {
  const body = await request.json().catch(() => null);
  const { kind, id, date } = body ?? {};
  if (
    (kind !== "invoice" && kind !== "claim") ||
    typeof id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
    typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
  ) {
    return NextResponse.json({ message: "Invalid document or date" }, { status: 400 });
  }

  return NextResponse.json({ number: await allocateNumber(kind, id, date, String(request.user._id)) });
}

export const POST = withAuth(issueNumber, { roles: ["admin", "super_admin"] });
