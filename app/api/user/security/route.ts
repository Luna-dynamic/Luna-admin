import type { NextRequest } from "next/server";
import type { IUser } from "@/models/User";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { Logger } from "@/lib/logger";
import { limitAuth } from "@/lib/security";
import { returnError, returnSuccess } from "@/lib/response";
import User from "@/models/User";

export const POST = withAuth(async (request: NextRequest & { user: IUser }) => {
  const input = z.object({ password: z.string().max(1024), enabled: z.boolean() }).safeParse(await request.json());
  if (!input.success) return returnError({ status: 400, message: "Enter your current password." });
  const blocked = await limitAuth(request, "security", String(request.user._id));
  if (blocked) return blocked;
  const match = { _id: request.user._id, sessionVersion: request.user.sessionVersion };
  const user = await User.findOne(match).select("+password");
  if (!user || !await user.comparePassword(input.data.password)) {
    return returnError({ status: 403, message: "Current password is incorrect." });
  }
  const result = await User.updateOne(match, {
    $set: { multifactorAuthentication: input.data.enabled }, $inc: { sessionVersion: 1 },
  });
  if (!result.modifiedCount) return returnError({ status: 409, message: "Sign in again to update your settings." });
  await Logger.security(request, user._id, "update", input.data.enabled ? "Two-step sign-in enabled" : "Two-step sign-in disabled");
  const response = returnSuccess({ message: "Security settings updated." });
  response.cookies.delete("auth-token");
  return response;
});
