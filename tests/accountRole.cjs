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


async function change({actorRole="super_admin",targetRole="admin",actorId="actor",body={},target={}}={}) {
  const user={_id:"target",role:targetRole,assignments:[{department:"Engineering"}],isActive:true,
    profileComplete:true,isEmailVerified:true,sessionVersion:7,updatedAt:new Date(),...target};
  let update, logged;
  const route=load("../app/api/users/[id]/route.ts",{
    "@/lib/security":{limitAuth:async()=>null},
    "@/models/User":{default:{
      findById:()=>({lean:async()=>user}),
      countDocuments:async()=>1,
      findOne:()=>({select:async()=>({comparePassword:async value=>value==="confirmed"})}),
      findOneAndUpdate:(filter,patch)=>{
        update={filter,patch};
        return {select:()=>({lean:async()=>({...user,...patch})})};
      }
    }},
    "@/lib/response":{returnError:x=>x,returnSuccess:x=>({...x,status:200})},
    "@/lib/db":{connectDB:async()=>{}},
    "@/lib/organizationStore":{positionHolder:async()=>false},
    "@/lib/api-middleware":{withAuth:handler=>handler},
    "@/lib/logger":{Logger:{logUserUpdate:async(...args)=>{logged=args;}}},
    "@/lib/notificationService":{default:{createRoleChangedNotification:async()=>{}}}
  });
  const result=await route.PUT({url:"https://example.test/api/users/target",headers:new Headers(),
    user:{_id:actorId,role:actorRole},json:async()=>({role:"super_admin",reason:"Cover system duties",currentPassword:"confirmed",...body})});
  return {result,update,logged};
}
test("Super Admin can promote the only Admin from Users without writing staff assignments",async()=>{
  const {result,update,logged}=await change({body:{assignments:[]}});
  assert.equal(result.status,200);
  assert.equal(update.patch.role,"super_admin");
  assert.equal(update.patch.scoped,false);
  assert.equal("assignments" in update.patch,false);
  assert.equal("currentPassword" in update.patch,false);
  assert.equal(update.patch.$inc.sessionVersion,1);
  assert.equal(update.filter.sessionVersion,7);
  assert.equal(logged.at(-1),"Cover system duties");
});
test("Super Admin can change a staff member's account role independently",async()=>{
  const {result,update}=await change({targetRole:"normal",body:{role:"moderator"}});
  assert.equal(result.status,200);
  assert.equal("assignments" in update.patch,false);
  assert.equal(update.patch.scoped,true);
});
test("Users retains self-edit, grant, administrator and last-admin protections",async()=>{
  for(const options of [
    {actorRole:"admin",targetRole:"normal"}, {actorId:"target"}, {body:{reason:""}},
    {body:{currentPassword:"incorrect"}}, {target:{isEmailVerified:false}}, {target:{profileComplete:false}},
    {body:{role:"normal"}}, {targetRole:"super_admin",body:{role:"admin"}},
    {actorRole:"admin",targetRole:"normal",body:{role:"moderator"}}
  ]) {
    const {result,update}=await change(options);
    assert.ok([400,403,409].includes(result.status));
    assert.equal(update,undefined);
  }
});
