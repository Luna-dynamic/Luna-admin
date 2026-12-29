const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
function load(path, imports = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(require.resolve(path), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, key => imports[key] ?? require(key));
  return exports;
}
const card = load("../lib/businessCard.ts");
const { accessFor } = load("../lib/organization.ts");

test("profile defaults to the selected appointment and excludes system, expired, future and others' positions", async () => {
  const position = { holder: "me", rank: 3, starts: "2020-01-01", ends: "", title: "VP", department: "Human Resources" };
  const access = accessFor([
    { ...position, id: "vp" }, { ...position, id: "chief", rank: 2, title: "Chief Technical Officer" },
    { ...position, id: "expired", ends: "2020-02-01" }, { ...position, id: "future", starts: "2999-01-01" },
    { ...position, id: "report", parent: "chief", holder: "other" },
  ], "me", "admin", "chief");
  let issued = true;
  const { GET } = load("../app/api/user/profile/route.ts", {
    "@/lib/api-middleware": { withAuth: fn => fn }, "@/lib/profileIdentity": {},
    "@/models/User": { default: { findById: () => ({ select: () => ({ _id: "me" }) }) } },
    "@/lib/staffNumber": { ensurePF: () => "", canReservePF: () => false },
    "@/lib/businessCard": card, "@/lib/membershipDocuments": { membershipRecord: () => issued },
  });
  const choices = async () => (await (await GET({ user: { _id: "me", organization: access } })).json()).user.cardPositions;
  assert.deepEqual(await choices(), [{ id: "chief", title: "Chief Technical Officer" }, { id: "vp", title: "Vice President of Human Resources" }]);
  issued = false;
  assert.deepEqual(await choices(), []);
});

test("preserves full titles and expands generic roles", () => {
  assert.equal(card.positionTitle("Director", "Research"), "Director of Research");
  assert.equal(card.positionTitle("Technical Support", "Operations"), "Technical Support");
  assert.equal(card.positionTitle("Vice President of Technical Operations", "Management"), "Vice President of Technical Operations");
});

test("long titles wrap without losing any words", () => {
  const calls = [];
  const ctx = { drawImage() {}, fillText: text => calls.push(text), measureText: text => ({ width: text.length * 24 }) };
  const title = "Executive Director of Technical Operations and International Partnerships for Satellite Engineering";
  card.drawContact(ctx, {}, { name: "Member", phone: "+254000000000", title });
  assert.equal(calls.slice(1, -1).join(" "), title);
});

test("both PDF pages are exactly 90 by 50 mm", async () => {
  const read = side => "data:image/png;base64," + fs.readFileSync(require.resolve("../public/business-card/" + side + ".png")).toString("base64");
  const pdf = await card.cardPDF(read("brand"), read("contact"));
  assert.equal(pdf.getNumberOfPages(), 2);
  for (const n of [1, 2]) {
    pdf.setPage(n);
    assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 90) < 1e-8);
    assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 50) < 1e-8);
  }
});
