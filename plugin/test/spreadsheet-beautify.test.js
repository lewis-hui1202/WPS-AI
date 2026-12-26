const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const kernelJs = fs.readFileSync(path.join(__dirname, "../js/table-style.js"), "utf8");
const sheetBeautifyJs = fs.readFileSync(path.join(__dirname, "../js/sheet-beautify.js"), "utf8");
const spreadsheetJs = fs.readFileSync(path.join(__dirname, "../js/tools/spreadsheet.js"), "utf8");

// 4 列：序号(index) / 姓名(short_text) / 得分(number) / 备注(long_text)
const SAMPLE = [
  ["序号", "姓名", "得分", "备注"],
  ["1", "张三", "95.5", "表现很好，值得表扬，继续努力保持下去"],
  ["2", "李四", "88", "进步明显，希望再接再厉取得更好的成绩"],
  ["3", "王五", "92", "稳定发挥"]
];

function colLetter(n) {
  let s = "";
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function colNum(letters) {
  return letters.toUpperCase().split("").reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
}

// 假 ET sheet：Range 对象记录所有 COM 写操作（Font/Interior/Borders/对齐/换行/列宽/行高/AutoFit）。
function makeBeautifySheet(values, opts = {}) {
  const ops = [];
  const rowCount = opts.rowCount || values.length;
  const colCount = opts.colCount || values.reduce((m, r) => Math.max(m, r.length), 0);

  function makeRange(r1, c1, r2, c2, label) {
    const tag = label || (r1 === r2 && c1 === c2 ? `$${colLetter(c1)}$${r1}` : `$${colLetter(c1)}$${r1}:$${colLetter(c2)}$${r2}`);
    return {
      Row: r1,
      Column: c1,
      Rows: { Count: r2 - r1 + 1 },
      Columns: { Count: c2 - c1 + 1 },
      Address() { return tag; },
      get Value2() {
        const out = [];
        for (let r = r1; r <= r2; r += 1) {
          const src = values[r - 1] || [];
          const row = [];
          for (let c = c1; c <= c2; c += 1) row.push(src[c - 1] === undefined ? null : src[c - 1]);
          out.push(row);
        }
        return out;
      },
      Font: {
        set Bold(v) { ops.push({ type: "font.bold", range: tag, value: v }); },
        set Size(v) { ops.push({ type: "font.size", range: tag, value: v }); },
        set Color(v) { ops.push({ type: "font.color", range: tag, value: v }); }
      },
      Interior: {
        set Color(v) { ops.push({ type: "interior.color", range: tag, value: v }); }
      },
      set HorizontalAlignment(v) { ops.push({ type: "halign", range: tag, value: v }); },
      set VerticalAlignment(v) { ops.push({ type: "valign", range: tag, value: v }); },
      set WrapText(v) { ops.push({ type: "wrap", range: tag, value: v }); },
      Borders: {
        Item(idx) {
          return {
            set LineStyle(v) { ops.push({ type: "border.style", range: tag, idx, value: v }); },
            set Weight(v) { ops.push({ type: "border.weight", range: tag, idx, value: v }); },
            set Color(v) { ops.push({ type: "border.color", range: tag, idx, value: v }); }
          };
        }
      },
      EntireRow: { AutoFit() { ops.push({ type: "rows.autofit", range: tag }); } }
    };
  }

  function parseAddr(addr) {
    const m = /^\$?([A-Za-z]+)\$?(\d+)(?::\$?([A-Za-z]+)\$?(\d+))?$/.exec(String(addr).trim());
    if (!m) throw new Error("bad address " + addr);
    const c1 = colNum(m[1]), r1 = parseInt(m[2], 10);
    const c2 = m[3] ? colNum(m[3]) : c1, r2 = m[4] ? parseInt(m[4], 10) : r1;
    return makeRange(r1, c1, r2, c2);
  }

  const sheet = {
    Name: opts.name || "Sheet1",
    _ops: ops,
    Range(a, b) {
      if (typeof a === "string") return parseAddr(a);
      return makeRange(Math.min(a.Row, b.Row), Math.min(a.Column, b.Column), Math.max(a.Row, b.Row), Math.max(a.Column, b.Column));
    },
    Columns: { Item(idx) { return { set ColumnWidth(v) { ops.push({ type: "column.width", col: idx, value: v }); } }; } },
    Rows: { Item(idx) { return { set RowHeight(v) { ops.push({ type: "row.height", row: idx, value: v }); } }; } },
    UsedRange: makeRange(1, 1, rowCount, colCount, `$A$1:$${colLetter(colCount)}$${rowCount}`)
  };
  const cells = (r, c) => makeRange(r, c, r, c);
  cells.Item = (r, c) => makeRange(r, c, r, c);
  sheet.Cells = cells;
  return sheet;
}

function loadTools(sheet) {
  const tools = new Map();
  const workbook = { ActiveSheet: sheet, Sheets: { Item() { return sheet; } } };
  const context = {
    console,
    setTimeout,
    WpsAiHostSpreadsheet: { _internal: { async getActiveWorkbook() { return workbook; }, async getApp() { return {}; } } },
    WpsAiToolRegistry: { registerTool(def) { tools.set(def.name, def); } },
    WpsAiI18n: { t(s) { return s; } }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(kernelJs, context, { filename: "js/table-style.js" });
  vm.runInContext(sheetBeautifyJs, context, { filename: "js/sheet-beautify.js" });
  vm.runInContext(spreadsheetJs, context, { filename: "js/tools/spreadsheet.js" });
  return tools;
}

test("et_beautify_range：注册参数齐全（layout/preset/gridLines/headerRows/autoFit/dryRun）", () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  assert.ok(tool, "应注册 et_beautify_range");
  assert.deepEqual(Array.from(tool.hosts), ["et"]);
  const props = tool.parameters.properties;
  for (const key of ["sheet", "range", "layout", "preset", "gridLines", "headerRows", "headerBold", "headerFill", "stripeFill", "bodyAlign", "autoFitColumns", "autoFitRows", "screenWidthChars", "dryRun"]) {
    assert.ok(props[key], `缺少参数 ${key}`);
  }
  assert.deepEqual(Array.from(props.layout.enum), ["compact", "middle", "wide", "screen"]);
  assert.deepEqual(Array.from(props.preset.enum), ["grid", "stripe", "plain"]);
  assert.match(tool.description, /et_beautify_range|一键表格美化/);
  assert.match(tool.description, /dryRun/);
});

test("默认美化：grid + middle 落到 COM 的全套操作", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({});
  assert.equal(res.sheet, "Sheet1");
  assert.equal(res.range, "$A$1:$D$4");
  assert.equal(res.layout, "middle");
  assert.equal(res.layoutLabel, "适中");
  assert.equal(res.preset, "grid");
  assert.equal(res.presetLabel, "网格");
  assert.equal(res.rows, 4);
  assert.equal(res.cols, 4);
  assert.equal(res.headerRows, 1);
  assert.equal(res.applied.outline, "thin");
  assert.equal(res.applied.inside, "thin");
  assert.deepEqual(Array.from(res.applied.columnWidths), [8, 8, 8, 32]);
  assert.deepEqual(Array.from(res.warnings), []);
  assert.match(res.summary, /网格（grid）/);
  assert.match(res.summary, /适中（middle）/);

  // 旧框线先清 8 条（含斜线）
  const cleared = sheet._ops.filter((o) => o.type === "border.style" && o.value === -4142);
  assert.equal(cleared.length, 8);
  assert.ok(cleared.every((o) => o.range === "$A$1:$D$4"));

  // 外框 4 边 + 内框 2 线：LineStyle=1、Weight=2(thin)、Color=0
  const drawn = sheet._ops.filter((o) => o.type === "border.style" && o.value === 1);
  assert.deepEqual(Array.from(drawn.map((o) => o.idx)).sort((a, b) => a - b), [7, 8, 9, 10, 11, 12]);
  const weights = sheet._ops.filter((o) => o.type === "border.weight");
  assert.equal(weights.length, 6);
  assert.ok(weights.every((o) => o.value === 2 && o.range === "$A$1:$D$4"));

  // 表头：加粗、字号 11、白字、深蓝底、居中、换行、行高 22
  const head = "$A$1:$D$1";
  assert.ok(sheet._ops.some((o) => o.type === "font.bold" && o.range === head && o.value === true));
  assert.ok(sheet._ops.some((o) => o.type === "font.size" && o.range === head && o.value === 11));
  assert.ok(sheet._ops.some((o) => o.type === "font.color" && o.range === head && o.value === 0xffffff));
  assert.ok(sheet._ops.some((o) => o.type === "interior.color" && o.range === head && o.value === 0xaa5b2c));
  assert.ok(sheet._ops.some((o) => o.type === "halign" && o.range === head && o.value === -4108));
  assert.ok(sheet._ops.some((o) => o.type === "valign" && o.range === head && o.value === -4108));
  assert.ok(sheet._ops.some((o) => o.type === "wrap" && o.range === head && o.value === true));
  assert.ok(sheet._ops.some((o) => o.type === "row.height" && o.row === 1 && o.value === 22));

  // 正文：字号 10.5；按列对齐 center/center/right/left；长文本列（第 4 列）换行
  assert.ok(sheet._ops.some((o) => o.type === "font.size" && o.range === "$A$1:$D$4" && o.value === 10.5));
  const halign = sheet._ops.filter((o) => o.type === "halign" && o.range !== head);
  assert.deepEqual(Array.from(halign.map((o) => [o.range, o.value])), [["$A$2:$A$4", -4108], ["$B$2:$B$4", -4108], ["$C$2:$C$4", -4152], ["$D$2:$D$4", -4131]]);
  assert.deepEqual(Array.from(sheet._ops.filter((o) => o.type === "wrap" && o.range !== head).map((o) => o.range)), ["$D$2:$D$4"]);
  assert.ok(sheet._ops.some((o) => o.type === "valign" && o.range === "$A$2:$D$4" && o.value === -4108));

  // 列宽
  const widths = sheet._ops.filter((o) => o.type === "column.width");
  assert.deepEqual(Array.from(widths.map((o) => [o.col, o.value])), [[1, 8], [2, 8], [3, 8], [4, 32]]);
  // 无隔行底纹、无行高自适应
  assert.equal(sheet._ops.filter((o) => o.type === "interior.color").length, 1);
  assert.equal(sheet._ops.filter((o) => o.type === "rows.autofit").length, 0);
});

test("stripe 预设：隔行底纹只落在第 3 行（表头 1 行 + 数据第 2 行）", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({ preset: "stripe" });
  const fills = sheet._ops.filter((o) => o.type === "interior.color");
  assert.deepEqual(Array.from(fills.map((o) => [o.range, o.value])), [["$A$1:$D$1", 0xaa5b2c], ["$A$3:$D$3", 0xfaf3ee]]);
  assert.match(res.summary, /隔行底纹（1 行）/);
});

test("plain 预设：只画表头下边线（medium），无网格线，浅色表头", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({ preset: "plain" });
  const drawn = sheet._ops.filter((o) => o.type === "border.style" && o.value === 1);
  assert.deepEqual(Array.from(drawn.map((o) => [o.range, o.idx])), [["$A$1:$D$1", 9]]);
  const weights = sheet._ops.filter((o) => o.type === "border.weight");
  assert.deepEqual(Array.from(weights.map((o) => [o.range, o.idx, o.value])), [["$A$1:$D$1", 9, -4138]]);
  assert.equal(sheet._ops.filter((o) => o.type === "border.style" && o.value === -4142).length, 8, "旧框线仍先清掉");
  assert.ok(sheet._ops.some((o) => o.type === "font.color" && o.range === "$A$1:$D$1" && o.value === 0x64381f));
  assert.ok(sheet._ops.some((o) => o.type === "interior.color" && o.range === "$A$1:$D$1" && o.value === 0xf1e6dc));
  assert.equal(res.applied.outline, undefined);
  assert.equal(res.applied.inside, undefined);
  assert.equal(res.applied.headerBottom, "medium");
  assert.equal(res.presetLabel, "简约");
});

test("四档布局落到列宽/字号/行高/换行/行高自适应", async () => {
  const compactSheet = makeBeautifySheet(SAMPLE);
  const compact = await loadTools(compactSheet).get("et_beautify_range").handler({ layout: "compact" });
  assert.deepEqual(Array.from(compact.applied.columnWidths), [5, 5, 5, 22]);
  assert.equal(compactSheet._ops.filter((o) => o.type === "wrap").length, 0, "紧凑档不自动换行");
  assert.ok(compactSheet._ops.some((o) => o.type === "font.size" && o.range === "$A$1:$D$1" && o.value === 10));
  assert.ok(compactSheet._ops.some((o) => o.type === "row.height" && o.value === 18));

  const wideSheet = makeBeautifySheet(SAMPLE);
  const wide = await loadTools(wideSheet).get("et_beautify_range").handler({ layout: "wide" });
  assert.deepEqual(Array.from(wide.applied.columnWidths), [10, 10, 10, 40]);
  assert.ok(wideSheet._ops.some((o) => o.type === "row.height" && o.value === 26));

  const screenSheet = makeBeautifySheet(SAMPLE);
  const screen = await loadTools(screenSheet).get("et_beautify_range").handler({ layout: "screen" });
  assert.deepEqual(Array.from(screen.applied.columnWidths), [10.7, 10.7, 10.7, 40]);
  assert.equal(screen.applied.autoFitRows, true);
  assert.ok(screenSheet._ops.some((o) => o.type === "rows.autofit" && o.range === "$A$1:$D$4"));

  const narrowSheet = makeBeautifySheet(SAMPLE);
  const narrow = await loadTools(narrowSheet).get("et_beautify_range").handler({ layout: "screen", screenWidthChars: 40 });
  assert.ok(narrow.applied.columnWidths.reduce((s, w) => s + w, 0) <= 40.5);
  assert.ok(narrow.applied.columnWidths.every((w) => w >= 4));
});

test("gridLines 开关：plain+gridLines 画内网格；grid+gridLines=false 只留外框", async () => {
  const sheetA = makeBeautifySheet(SAMPLE);
  const resA = await loadTools(sheetA).get("et_beautify_range").handler({ preset: "plain", gridLines: true });
  assert.equal(resA.applied.outline, "thin");
  assert.equal(resA.applied.inside, "thin");
  assert.equal(resA.applied.headerBottom, "medium");
  assert.ok(sheetA._ops.some((o) => o.type === "border.style" && o.value === 1 && o.idx === 12 && o.range === "$A$1:$D$4"));

  const sheetB = makeBeautifySheet(SAMPLE);
  const resB = await loadTools(sheetB).get("et_beautify_range").handler({ preset: "grid", gridLines: false });
  assert.equal(resB.applied.outline, "thin");
  assert.equal(resB.applied.inside, undefined);
  const drawnB = sheetB._ops.filter((o) => o.type === "border.style" && o.value === 1);
  assert.deepEqual(Array.from(drawnB.map((o) => o.idx)).sort((a, b) => a - b), [7, 8, 9, 10]);
  assert.match(resB.summary, /网格（grid）/);
});

test("dryRun：只返回计划与摘要，不产生任何 COM 写操作", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({ dryRun: true, layout: "wide", preset: "stripe" });
  assert.equal(res.dryRun, true);
  assert.equal(res.plan.layout, "wide");
  assert.equal(res.plan.preset, "stripe");
  assert.equal(res.plan.headerRows, 1);
  assert.deepEqual(Array.from(res.plan.columns.map((c) => c.width)), [10, 10, 10, 40]);
  assert.match(res.summary, /隔行底纹（1 行）/);
  assert.equal(sheet._ops.length, 0);
});

test("headerRows=0 不做表头操作；autoFitColumns/autoFitRows 可单独开关", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({ headerRows: 0 });
  assert.equal(res.headerRows, 0);
  assert.equal(sheet._ops.filter((o) => o.type === "font.bold").length, 0);
  assert.equal(sheet._ops.filter((o) => o.type === "interior.color").length, 0);
  assert.equal(sheet._ops.filter((o) => o.type === "row.height").length, 0);
  assert.equal(res.applied.headerBottom, undefined);
  assert.equal(res.applied.outline, "thin");
  // 无表头时正文按全部 4 行分类：序号列数字右对齐、姓名列居中、得分右对齐、备注左对齐
  const bodyAlign = sheet._ops.filter((o) => o.type === "halign");
  assert.deepEqual(Array.from(bodyAlign.map((o) => [o.range, o.value])), [["$A$1:$A$4", -4152], ["$B$1:$B$4", -4108], ["$C$1:$C$4", -4152], ["$D$1:$D$4", -4131]]);

  const sheet2 = makeBeautifySheet(SAMPLE);
  const res2 = await loadTools(sheet2).get("et_beautify_range").handler({ autoFitColumns: false, autoFitRows: true });
  assert.equal(sheet2._ops.filter((o) => o.type === "column.width").length, 0);
  assert.equal(res2.applied.columnWidths, undefined);
  assert.equal(res2.applied.autoFitRows, true);
  assert.ok(sheet2._ops.some((o) => o.type === "rows.autofit"));
});

test("headerFill/stripeFill 覆盖：none 取消填充，自定义色生效", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  await tool.handler({ headerFill: "none" });
  assert.equal(sheet._ops.filter((o) => o.type === "interior.color").length, 0);

  const sheet2 = makeBeautifySheet(SAMPLE);
  await loadTools(sheet2).get("et_beautify_range").handler({ headerFill: "#FFEEDD", stripeFill: "#DDEEFF" });
  const fills = sheet2._ops.filter((o) => o.type === "interior.color");
  assert.deepEqual(Array.from(fills.map((o) => [o.range, o.value])), [["$A$1:$D$1", 0xddeeff], ["$A$3:$D$3", 0xffeedd]]);
});

test("range 偏移（B2:E5）：表头/列宽/底纹都按区域左上角偏移", async () => {
  // 第 1 行、第 1 列留空，SAMPLE 放在 B2:E5
  const grid = [new Array(5).fill(null), ...SAMPLE.map((row) => [null, ...row])];
  const sheet = makeBeautifySheet(grid);
  const tool = loadTools(sheet).get("et_beautify_range");
  const res = await tool.handler({ range: "B2:E5", preset: "stripe" });
  assert.equal(res.range, "$B$2:$E$5");
  assert.equal(res.headerRows, 1);
  assert.ok(sheet._ops.some((o) => o.type === "interior.color" && o.range === "$B$2:$E$2" && o.value === 0xaa5b2c));
  // 隔行底纹：范围内第 3 行 = 工作表第 4 行
  assert.ok(sheet._ops.some((o) => o.type === "interior.color" && o.range === "$B$4:$E$4" && o.value === 0xfaf3ee));
  const widths = sheet._ops.filter((o) => o.type === "column.width");
  assert.deepEqual(Array.from(widths.map((o) => [o.col, o.value])), [[2, 8], [3, 8], [4, 8], [5, 32]]);
  assert.ok(sheet._ops.some((o) => o.type === "row.height" && o.row === 2 && o.value === 22));
  const bodyAlign = sheet._ops.filter((o) => o.type === "halign" && o.range !== "$B$2:$E$2");
  assert.deepEqual(Array.from(bodyAlign.map((o) => [o.range, o.value])), [["$B$3:$B$5", -4108], ["$C$3:$C$5", -4108], ["$D$3:$D$5", -4152], ["$E$3:$E$5", -4131]]);
});

test("参数错误与超大区域：内核/守卫抛错，不改文档", async () => {
  const sheet = makeBeautifySheet(SAMPLE);
  const tool = loadTools(sheet).get("et_beautify_range");
  await assert.rejects(() => tool.handler({ layout: "huge" }), /未知 layout：huge/);
  await assert.rejects(() => tool.handler({ preset: "x" }), /未知 preset：x/);
  await assert.rejects(() => tool.handler({ headerFill: "zzz" }), /颜色格式错误/);
  await assert.rejects(() => tool.handler({ bodyAlign: "justify" }), /bodyAlign 无效/);
  await assert.rejects(() => tool.handler({ headerRows: "abc" }), /headerRows 无效/);
  assert.equal(sheet._ops.length, 0, "校验失败前不应改文档");

  const huge = makeBeautifySheet(SAMPLE, { rowCount: 1000, colCount: 300 });
  const hugeTool = loadTools(huge).get("et_beautify_range");
  await assert.rejects(() => hugeTool.handler({}), /区域过大（1000 行 × 300 列）/);
  assert.equal(huge._ops.length, 0);
});
