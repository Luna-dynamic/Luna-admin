const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");
const React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");

function renderFooter(){
  const file=require.resolve("../components/admin/LunaPurpose.tsx");
  const source=fs.readFileSync(file,"utf8");
  const {outputText}=ts.transpileModule(source,{fileName:file,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX
  }});
  const exports={};
  new Function("exports","require",outputText)(exports,key=>key.endsWith(".css")?
    {default:new Proxy({},{get:(_,name)=>name})}:require(key));
  return renderToStaticMarkup(React.createElement(exports.default));
}

test("the dashboard footer scrolls identical copies with a single readable dialog and no playback buttons",()=>{
  const html=renderFooter();
  const groups=[...html.matchAll(/<span class="group">([\s\S]*?)(?=<span class="group">|<\/span><\/span><\/button>)/g)];
  assert.doesNotMatch(html,/animation-play-state:paused/);
  const css=fs.readFileSync(require.resolve("../components/admin/LunaPurpose.module.css"),"utf8");
  assert.match(css,/animation: scrollLeft 48s linear infinite/);
  assert.doesNotMatch(css,/animation: none|animation-play-state: paused/);
  assert.equal(groups.length,2);
  assert.equal(groups[0][1],groups[1][1]);
  assert.equal(html.split("<dialog")[0].match(/<button/g).length,1);
  assert.match(html,/aria-haspopup="dialog"/);
  assert.equal(html.split("<dialog").length,2);
  assert.match(html,/class="window" aria-hidden="true"/);
  for(const text of ["A thriving Africa where sustainable, homegrown technologies and innovations transform lives, creates opportunities, and drives lasting community impact.",
    "To locally engineer globally impactful solutions for Africa’s growth needs."]){
    assert.equal(html.split(text).length,4);
  }
});
