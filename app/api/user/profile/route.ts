import { NextRequest, NextResponse } from "next/server";
import { encryptIdentity } from "@/lib/profileIdentity";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import User, { IUser } from "@/models/User";
import { ensurePF, canReservePF } from "@/lib/staffNumber";
import { positionTitle } from "@/lib/businessCard";
import { personalIssues, getTemplates } from "@/lib/membershipDocuments";

type Request = NextRequest & { user: IUser };
const input = z.object({
  name: z.string().trim().min(2).max(50),
  phone: z.string().trim().regex(/^\+?[0-9]{7,15}$/),
  dateOfBirth: z.string().date().refine(d => d < new Date().toISOString().slice(0, 10)),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(1).max(80),
  postalCode: z.string().trim().min(1).max(16),
  idKind: z.enum(["Kenyan ID", "Passport"]),
  idNumber: z.string().trim().max(30),
});
const error = (message: string) => NextResponse.json({ message }, { status: 400 });

async function profile(request: Request) {
  const user = await User.findById(request.user._id).select("+dateOfBirth +country +city +postalCode +idKind");
  const [issues, templates] = await Promise.all([personalIssues(String(user._id)), getTemplates()]);
  const access = request.user.organization;
  // Only current appointments from the authenticated account, never system access or a reporting branch.
  const cardPositions = (access?.choices || []).flatMap(choice => choice.title && !choice.external
    ? [{ id: choice.id, title: positionTitle(choice.title, choice.department || ""), department: choice.department }] : []);
  const selected = cardPositions.findIndex(p => p.id === access?.selected);
  if (selected > 0) cardPositions.unshift(...cardPositions.splice(selected, 1));
  return NextResponse.json({ user: {
    cardPositions,
    issues, cardTemplate: templates.card,
    name: user.name, email: user.email, phone: user.phone, dateOfBirth: user.dateOfBirth,
    country: user.country, city: user.city, postalCode: user.postalCode, idKind: user.idKind,
    avatar: user.avatar, profileComplete: user.profileComplete, pfNumber: await ensurePF(user),
    multifactorAuthentication: !!user.multifactorAuthentication,
    role: user.role, canReservePF: canReservePF(user),
  } }, { headers: { "Cache-Control": "private, no-store" } });
}

async function save(request: Request) {
  const form = await request.formData().catch(() => null);
  if (!form) return error("Use the profile form.");
  const parsed = input.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) return error("Enter all details, a valid birth date and a phone number with 7 to 15 digits.");
  const { idNumber, ...details } = parsed.data;
  const user = request.user;
  const first = !user.profileComplete;
  if (first && !idNumber) return error("Enter your Kenyan ID or passport number.");
  if (idNumber && !(details.idKind === "Kenyan ID" ? /^\d{6,9}$/ : /^[A-Za-z0-9]{5,20}$/).test(idNumber)) {
    return error("Check your ID number or passport number.");
  }
  const file = form.get("photo");
  const changes: Record<string, unknown> = { ...details, profileComplete: true };
  if (file instanceof File && file.size) {
    if (file.size > 2 * 1024 * 1024) return error("Use a photo up to 2 MB.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const png = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
    const jpeg = bytes.subarray(0, 3).toString("hex") === "ffd8ff";
    if (!png && !jpeg) return error("Upload a PNG or JPEG photo.");
    changes.photo = bytes;
    changes.photoType = png ? "image/png" : "image/jpeg";
    changes.avatar = "/api/user/photo?id=" + user._id + "&v=" + Date.now();
  } else if (first) return error("Upload a profile photo.");
  if (idNumber) {
    changes.idNumber = encryptIdentity(String(user._id), idNumber);
  } else {
    const previous = await User.findById(user._id).select("+idKind");
    if (previous.idKind !== details.idKind) return error("Enter the new document number.");
  }
  await ensurePF(user);
  await User.updateOne({ _id: user._id }, { $set: changes }, { runValidators: true });
  return NextResponse.json({ message: "Profile saved." });
}

export const GET = withAuth(profile, { setup: true });
export const PUT = withAuth(save, { setup: true });
