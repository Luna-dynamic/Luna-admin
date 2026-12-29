export const domain = "@lunadynamic.com";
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
};
export type Mailbox = {
  me: Contact;
  contacts: Contact[];
  manage: boolean;
  messages: Letter[];
  unread: number;
  total: number;
};
export function initialAddress(name: string, suffix: string) {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, ".")
      .slice(0, 36)
      .replace(/^\.|\.$/g, "") || "member";
  return base + "." + suffix.toLowerCase() + domain;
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
