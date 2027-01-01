const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");

function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(require.resolve(file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, key => imports[key] ?? (key==="./PersonName"?load("../components/projects/PersonName.tsx"):require(key)));
  return exports;
}

const projects = load("../lib/projects.ts");
const folders = load("../lib/projectFolders.ts", { "./projects": projects });
const { validFolder, folderContents, uploadFolder } = folders;

test("folder uploads preserve the selected directory and all subdirectories at any depth", () => {
  assert.equal(uploadFolder("Design", ""), "Design");
  assert.equal(uploadFolder("", "CAD/file.step"), "CAD");
  assert.equal(uploadFolder("Design", "CAD/v2/parts/file.step"), "Design/CAD/v2/parts");
  assert.ok(validFolder("Design/도면 1/Final"));
  for (const invalid of ["/root", "a/", "a//b", "..", "a/./b", "a/../b", "a\\b", " ", "a\0", null]) {
    assert.equal(validFolder(invalid), false);
  }
});

test("legacy files, empty folders and inferred parents stay at their own level", () => {
  const docs = [{ name: "old" }, { folder: "A/B", name: "x" }, { folder: "AB", name: "x" }];
  const paths = ["A/B", "A/Empty", "Empty"];
  assert.deepEqual(folderContents("", paths, docs), { folders: ["A", "AB", "Empty"], files: [docs[0]] });
  assert.deepEqual(folderContents("A", paths, docs), { folders: ["B", "Empty"], files: [] });
  assert.deepEqual(folderContents("A/B", paths, docs), { folders: [], files: [docs[1]] });
  assert.deepEqual(folderContents("", [], [docs[1]]), { folders: ["A"], files: [] });
});

function fixture(tier, member = false, execute = tier === 4) {
  const saved = {};
  const mutation = {
    requireProject: assert.ok,
    changeProject: async (_, id, revision, apply) => apply({}, {}),
  };
  const db = { collection: key => ({
    findOne: async () => null,
    insertOne: async row => { saved[key] = row; },
  }) };
  const route = load("../app/api/projects/documents/route.ts", {
    "@/lib/api-middleware": { withAuth: fn => fn },
    "@/lib/db": { connectDB: async () => ({ connection: { db } }) },
    "@/lib/projectAccess": { getProject: async () => ({ status: "Draft" }), projectMember: () => member, rightsFor: () => ({ tier, execute }) },
    "@/lib/projectMutation": mutation,
    "@/lib/projects": { openProject: () => true },
    "@/lib/projectFolders": folders,
    "@/lib/projectFiles": load("../lib/projectFiles.ts", { "./projectMutation": mutation, "./projectUpdates": {} }),
  });
  const { NextRequest } = require("next/server");
  const post = form => {
    const request = new NextRequest("https://example.org/api/projects/documents?project=test", {
      method: "POST", body: form,
    });
    request.user = { name: "Test" };
    return route.POST(request);
  };
  return { post, saved };
}

test("folder records are separate from downloadable files and technical visibility is enforced", async () => {
  const { post, saved } = fixture(4);
  const form = new FormData();
  form.set("folder", "A/B");
  form.set("action", "mkdir");
  await post(form);
  assert.deepEqual(saved.project_folders, { project: "test", path: "A/B", technical: true });
  assert.equal(saved.project_documents, undefined);
  form.delete("action");
  form.set("file", new File(["data"], "part.unknown"));
  await post(form);
  assert.equal(saved.project_documents.folder, "A/B");
  assert.equal(saved.project_documents.name, "part.unknown");
  assert.equal(saved.project_documents.technical, true);
  assert.equal(saved.project_documents.bytes.toString(), "data");
});

test("invalid paths and unauthorized uploads are rejected", async () => {
  const form = new FormData();
  form.set("action", "mkdir");
  form.set("folder", "../other");
  assert.equal((await fixture(4).post(form)).status, 400);
  form.set("folder", "New");
  assert.equal((await fixture(5, true).post(form)).status, 403);
  assert.equal((await fixture(4, false, false).post(form)).status, 403);
});

test("assigned members can create folders and upload files before execution", async () => {
  const { post, saved } = fixture(4, true, false);
  const form = new FormData();
  form.set("folder", "Drafts");
  form.set("action", "mkdir");
  await post(form);
  assert.equal(saved.project_folders.path, "Drafts");
  form.delete("action");
  form.set("file", new File(["text"], "draft.txt"));
  await post(form);
  assert.equal(saved.project_documents.folder, "Drafts");
  assert.equal(folders.canWriteDocuments({ status: "On Hold" }, { tier: 4 }, true), false);
  assert.equal(folders.canWriteDocuments({ status: "Active" }, { readOnly: true }, true), false);
});

test("document cards and upload controls render according to project permissions", () => {
  const { createElement } = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { ProjectDocuments } = load("../components/projects/ProjectDocuments.tsx", {
    "@/lib/projects": load("../lib/projects.ts"),
    "@/lib/projectFolders": folders,
    "./ProjectForms": load("../components/projects/ProjectForms.tsx", { "@/lib/projectTeam": load("../lib/projectTeam.ts"), "@/lib/projects": load("../lib/projects.ts") }),
    "./DocumentPreview": load("../components/projects/DocumentPreview.tsx"),
  });
  const render = (rights, status = "Active", member = false) => renderToStaticMarkup(createElement(ProjectDocuments, { data: {
    project: { id: "example", status }, rights, member,
    documents: [{ id: "abc", name: "drawing.pdf", size: 100 }, { id: "def", name: "nested.txt", folder: "Drafts" }],
  } }));
  const html = render({ manage: true });
  assert.match(html, /webkitdirectory=""/);
  assert.match(html, /New folder/);
  assert.match(render({ tier: 4, execute: false }, "Draft", true), /Upload folder/);
  assert.match(html, /Drafts/);
  assert.doesNotMatch(html, /nested.txt/);
  assert.match(html, /<canvas/);
  assert.match(html, /project=example&amp;id=abc/);
  assert.doesNotMatch(render({ tier: 5 }), /Upload files|New folder/);
  assert.doesNotMatch(render({ manage: true }, "Archived"), /Upload files|New folder/);
});

test("directory picker preserves empty leaves and files beneath the current folder", async () => {
  const dir = (name, ...items) => ({ name, async *values() { yield* items; } });
  const file = new File(["model"], "wing.step");
  const tree = dir("Design", dir("Plans", dir("Empty")), dir("CAD", { getFile: async () => file }));
  assert.deepEqual(await folders.directoryEntries(tree, "Archive"), {
    files: [{ folder: "Archive/Design/CAD", file }], empty: ["Archive/Design/Plans/Empty"],
  });
  assert.deepEqual(await folders.directoryEntries(dir("New"), ""), { files: [], empty: ["New"] });
  await assert.rejects(folders.directoryEntries(dir(".."), "Archive"));
});

test("Office thumbnails extract only bounded text parts from the selected format", () => {
  const { zipSync, strToU8 } = require("fflate");
  const { previewParts } = load("../lib/officePreview.ts");
  const xml = strToU8("<p>Design</p>");
  const data = zipSync({
    "word/document.xml": xml, "ppt/slides/slide1.xml": xml, "ppt/slides/slide2.xml": xml,
    "xl/worksheets/sheet1.xml": xml, "xl/sharedStrings.xml": xml, "word/media/image.png": xml,
  });
  assert.deepEqual(Object.keys(previewParts(data, "docx")), ["word/document.xml"]);
  assert.deepEqual(Object.keys(previewParts(data, "pptx")), ["ppt/slides/slide1.xml"]);
  assert.deepEqual(Object.keys(previewParts(data, "xlsx")), ["xl/worksheets/sheet1.xml", "xl/sharedStrings.xml"]);
  const large = zipSync({ "word/document.xml": new Uint8Array(3 * 1024 * 1024) });
  assert.deepEqual(Object.keys(previewParts(large, "docx")), []);
});
