const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { randomUUID } = require("node:crypto");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, imports = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync(require.resolve(file), "utf8"), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  new Function("exports", "require", outputText)(exports, key => imports[key] ?? require(key));
  return exports;
}
const projects = load("../lib/projects.ts");
const project = "a".repeat(24), task = "b".repeat(24), worker = "c".repeat(24);
const m = { id: randomUUID(), title: "Build", done: false, due: "2027-04-30" };
const p = { _id: project, id: project, milestones: [m], members: [worker], phase: 3 };
const t = { _id: task, milestoneId: m.id, title: "Test", status: "pending", assignedTo: { userId: worker, name: "Alex" } };
const manager = { name: "Manager", manage: true, execute: true, _id: "d".repeat(24) };
const access = { rightsFor: u => u, projectMember: () => true, visibleWorkstreams: () => undefined, canManageProjects: u => u.manage };
const requireProject = (ok, message) => { if (!ok) throw Error(message); };

test("work counts checked items, completed tasks and successive reviews, excluding cancelled and unrelated tasks", () => {
  const work = patch => projects.milestoneWork({ ...m, checklist: ["Inspect"], checked: [0] },
    [{ ...t, ...patch }, { ...t, status: "cancelled" }, { ...t, milestoneId: "other" }]);
  const done = { status: "completed" };
  assert.equal(work({}).progress, 25);
  assert.equal(work(done).progress, 50);
  assert.equal(work({ ...done, technicalApproval: "Tech" }).progress, 75);
  assert.equal(work({ ...done, confirmed: "Manager" }).ready, false);
  assert.equal(work({ ...done, technicalApproval: "Tech", confirmed: "Manager" }).progress, 100);
  assert.equal(projects.milestoneWork(m, []).progress, undefined);
});

test("milestone sections validate and sign-off needs evidence and confirmed work", async () => {
  let tasks = [];
  const query = { select: () => query, session: () => query, lean: () => tasks };
  const lib = load("../lib/projectMilestones.ts", {
    "./projects": projects, "./projectAccess": access, "./projectMutation": { requireProject },
    "@/models/Task": { default: { find: () => query } },
  });
  assert.ok(lib.milestoneInput.safeParse({ ...m, hiddenSections: ["Tasks", "History"] }).success);
  assert.equal(lib.milestoneInput.safeParse({ ...m, hiddenSections: ["Approval"] }).success, false);
  const submit = evidence => lib.milestoneAction(manager, p, {}, { id: m.id, done: true, evidence });
  await assert.rejects(submit(), /evidence/);
  tasks = [t];
  await assert.rejects(submit("Ready"), /Finish milestone tasks/);
  tasks = [{ ...t, status: "completed", technicalApproval: "Tech" }];
  await assert.rejects(submit("Ready"), /reviews/);
  tasks[0].confirmed = "Manager";
  const decision = (await submit("Ready")).fields.decisions[0];
  assert.equal(decision.state, "Pending");
  assert.equal(decision.reason, "Ready");
  assert.equal(decision.target, m.id);
});

test("task API enforces independent reviews, prerequisite locks and section settings", async () => {
  const current = { ...t };
  const alternate = "f".repeat(24);
  const plan = { ...p, members: [worker, alternate] };
  const notices = [];
  const created = [];
  const route = load("../app/api/projects/tasks/route.ts", {
    "next/server": {}, "@/lib/api-middleware": { withAuth: f => f }, "@/lib/db": { connectDB: async () => {} },
    "@/lib/projects": projects, "@/lib/projectAccess": { ...access, projectPeople: async () => [] }, "@/lib/taskActions": {},
    "@/models/User": { default: { findOne: ({ _id }) => ({ session: async () => ({ _id, name: _id }) }) } },
    "@/models/Notification": { default: { create: rows => notices.push(...rows) } },
    "@/lib/projectMutation": { requireProject, changeProject: (u, id, rev, fn) => fn(plan, {}) },
    "@/models/Task": { default: {
      create: rows => { created.push(...rows); return [{ _id: task }]; },
      findOne: () => ({ session: () => ({ lean: () => current }) }),
      updateOne: (filter, patch) => Object.assign(current, patch.$set),
    } },
  });
  const owner = { _id: worker, execute: true, technical: true };
  const tech = { name: "Reviewer", _id: "e".repeat(24), execute: true, technical: true };
  const put = (user, payload) => route.PUT({ user, json: async () => ({ project, task, ...payload }) });
  await route.POST({ user: manager, json: async () => ({ project, milestoneId: m.id,
    to: worker, title: "Build", description: "Check", priority: "high", due: "" }) });
  assert.equal(created[0].milestoneId, m.id);
  assert.ok(notices[0].actionUrl.endsWith("&milestone=" + m.id));
  await assert.rejects(put(owner, { action: "reassign", to: alternate }), /management/);
  await put(manager, { action: "reassign", to: alternate });
  assert.equal(current.assignedTo.userId, alternate);
  assert.equal(notices[1].recipient.userId, alternate);
  await assert.rejects(put(owner, { status: "in_progress" }), /assigned position/);
  await put(manager, { action: "reassign", to: worker });
  plan.milestones = [{ ...m, dependsOn: ["other"] }];
  await assert.rejects(put(owner, { status: "completed" }), /blocked/);
  plan.milestones = [{ ...m, hiddenSections: ["Tasks"] }];
  await assert.rejects(route.POST({ user: manager, json: async () => ({ project, milestoneId: m.id,
    to: worker, title: "Build", description: "Check", priority: "high", due: "" }) }), /disabled/);
  assert.equal((await put(owner, { status: "completed" })).milestoneId, m.id);
  await assert.rejects(put(owner, { action: "technical" }), /separate reviewer/);
  await assert.rejects(put(manager, { action: "confirm" }), /technical approval/);
  await put(tech, { action: "technical" });
  await put(manager, { action: "confirm" });
  assert.equal(current.confirmed, manager.name);
  plan.decisions = [{ kind: "milestone", target: m.id, state: "Pending" }];
  await assert.rejects(put(manager, { status: "pending" }), /under review/);
});

test("rendered task and timeline controls follow settings and permissions", () => {
  const imports = { "@/lib/projects": projects, "./ProjectForms": { dates: s => s }, "./ProjectGovernance": { NoteForm: () => null } };
  const { MilestoneTasks, MilestoneHistory } = load("../components/projects/MilestoneWork.tsx", imports);
  const { MilestoneTimeline } = load("../components/projects/MilestoneTimeline.tsx", imports);
  const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
  const data = { project: p, rights: manager, taskAssignees: [worker], people: [{ id: worker }] };
  const hidden = { ...m, hiddenSections: ["Tasks", "Timeline"] };
  assert.match(render(MilestoneTasks, { data, m, tasks: [] }), /New task/);
  assert.equal(render(MilestoneTasks, { data, m: hidden, tasks: [] }), "");
  const existing = render(MilestoneTasks, { data, m: hidden, tasks: [{ ...t, canUpdate: true }] });
  assert.match(existing, /Start task/);
  assert.doesNotMatch(existing, /New task/);
  assert.doesNotMatch(render(MilestoneTasks, { data, m, tasks: [t], locked: true }), /Start task|New task/);
  assert.equal(render(MilestoneTimeline, { project: p, rows: [hidden] }), "");
  const timeline = render(MilestoneTimeline, { project: p, rows: [m] });
  assert.match(timeline, /Build/);
  assert.doesNotMatch(timeline, /NaN|Infinity/);
  const entry = { at: "2027-01-01", actor: "Manager", milestoneId: m.id, description: "Assigned task" };
  const history = render(MilestoneHistory, { m, data: { ...data, decisions: [], posts: [], comments: [],
    milestoneActivity: [entry, { ...entry, milestoneId: "other", description: "Other assignment" }] } });
  assert.match(history, /Assigned task/);
  assert.doesNotMatch(history, /Other assignment/);
});
