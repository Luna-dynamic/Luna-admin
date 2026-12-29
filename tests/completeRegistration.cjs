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

const org=load("../lib/organization.ts");
const regs=load("../lib/registrations.ts",{"./organization":org});
const workflow=load("../lib/positionWorkflow.ts",{"./organization":org});
const policy=load("../lib/overridePolicy.ts",{"./organization":org,"./projects":load("../lib/projects.ts")});
const admin={_id:"a".repeat(24),role:"super_admin",organization:{mode:"system"},name:"Admin"};
const manager={_id:"b".repeat(24),name:"Manager"};
const holder="c".repeat(24), parent=require("node:crypto").randomUUID();
const supervisor={id:parent,rank:4,holder:manager._id,title:"Director",department:"Engineering",starts:"2020-01-01",ends:""};
const details={title:"Engineer",department:"Engineering",holder,parent,duties:"Develop",responsibilities:"Test",
  authority:"Standard",timeline:"Ongoing",payment:"Separate agreement",starts:"2020-01-01",ends:"",financialApproval:false};
const body={holder,revision:2,profile:"f".repeat(64),reason:"Supervisor and VP unavailable",proposal:{action:"create",rank:6,details}};
class ProjectError extends Error {constructor(message,status){super(message);this.status=status;}}
function setup(stage,request) {
  const company={revision:2,positions:[supervisor],pending:[],registrations:stage?[{holder,stage,request,requestedBy:"other",supervisor:parent,supervisorHolder:manager._id}]:[]};
  const person={_id:holder,name:"Applicant",email:"member@example.test",profileComplete:false};
  const records={},sent=[],projects=[];
  const store={company:{findOne:async f=>!f.revision || f.revision===company.revision?company:null},
    history:{insertMany:async events=>{records.history=events;}},
    connection:{transaction:async fn=>fn("session"),db:{collection:name=>({insertOne:async doc=>{records[name]=doc;}})}}};
  const route=load("../app/api/system/overrides/registration/route.ts",{
    "next/server":{NextResponse:Response,after:fn=>fn()},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/overridePolicy":policy,"@/lib/organization":org,
    "@/lib/organizationStore":{organizationStore:async()=>store},"@/lib/registrations":regs,
    "@/lib/registrationStore":{applicant:async()=>person,profileVersion:()=>body.profile,
      officers:async()=>({positions:[supervisor],accounts:new Map([[manager._id,manager]])}),
      saveRegistration:async(state,current,session,complete)=>{assert.ok(complete);state.registrations=[];state.revision++;}},
    "@/lib/positionWorkflow":workflow,
    "@/lib/registrationProjects":{registrationProjectOptions:async()=>[],reviewRegistrationProject:async(s,ps,p)=>({placement:{...p,name:"Demo"},project:{}}),
      addRegistrationMember:async(...args)=>projects.push(args)},
    "@/lib/projectMutation":{ProjectError,requireProject:(ok,msg,status)=>{if(!ok)throw new ProjectError(msg,status)}},
    "@/lib/membershipDocuments":{issueMembership:async(session,member)=>{assert.equal(member.pfNumber,"LD1011");return {documents:{certificate:true,agreement:true}};}},
    "@/lib/staffNumber":{ensurePF:async()=>"LD1011"},
    "@/lib/registrationMail":{notifyRegistration:async(s,u,h,n)=>{sent.push(...n);return ["notice"];},deliverNotices:async()=>"Queued."},
    "@/lib/projectAssignmentEmails":{sendProjectAssignments:async()=>{}}
  });
  return {company,records,sent,projects,person,post:(patch={},user=admin)=>route.POST({user,json:async()=>({...body,...patch})}),
    get:()=>route.GET({user:admin,nextUrl:new URL("https://example.test/?holder="+holder)})};
}
test("complete from signup, supervisor, VP or HR with no other reviewers, issue originals and record the actual actor",async()=>{
  for(const stage of [undefined,"supervisor","vp","hr"]){
    const {post,get,company,records,sent,person}=setup(stage);
    assert.equal((await (await get()).json()).stage,stage||"intake");
    assert.equal((await post()).status,200);
    assert.equal(company.positions[1].holder,holder);
    assert.equal(company.registrations.length,0);
    assert.equal(records.registration_records.overrideBy,admin._id);
    assert.equal(records.registration_records.documents.certificate,true);
    assert.equal(records.system_approval_overrides.reason,body.reason);
    assert.equal(records.system_approval_overrides.previousStage,stage||"intake");
    assert.equal(sent.length,2);
    assert.equal(sent[0].welcome,true);
    assert.equal(person.profileComplete,false);
    assert.equal((await post({revision:3})).status,409);
    assert.equal(company.positions.length,2);
  }
});
test("a placement and a held request are handled as part of the same completion",async()=>{
  const {post,projects,records}=setup("supervisor",{kind:"hold",message:"Waiting"});
  assert.equal((await post({project:{id:"e".repeat(24),title:"Designer",responsibilities:"Design"}})).status,200);
  assert.equal(projects[0][4].id,records.registration_records.position);
  assert.equal(records.registration_records.resolvedRequest.kind,"hold");
});
test("declined, stale, self, elevated roles and unauthorized attempts cannot finish",async()=>{
  const {post,company,sent}=setup("hr");
  for(const user of [{...admin,role:"admin"},{...admin,_id:holder},{...admin,organization:{mode:"position"}}])
    assert.equal((await post({},user)).status,403);
  for(const patch of [{profile:"a".repeat(64)},{revision:1},{reason:""},{proposal:{...body.proposal,rank:2}},
    {proposal:{...body.proposal,details:{...details,financialApproval:true}}},
    {proposal:{...body.proposal,details:{...details,holder:manager._id}}}])
    assert.ok((await post(patch)).status>=400);
  assert.equal((await setup("vp",{kind:"declined"}).post()).status,409);
  assert.equal(company.positions.length,1);
  assert.equal(sent.length,0);
});
