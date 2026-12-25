import { NextRequest, NextResponse } from "next/server";
import { Logger } from "@/lib/logger";
import { crossOrigin } from "@/lib/security";
import { verifyAuthToken } from "@/lib/auth";
import User from "@/models/User";

export async function POST(request: NextRequest) {
  if (crossOrigin(request)) return NextResponse.json({ message: "Origin denied" }, { status: 403 });
  const { user } = await verifyAuthToken(request);
  if (!user) return NextResponse.json({ message: "Please sign in again." }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!user.organization?.choices.some(c => c.id === body?.id)) {
    return NextResponse.json({ message: "Choose one of your current positions." }, { status: 403 });
  }
  const result = await User.updateOne({ _id: user._id, sessionVersion: user.sessionVersion },
    { $set: { activePosition: body.id } });
  if (!result.matchedCount) return NextResponse.json({ message: "Sign in again." }, { status: 401 });
  if (body.id === "system" || user.organization.mode === "system") {
    await Logger.security(request, user._id, "update", body.id === "system" ? "Selected system access" : "Left system access");
  }
  return NextResponse.json({ success: true });
}
