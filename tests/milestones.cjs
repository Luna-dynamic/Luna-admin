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
  new Function("exports", "require", outputText)(exports, key => imports[key] ?? (key==="./PersonName"?load("../components/projects/PersonName.tsx"):require(key)));
  return exports;
}
const sections = load("../lib/milestoneSections.ts");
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
  assert.equal(projects.milestoneWork(m, [], 2, 1).progress, 50);
  assert.equal(projects.milestoneWork(m, [], 1, 1).ready, false);
});

test("milestone sections validate and sign-off needs evidence and confirmed work", async () => {
  let tasks = [], space = null;
  const query = { select: () => query, session: () => query, lean: () => tasks };
  const lib = load("../lib/projectMilestones.ts", {
    "./milestoneSections": sections, "./projects": projects, "./projectAccess": access, "./projectMutation": { requireProject },
    "@/models/Task": { default: { find: () => query, db: { collection: () => ({ findOne: async () => space }) } } },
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
  space = { sections: [{ fields: [{ kind: "Deliverable", required: true }] }] };
  await assert.rejects(submit("Ready"), /required fields/);
  space = null;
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
      updateOne: (filter, patch) => {
        Object.assign(current, patch.$set);
        for (const key of Object.keys(patch.$unset || {})) delete current[key];
      },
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
  const planner={...manager,execute:false};
  const assignEarly=(patch={})=>route.POST({user:planner,json:async()=>({project,milestoneId:m.id,
    to:worker,title:"Prepare",description:"Check",priority:"medium",due:"",...patch})});
  plan.milestones=[{...m,dependsOn:["later"]},{...m,id:"later"}];
  plan.phase=1;plan.status="Draft";
  await assignEarly();
  assert.equal(created.at(-1).assignedTo.userId,worker);
  await assert.rejects(assignEarly({milestoneId:undefined}),/Choose a milestone/);
  await assert.rejects(assignEarly({to:"9".repeat(24)}),/project member/);
  await put(planner,{action:"reassign",to:alternate});
  assert.equal(current.assignedTo.userId,alternate);
  assert.equal(current.status,"pending");
  await put(planner,{action:"reassign",to:worker});
  await assert.rejects(put(planner,{status:"in_progress"}),/locked/);
  await assert.rejects(put({...owner,execute:false},{status:"completed"}),/locked/);
  await assert.rejects(put(planner,{action:"confirm"}),/locked/);
  plan.phase=2;plan.status="Planning";
  await assignEarly();
  for(const kind of ["gate","plan","milestone"]){
    plan.decisions=[{kind,state:"Pending",target:m.id}];
    await assert.rejects(assignEarly(),/review/);
    await assert.rejects(put(planner,{action:"reassign",to:alternate}),/locked|review/);
  }
  plan.decisions=[];
  plan.status="On Hold";
  await assert.rejects(assignEarly(),/unavailable/);
  plan.status="Planning";
  plan.milestones=[{...m,done:true}];
  await assert.rejects(assignEarly());
  plan.milestones=[{...m,hiddenSections:["Tasks"]}];
  await assert.rejects(assignEarly(),/disabled/);
  plan.phase=3;plan.status="Active";
  plan.milestones = [{ ...m, dependsOn: ["other"] }];
  await assert.rejects(put(owner, { status: "completed" }), /blocked/);
  plan.milestones = [{ ...m, hiddenSections: ["Tasks"] }];
  await assert.rejects(route.POST({ user: manager, json: async () => ({ project, milestoneId: m.id,
    to: worker, title: "Build", description: "Check", priority: "high", due: "" }) }), /disabled/);
  assert.equal((await put(owner, { status: "completed" })).milestoneId, m.id);
  await assert.rejects(put(owner, { action: "technical" }), /separate reviewer/);
  await assert.rejects(put(manager, { action: "confirm" }), /technical approval/);
  await put(tech, { action: "technical" });
  await assert.rejects(put(tech, { action: "return", message: "Fix" }), /current reviewer/);
  await put(manager, { action: "return", message: "Recheck" });
  assert.equal(current.status, "in_progress");
  assert.equal(current.correction, "Recheck");
  await put(owner, { status: "completed" });
  await put(tech, { action: "technical" });
  await put(manager, { action: "confirm" });
  assert.equal(current.confirmed, manager.name);
  plan.decisions = [{ kind: "milestone", target: m.id, state: "Pending" }];
  await assert.rejects(put(manager, { status: "pending" }), /under review/);
});

test("rendered task and timeline controls follow settings and permissions", () => {
  const imports = { "./Attachments": {}, "./MilestoneSections": {}, "@/lib/projects": projects, "./ProjectForms": { dates: s => s }, "./ProjectGovernance": { NoteForm: () => null } };
  imports["./Attachments"] = { FilePicker: () => null, Attachments: () => null };
  imports["./MilestoneSections"] = load("../components/projects/MilestoneSections.tsx", {
    ...imports, "@/lib/milestoneSections": sections,
  });
  const { MilestoneTasks, MilestoneHistory } = load("../components/projects/MilestoneWork.tsx", imports);
  const { MilestoneTimeline } = load("../components/projects/MilestoneTimeline.tsx", imports);
  const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
  const data = { project: p, rights: manager, taskAssignees: [worker], people: [{ id: worker }] };
  const hidden = { ...m, hiddenSections: ["Tasks", "Timeline"] };
  assert.match(render(MilestoneTasks, { data, m, tasks: [] }), /New task/);
  for(const phase of [1,2]){
    const early={...data,project:{...p,phase,status:phase===1?"Draft":"Planning"},rights:{...manager,execute:false}};
    const html=render(MilestoneTasks,{data:early,m,tasks:[t]});
    assert.match(html,/New task/);
    assert.doesNotMatch(html,/Start task|Submit for technical review/);
    assert.doesNotMatch(render(MilestoneTasks,{data:{...early,rights:{manage:false,execute:false}},m,tasks:[]}),/New task/);
    assert.doesNotMatch(render(MilestoneTasks,{data:early,m,tasks:[],locked:true}),/New task/);
  }
  assert.equal(render(MilestoneTasks, { data, m: hidden, tasks: [] }), "");
  const existing = render(MilestoneTasks, { data, m: hidden, tasks: [{ ...t, canUpdate: true }] });
  assert.match(existing, /Start task/);
  assert.match(existing, /Attach task files/);
  const builder = render(imports["./MilestoneSections"].MilestoneSections, { m, data });
  assert.match(builder, /Add custom section/);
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

test("private fields stay hidden and required checks, optional submitted files and ownership gate completion", () => {
  const privateSection = { visibility: "Management", editors: "Team", fields: [{ label: "Sensitive", kind: "Checkbox", required: true }] };
  const publicSection = { visibility: "Team", editors: "Leads", fields: [{ kind: "Number", required: true, value: "0" }] };
  const space = { sections: [privateSection, publicSection] };
  const view = sections.visibleSpace(space, false);
  assert.equal(view.privatePending, true);
  assert.doesNotMatch(JSON.stringify(view), /Sensitive/);
  assert.ok(!sections.mayFill(privateSection, false, true));
  assert.ok(!sections.mayFill(publicSection, false, true, "other", "mine"));
  assert.ok(sections.mayFill(publicSection, false, false, "mine", "mine"));
  privateSection.fields[0].value = "yes";
  assert.equal(sections.outstanding(space.sections).length, 0);
  publicSection.fields.push({ kind: "Deliverable", versions: [{ review: { approved: false } }] });
  assert.equal(sections.outstanding(space.sections).length, 1);
});

test("sections, task files, versioned corrections, independent decisions and locks use the work route", async () => {
  let space;
  const files = [], notices = [];
  const db = {
    milestone_spaces: {
      findOne: async () => structuredClone(space),
      updateOne: async (q, update) => { space = structuredClone(update.$set); },
    },
    milestone_files: { insertMany: async rows => files.push(...rows), findOne: async q => files.find(f => f.id === q.id) },
  };
  const plan = { ...p, status: "Active" };
  const member = { _id: worker, name: "Member", execute: true };
  const route = load("../app/api/projects/milestones/work/route.ts", {
    "@/lib/api-middleware": { withAuth: f => f }, "@/lib/db": { connectDB: async () => {} },
    "@/lib/projects": projects, "@/lib/milestoneSections": sections,
    "@/lib/projectAccess": { ...access, getProject: async () => plan, visibleWorkstreams: u => u.streams },
    "@/lib/projectMutation": { requireProject, projectFailure: e => { throw e; }, changeProject: (u,id,r,fn) => fn(plan,{}) },
    "@/lib/projectNotifications": { notifyMilestones: async (...args) => notices.push(args) },
    "@/lib/projectFiles": { readFiles: async form => form.getAll("file").map(name => ({ id: randomUUID(), bytes: Buffer.from("file"), name })),
      download: f => f.name },
    "@/models/Task": { default: { db: { collection: key => db[key] }, findOne: () => ({ session: async () => t }) } },
  });
  const post = async (user, args) => {
    const form = new FormData();
    for (const [k,v] of Object.entries({ project, milestone: m.id, revision: "0", ...args })) form.set(k,v);
    const result = await route.POST({ user, formData: async () => form });
    assert.equal(result.milestoneId, m.id);
  };
  const create = { action: "section", name: "Design", visibility: "Team", editors: "Team" };
  await assert.rejects(post(member, create), /management/);
  await post(manager, create);
  await post(manager, { action: "layout", panel: "Tasks", direction: "up" });
  assert.equal(space.layout[3], "Tasks");
  const section = space.sections[0].id;
  await post(manager, { section, action: "field", label: "Drawing", kind: "Deliverable", required: "on" });
  const field = space.sections[0].fields[0].id;
  const submit = { section, field, action: "submit", note: "CAD", file: "v1.pdf" };
  const review = { section, field, action: "review", note: "Need changes", decision: "return" };
  await assert.rejects(post({ ...member, streams: [] }, submit), /unavailable/);
  await post(member, submit);
  await assert.rejects(post(member, submit), /returned/);
  await assert.rejects(post({ ...member, manage: true }, review), /independent/);
  await post(manager, review);
  await post(member, { ...submit, file: "v2.pdf" });
  await post(manager, { ...review, note: "Accepted", decision: "approve" });
  assert.equal(notices.length, 2);
  assert.equal(sections.outstanding(space.sections).length, 0);
  assert.deepEqual(space.sections[0].fields[0].versions.map(v => v.files[0].name), ["v1.pdf","v2.pdf"]);
  await assert.rejects(post(manager, { action: "remove", section, field }), /empty/);
  await assert.rejects(post(manager, { ...create, section, visibility: "Management" }), /visibility/);
  const attach = { action: "attach", task, file: "task.pdf" };
  await assert.rejects(post({ ...member, _id: "other" }, attach), /assignee/);
  await post(member, attach);
  assert.equal(space.attachments[0].task, task);
  const get = user => route.GET({ user, nextUrl: { searchParams: new URLSearchParams({ project, file: files[0].id }) } });
  assert.equal(await get(member), "v1.pdf");
  assert.equal((await get({ ...member, streams: [] })).status, 404);
  plan.decisions = [{ kind: "milestone", target: m.id, state: "Pending" }];
  await assert.rejects(post(manager, create), /locked/);
});

test("scheduled reminders escalate once per threshold along active reporting lines", () => {
  const org = load("../lib/organization.ts");
  const { milestoneAlerts } = load("../lib/milestoneReminders.ts", { "./organization": org, "./projects": projects });
  const positions = ["worker","lead","owner"].map((holder,i) => ({
    holder, id: holder, rank: [7,5,3][i], parent: ["lead","owner",""][i], starts: "2020-01-01", ends: "",
  }));
  const plan = { ...p, members: positions.map(a => a.id), owner: "owner" };
  const item = { ...t, positionId: "worker", assignedTo: { userId: "worker" }, dueDate: "2027-01-01" };
  const run = day => milestoneAlerts(plan, positions, [item], [], new Date("2027-01-0" + day));
  assert.deepEqual(run(1), []);
  assert.deepEqual(run(2)[0].recipients, ["lead"]);
  assert.equal(run(2)[0].id, run(3)[0].id);
  assert.notEqual(run(2)[0].id, run(4)[0].id);
  assert.deepEqual(run(4)[0].recipients, ["lead","owner"]);
  item.status = "completed";
  item.reviewSince = "2027-01-03";
  assert.deepEqual(run(3), []);
  assert.match(run(4)[0].message, /Technical/);
  item.confirmed = "manager";
  assert.deepEqual(run(4), []);
});

test("relative milestone weights, task estimates, scoped spend and capacity are independent", () => {
  const analytics = load("../lib/milestonePlanning.ts", { "./projects": projects, "./milestoneSections": sections });
  const done = { ...m, id: "done", done: true, weight: 3 };
  assert.equal(projects.projectProgress({ milestones: [done,m] }),75);
  const complete = { ...t, status:"completed", technicalApproval:"Tech",confirmed:"Manager",weight:3 };
  const open = { ...t, hours: 8, dueDate: "2027-01-01" };
  const data = { project: { milestones: [done,m] }, tasks:[complete,open],blockers:[] };
  assert.equal(analytics.workSummary(data,m).work.progress,75);
  assert.equal(analytics.weightedWork(data),94);
  const stage = (patch,changes={}) => analytics.milestoneStage({ ...data,rights:{tier:3}, ...changes },{ ...m,...patch },"2027-05-01");
  assert.equal(stage({}),"In progress");
  assert.equal(stage({}, { tasks:[complete] }),"Ready for approval");
  assert.equal(stage({inReview:true}),"In review");
  assert.equal(stage({done:true}),"Complete");
  assert.equal(stage({}, { blockers:[{kind:"Issue",milestone:m.id}] }),"Blocked");
  assert.equal(stage({}, { workstreams:[] }),"Open");
  assert.equal(analytics.workSummary({ ...data,tasks:[],blockers:[{kind:"Issue",milestone:m.id}] },m).ready,false);
  const costs = analytics.milestoneCosts({ ...m,allocation:20 },[
    { milestone:m.id,amount:12,kind:"OpEx" }, { milestone:m.id,amount:2,kind:"PO" },
    { milestone:"other",amount:50,kind:"CapEx" }, { milestone:m.id,amount:21,kind:"Quote" }]);
  assert.deepEqual(costs,{spent:12,committed:2,balance:8});
  const [group] = analytics.workload([complete,open,{...open,dueDate:"2027-02-01"}],"2027-01-02");
  assert.equal(group.hours,8);
  assert.equal(group.late,1);
});

test("template copies preserve requirements but strip owners, values and evidence", () => {
  const source = sections.starterTemplates()[0].sections;
  Object.assign(source[0].fields[2], { owner: "private", value:"private", versions:[{note:"private"}] });
  const clone = sections.freshSections(source,randomUUID);
  assert.notEqual(clone[0].id,source[0].id);
  assert.equal(clone[0].fields[2].required,true);
  assert.doesNotMatch(JSON.stringify(clone),/private/);
});

test("board and both export formats use only the allowed records", async () => {
  const planning = load("../lib/milestonePlanning.ts", { "./projects":projects,"./milestoneSections":sections });
  const reports = load("../lib/milestoneReports.ts", { "./projects":projects,"./milestonePlanning":planning });
  const board = load("../components/projects/MilestoneBoard.tsx", {
    "@/lib/projects":projects,"@/lib/milestonePlanning":planning,"./ProjectForms": { dates:s=>s,Progress:()=>null },
  });
  const data = { project:{ ...p, name:"Test",budgetCurrency:"KES" },people:[],rights:{finance:false},workstreams:[m.id],
    tasks:[{ ...t,status:"in_progress" }],blockers:[],ledger:[] };
  const rows = [{ ...m,title:"=10+1 & notes" },{ ...m,id:"outside",title:"Excluded" }];
  const html = renderToStaticMarkup(React.createElement(board.MilestoneBoard,{ data,rows,status:m=>planning.milestoneStage(data,m,"2027-01-01") }));
  assert.match(html,/In progress · 1/);
  const report = reports.milestoneReport(data,rows,()=> "Open");
  assert.doesNotMatch(JSON.stringify(report),/Excluded|Budget/);
  const files = require("fflate").unzipSync(await reports.excelBytes(report));
  const xml = Buffer.from(files["xl/worksheets/sheet1.xml"]).toString();
  assert.match(xml,/=10\+1 &amp; notes/);
  assert.doesNotMatch(xml,/<f>/);
  const pdf = await reports.pdfDocument(report);
  assert.equal(pdf.getNumberOfPages(),2);
  assert.ok(pdf.output().startsWith("%PDF"));
});

test("the management roster uses active positions, excludes the requester across roles and keeps signed decisions locked", () => {
  const organization = load("../lib/organization.ts");
  const deps = { "@/lib/organization":organization, "@/lib/organizationStore":{}, "@/models/Project":{},
    "@/lib/access":{fullAdmin:()=>false,external:()=>false,activeAssignments:()=>[]}, "@/lib/projects":projects };
  if (fs.existsSync(require.resolve("../lib/projectAccess.ts").replace("projectAccess.ts","projectScope.ts"))) {
    deps["./projectScope"] = load("../lib/projectScope.ts",{"./access":deps["@/lib/access"],"./organization":organization});
  }
  const projectAccess = load("../lib/projectAccess.ts",deps);
  const { managementRoster,eligibleManagers } = load("../lib/projectReviewers.ts",{
    "@/models/User":{},"./organization":organization,"./organizationStore":{},"./projectAccess":projectAccess,
  });
  const position = (id,holder,rank,parent="")=>({ id,holder,rank,parent,department:"Engineering",title:id,starts:"2020-01-01",ends:"" });
  const positions = [position("ceo","alex",1),position("senior","alex",2,"ceo"),
    position("manager","jane",4,"ceo"),position("owner","sam",7,"manager"),
    {...position("former","past",3,"ceo"),suspended:true},{...position("expired","ended",3,"ceo"),ends:"2021-01-01"},position("member","member",7,"manager")];
  const users = [...new Set(positions.map(a=>a.holder))].map(id=>({_id:id,name:id,role:"normal"}));
  const plan = {...p,owner:"sam",ownerPosition:"owner",department:"Engineering",status:"Active"};
  const managers = managementRoster(plan,positions,users,true);
  assert.deepEqual(managers.map(a=>a.id),["alex","alex","jane"]);
  assert.deepEqual(eligibleManagers(managers,"alex").map(a=>a.id),["jane"]);
  assert.equal(eligibleManagers(managers,"jane").length,1);
  assert.deepEqual(eligibleManagers(managers.filter(a=>a.id==="alex"),"alex"),[]);
  const pending = { requester:"alex",kind:"milestone",state:"Pending" };
  const as = (id,pos)=>({_id:id,role:"normal",organization:organization.accessFor(positions,id,"normal",pos)});
  assert.equal(projectAccess.canDecideProject(as("alex","senior"),plan,pending),false);
  assert.equal(projectAccess.canDecideProject(as("jane","manager"),plan,pending),true);
  assert.equal(projectAccess.canDecideProject(as("jane","manager"),plan,{...pending,approver:"jane"}),true);
  assert.equal(projectAccess.canDecideProject(as("jane","manager"),plan,{...pending,approver:"else"}),false);
  assert.equal(projectAccess.canDecideProject(as("jane","manager"),{...plan,status:"On Hold"},pending),false);
  assert.equal(projectAccess.canDecideProject(as("jane","manager"),plan,{...pending,state:"Approved"}),false);
});

test("only admins can explicitly override their own open milestone and the decision records the exception", async () => {
  const { govern, projectAction } = load("../lib/projectGovernance.ts", {
    "./overridePolicy":{}, "@/lib/projectUpdates":{}, "@/lib/projectDirectory":{}, "@/lib/projectMilestones":{planInput:require("zod").z.any()},
    "@/lib/projectAccess":{...access,canDecideProject:()=>false,projectMember:()=>false},
    "@/lib/projectMutation":{requireProject}, "@/lib/projects":projects, "@/models/Task":{},
  });
  const d = {id:randomUUID(),kind:"milestone",state:"Pending",target:m.id,requester:manager._id,title:"Delivery",reason:"Delivered"};
  const input = {action:"overrideMilestone",id:d.id,note:"Verified delivery in person"};
  const run = (role,patch={},fields={},user={}) => govern({...manager,role,...user},
    {...p,status:"Active",decisions:[{...d,...patch}],...fields},{},input);
  for (const role of ["admin","super_admin"]) {
    const result = await run(role);
    assert.equal(result.fields.milestones[0].done,true);
    assert.equal(result.fields.milestones[0].evidence,d.reason);
    assert.equal(result.milestoneId,m.id);
    assert.equal(result.evidence.decision.overrideRole,role==="admin"?"Admin":"Super Admin");
    assert.equal(result.evidence.decision.note,input.note);
    assert.equal(result.evidence.decision.decidedBy,manager.name);
    assert.equal(result.evidence.decision.state,"Approved");
  }
  for (const role of ["normal","moderator","partner"]) await assert.rejects(run(role));
  for (const patch of [{kind:"gate"},{kind:"capital"},{cost:1},{state:"Rejected"},{requester:worker},{reason:""},{target:"missing"}])
    await assert.rejects(run("admin",patch));
  for (const fields of [{status:"On Hold"},{status:"Archived"},{cancelled:true},{milestones:[{...m,done:true}]}])
    await assert.rejects(run("super_admin",{},fields));
  for (const user of [{manage:false},{readOnly:true},{organization:{mode:"special"}}]) await assert.rejects(run("admin",{},{},user));
  const valid = command => projectAction.safeParse({project,revision:0,command}).success;
  assert.ok(valid(input));
  const request={action:"milestone",id:m.id,done:true,evidence:"Verified",proof:"https://example.org/proof",approver:worker};
  assert.ok(valid(request));
  assert.ok(!valid({...request,proof:"javascript:bad()"}));
  assert.ok(!valid({...input,note:"          "}));
  assert.ok(!valid({...input,role:"admin"}));
  await assert.rejects(govern({...manager,role:"admin"},{...p,decisions:[d]},{},{...input,action:"decide",approve:true}));
});

test("the override form is separate from normal sign-off and only renders with server permission", () => {
  const {DecisionCard} = load("../components/projects/ProjectGovernance.tsx", {
    "@/lib/projects":projects, "./ProjectForms":{dates:s=>s},"./PortfolioMetrics":{}, "./ProjectPeople":{}
  });
  const render = flag => renderToStaticMarkup(React.createElement(DecisionCard,{
    data:{project:p},decision:{kind:"milestone",state:"Pending",canOverrideMilestone:flag}
  }));
  assert.match(render(true),/Override and approve/);
  assert.doesNotMatch(render(false),/Override and approve/);
});

test("project cards show names only, with one manager entry per account", () => {
  const person = {id:worker,name:"Taylor Doe",positionId:"pos",title:"Secret job",pfNumber:"PF-900"};
  const data = {project:{...p,owner:worker,assignments:[{key:"pos",title:"Secret role"}]},people:[person,{...person,positionId:"second"}],
    decisions:[],managers:[person,person],rights:{}};
  const deps = {"@/lib/projects":projects,"@/lib/milestoneSections":sections,"./ProjectForms":{},"./Attachments":{},"./ProjectGovernance":{}};
  const {ProjectTeam} = load("../components/projects/ProjectPeople.tsx",deps);
  const {ManagementPanel} = load("../components/projects/ManagementPanel.tsx",deps);
  for (const component of [ProjectTeam,ManagementPanel]) {
    const html = renderToStaticMarkup(React.createElement(component,{data}));
    assert.equal(html.split("Taylor Doe").length,2);
    assert.doesNotMatch(html,/Secret|PF-900/);
  }
});

test("milestones use saved section order, hide disabled tabs and keep member labels simple", () => {
  const empty = () => null;
  const planning = load("../lib/milestonePlanning.ts",{"./projects":projects,"./milestoneSections":sections});
  const {Milestones} = load("../components/projects/ProjectMilestones.tsx",{
    "@/lib/projects":projects,"@/lib/milestoneSections":sections,"@/lib/milestonePlanning":planning,
    "./MilestoneRoadmap":{Groups:empty,Road:empty,Entry:empty,Feed:empty},"@/lib/milestoneImport":{},
    "./ProjectForms":{Drawer:({children})=>children,Progress:empty,dates:v=>v},"./ProjectDiscussion":{Conversation:empty},"./Attachments":{FilePicker:empty},
    "./ProjectGovernance":load("../components/projects/ProjectGovernance.tsx",{
      "@/lib/projects":projects, "./ProjectForms":{dates:s=>s},"./PortfolioMetrics":{}, "./ProjectPeople":{}
    }),"./ProjectUpdates":{},"./MilestoneWork":{MilestoneTasks:empty},"./MilestoneSections":{MilestoneSections:empty},
    "./MilestonePlanning":{Capacity:empty,Planning:empty},"./MilestoneBoard":{ReportButtons:empty},"./MilestoneTimeline":{}
  });
  const data = {project:{...p,milestones:[{...m,lead:"pos",checklist:["Inspect"],hiddenSections:["History","Tasks"]}]},
    rights:{tier:4},member:true,tasks:[],decisions:[],posts:[],blockers:[],comments:[],
    spaces:[{milestone:m.id,sections:[],layout:["Checklist",...sections.panels.filter(a=>a!=="Checklist")]}],
    people:[{positionId:"pos",name:"Taylor Doe",title:"Secret job",pfNumber:"PF-900"}]};
  const html = renderToStaticMarkup(React.createElement(Milestones,{data,selected:m.id}));
  assert.match(html,/Taylor Doe/);
  assert.doesNotMatch(html,/Secret job|PF-900|>History<|>Tasks<|>Files</);
  assert.ok(html.indexOf(">Checklist<")>=0 && html.indexOf(">Checklist<")<html.indexOf(">Overview<"));
  assert.match(html,/>Board</);
  assert.match(html,/>Timeline</);
  assert.match(html,/>Pending</);
  assert.doesNotMatch(html,/Mark complete|>Undo</);
  const renderChecklist=()=>renderToStaticMarkup(React.createElement(Milestones,{data:{...data,selected:"pos"},selected:m.id}));
  assert.match(renderChecklist(),/>Mark complete</);
  assert.doesNotMatch(renderChecklist(),/type="checkbox"/);
  data.project.milestones[0].checked=[0];
  assert.match(renderChecklist(),/Completed<\/span>/);
  assert.match(renderChecklist(),/>Undo</);
  assert.match(html,/Finish the items below first\.[\s\S]*Complete checklist item · Inspect/);
  assert.doesNotMatch(html,/Finish the items above|Sign-off|Request sign-off/);
  assert.match(renderChecklist(),/>Mark milestone as complete</);
  data.tasks=[
    {...t,title:"Install motor"},
    {...t,_id:"2",status:"completed",title:"Inspect frame"},
    {...t,_id:"3",status:"completed",title:"Verify controls",technicalApproval:"Sam"},
    {...t,_id:"4",status:"completed",title:"Test brakes",technicalApproval:"Sam",confirmed:"Pat"},
    {...t,_id:"5",status:"cancelled",title:"Removed work"},
    {...t,_id:"6",status:"completed",milestoneId:"other",title:"Unrelated work"}
  ];
  data.blockers=[{milestone:m.id,kind:"Issue",title:"Missing parts"}];
  data.spaces[0].sections=[{fields:[{id:"a",label:"Test report",kind:"Deliverable",required:true}]}];
  const waiting=renderChecklist();
  for(const label of ["Resolve issue · Missing parts","Finish task · Install motor","Get technical approval · Inspect frame","Get manager approval · Verify controls","Submit deliverable · Test report"])
    assert.ok(waiting.indexOf(label)>waiting.indexOf("Finish the items below first."));
  assert.match(waiting,/Completed tasks \(3\)[\s\S]*Inspect frame[\s\S]*Verify controls[\s\S]*Test brakes/);
  assert.doesNotMatch(waiting,/Removed work|Unrelated work|>Mark milestone as complete</);
  data.tasks=[data.tasks[3]];
  data.blockers=[];
  data.spaces[0].sections=[];
  data.project.milestones[0].inReview=true;
  assert.match(renderChecklist(),/Completed tasks \(1\)[\s\S]*Test brakes[\s\S]*Awaiting approval/);
  data.project.milestones[0].inReview=false;
  data.project.milestones[0].done=true;
  assert.match(renderChecklist(),/Completed tasks \(1\)[\s\S]*Test brakes/);
  assert.doesNotMatch(renderChecklist(),/>Undo<|>Mark complete</);
});

test("board task cards follow the review sequence and respect milestone visibility",()=>{
  const planning = load("../lib/milestonePlanning.ts",{"./projects":projects,"./milestoneSections":sections});
  const {boardCards,taskMove} = load("../components/projects/MilestoneBoard.tsx",{
    "@/lib/projects":projects,"@/lib/milestonePlanning":planning,"./ProjectForms":{},
  });
  const data = {project:{...p,status:"Active"},userId:manager._id,people:[],rights:manager,blockers:[],tasks:[t]};
  const cards=(patch={},row=m,extra={})=>boardCards({...data,...extra,tasks:[{...t,...patch}]},[row],()=>"Open",true);
  assert.equal(cards()[0].stage,"To do");
  assert.equal(cards({status:"in_progress"})[0].stage,"In progress");
  assert.equal(cards({status:"completed"})[0].detail,"Technical review");
  assert.equal(cards({status:"completed",technicalApproval:"Pat"})[0].detail,"Manager review");
  assert.equal(cards({status:"completed",technicalApproval:"Pat",confirmed:"Sam"})[0].stage,"Complete");
  assert.equal(cards({status:"cancelled"}).length,0);
  assert.equal(cards({},{...m,hiddenSections:["Tasks"]}).length,0);
  assert.equal(cards({},m,{workstreams:[]}).length,0);
  assert.equal(cards({},{...m,done:true})[0].locked,true);
  assert.equal(cards({},{...m,inReview:true})[0].locked,true);
  assert.equal(cards({},m,{planPending:true})[0].locked,true);
  const own={...t,canUpdate:true};
  assert.deepEqual(taskMove(own,"In progress",data),{status:"in_progress"});
  assert.deepEqual(taskMove(own,"In review",data),{status:"completed"});
  assert.equal(taskMove(t,"In progress",data),undefined);
  assert.equal(taskMove(own,"Complete",data),undefined);
  const review={...own,status:"completed",canApprove:true};
  assert.equal(taskMove(review,"Complete",data),undefined);
  const approved={...review,technicalApproval:"Pat"};
  assert.equal(taskMove(approved,"Complete",{...data,userId:worker}),undefined);
  assert.deepEqual(taskMove(approved,"Complete",data),{action:"confirm"});
  assert.equal(taskMove(approved,"Complete",{...data,rights:{execute:false}}),undefined);
});

test("new milestone creation preserves signed milestones even when stored fields are in a different order",async()=>{
  const lib=load("../lib/projectMilestones.ts",{
    "./milestoneSections":sections,"./projects":projects,"./projectAccess":access,"./projectMutation":{requireProject},"@/models/Task":{}
  });
  const signed={title:"Design",id:randomUUID(),done:true,due:"2027-01-02",signedBy:"Pat",finishedAt:"2027-01-02",
    checklist:["Draw"],checked:[0],weight:2,files:[{size:10,name:"plan",id:randomUUID()}],evidence:"Signed design"};
  const before=structuredClone(signed);
  const existing={...p,status:"Active",milestones:[signed]};
  const api=load("../app/api/projects/milestones/route.ts",{
    "next/server":{},"@/models/Project":{},"@/lib/milestoneSections":sections,"@/lib/projectConversations":{},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/db":{},"@/lib/projectAccess":access,
    "@/lib/projectDirectory":{memberFields:async()=>({memberPositions:[]})},
    "@/lib/projectMutation":{requireProject,changeProject:async(user,id,revision,apply)=>apply(existing,{})},
    "@/lib/projectMilestones":lib,"@/lib/projectFiles":{readFiles:async()=>[],storeFiles:async()=>[]},
    "@/lib/projectUpdates":{},"@/lib/projects":projects
  });
  const form=new FormData();
  for(const [k,v] of Object.entries({action:"create",project,revision:"1",title:"Build",due:"2027-04-30",dependsOn:signed.id}))form.set(k,v);
  const result=await api.POST({user:manager,formData:async()=>form});
  assert.deepEqual(result.fields.milestones[0],before);
  assert.equal(result.fields.milestones[1].title,"Build");
  assert.equal(result.fields.milestones[1].done,false);
  const validate=patch=>lib.validatePlan({...existing,milestones:[{...before,...patch},m]},[],existing);
  assert.doesNotThrow(()=>validate({inReview:false}));
  for(const patch of [{title:"Changed"},{due:"2027-02-01"},{evidence:"New"},{checked:[]},{signedBy:"Other"},{weight:3}])
    assert.throws(()=>validate(patch),/Reopen/);
  assert.throws(()=>lib.validatePlan({...existing,milestones:[m]},[],existing),/cannot be removed/);
});

test("member choices use the selected or assigned position and keep separate accounts with identical names",()=>{
  const a={id:worker,name:"Pat",positionId:"first"},b={...a,positionId:"second"},c={...a,id:"another",positionId:"third"};
  const all=[a,b,c];
  assert.deepEqual(projects.uniquePeople(all),[a,c]);
  assert.deepEqual(projects.uniquePeople(all,["second","first"]),[b,c]);
  assert.deepEqual(projects.uniquePeople(all,["first","second"]),[a,c]);
  assert.deepEqual(all,[a,b,c]);
});

test("milestone edits retain completed items by name and respect review and file permissions",async()=>{
  const lib=load("../lib/projectMilestones.ts",{
    "./milestoneSections":sections,"./projects":projects,"./projectAccess":access,"./projectMutation":{requireProject},"@/models/Task":{}
  });
  const position=randomUUID(), file={id:randomUUID(),name:"report",size:10};
  const current={...m,lead:position,checklist:["Draw","Test"],checked:[0],files:[file],weight:4};
  const existing={...p,status:"Active",memberPositions:[position],milestones:[current]};
  const api=load("../app/api/projects/milestones/route.ts",{
    "next/server":{},"@/models/Project":{},"@/lib/milestoneSections":sections,"@/lib/projectConversations":{},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/db":{},"@/lib/projectAccess":{...access,visibleWorkstreams:u=>u.streams},
    "@/lib/projectDirectory":{},"@/lib/projectMutation":{requireProject,changeProject:async(user,id,revision,apply)=>apply(existing,{})},
    "@/lib/projectMilestones":lib,"@/lib/projectFiles":{readFiles:async f=>f.getAll("file"),storeFiles:async()=>[file]},
    "@/lib/projectUpdates":{},"@/lib/projects":projects
  });
  const editor={...manager,edit:true};
  const post=(user,action="edit",patch={})=>{
    const form=new FormData();
    for(const [k,v] of Object.entries({action,project,milestone:m.id,revision:"1",title:"Next",due:m.due,lead:position,checklist:"Test\nDraw",...patch}))form.set(k,v);
    if(action==="files")form.append("file","report");
    return api.POST({user,formData:async()=>form});
  };
  const rows=JSON.stringify([{title:"First",due:m.due,category:"QA",weight:4},{title:"Second",due:m.due,dependencies:[0]}]);
  await assert.rejects(post({},"import",{rows}),/managers/);
  const batch=await post(manager,"import",{rows});
  assert.equal(batch.fields.milestones.length,3);
  assert.deepEqual(batch.fields.milestones[2].dependsOn,[batch.fields.milestones[1].id]);
  await assert.rejects(post(manager,"import",{rows:JSON.stringify([{title:"Bad",due:m.due,dependencies:[0]}])}),/Circular/);
  await assert.rejects(post(editor,"reschedule",{due:"2027-05-07"}),/reason/);
  await assert.rejects(post(manager,"reschedule",{due:"2027-05-07",reason:"Vendor delay"}),/approved plan/);
  const moved=await post(editor,"reschedule",{due:"2027-05-07",reason:"Vendor delay"});
  assert.equal(moved.fields.milestones[0].due,"2027-05-07");
  assert.match(moved.description,/2027-04-30 to 2027-05-07 .*Vendor delay/);
  const result=await post(editor);
  assert.equal(result.milestoneId,m.id);
  const row=result.fields.milestones[0];
  assert.deepEqual(row.checked,[1]);
  assert.deepEqual(row.files,[file]);
  assert.equal(row.weight,4);
  assert.equal(row.title,"Next");
  await assert.rejects(post(manager),/approved plan/);
  await assert.rejects(post({...editor,streams:[]}),/unavailable/);
  await assert.rejects(post(editor,"edit",{lead:randomUUID()}),/project members/);
  await assert.rejects(post(editor,"edit",{dependsOn:m.id}));
  await assert.rejects(post({},"files"),/assigned team/);
  const uploaded=await post({organization:{selected:position}},"files");
  assert.equal(uploaded.fields.milestones[0].files.length,2);
  current.files=Array(5).fill(file);
  await assert.rejects(post(editor,"files"),/five files/);
  existing.decisions=[{kind:"milestone",state:"Pending",target:m.id}];
  await assert.rejects(post(editor),/under review/);
  existing.decisions=[];
  current.done=true;
  await assert.rejects(post(editor,"files"),/signed off/);
  await assert.rejects(post(editor),/signed off/);
});

test("card shortcuts follow blockers, checklist, task reviews, sign-off and access",()=>{
  const {nextStep}=load("../lib/milestonePlanning.ts",{"./projects":projects,"./milestoneSections":sections});
  const data={project:p,rights:manager,blockers:[],tasks:[]};
  const step=(row={},extra={})=>nextStep({...data,...extra},{...m,...row});
  assert.equal(step().task,"new");
  assert.equal(step({blocked:true}).panel,"Overview");
  assert.equal(step({checklist:["Test"]}).panel,"Checklist");
  assert.equal(step({},{blockers:[{kind:"Issue",milestone:m.id}]}).label,"View open issues");
  const review={...t,status:"completed"};
  assert.equal(step({},{tasks:[review]}).label,"Technical review");
  review.technicalApproval="Pat";
  assert.equal(step({},{tasks:[review]}).label,"Manager review");
  review.confirmed="Alex";
  assert.equal(step({},{tasks:[review]}).panel,"Sign-off");
  assert.equal(step({done:true}).panel,"Sign-off");
  assert.equal(step({},{workstreams:[]}),undefined);
  assert.equal(step({},{rights:{tier:5}}),undefined);
});

test("edit and copy forms show unique names and never copy dates, assignments or checks",()=>{
  const empty=()=>null;
  const {MilestoneComposer}=load("../components/projects/ProjectPeople.tsx",{
    "@/lib/projects":projects,"@/lib/milestoneSections":sections,
    "./ProjectForms":{Drawer:({children})=>children,SectionOptions:empty},"./Attachments":{FilePicker:empty}
  });
  const source={...m,lead:"first",checklist:["Inspect"],checked:[0],acceptance:"Green light"};
  const data={project:{...p,memberPositions:["first","second"],milestones:[source]},rights:{...manager,edit:true},
    people:["first","second"].map(positionId=>({positionId,id:worker,name:"Taylor Doe",title:"Hidden title",pfNumber:"PF-900"}))};
  const render=editing=>renderToStaticMarkup(React.createElement(MilestoneComposer,{data,source,editing}));
  const edit=render(true),copy=render(false);
  assert.equal(edit.match(/Taylor Doe/g).length,1);
  assert.doesNotMatch(edit,/Hidden title|PF-900/);
  assert.match(edit,/Save changes/);
  assert.match(edit,/Delete milestone/);
  assert.doesNotMatch(copy,/Delete milestone/);
  data.rights.edit=false;
  assert.doesNotMatch(render(true),/Delete milestone/);
  assert.match(edit,/2027-04-30/);
  assert.match(copy,/Copy of Build/);
  assert.match(copy,/Green light/);
  assert.match(copy,/Inspect/);
  assert.doesNotMatch(copy,/Taylor Doe|checked=""/);
  assert.doesNotMatch(copy,/<input[^>]*value="2027-04-30"/);
});

test("codes survive reordering, deletion and forged metadata, with original dates retained",()=>{
  const a={...m,id:randomUUID()},b={...m,id:randomUUID()};
  const original=projects.numberMilestones({milestones:[]},[a,b]);
  assert.deepEqual(original.milestones.map(projects.milestoneCode),["MS-01","MS-02"]);
  const changed=projects.numberMilestones(original,[{...b,due:"2027-05-05",originalDue:"2020-01-01",sequence:88},a]);
  assert.deepEqual(changed.milestones.map(projects.milestoneCode),["MS-02","MS-01"]);
  assert.equal(changed.milestones[0].originalDue,b.due);
  const removed=projects.numberMilestones(changed,[a]);
  const next=projects.numberMilestones(removed,[a,m]);
  assert.equal(projects.milestoneCode(next.milestones[1]),"MS-03");
  const legacy=projects.numberMilestones({...p,baseline:{milestones:[{...m,due:"2026-12-01"}]}},[m]);
  assert.equal(legacy.milestones[0].originalDue,"2026-12-01");
});

test("CSV and Excel paste resolve owners, columns, dates and quoted names",()=>{
  const {parseSheet,shift,blueprint}=load("../lib/milestoneImport.ts");
  const people=[{id:worker,positionId:"first",name:"Taylor"}];
  const csv='Title,Phase,Due Date,Owner,Weight\r\n"Review, sign",QA,2027-01-01,Taylor,25%';
  const row=parseSheet(csv,people)[0];
  assert.equal(row.lead,"first");
  assert.equal(row.weight,25);
  assert.equal(row.title,"Review, sign");
  assert.equal(parseSheet("Phase\tTitle\tDue Date\nQA\tReview\t46388",people)[0].due,"2027-01-01");
  assert.equal(shift("2027-01-29",7),"2027-02-05");
  assert.throws(()=>parseSheet(csv,[]),/member/);
  assert.throws(()=>parseSheet(csv,[...people,...people]),/unique/);
  assert.throws(()=>parseSheet(csv.replace("2027-01-01","2027-02-29"),people),/YYYY/);
  assert.throws(()=>parseSheet(csv.replace("25%","0"),people),/weight/);
  const copy=blueprint([{...m,done:true,lead:"one",proof:"secret",checked:[0],checklist:["Verify"]},{...m,id:"two",dependsOn:[m.id]}]);
  assert.deepEqual(copy[1].dependencies,[0]);
  assert.deepEqual(copy[0].checklist,["Verify"]);
  assert.doesNotMatch(JSON.stringify(copy),/secret|lead|checked|done/);
});

test("grouped list and activity show phase, public notes, schedule drift and approved records only",()=>{
  const planning=load("../lib/milestonePlanning.ts",{"./projects":projects,"./milestoneSections":sections});
  const {Groups,Feed,Road}=load("../components/projects/MilestoneRoadmap.tsx",{
    "@/lib/projects":projects,"@/lib/milestonePlanning":planning,"@/lib/milestoneImport":{},"./ProjectForms":{dates:d=>d}
  });
  const rows=[{...m,originalDue:"2027-01-01",sequence:1,category:"Launch",priority:"Major"},{...m,id:"hidden",sequence:2,hiddenSections:["History"]}];
  const data={project:{...p,milestones:rows},rights:manager,tasks:[],people:[],blockers:[],posts:[],decisions:[],
    comments:[{author:"Kai",message:"Ready",at:"2027-02-02",milestone:m.id},{author:"Guest",guest:"guest",message:"Private",at:"2027-02-03",milestone:m.id}],
    milestoneActivity:[{milestoneId:"hidden",description:"Hidden change",at:"2027-01-01"}]};
  const render=C=>renderToStaticMarkup(React.createElement(C,{data,rows}));
  const html=render(Groups);
  for(const word of ["MS-01","Launch","Major","Ready","<del"])assert.ok(html.includes(word));
  assert.doesNotMatch(html,/Private/);
  assert.match(render(Road),/MS-02/);
  assert.doesNotMatch(render(Feed),/Hidden change|Private/);
});

test("a zipped Excel worksheet reads shared strings and numeric dates",async()=>{
  const {zipSync,strToU8}=require("fflate");
  const {parse}=require("next/dist/compiled/node-html-parser");
  const {spreadsheet,parseSheet}=load("../lib/milestoneImport.ts");
  const file=new File([zipSync({
    "xl/sharedStrings.xml":strToU8("<sst><si><t>Build approved</t></si></sst>"),
    "xl/worksheets/sheet1.xml":strToU8('<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>46388</v></c></row></worksheet>')
  })],"plan.xlsx");
  const prior=global.DOMParser;
  global.DOMParser=class {parseFromString(s){return parse(s);}};
  try{
    const [row]=parseSheet(await spreadsheet(file),[]);
    assert.equal(row.title,"Build approved");
    assert.equal(row.due,"2027-01-01");
  }finally{global.DOMParser=prior;}
});

test("saved roadmaps belong to the manager and selected position, and exclude proof and people",async()=>{
  const docs=new Map();
  const records={
    findOne:async({_id})=>docs.get(_id),
    insertOne:async d=>docs.set(d._id,d),
    countDocuments:async()=>docs.size,
    deleteOne:async({_id})=>({deletedCount:Number(docs.delete(_id))})
  };
  const api=load("../app/api/projects/milestones/route.ts",{
    "next/server":{},"@/models/Project":{default:{db:{collection:()=>records}}},"@/lib/milestoneSections":sections,
    "@/lib/milestoneImport":load("../lib/milestoneImport.ts"),"@/lib/projectConversations":{},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/db":{},"@/lib/projectAccess":access,
    "@/lib/projectDirectory":{},"@/lib/projectMutation":{requireProject,changeProject:async(user,id,revision,apply)=>apply({...p,milestones:[{...m,lead:"private",proof:"private"}]}, {})},
    "@/lib/projectMilestones":{milestoneInput:require("zod").z.object({})},"@/lib/projectFiles":{readFiles:async()=>[]},
    "@/lib/projectUpdates":{},"@/lib/projects":projects
  });
  const post=(action,selected="one",user=manager)=>{
    const f=new FormData();
    for(const [key,value] of Object.entries({action,project,revision:"3",name:"Standard"}))f.set(key,value);
    return api.POST({user:{...user,organization:{selected}},formData:async()=>f});
  };
  await assert.rejects(post("saveTemplate","one",{}),/management/);
  await post("saveTemplate");
  assert.equal(docs.size,1);
  assert.doesNotMatch(JSON.stringify([...docs.values()]),/private/);
  await assert.rejects(post("saveTemplate"),/already used/);
  await assert.rejects(post("removeTemplate","two"),/unavailable/);
  await post("removeTemplate");
  assert.equal(docs.size,0);
});

test("update edits verify the original author, preserve sharing and files, and reject stale saves",async()=>{
  const id=randomUUID(), author={_id:worker,name:"Pat",tier:4};
  const post={id,project,author:"Pat",title:"Original",message:"First",kind:"Progress",revision:4,
    audiences:["team"],files:[{id:randomUUID(),name:"proof"}],links:[],milestone:m.id,at:"2027-01-01"};
  let events=[{revision:4,actorId:worker,evidence:{post:id}}];
  const cursor=rows=>({sort(){return this},project(){return this},toArray:async()=>structuredClone(rows)});
  const records={find:()=>cursor([post]),findOne:async()=>structuredClone(post),
    updateOne:async(filter,patch)=>{
      assert.equal(filter.id,id);
      assert.equal(filter.project,project);
      Object.assign(post,patch.$set);
      post.editVersion=(post.editVersion||0)+patch.$inc.editVersion;
      return {modifiedCount:1};
    }};
  const updates=load("../lib/projectUpdates.ts",{
    "./projects":projects,"./projectAccess":{...access,projectShare:()=>null},"./projectMutation":{requireProject},
    "@/models/Project":{default:{db:{collection:key=>key==="project_audit"?{find:()=>cursor(events)}:records}}}
  });
  const plan={...p,revision:5,status:"Active"};
  const edit=updates.editInput.parse({id,title:"Fixed",message:"Correction",kind:"Risk",editVersion:"0",links:[],
    recipients:["unwanted"],files:[],audiences:["guests"],milestone:"different"});
  assert.equal((await updates.postHistory(author,plan))[0].canEdit,true);
  const sameName={...author,_id:manager._id};
  assert.equal((await updates.postHistory(sameName,plan))[0].canEdit,false);
  await assert.rejects(updates.editUpdate(sameName,plan,{},edit),/author/);
  await assert.rejects(updates.editUpdate(author,{...plan,status:"On Hold"},{},edit),/author/);
  await assert.rejects(updates.editUpdate(author,plan,{},{...edit,kind:"Decision"}),/managers/);
  events[0].revision=3;
  await assert.rejects(updates.editUpdate(author,plan,{},edit),/author/);
  events[0].revision=4;
  const result=await updates.editUpdate(author,plan,{},edit);
  assert.equal(result.evidence.before.title,"Original");
  assert.equal(post.message,"Correction");
  assert.equal(post.authorId,worker);
  assert.ok(post.editedAt);
  assert.equal(post.revision,4);
  assert.deepEqual(post.audiences,["team"]);
  assert.equal(post.files[0].name,"proof");
  assert.equal(post.milestone,m.id);
  await assert.rejects(updates.editUpdate(author,plan,{},edit),/changed/);
  events=[];
  await updates.editUpdate(author,plan,{},{...edit,editVersion:1});
  assert.equal(post.editVersion,2);
});

test("update cards pair names with photos and open an editor with the previous text and links",()=>{
  const {PostCard,UpdateComposer,LinkedUpdates}=load("../components/projects/ProjectUpdates.tsx",{
    "@/lib/projects":projects,"./ProjectForms":{Drawer:({children})=>children},"./Attachments":{Attachments:()=>null}
  });
  const data={project:p,rights:manager,shares:[]};
  const post={id:randomUUID(),canEdit:true,author:"Taylor Doe",authorId:worker,title:"Build report",kind:"Risk",
    at:"2027-01-01",message:"Original message",nextSteps:"Verify",links:["https://example.com/report"],files:[]};
  const render=props=>renderToStaticMarkup(React.createElement(PostCard,{data,refresh:()=>{},post:{...post,...props}}));
  const html=render({});
  assert.match(html,/Edit<\/button>/);
  assert.ok(html.includes("/api/user/photo?id="+worker));
  assert.equal(html.split("Taylor Doe").length,2);
  const fallback=render({authorId:undefined,canEdit:false});
  assert.doesNotMatch(fallback,/api\/user\/photo|Edit<\/button>/);
  assert.match(fallback,/>TD</);
  const preview=renderToStaticMarkup(React.createElement(LinkedUpdates,{ids:[m.id],data:{...data,posts:[
    {...post,milestone:m.id},{...post,id:"other",milestone:"another",title:"Unrelated"},{...post,id:"general",title:"General"}
  ]}}));
  assert.match(preview,/Build report/);
  assert.match(preview,/Original message/);
  assert.match(preview,/Back to editing/);
  assert.doesNotMatch(preview,/Unrelated|General|Edit<\/button>|tab=Milestones/);
  const editor=renderToStaticMarkup(React.createElement(UpdateComposer,{data,original:post}));
  for(const value of ["Build report","Original message","Verify","https://example.com/report","Save changes"])assert.ok(editor.includes(value));
  assert.doesNotMatch(editor,/name="audiences"|name="milestone"|Publish update/);
});

test("milestone deletion protects linked records, approvals and dependencies", async()=>{
  let linked="";
  const taskModel={exists:()=>({session:async()=>linked==="task"}),db:{collection:name=>({findOne:async()=>name===linked})}};
  const lib=load("../lib/projectMilestones.ts",{
    "./milestoneSections":sections,"./projects":projects,"./projectAccess":access,"./projectMutation":{requireProject},"@/models/Task":{default:taskModel}
  });
  const target={...m,sequence:1};
  const plan={...p,status:"Draft",milestones:[target]};
  const api=load("../app/api/projects/milestones/route.ts",{
    "next/server":{},"@/models/Project":{},"@/lib/milestoneSections":sections,"@/lib/projectConversations":{},
    "@/lib/api-middleware":{withAuth:f=>f},"@/lib/db":{},"@/lib/projectAccess":access,
    "@/lib/projectDirectory":{},"@/lib/projectMutation":{requireProject,changeProject:async(u,id,rev,fn)=>fn(plan,{})},
    "@/lib/projectMilestones":lib,"@/lib/projectFiles":{readFiles:async()=>[]},
    "@/lib/projectUpdates":{},"@/lib/projects":projects
  });
  const remove=(user={...manager,edit:true})=>{
    const form=new FormData();
    for(const [key,value] of Object.entries({project,revision:"1",action:"delete",milestone:m.id}))form.set(key,value);
    return api.POST({user,formData:async()=>form});
  };
  await assert.rejects(remove(manager),/approved plan/);
  for(linked of ["task","project_updates","milestone_spaces","milestone_comments"])await assert.rejects(remove(),/cannot be deleted/);
  linked="";
  target.files=[{id:randomUUID()}];
  await assert.rejects(remove(),/attached files/);
  delete target.files;
  plan.decisions=[{kind:"milestone",target:m.id,state:"Pending"}];
  await assert.rejects(remove(),/review/);
  plan.decisions=[];
  target.done=true;
  await assert.rejects(remove(),/signed off/);
  target.done=false;
  const other={...m,id:randomUUID(),title:"QA",dependsOn:[m.id]};
  plan.milestones.push(other);
  await assert.rejects(remove(),/QA/);
  other.dependsOn=[];
  other.done=true;
  const result=await remove();
  assert.deepEqual(result.fields.milestones,[other]);
  assert.equal(result.fields.progress,100);
  assert.equal(result.result.deletedId,m.id);
  assert.equal(result.evidence.removed.title,m.title);
  plan.milestones=[target];
  assert.equal((await remove()).fields.progress,0);
});

test("only the linked updates warning opens the milestone preview without submitting the editor",()=>{
  const {EditorWarning}=load("../components/projects/ProjectForms.tsx",{"@/lib/projects":projects,"@/lib/projectTeam":{}});
  let opened;
  const props={ids:[m.id],message:projects.linkedUpdatesWarning,viewUpdates:ids=>{opened=ids;}};
  const warning=EditorWarning(props);
  assert.match(renderToStaticMarkup(warning),/linked updates and cannot be deleted.*View updates/);
  const button=warning.props.children;
  assert.equal(button.props.type,"button");
  button.props.onClick();
  assert.deepEqual(opened,[m.id]);
  assert.doesNotMatch(renderToStaticMarkup(EditorWarning({...props,message:"This milestone has linked tasks and cannot be deleted."})),/<button/);
});
