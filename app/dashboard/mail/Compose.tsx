"use client";
import { useState } from "react";
import { Paperclip, Send, Save, X } from "lucide-react";
import {
  outside,
  externalContact,
  quoted,
  replyRecipients,
  type Letter,
  type Mailbox,
} from "@/lib/lunaMail";

export type Editor = {
  mode: "New message" | "Edit draft" | "Reply" | "Reply all" | "Forward";
  letter?: Letter;
};
export const button =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
export const primary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50";
export const input =
  "min-w-0 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-orange-500";
export const size = (n: number) =>
  n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.ceil(n / 1024) + " KB";

export function Compose({
  editor: { mode, letter: m },
  box: { me, contacts, external },
  busy,
  save,
  cancel,
}: {
  editor: Editor;
  box: Mailbox;
  busy: boolean;
  save: (f: FormData, draft: boolean) => void;
  cancel: () => void;
}) {
  const editing = mode === "Edit draft",
    forward = mode === "Forward";
  const [id] = useState(() => (editing ? m!.id : crypto.randomUUID()));
  const [to, setTo] = useState<string[]>(() =>
    !m || forward
      ? []
      : editing
        ? m.to.map((p) => p.id)
        : replyRecipients(m, me.id, mode === "Reply all"),
  );
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(() =>
    !m
      ? ""
      : editing
        ? m.subject
        : (
            (forward ? "Fwd: " : "Re: ") +
            m.subject.replace(forward ? /^Fwd: */i : /^Re: */i, "")
          ).slice(0, 200),
  );
  const [body, setBody] = useState(() =>
    !m ? "" : editing ? m.body : quoted(m),
  );
  const [signature, setSignature] = useState(editing ? !!m?.signature : true);
  const [keep, setKeep] = useState(m && (editing || forward) ? m.files : []);
  const [files, setFiles] = useState<File[]>([]);
  const available = contacts.filter((c) => c.id !== me.id && !c.disabled);
  const target = search.trim();
  const canAdd =
    external &&
    outside(target) &&
    !to.some((t) => t.toLowerCase() === target.toLowerCase());
  if (external) available.push(...to.filter(outside).map(externalContact));
  function add(id: string) {
    setTo([...to, id]);
    setSearch("");
    setOpen(false);
  }
  const matches = available.filter(
    (c) =>
      !to.includes(c.id) &&
      [c.name, c.address, c.title]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const invalid = to.some((id) => !available.some((c) => c.id === id));
  const total = [...files, ...keep].reduce((n, f) => n + f.size, 0);
  const over =
    total > 4194304 ||
    files.length + keep.length > 5 ||
    to.length > 50 ||
    body.length > 50000;
  function submit(draft: boolean) {
    const f = new FormData();
    f.set(
      "data",
      JSON.stringify({
        id,
        revision: editing ? m!.revision : 0,
        draft,
        to,
        subject,
        body,
        signature,
        keep: keep.map((f) => f.id),
        source: m?.id,
      }),
    );
    files.forEach((file) => f.append("file", file));
    save(f, draft);
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">{mode}</h2>
        <button className={button} onClick={cancel}>
          Cancel
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {to.map((id) => {
          const c = available.find((c) => c.id === id);
          return (
            <button
              key={id}
              onClick={() => setTo(to.filter((t) => t !== id))}
              className={
                "flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-sm " +
                (c ? "bg-slate-100" : "bg-red-100")
              }
            >
              <span className="truncate">
                {c?.address || "Unavailable recipient"}
              </span>
              <X size={15} />
            </button>
          );
        })}
      </div>
      <div
        className="relative"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <input
          className={input}
          aria-label="To"
          autoComplete="off"
          placeholder={
            external
              ? "To - Find a teammate or enter an email address"
              : "To - Find a teammate by name, address or position"
          }
          onKeyDown={(e) => {
            if (canAdd && e.key === "Enter") {
              e.preventDefault();
              add(target);
            }
          }}
          value={search}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
        />
        {open && (
          <div className="absolute inset-x-0 z-10 max-h-60 overflow-auto rounded-lg border bg-white shadow-lg">
            {canAdd && (
              <button
                className="block w-full break-all px-4 py-3 text-left text-sm text-orange-800 hover:bg-orange-50"
                onClick={() => add(target)}
              >
                Add external recipient {target}
              </button>
            )}
            {matches.map((c) => (
              <button
                className="block w-full break-words px-4 py-2 text-left text-sm hover:bg-orange-50"
                key={c.id}
                onClick={() => {
                  setTo([...to, c.id]);
                  setSearch("");
                  setOpen(false);
                }}
              >
                {c.name} · {c.title}
                <span className="block text-slate-500">{c.address}</span>
              </button>
            ))}
            {!matches.length && !canAdd && (
              <p className="p-3 text-sm">
                {external
                  ? "Choose a teammate or enter a valid outside address."
                  : "No matching team members. External mail is off."}
              </p>
            )}
          </div>
        )}
      </div>
      <input
        className={input}
        aria-label="Subject"
        maxLength={200}
        placeholder="Subject"
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
      />
      <textarea
        className={input + " min-h-52"}
        aria-label="Message"
        placeholder="Write your message…"
        maxLength={50000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <label className="flex items-start gap-2 text-sm text-slate-600">
        <input
          type="checkbox"
          className="mt-1"
          checked={signature}
          onChange={(e) => setSignature(e.target.checked)}
        />
        Include signature · {me.name}, {me.title}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <label className={button + " cursor-pointer focus-within:ring-2"}>
          <Paperclip size={16} />
          Attach files
          <input
            className="sr-only"
            type="file"
            multiple
            onChange={(e) => {
              setFiles([...files, ...Array.from(e.target.files || [])]);
              e.target.value = "";
            }}
          />
        </label>
        <span className="text-xs text-slate-500">
          Up to 5 files · 4 MB total
        </span>
        {[...keep, ...files].map((f, i) => (
          <button
            className={button + " max-w-full"}
            key={i}
            onClick={() =>
              i < keep.length
                ? setKeep(keep.filter((x) => x !== f))
                : setFiles(files.filter((x) => x !== f))
            }
          >
            <span className="truncate">
              {f.name} · {size(f.size)}
            </span>
            <X size={14} />
          </button>
        ))}
      </div>
      {to.some(outside) && (
        <p className="text-sm text-orange-800">
          This message and its attachments will leave Luna. Check the recipients
          before sending.
        </p>
      )}
      {(invalid || over || search) && (
        <p className="text-sm text-red-700">
          {invalid
            ? "Remove unavailable recipients."
            : over
              ? "Limit each message to 50 recipients, 50,000 characters and five files totaling 4 MB."
              : "Select a recipient from the list or clear the search."}
        </p>
      )}
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <button
          disabled={
            over ||
            invalid ||
            !!search ||
            !to.length ||
            !subject.trim() ||
            !(body.trim() || total)
          }
          className={primary}
          onClick={() => submit(false)}
        >
          <Send size={16} />
          Send
        </button>
        <button
          disabled={over || invalid || !!search}
          className={button}
          onClick={() => submit(true)}
        >
          <Save size={16} />
          Save draft
        </button>
      </div>
    </fieldset>
  );
}
