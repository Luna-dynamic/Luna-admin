import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { mongo, type ClientSession } from "mongoose";
import { organizationStore } from "@/lib/organizationStore";
import { inTerm, type Organization, type Position } from "@/lib/organization";
import { eligibleRegistration, isHrPosition, type Evidence, type Registration } from "@/lib/registrations";
import { download } from "@/lib/projectFiles";
import User, { type IUser } from "@/models/User";

export const applicantFields = "name email phone pfNumber createdAt profileComplete avatar +country +city +postalCode +dateOfBirth +idKind +idNumber";

export function profileVersion(person: IUser) {
  const fields = [person._id, person.name, person.email, person.phone, person.pfNumber, person.profileComplete,
    person.avatar, person.country, person.city, person.postalCode, person.dateOfBirth, person.idKind, person.idNumber];
  return createHmac("sha256", process.env.JWT_SECRET!).update("registration-profile:" + JSON.stringify(fields)).digest("hex");
}

// A change to an officer's account can change the recipients without changing the company revision.
export function reviewToken(person: IUser, actor: Position, revision: number, positions: Position[], accounts: Map<string, IUser>) {
  const recipients = positions.map(p => [p.id, p.holder, accounts.get(p.holder)?.name, accounts.get(p.holder)?.email]);
  return createHmac("sha256", process.env.JWT_SECRET!)
    .update(JSON.stringify(["registration-review", profileVersion(person), actor.id, actor.holder, revision, recipients])).digest("hex");
}

export function applicant(holder: string, session?: ClientSession) {
  return User.findOne({ ...eligibleRegistration, _id: holder }).select(applicantFields).session(session || null);
}

export async function officers(state: Organization, session?: ClientSession) {
  const positions = state.positions.filter(p => inTerm(p) && (p.rank <= 6 || isHrPosition(p)) &&
    !state.pending.some(r => r.target === p.id && r.kind === "delete"));
  const people = await User.find({ _id: { $in: positions.map(p => p.holder) }, isActive: true, isEmailVerified: true })
    .select("name email").session(session || null).lean<IUser[]>();
  const accounts = new Map(people.map(p => [String(p._id), p]));
  return { positions: positions.filter(p => accounts.has(p.holder)), accounts };
}

export async function evidenceFiles() {
  const { connection } = await organizationStore();
  return connection.db!.collection<Evidence & { holder: string; bytes: mongo.Binary }>("registration_files");
}

export async function downloadEvidence(item: Registration | undefined, id: string) {
  if (!item?.responses?.some(r => r.files.some(f => f.id === id))) return new NextResponse(null, { status: 404 });
  const files = await evidenceFiles();
  const file = await files.findOne({ holder: item.holder, id });
  return file ? download(file) : new NextResponse(null, { status: 404 });
}

export async function saveRegistration(state: Organization, item: Registration, session: ClientSession, complete = false) {
  const { company } = await organizationStore();
  const registrations = (state.registrations || []).filter(r => r.holder !== item.holder);
  if (!complete) registrations.push(item);
  const saved = await company.updateOne({ _id: "company", revision: state.revision }, {
    $set: { registrations, positions: state.positions }, $inc: { revision: 1 },
  }, { session });
  if (!saved.modifiedCount) throw new Error("Registration changed");
}
