import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { Resend } from "resend";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { registrationAccess } from "@/lib/registrations";
import { deliverNotices, hasNewerNotice, notifyRegistration, registrationEmailCopy } from "@/lib/registrationMail";
import { documentLabels, documentTypes } from "@/lib/membershipTemplates";
import { membershipRecord, renderMembership, type CompletedRegistration, type MembershipIssue } from "@/lib/membershipDocuments";
import { inTerm } from "@/lib/organization";
import User from "@/models/User";
import Notification from "@/models/Notification";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
type ProviderMail = { id: string; to: string[]; subject: string; created_at: string; last_event: string };

async function scope(user: IUser) {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return;
  const { actor, oversight, hr } = registrationAccess(user, state);
  if (!oversight && !actor) return;
  return {
    "metadata.registrationMail": true,
    ...(!oversight && { "actor.userId": user._id, ...(!hr && { "metadata.resendDocuments": { $exists: false } }) }),
  };
}

const denied = () => NextResponse.json({ message: "Email delivery is unavailable for your position." }, { status: 403 });

export const GET = withAuth(async ({ user }: Request) => {
  const query = await scope(user);
  if (!query) return denied();
  const notices = await Notification.find(query).sort({ createdAt: -1 }).limit(25)
    .select("title recipient.name recipient.email recipient.userId metadata createdAt").lean();
  const records = notices.map(item => ({
    id: String(item._id), recipient: item.recipient.name, at: item.createdAt,
    title: item.metadata?.emailStatus === "sent" && !item.metadata?.providerId ? item.title : registrationEmailCopy(item.title),
    status: String(item.metadata?.emailStatus || "pending"), problem: String(item.metadata?.emailProblem || ""),
    event: "", retry: false,
  }));
  let provider = "";
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) provider = "The mail service is missing its API key.";
  else if (notices.some(item => item.metadata?.emailStatus === "sent")) {
    try {
      // Earlier notifications did not store the provider's ID. Match only a unique, recent send.
      const mail = new Resend(key);
      const { data, error } = await mail.get<{ data: ProviderMail[] }>("/emails", { query: { limit: 100 } });
      if (error) provider = "Resend delivery records are unavailable for this API key. Accepted emails have no confirmed delivery status.";
      else {
        for (const [index, item] of notices.entries()) {
          if (item.metadata?.emailStatus !== "sent") continue;
          const candidates = data.data.filter(record => record.to.some(address => address.toLowerCase() === item.recipient.email.toLowerCase()) &&
            (item.metadata?.providerId ? record.id === item.metadata.providerId : record.subject === item.title &&
              Math.abs(Date.parse(record.created_at) - new Date(item.createdAt).getTime()) < 120000));
          if (candidates.length === 1) records[index].event = candidates[0].last_event;
        }
      }
    } catch {
      provider = "Resend delivery records are temporarily unavailable.";
    }
  }
  await Promise.all(notices.map(async (item, index) => {
    const record = records[index];
    if (!["failed", "retry", "pending"].includes(record.status)) return;
    if (await hasNewerNotice(item)) {
      record.status = "superseded";
      record.problem = "";
      return;
    }
    record.retry = true;
    if (record.status === "retry" && !record.problem) {
      record.problem = "The previous attempt failed. Retry to see the current delivery result.";
    }
  }));
  return NextResponse.json({ records, provider });
});

const documentRequest = z.object({
  holder: z.string().regex(/^[a-f0-9]{24}$/), position: z.string().uuid(), email: z.string().email(),
  documents: z.array(z.enum(documentTypes)).min(1).max(2).refine(items => new Set(items).size === items.length),
  requestId: z.string().uuid(), issue: z.boolean().optional(),
}).strict();

async function resendDocuments(user: IUser, input: z.infer<typeof documentRequest>) {
  const { company, connection, history } = await organizationStore();
  const { holder, position, email, documents, requestId, issue } = input;
  const selected = documentTypes.filter(type => documents.includes(type));
  const label = selected.map(type => documentLabels[type].toLowerCase()).join(" and ");
  // A repeated HTTP request must reuse the same outbox record and provider idempotency key.
  const id = createHash("sha256").update(JSON.stringify([user._id, holder, position, requestId])).digest("hex").slice(0, 24);
  try {
    const result = await connection.transaction(async session => {
      const state = await company.findOne({ _id: "company" }, { session });
      if (!state) return denied();
      const { actor, hr } = registrationAccess(user, state);
      if (!actor || !hr) return denied();
      if (await Notification.exists({ _id: id }).session(session)) return null;
      const person = await User.findOne({ _id: holder, isActive: true, isEmailVerified: true, email })
        .select("name email pfNumber phone profileComplete").session(session);
      if (!person) return NextResponse.json({ message: "Check the active account and verified email address." }, { status: 409 });
      const completed = await membershipRecord(holder, undefined, session);
      let version = completed?.documentVersion;
      if (issue) {
        if (completed || selected.length !== documentTypes.length) {
          return NextResponse.json({ message: "Refresh the member record. Existing originals must be resent." }, { status: 409 });
        }
        const role = state.positions.find(p => p.id === position && p.holder === holder && p.rank > 0 && p.rank < 8 && inTerm(p));
        if (!role || !person.profileComplete || !person.pfNumber) {
          return NextResponse.json({ message: "An active position, complete profile and PF number are required." }, { status: 409 });
        }
        const parent = state.positions.find(p => p.id === role.parent);
        const supervisor = parent?.holder ? await User.findById(parent.holder).select("name").session(session) : null;
        if (role.rank !== 1 && (!parent || !supervisor)) {
          return NextResponse.json({ message: "Assign a supervisor before issuing documents." }, { status: 409 });
        }
        const registrations = connection.db!.collection<CompletedRegistration>("registration_records");
        const registration = await registrations.findOne({ holder, position }, { session, sort: { completedAt: -1 } });
        const at = new Date().toISOString();
        const files = await renderMembership(session, person, role, supervisor?.name || "Founders", at, registration?.project);
        version = files.documentVersion;
        const issued = { ...files, issuedAt: at, issuedBy: actor.holder };
        if (registration) {
          const saved = await registrations.updateOne({ _id: registration._id, documentVersion: { $exists: false },
            documents: { $exists: false } }, { $set: issued }, { session });
          if (!saved.modifiedCount) return NextResponse.json({ message: "Documents already exist. Refresh to review them." }, { status: 409 });
        } else {
          await connection.db!.collection<MembershipIssue>("membership_issues").insertOne({
            _id: holder, holder, position, ...issued,
          }, { session });
        }
      } else if (!completed?.documentVersion || completed.position !== position || selected.some(type => !completed.documents?.[type])) {
        return NextResponse.json({ message: "The original PDFs are unavailable. Refresh the member record." }, { status: 409 });
      }
      await notifyRegistration(session, user, holder, [{
        recipient: person, position, requestId: id, documents: selected, title: "Your " + label,
        message: "We’ve attached your " + (issue ? "" : "original ") + label + ". You can also download " + (selected.length === 1 ? "it" : "them") + " from My profile.",
      }]);
      await history.insertOne({ at: new Date().toISOString(), actor: actor.title, actorId: actor.id, by: actor.holder,
        subject: person.name, position, action: issue ? "Membership documents issued" : "Membership documents requested for resend",
        message: label + " · Version " + version + " · " + person.email }, { session });
      return null;
    });
    if (result) return result;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    if (!await Notification.exists({ _id: id })) return NextResponse.json({ message: "Documents were already issued. Refresh the member record." }, { status: 409 });
  }
  const message = await deliverNotices(holder, [id]);
  const notice = await Notification.findById(id).select("metadata.emailStatus metadata.emailProblem").lean();
  const status = notice?.metadata?.emailStatus;
  const problem = notice?.metadata?.emailProblem;
  return NextResponse.json({ message: status === "sent" ? "Resend accepted the email for " + email + ". Delivery is unconfirmed." :
    problem ? problem + " Check Email delivery for details." : message, status });
}

export const POST = withAuth(async (request: Request) => {
  const body = await request.json().catch(() => null);
  const resend = documentRequest.safeParse(body);
  if (resend.success) return resendDocuments(request.user, resend.data);
  const query = await scope(request.user);
  if (!query) return denied();
  const input = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).strict().safeParse(body);
  if (!input.success) return NextResponse.json({ message: "Select an email to retry or choose the membership documents to send." }, { status: 400 });
  const item = await Notification.findOne({ ...query, _id: input.data.id, "metadata.emailStatus": { $in: ["retry", "failed", "pending"] } });
  if (item?.metadata?.resendDocuments && request.user.organization?.mode === "system") return denied();
  if (!item || await hasNewerNotice(item)) {
    return NextResponse.json({ message: "Only the latest unsent message for this registration and recipient can be retried." }, { status: 409 });
  }
  await Notification.updateOne({ _id: item._id, "metadata.emailStatus": "failed" }, { $set: { "metadata.emailStatus": "retry" } });
  return NextResponse.json({ message: await deliverNotices(item.metadata!.registration, [input.data.id]) });
});
