import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { limitAuth } from "@/lib/security";
import { returnError, returnSuccess } from "@/lib/response";
import { connectDB } from "@/lib/db";
import User, { type IUser } from "@/models/User";
import Log from "@/models/Log";
import VerificationCode, { VerificationCodeType } from "@/models/VerificationCode";

const input = z.object({
  password: z.string().min(1).max(1024), reason: z.string().trim().min(3).max(500),
  version: z.number().int().nonnegative(),
}).strict();

async function revoke(request: NextRequest & { user: IUser }, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = request.user;
  const body = input.safeParse(await request.json().catch(() => null));
  if (!body.success || !/^[a-f0-9]{24}$/i.test(id)) {
    return returnError({ status: 400, message: "Enter your password and a reason for ending these sessions." });
  }
  if (id === String(actor._id)) return returnError({ status: 403, message: "Use Sign out in your profile." });
  const blocked = await limitAuth(request, "revoke", actor._id, 5);
  if (blocked) return blocked;
  const account = await User.findOne({ _id: actor._id, sessionVersion: actor.sessionVersion }).select("+password");
  if (!account || !await account.comparePassword(body.data.password)) {
    return returnError({ status: 403, message: "Current password is incorrect." });
  }
  const db = await connectDB();
  const changed = await db.connection.transaction(async session => {
    const result = await User.updateOne({ _id: id, role: { $ne: "super_admin" }, sessionVersion: body.data.version },
      { $inc: { sessionVersion: 1 }, $set: { activePosition: "" } }, { session });
    if (!result.modifiedCount) return false;
    await VerificationCode.deleteMany({ userId: id, type: { $in: [VerificationCodeType.Login, VerificationCodeType.PasswordReset] } }, { session });
    await Log.create([{
      action: "logout", entity: "User", entityId: id, performedBy: actor._id, severity: "high",
      metadata: { reason: "Sessions revoked · " + body.data.reason, changes: ["sessionVersion"] },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown",
    }], { session });
    return true;
  });
  return changed ? returnSuccess({ message: "All sessions and outstanding recovery links have been revoked." })
    : returnError({ status: 409, message: "This account is protected or has changed. Refresh the user list." });
}

export const POST = withAuth(revoke, { roles: ["super_admin"] });
