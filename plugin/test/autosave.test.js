const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const backupCode = fs.readFileSync(path.join(__dirname, "../js/backup.js"), "utf8");
const registryCode = fs.readFileSync(path.join(__dirname, "../js/tools/registry.js"), "utf8");

function loadBackup(doc) {
  const sandbox = { console, crypto: { randomUUID: () => "uuid-1" } };
  sandbox.window = sandbox;
  sandbox.Application = { ActiveDocument: doc };
  vm.createContext(sandbox);
  vm.runInContext(backupCode, sandbox, { filename: "backup.js" });
  return sandbox.WpsAiBackup;
}

test("saveActiveDocument 保存有路径的活动文档并返回 docPath", async () => {
  let saves = 0;
  const api = loadBackup({
    FullName: "/tmp/a.docx",
    Name: "a.docx",
    Save() { saves += 1; return Promise.resolve(); }
  });
  const res = await api.saveActiveDocument();
  assert.equal(res.ok, true);
  assert.equal(res.docPath, "/tmp/a.docx");
  assert.equal(saves, 1);
});

test("saveActiveDocument 对无路径新文档跳过（不弹另存为）", async () => {
  let saves = 0;
  const api = loadBackup({
    FullName: "",
    Name: "文档1",
    Save() { saves += 1; }
  });
  const res = await api.saveActiveDocument();
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, "no-path");
  assert.equal(saves, 0);
});

test("saveActiveDocument 捕获 Save 抛错并返回失败原因", async () => {
  const api = loadBackup({
    FullName: "/tmp/a.docx",
    Name: "a.docx",
    Save() { throw new Error("磁盘只读"); }
  });
  const res = await api.saveActiveDocument();
  assert.equal(res.ok, false);
  assert.equal(res.skipped, undefined);
  assert.match(res.error, /自动保存失败/);
  assert.match(res.error, /磁盘只读/);
});

test("saveActiveDocument 无活动文档时跳过", async () => {
  const sandbox = { console, crypto: { randomUUID: () => "uuid-1" } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(backupCode, sandbox, { filename: "backup.js" });
  const res = await sandbox.WpsAiBackup.saveActiveDocument();
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, "no-document");
});

function loadRegistry() {
  const sandbox = { console, JSON, String, Array, Object, Set, Map, Promise };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(registryCode, sandbox, { filename: "tools/registry.js" });
  return sandbox;
}

function installAutosaveStubs(sandbox, { saveResult = { ok: true, docPath: "/tmp/a.docx" } } = {}) {
  const state = { saves: 0, entries: [] };
  sandbox.WpsAiHistory = {
    isMutatingTool: () => true,
    ensureBackupForTurn: async () => {},
    addEntry(entry) { state.entries.push(entry); },
    getFriendlyName: (name) => name
  };
  sandbox.WpsAiSnapshot = {
    detectHost: () => "wps",
    captureBefore: async () => ({ target: null, before: null, _captureAfter: null }),
    captureAfter: async () => null
  };
  sandbox.WpsAiBackup = {
    getCurrentDocPath: () => "/tmp/a.docx",
    saveActiveDocument: async () => {
      state.saves += 1;
      return typeof saveResult === "function" ? saveResult() : saveResult;
    }
  };
  return state;
}

test("registry.execute 修改成功后自动保存，并把 autoSave 附在结果上（不进入模型内容）", async () => {
  const sandbox = loadRegistry();
  const reg = sandbox.WpsAiToolRegistry;
  const state = installAutosaveStubs(sandbox, {
    saveResult: { ok: false, error: "自动保存失败：磁盘只读" }
  });
  reg.registerTool({
    name: "wps_test_mutate",
    hosts: ["wps"],
    description: "测试",
    parameters: { type: "object", properties: {} },
    handler: async () => ({ changed: 1 })
  });

  const res = await reg.execute("wps_test_mutate", {});
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, { changed: 1 });
  assert.equal(res.autoSave.ok, false);
  assert.match(res.autoSave.error, /磁盘只读/);
  assert.equal(state.saves, 1);
  assert.equal(state.entries.length, 1);

  // 模型看到的序列化结果不包含 autoSave
  const modelText = reg.serializeResult(res);
  assert.ok(!modelText.includes("autoSave"));
  assert.ok(!modelText.includes("磁盘只读"));
});

test("registry.execute 工具失败或仅选中类工具不触发自动保存", async () => {
  const sandbox = loadRegistry();
  const reg = sandbox.WpsAiToolRegistry;
  const state = installAutosaveStubs(sandbox);
  reg.registerTool({
    name: "wps_test_fail",
    hosts: ["wps"],
    description: "测试",
    parameters: { type: "object", properties: {} },
    handler: async () => { throw new Error("boom"); }
  });
  reg.registerTool({
    name: "wps_select_paragraph",
    hosts: ["wps"],
    description: "测试",
    parameters: { type: "object", properties: {} },
    handler: async () => ({ selected: 1 })
  });
  reg.registerTool({
    name: "wps_save",
    hosts: ["wps"],
    description: "测试",
    parameters: { type: "object", properties: {} },
    handler: async () => ({ saved: true })
  });

  const failed = await reg.execute("wps_test_fail", {});
  assert.equal(failed.ok, false);
  assert.equal(state.saves, 0);

  await reg.execute("wps_select_paragraph", {});
  await reg.execute("wps_save", {});
  assert.equal(state.saves, 0);
});

test("新工具 wps_insert_table / wps_replace_paragraph 属于核心集", () => {
  const sandbox = loadRegistry();
  const reg = sandbox.WpsAiToolRegistry;
  for (const name of ["wps_insert_table", "wps_replace_paragraph"]) {
    reg.registerTool({
      name,
      hosts: ["wps"],
      description: name,
      parameters: { type: "object", properties: {} },
      handler: async () => ({})
    });
  }
  const core = reg.coreToolsForHost("wps").map((d) => d.name);
  assert.ok(core.includes("wps_insert_table"));
  assert.ok(core.includes("wps_replace_paragraph"));
});

test("chat events 保留 autoSave 失败信息供前端提示", () => {
  const eventsCode = fs.readFileSync(path.join(__dirname, "../js/chat/events.js"), "utf8");
  const sandbox = { console, JSON, String, Array, Object, Date, Math, Number };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(eventsCode, sandbox, { filename: "chat/events.js" });
  const e = sandbox.WpsAiChatEvents;
  const [std] = e.normalizeEvent({
    type: "tool_result",
    id: "call-1",
    name: "wps_insert_text",
    result: { ok: true, value: { inserted: 1 }, autoSave: { ok: false, error: "自动保存失败：磁盘只读" } }
  }, { provider: "openai", model: "m" });
  assert.equal(std.type, "tool.end");
  assert.equal(std.tool.result.autoSave.ok, false);
  assert.match(std.tool.result.autoSave.error, /磁盘只读/);
  const legacy = e.toLegacyEvent(std);
  assert.equal(legacy.type, "tool_result");
  assert.equal(legacy.result.autoSave.ok, false);
});
