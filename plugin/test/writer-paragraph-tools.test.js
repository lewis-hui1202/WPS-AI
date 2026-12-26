const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const toolsCode = fs.readFileSync(path.join(__dirname, "../js/tools/writer.js"), "utf8");

function loadWriterTools({ paragraphTexts } = {}) {
  const defs = new Map();
  const calls = [];
  const sandbox = {
    console,
    JSON, String, Array, Object, Set, Map, Promise, Number, Math, RegExp, Error, parseInt,
    setTimeout, clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.WpsAiToolRegistry = {
    registerTool(def) { defs.set(def.name, def); }
  };
  sandbox.WpsAiReadUtils = require("../js/tools/read-utils.js");
  const paras = Array.isArray(paragraphTexts) ? paragraphTexts : ["第一段", "第二段", "第三段", "第四段"];
  const docMock = {
    ComputeStatistics(n) {
      const values = { 0: 10, 1: 3, 2: 1, 3: 9, 4: Math.max(0, paras.length - 1), 5: 12, 6: 8 };
      return n in values ? values[n] : null;
    },
    Paragraphs: {
      get Count() { return paras.length; },
      Item(i) {
        if (!(i >= 1 && i <= paras.length)) throw new Error("out of range");
        return { Range: { get Text() { return paras[i - 1] + "\r"; } } };
      }
    },
    Tables: {
      Add(range, rows, cols) {
        calls.push(["table.add", rows, cols]);
        return {
          Cell(r, c) {
            return { Range: { set Text(v) { calls.push(["cell", r, c, v]); } } };
          }
        };
      }
    }
  };
  const selMock = {};
  sandbox.WpsAiDocument = {
    async getApplication() { return { ActiveDocument: docMock, Selection: selMock }; }
  };
  const hostCalls = [];
  sandbox.WpsAiHostWriter = {
    async prepareParagraphSlot(opts) {
      hostCalls.push(["slot", JSON.parse(JSON.stringify(opts))]);
      return {
        paragraphIndex: 2,
        insertParagraphIndex: opts.position === "before" ? 2 : 3,
        position: opts.position === "before" ? "before" : "after",
        matchedBy: "matchText",
        matchCount: 1
      };
    },
    async insertText(payload, opts) {
      hostCalls.push(["insert", JSON.parse(JSON.stringify(payload)), JSON.parse(JSON.stringify(opts || {}))]);
    },
    async replaceParagraph(payload, opts) {
      hostCalls.push(["replace", JSON.parse(JSON.stringify(payload)), JSON.parse(JSON.stringify(opts || {}))]);
      return {
        replaced: 1,
        paragraphIndex: 2,
        matchedBy: "index",
        matchCount: 0,
        originalText: "旧段落"
      };
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(toolsCode, sandbox, { filename: "tools/writer.js" });
  return { defs, sandbox, calls, hostCalls };
}

test("wps_replace_paragraph 注册并支持 blocks + paragraphIndex / text + matchText", async () => {
  const { defs, hostCalls } = loadWriterTools();
  const def = defs.get("wps_replace_paragraph");
  assert.ok(def);
  assert.ok(def.parameters.properties.blocks);
  assert.ok(def.parameters.properties.paragraphIndex);
  assert.ok(def.parameters.properties.matchText);
  assert.ok(def.parameters.properties.occurrence);

  const res = await def.handler({
    paragraphIndex: 2,
    blocks: [{ type: "paragraph", text: "新段落" }]
  });
  assert.equal(res.replaced, 1);
  assert.equal(res.paragraphIndex, 2);
  assert.equal(res.mode, "blocks");
  assert.equal(hostCalls[0][0], "replace");
  assert.deepEqual(hostCalls[0][1], [{ type: "paragraph", text: "新段落" }]);
  assert.deepEqual(hostCalls[0][2], { paragraphIndex: 2 });

  await def.handler({ matchText: "旧段", text: "替换文本" });
  assert.equal(hostCalls[1][0], "replace");
  assert.equal(hostCalls[1][1], "替换文本");
  assert.equal(hostCalls[1][2].matchText, "旧段");

  await assert.rejects(() => def.handler({ blocks: [{ type: "paragraph", text: "x" }] }), /paragraphIndex 或 matchText/);
  await assert.rejects(() => def.handler({ paragraphIndex: 1 }), /空内容/);
});

test("wps_insert_text 带段落锚点时先定位空段落再插入", async () => {
  const { defs, hostCalls } = loadWriterTools();
  const def = defs.get("wps_insert_text");
  const res = await def.handler({
    matchText: "第二段",
    position: "after",
    blocks: [{ type: "paragraph", text: "追加内容" }]
  });
  assert.equal(res.inserted, 1);
  assert.equal(res.anchoredAt.paragraphIndex, 2);
  assert.equal(res.anchoredAt.insertParagraphIndex, 3);
  assert.equal(hostCalls[0][0], "slot");
  assert.equal(hostCalls[0][1].matchText, "第二段");
  assert.equal(hostCalls[0][1].position, "after");
  assert.equal(hostCalls[1][0], "insert");
  assert.deepEqual(hostCalls[1][1], [{ type: "paragraph", text: "追加内容" }]);

  hostCalls.length = 0;
  await def.handler({ text: "光标处纯文本" });
  assert.equal(hostCalls.length, 1);
  assert.equal(hostCalls[0][0], "insert");
});

test("wps_insert_table 带段落锚点先定位再建表并填充数据", async () => {
  const { defs, calls, hostCalls } = loadWriterTools();
  const def = defs.get("wps_insert_table");
  const res = await def.handler({
    rows: 2,
    cols: 2,
    data: [["名称", "数量"], ["苹果", "3"]],
    paragraphIndex: 1,
    position: "after"
  });
  assert.equal(res.rows, 2);
  assert.equal(res.cols, 2);
  assert.equal(res.filled, true);
  assert.equal(res.anchoredAt.paragraphIndex, 2);
  assert.equal(hostCalls[0][0], "slot");
  assert.equal(hostCalls[0][1].paragraphIndex, 1);
  assert.equal(calls[0][0], "table.add");
  assert.ok(calls.some((c) => c[0] === "cell" && c[1] === 2 && c[2] === 1 && c[3] === "苹果"));
  assert.ok(def.parameters.properties.matchText);
  assert.ok(def.parameters.properties.position);
});

test("wps_read_document 段落范围越界时报错，不再静默夹到末段", async () => {
  const { defs } = loadWriterTools({ paragraphTexts: ["第一段", "第二段", "第三段", "第四段"] });
  const def = defs.get("wps_read_document");
  const ok = await def.handler({ paragraphRange: [2, 3] });
  assert.equal(ok.text, "第二段\r第三段\r");
  assert.deepEqual(ok.range, { fromParagraph: 2, toParagraph: 3 });
  assert.equal(ok.length, "第二段\r第三段\r".length);

  await assert.rejects(() => def.handler({ paragraphRange: [999, 1000] }), /段落 999 不存在（文档共 4 段）/);
  await assert.rejects(() => def.handler({ paragraphRange: [99, 100] }), /段落 99 不存在（文档共 4 段）/);
  await assert.rejects(() => def.handler({ paragraphRange: [1, 99] }), /段落 99 不存在（文档共 4 段）/);
  await assert.rejects(() => def.handler({ fromHeadingIndex: 99 }), /段落 99 不存在（文档共 4 段）/);
  await assert.rejects(() => def.handler({ toHeadingIndex: 99 }), /段落 99 不存在（文档共 4 段）/);
  assert.match(def.description, /paragraphIndexCount/, "描述应告知段落序号上界来自 paragraphIndexCount");
});

test("wps_get_doc_stats 同时返回统计段落数与可索引段落总数", async () => {
  const { defs } = loadWriterTools({ paragraphTexts: ["第一段", "第二段", "第三段", "第四段"] });
  const def = defs.get("wps_get_doc_stats");
  const res = await def.handler();
  assert.equal(res.paragraphs, 3, "ComputeStatistics 统计段落数");
  assert.equal(res.paragraphIndexCount, 4, "Paragraphs.Count 才是 paragraphIndex 的上界");
  assert.match(def.description, /paragraphIndexCount/);
});

test("wps_get_outline 明确 range 是字符位置而非段落序号", async () => {
  const { defs } = loadWriterTools({ paragraphTexts: ["第一段", "第二段"] });
  const def = defs.get("wps_get_outline");
  assert.match(def.description, /不是段落序号/);
  assert.match(def.parameters.properties.includeRange.description, /不是段落序号/);
});
