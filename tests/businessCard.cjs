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
    { ...position, id: "guest", rank: 8, projectRole: "Guest" },
    { ...position, id: "expired", ends: "2020-02-01" }, { ...position, id: "future", starts: "2999-01-01" },
    { ...position, id: "report", parent: "chief", holder: "other" },
  ], "me", "admin", "chief");
  let issued = true;
  const { GET } = load("../app/api/user/profile/route.ts", {
    "@/lib/api-middleware": { withAuth: fn => fn }, "@/lib/profileIdentity": {},
    "@/models/User": { default: { findById: () => ({ select: () => ({ _id: "me" }) }) } },
    "@/lib/staffNumber": { ensurePF: () => "", canReservePF: () => false },
    "@/lib/businessCard": card, "@/lib/membershipDocuments": { personalIssues: () => issued ? [{ key: "0-a" }] : [], getTemplates: () => ({}) },
  });
  const choices = async () => (await (await GET({ user: { _id: "me", organization: access } })).json()).user.cardPositions;
  assert.deepEqual((await choices()).map(({id,title}) => ({id,title})), [{ id: "chief", title: "Chief Technical Officer" }, { id: "vp", title: "Vice President of Human Resources" }]);
  issued = false;
  assert.deepEqual((await choices()).map(p => p.id), ["chief", "vp"]);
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

const templates = load("../lib/membershipTemplates.ts");
test("legacy publications receive default card settings and invalid edits are rejected", () => {
  const { card, ...legacy } = templates.initialTemplates;
  assert.deepEqual(templates.templateSchema.parse(legacy).card, card);
  for (const change of [{email:"bad"}, {nameColor:"not a color"}, {company:""}, {title:"CEO"}]) {
    assert.equal(templates.cardSchema.safeParse({ ...card, ...change }).success, false);
  }
  const calls = [];
  const ctx = { drawImage() {}, fillText: text => calls.push(text), measureText: text => ({ width: text.length * 20 }) };
  const style = { ...card, company: "Luna", email: "test@example.org", uppercaseName: true };
  const renderer = load("../lib/businessCard.ts");
  renderer.drawContact(ctx, {}, { name: "Member", title: "Technical Support", phone: "+254000000000" }, style);
  assert.deepEqual(calls, ["MEMBER", "Technical Support", "+254000000000", style.email, "Luna"]);
});

test("originals are always scoped to the authenticated holder and chosen record", async () => {
  const filters = [];
  const store = async () => ({ connection: { db: { collection: source => ({
    findOne: async filter => {
      filters.push({ source, filter });
      return filter.holder === "owner" ? { documents: { certificate: { buffer: new Uint8Array([1]) } } } : null;
    }
  }) } } });
  const documents = load("../lib/membershipDocuments.ts", {
    "./organizationStore": { organizationStore: store }, "./membershipPDF": {}, "./membershipTemplates": templates,
  });
  assert.equal(await documents.personalFile("other", "1-owner", "certificate"), undefined);
  assert.ok(await documents.personalFile("owner", "0-record", "certificate"));
  assert.deepEqual(filters.map(f => [f.source, f.filter.holder]), [["membership_issues", "other"], ["registration_records", "owner"]]);
  assert.equal(filters[1].filter.$expr.$eq[1].$literal, "record");
});

test("personal downloads work in every access mode without opening system templates", async () => {
  let mode;
  const {withAuth} = load("../lib/api-middleware.ts", {
    "@/lib/security": {}, "@/lib/access": {fullAdmin: () => false},
    "@/lib/auth": {verifyAuthToken: () => ({success:true, user:{organization:{mode},role:"normal"}})},
    "@/lib/response": {returnError: x => x.status}
  });
  const download = withAuth(() => 200, { setup:true });
  const admin = withAuth(() => 200, {roles:["admin","super_admin"]});
  for(mode of ["choose","waiting","special","position","system"]) {
    const req = pathname => ({method:"GET",nextUrl:{pathname}});
    assert.equal(await download(req("/api/user/membership-documents")),200);
    assert.equal(await admin(req("/api/system/membership-documents")),403);
  }
});

test("only Admin and Super Admin can publish a validated card template with a new version", async () => {
  let published;
  const { POST } = load("../app/api/system/membership-documents/route.ts", {
    "@/lib/api-middleware": { withAuth: (handler, options) => {
      assert.deepEqual(options.roles, ["admin", "super_admin"]);
      return handler;
    }},
    "@/lib/membershipTemplates": templates,
    "@/lib/membershipDocuments": {
      getTemplates: async () => templates.initialTemplates,
      templateStore: async () => ({insertOne: async value => { published = value; }})
    },
    "@/lib/membershipPDF": { membershipPDFs: async () => ({}) },
  });
  const post = body => POST({user:{_id:"publisher"}, nextUrl:new URL("https://example.test"), json:async()=>body});
  const draft = {...templates.initialTemplates, card:{...templates.defaultCard, company:"Luna Test"}};
  assert.equal((await post({...draft,version:3})).status,409);
  assert.equal((await post({...draft,card:{...draft.card,email:"bad"}})).status,400);
  assert.equal(published,undefined);
  assert.equal((await post(draft)).status,200);
  assert.equal(published.card.company,"Luna Test");
  assert.equal(published.publisher,"publisher");
  assert.equal(published.version,2);
});
