const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
function load(file, imports = {}) {
  const exports = {};
  const {outputText} = ts.transpileModule(fs.readFileSync(require.resolve(file),"utf8"),{
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
  });
  new Function("exports","require",outputText)(exports, key => imports[key] ?? require(key));
  return exports;
}

const templates = load("../lib/assignmentTemplates.ts");
const BSON = require("mongoose").mongo.BSON;
const role = BSON.deserialize(BSON.serialize({ key:"p",title:"Project owner",department:undefined },{ignoreUndefined:false}));
const notice = { _id:"notice", type:"project_assignment", recipient:{userId:"a",email:"a@example.test"},
  metadata:{project:"project",roles:[role]},actionUrl:"/dashboard/projects/project" };
const appointment = { ...notice,type:"role_changed",metadata:{appointmentMail:true,position:"p",appointmentTitle:"Engineer"} };
async function run(item, response={data:{id:"ref"}}, claim=1, published=templates.defaults) {
  const sent = [];
  let result, filter;
  const mail = load("../lib/projectAssignmentEmails.ts",{
    "./assignmentTemplates":templates,
    "./assignmentTemplateStore":{getAssignmentTemplates:async()=>published},
    resend:{Resend:class {emails={send:async (...args)=>{sent.push(args);return response;}}}},
    "@/models/Notification":{default:{
      find(query){filter=query;return {sort:()=>({limit:()=>({lean:async()=>[item]})})};},
      updateOne:async(_,update)=>{result=update.$set;return {modifiedCount:claim};}
    }},
    "@/models/User":{default:{findOne:()=>({select:async()=>({name:"Test",email:"a@example.test"})})}},
    "@/models/Project":{default:{findById:()=>({lean:async()=>({name:"Project",owner:"a",ownerPosition:"p",members:["a"],memberPositions:["p"]})})}},
    "./organizationStore":{organizationStore:async()=>({company:{findOne:async()=>({positions:[{id:"p",holder:"a",title:"Engineer"}]})}})},
    "./organization":{inTerm:()=>true}
  });
  const previous=process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY="mock";
  try { await mail.sendProjectAssignments(); }
  finally { if(previous===undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY=previous; }
  return {sent,result,filter};
}

test("BSON null department matches the current project role and uses no-reply",async()=>{
  assert.equal(role.department,null);
  const {sent,result}=await run(notice);
  assert.equal(sent.length,1);
  assert.equal(sent[0][0].from,"no-reply@lunadynamic.com");
  assert.equal(sent[0][1].idempotencyKey,"project-assignment/notice");
  assert.equal(result["metadata.emailStatus"],"sent");
  assert.equal(result["metadata.providerId"],"ref");
});
test("appointment queue includes only designated company notices and checks the current title",async()=>{
  const {sent,filter}=await run(appointment);
  assert.equal(filter.$and[0].$or[1]["metadata.appointmentMail"],true);
  assert.match(sent[0][0].text,/Engineer/);
  assert.equal(sent[0][0].from,"no-reply@lunadynamic.com");
  assert.equal((await run({...appointment,metadata:{...appointment.metadata,appointmentTitle:"Old"}})).sent.length,0);
});
test("stale project roles and concurrent claims do not send",async()=>{
  assert.equal((await run({...notice,metadata:{roles:[{...role,title:"Old"}]}})).sent.length,0);
  assert.equal((await run(notice,undefined,0)).sent.length,0);
});
test("provider rejection, rate limits and missing references never report sent",async()=>{
  const rejected=await run(notice,{error:{name:"validation_error",message:"Domain is not verified"}});
  assert.equal(rejected.result["metadata.emailStatus"],"failed");
  assert.match(rejected.result["metadata.emailProblem"],/Verify/);
  for (const response of [{error:{name:"rate_limit_exceeded",message:"wait"}},{}]) {
    assert.equal((await run(notice,response)).result["metadata.emailStatus"],"retry");
  }
});

test("worker sends the published project and appointment copy with member fields", async()=>{
  const published={...templates.defaults,version:4,
    owner:{subject:"Lead {{project}}",body:"Hello {{name}}\n{{roles}}"},
    appointment:{subject:"Welcome {{name}}",body:"Your role is {{role}}"}};
  const project=await run(notice,undefined,1,published);
  assert.equal(project.sent[0][0].subject,"Lead Project");
  assert.match(project.sent[0][0].text,/Hello Test\nProject owner/);
  assert.equal(project.result["metadata.templateVersion"],4);
  const company=await run(appointment,undefined,1,published);
  assert.match(company.sent[0][0].text,/Your role is Engineer/);
  assert.equal(company.sent[0][0].from,templates.sender);
});

test("templates reject unsupported fields and render dynamic content as plain text",()=>{
  assert.ok(templates.problem("appointment",{subject:"Hi",body:"{{project}}"}));
  assert.ok(templates.problem("member",{subject:"New\nHeader",body:"Hi"}));
  const email=templates.renderEmail({subject:"Hi {{name}}",body:"<b>{{role}}</b>"},
    {name:"Test\nMember",role:"A & B"},"https://admin.lunadynamic.com");
  assert.equal(email.subject,"Hi Test Member");
  assert.match(email.html,/&lt;b&gt;A &amp; B&lt;\/b&gt;/);
});

test("system template access, version conflict and per-template publishing",async()=>{
  const middleware=load("../lib/api-middleware.ts",{
    "@/lib/security":{crossOrigin:()=>false},
    "@/lib/access":load("../lib/access.ts",{"./organization":{}}),
    "@/lib/response":{returnError:x=>x},
    "@/lib/auth":{verifyAuthToken:async r=>({success:true,user:r.account})}
  });
  let current=templates.defaults;
  const route=load("../app/api/system/email-templates/route.ts",{
    "@/lib/api-middleware":middleware,
    "@/lib/assignmentTemplates":templates,
    "@/lib/assignmentTemplateStore":{getAssignmentTemplates:async()=>current,assignmentStore:async()=>({insertOne:async doc=>{current=doc;}})}
  });
  const request=(role,mode="system",version=0)=>({
    account:{_id:"123",profileComplete:true,role,organization:{mode}},method:"POST",nextUrl:{pathname:"/api/system/email-templates"},
    json:async()=>({kind:"member",subject:"Hello",body:"Hi {{name}}",version})
  });
  assert.equal((await route.POST(request("normal"))).status,403);
  assert.equal((await route.GET(request("moderator"))).status,403);
  assert.equal((await route.POST(request("admin","position"))).status,403);
  assert.equal((await route.POST(request("admin"))).status,200);
  assert.equal(current.member.subject,"Hello");
  assert.deepEqual(current.appointment,templates.defaults.appointment);
  assert.equal((await route.POST(request("super_admin"))).status,409);
  assert.equal((await route.POST(request("super_admin","system",1))).status,200);
  assert.equal(current.version,2);
});

test("older publications retain their edits and gain all missing templates", async () => {
  const original = { subject: "Custom", body: "Hello {{name}}" };
  const store = load("../lib/assignmentTemplateStore.ts", {
    "./assignmentTemplates": templates,
    "./organizationStore": { organizationStore: async () => ({
      connection: { db: { collection: () => ({ findOne: async () => ({ version: 3, member: original }) }) } },
    }) },
  });
  const current = await store.getAssignmentTemplates();
  assert.deepEqual(current.member, original);
  for (const kind of templates.kinds) assert.equal(templates.problem(kind, current[kind]), "");
  assert.ok(templates.problem("documents", { subject: "New", body: "Hello" }));
  assert.ok(templates.problem("login", { subject: "{{code}}", body: "Hello" }));
});

test("birthday delivery uses published copy, escapes names and sends once per day", async () => {
  const sent = [];
  const keys = new Set();
  const deliveries = {
    insertOne: async entry => {
      if (keys.has(entry._id)) throw { code: 11000 };
      keys.add(entry._id);
    },
    updateOne: async () => {},
  };
  const worker = load("../lib/birthdays.ts", {
    "@/lib/db": { connectDB: async () => ({ connection: { db: { collection: () => deliveries } } }) },
    "@/models/User": { default: { find: () => ({ select: async () => [{ _id: "a", name: "A & B", email: "a@example.test" }] }) } },
    "@/models/Notification": { default: { create: async () => {} } },
    "./assignmentTemplates": templates,
    "./assignmentTemplateStore": { getAssignmentTemplates: async () => ({
      birthday: { subject: "Celebrate {{name}}", body: "Enjoy your day, {{name}}!" },
    }) },
    resend: { Resend: class { emails = { send: async mail => { sent.push(mail); return {}; } }; } },
  });
  const now = new Date("2026-12-29T05:00:00Z");
  assert.equal((await worker.sendBirthdays(now)).sent, 1);
  assert.equal((await worker.sendBirthdays(now)).sent, 0);
  assert.equal(sent[0].subject, "Celebrate A & B");
  assert.match(sent[0].html, /Enjoy your day, A &amp; B!/);
  assert.doesNotMatch(sent[0].html, /<a /);
});

test("published account emails keep secrets out of subjects and preserve links and expiry", async () => {
  const sent = [];
  const published = { ...templates.defaults };
  for (const kind of ["login", "verification", "reset", "changed", "task", "mention"]) {
    published[kind] = { subject: kind, body: "Custom " + templates.defaults[kind].body };
  }
  const mail = load("../lib/email.ts", {
    "./utils": { getEnvironmentVariable: () => "https://example.test" },
    "./assignmentTemplates": templates,
    "./assignmentTemplateStore": { getAssignmentTemplates: async () => published },
    resend: { Resend: class { emails = { send: async item => { sent.push(item); return {}; } }; } },
  });
  const email = "a@example.test";
  await mail.sendLoginCode(email, "987654");
  await mail.sendVerificationEmail(email, "123456");
  await mail.SendPWDResetEmail({ email, name: "Alex", token: "test-token" });
  await mail.sendPasswordChangedEmail({ email, name: "Alex" });
  await mail.NOtifyAdminuser({ email, name: "Sam", username: "Alex", title: "Review", description: "<b>Report</b>" });
  await mail.sendProjectMention(email, "Sam", "/dashboard/projects/a", "id");
  assert.deepEqual(sent.map(item => item.subject), ["login", "verification", "reset", "changed", "task", "mention"]);
  assert.ok(sent.every(item => item.text.startsWith("Custom ")));
  assert.match(sent[0].text, /987654[\s\S]*10 minutes/);
  assert.match(sent[1].text, /123456[\s\S]*24 hours/);
  assert.match(sent[2].html, /https:\/\/example.test\/auth\/reset-password\?token=test-token/);
  assert.match(sent[4].text, /Review\nReport/);
  assert.match(sent[5].text, /Open conversation\nhttps:\/\/example.test\/dashboard\/projects\/a/);
});

test("registration and document deliveries use their own templates and preserve attachments", async () => {
  const sent = [];
  const published = { ...templates.defaults };
  const queue = ["welcome", "documents", "review", "registration"].map(kind => {
    published[kind] = { subject: kind + " for {{name}}", body: "Update: {{message}}" };
    return {
      _id: kind, recipient: { userId: "a", name: "Alex", email: "a@example.test" },
      title: "Update", message: "Your details", actionUrl: kind === "review" ? "/dashboard/organization" : "/profile",
      metadata: { welcome: kind === "welcome", resendDocuments: kind === "documents" ? ["certificate"] : undefined },
    };
  });
  const original = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "test";
  try {
    const worker = load("../lib/registrationMail.ts", {
      "./assignmentTemplates": templates,
      "./assignmentTemplateStore": { getAssignmentTemplates: async () => published },
      "./membershipTemplates": load("../lib/membershipTemplates.ts"),
      "./membershipDocuments": { membershipFiles: async () => ({
        certificate: { buffer: Buffer.from("test") }, agreement: { buffer: Buffer.from("test") },
      }) },
      "@/models/User": { default: { findOne: () => ({ select: async () => ({ _id: "a", email: "a@example.test" }) }) } },
      "@/models/Notification": { default: {
        find: () => ({ sort: () => ({ limit: () => ({ lean: async () => queue }) }) }),
        updateOne: async () => ({ modifiedCount: 1 }),
      } },
      resend: { Resend: class { emails = { send: async mail => { sent.push(mail); return { data: { id: "ref" } }; } }; } },
    });
    await worker.sendRegistrationEmails("a", queue.map(item => item._id));
    assert.deepEqual(sent.map(item => item.subject), queue.map(item => item._id + " for Alex"));
    assert.ok(sent.every(item => item.text.startsWith("Update: Your details")));
    assert.deepEqual(sent.map(item => item.attachments?.length), [2, 1, undefined, undefined]);
    assert.match(sent[2].text, /Review applicant profile/);
  } finally {
    if (original === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = original;
  }
});
