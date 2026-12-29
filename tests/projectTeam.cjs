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
const { teamChoices, sameRoster } = load("../lib/projectTeam.ts");
const owner = { id: "a", positionId: "owner", name: "A" };
const account = { id: "b", name: "B" };
const staff = { ...account, positionId: "staff" };
const team = { owner: "a", ownerPosition: "owner", members: ["a","b"], memberPositions: ["owner","staff"] };

test("a fallback account cannot duplicate a retained position in the picker", () => {
  const result = teamChoices([owner, account, staff], team);
  assert.deepEqual(result.people, [owner, staff]);
  assert.deepEqual(result.members, ["owner","staff"]);
  assert.deepEqual(result.unavailable, []);
});
test("project-only members retain their account key", () => {
  const result = teamChoices([owner, account, {...account, positionId:"b"}], {...team, memberPositions:["owner","b"]});
  assert.equal(result.people.length, 2);
  assert.deepEqual(result.unavailable, []);
});
test("legacy teams resolve unique positions and flag ambiguous names", () => {
  const legacy = {owner:"a",members:["a","b"]};
  assert.deepEqual(teamChoices([owner,staff],legacy).members, ["owner","staff"]);
  const result = teamChoices([owner,staff,{...staff,positionId:"second"}],legacy);
  assert.deepEqual(result.unavailable, [{key:"b",name:"B"}]);
  assert.deepEqual(teamChoices([account],{members:["b"]}).members, ["b"]);
});
test("unavailable assignments are visible and cannot be silently dropped", () => {
  const result = teamChoices([owner,account],team);
  assert.deepEqual(result.unavailable.map(x => x.key), ["staff","b"]);
});
test("only matching account and position sets qualify for preservation", () => {
  assert.ok(sameRoster(["a","b"],["b","a"]));
  assert.ok(!sameRoster(["a","b"],["a","a"]));
  assert.ok(!sameRoster(["a","b"],["a","c"]));
  assert.ok(!sameRoster(["a","a"],["a","b"]));
  assert.ok(!sameRoster(["a","b"],undefined));
});
