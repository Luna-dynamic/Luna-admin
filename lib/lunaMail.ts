export const domain = "@lunadynamic.com";
// Portal identities are independent of the separately hosted team domain.
export const teamDomain = "@team.lunadynamic.com";
export function teamAddress(internal: string) {
  const local = internal.split("@")[0];
  if (
    internal !== local + domain ||
    !localPattern.test(local) ||
    local.length > 64 ||
    reservedLocal(local)
  )
    throw new Error("Invalid portal address");
  return local + teamDomain;
}
export const folders = ["Inbox", "Starred", "Sent", "Drafts", "Trash"] as const;
export type Folder = (typeof folders)[number];
export type Contact = {
  id: string;
  name: string;
  address: string;
  title: string;
  disabled?: boolean;
};
export type Attachment = { id: string; name: string; size: number };
export type Letter = {
  id: string;
  from: Contact;
  to: Contact[];
  subject: string;
  body: string;
  at: string;
  files: Attachment[];
  draft: boolean;
  starred: boolean;
  read: boolean;
  trash: boolean;
  signature?: string;
  revision: number;
  delivery?: "queued" | "submitting" | "submitted" | "failed" | "uncertain";
};
export type Mailbox = {
  me: Contact;
  contacts: Contact[];
  manage: boolean;
  external: boolean;
  messages: Letter[];
  unread: number;
  total: number;
};
export const localPattern = /^[a-z]+(?:[._-][a-z]+)*$/;
export function reservedLocal(local: string) {
  return ["noreply", "postmaster", "abuse", "mailerdaemon"].includes(
    local.replace(/[._-]/g, ""),
  );
}
export function initialAddress(
  name: string,
  leadership: boolean,
  taken: (address: string) => boolean,
) {
  const parts = name
    .normalize("NFKD")
    .toLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/[^a-z]/g, "").slice(0, 30))
    .filter(Boolean);
  const first = parts[0] || "member";
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const full = last ? first + "." + last : first;
  const candidates = leadership ? [first, full] : [full];
  if (parts.length > 2) {
    const middle = parts.slice(1, -1);
    candidates.push(
      [first, middle.map((n) => n[0]).join(""), last].join("."),
      [first, ...middle, last].join("."),
    );
  }
  const free = (local: string) =>
    local.length <= 64 && !reservedLocal(local) && !taken(local + domain);
  for (const local of candidates) if (free(local)) return local + domain;
  // Identical names get a, b, ... z, aa, ab, ... without numeric identifiers.
  for (let i = 1; ; i++) {
    let suffix = "";
    for (let n = i; n > 0; n = Math.floor((n - 1) / 26))
      suffix = String.fromCharCode(97 + ((n - 1) % 26)) + suffix;
    const local =
      full.slice(0, 63 - suffix.length).replace(/\.$/, "") + "." + suffix;
    if (free(local)) return local + domain;
  }
}
export function mailScope(me: string) {
  return { $or: [{ "from.id": me }, { draft: false, "to.id": me }] };
}
export function folderScope(me: string, folder: Folder) {
  switch (folder) {
    case "Trash":
      return { ...mailScope(me), trashed: me };
    case "Starred":
      return { ...mailScope(me), starred: me, trashed: { $ne: me } };
    case "Drafts":
      return { "from.id": me, draft: true, trashed: { $ne: me } };
    case "Sent":
      return { "from.id": me, draft: false, trashed: { $ne: me } };
    case "Inbox":
      return { "to.id": me, draft: false, trashed: { $ne: me } };
  }
}
export function replyRecipients(message: Letter, me: string, all: boolean) {
  const targets = all
    ? [message.from, ...message.to]
    : message.from.id === me
      ? message.to
      : [message.from];
  return [...new Set(targets.filter((p) => p.id !== me).map((p) => p.id))];
}
export function quoted(message: Letter) {
  return (
    "\n\n—— Original message ——\nFrom " +
    message.from.name +
    " <" +
    message.from.address +
    ">\n" +
    new Date(message.at).toLocaleString() +
    "\n" +
    message.subject +
    "\n\n" +
    message.body +
    (message.signature ? "\n\n" + message.signature : "")
  );
}

export function outside(address: string) {
  const [local, host, ...extra] = address.split("@");
  return (
    address.length <= 254 &&
    !extra.length &&
    !!host &&
    local.length <= 64 &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/i.test(local) &&
    !local.startsWith("-") &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host) &&
    !address.toLowerCase().endsWith(domain) &&
    !address.toLowerCase().endsWith(teamDomain)
  );
}
export function externalContact(address: string): Contact {
  return { id: address, name: address, address, title: "External" };
}
