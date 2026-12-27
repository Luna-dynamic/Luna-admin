import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { membershipFiles, pdfResponse } from "@/lib/membershipDocuments";
import type { IUser } from "@/models/User";

export const GET = withAuth(async ({ user, nextUrl }: NextRequest & { user: IUser }) => {
  const type = nextUrl.searchParams.get("document");
  if (type !== "certificate" && type !== "agreement") return new NextResponse(null, { status: 400 });
  const files = await membershipFiles(String(user._id));
  return files?.[type] ? pdfResponse(type, files[type].buffer) : new NextResponse(null, { status: 404 });
});
