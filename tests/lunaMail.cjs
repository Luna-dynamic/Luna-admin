const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const sift = require("sift").default;
function load(file, imports = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(
    fs.readFileSync(require.resolve(file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  new Function("exports", "require", outputText)(
    exports,
    (key) => imports[key] ?? require(key),
  );
  return exports;
}
const mail = load("../lib/lunaMail.ts");
const people = ["Ada", "Ben", "Cleo", "Dan"].map((name, i) => ({
  id: String(i + 1).repeat(24),
  name,
  title: "Director",
  address: mail.initialAddress(name, false, () => false),
  disabled: i === 3,
}));
const [a, b, c, d] = people;
class ProjectError extends Error {
  constructor(msg, status = 403) {
    super(msg);
    this.status = status;
  }
}
const guards = {
  ProjectError,
  requireProject: (ok, ...args) => {
    if (!ok) throw new ProjectError(...args);
  },
};
const files = load("../lib/projectFiles.ts", {
  "./projectMutation": guards,
  "./projectUpdates": {},
});
function setup() {
  const rows = [],
    alerts = [],
    changes = [];
  const messages = {
    findOne: async (filter) => rows.find(sift(filter)),
    insertOne: async (m) => rows.push(m),
    updateOne: async (filter, op) => {
      const m = rows.find(sift(filter));
      if (!m) return { matchedCount: 0 };
      if (op.$set) Object.assign(m, op.$set);
      for (const [key, id] of Object.entries(op.$addToSet || {}))
        m[key].push(id);
      return { matchedCount: 1 };
    },
  };
  const route = load("../app/api/mail/route.ts", {
    "@/lib/api-middleware": { withAuth: (f) => f },
    "@/lib/lunaMail": mail,
    "@/lib/mailStore": {
      mailStore: async (me) => ({
        me,
        contacts: people,
        manage: me === c,
        messages,
        accounts: {
          updateOne: (...args) => {
            changes.push(args);
            return { matchedCount: 1 };
          },
        },
        connection: {
          db: {
            collection: () => ({
              findOneAndUpdate: async () => ({ count: 1 }),
            }),
          },
          transaction: (fn) => fn({}),
        },
      }),
    },
    "@/lib/projectMutation": guards,
    "@/lib/projectFiles": files,
    "@/models/Notification": {
      default: { insertMany: (ns) => alerts.push(...ns), updateMany: () => {} },
    },
  });
  const id = crypto.randomUUID();
  async function send(overrides = {}, user = a, upload = false) {
    const form = new FormData();
    form.set(
      "data",
      JSON.stringify({
        id,
        revision: 0,
        draft: false,
        to: [b.id],
        subject: "Hello",
        body: "Private",
        signature: true,
        keep: [],
        ...overrides,
      }),
    );
    if (upload) form.append("file", new Blob(["test"]), "report.bin");
    return route.POST({ user, formData: () => form });
  }
  const get = (user, file) =>
    route.GET({
      user,
      nextUrl: {
        searchParams: new URLSearchParams({ id, ...(file ? { file } : {}) }),
      },
    });
  const patch = (user, action, rest = {}) =>
    route.PATCH({ user, json: () => ({ id, action, ...rest }) });
  return { rows, alerts, changes, id, send, get, patch };
}
test("Draft attachments are private. Sending once publishes to recipients and prevents stale edits", async () => {
  const { rows, alerts, id, send, get } = setup();
  assert.equal((await send({ draft: true }, a, true)).status, 200);
  assert.equal(alerts.length, 0);
  const file = rows[0].files[0].id;
  assert.equal((await get(b, file)).status, 404);
  assert.equal((await get(c)).status, 404);
  assert.equal((await send({ revision: 1, to: [a.id] }, b)).status, 409);
  assert.equal(
    (await send({ revision: 1, source: id, keep: [file] })).status,
    200,
  );
  assert.equal((await send({ revision: 1 })).status, 409);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipient.userId, b.id);
  assert.equal(await (await get(b, file)).text(), "test");
  assert.equal((await get(c, file)).status, 404);
  const letter = await (await get(b)).json();
  assert.equal(letter.read, false);
  assert.equal(letter.readBy, undefined);
  assert.equal(letter.files[0].bytes, undefined);
  assert.equal(
    (await send({ id: crypto.randomUUID(), source: id, keep: [file] }, c))
      .status,
    404,
  );
});
test("Sender impersonation, suspended and external recipients are blocked", async () => {
  const { send, rows } = setup();
  for (const invalid of [
    { from: c },
    { to: [d.id] },
    { to: ["guest@example.com"] },
    { to: [] },
    { to: [a.id] },
  ])
    assert.equal((await send(invalid)).status, 400);
  assert.equal(rows.length, 0);
});
test("Personal trash and stars cannot affect another mailbox", async () => {
  const { send, patch, rows } = setup();
  await send();
  assert.equal((await patch(c, "trash")).status, 404);
  await patch(b, "star");
  await patch(b, "trash");
  const sees = (p, f) => sift(mail.folderScope(p.id, f))(rows[0]);
  assert.ok(sees(a, "Sent") && sees(b, "Trash"));
  assert.ok(!sees(a, "Trash") && !sees(b, "Inbox") && !sees(b, "Starred"));
});
test("Only system Super Admins can manage aliases and they cannot suspend themselves", async () => {
  const { patch, changes } = setup();
  const change = {
    id: b.id,
    address: b.address,
    previous: false,
    local: "ben.smith",
    disabled: true,
  };
  assert.equal((await patch(a, "account", change)).status, 403);
  assert.equal(
    (await patch(c, "account", { ...change, id: c.id })).status,
    400,
  );
  assert.equal(
    (await patch(c, "account", { ...change, local: "ben1" })).status,
    400,
  );
  assert.equal((await patch(c, "account", change)).status, 200);
  assert.equal(changes[0][1].$addToSet.reserved, "ben.smith@lunadynamic.com");
});
test("Reply all excludes self and deduplicates participants", () => {
  assert.deepEqual(
    mail.replyRecipients({ from: a, to: [b, c, c] }, b.id, true),
    [a.id, c.id],
  );
});

test("Provision once, preserve addresses after name changes and block suspended accounts", async () => {
  const members = [a, b].map((p) => ({
    _id: p.id,
    name: p.name,
    role: "normal",
    isActive: true,
    isEmailVerified: true,
    profileComplete: true,
  }));
  members[0].name = "Ada Mercy Jones";
  members[1].name = "Ada Jones";
  const previous = "ada.mercy.jones.111111@lunadynamic.com";
  const rows = [
    { _id: a.id, address: previous, reserved: [previous], disabled: false },
  ];
  let rank = 2;
  const db = {
    createIndex: async () => {},
    find: () => ({ toArray: () => rows }),
    bulkWrite: async (ops) => {
      for (const { updateOne: o } of ops) {
        if (o.upsert) rows.push({ ...o.filter, ...o.update.$setOnInsert });
        else {
          const row = rows.find(sift(o.filter));
          Object.assign(row, o.update.$set);
          if (o.update.$addToSet)
            row.reserved = [
              ...new Set([...row.reserved, o.update.$addToSet.reserved]),
            ];
        }
      }
    },
  };
  const { mailStore } = load("../lib/mailStore.ts", {
    "@/models/User": {
      default: {
        find: (q) => ({
          select: () => ({
            sort: () => ({ lean: () => members.filter(sift(q)) }),
          }),
        }),
      },
    },
    "./organizationStore": {
      organizationStore: async () => ({
        company: {
          findOne: () => ({
            positions: members.map((p) => ({
              holder: p._id,
              title: "Officer",
              rank: p._id === a.id ? rank : 3,
            })),
          }),
        },
        connection: { db: { collection: () => db } },
      }),
    },
    "./organization": { inTerm: () => true },
    "./access": { fullAdmin: () => false },
    "./lunaMail": mail,
    "./projectMutation": guards,
  });
  const box = await mailStore(members[0]);
  assert.equal(box.contacts.length, 2);
  assert.equal(box.me.address, "ada@lunadynamic.com");
  assert.equal(box.contacts[1].address, "ada.jones@lunadynamic.com");
  assert.ok(rows[0].reserved.includes(previous));
  rank = 4;
  assert.equal(
    (await mailStore(members[0])).me.address,
    "ada.m.jones@lunadynamic.com",
  );
  rank = 0;
  assert.equal((await mailStore(members[0])).me.address, box.me.address);
  members[0].name = "Renamed";
  rows[1].disabled = true;
  const next = await mailStore(members[0]);
  assert.equal(next.me.address, box.me.address);
  assert.equal(next.contacts.length, 1);
  assert.equal(rows.length, 2);
  await assert.rejects(mailStore(members[1]), /suspended/);
});

test("Duplicate names, numbers and reserved aliases never produce shared or numbered addresses", () => {
  const used = new Set();
  function allocate(name, leader = false) {
    const address = mail.initialAddress(name, leader, (a) => used.has(a));
    assert.ok(!used.has(address));
    assert.match(address, /^[a-z]+(?:\.[a-z]+)*@lunadynamic\.com$/);
    used.add(address);
    return address;
  }
  assert.equal(allocate("Enock Kiptoo", true), "enock@lunadynamic.com");
  assert.equal(allocate("Enock Kiptoo", true), "enock.kiptoo@lunadynamic.com");
  assert.equal(allocate("Enock John Kiptoo"), "enock.j.kiptoo@lunadynamic.com");
  assert.equal(
    allocate("Enock John Kiptoo"),
    "enock.john.kiptoo@lunadynamic.com",
  );
  for (let i = 0; i < 80; i++) allocate("Enock" + i + " Kiptoo");
  assert.ok(used.has("enock.kiptoo.aa@lunadynamic.com"));
  assert.notEqual(allocate("No-Reply", true), "noreply@lunadynamic.com");
  allocate("123");
});

test("External mail requires configuration and only local recipients get portal alerts", async (t) => {
  const { send, rows, alerts } = setup();
  const to = [b.id, "client42@example.org"];
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
  });
  delete process.env.LUNA_MAIL_TOKEN;
  assert.equal((await send({ to })).status, 400);
  process.env.LUNA_MAIL_TOKEN = crypto.randomUUID().repeat(2);
  process.env.LUNA_EXTERNAL_SEND = "true";
  for (const target of [
    "unknown@LUNADYNAMIC.com",
    "unknown@TEAM.lunadynamic.COM",
    "-x@example.org",
    "client@example.org\nBcc: bad@example.org",
  ])
    assert.equal((await send({ to: [target] })).status, 400);
  assert.equal(
    (await send({ to, subject: "Hello\r\nBcc: bad@example.org" })).status,
    400,
  );
  assert.equal((await send({ to, draft: true })).status, 200);
  assert.equal(rows[0].delivery, undefined);
  assert.equal((await send({ to, revision: 1 })).status, 200);
  assert.equal(rows[0].delivery, "queued");
  assert.ok(rows[0].signature.endsWith("ada@team.lunadynamic.com"));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipient.userId, b.id);
  assert.deepEqual(
    mail.replyRecipients(
      { from: mail.externalContact(to[1]), to: [a] },
      a.id,
      false,
    ),
    [to[1]],
  );
});
test("Transport authenticates, verifies the envelope, deduplicates retries and never claims internal mail", async (t) => {
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
  });
  const secret = crypto.randomUUID().repeat(2);
  process.env.LUNA_MAIL_TOKEN = secret;
  const rows = [],
    alerts = [];
  const messages = {
    findOne: (q) => rows.find(sift(q)),
    insertOne: (m) => rows.push(m),
    updateMany: () => {},
    findOneAndUpdate: (q, op) => {
      const m = rows.find(sift(q));
      if (m) return Object.assign(m, op.$set);
    },
    updateOne: (q, op) => {
      const m = rows.find(sift(q));
      if (m) Object.assign(m, op.$set);
      return { matchedCount: m ? 1 : 0 };
    },
  };
  const db = {
    collection: (name) =>
      name === "mail_messages"
        ? messages
        : {
            find: () => ({
              toArray: () => [{ _id: a.id, address: a.address }],
            }),
          },
  };
  const { POST } = load("../app/api/mail/transport/route.ts", {
    "@/lib/organizationStore": {
      organizationStore: async () => ({
        company: { findOne: () => ({ positions: [] }) },
        connection: { db, transaction: (fn) => fn({}) },
      }),
    },
    "@/lib/organization": { inTerm: () => true },
    "@/lib/lunaMail": mail,
    "@/lib/projectFiles": files,
    "@/lib/projectMutation": guards,
    "@/models/User": {
      default: {
        find: () => ({
          select: () => ({ lean: () => [{ _id: a.id, name: a.name }] }),
        }),
      },
    },
    "@/models/Notification": {
      default: { create: (ns) => alerts.push(...ns) },
    },
  });
  const call = (data, token = secret) =>
    POST(
      new Request("https://example.org", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: data instanceof FormData ? data : JSON.stringify(data),
      }),
    );
  assert.equal((await call({ action: "claim" }, "wrong")).status, 404);
  process.env.LUNA_EXTERNAL_SEND = "true";
  process.env.LUNA_EXTERNAL_RECEIVE = "true";
  const incoming = {
    id: crypto.randomUUID(),
    recipient: "ada@team.lunadynamic.com",
    sender: "user@example.org",
    subject: "Hello",
    body: "Incoming",
  };
  function receive(data) {
    const f = new FormData();
    f.set("data", JSON.stringify(data));
    return call(f);
  }
  assert.deepEqual(
    (await (await call({ action: "directory" })).json()).addresses,
    ["ada@team.lunadynamic.com"],
  );
  assert.equal(
    (await receive({ ...incoming, recipient: a.address })).status,
    422,
  );
  assert.equal(
    (await receive({ ...incoming, sender: "ada@team.lunadynamic.com" })).status,
    400,
  );
  assert.equal((await receive({ ...incoming, sender: b.address })).status, 400);
  assert.equal(
    (await receive({ ...incoming, recipient: b.address })).status,
    422,
  );
  for (let i = 0; i < 2; i++)
    assert.equal((await receive(incoming)).status, 200);
  assert.equal(rows.length, 1);
  assert.equal(alerts.length, 1);
  assert.equal((await (await call({ action: "claim" })).json()).job, null);
  rows.push({
    _id: crypto.randomUUID(),
    delivery: "queued",
    draft: false,
    from: a,
    to: [b, mail.externalContact(incoming.sender)],
    files: [],
  });
  const { job } = await (await call({ action: "claim" })).json();
  assert.equal(job.from, "ada@team.lunadynamic.com");
  assert.deepEqual(job.recipients, [incoming.sender]);
  assert.equal((await (await call({ action: "claim" })).json()).job, null);
  const finish = {
    action: "finish",
    id: job.id,
    status: "submitted",
    claim: job.claim,
  };
  assert.equal(
    (await call({ ...finish, claim: crypto.randomUUID() })).status,
    409,
  );
  assert.equal((await call(finish)).status, 200);
});
