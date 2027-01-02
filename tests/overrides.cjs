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
const org = load("../lib/organization.ts");
const projects = load("../lib/projects.ts");
const policy = load("../lib/overridePolicy.ts", {"./organization":org,"./projects":projects});
const me = "me";
const admin = {role:"super_admin", organization:{mode:"system"}, _id:me, name:"Test reviewer"};
const p = {status:"Active",budget:100, milestones:[{id:"m"}], revision:8, _id:"a".repeat(24)};
const d = {id:"d",kind:"milestone",target:"m",state:"Pending", requester:"other",title:"Review"};
const task = {_id:"b".repeat(24),status:"completed",assignedTo:{userId:"worker"},milestoneId:"m"};
const position = {id:"pos",rank:5,holder:"member",title:"Manager",payment:"fixed"};
const request = {id:"r",kind:"change",target:"pos",before:position,after:{...position,title:"Manager of design"},initiatedByHolder:"boss"};
const state = {positions:[position],pending:[request]};
test("overrides require both Super Admin and System access",()=>{
  assert.ok(policy.overrideAccess(admin));
  for (const role of ["admin","normal","moderator"]) assert.ok(!policy.overrideAccess({...admin,role}));
  for (const mode of ["position","choose","waiting","special"]) assert.ok(!policy.overrideAccess({...admin,organization:{mode}}));
});
test("no self review, majority votes, holder swaps or money changes",()=>{
  assert.ok(policy.overridableChange(state,request,me));
  for(const user of ["member","boss"]) assert.ok(!policy.overridableChange(state,request,user));
  for(const changes of [{kind:"delete"},{kind:"appoint"}])
    assert.ok(!policy.overridableChange(state,{...request,...changes},me));
  for(const changes of [{payment:"raise"},{financialApproval:true},{paymentOfficer:true},{holder:"x"},{projectRole:"Director"}])
    assert.ok(!policy.overridableChange(state,{...request,after:{...request.after,...changes}},me));
});
test("project decisions preserve budget, external acceptance, closed state and independence",()=>{
  for (const kind of ["gate","milestone","plan","change"])
    assert.ok(policy.overridableDecision(p,{...d,kind,plan:{budget:100},definition:{}},me));
  for (const change of [{requester:me},{state:"Approved"},{kind:"acceptance"},{kind:"contract"},{kind:"capital"},
      {kind:"plan",plan:{budget:500}},{kind:"change",cost:1,definition:{}},{target:"missing"}])
    assert.ok(!policy.overridableDecision(p,{...d,...change},me));
  assert.ok(!policy.overridableDecision({...p,status:"On Hold"},d,me));
});
test("tasks must be independent, complete, unlocked and reviewed in sequence",()=>{
  assert.equal(policy.taskReview(p,task,me),"technical");
  assert.equal(policy.taskReview(p,{...task,technicalApproval:"reviewed"},me),"confirm");
  assert.equal(policy.taskReview(p,task,"worker"),undefined);
  assert.equal(policy.taskReview({...p,decisions:[d]},task,me),undefined);
  assert.equal(policy.taskReview(p,{...task,confirmed:"done"},me),undefined);
  assert.equal(policy.taskReview(p,{...task,status:"pending"},me),undefined);
});
const queue = load("../lib/approvalQueue.ts", {"./projects":projects,"./overridePolicy":policy,
  "./handovers":{requiredApprovals:t=>t.rank===1?4:1}, "./registrations":{}, "./registrationStore":{},
  "@/models/User":{default:{find:()=>({select:()=>({session:()=>({lean:()=>[{_id:"other",name:"Incoming"}]})})})}}});
test("handover authorization requires release and never transfers ownership",async()=>{
  const h={id:"h",target:"pos",from:"member",to:"other",startedBy:"member",approvals:[]};
  const list=async patch=>(await queue.organizationQueue({...state,pending:[],handovers:[{...h,...patch}]},me)).rows;
  assert.equal((await list({})).length,0);
  assert.equal((await list({releasedAt:"now"})).length,1);
  assert.equal((await list({releasedAt:"now",to:me})).length,0);
  assert.equal((await list({releasedAt:"now",approvals:[{}]})).length,0);
  assert.equal(position.holder,"member");
});
test("server rechecks revision, role and reason and commits an audit entry with the mutation",async()=>{
  const records=[], updates=[], deletions=[];
  const deletionRequest = {id:"request", actor:"Owner", requester:"owner", reason:"Duplicate project"};
  class ProjectError extends Error { constructor(message,status){super(message);this.status=status;} }
  const route=load("../app/api/system/overrides/route.ts",{
    "@/lib/projectAssignmentEmails":{sendProjectAssignments:async()=>{}},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/approvalQueue":queue,"@/lib/overridePolicy":policy,
    "@/lib/pendingReviews":{}, "@/lib/registrationStore":{}, "@/lib/organization":org,
    "@/models/Partner":{}, "@/models/FinancialRecord":{},
    "@/lib/organizationStore":{organizationStore:async()=>({connection:{transaction:fn=>fn("session"),
      db:{collection:()=>({insertOne:async (entry,opts)=>records.push({entry,opts})})}}})},
    "@/lib/positionWorkflow":{PolicyError:Error},"@/lib/positionRemoval":{},"@/lib/reconcileWork":{},"@/lib/registrationProjects":{},
    "@/lib/registrations":{},"@/lib/projectGovernance":{govern:async()=>({description:"milestone"})},
    "@/lib/projectMutation":{ProjectError,requireProject:(condition,msg,status)=>{if(!condition)throw new ProjectError(msg,status)},
      deleteProject:async(session,user,project,reason)=>deletions.push({session,user,project,reason}),
      saveProjectMutation:async(session,user,project,mutation)=>updates.push({session,mutation})},
    "@/models/Notification":{},"@/models/Task":{},"@/models/User":{},
    "@/models/Project":{default:{findById:()=>({session:()=>({lean:()=>({...p,decisions:[d],deletionRequest})})})}}
  });
  const post=(patch={},user=admin)=>route.POST({user,json:async()=>({kind:"decision",project:p._id,id:"d",revision:8,
    approve:true,reason:"The reviewer is unavailable",...patch})});
  assert.equal((await post({},{...admin,role:"admin"})).status,403);
  assert.equal((await post({reason:" "})).status,400);
  assert.equal((await post({revision:7})).status,409);
  assert.equal((await post({id:"unknown"})).status,409);
  assert.equal(updates.length,0);
  assert.equal(records.length,0);
  assert.equal((await post()).status,200);
  assert.equal(records[0].entry.by,me);
  assert.equal(records[0].entry.reason,"The reviewer is unavailable");
  assert.equal(records[0].opts.session,updates[0].session);
  const removal = {kind:"projectDeletion",id:deletionRequest.id};
  assert.equal((await post(removal,{...admin,role:"admin"})).status,403);
  assert.equal((await post(removal,{...admin,_id:"owner"})).status,409);
  assert.equal((await post({...removal,id:"other"})).status,409);
  assert.equal((await post({...removal,revision:7})).status,409);
  assert.equal((await post({...removal,approve:false})).status,200);
  assert.equal(updates.at(-1).mutation.fields.deletionRequest,null);
  assert.equal(deletions.length,0);
  assert.equal((await post(removal)).status,200);
  assert.equal(deletions.length,1);
  assert.equal(deletions[0].session,records.at(-1).opts.session);
  assert.equal(deletions[0].project._id,p._id);
});

test("project deletion requires an active founder or CEO and a current revision",async()=>{
  const access={fullAdmin:()=>false,external:()=>false,activeAssignments:()=>[]};
  const calls=[],audit=[],session={};
  const collection=name=>({deleteMany:(filter,opts)=>calls.push({name,filter,opts}),
    insertOne:(entry,opts)=>audit.push({entry,opts})});
  const project={...p,name:"Example",members:[],owner:"owner",ledger:[{amount:15}]};
  const model={default:{db:{collection},deleteOne:(filter,opts)=>{
    calls.push({name:"projects",filter,opts});return {deletedCount:1};
  }}};
  const rights=load("../lib/projectAccess.ts",{"@/lib/access":access,
    "@/lib/organization":org,"@/lib/organizationStore":{},"@/models/Project":model,"@/lib/projects":projects});
  const deps={"@/lib/projectAccess":{...rights,getProject:async()=>project},"@/models/Project":model,
    "@/models/Task":{default:collection("tasks")},"@/models/Notification":{default:collection("notifications")},
    "@/lib/db":{connectDB:async()=>({connection:{transaction:fn=>fn(session)}})}};
  const mutation=load("../lib/projectMutation.ts",{...deps,"./projects":projects,"./projectAssignmentEmails":{},
    "./projectMentionEmails":{},"./projectNotifications":{}});
  let referral;
  const route=load("../app/api/projects/route.ts",{...deps,"@/lib/api-middleware":{withAuth:fn=>fn},
    "@/lib/projectAssignmentEmails":{},"@/lib/projects":projects,"@/lib/projectTeam":{},"@/lib/projectDirectory":{},
    "@/lib/projectMilestones":{},"@/lib/projectViews":{},"@/models/User":{},
    "@/lib/projectMutation":{...mutation,saveProjectMutation:async(s,u,p,m)=>{referral=m.fields.deletionRequest}}});
  const remove=(rank,patch={},mode="position")=>route.DELETE({
    user:{_id:"u",role:"normal",name:"Owner",organization:{mode,current:{rank},branch:[],legacyHolders:[]}},
    json:async()=>({id:p._id,revision:8,action:"delete",reason:"Duplicate project",...patch})});
  for(const rank of [2,3,4,5,6,7,8]) assert.equal((await remove(rank)).status,403);
  assert.equal((await remove(0,{},"special")).status,403);
  assert.equal((await remove(1,{revision:7})).status,409);
  project.decisions=[{state:"Pending"}];
  assert.equal((await remove(1)).status,409);
  assert.equal((await remove(0,{action:"request"})).status,200);
  assert.equal(referral.actor,"Owner");
  project.deletionRequest=referral;
  project.decisions=[];
  assert.equal((await remove(1)).status,409);
  assert.equal(calls.length,0);
  project.deletionRequest=null;
  assert.equal((await remove(1)).status,200);
  assert.deepEqual(calls[0].filter,{_id:p._id,revision:8});
  assert.deepEqual(calls[1].filter,{pathwayId:p._id});
  assert.ok(calls.every(c=>c.opts.session===session));
  assert.equal(audit[0].entry.revision,9);
  assert.deepEqual(audit[0].entry.evidence.ledger,project.ledger);
});

test("registration overrides only advance validated VP cases to available HR reviewers", async () => {
  const registrations = load("../lib/registrations.ts", {"./organization":org});
  const supervisor = {id:"supervisor",holder:"boss",rank:4,parent:"vp",starts:"2020-01-01",ends:""};
  const vp = {id:"vp",holder:"reviewer",rank:3,title:"VP",department:"Engineering",starts:"2020-01-01",ends:""};
  const hr = {...vp,id:"hr",holder:"hr-officer",department:"Human Resources"};
  const item = {stage:"vp",supervisor:"supervisor",supervisorHolder:"boss",holder:"member",vicePresident:"vp",
    vpHolder:"reviewer",rank:5,proposal:{details:{parent:"supervisor",holder:"member",title:"Manager"}}};
  const api = load("../lib/approvalQueue.ts", {"./projects":projects,"./overridePolicy":policy,
    "./handovers":{}, "./registrations":registrations, "./registrationStore":{officers:async state=>state},
    "@/models/User":{default:{find:()=>({select:()=>({session:()=>({lean:()=>[{_id:"member",name:"Applicant"}]})})})}}});
  const list = async (patch,positions=[vp,hr,supervisor]) => (await api.organizationQueue({
    revision:1, positions, pending:[], registrations:[{...item,...patch}]},me)).rows;
  const rows = await list({});
  assert.equal(rows[0].action,"Advance to HR verification");
  assert.equal((await list({vicePresident:undefined,vpHolder:undefined})).length,1);
  for (const changes of [{stage:"hr"},{stage:"supervisor"},{request:{kind:"hold"}},{proposal:null},{vpHolder:"wrong"}])
    assert.equal((await list(changes)).length,0);
  assert.equal((await list({},[supervisor,vp])).length,0);
});

const registrationRules = load("../lib/registrations.ts", {"./organization":org});
const pending = load("../lib/pendingReviews.ts", {"./overridePolicy":policy,"./organization":org, "./registrations":registrationRules,
  "./handovers":{requiredApprovals:()=>1}, "./projects":projects});
test("a queue with zero overrides still shows every outstanding position, handover and registration",()=>{
  const supervisor = {id:"s",holder:"supervisor",title:"Lead",rank:4};
  const company = {positions:[position,supervisor],pending:[{...request,kind:"delete"}],
    handovers:[{id:"h",target:"pos",from:"member",to:"incoming",approvals:[]}],
    registrations:[{holder:"review",stage:"supervisor",rank:5,supervisor:"s",supervisorHolder:"supervisor"},
      {holder:"held",stage:"intake",request:{kind:"hold"}},{holder:"closed",request:{kind:"declined"}}]};
  const people = ["new","member","review","held","closed","incoming"].map(_id=>({_id,name:_id,profileComplete:true}));
  const waiting = pending.pendingOrganization(company,me,[],people,[supervisor],new Map());
  assert.deepEqual(waiting.map(w=>w.id),["new","review","held","r","h"]);
  assert.match(waiting[1].next,/supervisor/i);
  assert.match(waiting[2].next,/hold/i);
  assert.match(waiting[3].next,/Founder/);
  const actions=pending.assignmentRows(company,me,people,[supervisor,{id:"vp",rank:3,holder:"hr"}],new Map()).rows;
  assert.deepEqual(actions.map(a=>a.id),["new","review"]);
  assert.equal(actions[1].action,"Reassign supervisor");
  assert.equal(pending.pendingOrganization(company,me,actions,people,[supervisor],new Map()).length,3);
});
test("blocked decisions and locked tasks remain visible once, without override permissions",()=>{
  const project = {...p,decisions:[d,{...d,id:"contract",kind:"contract"},{...d,id:"self",requester:me},
    {...d,id:"old",state:"Approved"}]};
  const actions = queue.projectQueue(project,[task],me);
  const waiting = pending.pendingProject(project,[task],actions,me);
  assert.deepEqual(actions.map(a=>a.id),["d"]);
  assert.equal(waiting.length,3);
  assert.match(waiting[0].next,/Financial/);
  assert.match(waiting[1].next,/Another reviewer/);
  assert.equal(waiting[2].category,"Task");
  assert.ok(waiting.every(w=>!w.action));
});
test("supervisor assignment needs dedicated fields and cannot be sent as another action",()=>{
  const input={kind:"assign",id:"a".repeat(24),revision:1,approve:true,reason:"Supervisor review needed"};
  assert.equal(queue.overrideInput.safeParse(input).success,false);
  const assignment={supervisor:require("node:crypto").randomUUID(),rank:5,department:"Research"};
  assert.ok(queue.overrideInput.safeParse({...input,assignment}).success);
  assert.equal(queue.overrideInput.safeParse({...input,assignment,kind:"position"}).success,false);
});

test("GET includes people without a registration record, pending finance and partners when no override is possible",async()=>{
  const query=rows=>({find:()=>({select:()=>({lean:async()=>rows,sort:()=>({session:()=>({lean:async()=>rows})})})})});
  const current={positions:[],pending:[],revision:1};
  const activeOfficers=[];
  const collection=()=>({find:()=>({toArray:async()=>[],sort:()=>({limit:()=>({toArray:async()=>[]})})})});
  const route=load("../app/api/system/overrides/route.ts",{
    "@/lib/projectAssignmentEmails":{sendProjectAssignments:async()=>{}},
    "@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/approvalQueue":queue,"@/lib/overridePolicy":policy,
    "@/lib/pendingReviews":pending,"@/lib/registrationStore":{officers:async()=>({positions:activeOfficers})},
    "@/lib/organization":org,"@/models/Partner":{default:query([{companyName:"Example",status:"reviewing"}])},
    "@/models/FinancialRecord":{default:query([{title:"Supplies",type:"expenditure",currency:"KES",amount:100}])},
    "@/lib/organizationStore":{organizationStore:async()=>({company:{findOne:async()=>current},connection:{db:{collection}}})},
    "@/lib/positionWorkflow":{},"@/lib/positionRemoval":{},"@/lib/reconcileWork":{},"@/lib/registrationProjects":{},
    "@/lib/registrations":registrationRules,"@/lib/projectGovernance":{},"@/lib/projectMutation":{},
    "@/models/Notification":{},"@/models/Task":{default:query([])},"@/models/User":{default:query([{_id:"new",name:"New applicant"}])},
    "@/models/Project":{default:query([])}
  });
  const result=await (await route.GET({user:admin})).json();
  assert.equal(result.rows.length,0);
  assert.deepEqual(result.waiting.map(w=>w.category),["Registration","Finance","Partner"]);
  assert.equal((await route.GET({user:{...admin,role:"admin"}})).status,403);
  activeOfficers.push({id:"sup",rank:4,title:"Director",holder:"boss",department:"Engineering"});
  const withSupervisor=await (await route.GET({user:admin})).json();
  assert.equal(withSupervisor.rows.length,1);
  assert.equal(withSupervisor.rows[0].finishOnly,true);
  assert.equal(withSupervisor.rows[0].id,"new");
  const inbox=await (await route.GET({user:admin,nextUrl:new URL("https://example.test/?inbox=1")})).json();
  assert.equal(inbox.reviews.length,1);
  assert.equal(inbox.reviews[0].href,"/dashboard/system/overrides?item=new");
  assert.equal(inbox.waiting,undefined);
  assert.deepEqual(withSupervisor.waiting.map(w=>w.category),["Finance","Partner"]);
});

test("founder routing permits independent ordinary changes, never CEO or board votes",async()=>{
  for(const rank of [2,3,5,7,8]) {
    const change={...request,founderReview:true,before:{...position,rank},after:{...request.after,rank}};
    const company={...state,positions:[change.before],pending:[change]};
    const {rows}=await queue.organizationQueue(company,me);
    assert.equal(rows[0].kind,"position");
    assert.equal(pending.pendingOrganization(company,me,rows,[],[],new Map()).length,0);
    assert.equal((await queue.organizationQueue(company,"boss")).rows.length,0);
  }
  assert.ok(!policy.overridableChange(state,{...request,before:{...position,rank:1},after:{...position,rank:1}},me));
  assert.ok(!policy.overridableChange(state,{...request,after:{...position,projectRole:"Shareholder"}},me));
  assert.match(policy.positionBlock(state,request,"member"),/Another Super Admin/);
});

test("position override approves or rejects after checking revision and the current position",async()=>{
  const before={...position,rank:2,parent:"ceo",holder:"other"};
  const change={...request,founderReview:true,before,after:{...before,title:"Chief Technical Officer"}};
  const updates=[],records=[];
  let current={positions:[{id:"ceo",rank:1,holder:"boss"},Object.fromEntries(Object.entries(before).reverse())],revision:4,pending:[change]};
  class ProjectError extends Error { constructor(message,status){super(message);this.status=status;} }
  const route=load("../app/api/system/overrides/route.ts",{
    "next/server":{NextResponse:Response,after:()=>{}},
    "@/lib/projectAssignmentEmails":{},"@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/approvalQueue":queue,"@/lib/overridePolicy":policy,
    "@/lib/pendingReviews":pending,"@/lib/registrationStore":{},"@/lib/organization":org,
    "@/models/Partner":{}, "@/models/FinancialRecord":{},
    "@/lib/organizationStore":{organizationStore:async()=>({
      company:{findOne:async filter=>filter.revision===current.revision?structuredClone(current):null,
        updateOne:async(_,update)=>{updates.push(update);return {modifiedCount:1};},
        findOneAndUpdate:async(filter,update,options)=>{
          assert.equal(filter["positions.id"],before.id);
          assert.equal(filter["pending.id"],"r");
          assert.equal(options.returnDocument,"after");
          updates.push(update);
          return {positions:current.positions.filter(p=>p.id!==update.$pull.positions.id),
            pending:current.pending.filter(r=>r.id!==update.$pull.pending.id)};
        }},
      history:{insertOne:async()=>{}},connection:{transaction:fn=>fn("session"),
      db:{collection:()=>({insertOne:async entry=>records.push(entry)})}}})},
    "@/lib/positionWorkflow":load("../lib/positionWorkflow.ts",{"./organization":org}),
    "@/lib/positionRemoval":{},"@/lib/reconcileWork":{reconcileWork:async()=>{}},"@/lib/registrationProjects":{},
    "@/lib/registrations":registrationRules,"@/lib/projectGovernance":{},
    "@/lib/projectMutation":{ProjectError,requireProject:(condition,msg,status)=>{if(!condition)throw new ProjectError(msg,status)}},
    "@/models/Notification":{default:{insertMany:async()=>{}}},"@/models/Task":{},"@/models/User":{},"@/models/Project":{}
  });
  const post=(approve,revision=4)=>route.POST({user:admin,json:async()=>({kind:"position",id:"r",revision,approve,reason:"Supervisor unavailable"})});
  assert.equal((await post(true,3)).status,409);
  assert.equal((await post(true)).status,200);
  assert.equal(updates[0].$set.positions[1].title,change.after.title);
  assert.deepEqual(updates[0].$set.pending,[]);
  assert.equal((await post(false)).status,200);
  assert.equal(updates[1].$set.positions[1].title,before.title);
  current.positions[1].title="Changed after submission";
  assert.equal((await post(true)).status,409);
  assert.equal(records.length,2);

  current.positions[1]=before;
  current.pending=[{...change,kind:"delete",after:undefined}];
  assert.equal((await post(false)).status,200);
  assert.equal(updates[2].$set.positions.length,2);
  const removed=await post(true);
  assert.equal(removed.status,200);
  assert.match((await removed.json()).message,/removed from Company structure/);
  assert.deepEqual(updates[3].$pull,{positions:{id:before.id},pending:{id:"r"}});
  assert.equal(updates[3].$inc.revision,1);
  current.positions.push({id:"report",parent:before.id});
  assert.match(policy.positionBlock(current,current.pending[0],me),/direct reports/);
  assert.equal((await post(true)).status,409);
  assert.equal(records.length,4);
});

test("finance overrides appear for independent reviewers, check freshness and never issue payments",async()=>{
  const updates=[],history=[];
  const fund={_id:"a".repeat(24),submittedBy:{_id:"other",name:"Applicant"},updatedAt:new Date(500),
    title:"Supplies",currency:"KES",amount:100,type:"expenditure",status:"pending"};
  const query=rows=>({find:()=>({select:()=>({lean:async()=>rows})})});
  const collection=()=>({insertOne:async entry=>history.push(entry),find:()=>({toArray:async()=>[],sort:()=>({limit:()=>({toArray:async()=>[]})})})});
  class ProjectError extends Error { constructor(message,status){super(message);this.status=status;} }
  const route=load("../app/api/system/overrides/route.ts",{
    "@/lib/projectAssignmentEmails":{},"@/lib/api-middleware":{withAuth:fn=>fn},"@/lib/approvalQueue":queue,"@/lib/overridePolicy":policy,
    "@/lib/pendingReviews":pending,"@/lib/registrationStore":{},"@/lib/organization":org,
    "@/models/Partner":{default:query([])}, "@/models/FinancialRecord":{default:{
      ...query([fund]),findOne:filter=>({select:()=>({session:()=>({lean:async()=>filter.status===fund.status && +filter.updatedAt===+fund.updatedAt?fund:null})})}),
      updateOne:async(filter,update,options)=>{updates.push({filter,update,options});return {modifiedCount:1};}
    }},
    "@/lib/organizationStore":{organizationStore:async()=>({company:{findOne:async()=>null},connection:{transaction:fn=>fn("session"),db:{collection}}})},
    "@/lib/positionWorkflow":{PolicyError:Error},"@/lib/positionRemoval":{},"@/lib/reconcileWork":{},"@/lib/registrationProjects":{},
    "@/lib/registrations":registrationRules,"@/lib/projectGovernance":{},
    "@/lib/projectMutation":{ProjectError,requireProject:(condition,msg,status)=>{if(!condition)throw new ProjectError(msg,status)}},
    "@/models/Notification":{},"@/models/Task":{default:query([])},"@/models/User":{},"@/models/Project":{default:query([])}
  });
  const list=async()=>await (await route.GET({user:admin})).json();
  const row=(await list()).rows[0];
  assert.equal(row.action,"Approve KES 100");
  const post=(approve,user=admin)=>route.POST({user,json:async()=>({kind:row.kind,id:row.id,revision:row.revision,approve,reason:"Reviewer unavailable"})});
  assert.equal((await post(true,{...admin,role:"admin"})).status,403);
  assert.equal((await post(true)).status,200);
  assert.equal(updates[0].update.$set.status,"approved");
  assert.equal(updates[0].update.$set.approvedBy,me);
  assert.equal(updates[0].update.$set.paidBy,undefined);
  assert.equal(updates[0].options.session,"session");
  assert.equal((await post(false)).status,200);
  assert.equal(updates[1].update.$set.status,"rejected");
  fund.submittedBy._id=me;
  assert.equal((await list()).rows.length,0);
  assert.equal((await post(true)).status,409);
  fund.submittedBy._id="other";
  fund.updatedAt=new Date(600);
  assert.equal((await post(true)).status,409);
  assert.equal(history.length,2);
  assert.equal(updates.length,2);
});

test("deletion transfers open work and preserves completed milestones and financial ownership", async () => {
  const source = {...position, starts:"2020-01-01", ends:""};
  const dest = {...source,id:"new",holder:"other"};
  const project = {...p,owner:source.holder,ownerPosition:source.id,memberPositions:[source.id],members:[source.holder],
    milestones:[{id:"open",lead:source.id,responsible:[source.id]},{id:"done",lead:source.id,done:true}]};
  const company = {positions:[source,dest],pending:[]};
  let finance=1, saved, transferred;
  const query = rows => ({select(){return this},session(){return this},lean:async()=>rows});
  const service = load("../lib/positionRemoval.ts",{
    "./organization":org,"./projectMutation":{requireProject:(ok,msg)=>{if(!ok)throw Error(msg)},
      saveProjectMutation:async(_,__,___,mutation)=>{saved=mutation.fields}},
    "@/models/Project":{default:{find:()=>query([project])}},
    "@/models/User":{default:{find:()=>query([{_id:dest.holder,name:"Staff"}])}},
    "@/models/FinancialRecord":{default:{countDocuments:()=>({session:async()=>finance})}},
    "@/models/Task":{default:{find:()=>query([{title:"Open task"}]),updateMany:async(_,u)=>{transferred=u.$set;return {matchedCount:1}}}}
  });
  const transfer=()=>service.transferRemovalWork({},admin,company,source,dest.id);
  await assert.rejects(transfer,/financial/);
  assert.equal(saved,undefined);
  finance=0;
  await transfer();
  assert.equal(saved.owner,dest.holder);
  assert.deepEqual(saved.memberPositions,[dest.id]);
  assert.equal(saved.milestones[0].lead,dest.id);
  assert.equal(saved.milestones[1].lead,source.id);
  assert.equal(transferred.positionId,dest.id);
});
