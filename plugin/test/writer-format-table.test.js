const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const kernelCode = fs.readFileSync(path.join(__dirname, "../js/table-style.js"), "utf8");
const beautifyCode = fs.readFileSync(path.join(__dirname, "../js/table-beautify.js"), "utf8");
const toolsCode = fs.readFileSync(path.join(__dirname, "../js/tools/writer.js"), "utf8");

const SAMPLE = [
  ["序号", "姓名", "得分", "备注"],
  ["1", "张三", "95.5", "表现很好，值得表扬，继续努力保持下去"],
  ["2", "李四", "88", "进步明显，希望再接再厉取得更好的成绩"],
  ["3", "王五", "92", "稳定发挥"]
];

// 模拟 WPS/Word COM 风格的 Table 对象：只实现 wps_format_table 用到的属性/方法，并记录状态供断言。
function createTable(initialRows, options = {}) {
  const rows = initialRows.map((r) => r.slice());
  const colCount = Math.max(...rows.map((r) => r.length));
  const cells = rows.map((r) => {
    const arr = [];
    for (let c = 0; c < colCount; c += 1) {
      arr.push({ text: r[c] ?? "", align: null, valign: null, shading: { Texture: 0, BackgroundPatternColor: null } });
    }
    return arr;
  });
  const newRowState = () => ({
    headingFormat: 0,
    allowBreak: null,
    shading: { Texture: 0, BackgroundPatternColor: null },
    font: { Bold: null, Name: null, Size: null },
    pf: { Alignment: null, KeepWithNext: null }
  });
  const rowStates = rows.map(newRowState);
  const borderStore = {};
  const columnPrefs = {};
  const log = [];
  let style = -111;
  let rowsAlignment = null;
  const autofit = [];

  function store(key) {
    if (!borderStore[key]) {
      borderStore[key] = {};
      for (const idx of [-1, -2, -3, -4, -5, -6]) borderStore[key][idx] = { LineStyle: 1, LineWidth: 4, Color: 0 };
    }
    return borderStore[key];
  }
  function bordersObject(key) {
    const s = store(key);
    return {
      Item(idx) { return options.noBorderItems && key === "table" ? null : s[idx]; },
      get OutsideLineStyle() { return s[-1].LineStyle; },
      set OutsideLineStyle(v) { for (const i of [-1, -2, -3, -4]) s[i].LineStyle = v; },
      set OutsideLineWidth(v) { for (const i of [-1, -2, -3, -4]) s[i].LineWidth = v; },
      set OutsideColor(v) { for (const i of [-1, -2, -3, -4]) s[i].Color = v; },
      set InsideLineStyle(v) { for (const i of [-5, -6]) s[i].LineStyle = v; },
      set InsideLineWidth(v) { for (const i of [-5, -6]) s[i].LineWidth = v; },
      set InsideColor(v) { for (const i of [-5, -6]) s[i].Color = v; }
    };
  }
  function cellObject(r, c) {
    const cell = cells[r - 1][c - 1];
    return {
      get Range() {
        return {
          get Text() { return cell.text + "\r\x07"; },
          get ParagraphFormat() {
            return {
              get Alignment() { return cell.align; },
              set Alignment(v) { cell.align = v; }
            };
          },
          get Font() { return { Bold: null, Name: null, Size: null }; }
        };
      },
      get VerticalAlignment() { return cell.valign; },
      set VerticalAlignment(v) { cell.valign = v; },
      get Shading() { return cell.shading; },
      get Borders() { return bordersObject(`cell:${r}:${c}`); }
    };
  }
  function rowObject(r) {
    const st = rowStates[r - 1];
    return {
      get Range() {
        return {
          Font: st.font,
          ParagraphFormat: {
            get Alignment() { return st.pf.Alignment; },
            set Alignment(v) { st.pf.Alignment = v; },
            get KeepWithNext() { return st.pf.KeepWithNext; },
            set KeepWithNext(v) { st.pf.KeepWithNext = v; }
          }
        };
      },
      get Shading() { return st.shading; },
      get HeadingFormat() { return st.headingFormat; },
      set HeadingFormat(v) { st.headingFormat = v; log.push(["headingFormat", r, v]); },
      get AllowBreakAcrossPages() { return st.allowBreak; },
      set AllowBreakAcrossPages(v) { st.allowBreak = v; log.push(["allowBreak", r, v]); },
      get Cells() { return { Count: colCount, Item: (i) => cellObject(r, i) }; },
      get Borders() { return bordersObject(`row:${r}`); },
      Delete() {
        rows.splice(r - 1, 1);
        cells.splice(r - 1, 1);
        rowStates.splice(r - 1, 1);
        log.push(["deleteRow", r]);
      }
    };
  }
  function columnObject(c) {
    if (!columnPrefs[c]) columnPrefs[c] = { PreferredWidthType: null, PreferredWidth: null };
    const st = columnPrefs[c];
    return {
      get PreferredWidthType() { return st.PreferredWidthType; },
      set PreferredWidthType(v) { st.PreferredWidthType = v; },
      get PreferredWidth() { return st.PreferredWidth; },
      set PreferredWidth(v) { st.PreferredWidth = v; log.push(["colPercent", c, v]); }
    };
  }

  const table = {
    get Style() { return style; },
    set Style(v) { style = v; log.push(["style", v]); },
    get Rows() {
      return {
        get Count() { return rows.length; },
        Item: (r) => rowObject(r),
        get Alignment() { return rowsAlignment; },
        set Alignment(v) { rowsAlignment = v; log.push(["rowsAlignment", v]); }
      };
    },
    get Columns() {
      return { get Count() { return colCount; }, Item: (c) => columnObject(c) };
    },
    get Borders() { return bordersObject("table"); },
    get Range() {
      return {
        get ParagraphFormat() { return { Alignment: null }; },
        get Rows() { return { get Count() { return rows.length; } }; }
      };
    },
    Cell(r, c) {
      if (!(r >= 1 && r <= rows.length) || !(c >= 1 && c <= colCount)) throw new Error("out of range");
      return cellObject(r, c);
    },
    AutoFitBehavior(v) { log.push(["autofit", v]); autofit.push(v); }
  };

  const peek = {
    rows: () => rows,
    cells,
    rowStates,
    columnPrefs,
    log,
    autofit,
    style: () => style,
    rowsAlignment: () => rowsAlignment,
    border: (key, idx) => store(key)[idx]
  };
  return { table, peek };
}

function loadWriterTools(table, options = {}) {
  const defs = new Map();
  const sandbox = {
    console, JSON, String, Array, Object, Set, Map, Promise, Number, Math, RegExp, Error, parseInt, setTimeout, clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.WpsAiToolRegistry = { registerTool(def) { defs.set(def.name, def); } };
  sandbox.WpsAiReadUtils = require("../js/tools/read-utils.js");
  if (options.openai) sandbox.WpsAiOpenAI = options.openai;
  vm.createContext(sandbox);
  vm.runInContext(kernelCode, sandbox, { filename: "js/table-style.js" });
  vm.runInContext(beautifyCode, sandbox, { filename: "js/table-beautify.js" });
  sandbox.WpsAiDocument = {
    async getApplication() {
      return {
        ActiveDocument: {
          Tables: {
            get Count() { return 1; },
            Item(i) { if (i !== 1) throw new Error("no table"); return table; }
          }
        },
        Selection: {}
      };
    }
  };
  vm.runInContext(toolsCode, sandbox, { filename: "tools/writer.js" });
  return { defs, sandbox };
}

test("wps_format_table 注册且参数完整", () => {
  const { table } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const def = defs.get("wps_format_table");
  assert.ok(def, "wps_format_table 应已注册");
  assert.deepEqual(def.hosts, ["wps"]);
  for (const p of ["tableIndex", "preset", "headerRows", "headerShading", "bodyAlign", "autoFit", "removeDuplicateHeader", "dryRun"]) {
    assert.ok(def.parameters.properties[p], `缺少参数 ${p}`);
  }
});

test("默认三线表：框线/表头加粗居中/标题行重复/自动对齐/表格居中/适宽", async () => {
  const { table, peek } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({ tableIndex: 1 });

  assert.equal(res.preset, "threeline");
  assert.equal(res.headerRows, 1);
  assert.equal(res.rows, 4);
  assert.equal(res.cols, 4);
  assert.ok(res.summary.includes("三线表"));

  // 表级框线：顶/底 1.5pt(12)，左/右/内线清除(LineStyle=0)
  assert.equal(peek.border("table", -1).LineStyle, 1);
  assert.equal(peek.border("table", -1).LineWidth, 12);
  assert.equal(peek.border("table", -3).LineWidth, 12);
  for (const idx of [-2, -4, -5, -6]) assert.equal(peek.border("table", idx).LineStyle, 0, `边 ${idx} 应无框线`);
  // 三线表的栏目线：表头行下边框 0.75pt(6)
  assert.equal(peek.border("row:1", -3).LineStyle, 1);
  assert.equal(peek.border("row:1", -3).LineWidth, 6);
  assert.ok(res.applied.borders.includes("headerBottom:6"));

  // 清旧样式 + 表格居中 + 自动适宽
  assert.equal(peek.style(), -106);
  assert.equal(peek.rowsAlignment(), 1);
  assert.ok(peek.autofit.includes(2));

  // 表头：加粗、标题行重复、与下段同页、旧底纹清除
  assert.equal(peek.rowStates[0].font.Bold, 1);
  assert.equal(peek.rowStates[0].headingFormat, -1);
  assert.equal(peek.rowStates[0].pf.KeepWithNext, -1);
  assert.equal(peek.rowStates[0].shading.BackgroundPatternColor, -16777216);
  // 正文行不继承标题行重复，且行不跨页断开
  assert.equal(peek.rowStates[1].headingFormat, 0);
  for (const st of peek.rowStates) assert.equal(st.allowBreak, 0);

  // 对齐：表头居中(1)；正文 序号居中(1) 姓名居中(1) 得分右(2) 备注左(0)
  for (let c = 0; c < 4; c += 1) {
    assert.equal(peek.cells[0][c].align, 1, `表头第 ${c + 1} 列应居中`);
    assert.equal(peek.cells[0][c].valign, 1);
  }
  assert.deepEqual(peek.cells[1].map((c) => c.align), [1, 1, 2, 0]);
  assert.deepEqual(peek.cells[2].map((c) => c.align), [1, 1, 2, 0]);
  assert.equal(res.applied.cellsFormatted, 16);
});

test("网格 + 2 行表头 + 底纹 + 字号 + 百分比列宽 + 表格左对齐", async () => {
  const { table, peek } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({
    tableIndex: 1,
    preset: "grid",
    headerRows: 2,
    headerShading: "#D9E2F3",
    fontSize: 10.5,
    autoFit: "percent",
    tableAlign: "left"
  });

  assert.equal(res.headerRows, 2);
  // 网格：六边全部 0.5pt(4)，不再有栏目线
  for (const idx of [-1, -2, -3, -4, -5, -6]) {
    assert.equal(peek.border("table", idx).LineStyle, 1, `边 ${idx} 应为实线`);
    assert.equal(peek.border("table", idx).LineWidth, 4);
  }
  assert.ok(!res.applied.borders.some((b) => b.startsWith("headerBottom")));

  // 两行表头：加粗 + 底纹 + 标题行重复；正文不加粗、字号统一
  const bgr = (0xF3 << 16) | (0xE2 << 8) | 0xD9;
  for (const r of [0, 1]) {
    assert.equal(peek.rowStates[r].font.Bold, 1);
    assert.equal(peek.rowStates[r].font.Size, 10.5);
    assert.equal(peek.rowStates[r].headingFormat, -1);
    assert.equal(peek.rowStates[r].shading.BackgroundPatternColor, bgr);
    assert.equal(res.applied.headerShading, "#D9E2F3");
  }
  for (const r of [2, 3]) {
    assert.equal(peek.rowStates[r].font.Bold, null);
    assert.equal(peek.rowStates[r].font.Size, 10.5);
    assert.equal(peek.rowStates[r].headingFormat, 0);
  }
  // 表格左对齐 + 固定后设百分比列宽
  assert.equal(peek.rowsAlignment(), 0);
  assert.ok(peek.autofit.includes(0));
  assert.equal(res.applied.columnPercents.length, 4);
  for (let c = 1; c <= 4; c += 1) {
    assert.equal(peek.columnPrefs[c].PreferredWidthType, 2);
    assert.equal(peek.columnPrefs[c].PreferredWidth, res.applied.columnPercents[c - 1]);
  }
  // 2 行表头后正文为 ["2","李四","88",...] / ["3","王五","92",...]：序号列只剩 2 项 → 数字列右对齐
  assert.deepEqual(peek.cells[2].map((c) => c.align), [2, 1, 2, 0]);
  assert.equal(peek.cells[1][2].align, 1, "表头行仍居中");
});

test("去重表头 + 无框线：删除重复表头行并清掉旧框线/底纹", async () => {
  const rows = [
    ["序号", "姓名", "得分"],
    [" 序号 ", "姓名", "得分"],
    ["1", "张三", "90"],
    ["2", "李四", "80"]
  ];
  const { table, peek } = createTable(rows);
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({ tableIndex: 1, removeDuplicateHeader: true, preset: "plain" });

  assert.deepEqual(res.removedRows, [2]);
  assert.equal(res.rows, 4);
  assert.equal(res.headerRows, 1);
  assert.equal(peek.rows().length, 3);
  assert.deepEqual(peek.rows()[0], ["序号", "姓名", "得分"]);
  assert.deepEqual(peek.rows()[1], ["1", "张三", "90"]);

  // 无框线：六边全部 LineStyle=0；表头旧底纹清除
  for (const idx of [-1, -2, -3, -4, -5, -6]) assert.equal(peek.border("table", idx).LineStyle, 0);
  assert.equal(peek.rowStates[0].shading.BackgroundPatternColor, -16777216);
  // 表头仍加粗居中；正文行标题行重复清零
  assert.equal(peek.rowStates[0].font.Bold, 1);
  assert.equal(peek.rowStates[0].headingFormat, -1);
  assert.equal(peek.rowStates[1].headingFormat, 0);
  // 删除后正文只剩 2 行：序号列 1,2 → 数字列右对齐；姓名短文本居中；得分右对齐
  assert.deepEqual(peek.cells[1].map((c) => c.align), [2, 1, 2]);
});

test("dryRun 只返回排版计划，不改文档", async () => {
  const { table, peek } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({ tableIndex: 1, dryRun: true, preset: "threeline" });

  assert.equal(res.dryRun, true);
  assert.equal(res.plan.preset, "threeline");
  assert.deepEqual(res.plan.colAligns, ["center", "center", "right", "left"]);
  assert.equal(res.plan.headerRows, 1);
  assert.ok(res.summary.includes("三线表"));
  assert.equal(peek.log.length, 0);
  assert.equal(peek.style(), -111);
});

test("headerRows=0 时不画栏目线、不加粗表头", async () => {
  const { table, peek } = createTable([["1", "甲"], ["2", "乙"], ["3", "丙"]]);
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({ tableIndex: 1, headerRows: 0 });

  assert.equal(res.headerRows, 0);
  assert.ok(!res.applied.borders.some((b) => b.startsWith("headerBottom")));
  assert.equal(peek.rowStates[0].font.Bold, null);
  assert.equal(peek.rowStates[0].headingFormat, 0);
  // 全部行按正文对齐：第 1 列 1,2,3 是序号 → 居中；第 2 列短文本 → 居中
  assert.deepEqual(peek.cells[0].map((c) => c.align), [1, 1]);
});

test("Borders.Item 不可用时用聚合属性兜底（粗外框网格）", async () => {
  const { table, peek } = createTable(SAMPLE, { noBorderItems: true });
  const { defs } = loadWriterTools(table);
  const res = await defs.get("wps_format_table").handler({ tableIndex: 1, preset: "grid-bold" });

  assert.deepEqual(res.applied.borders, ["aggregate"]);
  assert.equal(peek.border("table", -1).LineStyle, 1);
  assert.equal(peek.border("table", -1).LineWidth, 12);
  assert.equal(peek.border("table", -3).LineWidth, 12);
  assert.equal(peek.border("table", -5).LineStyle, 1);
  assert.equal(peek.border("table", -5).LineWidth, 4);
  assert.equal(peek.border("table", -6).LineWidth, 4);
});

test("参数校验：缺 tableIndex / 越界 / 未知 preset / 颜色非法", async () => {
  const { table } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const def = defs.get("wps_format_table");
  await assert.rejects(() => def.handler({}), /缺少 tableIndex/);
  await assert.rejects(() => def.handler({ tableIndex: 2 }), /越界/);
  await assert.rejects(() => def.handler({ tableIndex: 1, preset: "fancy" }), /未知 preset/);
  await assert.rejects(() => def.handler({ tableIndex: 1, headerShading: "red" }), /颜色格式错误/);
});

// ============ wps_beautify_table（AI 表格美化：模型推荐 + 本地执行 + 本地规则兜底） ============

const MIXED = [
  ["项目", "完成率", "负责人"],
  ["A", "90%", "张三"],
  ["B", "80%", "李四"],
  ["C", "70%", "王五"],
  ["D", "未开始", "赵六"]
];

test("wps_beautify_table 注册且参数完整", () => {
  const { table } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  const def = defs.get("wps_beautify_table");
  assert.ok(def, "wps_beautify_table 应已注册");
  assert.deepEqual(def.hosts, ["wps"]);
  for (const p of ["tableIndex", "requirement", "styleDetail", "useLlm", "dryRun"]) {
    assert.ok(def.parameters.properties[p], `缺少参数 ${p}`);
  }
});

test("wps_beautify_table：模型推荐网格样式并按其参数排版（含 colLineThreshold）", async () => {
  const { table, peek } = createTable(MIXED);
  const calls = [];
  const openai = {
    getActiveModel: () => "test-model",
    chatCompletion: async (args) => {
      calls.push(args);
      return '```json\n{"style_detail":"fullline","headerRows":1,"repeatHeading":true,"acrossPage":true,"keepNextRange":true,"alignColLine":true,"colLineThreshold":80,"removeDuplicateHeader":false,"tableIntent":"data","summary":"列少但需要网格对照"}\n```';
    }
  };
  const { defs } = loadWriterTools(table, { openai });
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1, requirement: "做成网格" });

  assert.equal(res.source, "llm");
  assert.equal(res.llmError, null);
  assert.equal(res.recommendation.style_detail, "fullline");
  assert.equal(res.recommendation.summary, "列少但需要网格对照");
  assert.ok(Array.isArray(res.recommendation.issues));
  assert.equal(res.preset, "grid");
  assert.equal(res.presetLabel, "网格");
  assert.ok(res.summary.includes("网格"));

  // 调用模型：带模型名/温度，用户要求进了 prompt
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "test-model");
  assert.equal(calls[0].temperature, 0.1);
  assert.equal(calls[0].messages.length, 2);
  assert.ok(calls[0].messages[1].content.includes("做成网格"));
  assert.ok(calls[0].messages[1].content.includes('"rowCount":5'));

  // 网格框线全部 0.5pt
  for (const idx of [-1, -2, -3, -4, -5, -6]) {
    assert.equal(peek.border("table", idx).LineStyle, 1, `边 ${idx} 应为实线`);
    assert.equal(peek.border("table", idx).LineWidth, 4);
  }
  // 标题行重复 + 行允许跨页断开
  assert.equal(peek.rowStates[0].headingFormat, -1);
  for (const st of peek.rowStates) assert.equal(st.allowBreak, -1);
  // 阈值 80：完成率列 3/4=75% 数字 → 不算数字列，按短文本居中；默认 60 才会右对齐
  assert.deepEqual(peek.cells[1].map((c) => c.align), [1, 1, 1]);
});

test("wps_beautify_table：模型失败 / 返回非法 / 无模型时回退本地规则", async () => {
  // 1) 模型调用抛错
  const { table, peek } = createTable(SAMPLE);
  const openai = {
    getActiveModel: () => "m",
    chatCompletion: async () => { throw new Error("network down"); }
  };
  const { defs } = loadWriterTools(table, { openai });
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1 });
  assert.equal(res.source, "local");
  assert.equal(res.llmError, "network down");
  assert.equal(res.recommendation.style_detail, "threeline");
  assert.equal(res.preset, "threeline");
  assert.ok(res.summary.includes("三线表"));
  assert.equal(peek.border("table", -1).LineWidth, 12);
  assert.equal(peek.rowStates[0].font.Bold, 1);

  // 2) 模型返回无法识别的样式 → invalid_response → 本地兜底
  const { table: t2, peek: p2 } = createTable(SAMPLE);
  const openai2 = { getActiveModel: () => "m", chatCompletion: async () => "我觉得还行" };
  const { defs: d2 } = loadWriterTools(t2, { openai: openai2 });
  const res2 = await d2.get("wps_beautify_table").handler({ tableIndex: 1 });
  assert.equal(res2.source, "local");
  assert.equal(res2.llmError, "invalid_response");
  assert.equal(res2.preset, "threeline");
  assert.equal(p2.rowStates[0].font.Bold, 1);

  // 3) 没有 WpsAiOpenAI → llm_unavailable → 本地兜底
  const { table: t3 } = createTable(SAMPLE);
  const { defs: d3 } = loadWriterTools(t3);
  const res3 = await d3.get("wps_beautify_table").handler({ tableIndex: 1 });
  assert.equal(res3.source, "local");
  assert.equal(res3.llmError, "llm_unavailable");
  assert.equal(res3.preset, "threeline");
});

test("wps_beautify_table：useLlm=false 只走本地规则（阈值 60）；styleDetail 强制样式", async () => {
  const { table, peek } = createTable(MIXED);
  let called = 0;
  const openai = { getActiveModel: () => "m", chatCompletion: async () => { called += 1; return "{}"; } };
  const { defs } = loadWriterTools(table, { openai });
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1, useLlm: false });
  assert.equal(called, 0);
  assert.equal(res.source, "local");
  assert.equal(res.llmError, null);
  assert.equal(res.preset, "threeline");
  // 本地默认阈值 60%：完成率列 75% 数字 → 右对齐
  assert.deepEqual(peek.cells[1].map((c) => c.align), [1, 2, 1]);

  // 强制粗外框网格（即使模型推荐三线表）
  const { table: t2, peek: p2 } = createTable(SAMPLE);
  const openai2 = { getActiveModel: () => "m", chatCompletion: async () => '{"style_detail":"threeline"}' };
  const { defs: d2 } = loadWriterTools(t2, { openai: openai2 });
  const res2 = await d2.get("wps_beautify_table").handler({ tableIndex: 1, styleDetail: "thickborder" });
  assert.equal(res2.recommendation.style_detail, "thickborder");
  assert.equal(res2.recommendation.style_label, "粗外框网格");
  assert.equal(res2.preset, "grid-bold");
  assert.equal(p2.border("table", -1).LineWidth, 12);
  assert.equal(p2.border("table", -5).LineWidth, 4);

  await assert.rejects(() => d2.get("wps_beautify_table").handler({ tableIndex: 1, styleDetail: "fancy" }), /styleDetail 无效/);
  await assert.rejects(() => d2.get("wps_beautify_table").handler({}), /缺少 tableIndex/);
  await assert.rejects(() => d2.get("wps_beautify_table").handler({ tableIndex: 3 }), /越界/);
});

test("wps_beautify_table：dryRun 只返回推荐与计划，不改文档", async () => {
  const { table, peek } = createTable(MIXED);
  const openai = {
    getActiveModel: () => "m",
    chatCompletion: async () => '{"style_detail":"fullline","headerRows":1,"colLineThreshold":80}'
  };
  const { defs } = loadWriterTools(table, { openai });
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1, dryRun: true });
  assert.equal(res.dryRun, true);
  assert.equal(res.source, "llm");
  assert.equal(res.plan.preset, "grid");
  assert.deepEqual(res.plan.colAligns, ["center", "center", "center"]);
  assert.ok(res.summary.includes("网格"));
  assert.equal(peek.log.length, 0);
  assert.equal(peek.style(), -111);
});

test("wps_beautify_table：空表格跳过不调用模型、不改文档", async () => {
  const { table, peek } = createTable([["", ""], ["", ""]]);
  let called = 0;
  const openai = { getActiveModel: () => "m", chatCompletion: async () => { called += 1; return "{}"; } };
  const { defs } = loadWriterTools(table, { openai });
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1 });
  assert.equal(res.skipped, true);
  assert.equal(res.reason, "empty_table");
  assert.equal(res.source, "local");
  assert.equal(called, 0);
  assert.equal(res.recommendation.style_detail, "noformat");
  assert.equal(peek.log.length, 0);
});

test("wps_beautify_table：已是三线表的表格本地检测识别并保持", async () => {
  const { table, peek } = createTable(SAMPLE);
  const { defs } = loadWriterTools(table);
  await defs.get("wps_format_table").handler({ tableIndex: 1, preset: "threeline" });
  const before = peek.log.length;
  const res = await defs.get("wps_beautify_table").handler({ tableIndex: 1, useLlm: false });
  assert.equal(res.source, "local");
  assert.equal(res.recommendation.style_detail, "threeline");
  assert.ok(res.recommendation.issues.some((i) => i.code === "already_threeline"));
  assert.ok(!res.recommendation.issues.some((i) => i.code === "threeline_recommended"));
  assert.equal(res.preset, "threeline");
  assert.ok(peek.log.length > before, "应重新应用三线表排版");
  assert.equal(peek.border("table", -1).LineWidth, 12);
  assert.equal(peek.rowStates[0].headingFormat, -1);
});
