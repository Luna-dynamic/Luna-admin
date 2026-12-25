// /app/api/auth/verify/route.ts or /pages/api/auth/verify.ts (depending on your setup)
import { sessionAccess } from "@/lib/organizationStore";
import { fullAdmin, canManageStaff, navigation } from "@/lib/access";
import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/auth'; // the one with Mongoose

export async function POST(request: NextRequest) {
  const authResult = await verifyAuthToken(request);
  const user = authResult.user;
  if (!user) return NextResponse.json({ success: false }, { status: 401 });
  return NextResponse.json({
    success: true, user: { ...sessionAccess(user), id: String(user._id), role: user.role, profileComplete: !!user.profileComplete, fullAdmin: fullAdmin(user), canManageStaff: canManageStaff(user), navigation: navigation(user) },
  });
}
