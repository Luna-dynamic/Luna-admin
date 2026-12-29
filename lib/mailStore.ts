import { mongo } from "mongoose";
import User, { type IUser } from "@/models/User";
import { organizationStore } from "./organizationStore";
import { inTerm } from "./organization";
import { fullAdmin } from "./access";
import { initialAddress, type Contact, type Letter } from "./lunaMail";
import { requireProject as check } from "./projectMutation";

export type Message = Omit<
  Letter,
  "id" | "at" | "files" | "read" | "starred" | "trash"
> & {
  _id: string;
  at: Date;
  files: (Letter["files"][number] & { bytes: mongo.Binary })[];
  readBy: string[];
  starred: string[];
  trashed: string[];
};
type Account = {
  _id: string;
  address: string;
  reserved: string[];
  disabled: boolean;
  changedBy?: string;
  changedAt?: Date;
};
let indexes: Promise<unknown> | undefined;
export async function mailStore(user: IUser) {
  const id = String(user._id);
  const { company, connection } = await organizationStore();
  const db = connection.db!;
  const accounts = db.collection<Account>("mail_accounts");
  const messages = db.collection<Message>("mail_messages");
  const state = await company.findOne(
    { _id: "company" },
    { projection: { positions: 1 } },
  );
  const positions = (state?.positions || []).filter(
    (p) =>
      inTerm(p) &&
      (p.rank !== 8 ||
        ["Director", "Shareholder"].includes(p.projectRole || "")),
  );
  const people = await User.find({
    isActive: true,
    isEmailVerified: true,
    profileComplete: true,
    ...(state
      ? {
          $or: [
            { _id: { $in: positions.map((p) => p.holder) } },
            { role: { $in: ["admin", "super_admin"] } },
          ],
        }
      : { role: { $in: ["admin", "super_admin", "moderator"] } }),
  })
    .select("_id name role")
    .sort({ _id: 1 })
    .lean<Pick<IUser, "_id" | "name" | "role">[]>();
  check(
    people.some((p) => String(p._id) === id),
    "Team membership required.",
  );
  await (indexes ??= Promise.all([
    accounts.createIndex({ reserved: 1 }, { unique: true }),
    messages.createIndex({ "from.id": 1, at: -1 }),
    messages.createIndex({ "to.id": 1, at: -1 }),
  ]).catch((err) => {
    indexes = undefined;
    throw err;
  }));
  // Bind every address permanently to an account, even after renames and departures.

  let known = new Map<string, Account>();
  for (let attempt = 0; attempt <= 2; attempt++) {
    const rows = await accounts.find({}).toArray();
    known = new Map(rows.map((a) => [a._id, a]));
    const missing = people.filter((p) => !known.has(String(p._id)));
    if (!missing.length) break;
    check(attempt < 2, "Mailbox setup is in progress. Please refresh.", 503);
    const used = new Set(rows.flatMap((a) => a.reserved));
    const operations = missing.map((p) => {
      const key = String(p._id);
      let address = initialAddress(p.name, key.slice(-6));
      while (used.has(address))
        address = initialAddress(p.name, crypto.randomUUID().slice(0, 8));
      used.add(address);
      return {
        updateOne: {
          filter: { _id: key },
          update: {
            $setOnInsert: { address, disabled: false, reserved: [address] },
          },
          upsert: true,
        },
      };
    });
    try {
      await accounts.bulkWrite(operations, { ordered: false });
    } catch (err) {
      // A concurrent first visit or rename may have claimed the same address.
      if (!(err instanceof mongo.MongoBulkWriteError && err.code === 11000))
        throw err;
    }
  }
  const manage = user.role === "super_admin" && fullAdmin(user);
  const contacts: Contact[] = people
    .map((p) => {
      const key = String(p._id),
        account = known.get(key)!;
      const title = (
        positions.find(
          (x) => x.holder === key && x.id === user.organization?.selected,
        ) ?? positions.find((x) => x.holder === key)
      )?.title;
      return {
        id: key,
        name: p.name,
        address: account.address,
        disabled: account.disabled,
        title:
          title ||
          (p.role === "super_admin"
            ? "Super Admin"
            : p.role === "admin"
              ? "Admin"
              : "Team member"),
      };
    })
    .filter((p) => manage || !p.disabled);
  const me = contacts.find((p) => p.id === id);
  check(
    me && !me.disabled,
    "Your mailbox is suspended. Contact a Super Admin.",
  );
  return { connection, accounts, messages, contacts, manage, me };
}
