import { createHash, createHmac, randomInt } from "node:crypto";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { z } from "zod";
import { returnError } from "@/lib/response";
import { VerificationCodeType } from "@/models/VerificationCode";

export const newPassword = z.string().min(12).refine(value => Buffer.byteLength(value) <= 72);
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const generateVerificationCode = () => String(randomInt(100000, 1000000));
export const codeHash = (userId: string, code: string) =>
  createHmac("sha256", process.env.JWT_SECRET!).update(userId + ":" + code).digest("hex");

export function resetFilter(token: string) {
  const valid = { type: VerificationCodeType.PasswordReset, expiresAt: { $gt: new Date() } };
  if (/^[a-f0-9]{64}$/.test(token)) return { ...valid, code: digest(token) };
  // Honor outstanding links issued before the switch to random tokens.
  if (/^[a-f0-9]{24}$/.test(token)) return { ...valid, _id: token, code: { $exists: false } };
  return null;
}

export function crossOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return request.headers.get("sec-fetch-site") === "cross-site" ||
    (!!origin && origin !== request.nextUrl.origin);
}

const attempts = mongoose.models.AuthAttempt || mongoose.model("AuthAttempt", new mongoose.Schema({
  _id: String, count: Number, expiresAt: { type: Date, index: { expireAfterSeconds: 0 } },
}));

// Fixed windows are shared by all instances, including when Redis is unavailable.
export async function limitAuth(request: NextRequest, action: string, account: string, maximum = 8) {
  if (crossOrigin(request)) return returnError({ status: 403, message: "Origin denied" });
  const windowMs = 15 * 60 * 1000;
  const window = Math.floor(Date.now() / windowMs);
  const expiresAt = new Date((window + 1) * windowMs);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  for (const [key, limit] of [["ip:" + ip, 100], ["account:" + String(account).toLowerCase(), maximum]] as const) {
    const counter = await attempts.findOneAndUpdate(
      { _id: digest(action + ":" + window + ":" + key) },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true, new: true, setDefaultsOnInsert: false }
    );
    if (counter.count > limit) {
      const response = returnError({ status: 429, message: "Too many attempts. Please try again later." });
      response.headers.set("Retry-After", String(Math.ceil((expiresAt.getTime() - Date.now()) / 1000)));
      return response;
    }
  }
}
