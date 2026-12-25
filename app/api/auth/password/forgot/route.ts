import { randomBytes } from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import User from "@/models/User";
import VerificationCode, { VerificationCodeType } from "@/models/VerificationCode";
import { SendPWDResetEmail, sendPasswordChangedEmail } from "@/lib/email";
import { connectDB } from "@/lib/db";
import { Logger } from "@/lib/logger";
import { digest, limitAuth, newPassword, resetFilter } from "@/lib/security";

const invalid = () => NextResponse.json({ error: "This reset link is invalid or expired." }, { status: 400 });

export async function POST(request: NextRequest) {
  const parsed = z.string().trim().email().max(254).safeParse((await request.json().catch(() => null))?.email);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const email = parsed.data.toLowerCase();
  await connectDB();
  const blocked = await limitAuth(request, "reset-request", email, 3);
  if (blocked) return blocked;
  after(async () => {
    try {
      const user = await User.findOne({ email, isActive: true, isEmailVerified: true });
      if (!user) return;
      const token = randomBytes(32).toString("hex");
      const record = await VerificationCode.findOneAndUpdate(
        { userId: user._id, type: VerificationCodeType.PasswordReset },
        { $set: { code: digest(token), expiresAt: new Date(Date.now() + 30 * 60000) } },
        { new: true, upsert: true }
      );
      await SendPWDResetEmail({ name: user.name, email, token }).catch(async () => {
        await VerificationCode.deleteOne({ _id: record._id, code: digest(token) });
      });
    } catch {
      console.error("Password reset delivery failed");
    }
  });
  return NextResponse.json({ message: "If an eligible account exists, check your email for a reset link." });
}

export async function PATCH(request: NextRequest) {
  const parsed = z.object({ token: z.string(), newPassword }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Use at least 12 characters and at most 72 bytes." }, { status: 400 });
  const filter = resetFilter(parsed.data.token);
  if (!filter) return invalid();
  const db = await connectDB();
  const blocked = await limitAuth(request, "reset", parsed.data.token);
  if (blocked) return blocked;
  const updated = await db.connection.transaction(async session => {
    const record = await VerificationCode.findOneAndDelete(filter, { session });
    if (!record) return null;
    const user = await User.findOne({ _id: record.userId, isActive: true, isEmailVerified: true }).session(session);
    if (!user) return null;
    user.password = parsed.data.newPassword;
    user.sessionVersion++;
    await user.save({ session });
    await VerificationCode.deleteMany({ userId: user._id, type: { $in: [VerificationCodeType.PasswordReset, VerificationCodeType.Login] } }, { session });
    return { id: user._id, name: user.name, email: user.email };
  });
  if (!updated) return invalid();
  await Logger.security(request, updated.id, "update", "Password reset and sessions revoked");
  after(() => sendPasswordChangedEmail(updated).then(() => undefined, () => undefined));
  return NextResponse.json({ message: "Password updated successfully" });
}
