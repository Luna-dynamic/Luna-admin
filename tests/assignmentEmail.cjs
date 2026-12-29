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
