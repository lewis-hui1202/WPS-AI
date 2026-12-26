const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function makeFakeDoc(texts) {
  const paras = texts.map((t, i) => {
    const start = i * 20;
    const end = start + t.length + 1;
    const p = {
      Style: "正文",
      Range: {
        Start: start,
        End: end,
        Text: t + "\r",
        Font: {},
        ParagraphFormat: {}
      }
    };
    return p;
  });
  return {
    paras,
    Paragraphs: {
      get Count() { return paras.length; },
      Item(idx) { return paras[idx - 1]; }
    },
    Range(s, e) {
      const p = paras.find((x) => x.Range.Start === s);
      return {
        get Text() { return p ? p.Range.Text.slice(0, -1) : ""; },
        set Text(val) { if (p) p.Range.Text = String(val) + "\r"; }
      };
    }
  };
}

function loadWriterAndTools(doc) {
  const ctx = {
    console,
    window: {},
    globalThis: null,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    RegExp,
    Error,
    Promise,
    WpsAiAddon: {
      getApplication: async () => ({ ActiveDocument: doc, Selection: { Range: doc.paras[0].Range } }),
      getApplicationSync: () => ({ ActiveDocument: doc, Selection: { Range: doc.paras[0].Range } })
    },
    wps: {
      WpsApplication: () => ({ ActiveDocument: doc, Selection: { Range: doc.paras[0].Range } })
    }
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/hosts/writer.js"), "utf8"), ctx, { filename: "writer.js" });
  const tools = new Map();
  ctx.WpsAiToolRegistry = {
    registerTool(def) { tools.set(def.name, def); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/tools/writer.js"), "utf8"), ctx, { filename: "tools/writer.js" });
  return { writer: ctx.WpsAiHostWriter, tools };
}

test("wps_batch_format_paragraphs: 已注册且支持 defaults + 批量改文本/字体/颜色/缩进", async () => {
  const doc = makeFakeDoc(["变压器", "断路器", "电缆"]);
  const { tools } = loadWriterAndTools(doc);
  const tool = tools.get("wps_batch_format_paragraphs");
  assert.ok(tool, "应注册 wps_batch_format_paragraphs");

  const res = await tool.handler({
    defaults: { fontName: "黑体", fontSize: 14, bold: true, color: "#1E40AF", leftIndent: 21, firstLineIndent: 0, alignment: "left", outlineLevel: 1 },
    items: [
      { index: 1, text: "1. 变压器" },
      { index: 2, text: "2. 断路器" },
      { index: 3, text: "3. 电缆", bold: false, outlineLevel: 2 }
    ]
  });

  assert.equal(res.total, 3);
  assert.equal(res.updated, 3);
  assert.equal(res.failed, 0);
  assert.equal(doc.paras[0].Range.Text, "1. 变压器\r");
  assert.equal(doc.paras[0].Range.Font.Name, "黑体");
  assert.equal(doc.paras[0].Range.Font.Size, 14);
  assert.equal(doc.paras[0].Range.Font.Bold, -1);
  assert.equal(doc.paras[0].Range.Font.Color, 0x1E + (0x40 << 8) + (0xAF << 16));
  assert.equal(doc.paras[0].Range.ParagraphFormat.LeftIndent, 21);
  assert.equal(doc.paras[0].Range.ParagraphFormat.FirstLineIndent, 0);
  assert.equal(doc.paras[0].Range.ParagraphFormat.OutlineLevel, 1);
  assert.equal(doc.paras[2].Range.Font.Bold, 0);
  assert.equal(doc.paras[2].Range.ParagraphFormat.OutlineLevel, 2);
});

test("wps_batch_format_paragraphs: dryRun 不修改文档，越界项只记 errors 不中断批次", async () => {
  const doc = makeFakeDoc(["第一段", "第二段"]);
  const { tools } = loadWriterAndTools(doc);
  const tool = tools.get("wps_batch_format_paragraphs");

  const dry = await tool.handler({
    dryRun: true,
    defaults: { bold: true },
    items: [{ index: 1, text: "新第一段" }, { index: 99, text: "越界" }]
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.updated, 1);
  assert.equal(dry.failed, 1);
  assert.equal(doc.paras[0].Range.Text, "第一段\r");
});
