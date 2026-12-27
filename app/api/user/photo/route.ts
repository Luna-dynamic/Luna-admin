import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import User, { IUser } from "@/models/User";
import { fullAdmin } from "@/lib/access";

async function photo(request: NextRequest & { user: IUser }) {
  const id = request.nextUrl.searchParams.get("id");
  const { user: viewer } = request;
  const access = viewer.organization;
  const inBranch = viewer.profileComplete && access?.mode === "position" &&
    (access.peopleDirectory || access.branch.some(position => position.holder === id));
  if (!id || !/^[a-f0-9]{24}$/i.test(id) || (String(viewer._id) !== id && !fullAdmin(viewer) && !inBranch)) {
    return new NextResponse(null, { status: 403 });
  }
  const user = await User.findById(id).select("+photo +photoType");
  if (!user?.photo) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(user.photo), {
    headers: { "Content-Type": user.photoType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
export const GET = withAuth(photo, { setup: true });
