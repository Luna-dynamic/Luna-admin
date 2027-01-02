const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
function load(file, imports={}) {
  const out={};
  const js=ts.transpile(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
  new Function('exports','require',js)(out,name=>imports[name]||require(name));
  return out;
}
const labs=load('lib/labs.ts');
const frame=load('lib/labFrame.ts',{'./labs':labs});
test('starter is self-contained and rejects broken includes', async()=>{
  const doc=await frame.labFrame(labs.starter,{},'test');
  assert.match(doc,/default-src 'none'/);
  assert.match(doc,/Lab.save\(\{goal/);
  assert.doesNotMatch(doc,/<\?!=/);
  await assert.rejects(frame.labFrame({'Index.html':"<?!= include('Index'); ?>"},{},'test'),/Recursive/);
  assert.throws(()=>labs.validateFiles({'Index.html':"<?!= include('Missing'); ?>"}),/Missing/);
});
test('membership, draft visibility, project isolation and immutable saves', async()=>{
  const rows=[];
  const store={
    findOne:async q=>rows.slice().reverse().find(r=>Object.entries(q).every(([k,v])=>
      typeof v==='object'?r[k]>=v.$gte && r[k]<=v.$lte:r[k]===v)),
    insertOne:async r=>{
      if(rows.some(s=>s._id===r._id))throw Object.assign(Error(),{code:11000});
      rows.push(r);
    }
  };
  const api=load('app/api/projects/lab/route.ts',{
    '@/lib/labs':labs,'@/lib/api-middleware':{withAuth:fn=>fn},
    '@/lib/db':{connectDB:async()=>({connection:{db:{collection:()=>store}}})},
    '@/lib/projectAccess':{getProject:async(u,id)=>({_id:id,name:'Example'}),projectMember:u=>u.member,rightsFor:u=>u}
  });
  const user={name:'Member',_id:'1',member:true};
  let id='a'.repeat(24);
  const call=async(body,params='')=>{
    const method=body?'POST':'GET';
    const response=await api[method]({method,user,headers:new Headers({'content-type':'application/json'}),
      nextUrl:new URL('https://example.org/?id='+id+params),json:async()=>body});
    return {status:response.status,...await response.json()};
  };
  const code={key:'code',title:'Lab',base:0,publish:true,data:labs.starter};
  user.member=false;
  assert.equal((await call(code)).status,403);
  user.member=true;user.readOnly=true;
  assert.equal((await call(code)).status,403);
  user.readOnly=false;
  const attempts=await Promise.all([call(code),call(code)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  await call({...code,base:1,publish:false});
  assert.equal((await call()).release,1);
  const work={key:randomUUID(),base:0,title:'Run',release:1,data:{value:3}};
  assert.equal((await call({...work,release:2})).status,400);
  assert.equal((await call(work)).version,1);
  await call({...code,base:2});
  assert.equal((await call()).release,3);
  assert.equal((await call(work)).status,409);
  const path='&key='+work.key+'&v=1';
  assert.deepEqual((await call(null,path)).data,work.data);
  id='b'.repeat(24);
  assert.equal((await call()).release,0);
  assert.equal((await call(null,path)).status,404);
});
