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
const registrations=load("../lib/registrations.ts",{"./organization":org});
const officer=(id,rank,parent="",department="Engineering")=>({id,rank,holder:id,parent,department,title:id,starts:"2020-01-01",ends:""});
const supervisor=officer("supervisor",5,"vp"),vp=officer("vp",3),hr=officer("hr",3,"","Human Resources"),other=officer("other",5);
const positions=[supervisor,vp,hr,other];
const role={holder:"candidate",supervisor:"supervisor",supervisorHolder:"supervisor",rank:7,vicePresident:"vp",vpHolder:"vp"};
function inbox(state,projects=[],tasks=[]) {
  const query=rows=>({find:()=>({select:()=>({lean:async()=>rows})})});
  const route=load("../app/api/notifications/reviews/route.ts",{
    "@/lib/api-middleware":{withAuth:f=>f},"@/lib/access":{navigation:()=>({})},
    "@/lib/organizationStore":{organizationStore:async()=>({company:{findOne:async()=>state},
      history:{find:()=>({sort:()=>({limit:()=>({toArray:async()=>[]})})})}})},
    "@/lib/organization":org,"@/lib/registrations":registrations,"@/lib/registrationStore":{officers:async()=>({positions})},
    "@/lib/handovers":{},"@/lib/taskAccess":{},"@/lib/financialAudit":{},"@/models/FinancialRecord":{},
    "@/models/User":{default:{find:filter=>query(["candidate"].filter(id=>filter._id.$in?.includes(id)||
      filter._id.$nin&&!filter._id.$nin.includes(id)).map(_id=>({_id,name:"Applicant"}))).find()}},
    "@/lib/projectAccess":{projectFilter:()=>({}),canDecideProject:(u,p,d)=>d.state==="Pending"&&d.requester!==u._id,
      rightsFor:()=>({execute:true,technical:true}),visibleWorkstreams:()=>["visible"]},
    "@/models/Project":{default:query(projects)},"@/models/Task":{default:query(tasks)}
  });
  return async actor=>(await (await route.GET({user:{_id:actor.holder,organization:{mode:"position",selected:actor.id}}})).json()).reviews;
}
test("live registration reviews follow the supervisor, VP and HR and disappear at completion",async()=>{
  const item={...role,stage:"supervisor"};
  const state={positions:[...positions],pending:[],registrations:[item]};
  const list=inbox(state);
  assert.equal((await list(supervisor))[0].href,"/dashboard/organization?tab=Registrations&holder=candidate");
  assert.deepEqual(await list(other),[]);
  assert.deepEqual(await list(vp),[]);
  item.stage="vp";
  assert.deepEqual(await list(supervisor),[]);
  assert.equal((await list(vp))[0].action,"Vice President review");
  item.stage="hr";
  assert.deepEqual(await list(vp),[]);
  assert.equal((await list(hr))[0].action,"HR verification");
  state.positions.push({...officer("new",7),holder:"candidate"});
  state.registrations=[];
  assert.deepEqual(await list(hr),[]);
});
test("declined applications and unrelated project work are not shown",async()=>{
  const state={positions,pending:[],registrations:[{...role,stage:"supervisor",request:{kind:"declined"}}]};
  const list=inbox(state,[{_id:"p",name:"Demo",decisions:[{id:"d",state:"Pending",title:"Plan"},
    {id:"own",state:"Pending",requester:supervisor.holder},{id:"done",state:"Approved"}]}],
    [{pathwayId:"p",milestoneId:"visible",title:"Testing"},{pathwayId:"p",milestoneId:"private",title:"Hidden"}]);
  const rows=await list(supervisor);
  assert.deepEqual(rows.map(x=>x.title),["Plan","Testing"]);
  assert.match(rows[0].href,/Governance&decision=d/);
  assert.match(rows[1].href,/Milestones&milestone=visible/);
});
