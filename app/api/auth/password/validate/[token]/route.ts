import { NextRequest, NextResponse } from "next/server";
import VerificationCode from "@/models/VerificationCode";
import { connectDB } from "@/lib/db";
import { limitAuth, resetFilter } from "@/lib/security";

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await connectDB();
  const blocked = await limitAuth(request, "validate", token);
  if (blocked) return blocked;
  const filter = resetFilter(token);
  if (!filter || !await VerificationCode.exists(filter)) {
    return NextResponse.json({ error: "Invalid or expired link" }, { status: 400 });
  }
  return NextResponse.json({ message: "The token is valid" });
}
