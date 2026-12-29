"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Mail,
  Paperclip,
  PenLine,
  RefreshCw,
  Search,
  Send,
  Star,
  Trash2,
  FilePen,
  Users,
  LockKeyhole,
} from "lucide-react";
import {
  outside,
  domain,
  teamAddress,
  folders,
  type Folder,
  type Letter,
  type Mailbox,
} from "@/lib/lunaMail";
import { Compose, button, primary, input, size, type Editor } from "./Compose";

const icons = [Inbox, Star, Send, FilePen, Trash2];
async function api<T>(query = "", data?: FormData | object): Promise<T> {
  const r = await fetch(
    "/api/mail" + query,
    data instanceof FormData
      ? { method: "POST", body: data }
      : data
        ? {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }
        : { cache: "no-store" },
  );
  if (r.status === 413)
    throw Error("Attachments too large. Use up to 4 MB in total.");
  const result = await r.json();
  if (!r.ok) throw Error(result.message || "Unable to load mail.");
  return result;
}
export default function MailPage() {
  return (
    <Suspense fallback={<p>Loading mail…</p>}>
      <MailView />
    </Suspense>
  );
}
function MailView() {
  const params = useSearchParams();
  const [box, setBox] = useState<Mailbox>();
  const [folder, setFolder] = useState<Folder>("Inbox");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [accounts, setAccounts] = useState(params.has("accounts"));
  const [letter, setLetter] = useState<Letter>();
  const [loading, setLoading] = useState(true);
  const link = params.get("message");
  const last = useRef<string | null>(null);
  const reload = () => setRefresh((n) => n + 1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(
      () =>
        api<Mailbox>(
          "?" + new URLSearchParams({ folder, page: String(page), q }),
        )
          .then((b) => {
            if (active) {
              setBox(b);
              if (page > 1 && !b.messages.length) setPage(page - 1);
            }
          })
          .catch((e) => {
            if (active) {
              setError(e.message);
              setBox(undefined);
            }
          })
          .finally(() => {
            if (active) setLoading(false);
          }),
      q ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [folder, page, q, refresh]);
  useEffect(() => {
    if (editor || accounts || letter) return;
    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, 60000);
    return () => clearInterval(timer);
  }, [editor, accounts, letter]);
  useEffect(() => {
    if (!editor) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editor]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  function clear() {
    if (editor && !window.confirm("Close without saving your changes?"))
      return false;
    setLetter(undefined);
    setAccounts(false);
    setEditor(undefined);
    setNotice("");
    setError("");
    if (window.location.search)
      window.history.replaceState(null, "", "/dashboard/mail");
    return true;
  }
  function navigate(f: Folder) {
    if (clear()) {
      setFolder(f);
      setPage(1);
      setQ("");
      reload();
    }
  }
  function view(id: string) {
    void run(async () => {
      const m = await api<Letter>("?id=" + encodeURIComponent(id));
      if (!m.read) await api("", { id, action: "read" });
      setAccounts(false);
      if (m.draft && !m.trash) setEditor({ mode: "Edit draft", letter: m });
      else setLetter({ ...m, read: true });
    });
  }
  useEffect(() => {
    if (link && link !== last.current && !editor && !busy && box) view(link);
    if (!editor && box) last.current = link;
  }, [link, box, editor, busy]);
  function update(m: Letter, action: string) {
    void run(async () => {
      await api("", { id: m.id, action });
      if (action === "star" || action === "unstar") {
        if (letter) setLetter({ ...letter, starred: !m.starred });
      } else {
        clear();
        setNotice(
          action === "trash"
            ? "Moved to Trash."
            : action === "restore"
              ? "Message restored."
              : "Marked unread.",
        );
      }
    });
  }
  const star = (m: Letter) => (
    <button
      className="p-2"
      aria-label={m.starred ? "Unstar" : "Star"}
      onClick={() => update(m, m.starred ? "unstar" : "star")}
    >
      <Star
        size={18}
        className={
          m.starred ? "fill-amber-400 text-amber-500" : "text-slate-400"
        }
      />
    </button>
  );
  const manage = accounts && box?.manage;
  return (
    <main className="mx-auto max-w-6xl space-y-5 text-slate-900">
      <header className="flex flex-wrap items-center gap-3">
        <span className="rounded-2xl bg-slate-900 p-3 text-white">
          <Mail size={25} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Luna Mail</h1>
          <p className="break-all text-sm text-slate-500">
            {box &&
              (box.external ? teamAddress(box.me.address) : box.me.address)}
          </p>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
          <LockKeyhole size={13} />
          {box?.external ? "External sending enabled" : "Internal only"}
        </span>
        {box?.manage && (
          <button
            disabled={busy}
            className={button}
            onClick={() => {
              if (clear()) setAccounts(true);
            }}
          >
            <Users size={16} />
            Manage accounts
          </button>
        )}
      </header>
      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {error}{" "}
          <button
            className="underline"
            onClick={() => {
              setError("");
              reload();
            }}
          >
            Refresh
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg bg-teal-50 p-3 text-teal-800">
          {notice}
        </div>
      )}
      {!box ? (
        loading && <p>Opening your mailbox…</p>
      ) : (
        <fieldset
          disabled={busy}
          className="grid min-w-0 gap-4 lg:grid-cols-[175px_minmax(0,1fr)]"
        >
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            <button
              className={primary + " shrink-0 lg:mb-3"}
              onClick={() => {
                if (clear()) setEditor({ mode: "New message" });
              }}
            >
              <PenLine size={17} />
              Compose
            </button>
            {folders.map((f, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={f}
                  onClick={() => navigate(f)}
                  className={
                    "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium " +
                    (!manage && !editor && folder === f
                      ? "bg-orange-100 text-orange-900"
                      : "text-slate-600 hover:bg-slate-100")
                  }
                >
                  <Icon size={17} />
                  {f}
                  {f === "Inbox" && box.unread > 0 && (
                    <span className="ml-auto rounded-full bg-slate-900 px-2 text-xs text-white">
                      {box.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <section className="min-h-96 min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {editor ? (
              <Compose
                box={box}
                editor={editor}
                busy={busy}
                cancel={clear}
                save={(form, draft) =>
                  run(async () => {
                    const result = await api<{ outgoing: boolean }>("", form);
                    setEditor(undefined);
                    setLetter(undefined);
                    setFolder(draft ? "Drafts" : "Sent");
                    setPage(1);
                    setQ("");
                    setNotice(
                      draft
                        ? "Draft saved."
                        : result.outgoing
                          ? "Queued for external delivery."
                          : "Message sent to the team recipients.",
                    );
                    window.history.replaceState(null, "", "/dashboard/mail");
                  })
                }
              />
            ) : manage ? (
              <Accounts
                box={box}
                back={clear}
                save={(data) =>
                  run(async () => {
                    await api("", data);
                    setNotice("Mailbox updated.");
                  })
                }
              />
            ) : letter ? (
              <article className="space-y-5 break-words p-4 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <button className={button} onClick={clear}>
                    <ArrowLeft size={15} />
                    Back
                  </button>
                  {star(letter)}
                  {!letter.draft && (
                    <button
                      className={button}
                      onClick={() => update(letter, "unread")}
                    >
                      Mark unread
                    </button>
                  )}
                  <button
                    className={button + " ml-auto"}
                    onClick={() =>
                      update(letter, letter.trash ? "restore" : "trash")
                    }
                  >
                    {letter.trash ? "Restore" : "Move to Trash"}
                  </button>
                </div>
                <h2 className="text-2xl font-semibold">
                  {letter.subject || "(No subject)"}
                </h2>
                <div className="border-b pb-4 text-sm text-slate-600">
                  {outside(letter.from.id) && (
                    <p className="mb-2 text-orange-800">
                      External sender. Verify the address before opening
                      attachments or replying.
                    </p>
                  )}
                  {letter.delivery && (
                    <p className="mb-2 font-medium">
                      External delivery -{" "}
                      {
                        {
                          queued: "Queued",
                          submitting: "Submitting to server",
                          submitted: "Accepted by mail server",
                          failed: "Submission failed",
                          uncertain:
                            "Submission unconfirmed. Contact an administrator before resending.",
                        }[letter.delivery]
                      }
                    </p>
                  )}
                  <strong>{letter.from.name}</strong> · {letter.from.address}
                  <p>To {letter.to.map((c) => c.address).join(", ")}</p>
                  <p>{new Date(letter.at).toLocaleString()}</p>
                </div>
                <p className="whitespace-pre-wrap">{letter.body}</p>
                {letter.signature && (
                  <div className="whitespace-pre-line border-l-4 border-orange-500 pl-4 text-sm text-slate-600">
                    {letter.signature}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {letter.files.map((f) => (
                    <a
                      key={f.id}
                      href={"/api/mail?id=" + letter.id + "&file=" + f.id}
                      download
                      className={button + " max-w-full"}
                    >
                      <Paperclip size={15} />
                      <span className="truncate">
                        {f.name} · {size(f.size)}
                      </span>
                    </a>
                  ))}
                </div>
                {!letter.draft && (
                  <div className="flex flex-wrap gap-2 border-t pt-4">
                    {(["Reply", "Reply all", "Forward"] as const).map(
                      (mode) => (
                        <button
                          key={mode}
                          className={button}
                          onClick={() => setEditor({ mode, letter })}
                        >
                          {mode}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </article>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3 border-b p-4">
                  <h2 className="text-lg font-bold">{folder}</h2>
                  <label className="flex min-w-32 flex-1 items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <Search size={16} />
                    <input
                      aria-label="Search mail"
                      placeholder={"Search " + folder}
                      maxLength={100}
                      value={q}
                      onChange={(e) => {
                        setQ(e.target.value);
                        setPage(1);
                      }}
                      className="w-full min-w-0 bg-transparent text-sm"
                    />
                  </label>
                  <button
                    aria-label="Refresh mail"
                    className={button}
                    onClick={reload}
                  >
                    <RefreshCw
                      size={16}
                      className={loading ? "animate-spin" : ""}
                    />
                  </button>
                </div>
                {!box.messages.length && !loading && (
                  <div className="px-4 py-20 text-center">
                    <Inbox className="mx-auto mb-4 text-slate-400" size={38} />
                    <h3 className="font-semibold">
                      {q ? "No matches" : folder + " is empty"}
                    </h3>
                    <p className="mt-1 text-sm text-slate-500">
                      {q
                        ? "Try a different search."
                        : folder === "Inbox"
                          ? "Compose a message to someone on your team."
                          : "Messages in this folder will appear here."}
                    </p>
                  </div>
                )}
                {box.messages.map((m) => {
                  const who =
                    m.from.id === box.me.id
                      ? "To " + (m.to.map((p) => p.name).join(", ") || "—")
                      : (outside(m.from.id) ? "[External] " : "") + m.from.name;
                  return (
                    <div
                      key={m.id}
                      className={
                        "flex items-center border-b px-2 hover:bg-orange-50 " +
                        (!m.read ? "bg-slate-50 font-semibold" : "")
                      }
                    >
                      {star(m)}
                      <button
                        onClick={() => view(m.id)}
                        className="min-w-0 flex-1 py-4 text-left text-sm"
                      >
                        <span className="flex items-center gap-2">
                          {!m.read && (
                            <span
                              aria-label="Unread"
                              className="h-2 w-2 shrink-0 rounded-full bg-orange-500"
                            />
                          )}
                          <span className="flex-1 truncate">{who}</span>
                          {!!m.files.length && <Paperclip size={15} />}
                          <span className="text-xs text-slate-500">
                            {new Date(m.at).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                        </span>
                        <span className="block truncate">
                          {m.subject || "(No subject)"}{" "}
                          <span className="font-normal text-slate-500">
                            {" "}
                            — {m.body}
                          </span>
                        </span>
                      </button>
                      <button
                        aria-label={m.trash ? "Restore" : "Trash"}
                        className="ml-1 p-2 text-slate-500 hover:text-orange-700"
                        onClick={() => update(m, m.trash ? "restore" : "trash")}
                      >
                        {m.trash ? "Restore" : <Trash2 size={16} />}
                      </button>
                    </div>
                  );
                })}
                {box.total > 0 && (
                  <div className="flex items-center justify-end gap-2 p-3 text-xs">
                    {(page - 1) * 20 + 1}–{Math.min(page * 20, box.total)} of{" "}
                    {box.total}
                    <button
                      className={button}
                      aria-label="Previous"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      className={button}
                      aria-label="Next"
                      disabled={page * 20 >= box.total}
                      onClick={() => setPage(page + 1)}
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </fieldset>
      )}
    </main>
  );
}
function Accounts({
  box,
  save,
  back,
}: {
  box: Mailbox;
  save: (data: object) => void;
  back: () => void;
}) {
  const [query, setQuery] = useState("");
  return (
    <div className="p-5">
      <button className={button} onClick={back}>
        <ArrowLeft size={15} />
        Back
      </button>
      <h2 className="mt-4 text-xl font-semibold">Mail accounts</h2>
      <p className="my-3 text-sm text-slate-600">
        Founders and C-suite members use first names. Staff use first.last.
        Matching names get an extra name or letters. Numbers are not allowed.
        Renaming keeps previous addresses reserved. Suspension blocks mail
        access without deleting messages or changing portal login.
      </p>
      <input
        className={input}
        placeholder="Find a member"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {box.contacts
        .filter((c) =>
          (c.name + " " + c.address + " " + teamAddress(c.address))
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map((c) => (
          <form
            key={c.id + c.address + c.disabled}
            className="space-y-2 border-b py-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const disabled = f.has("disabled");
              if (
                disabled &&
                !c.disabled &&
                !confirm("Suspend Luna Mail for " + c.name + "?")
              )
                return;
              save({
                action: "account",
                id: c.id,
                address: c.address,
                previous: c.disabled,
                local: f.get("local"),
                disabled,
              });
            }}
          >
            <strong>{c.name}</strong> · {c.title}
            <p className="break-all text-sm text-slate-600">
              {box.external && !c.disabled
                ? "External address"
                : "External address (inactive)"}{" "}
              - {teamAddress(c.address)}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex min-w-0 flex-1 items-center gap-1">
                <input
                  aria-label={"Mailbox for " + c.name}
                  className={input}
                  name="local"
                  pattern="[A-Za-z]+([._\-][A-Za-z]+)*"
                  title="Use letters separated by dots, hyphens or underscores. No numbers."
                  defaultValue={c.address.split("@")[0]}
                  required
                  maxLength={64}
                />
                {domain}
              </label>
              <label>
                <input
                  type="checkbox"
                  name="disabled"
                  disabled={c.id === box.me.id}
                  defaultChecked={c.disabled}
                />{" "}
                Suspended
              </label>
              <button className={button}>Save</button>
            </div>
          </form>
        ))}
    </div>
  );
}
