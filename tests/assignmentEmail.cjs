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

const BSON = require("mongoose").mongo.BSON;
const role = BSON.deserialize(BSON.serialize({ key:"p",title:"Project owner",department:undefined },{ignoreUndefined:false}));
const notice = { _id:"notice", type:"project_assignment", recipient:{userId:"a",email:"a@example.test"},
  metadata:{project:"project",roles:[role]},actionUrl:"/dashboard/projects/project" };
const appointment = { ...notice,type:"role_changed",metadata:{appointmentMail:true,position:"p",appointmentTitle:"Engineer"} };
async function run(item, response={data:{id:"ref"}}, claim=1) {
  const sent = [];
  let result, filter;
  const mail = load("../lib/projectAssignmentEmails.ts",{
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
