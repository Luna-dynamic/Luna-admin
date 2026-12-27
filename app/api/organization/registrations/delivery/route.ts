import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import { organizationStore } from "@/lib/organizationStore";
import { registrationAccess } from "@/lib/registrations";
import { deliverNotices, hasNewerNotice, registrationEmailCopy } from "@/lib/registrationMail";
import Notification from "@/models/Notification";
import type { IUser } from "@/models/User";

type Request = NextRequest & { user: IUser };
type ProviderMail = { id: string; to: string[]; subject: string; created_at: string; last_event: string };

async function scope(user: IUser) {
  const { company } = await organizationStore();
  const state = await company.findOne({ _id: "company" });
  if (!state) return;
  const { actor, oversight } = registrationAccess(user, state);
  if (!oversight && !actor) return;
  return {
    "metadata.registrationMail": true,
    ...(!oversight && { "actor.userId": user._id }),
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

export const POST = withAuth(async (request: Request) => {
  const query = await scope(request.user);
  if (!query) return denied();
  const input = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).strict().safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ message: "Select an email to retry." }, { status: 400 });
  const item = await Notification.findOne({ ...query, _id: input.data.id, "metadata.emailStatus": { $in: ["retry", "failed", "pending"] } });
  if (!item || await hasNewerNotice(item)) {
    return NextResponse.json({ message: "Only the latest unsent message for this registration and recipient can be retried." }, { status: 409 });
  }
  await Notification.updateOne({ _id: item._id, "metadata.emailStatus": "failed" }, { $set: { "metadata.emailStatus": "retry" } });
  return NextResponse.json({ message: await deliverNotices(item.metadata!.registration, [input.data.id]) });
});
