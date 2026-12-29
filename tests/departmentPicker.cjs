const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");

function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(require.resolve(file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, key => imports[key] ?? require(key));
  return exports;
}


const departments = { Engineering: [], Operations: [] };
function picker() {
  const state = [];
  let index;
  const {default: Picker} = load("../components/admin/DepartmentPicker.tsx", {
    "@/lib/access": { departments },
    react: { useState(initial) {
      const i = index++;
      state[i] ??= initial;
      return [state[i], value => state[i] = value];
    } },
  });
  let value;
  return () => {
    index = 0;
    const tree = Picker({names:["engineering ", "Research", "Research"], initial:"Field Services", onChange:v=>value=v});
    const [label,field] = tree.props.children;
    const select = label.props.children[1];
    const input = field.type === "input" ? field : field.props.children[1];
    return {select:select.props,input:input.props,value};
  };
}
test("company and configured departments are combined, preserving the selected department",()=>{
  const { select, input } = picker()();
  assert.deepEqual(select.children[1].map(o=>o.props.children),["engineering","Field Services","Operations","Research"]);
  assert.equal(select.children[2].props.children,"Other");
  assert.equal(input.name,"department");
  assert.equal(input.value,"Field Services");
});
test("Other reveals a required field and switching back sends the selected name",()=>{
  const render=picker();
  const event=value=>({target:{value}});
  render().select.onChange(event("other"));
  assert.equal(render().input.required,true);
  assert.equal(render().value,"");
  render().input.onChange(event("Flight Dynamics"));
  assert.equal(render().value,"Flight Dynamics");
  assert.equal(render().input.value,"Flight Dynamics");
  render().select.onChange(event("name:Operations"));
  assert.equal(render().input.value,"Operations");
  assert.equal(render().value,"Operations");
  render().select.onChange(event("other"));
  assert.equal(render().value,"Flight Dynamics");
});
