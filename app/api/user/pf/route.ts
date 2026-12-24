import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-middleware";
import { canReservePF, companyEmail } from "@/lib/staffNumber";
import User, { IUser } from "@/models/User";
import { z } from "zod";

const schema = z.object({
  id: z.string().regex(/^[0-9a-f]{24}$/i),
  pfNumber: z.string().regex(/^LD[0-9]{3,8}0$/).refine(s => s !== "LD0000"),
  reason: z.string().trim().min(3).max(300),
});

async function reserve(request: NextRequest & { user: IUser }) {
  if (!canReservePF(request.user)) return NextResponse.json({ message: "Company Super Admin required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Enter a reserved number ending in zero and a reason." }, { status: 400 });
  const { id, pfNumber, reason } = parsed.data;
  try {
    const target = await User.findOneAndUpdate(
      { _id: id, email: { $ne: companyEmail }, isEmailVerified: true },
      { $set: { pfNumber }, $push: { accessHistory: { at: new Date(), name: request.user.name, reason, pfNumber } } },
      { new: true },
    );
    if (!target) return NextResponse.json({ message: "Select a verified member other than the company account." }, { status: 400 });
    return NextResponse.json({ message: pfNumber + " assigned." });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ message: "That PF number is already in use." }, { status: 409 });
    throw error;
  }
}
export const PUT = withAuth(reserve, { roles: ["super_admin"] });
