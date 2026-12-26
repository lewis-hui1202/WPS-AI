const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");

function loadHost(doc, selection) {
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.Application = { ActiveDocument: doc, Selection: selection };
  vm.createContext(sandbox);
  for (const rel of [
    "js/table-themes/themes-data.js",
    "js/table-themes/themes.js",
    "js/format-templates.js",
    "js/hosts/writer.js"
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), sandbox, { filename: rel });
  }
  return sandbox;
}

function makeFakeTable({ rows, cols, cells, useRangeCells = true }) {
  const cellObjs = cells.map((c) => {
    const font = {};
    const pf = {};
    return {
      RowIndex: c.row,
      ColumnIndex: c.col,
      Range: { Font: font, ParagraphFormat: pf },
      _font: font,
      _pf: pf
    };
  });
  const table = {
    _cells: cellObjs,
    Range: {},
    Rows: { Count: rows },
    Columns: { Count: cols },
    Cell(r, c) {
      const hit = cellObjs.find((x) => x.RowIndex === r && x.ColumnIndex === c);
      if (!hit) throw new Error("无法访问合并单元格");
      return hit;
    }
  };
  if (useRangeCells) {
    table.Range.Cells = {
      Count: cellObjs.length,
      Item: (i) => cellObjs[i - 1]
    };
  }
  return table;
}

function makeFakeDoc({ texts = [], tableSpecs = [] } = {}) {
  const paras = texts.map((text) => ({ text }));
  const layout = () => {
    let pos = 0;
    for (const p of paras) {
      p.start = pos;
      p.end = pos + p.text.length + 1;
      pos = p.end;
    }
  };
  layout();
  const selection = { SetRange() {}, Collapse() {} };
  const tables = tableSpecs.map((spec) => makeFakeTable(spec));
  const doc = {
    _paras: paras,
    Tables: {
      get Count() { return tables.length; },
      Item(i) {
        const t = tables[i - 1];
        if (!t) throw new Error("no table " + i);
        return t;
      }
    },
    Range(s) {
      const idx = paras.findIndex((p) => p.start === s);
      return {
        Start: s,
        End: s,
        set Text(v) {
          if (idx >= 0) { paras[idx].text = String(v); layout(); }
        },
        get Text() { return ""; },
        Paragraphs: {
          Item() {
            const p = paras[idx];
            if (!p._para) {
              const para = {
                Style: null,
                Format: {},
                Range: { Font: {}, ListFormat: {}, Paragraphs: { Item: () => para } }
              };
              para.ParagraphFormat = para.Format;
              p._para = para;
            }
            return p._para;
          }
        }
      };
    }
  };
  return { doc, selection, paras };
}

const THREE_BY_THREE = [
  { row: 1, col: 1, text: "项目" }, { row: 1, col: 2, text: "数量" }, { row: 1, col: 3, text: "金额" },
  { row: 2, col: 1, text: "A" }, { row: 2, col: 2, text: "10" }, { row: 2, col: 3, text: "100" },
  { row: 3, col: 1, text: "合计" }, { row: 3, col: 2, text: "10" }, { row: 3, col: 3, text: "100" }
];

const TAGS_3X3 = [
  ["table_column_header", "table_column_header", "table_column_header"],
  ["table_row_header", "table_body", "table_body"],
  ["table_summary", "table_summary", "table_summary"]
];

test("纯表格文档：replaceParagraphsInPlace 允许空 blocks，按单元格标签套主题样式（Range.Cells 路径）", async () => {
  const { doc, selection } = makeFakeDoc({
    texts: [],
    tableSpecs: [{ rows: 3, cols: 3, cells: THREE_BY_THREE }]
  });
  const sandbox = loadHost(doc, selection);
  const host = sandbox.WpsAiHostWriter;
  const T = sandbox.WpsAiFormatTemplates;
  const writeOpts = T.resolveWriteOptions("theme-report-blue");
  const segments = [
    { idx: 0, kind: "table", text: "项目", start: 0, end: 10 },
    { idx: 1, kind: "table", text: "A", start: 10, end: 20 }
  ];
  writeOpts.tableTags = [{ tableIndex: 1, tags: TAGS_3X3 }];
  const res = await host.replaceParagraphsInPlace(segments, [], writeOpts);
  assert.equal(res.replaced, 0);
  assert.equal(res.preserved, 2);
  assert.deepEqual(res.tableTheme, { tables: 1, cells: 9, failed: 0 });

  const cell = (r, c) => doc.Tables.Item(1)._cells.find((x) => x.RowIndex === r && x.ColumnIndex === c);
  // 表头：宋体 12pt 加粗 居中 单倍行距（report-blue 派生表头样式）
  const header = cell(1, 1);
  assert.equal(header._font.Name, "宋体");
  assert.equal(header._font.Size, 12);
  assert.equal(header._font.Bold, true);
  assert.equal(header._font.Color, 0); // #000000 → BGR 0
  assert.equal(header._pf.Alignment, 1);
  assert.equal(header._pf.LineSpacingRule, 0);
  // 行标题：加粗居中
  assert.equal(cell(2, 1)._font.Bold, true);
  assert.equal(cell(2, 1)._pf.Alignment, 1);
  // 正文：只设字体/字号/颜色/行距，不改加粗与对齐（保留原样）
  const body = cell(2, 2);
  assert.equal(body._font.Name, "宋体");
  assert.equal(body._font.Size, 12);
  assert.equal(body._font.Bold, undefined);
  assert.equal(body._pf.Alignment, undefined);
  // 汇总行：加粗右对齐
  const summary = cell(3, 2);
  assert.equal(summary._font.Bold, true);
  assert.equal(summary._pf.Alignment, 2);
});

test("teaching_material 主题：10.5pt 表头加粗、item_value 不加粗、表标题 12pt", async () => {
  const { doc, selection } = makeFakeDoc({
    texts: [],
    tableSpecs: [{ rows: 2, cols: 2, cells: [
      { row: 1, col: 1, text: "姓名" }, { row: 1, col: 2, text: "张三" },
      { row: 2, col: 1, text: "年龄" }, { row: 2, col: 2, text: "30" }
    ] }]
  });
  const sandbox = loadHost(doc, selection);
  const T = sandbox.WpsAiFormatTemplates;
  const writeOpts = T.resolveWriteOptions("theme-teaching_material");
  writeOpts.tableTags = [{ tableIndex: 1, tags: [["table_item_key", "table_item_value"], ["table_item_key", "table_item_value"]] }];
  const res = await sandbox.WpsAiHostWriter.replaceParagraphsInPlace(
    [{ idx: 0, kind: "table", text: "", start: 0, end: 10 }], [], writeOpts
  );
  assert.equal(res.tableTheme.cells, 4);
  const cells = doc.Tables.Item(1)._cells;
  assert.equal(cells[0]._font.Size, 10.5);
  assert.equal(cells[0]._font.Bold, true);
  assert.equal(cells[0]._pf.Alignment, 1);
  assert.equal(cells[1]._font.Size, 10.5);
  assert.equal(cells[1]._font.Bold, false);
  assert.equal(cells[1]._pf.Alignment, 1);
});

test("合并单元格：Range.Cells 只遍历真实单元格；缺 Range.Cells 时退回 Cell(r,c) 并跳过失败格", async () => {
  // 路径 A：Range.Cells 有 4 个真实单元格（首行跨两列的合并单元格只出现一次）
  const mergedCells = [
    { row: 1, col: 1, text: "合并表头" },
    { row: 2, col: 1, text: "甲" }, { row: 2, col: 2, text: "乙" },
    { row: 3, col: 1, text: "丙" }, { row: 3, col: 2, text: "丁" }
  ];
  const a = makeFakeDoc({ texts: [], tableSpecs: [{ rows: 3, cols: 2, cells: mergedCells, useRangeCells: true }] });
  const sa = loadHost(a.doc, a.selection);
  const tagsA = [["table_column_header", "table_column_header"], ["table_body", "table_body"], ["table_body", "table_body"]];
  const resA = await sa.WpsAiHostWriter.applyTableThemeStyles([{ tableIndex: 1, tags: tagsA }], sa.WpsAiFormatTemplates.resolveTableStyleMap("theme-report-blue"));
  assert.deepEqual(resA, { tables: 1, cells: 5, failed: 0 });

  // 路径 B：没有 Range.Cells → 逐格 Cell(r,c)；合并掉的 (1,2) 抛错记 failed
  const b = makeFakeDoc({
    texts: [],
    tableSpecs: [{ rows: 2, cols: 2, cells: [
      { row: 1, col: 1, text: "表头" }, { row: 2, col: 1, text: "甲" }, { row: 2, col: 2, text: "乙" }
    ], useRangeCells: false }]
  });
  const sb = loadHost(b.doc, b.selection);
  const tagsB = [["table_column_header", "table_column_header"], ["table_body", "table_body"]];
  const resB = await sb.WpsAiHostWriter.applyTableThemeStyles([{ tableIndex: 1, tags: tagsB }], sb.WpsAiFormatTemplates.resolveTableStyleMap("theme-report-blue"));
  assert.equal(resB.tables, 1);
  assert.equal(resB.cells, 3);
  assert.equal(resB.failed, 1);
  const header = b.doc.Tables.Item(1)._cells.find((x) => x.RowIndex === 1 && x.ColumnIndex === 1);
  assert.equal(header._font.Bold, true);
  assert.equal(header._pf.Alignment, 1);
  const body = b.doc.Tables.Item(1)._cells.find((x) => x.RowIndex === 2 && x.ColumnIndex === 2);
  assert.equal(body._font.Name, "宋体");
});

test("正文段落 + 表格：主题样式同时生效（颜色/两端对齐/段前段后/行距）+ 表格单元格套标签样式", async () => {
  const { doc, selection, paras } = makeFakeDoc({
    texts: ["旧标题", "旧正文"],
    tableSpecs: [{ rows: 3, cols: 3, cells: THREE_BY_THREE }]
  });
  const sandbox = loadHost(doc, selection);
  const host = sandbox.WpsAiHostWriter;
  const T = sandbox.WpsAiFormatTemplates;
  const writeOpts = T.resolveWriteOptions("theme-report-blue");
  writeOpts.tableTags = [{ tableIndex: 1, tags: TAGS_3X3 }];
  const segments = [
    { idx: 0, kind: "paragraph", text: "旧标题", start: 0, end: 4 },
    { idx: 1, kind: "paragraph", text: "旧正文", start: 4, end: 8 },
    { idx: 2, kind: "table", text: "", start: 8, end: 30 }
  ];
  const blocks = [
    { type: "title", text: "新标题", sourceIndex: 0 },
    { type: "paragraph", text: "新正文", sourceIndex: 1 }
  ];
  const res = await host.replaceParagraphsInPlace(segments, blocks, writeOpts);
  assert.equal(res.replaced, 2);
  assert.equal(res.tableTheme.cells, 9);
  assert.equal(paras[0].text, "新标题");
  assert.equal(paras[1].text, "新正文");

  const title = paras[0]._para;
  assert.equal(title.Range.Font.Name, "宋体");
  assert.equal(title.Range.Font.Size, 18);
  assert.equal(title.Range.Font.Bold, true);
  assert.equal(title.Range.Font.Color, 0x9C4E1F); // #1F4E9C → BGR
  assert.equal(title.Format.Alignment, 1);
  assert.equal(title.Format.SpaceAfter, 12);
  assert.equal(title.Format.LineSpacingRule, 1);

  const body = paras[1]._para;
  assert.equal(body.Range.Font.Name, "宋体");
  assert.equal(body.Range.Font.Size, 12);
  assert.equal(body.Range.Font.Color, 0);
  assert.equal(body.Format.Alignment, 3); // 两端对齐
  assert.equal(body.Format.SpaceBefore, 0);
  assert.equal(body.Format.SpaceAfter, 0);
  assert.equal(body.Format.CharacterUnitFirstLineIndent, 2);

  const header = doc.Tables.Item(1)._cells.find((x) => x.RowIndex === 1 && x.ColumnIndex === 1);
  assert.equal(header._font.Bold, true);
  assert.equal(header._pf.Alignment, 1);
});

test("边界：空 blocks 且无 tableTags 仍报错；未知 tableIndex 跳过；无样式表返回空统计", async () => {
  const { doc, selection } = makeFakeDoc({
    texts: [],
    tableSpecs: [{ rows: 1, cols: 1, cells: [{ row: 1, col: 1, text: "x" }] }]
  });
  const sandbox = loadHost(doc, selection);
  const host = sandbox.WpsAiHostWriter;
  const segments = [{ idx: 0, kind: "table", text: "x", start: 0, end: 3 }];
  await assert.rejects(() => host.replaceParagraphsInPlace(segments, [], {}), /没有可替换的排版内容/);
  const T = sandbox.WpsAiFormatTemplates;
  const styleMap = T.resolveTableStyleMap("theme-report-blue");
  assert.deepEqual(await host.applyTableThemeStyles([{ tableIndex: 99, tags: [["table_body"]] }], styleMap), { tables: 0, cells: 0, failed: 0 });
  assert.deepEqual(await host.applyTableThemeStyles([{ tableIndex: 1, tags: [["table_body"]] }], null), { tables: 0, cells: 0, failed: 0 });
  assert.deepEqual(await host.applyTableThemeStyles(null, styleMap), { tables: 0, cells: 0, failed: 0 });
});
