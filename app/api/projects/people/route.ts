import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { connectDB } from "@/lib/db";
import { getProject, rightsFor } from "@/lib/projectAccess";
import { candidates, canUseDirectory } from "@/lib/projectDirectory";
import type { IUser } from "@/models/User";

export const GET = withAuth(async ({ nextUrl, user }: NextRequest & { user: IUser }) => {
  await connectDB();
  const project = await getProject(user, nextUrl.searchParams.get("project") || "");
  if (!project) return NextResponse.json({ message: "Project unavailable." }, { status: 404 });
  const guests = nextUrl.searchParams.get("guests") === "true";
  if (guests ? !rightsFor(user, project).share : !canUseDirectory(user, project)) {
    return NextResponse.json({ message: "Directory unavailable." }, { status: 403 });
  }
  const people = await candidates();
  return NextResponse.json({ people: guests ? people.guests : people.staff });
});
