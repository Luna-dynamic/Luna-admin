import { randomUUID, timingSafeEqual } from "node:crypto";
import { mongo } from "mongoose";
import { z } from "zod";
import { organizationStore } from "@/lib/organizationStore";
import { inTerm } from "@/lib/organization";
import {
  teamAddress,
  outside,
  externalContact,
  type Contact,
} from "@/lib/lunaMail";
import type { Message } from "@/lib/mailStore";
import { download, readFiles } from "@/lib/projectFiles";
import { ProjectError } from "@/lib/projectMutation";
import User from "@/models/User";
import Notification from "@/models/Notification";

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
const uuid = z.string().uuid();
const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("directory") }),
  z.object({ action: z.literal("claim") }),
  z.object({ action: z.literal("file"), id: uuid, claim: uuid, file: uuid }),
  z.object({
    action: z.literal("finish"),
    id: uuid,
    claim: uuid,
    status: z.enum(["submitted", "failed", "uncertain", "queued"]),
  }),
]);
const incoming = z.object({
  id: uuid,
  recipient: z.string().toLowerCase().email(),
  sender: z.string().refine(outside),
  subject: z
    .string()
    .max(200)
    .regex(/^[^\r\n\x00]*$/),
  body: z.string().max(50000),
});

async function directory(store: Awaited<ReturnType<typeof organizationStore>>) {
  const state = await store.company.findOne(
    { _id: "company" },
    { projection: { positions: 1 } },
  );
  if (!state) return [];
  const active = state.positions.filter(
    (p) =>
      inTerm(p) &&
      (p.rank !== 8 ||
        ["Director", "Shareholder"].includes(p.projectRole || "")),
  );
  const rows = await store.connection
    .db!.collection<{ _id: string; address: string }>("mail_accounts")
    .find({ disabled: false, naming: { $exists: true } })
    .toArray();
  const people = await User.find({
    isActive: true,
    isEmailVerified: true,
    profileComplete: true,
    _id: { $in: rows.map((a) => a._id) },
    $or: [
      { _id: { $in: active.map((p) => p.holder) } },
      { role: { $in: ["admin", "super_admin"] } },
    ],
  })
    .select("_id name")
    .lean<{ _id: unknown; name: string }[]>();
  const contacts: Contact[] = [];
  for (const p of people) {
    const id = String(p._id),
      a = rows.find((r) => r._id === id);
    if (a)
      contacts.push({
        id,
        address: a.address,
        name: p.name,
        title: "Team member",
      });
  }
  return contacts;
}

export async function POST(req: Request) {
  const secret = process.env.LUNA_MAIL_TOKEN;
  const received = Buffer.from(req.headers.get("authorization") || "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 48 ||
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return reply({}, 404);
  try {
    const store = await organizationStore();
    const { connection } = store;
    const messages = connection.db!.collection<Message>("mail_messages");
    if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      if (process.env.LUNA_EXTERNAL_RECEIVE !== "true") return reply({}, 503);
      const form = await req.formData();
      const data = incoming.parse(JSON.parse(String(form.get("data"))));
      const target = (await directory(store)).find(
        (c) => teamAddress(c.address) === data.recipient,
      );
      if (!target) return reply({ error: "Unknown recipient" }, 422);
      const from = externalContact(data.sender);
      const files = (await readFiles(form)).map((f) => ({
        ...f,
        size: f.bytes.length,
        bytes: new mongo.Binary(f.bytes),
      }));
      const subject = data.subject.trim() || "(No subject)";
      await connection.transaction(async (session) => {
        const prior = await messages.findOne(
          { _id: data.id },
          { session, projection: { _id: 1 } },
        );
        if (prior) return;
        await messages.insertOne(
          {
            _id: data.id,
            from,
            to: [target],
            at: new Date(),
            subject,
            body: data.body,
            draft: false,
            revision: 1,
            files,
            readBy: [],
            trashed: [],
            starred: [],
          },
          { session },
        );
        await Notification.create(
          [
            {
              type: "new_message",
              title: "Luna Mail · External sender",
              message: subject,
              actor: {
                userId: "000000000000000000000000",
                name: from.address,
                email: from.address,
              },
              recipient: {
                userId: target.id,
                name: target.name,
                email: target.address,
              },
              actionUrl: "/dashboard/mail?message=" + data.id,
              metadata: { lunaMail: true, mailId: data.id },
            },
          ],
          { session },
        );
      });
      return reply({ ok: true });
    }
    const command = requestSchema.parse(await req.json());
    if (command.action === "directory")
      return reply({
        addresses: (await directory(store)).map((c) => teamAddress(c.address)),
      });
    if (command.action === "finish") {
      const result = await messages.updateOne(
        { _id: command.id, claim: command.claim, delivery: "submitting" },
        {
          $set: { delivery: command.status },
          $unset: { claim: "", claimedAt: "" },
        },
      );
      return reply(
        { ok: !!result.matchedCount },
        result.matchedCount ? 200 : 409,
      );
    }
    if (process.env.LUNA_EXTERNAL_SEND !== "true") return reply({}, 503);
    if (command.action === "file") {
      const m = await messages.findOne({
        _id: command.id,
        claim: command.claim,
        delivery: "submitting",
        draft: false,
      });
      const file = m?.files.find((f) => f.id === command.file);
      return file ? download(file) : reply({}, 404);
    }
    // A crash after Postfix accepts a job must never cause an automatic duplicate.
    await messages.updateMany(
      {
        delivery: "submitting",
        claimedAt: { $lt: new Date(Date.now() - 900000) },
      },
      { $set: { delivery: "uncertain" }, $unset: { claim: "", claimedAt: "" } },
    );
    const claim = randomUUID();
    const m = await messages.findOneAndUpdate(
      { delivery: "queued", draft: false },
      { $set: { delivery: "submitting", claim, claimedAt: new Date() } },
      {
        sort: { at: 1 },
        returnDocument: "after",
        projection: { "files.bytes": 0 },
      },
    );
    if (!m) return reply({ job: null });
    const recipients = m.to.map((c) => c.address).filter(outside);
    if (
      !recipients.length ||
      !(await directory(store)).some(
        (c) => c.id === m.from.id && c.address === m.from.address,
      )
    ) {
      await messages.updateOne(
        { _id: m._id, claim },
        { $set: { delivery: "failed" }, $unset: { claim: "", claimedAt: "" } },
      );
      return reply({ job: null });
    }
    return reply({
      job: {
        id: m._id,
        claim,
        from: teamAddress(m.from.address),
        recipients,
        subject: m.subject,
        body: m.body,
        signature: m.signature?.replaceAll(
          m.from.address,
          teamAddress(m.from.address),
        ),
        files: m.files,
      },
    });
  } catch (e) {
    if (e instanceof ProjectError) return reply({}, e.status);
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return reply({}, 400);
    return reply({}, 503);
  }
}
