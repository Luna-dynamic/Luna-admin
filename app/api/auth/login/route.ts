import { Logger } from "@/lib/logger";
import { loadAccess, sessionAccess } from "@/lib/organizationStore";
import { after } from "next/server";
import { sendBirthdays } from "@/lib/birthdays";
import { ensurePF } from "@/lib/staffNumber";
import { fullAdmin, canManageStaff, navigation } from "@/lib/access";

import { NextRequest } from 'next/server';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import User from '@/models/User';
import { returnSuccess, returnError } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { randomBytes } from "node:crypto";
import { codeHash, generateVerificationCode, limitAuth } from "@/lib/security";
import VerificationCode, { VerificationCodeType } from "@/models/VerificationCode";
import { sendLoginCode } from "@/lib/email";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().max(1024).optional(),
  code: z.string().regex(/^\d{6}$/).optional(),
});

export async function POST(request: NextRequest) {
  try {
    await connectDB();

    const body = await request.json().catch(() => null);
    const { email, password, code } = loginSchema.parse(body);
    const blocked = await limitAuth(request, code ? "login-code" : "login", email, code ? 5 : 10);
    if (blocked) return blocked;
    const user = await User.findOne({ email: email.toLowerCase() }).select("+password");
    const invalid = () => returnError({ message: "Invalid credentials or expired sign-in code.", status: 401 });
    if (!user) return invalid();
    if (!code && (!password || !await user.comparePassword(password))) {
      await Logger.security(request, user._id, "login", "Password check failed", "failed");
      return invalid();
    }

    // Check if email is verified
    if (!user.isEmailVerified) {
      await Logger.security(request, user._id, "login", "Unverified email", "failed");
      return returnError({
        message: 'Please verify your email before logging in',
        status: 401,
      });
    }

    if (!user.isActive) {
      await Logger.security(request, user._id, "login", "Inactive account", "failed");
      return returnError({
        message: "Your account is inactive. Please contact support for assistance.",
        status: 403
      });
    }

    if (code || user.multifactorAuthentication) {
      const challenge = request.cookies.get("login-challenge")?.value;
      const scope = String(user._id) + ":" + user.sessionVersion;
      if (code) {
        if (!user.multifactorAuthentication || !challenge) return invalid();
        const matched = await VerificationCode.findOneAndDelete({
          userId: user._id, type: VerificationCodeType.Login,
          code: codeHash(scope + ":" + challenge, code), expiresAt: { $gt: new Date() },
        });
        if (!matched) {
          await Logger.security(request, user._id, "login", "Sign-in code rejected", "failed");
          return invalid();
        }
      } else {
        const limited = await limitAuth(request, "login-email", email, 3);
        if (limited) return limited;
        const nonce = randomBytes(32).toString("hex");
        const pin = generateVerificationCode();
        const record = await VerificationCode.create({
          userId: user._id, type: VerificationCodeType.Login,
          code: codeHash(scope + ":" + nonce, pin), expiresAt: new Date(Date.now() + 600000),
        });
        try {
          await sendLoginCode(user.email, pin);
        } catch {
          await VerificationCode.deleteOne({ _id: record._id });
          return returnError({ status: 503, message: "Could not deliver the sign-in code. Please retry." });
        }
        const response = returnSuccess({ data: { requiresCode: true } });
        response.cookies.set("login-challenge", nonce, {
          httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
          maxAge: 600, path: "/api/auth/login",
        });
        return response;
      }
    }

    const pfNumber = await ensurePF(user);
    if (!process.env.CRON_SECRET) after(() => sendBirthdays().catch(() => console.error("Birthday check failed")));
    // A role change or suspension during login must invalidate the new session too.
    const updated = await User.findOneAndUpdate(
      { _id: user._id, sessionVersion: user.sessionVersion, isActive: true, isEmailVerified: true },
      { $inc: { sessionVersion: 1 }, $set: { activePosition: "", lastLogin: new Date() } },
      { new: true }
    );
    if (!updated) return invalid();
    user.sessionVersion = updated.sessionVersion;
    user.activePosition = "";
    user.lastLogin = updated.lastLogin;
    await loadAccess(user);
    await Logger.security(request, user._id, "login", code ? "Two-step sign-in" : "Password sign-in");

    // Generate JWT token
    const token = jwt.sign(
      {
        userId: user._id,
        email: user.email,
        role: user.role,
        sessionVersion: user.sessionVersion,
      },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' }
    );

    // Set HTTP-only cookie
    const response = returnSuccess({
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          ...sessionAccess(user),
          pfNumber, profileComplete: !!user.profileComplete,
          fullAdmin: fullAdmin(user),
          canManageStaff: canManageStaff(user),
          navigation: navigation(user),
          isActive: user.isActive,
          isEmailVerified: user.isEmailVerified,
          avatar: user.avatar,
          lastLogin: user.lastLogin,
        },
      },
      message: 'Login successful',
    });

    response.cookies.set('auth-token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });

    if (code) response.cookies.set("login-challenge", "", { path: "/api/auth/login", maxAge: 0 });
    return response;
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return returnError({
        message: 'Invalid input data',
        error: error.errors,
        status: 400,
      });
    }

    return returnError({
      message: 'Login failed',
      error,
      status: 500,
    });
  }
}
