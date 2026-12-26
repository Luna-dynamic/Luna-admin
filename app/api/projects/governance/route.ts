import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { changeProject } from "@/lib/projectMutation";
import { govern, projectAction } from "@/lib/projectGovernance";
import type { IUser } from "@/models/User";

export const POST = withAuth(async (request: NextRequest & { user: IUser }) => {
  const parsed = projectAction.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Check " + parsed.error.issues[0].path.slice(1).join(" · ") + " and try again." }, { status: 400 });
  const { project, revision, command } = parsed.data;
  return changeProject(request.user, project, revision, (p, session) => govern(request.user, p, session, command));
});
