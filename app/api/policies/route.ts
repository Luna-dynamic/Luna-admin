import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { getPolicy, Policy } from "@/lib/policies";
import type { IUser } from "@/models/User";

export async function GET() {
  return NextResponse.json(await getPolicy(), { headers: { "Cache-Control": "no-store" } });
}

const publication = z.object({
  version: z.number().int().positive(),
  terms: z.string().trim().min(1).max(50000),
  privacy: z.string().trim().min(1).max(50000),
});

export const POST = withAuth(async (request: NextRequest & { user: IUser }) => {
  const input = publication.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "Both documents are required." }, { status: 400 });
  const current = await getPolicy();
  const conflict = () => NextResponse.json({
    message: "Another administrator published changes. Copy your edits and reload before publishing."
  }, { status: 409 });
  if (!current || current.version !== input.data.version) return conflict();
  if (current.terms === input.data.terms && current.privacy === input.data.privacy) {
    return NextResponse.json({ message: "No changes to publish." }, { status: 400 });
  }
  const next = { ...input.data, version: current.version + 1 };
  try {
    await Policy.init();
    await Policy.create({ ...next, publisher: String(request.user._id) });
    return NextResponse.json(next);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return conflict();
    throw error;
  }
}, { roles: ["admin", "super_admin"] });
