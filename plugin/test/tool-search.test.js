const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const sandbox = { window: {}, console, JSON, String, Array, Object, Set, Map, Promise };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/tools/registry.js"), "utf8"), sandbox);
  const reg = sandbox.WpsAiToolRegistry;
  reg.registerTool({ name: "et_read_range", hosts: ["et"], description: "读取区域", parameters: { type: "object" }, handler: async () => ({}) });
  reg.registerTool({ name: "et_merge_cells", hosts: ["et"], description: "合并单元格", parameters: { type: "object", properties: { range: { type: "string" } } }, handler: async () => ({}) });
  reg.registerTool({ name: "et_sort_range", hosts: ["et"], description: "按列排序", parameters: { type: "object" }, handler: async () => ({}) });
  reg.registerTool({ name: "wps_insert_text", hosts: ["wps"], description: "插入文字", parameters: { type: "object" }, handler: async () => ({}) });
  return reg;
}

test("核心集只含固定工具，其余要靠 tool_search", () => {
  const reg = load();
  const core = reg.coreToolsForHost("et").map((d) => d.name);
  assert.deepEqual(core, ["et_read_range"]);
  const found = reg.searchTools("et", "合并单元格");
  assert.equal(found[0].name, "et_merge_cells");
  assert.ok(found[0].parameters.properties.range);
  assert.ok(!found.some((d) => d.name === "et_read_range"), "核心工具不重复返回");
});

test("工具结果超过 8000 字符时截断并提示分页", () => {
  const reg = load();
  const text = reg.serializeResult({ ok: true, value: { rows: "行".repeat(9000) } });
  const parsed = JSON.parse(text);
  assert.equal(parsed.truncated, true);
  assert.ok(parsed.totalChars > 8000);
  assert.match(parsed.note, /maxRows/);
  const small = JSON.parse(reg.serializeResult({ ok: true, value: { rows: 2 } }));
  assert.equal(small.truncated, undefined);
  assert.equal(small.value.rows, 2);
});
