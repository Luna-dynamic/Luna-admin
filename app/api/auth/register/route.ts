// @/app/api/auth/register/route.ts (Updated with Rate Limiting)
import { NextRequest } from 'next/server';
import { z } from 'zod';
import User from '@/models/User';
import VerificationCode, { VerificationCodeType } from '@/models/VerificationCode';
import { returnSuccess, returnError } from '@/lib/response';
import { connectDB } from '@/lib/db';
import { sendVerificationEmail } from '@/lib/email';
import { codeHash, generateVerificationCode, limitAuth, newPassword } from "@/lib/security";
import { checkUpstashRegistrationRateLimit, recordUpstashFailedRegistration } from '@/lib/rateLimiting/upstashRegistrationRateLimit';

import { getPolicy } from "@/lib/policies";

const registerSchema = z.object({
  agreed: z.literal(true),
  policyVersion: z.number().int().positive(),
  name: z.string().min(2).max(50),
  email: z.string().email(),
  password: newPassword,
  role: z.literal('normal').optional(),
});

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  try {
    await connectDB();
    
    if (body?.agreed !== true) {
      return returnError({ status: 400, message: "Please agree to the Terms of Service and Privacy Policy." });
    }
    const { name, email, password, policyVersion } = registerSchema.parse(body);

    const blocked = await limitAuth(request, "register", email, 3);
    if (blocked) return blocked;
    // Check rate limits BEFORE processing registration
    const rateLimitResult = await checkUpstashRegistrationRateLimit(request, email);
    
    if (!rateLimitResult.allowed) {
      let message = 'Too many registration attempts. Please try again later.';
      let retryAfter = 60 * 60; // 1 hour default
      
      if (rateLimitResult.isStrictBlocked) {
        message = 'IP temporarily blocked due to suspicious activity. Please try again in 24 hours.';
        retryAfter = 24 * 60 * 60; // 24 hours
      } else if (!rateLimitResult.ipLimit.allowed) {
        const resetTime = rateLimitResult.ipLimit.resetTime;
        retryAfter = Math.ceil((resetTime - Date.now()) / 1000);
        message = `Too many registration attempts from this IP. Please try again in ${Math.ceil(retryAfter / 60)} minutes.`;
      } else if (rateLimitResult.emailLimit && !rateLimitResult.emailLimit.allowed) {
        const resetTime = rateLimitResult.emailLimit.resetTime;
        retryAfter = Math.ceil((resetTime - Date.now()) / 1000);
        message = `Email has already been used for registration recently. Please try again in ${Math.ceil(retryAfter / 3600)} hours.`;
      }

      const response = returnError({
        message,
        status: 429,
      });
      
      response.headers.set('Retry-After', retryAfter.toString());
      response.headers.set('X-RateLimit-Limit', '3');
      response.headers.set('X-RateLimit-Remaining', '0');
      response.headers.set('X-RateLimit-Reset', rateLimitResult.ipLimit.resetTime.toString());
      
      return response;
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      // Record failed registration attempt for duplicate email
      await recordUpstashFailedRegistration(request, email, 'duplicate_email');
      
      return returnError({
        message: 'User already exists with this email',
        status: 400,
      });
    }

    const policy = await getPolicy();
    if (policy?.version !== policyVersion) {
      return returnError({ status: 409, message: "The policies changed. Please review the updated documents and agree again." });
    }

    // Create user
    const user = new User({
      name,
      email,
      password,
      role: 'normal',
      agreement: { version: policyVersion, acceptedAt: new Date() },
      isActive: true
    });

    await user.save();

    // Generate verification code
    const code = generateVerificationCode();
    const verificationCode = new VerificationCode({
      userId: user._id,
      type: VerificationCodeType.EmailVerification,
      code: codeHash(String(user._id), code),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
    });

    await verificationCode.save();

    // Send verification email
    try {
      await sendVerificationEmail(email, code);
    } catch (emailError) {
      // If email sending fails, we should still consider the registration successful
      // but log the error for monitoring
      console.error("Verification delivery failed");
    }

    // Return success response with rate limit headers
    const response = returnSuccess({
      message: 'Registration successful. Please check your email for verification code.',
      status: 201,
    });

    // Add rate limit headers for successful requests
    response.headers.set('X-RateLimit-Limit', '3');
    response.headers.set('X-RateLimit-Remaining', rateLimitResult.ipLimit.remainingAttempts.toString());
    response.headers.set('X-RateLimit-Reset', rateLimitResult.ipLimit.resetTime.toString());

    return response;
  } catch (error: any) {
    if (error.name === 'ZodError') {
      // Record failed registration for validation errors
      await recordUpstashFailedRegistration(request, body?.email || "", 'validation_error');
      
      return returnError({
        message: 'Invalid input data',
        error: error.errors,
        status: 400,
      });
    }

    // Record failed registration for server errors
    await recordUpstashFailedRegistration(request, body?.email || "", 'server_error');

    return returnError({
      message: 'Registration failed',
      error,
      status: 500,
    });
  }
}
