const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSheetBeautify() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/table-style.js"), "utf8"), sandbox, { filename: "js/table-style.js" });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/sheet-beautify.js"), "utf8"), sandbox, { filename: "js/sheet-beautify.js" });
  return { K: sandbox.WpsAiTableStyle, S: sandbox.WpsAiSheetBeautify };
}

// 4 列：序号(index) / 姓名(short_text) / 得分(number) / 备注(long_text，最长 36 视觉单位)
const SAMPLE = [
  ["序号", "姓名", "得分", "备注"],
  ["1", "张三", "95.5", "表现很好，值得表扬，继续努力保持下去"],
  ["2", "李四", "88", "进步明显，希望再接再厉取得更好的成绩"],
  ["3", "王五", "92", "稳定发挥"]
];

test("toTextMatrix：数字去浮点尾差、空值、布尔、日期、整数保持原样", () => {
  const { S } = loadSheetBeautify();
  const out = S.toTextMatrix([[1, 0.30000000000000004, null, true, new Date(2026, 0, 2), "x", 123456789012345]]);
  assert.deepEqual(Array.from(out[0]), ["1", "0.3", "", "TRUE", "2026-01-02", "x", "123456789012345"]);
  assert.deepEqual(Array.from(S.toTextMatrix([[undefined, false]])[0]), ["", "FALSE"]);
});

test("normalizeLayout / normalizePreset：中文与别名都能归一", () => {
  const { S } = loadSheetBeautify();
  assert.equal(S.normalizeLayout("compact"), "compact");
  assert.equal(S.normalizeLayout("紧凑"), "compact");
  assert.equal(S.normalizeLayout("tight"), "compact");
  assert.equal(S.normalizeLayout("middle"), "middle");
  assert.equal(S.normalizeLayout("适中"), "middle");
  assert.equal(S.normalizeLayout("adapt"), "middle");
  assert.equal(S.normalizeLayout("wide"), "wide");
  assert.equal(S.normalizeLayout("loose"), "wide");
  assert.equal(S.normalizeLayout("宽松"), "wide");
  assert.equal(S.normalizeLayout("screen"), "screen");
  assert.equal(S.normalizeLayout("fitScreen"), "screen");
  assert.equal(S.normalizeLayout("fit_screen"), "screen");
  assert.equal(S.normalizeLayout("适屏"), "screen");
  assert.equal(S.normalizeLayout("huge"), null);
  assert.equal(S.normalizeLayout(null), null);

  assert.equal(S.normalizePreset("grid"), "grid");
  assert.equal(S.normalizePreset("网格"), "grid");
  assert.equal(S.normalizePreset("stripe"), "stripe");
  assert.equal(S.normalizePreset("隔行底纹"), "stripe");
  assert.equal(S.normalizePreset("zebra"), "stripe");
  assert.equal(S.normalizePreset("plain"), "plain");
  assert.equal(S.normalizePreset("简约"), "plain");
  assert.equal(S.normalizePreset("zzz"), null);
});

test("默认计划：grid + middle，表头 1 行、按列内容对齐、列宽 8/8/8/32、长文本列换行", () => {
  const { S } = loadSheetBeautify();
  const plan = S.buildPlan({ values: SAMPLE });
  assert.equal(plan.layout, "middle");
  assert.equal(plan.layoutLabel, "适中");
  assert.equal(plan.preset, "grid");
  assert.equal(plan.presetLabel, "网格");
  assert.equal(plan.rowCount, 4);
  assert.equal(plan.colCount, 4);
  assert.equal(plan.headerRows, 1);

  assert.deepEqual(Array.from(plan.colAligns), ["center", "center", "right", "left"]);
  assert.deepEqual(plan.columns.map((c) => c.kind), ["index", "short_text", "number", "long_text"]);
  assert.deepEqual(plan.columns.map((c) => c.index), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(plan.columns.map((c) => c.width)), [8, 8, 8, 32]);
  assert.deepEqual(Array.from(plan.wrapCols), [4]);

  assert.equal(plan.header.bold, true);
  assert.equal(plan.header.align, "center");
  assert.equal(plan.header.fill, 0xAA5B2C); // #2C5BAA → BGR
  assert.equal(plan.header.fillHex, "#2C5BAA");
  assert.equal(plan.header.color, 0xffffff);
  assert.equal(plan.header.colorHex, "#FFFFFF");
  assert.equal(plan.header.fontSize, 11);
  assert.equal(plan.header.rowHeight, 22);
  assert.equal(plan.header.wrap, true);

  assert.equal(plan.body.fontSize, 10.5);
  assert.deepEqual(Array.from(plan.body.stripeRows), []);
  assert.equal(plan.body.stripeFill, null);

  assert.equal(plan.gridLines, true);
  assert.deepEqual(Object.assign({}, plan.borders), { outline: "thin", inside: "thin", headerBottom: null });
  assert.equal(plan.autoFitColumns, true);
  assert.equal(plan.autoFitRows, false);
  assert.equal(plan.screenWidthChars, null);
});

test("四档布局：compact / wide 的列宽、字号、行高、换行差异", () => {
  const { S } = loadSheetBeautify();
  const compact = S.buildPlan({ values: SAMPLE, layout: "compact" });
  assert.equal(compact.layoutLabel, "紧凑");
  assert.deepEqual(Array.from(compact.columns.map((c) => c.width)), [5, 5, 5, 22]);
  assert.deepEqual(Array.from(compact.wrapCols), []);
  assert.equal(compact.header.wrap, false);
  assert.equal(compact.header.fontSize, 10);
  assert.equal(compact.header.rowHeight, 18);
  assert.equal(compact.body.fontSize, 10);

  const wide = S.buildPlan({ values: SAMPLE, layout: "wide" });
  assert.equal(wide.layoutLabel, "宽松");
  assert.deepEqual(Array.from(wide.columns.map((c) => c.width)), [10, 10, 10, 40]);
  assert.deepEqual(Array.from(wide.wrapCols), [4]);
  assert.equal(wide.header.fontSize, 11);
  assert.equal(wide.header.rowHeight, 26);
  assert.equal(wide.body.fontSize, 11);
});

test("screen 适屏：默认目标总宽 100，列宽按比例放大并封顶；autoFitRows 默认开", () => {
  const { S } = loadSheetBeautify();
  const plan = S.buildPlan({ values: SAMPLE, layout: "screen" });
  assert.equal(plan.layout, "screen");
  assert.equal(plan.layoutLabel, "适屏");
  assert.equal(plan.screenWidthChars, 100);
  // screen 档 colMin=6：base [6,6,6,38] 总 56 ≤ 100 → 按比例放大（最多 2 倍），长列封顶 40
  assert.deepEqual(Array.from(plan.columns.map((c) => c.width)), [10.7, 10.7, 10.7, 40]);
  assert.equal(plan.autoFitRows, true);
  assert.equal(plan.header.rowHeight, 22);
});

test("screen 适屏：目标总宽不足时按比例压缩，总宽收敛到目标附近且单列不低于 4", () => {
  const { S } = loadSheetBeautify();
  const plan = S.buildPlan({ values: SAMPLE, layout: "screen", screenWidthChars: 24 });
  const widths = plan.columns.map((c) => c.width);
  assert.equal(plan.screenWidthChars, 40, "目标总宽收敛到下限 40"); // 24 < 40 → 40
  // 目标 40：base [8,8,8,32] 总 56 → 压缩
  const sum = widths.reduce((s, w) => s + w, 0);
  assert.ok(widths.every((w) => w >= 4), "单列不低于 4");
  assert.ok(sum <= 40.5, `总宽 ${sum} 应 ≤ 目标 40.5`);
  // 直接测 fitWidths 的压缩分支
  const fitted = S.fitWidths([8, 8, 8, 32], 24, 40);
  assert.ok(fitted.every((w) => w >= 4));
  assert.ok(fitted.reduce((s, w) => s + w, 0) <= 24.5);
  // 未超目标：最多放大 2 倍
  assert.deepEqual(Array.from(S.fitWidths([10, 10, 10], 30, 40)), [10, 10, 10]);
  assert.deepEqual(Array.from(S.fitWidths([10, 10], 100, 40)), [20, 20]);
  // 超过目标：等比缩小
  assert.deepEqual(Array.from(S.fitWidths([50, 50], 60, 40)), [30, 30]);
});

test("预设 stripe：隔行底纹落在第 3 行（范围内行号），长表偶数数据行依次类推", () => {
  const { S } = loadSheetBeautify();
  const plan = S.buildPlan({ values: SAMPLE, preset: "stripe" });
  assert.equal(plan.presetLabel, "隔行底纹");
  assert.equal(plan.body.stripeFill, 0xfaf3ee); // #EEF3FA → BGR
  assert.equal(plan.body.stripeFillHex, "#EEF3FA");
  assert.deepEqual(Array.from(plan.body.stripeRows), [3]);
  assert.equal(plan.gridLines, true);
  assert.deepEqual(Object.assign({}, plan.borders), { outline: "thin", inside: "thin", headerBottom: null });

  // 6 行（表头 1 行 + 5 数据行）→ 隔行底纹 3、5
  const rows = [SAMPLE[0]].concat(SAMPLE.slice(1), [["4", "赵六", "90", "不错"], ["5", "孙七", "85", "良好"]]);
  assert.deepEqual(Array.from(S.buildPlan({ values: rows, preset: "stripe" }).body.stripeRows), [3, 5]);
  // 表头 2 行 + 4 行数据（范围第 3-6 行）→ 隔行底纹 4、6
  assert.deepEqual(Array.from(S.buildPlan({ values: rows, preset: "stripe", headerRows: 2 }).body.stripeRows), [4, 6]);
  // stripeFill 传 none 取消
  assert.deepEqual(Array.from(S.buildPlan({ values: SAMPLE, preset: "stripe", stripeFill: "none" }).body.stripeRows), []);
  // grid 预设下显式指定 stripeFill 也会生效
  assert.equal(S.buildPlan({ values: SAMPLE, stripeFill: "#DDEEFF" }).body.stripeFillHex, "#DDEEFF");
});

test("预设 plain 简约：无网格线、浅色表头、仅表头下边线 medium", () => {
  const { S } = loadSheetBeautify();
  const plan = S.buildPlan({ values: SAMPLE, preset: "plain" });
  assert.equal(plan.presetLabel, "简约");
  assert.equal(plan.gridLines, false);
  assert.deepEqual(Object.assign({}, plan.borders), { outline: null, inside: null, headerBottom: "medium" });
  assert.equal(plan.header.fill, 0xf1e6dc); // #DCE6F1 → BGR
  assert.equal(plan.header.fillHex, "#DCE6F1");
  assert.equal(plan.header.color, 0x64381f); // #1F3864 → BGR
  assert.equal(plan.header.colorHex, "#1F3864");
  assert.equal(plan.body.stripeFill, null);
});

test("gridLines 开关：显式传入覆盖预设", () => {
  const { S } = loadSheetBeautify();
  const plainGrid = S.buildPlan({ values: SAMPLE, preset: "plain", gridLines: true });
  assert.equal(plainGrid.gridLines, true);
  assert.deepEqual(Object.assign({}, plainGrid.borders), { outline: "thin", inside: "thin", headerBottom: "medium" });

  const gridNoLines = S.buildPlan({ values: SAMPLE, preset: "grid", gridLines: false });
  assert.equal(gridNoLines.gridLines, false);
  assert.deepEqual(Object.assign({}, gridNoLines.borders), { outline: "thin", inside: null, headerBottom: null });
});

test("headerRows / bodyAlign / 颜色覆盖 / headerBold 选项", () => {
  const { S } = loadSheetBeautify();
  const noHeader = S.buildPlan({ values: SAMPLE, headerRows: 0 });
  assert.equal(noHeader.headerRows, 0);
  assert.equal(noHeader.borders.headerBottom, null);
  assert.deepEqual(Array.from(noHeader.colAligns), ["right", "center", "right", "left"]);

  const twoHeader = S.buildPlan({ values: SAMPLE, headerRows: 2, preset: "stripe" });
  assert.equal(twoHeader.headerRows, 2);
  assert.deepEqual(Array.from(twoHeader.body.stripeRows), [4]);

  const clamped = S.buildPlan({ values: SAMPLE, headerRows: 99 });
  assert.equal(clamped.headerRows, 4);

  const centered = S.buildPlan({ values: SAMPLE, bodyAlign: "center" });
  assert.deepEqual(Array.from(centered.colAligns), ["center", "center", "center", "center"]);
  assert.equal(centered.body.align, "center");

  const noBold = S.buildPlan({ values: SAMPLE, headerBold: false });
  assert.equal(noBold.header.bold, false);

  const noFill = S.buildPlan({ values: SAMPLE, headerFill: "none" });
  assert.equal(noFill.header.fill, null);
  assert.equal(noFill.header.fillHex, null);
  const customFill = S.buildPlan({ values: SAMPLE, headerFill: "#FFEEDD" });
  assert.equal(customFill.header.fillHex, "#FFEEDD");
  assert.equal(customFill.header.fill, 0xddeeff); // #FFEEDD → BGR

  const noStripe = S.buildPlan({ values: SAMPLE, preset: "stripe", stripeFill: "none" });
  assert.equal(noStripe.body.stripeFill, null);
  assert.deepEqual(Array.from(noStripe.body.stripeRows), []);
});

test("参数校验：未知 layout/preset、非法 bodyAlign/headerRows/颜色、空表都抛错", () => {
  const { S } = loadSheetBeautify();
  assert.throws(() => S.buildPlan({ values: SAMPLE, layout: "huge" }), /未知 layout：huge/);
  assert.throws(() => S.buildPlan({ values: SAMPLE, preset: "x" }), /未知 preset：x/);
  assert.throws(() => S.buildPlan({ values: SAMPLE, bodyAlign: "justify" }), /bodyAlign 无效：justify/);
  assert.throws(() => S.buildPlan({ values: SAMPLE, headerRows: "abc" }), /headerRows 无效：abc/);
  assert.throws(() => S.buildPlan({ values: SAMPLE, headerFill: "zzz" }), /颜色格式错误/);
  assert.throws(() => S.buildPlan({ values: [] }), /表格为空/);
  assert.throws(() => S.buildPlan({}), /表格为空/);
});

test("summary：档位/样式/表头/对齐/列宽/换行/底纹/网格线/行高自适应", () => {
  const { S } = loadSheetBeautify();
  const grid = S.summary(S.buildPlan({ values: SAMPLE }));
  assert.match(grid, /网格（grid）/);
  assert.match(grid, /适中（middle）/);
  assert.match(grid, /表头 1 行、加粗、填充 #2C5BAA、11pt/);
  assert.match(grid, /正文对齐 1列居中 \/ 2列居中 \/ 3列右 \/ 4列左/);
  assert.match(grid, /列宽 8\/8\/8\/32/);
  assert.match(grid, /第 4 列自动换行/);
  assert.match(grid, /网格线/);

  const plain = S.summary(S.buildPlan({ values: SAMPLE, preset: "plain", layout: "compact" }));
  assert.match(plain, /简约（plain）/);
  assert.match(plain, /紧凑（compact）/);
  assert.match(plain, /仅表头下边线/);
  assert.doesNotMatch(plain, /网格线/);
  assert.doesNotMatch(plain, /自动换行/);

  const screen = S.summary(S.buildPlan({ values: SAMPLE, layout: "screen", preset: "stripe" }));
  assert.match(screen, /隔行底纹（1 行）/);
  assert.match(screen, /行高自适应/);

  const noHeader = S.summary(S.buildPlan({ values: SAMPLE, headerRows: 0 }));
  assert.match(noHeader, /无表头/);
});

test("接线：main.js 加载顺序、history / todo-completion / registry / quick-actions", () => {
  const root = path.join(__dirname, "..");
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  const iStyle = main.indexOf('"js/table-style.js"');
  const iSheet = main.indexOf('"js/sheet-beautify.js"');
  const iTools = main.indexOf('"js/tools/spreadsheet.js"');
  assert.ok(iStyle >= 0 && iSheet > iStyle && iTools > iSheet, "sheet-beautify.js 应在 table-style.js 之后、tools/spreadsheet.js 之前加载");

  const history = fs.readFileSync(path.join(root, "js/history.js"), "utf8");
  assert.match(history, /et_beautify_range:\s*"智能美化表格"/);

  const todo = fs.readFileSync(path.join(root, "js/chat/todo-completion.js"), "utf8");
  assert.ok(todo.includes('"et_beautify_range"'), "todo-completion WRITE_TOOLS 应含 et_beautify_range");

  const registry = fs.readFileSync(path.join(root, "js/tools/registry.js"), "utf8");
  assert.match(registry, /CORE_TOOLS = new Set\(\[[\s\S]*?"et_beautify_range"[\s\S]*?\]\)/);

  const qa = fs.readFileSync(path.join(root, "js/quick-actions.js"), "utf8");
  assert.match(qa, /key: "beautify"[\s\S]*?prompt: "[^"]*et_beautify_range[^"]*"/);
  assert.match(qa, /et_beautify_range[\s\S]*?compact[\s\S]*?middle[\s\S]*?wide[\s\S]*?screen/);
  assert.doesNotMatch(qa, /用 et_format_range 把第一行设置为加粗/);

  const spreadsheet = fs.readFileSync(path.join(root, "js/tools/spreadsheet.js"), "utf8");
  assert.match(spreadsheet, /name: "et_beautify_range"/);
  assert.match(spreadsheet, /name: "et_beautify_range"[\s\S]*?enum: \["compact", "middle", "wide", "screen"\][\s\S]*?enum: \["grid", "stripe", "plain"\]/);
});
