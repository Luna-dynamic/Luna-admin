// @/app/api/auth/change-password/route.ts
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { returnSuccess, returnError } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { Logger } from "@/lib/logger";
import VerificationCode, { VerificationCodeType } from "@/models/VerificationCode";
import { limitAuth, newPassword } from "@/lib/security";
import { verifyAuthToken } from '@/lib/auth';

const changePasswordSchema = z.object({
  currentPassword: z.string(),
  newPassword,
});

export async function POST(request: NextRequest) {
  try {
    const db = await connectDB();

    const authResult = await verifyAuthToken(request);
    if (!authResult?.success) {
      return returnError({
        message: 'Unauthorized',
        status: 401,
      });
    }

    const blocked = await limitAuth(request, "change", String(authResult.user?._id));
    if (blocked) return blocked;
    const body = await request.json();
    const { currentPassword, newPassword } = changePasswordSchema.parse(body);

    const user = authResult.user!;
    const account = await (await import("@/models/User")).default.findOne({
      _id: user._id, sessionVersion: user.sessionVersion,
    }).select("+password");
    if (!account || !await account.comparePassword(currentPassword)) {
      return returnError({ status: 400, message: "Current password is incorrect" });
    }
    if (await account.comparePassword(newPassword)) {
      return returnError({ status: 400, message: "Choose a different password." });
    }
    account.password = newPassword;
    account.sessionVersion++;
    await db.connection.transaction(async session => {
      await account.save({ session });
      await VerificationCode.deleteMany({ userId: account._id, type: { $in: [
        VerificationCodeType.PasswordReset, VerificationCodeType.Login,
      ] } }, { session });
    });
    await Logger.security(request, user._id, "update", "Password changed and sessions revoked");
    return returnSuccess({
      message: 'Password changed successfully',
    });
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return returnError({
        message: 'Invalid input data',
        error: error.errors,
        status: 400,
      });
    }

    return returnError({
      message: 'Password change failed',
      error,
      status: 500,
    });
  }
}
