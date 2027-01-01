"use client";
import { PersonName } from "./PersonName";

import { useEffect, useRef, useState } from "react";
import { AtSign, MessageCircle, Reply } from "lucide-react";
import { openProject, type Mention, type MilestoneComment, type ProjectDetail } from "@/lib/projects";
import { field, mainButton, panel, plainButton } from "./ProjectForms";
import { Attachments, FilePicker } from "./Attachments";

function markedText(comment: MilestoneComment) {
  const names = (comment.mentions || []).map(person => "@" + person.name).sort((a, b) => b.length - a.length);
  if (!names.length) return comment.message;
  const pattern = new RegExp("(" + names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g");
  return comment.message.split(pattern).map((part, i) => i % 2 ?
    <strong key={i} className="rounded bg-blue-100 text-blue-900 px-1">{part}</strong> : part);
}

export function Conversation({ data, milestone, publish, focus }: {
  data: ProjectDetail; milestone?: string; publish: (form: FormData) => Promise<boolean>; focus?: string;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [parentId, setParentId] = useState("");
  const [guest, setGuest] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [query, setQuery] = useState<string>();
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const { project, rights, userId } = data;
  const external = rights.tier === 5 || rights.readOnly;
  const writable = openProject(project) && (milestone ? data.member : data.member || rights.manage || rights.board || external);
  const comments = data.comments.filter(c => c.milestone === milestone);
  const byId = new Map(comments.map(c => [c.id, c]));
  const parent = byId.get(parentId);
  const guestId = parent ? parent.guest : guest;
  const recipient = data.conversationGuests.find(a => a.id === guestId);
  const contacts = [...data.contacts, ...(recipient ? [recipient] : [])].filter(a => a.id !== userId);
  const suggestions = contacts.filter(person => person.name.toLowerCase().includes(query?.toLowerCase() || "") &&
    !mentions.some(a => a.id === person.id)).slice(0, 8);
  const threads = new Map<string, MilestoneComment[]>();
  const roots = new Map<string, string>();
  for (const comment of comments) {
    const root = roots.get(comment.parentId || "") || comment.id;
    roots.set(comment.id, root);
    const thread = threads.get(root) || [];
    thread.push(comment);
    threads.set(root, thread);
  }
  useEffect(() => {
    if (focus) document.getElementById("comment-" + focus)?.scrollIntoView({ block: "center" });
  }, [focus]);

  function reply(id: string) {
    setParentId(id);
    setQuery(undefined);
    setMentions([]);
    input.current?.focus();
  }
  function type(value: string, position: number) {
    setMessage(value);
    setMentions(mentions.filter(a => value.includes("@" + a.name)));
    const match = value.slice(0, position).match(/(?:^|\s)@([^@\n]{0,60})$/);
    setQuery(match?.[1]);
    setCursor(position);
  }
  function mention(person: Mention) {
    const start = cursor - (query?.length || 0) - 1;
    const before = message.slice(0, start);
    const next = before + "@" + person.name + " ";
    setMessage(next + message.slice(cursor));
    setMentions([...mentions, person]);
    setQuery(undefined);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }

  return <section className={milestone ? "space-y-3 border-t border-blue-100 pt-4" : panel + " space-y-4"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold flex items-center gap-2"><MessageCircle size={18} className="text-blue-700"/>
        {milestone ? "Discussion" : "Conversations"} ({comments.length})</h3>
      {writable && <button className="text-sm font-semibold text-blue-700" disabled={busy} onClick={() => reply("")}>
        {milestone ? "New comment" : "Start conversation"}
      </button>}
    </div>
    {!milestone && <p className="text-sm text-slate-600">{external ?
      "Your messages are visible to the project team. Other guests have separate conversations." :
      "Start a team discussion or choose one guest to join the conversation."}</p>}
    {[...threads].map(([root, thread]) => <section key={root} className="rounded-xl border border-blue-200 p-3 sm:p-4">
      {!milestone && !external && <p className="mb-3 text-xs font-semibold text-blue-800">
        {thread[0].guestName ? "Project team and " + thread[0].guestName : "Project team only"}
      </p>}
      {thread.map(c => <article id={"comment-" + c.id} key={c.id} className={"space-y-2 " +
        (c.id === root ? "" : "mt-3 border-l-2 border-blue-200 pl-3 sm:ml-5 ") + (c.id === focus ? "rounded-lg bg-sky-50 p-3 ring-2 ring-blue-400" : "")}>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><b><PersonName id={c.authorId} name={c.author}/></b>
          <time className="text-xs text-slate-500">{new Date(c.at).toLocaleString()}</time>
        </div>
        {c.parentId && <p className="text-xs text-slate-500">In reply to {byId.get(c.parentId)?.author}</p>}
        <p className="whitespace-pre-wrap break-words text-sm">{markedText(c)}</p>
        <Attachments project={project.id} files={c.files} milestone={!!milestone} conversation={!milestone}/>
        {writable && <button disabled={busy} onClick={() => reply(c.id)} className="flex gap-1 items-center text-sm font-semibold text-blue-700">
          <Reply size={15}/>Reply
        </button>}
      </article>)}
    </section>)}
    {writable && <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const form = new FormData(e.currentTarget);
      form.set("action", "comment");
      form.set("project", project.id);
      form.set("revision", String(project.revision));
      if (milestone) form.set("milestone", milestone);
      if (parent) form.set("parentId", parent.id);
      else if (guest) form.set("guest", guest);
      for (const person of mentions) form.append("mentions", person.id);
      for (const file of files) form.append("file", file);
      setBusy(true);
      try {
        if (await publish(form)) {
          setMessage(""); setFiles([]); setParentId(""); setMentions([]); setQuery(undefined); setGuest("");
        }
      } finally { setBusy(false); }
    }}>
      {!milestone && !parent && !external && data.conversationGuests.length > 0 && <label className="block text-sm font-medium">
        Audience<select className={field} value={guest} onChange={e => { setGuest(e.target.value); setMentions([]); setQuery(undefined); }}>
          <option value="">Project team only</option>
          {data.conversationGuests.map(a => <option value={a.id} key={a.id}>Project team and {a.name}</option>)}
        </select>
      </label>}
      {parent && <div className="flex items-center justify-between gap-3 rounded-lg bg-blue-50 p-3 text-sm">
        <div className="min-w-0"><b>Replying to {parent.author}</b><p className="truncate">{parent.message || parent.files[0]?.name}</p></div>
        <button type="button" disabled={busy} className="shrink-0 text-blue-800" onClick={() => reply("")}>Cancel reply</button>
      </div>}
      <div className="relative">
        <textarea ref={input} className={field} rows={3} aria-label={milestone ? "Milestone comment" : "Conversation message"} name="message" value={message}
          onChange={e => type(e.target.value, e.target.selectionStart)} disabled={busy} maxLength={4000}
          onKeyDown={e => {
            if (query === undefined) return;
            if (e.key === "Escape") setQuery(undefined);
            if (e.key === "Enter" && suggestions.length) { e.preventDefault(); mention(suggestions[0]); }
          }} placeholder={parent ? "Write a reply" : "Message the project team · use @ to mention someone"}/>
        {query !== undefined && <div className="absolute z-10 bottom-full mb-1 w-full rounded-xl bg-white border border-blue-200 p-2 shadow-lg">
          {suggestions.map(person => <button type="button" key={person.id} onClick={() => mention(person)}
            className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-sky-50 focus:bg-blue-100">
            <PersonName id={person.id} name={"@"+person.name}/>
          </button>)}
          {!suggestions.length && <p className="p-2 text-sm text-slate-500">No matching people</p>}
        </div>}
      </div>
      <div className="flex gap-2 flex-wrap items-center text-sm">
        <button type="button" disabled={busy} className="flex gap-1 items-center font-medium text-blue-700" onClick={() => {
          const at = input.current?.selectionStart ?? message.length;
          const value = message.slice(0, at) + (at && !/\s/.test(message[at - 1]) ? " @" : "@");
          type(value + message.slice(at), value.length);
          input.current?.focus();
        }}><AtSign size={16}/>Mention someone</button>
        {mentions.map(a => <span key={a.id} className="px-2 py-1 rounded-full bg-blue-100 text-blue-900">{a.name}</span>)}
      </div>
      <FilePicker files={files} change={setFiles}/>
      <button className={mainButton} disabled={busy || !message.trim() && !files.length}>
        {parent ? "Send reply" : milestone ? "Send comment" : "Send message"}
      </button>
    </form>}
  </section>;
}
