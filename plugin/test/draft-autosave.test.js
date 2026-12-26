const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadBackupContext({ doc, host = "wps", fetchImpl }) {
  const app = {
    ActiveDocument: host === "wps" ? doc : undefined,
    ActiveWorkbook: host === "et" ? doc : undefined,
    ActivePresentation: host === "wpp" ? doc : undefined
  };
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    URL,
    Promise,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    encodeURIComponent,
    fetch: fetchImpl,
    window: null,
    location: { origin: "http://127.0.0.1:3889" },
    wps: { Application: app },
    WpsAiRuntime: { getApplicationSync: () => app },
    WpsAiAddon: { getApplication: async () => app },
    WpsAiHost: {
      detectHostByApp: () => host,
      getHost: () => host
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(__dirname, "../js/backup.js"), "utf8");
  vm.runInContext(code, ctx, { filename: "js/backup.js" });
  return ctx.WpsAiBackup;
}

test("isDraftPath 准确识别草稿目录路径", () => {
  const backup = loadBackupContext({ doc: { Name: "文档1", FullName: "文档1" } });
  assert.equal(backup.isDraftPath("/Users/demo/.lingxi-ai/drafts/20261225-文档1.docx"), true);
  assert.equal(backup.isDraftPath("C:\\Users\\demo\\.lingxi-ai\\drafts\\20261225-文档1.docx"), true);
  assert.equal(backup.isDraftPath("/Users/demo/Desktop/正式文档.docx"), false);
  assert.equal(backup.isDraftPath(""), false);
});

test("ensureDraftSaved 对未保存新文档自动调用 /drafts/prepare 并 SaveAs2 落盘", async () => {
  let savedPath = "";
  let fetchCalled = 0;
  const doc = {
    Name: "文档1",
    get FullName() { return savedPath || "文档1"; },
    get Path() { return savedPath ? path.dirname(savedPath) : ""; },
    Saved: false,
    SaveAs2(p) { savedPath = p; }
  };
  const backup = loadBackupContext({
    doc,
    host: "wps",
    fetchImpl: async (url) => {
      fetchCalled += 1;
      assert.match(String(url), /\/drafts\/prepare$/);
      return {
        ok: true,
        json: async () => ({
          ok: true,
          path: "/Users/demo/.lingxi-ai/drafts/20261225-203000-文档1.docx"
        })
      };
    }
  });
  const res = await backup.ensureDraftSaved("ribbon-action");
  assert.equal(fetchCalled, 1);
  assert.equal(res.ok, true);
  assert.equal(res.isDraft, true);
  assert.equal(res.autoSaved, true);
  assert.equal(savedPath, "/Users/demo/.lingxi-ai/drafts/20261225-203000-文档1.docx");
});

test("ensureDraftSaved 对已有路径文档跳过草稿分配并静默保存脏改动", async () => {
  let fetchCalled = 0;
  let saveCalled = 0;
  const doc = {
    Name: "正式报告.docx",
    FullName: "/Users/demo/Documents/正式报告.docx",
    Path: "/Users/demo/Documents",
    Saved: false,
    Save() { saveCalled += 1; this.Saved = true; }
  };
  const backup = loadBackupContext({
    doc,
    host: "wps",
    fetchImpl: async () => { fetchCalled += 1; throw new Error("不应调用 /drafts/prepare"); }
  });
  const res = await backup.ensureDraftSaved("ribbon-action");
  assert.equal(fetchCalled, 0);
  assert.equal(saveCalled, 1);
  assert.equal(res.ok, true);
  assert.equal(res.isDraft, false);
  assert.equal(res.autoSaved, false);
});

test("wps-addon-adapter 打开面板与 Ribbon 动作不再用 alert 阻塞未保存文档", () => {
  const src = fs.readFileSync(path.join(__dirname, "../js/wps-addon-adapter.js"), "utf8");
  assert.doesNotMatch(src, /toggleTaskPane\.blocked\.unsaved/);
  assert.doesNotMatch(src, /toggleTaskPane\.blocked\.create-unsaved/);
  assert.doesNotMatch(src, /openTaskPaneAsDialog\.blocked\.unsaved/);
  assert.match(src, /function blockedByUnsaved\(_skip\)\s*\{\s*return false;\s*\}/);
});
