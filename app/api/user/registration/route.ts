import { after, NextRequest, NextResponse } from "next/server";
import { mongo } from "mongoose";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { awaitingAssignments, reviewCase, reviewers, stageOf, stages } from "@/lib/registrations";
import { applicant, downloadEvidence, evidenceFiles, officers, profileVersion, saveRegistration } from "@/lib/registrationStore";
import { notifyRegistration, sendRegistrationEmails } from "@/lib/registrationMail";
import { readFiles } from "@/lib/projectFiles";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
const fail = (message: string, status = 409) => NextResponse.json({ message }, { status });

export const GET = withAuth(async ({ user, nextUrl }: Request) => {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  const holder = String(user._id);
  if (!state || awaitingAssignments(state).has(holder)) return NextResponse.json({ active: false });
  const stored = state.registrations?.find(r => r.holder === holder);
  const item = stored && reviewCase((await officers(state)).positions, stored);
  const file = nextUrl.searchParams.get("file");
  if (file) return downloadEvidence(item, file);
  return NextResponse.json({
    active: true, stage: stageOf(item), request: item?.request, responses: item?.responses || [],
    revision: state.revision, profileComplete: !!user.profileComplete,
  });
}, { setup: true });

export const POST = withAuth(async (request: Request) => {
  const { user } = request;
  const holder = String(user._id);
  const form = await request.formData().catch(() => null);
  const message = form?.get("message") ?? "";
  if (!form || typeof message !== "string" || message.length > 1500) return fail("Check your reply and try again.", 400);
  const files = await readFiles(form).catch(() => null);
  if (!files) return fail("Choose up to five non-empty files totaling 4 MB.", 400);
  const { company, history, connection } = await organizationStore();
  const result = await connection.transaction(async session => {
    const state = await company.findOne({ _id: "company" }, { session });
    if (!state) return fail("Registration is unavailable.");
    const { positions, accounts } = await officers(state, session);
    const item = reviewCase(positions, state.registrations?.find(r => r.holder === holder));
    if (!item?.request || String(state.revision) !== form.get("revision") || awaitingAssignments(state).has(holder)) {
      return fail("Your registration has changed. Refresh to see the latest request.");
    }
    const person = await applicant(holder, session);
    if (!person) return fail("This registration is unavailable.", 403);
    const { kind } = item.request;
    if (kind === "declined" || kind === "hold") return fail("This registration is not accepting replies.", 403);
    if (kind === "documents" && !files.length) return fail("Attach the requested documents.", 400);
    if (kind === "profile" && (!person.profileComplete || profileVersion(person) === item.profileVersion)) {
      return fail("Save the requested profile changes before submitting your response.", 400);
    }
    if (kind !== "profile" && !message.trim() && !files.length) return fail("Enter your reply or attach a file.", 400);
    const recipients = reviewers(positions, item);
    if (!recipients.length) return fail("The reviewer is unavailable. Please contact HR.");
    if (files.length) {
      const collection = await evidenceFiles();
      await collection.insertMany(files.map(f => ({ holder, id: f.id, name: f.name, size: f.bytes.length,
        bytes: new mongo.Binary(f.bytes) })), { session });
    }
    const at = new Date().toISOString();
    item.responses = [...(item.responses || []), { at, message: message.trim() || (kind === "profile" ? "Profile updated." : ""),
      files: files.map(f => ({ id: f.id, name: f.name, size: f.bytes.length })) }];
    delete item.request;
    delete item.profileVersion;
    await saveRegistration(state, item, session);
    await history.insertOne({ at, by: holder, actor: person.name, position: recipients[0].id,
      subject: person.name, action: "Registration information received", message: stages[stageOf(item)] }, { session });
    await notifyRegistration(session, user, holder, recipients.map(p => ({
      recipient: accounts.get(p.holder)!, position: p.id, title: "Registration response received",
      message: person.name + " responded to your request. Open the profile to review the reply.",
    })));
    return NextResponse.json({ message: "Your reply was sent to the reviewer." });
  });
  if (result.ok) after(() => sendRegistrationEmails(holder).catch(() => console.error("Registration email delivery failed")));
  return result;
}, { setup: true });
