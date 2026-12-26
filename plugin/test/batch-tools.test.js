const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadToolsFrom(filePath, extraCtx = {}) {
  const code = fs.readFileSync(path.join(__dirname, "..", filePath), "utf8");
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
    WpsAiToolRegistry: {
      registerTool(def) { tools.set(def.name, def); }
    },
    ...extraCtx
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInNewContext(code, ctx, { filename: filePath });
  return tools;
}

test("Word 批量工具：6 个工具全部注册且核心行为正确", async () => {
  const paras = ["1. 变压器", "正文内容", "", "2. 断路器"].map((t, i) => ({
    Style: "正文",
    Range: {
      Start: i * 10,
      End: i * 10 + t.length + 1,
      Text: t + "\r",
      Font: {},
      ParagraphFormat: {},
      deleted: false,
      Delete() { this.deleted = true; }
    }
  }));
  const comments = [];
  const bookmarks = [];
  const finds = [];
  const doc = {
    Content: {
      Text: paras.map((p) => p.Range.Text).join(""),
      Find: {
        Text: "",
        Replacement: { Text: "" },
        MatchCase: false,
        Execute() { finds.push({ find: this.Text, replace: this.Replacement.Text, matchCase: this.MatchCase }); return true; }
      }
    },
    Paragraphs: {
      get Count() { return paras.length; },
      Item(idx) { return paras[idx - 1]; }
    },
    Range(s, e) { return { Start: s, End: e }; },
    Comments: { Add(r, text) { comments.push({ r, text }); } },
    Bookmarks: { Add(name, r) { bookmarks.push({ name, r }); } },
    Tables: { Count: 0 }
  };
  const tools = loadToolsFrom("js/tools/writer.js", {
    WpsAiDocument: { getApplication: async () => ({ ActiveDocument: doc }) },
    WpsAiAddon: { getApplication: async () => ({ ActiveDocument: doc }), getApplicationSync: () => ({ ActiveDocument: doc }) },
    wps: { WpsApplication: () => ({ ActiveDocument: doc }) }
  });

  for (const name of [
    "wps_batch_replace",
    "wps_batch_add_comments",
    "wps_batch_format_tables",
    "wps_batch_delete_paragraphs",
    "wps_batch_apply_style_by_pattern",
    "wps_batch_add_bookmarks"
  ]) {
    assert.ok(tools.has(name), `缺少工具: ${name}`);
  }

  const rep = await tools.get("wps_batch_replace").handler({
    items: [{ find: "旧词", replace: "新词" }, { find: "错别", replace: "正确" }]
  });
  assert.equal(rep.matched, 2);
  assert.equal(finds.length, 2);

  const cm = await tools.get("wps_batch_add_comments").handler({
    items: [{ paragraphIndex: 1, text: "核对标题" }, { searchText: "正文内容", text: "补充细节" }]
  });
  assert.equal(cm.added, 2);
  assert.equal(comments.length, 2);

  const bm = await tools.get("wps_batch_add_bookmarks").handler({
    items: [{ name: "sec1", paragraphIndex: 1 }]
  });
  assert.equal(bm.added, 1);
  assert.equal(bookmarks[0].name, "sec1");

  const styled = await tools.get("wps_batch_apply_style_by_pattern").handler({
    rules: [{ pattern: "^\\d+\\.\\s", style: "标题 1", outlineLevel: 1, bold: true, color: "#1E40AF" }]
  });
  assert.equal(styled.updated, 2);
  assert.equal(paras[0].Style, "标题 1");
  assert.equal(paras[0].Range.Font.Bold, -1);
  assert.equal(paras[1].Style, "正文");

  const dryDel = await tools.get("wps_batch_delete_paragraphs").handler({ deleteEmpty: true, dryRun: true });
  assert.deepEqual(dryDel.targets, [3]);
  assert.equal(paras[2].Range.deleted, false);
  const del = await tools.get("wps_batch_delete_paragraphs").handler({ deleteEmpty: true });
  assert.equal(del.deleted, 1);
  assert.equal(paras[2].Range.deleted, true);
});

test("Excel 批量工具：3 个工具全部注册且支持多区域格式/写入/批注", async () => {
  const ranges = new Map();
  const makeRange = (addr) => {
    if (!ranges.has(addr)) {
      ranges.set(addr, {
        addr,
        Font: {},
        Interior: {},
        EntireColumn: {},
        EntireRow: {},
        comments: [],
        Value2: null,
        Cells(r, c) { return `${addr}:${r}x${c}`; },
        AddComment(t) { this.comments.push(t); },
        ClearComments() { this.comments = []; }
      });
    }
    return ranges.get(addr);
  };
  const sheet = {
    Name: "Sheet1",
    Range(a, b) { return makeRange(b ? `${a}-${b}` : a); }
  };
  const app = { ActiveWorkbook: { ActiveSheet: sheet, Worksheets: { Item: () => sheet, Count: 1 } } };
  const tools = loadToolsFrom("js/tools/spreadsheet.js", {
    WpsAiHostSpreadsheet: { _internal: { getActiveWorkbook: async () => app.ActiveWorkbook } },
    WpsAiDocument: { getApplication: async () => app },
    WpsAiAddon: { getApplication: async () => app, getApplicationSync: () => app },
    et: { Application: app }
  });

  for (const name of ["et_batch_format_ranges", "et_batch_write_ranges", "et_batch_add_comments"]) {
    assert.ok(tools.has(name), `缺少工具: ${name}`);
  }

  const fmt = await tools.get("et_batch_format_ranges").handler({
    items: [
      { range: "A1:C1", bold: true, bgColor: "#1E40AF", hAlign: "center" },
      { range: "C2:C10", numberFormat: "#,##0.00", columnWidth: 16 }
    ]
  });
  assert.equal(fmt.updated, 2);
  assert.equal(ranges.get("A1:C1").Font.Bold, true);
  assert.equal(ranges.get("C2:C10").NumberFormat, "#,##0.00");
  assert.equal(ranges.get("C2:C10").EntireColumn.ColumnWidth, 16);

  const wr = await tools.get("et_batch_write_ranges").handler({
    items: [{ range: "A1", values: [["序号", "金额"], [1, 95.5]] }]
  });
  assert.equal(wr.written, 1);

  const cm = await tools.get("et_batch_add_comments").handler({
    items: [{ cell: "B2", text: "异常值" }]
  });
  assert.equal(cm.added, 1);
  assert.deepEqual(ranges.get("B2").comments, ["异常值"]);
});

test("PPT 批量工具：5 个工具全部注册且支持备注/替换/切换/样式/加页", async () => {
  const slides = [1, 2].map((idx) => {
    const noteShape = { HasTextFrame: true, PlaceholderFormat: { Type: 2 }, TextFrame: { TextRange: { Text: "" } } };
    const textShape = { HasTextFrame: true, TextFrame: { HasText: true, TextRange: { Text: `2025 标题 ${idx}`, Font: { Color: {} }, ParagraphFormat: {} } } };
    return {
      SlideIndex: idx,
      NotesPage: { Shapes: { Count: 1, Item: () => noteShape } },
      SlideShowTransition: {},
      Shapes: {
        Count: 1,
        Item: () => textShape,
        AddTextbox: () => ({ TextFrame: { TextRange: { Text: "" } } })
      },
      _noteShape: noteShape,
      _textShape: textShape
    };
  });
  const pres = {
    Slides: {
      get Count() { return slides.length; },
      Item(i) { return slides[i - 1]; },
      Add(idx) {
        const s = {
          SlideIndex: idx,
          Shapes: {
            Count: 2,
            Item: (j) => ({ PlaceholderFormat: { Type: j === 1 ? 1 : 2 }, TextFrame: { TextRange: { Text: "" } } }),
            AddTextbox: () => ({ TextFrame: { TextRange: { Text: "" } } })
          }
        };
        slides.push(s);
        return s;
      }
    }
  };
  const app = { ActivePresentation: pres, ActiveWindow: { View: { Slide: slides[0] } } };
  const tools = loadToolsFrom("js/tools/presentation.js", {
    WpsAiHostPresentation: { _internal: { getActivePresentation: async () => pres } },
    WpsAiDocument: { getApplication: async () => app },
    WpsAiAddon: { getApplication: async () => app, getApplicationSync: () => app },
    wpp: { Application: app }
  });

  for (const name of [
    "wpp_batch_set_notes",
    "wpp_batch_replace_text",
    "wpp_batch_set_transitions",
    "wpp_batch_format_shapes",
    "wpp_batch_add_slides"
  ]) {
    assert.ok(tools.has(name), `缺少工具: ${name}`);
  }

  const notes = await tools.get("wpp_batch_set_notes").handler({
    items: [{ slide: 1, text: "第一页讲稿" }, { slide: 2, text: "第二页讲稿" }]
  });
  assert.equal(notes.updated, 2);
  assert.equal(slides[0]._noteShape.TextFrame.TextRange.Text, "第一页讲稿");

  const rep = await tools.get("wpp_batch_replace_text").handler({
    items: [{ find: "2025", replace: "2026" }]
  });
  assert.equal(rep.replacements, 2);
  assert.equal(slides[0]._textShape.TextFrame.TextRange.Text, "2026 标题 1");

  const tr = await tools.get("wpp_batch_set_transitions").handler({ effect: "fade", speed: "fast" });
  assert.equal(tr.updated, 2);

  const fmt = await tools.get("wpp_batch_format_shapes").handler({
    items: [{ slide: 1, shapeIndex: 1, fontSize: 28, bold: true, color: "#0F172A", alignment: "center" }]
  });
  assert.equal(fmt.updated, 1);
  assert.equal(slides[0]._textShape.TextFrame.TextRange.Font.Size, 28);
  assert.equal(slides[0]._textShape.TextFrame.TextRange.Font.Bold, -1);

  const add = await tools.get("wpp_batch_add_slides").handler({
    slides: [{ layout: "text", title: "新页1", body: "正文1" }, { layout: "text", title: "新页2", body: "正文2" }]
  });
  assert.equal(add.addedCount, 2);
  assert.equal(slides.length, 4);
});
