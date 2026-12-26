const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadTools(relPath, extraCtx = {}) {
  const code = fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
  const tools = new Map();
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
    Set,
    Map,
    WpsAiToolRegistry: { registerTool(def) { tools.set(def.name, def); } },
    ...extraCtx
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInNewContext(code, ctx, { filename: relPath });
  return tools;
}

test("PDF 新工具：搜索关键词、启发式提取表格、分页摘要", async () => {
  const pages = [
    "年度运营报告\n营收同比增长 18%\n项目  金额  备注\n变压器  12500.5  正常\n断路器  8600  待检",
    "第二页总结\n重点关注断路器维护周期与预算。"
  ];
  const tools = loadTools("js/tools/pdf.js", {
    WpsAiHostPdf: {
      pageCount: async () => pages.length,
      readPage: async (p) => pages[p - 1]
    }
  });

  const search = await tools.get("pdf_search_text").handler({ query: "断路器" });
  assert.equal(search.count, 2);
  assert.equal(search.hits[0].page, 1);
  assert.equal(search.hits[1].page, 2);

  const tables = await tools.get("pdf_extract_tables").handler({ startPage: 1, endPage: 2 });
  assert.equal(tables.count, 1);
  assert.equal(tables.tables[0].rows, 3);
  assert.equal(tables.tables[0].cols, 3);
  assert.match(tables.tables[0].markdown, /\| 变压器 \| 12500\.5 \| 正常 \|/);

  const summary = await tools.get("pdf_summarize_pages").handler({});
  assert.equal(summary.total, 2);
  assert.equal(summary.pages[0].firstLine, "年度运营报告");
});

test("Word: wps_rebuild_toc 清理旧目录并新建 TOC 域，wps_get_outline 支持 OutlineLevel 与正文预览", async () => {
  const paras = [
    { Style: "正文", Format: {}, Range: { Start: 0, End: 5, Text: "旧目录1\r", deleted: false, Delete() { this.deleted = true; } } },
    { Style: "正文", Format: { OutlineLevel: 1 }, Range: { Start: 5, End: 12, Text: "1. 变压器\r", Delete() {} } },
    { Style: "正文", Format: {}, Range: { Start: 12, End: 25, Text: "变压器是关键电力设备。\r", Delete() {} } }
  ];
  let tocAdded = false;
  let tocDeleted = 0;
  let tocUpdated = false;
  const doc = {
    Paragraphs: { get Count() { return paras.length; }, Item(i) { return paras[i - 1]; } },
    Range(s, e) { return { Start: s, End: e, Text: "" }; },
    TablesOfContents: {
      Count: 1,
      Item() { return { Delete() { tocDeleted += 1; }, Update() { tocUpdated = true; } }; },
      Add() { tocAdded = true; }
    }
  };
  const tools = loadTools("js/tools/writer.js", {
    WpsAiDocument: { getApplication: async () => ({ ActiveDocument: doc }) },
    WpsAiAddon: { getApplication: async () => ({ ActiveDocument: doc }), getApplicationSync: () => ({ ActiveDocument: doc }) }
  });

  const outline = await tools.get("wps_get_outline").handler({ includeTextPreview: true });
  assert.equal(outline.count, 1);
  assert.equal(outline.headings[0].level, 1);
  assert.equal(outline.headings[0].preview, "变压器是关键电力设备。");

  const rebuilt = await tools.get("wps_rebuild_toc").handler({ removeStartIndex: 1, removeEndIndex: 1, title: "目录", levels: 2 });
  assert.equal(rebuilt.removedFields, 1);
  assert.equal(rebuilt.removedManual, 1);
  assert.equal(rebuilt.tocCreated, true);
  assert.equal(tocDeleted, 1);
  assert.equal(tocAdded, true);
  assert.equal(tocUpdated, true);
});

test("Excel 批量扩展工具：批量公式/清空/多区域读取", async () => {
  const ranges = new Map();
  const getRange = (addr) => {
    if (!ranges.has(addr)) {
      ranges.set(addr, {
        Formula: "",
        Value2: [[addr, 1]],
        cleared: "",
        Clear() { this.cleared = "all"; },
        ClearFormats() { this.cleared = "formats"; },
        ClearContents() { this.cleared = "contents"; }
      });
    }
    return ranges.get(addr);
  };
  const sheet = { Name: "Sheet1", Range: (a) => getRange(a) };
  const wb = { ActiveSheet: sheet, Sheets: { Item: () => sheet } };
  const tools = loadTools("js/tools/spreadsheet.js", {
    WpsAiHostSpreadsheet: { _internal: { getActiveWorkbook: async () => wb } }
  });

  const f = await tools.get("et_batch_set_formulas").handler({ items: [{ range: "D2", formula: "SUM(B2:C2)" }] });
  assert.equal(f.updated, 1);
  assert.equal(ranges.get("D2").Formula, "=SUM(B2:C2)");

  const c = await tools.get("et_batch_clear").handler({ ranges: ["E2:E10"], mode: "formats" });
  assert.equal(c.cleared, 1);
  assert.equal(ranges.get("E2:E10").cleared, "formats");

  const rd = await tools.get("et_read_multiple_ranges").handler({ items: [{ range: "A1:B2" }, { range: "C1:C5" }] });
  assert.equal(rd.count, 2);
});

test("PPT 批量扩展工具：统一背景/批量动画/批量读取多页", async () => {
  let animCount = 0;
  const makeSlide = (idx) => {
    const sh = { Name: `Shape${idx}`, HasTextFrame: true, TextFrame: { HasText: true, TextRange: { Text: `第 ${idx} 页标题` } } };
    return {
      FollowMasterBackground: -1,
      Background: { Fill: { Solid() {}, ForeColor: {} } },
      Shapes: { Count: 1, Item: () => sh },
      TimeLine: { MainSequence: { AddEffect() { animCount += 1; } } }
    };
  };
  const slides = [makeSlide(1), makeSlide(2)];
  const pres = { Slides: { Count: 2, Item: (i) => slides[i - 1] } };
  const tools = loadTools("js/tools/presentation.js", {
    WpsAiHostPresentation: { _internal: { getActivePresentation: async () => pres } }
  });

  const bg = await tools.get("wpp_batch_set_background").handler({ color: "#0F172A" });
  assert.equal(bg.updated, 2);
  assert.equal(slides[0].FollowMasterBackground, 0);

  const anim = await tools.get("wpp_batch_add_animations").handler({ effect: "fade" });
  assert.equal(anim.added, 2);
  assert.equal(animCount, 2);

  const rd = await tools.get("wpp_read_multiple_slides").handler({});
  assert.equal(rd.readCount, 2);
  assert.equal(rd.slides[0].shapes[0].text, "第 1 页标题");
});
