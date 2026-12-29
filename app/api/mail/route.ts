import { mongo } from "mongoose";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api-middleware";
import {
  domain,
  outside,
  teamAddress,
  externalContact,
  localPattern,
  reservedLocal,
  folderScope,
  folders,
  mailScope,
  type Contact,
} from "@/lib/lunaMail";
import { mailStore, type Message } from "@/lib/mailStore";
import { ProjectError, requireProject as check } from "@/lib/projectMutation";
import { readFiles, download } from "@/lib/projectFiles";
import type { IUser } from "@/models/User";
import Notification from "@/models/Notification";

type RequestWithUser = NextRequest & { user: IUser };
type Store = Awaited<ReturnType<typeof mailStore>>;
const externalEnabled = () =>
  process.env.LUNA_EXTERNAL_SEND === "true" &&
  (process.env.LUNA_MAIL_TOKEN?.length ?? 0) >= 48;
const uuid = z.string().uuid();
const member = z.string().regex(/^[a-f0-9]{24}$/);
const compose = z
  .object({
    id: uuid,
    revision: z.number().int().nonnegative(),
    draft: z.boolean(),
    to: z.array(z.union([member, z.string().refine(outside)])).max(50),
    subject: z
      .string()
      .trim()
      .max(200)
      .regex(/^[^\r\n\x00]*$/),
    body: z.string().max(50000),
    signature: z.boolean(),
    keep: z.array(uuid).max(5),
    source: uuid.optional(),
  })
  .strict();
const change = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("account"),
      id: member,
      address: z.string(),
      local: z.string().trim().toLowerCase().max(64).regex(localPattern),
      disabled: z.boolean(),
      previous: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.enum(["read", "unread", "star", "unstar", "trash", "restore"]),
      id: uuid,
    })
    .strict(),
]);
function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
function route(handler: (req: RequestWithUser, s: Store) => Promise<Response>) {
  return withAuth(async (req: RequestWithUser) => {
    try {
      return await handler(req, await mailStore(req.user));
    } catch (e) {
      if (e instanceof ProjectError)
        return json({ message: e.message }, e.status);
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        return json(
          {
            message:
              "Check the recipients, subject and address format. Luna addresses cannot contain numbers.",
          },
          400,
        );
      if (e instanceof mongo.MongoServerError && e.code === 11000)
        return json(
          {
            message:
              "Address reserved or message already saved. Refresh and try again.",
          },
          409,
        );
      console.error(
        "Mail operation failed",
        e instanceof Error ? e.name : "unknown",
      );
      return json(
        { message: "Mail is temporarily unavailable. Refresh and try again." },
        500,
      );
    }
  });
}
function present(m: Message, id: string) {
  const { _id, readBy, starred, trashed, files, claim, claimedAt, ...fields } =
    m;
  return {
    ...fields,
    id: _id,
    read: readBy.includes(id),
    starred: starred.includes(id),
    trash: trashed.includes(id),
    files: files.map(({ id, name, size }) => ({ id, name, size })),
  };
}
export const GET = route(async (req, { messages, me, contacts, manage }) => {
  const params = req.nextUrl.searchParams;
  const id = params.get("id"),
    file = params.get("file");
  if (id) {
    const m = await messages.findOne(
      { _id: uuid.parse(id), ...mailScope(me.id) },
      file ? {} : { projection: { "files.bytes": 0 } },
    );
    check(m, "Message unavailable.", 404);
    if (!file) return json(present(m, me.id));
    const f = m.files.find((f) => f.id === file);
    check(f, "File unavailable.", 404);
    return download(f);
  }
  const folder = z.enum(folders).parse(params.get("folder") || "Inbox");
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .parse(params.get("page") || 1);
  const q = (params.get("q") || "").trim().slice(0, 100);
  const regex = new RegExp(q.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "i");
  const visible = folderScope(me.id, folder);
  const filter = q
    ? {
        $and: [
          visible,
          {
            $or: [
              "subject",
              "body",
              "from.name",
              "to.name",
              "from.address",
              "to.address",
            ].map((k) => ({ [k]: regex })),
          },
        ],
      }
    : visible;
  const [rows, total, unread] = await Promise.all([
    messages
      .find(filter, {
        projection: {
          "files.name": 1,
          "files.size": 1,
          "files.id": 1,
          from: 1,
          to: 1,
          at: 1,
          subject: 1,
          delivery: 1,
          revision: 1,
          draft: 1,
          readBy: 1,
          starred: 1,
          trashed: 1,
          body: { $substrCP: ["$body", 0, 160] },
        },
      })
      .sort({ at: -1, _id: -1 })
      .skip((page - 1) * 20)
      .limit(20)
      .toArray(),
    messages.countDocuments(filter),
    messages.countDocuments({
      ...folderScope(me.id, "Inbox"),
      readBy: { $ne: me.id },
    }),
  ]);
  return json({
    me,
    contacts,
    manage,
    external: externalEnabled(),
    messages: rows.map((m) => present(m, me.id)),
    total,
    unread,
  });
});
const person = (p: Contact) => ({
  userId: p.id,
  name: p.name,
  email: p.address,
});
export const POST = route(
  async (req, { messages, me, contacts, connection }) => {
    const form = await req.formData();
    const data = compose.parse(JSON.parse(String(form.get("data"))));
    const to = [...new Set(data.to)].map((id) => {
      if (outside(id)) {
        check(externalEnabled(), "External delivery is not enabled.", 400);
        return externalContact(id);
      }
      const p = contacts.find((c) => c.id === id && !c.disabled);
      check(p && p.id !== me.id, "Select available team members only.", 400);
      return p;
    });
    const internal = to.filter((p) => !outside(p.id));
    const outgoing = internal.length !== to.length && !data.draft;
    if (!data.draft)
      check(
        to.length &&
          data.subject &&
          (data.body.trim() || data.keep.length || form.has("file")),
        "Add recipients, a subject and a message or file.",
        400,
      );
    const files: Message["files"] = [];
    if (data.keep.length) {
      const source = await messages.findOne({
        _id: uuid.parse(data.source),
        ...mailScope(me.id),
      });
      check(source, "Attachment source unavailable.", 404);
      files.push(...source.files.filter((f) => data.keep.includes(f.id)));
      check(
        files.length === data.keep.length,
        "Attachments changed. Reopen the message.",
        409,
      );
    }
    for (const f of await readFiles(form))
      files.push({
        ...f,
        size: f.bytes.length,
        bytes: new mongo.Binary(f.bytes),
      });
    check(
      files.length <= 5 && files.reduce((n, f) => n + f.size, 0) <= 4194304,
      "Attach up to five files totaling 4 MB.",
      400,
    );
    const { id, revision, subject, body, draft } = data;
    const fields = {
      ...(outgoing ? { delivery: "queued" as const } : {}),
      from: me,
      to,
      subject,
      body,
      draft,
      files,
      at: new Date(),
      revision: revision + 1,
      signature: data.signature
        ? [
            me.name,
            me.title,
            "Luna Dynamics",
            outgoing ? teamAddress(me.address) : me.address,
          ].join("\n")
        : "",
    };
    await connection.transaction(async (session) => {
      if (outgoing) {
        const limits = connection.db!.collection<{
          _id: string;
          count: number;
          expires: Date;
        }>("mail_limits");
        const bucket = await limits.findOneAndUpdate(
          { _id: me.id + ":" + Math.floor(Date.now() / 3600000) },
          {
            $inc: { count: to.length - internal.length },
            $set: { expires: new Date(Date.now() + 86400000) },
          },
          { upsert: true, returnDocument: "after", session },
        );
        check(
          bucket && bucket.count <= 100,
          "Hourly external recipient limit reached.",
          429,
        );
      }
      if (!revision)
        await messages.insertOne(
          { _id: id, ...fields, starred: [], readBy: [me.id], trashed: [] },
          { session },
        );
      else {
        const result = await messages.updateOne(
          {
            _id: id,
            "from.id": me.id,
            draft: true,
            revision,
            trashed: { $ne: me.id },
          },
          { $set: fields },
          { session },
        );
        check(
          result.matchedCount,
          "Draft changed or already sent. Reopen it before editing.",
          409,
        );
      }
      if (!draft && internal.length)
        await Notification.insertMany(
          internal.map((p) => ({
            type: "new_message",
            title: ("Luna Mail from " + me.name).slice(0, 190),
            message: subject,
            recipient: person(p),
            actor: person(me),
            actionUrl: "/dashboard/mail?message=" + id,
            metadata: { lunaMail: true, mailId: id },
          })),
          { session },
        );
    });
    return json({ id, outgoing });
  },
);
export const PATCH = route(
  async (req, { messages, me, manage, contacts, accounts }) => {
    const data = change.parse(await req.json());
    if (data.action === "account") {
      check(manage, "Super Admin system access required.");
      check(
        contacts.some((c) => c.id === data.id) &&
          !(data.id === me.id && data.disabled),
        "You cannot suspend yourself or change an unknown account.",
        400,
      );
      check(!reservedLocal(data.local), "Reserved address.", 400);
      const address = data.local + domain;
      const result = await accounts.updateOne(
        { _id: data.id, address: data.address, disabled: data.previous },
        {
          $set: {
            address,
            ...(address !== data.address ? { naming: "manual" as const } : {}),
            disabled: data.disabled,
            changedBy: me.id,
            changedAt: new Date(),
          },
          $addToSet: { reserved: address },
        },
      );
      check(
        result.matchedCount,
        "Account changed. Refresh and try again.",
        409,
      );
    } else {
      const field = (
        {
          star: "starred",
          unstar: "starred",
          read: "readBy",
          unread: "readBy",
          trash: "trashed",
          restore: "trashed",
        } as const
      )[data.action];
      const value = { [field]: me.id };
      const result = await messages.updateOne(
        { _id: data.id, ...mailScope(me.id) },
        ["star", "read", "trash"].includes(data.action)
          ? { $addToSet: value }
          : { $pull: value },
      );
      check(result.matchedCount, "Message unavailable.", 404);
      if (data.action === "read" || data.action === "trash")
        await Notification.updateMany(
          {
            "recipient.userId": me.id,
            "metadata.mailId": data.id,
            "metadata.lunaMail": true,
            isRead: false,
          },
          { $set: { isRead: true, readAt: new Date() } },
        );
    }
    return json({ ok: true });
  },
);
