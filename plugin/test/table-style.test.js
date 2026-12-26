const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadKernel() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/table-style.js"), "utf8"), sandbox, { filename: "js/table-style.js" });
  return sandbox.WpsAiTableStyle;
}

const SAMPLE = [
  ["序号", "姓名", "得分", "备注"],
  ["1", "张三", "95.5", "表现很好，值得表扬，继续努力保持下去"],
  ["2", "李四", "88", "进步明显，希望再接再厉取得更好的成绩"],
  ["3", "王五", "92", "稳定发挥"]
];

test("预设：三线表/网格/粗外框/无框线 的框线规格", () => {
  const K = loadKernel();
  const three = K.buildPlan({ rows: SAMPLE, preset: "threeline" });
  assert.equal(three.presetLabel, "三线表");
  assert.equal(three.borders.top.lineWidth, 12);
  assert.equal(three.borders.bottom.lineWidth, 12);
  assert.equal(three.borders.left, null);
  assert.equal(three.borders.right, null);
  assert.equal(three.borders.insideH, null);
  assert.equal(three.borders.insideV, null);
  assert.equal(three.headerBottom.lineWidth, 6);

  const grid = K.buildPlan({ rows: SAMPLE, preset: "grid" });
  for (const e of ["top", "left", "bottom", "right", "insideH", "insideV"]) {
    assert.equal(grid.borders[e].lineWidth, 4, `${e} 应为 0.5pt`);
  }
  assert.equal(grid.headerBottom, null);

  const bold = K.buildPlan({ rows: SAMPLE, preset: "grid-bold" });
  for (const e of ["top", "left", "bottom", "right"]) assert.equal(bold.borders[e].lineWidth, 12);
  for (const e of ["insideH", "insideV"]) assert.equal(bold.borders[e].lineWidth, 4);

  const plain = K.buildPlan({ rows: SAMPLE, preset: "plain" });
  for (const e of ["top", "left", "bottom", "right", "insideH", "insideV"]) assert.equal(plain.borders[e], null);
  assert.equal(plain.headerBottom, null);

  assert.throws(() => K.buildPlan({ rows: SAMPLE, preset: "fancy" }), /未知 preset/);
  assert.throws(() => K.buildPlan({ rows: [], preset: "threeline" }), /表格为空/);
});

test("表头自动检测：常规表→1，纯数字首行→0，长文本键值对→0，可显式覆盖", () => {
  const K = loadKernel();
  assert.equal(K.detectHeaderRows(SAMPLE), 1);
  assert.equal(K.detectHeaderRows([["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]]), 0);
  const longKV = [
    ["这是一个很长很长的字段名称说明", "这是对应的很长很长的字段内容说明"],
    ["另一个同样很长的字段名称说明", "对应的内容同样也是很长的一段说明文字"]
  ];
  assert.equal(K.detectHeaderRows(longKV), 0);
  assert.equal(K.buildPlan({ rows: SAMPLE, headerRows: 0 }).headerRows, 0);
  assert.equal(K.buildPlan({ rows: SAMPLE, headerRows: 2 }).headerRows, 2);
  // 单行表默认当表头
  assert.equal(K.detectHeaderRows([["项目", "数值", "备注"]]), 1);
  // 首行含句末标点 → 不当表头
  assert.equal(K.detectHeaderRows([["这是一句完整的话。", "第二句话。"], ["1", "2"]]), 0);
});

test("列类型与自动对齐：序号居中、数字右、短文本居中、长文本左、日期居中", () => {
  const K = loadKernel();
  assert.equal(K.classifyColumn(["1", "2", "3", "4"]).kind, "index");
  assert.equal(K.classifyColumn(["1", "2", "3", "4"]).align, "center");
  assert.equal(K.classifyColumn(["95.5", "88", "92"]).kind, "number");
  assert.equal(K.classifyColumn(["95.5", "88", "92"]).align, "right");
  assert.equal(K.classifyColumn(["是", "否", "是"]).kind, "short_text");
  assert.equal(K.classifyColumn(["是", "否", "是"]).align, "center");
  assert.equal(K.classifyColumn(["表现很好，值得表扬，继续努力保持下去", "进步明显，希望再接再厉取得更好的成绩"]).kind, "long_text");
  assert.equal(K.classifyColumn(["表现很好，值得表扬，继续努力保持下去"]).align, "left");
  assert.equal(K.classifyColumn(["2024-01-01", "2024/2/3"]).kind, "date");
  assert.equal(K.classifyColumn(["2024-01-01", "2024/2/3"]).align, "center");
  assert.equal(K.classifyColumn(["3/5", "3月5日"]).kind, "date");
  // 小数（M.D 形态）不能被当成日期：1.5 / 95.5 / 12.34 都应判为数字列（右对齐）
  assert.equal(K.classifyColumn(["1.5", "2.25", "12.34"]).kind, "number");
  assert.equal(K.classifyColumn(["1.5", "2.25", "12.34"]).align, "right");
  assert.equal(K.classifyColumn(["95.5"]).kind, "number");
  assert.equal(K.classifyColumn(["", "—", "-"]).kind, "empty");
  assert.equal(K.classifyColumn(["1,234.5", "￥2,000", "12%"]).kind, "number");

  const plan = K.buildPlan({ rows: SAMPLE, preset: "threeline" });
  assert.deepEqual(plan.colAligns, ["center", "center", "right", "left"]);
  assert.deepEqual(plan.columns.map((c) => c.kind), ["index", "short_text", "number", "long_text"]);
  // bodyAlign 显式覆盖
  assert.deepEqual(K.buildPlan({ rows: SAMPLE, bodyAlign: "left" }).colAligns, ["left", "left", "left", "left"]);
  // colAlignments 逐列覆盖
  assert.deepEqual(K.buildPlan({ rows: SAMPLE, colAlignments: ["left", null, "center", null] }).colAligns, ["left", "center", "center", "left"]);
  assert.throws(() => K.buildPlan({ rows: SAMPLE, bodyAlign: "justify" }), /bodyAlign 无效/);
  assert.throws(() => K.buildPlan({ rows: SAMPLE, verticalAlign: "middle" }), /verticalAlign 无效/);
});

test("colLineThreshold：数字列判定阈值可调（默认 60%，收敛到 30-95）", () => {
  const K = loadKernel();
  // 75% 数字：默认阈值 60% → number；阈值 80% → 不算数字列，按短文本居中
  const mixed = ["10", "20", "30", "无"];
  assert.equal(K.classifyColumn(mixed).kind, "number");
  assert.equal(K.classifyColumn(mixed, { numericThreshold: 0.8 }).kind, "short_text");
  assert.equal(K.resolveNumericThreshold(60), 0.6);
  assert.equal(K.resolveNumericThreshold(80), 0.8);
  assert.equal(K.resolveNumericThreshold(10), 0.3);
  assert.equal(K.resolveNumericThreshold(120), 0.95);
  assert.equal(K.resolveNumericThreshold("abc"), 0.6);
  assert.equal(K.resolveNumericThreshold(null), 0.6);

  const rows = [
    ["项目", "数值", "状态"],
    ["甲", "10", "是"],
    ["乙", "20", "否"],
    ["丙", "30", "是"],
    ["丁", "无", "是"]
  ];
  assert.deepEqual(K.buildPlan({ rows }).colAligns, ["center", "right", "center"]);
  assert.deepEqual(K.buildPlan({ rows, colLineThreshold: 80 }).colAligns, ["center", "center", "center"]);
  assert.deepEqual(K.buildPlan({ rows, colLineThreshold: 30 }).colAligns, ["center", "right", "center"]);
  // analyze 同样接受 colLineThreshold
  assert.equal(K.analyze(rows).columns[1].kind, "number");
  assert.equal(K.analyze(rows, { colLineThreshold: 80 }).columns[1].kind, "short_text");
});

test("表头默认：加粗/居中/重复标题行/与下段同页/可选底纹", () => {
  const K = loadKernel();
  const plan = K.buildPlan({ rows: SAMPLE });
  assert.equal(plan.headerRows, 1);
  assert.equal(plan.header.bold, true);
  assert.equal(plan.header.align, "center");
  assert.equal(plan.header.shading, null);
  assert.equal(plan.header.repeat, true);
  assert.equal(plan.header.keepWithNext, true);
  assert.equal(plan.allowBreakAcrossPages, false);
  assert.equal(plan.tableAlign, "center");
  assert.equal(plan.tableAlignValue, 1);
  assert.equal(plan.autoFit, "window");
  assert.equal(plan.autoFitValue, 2);
  assert.equal(plan.clearStyle, true);

  const shaded = K.buildPlan({ rows: SAMPLE, headerShading: "#D9E2F3" });
  assert.equal(shaded.header.shading, (0xF3 << 16) | (0xE2 << 8) | 0xD9);
  assert.equal(shaded.header.shadingHex, "#D9E2F3");
  assert.throws(() => K.buildPlan({ rows: SAMPLE, headerShading: "red" }), /颜色格式错误/);

  const off = K.buildPlan({ rows: SAMPLE, headerRows: 0, tableAlign: "none", allowBreakAcrossPages: true, autoFit: "none", clearStyle: false });
  assert.equal(off.headerRows, 0);
  assert.equal(off.header.repeat, false);
  assert.equal(off.tableAlign, null);
  assert.equal(off.tableAlignValue, null);
  assert.equal(off.allowBreakAcrossPages, true);
  assert.equal(off.autoFit, "none");
  assert.equal(off.autoFitValue, null);
  assert.equal(off.clearStyle, false);
  assert.equal(off.headerBottom, null);
});

test("重复表头检测与删除（忽略空白/全半角括号差异）", () => {
  const K = loadKernel();
  const rows = [
    ["序号", "姓名", "得分", "备注"],
    [" 序号 ", "姓名（必填）", "得分", "备注"],
    ["1", "张三", "90", "好"],
    ["2", "李四", "80", "一般"]
  ];
  assert.deepEqual(K.detectDuplicateHeaderRows(rows, 1), [2]);
  const plan = K.buildPlan({ rows, removeDuplicateHeader: true });
  assert.deepEqual(plan.removeRows, [2]);
  assert.equal(plan.headerRows, 1);
  // 列统计应排除被删的重复表头行（只剩 2 行数据：序号列不够 3 项，按普通数字列右对齐）
  assert.deepEqual(plan.colAligns, ["right", "center", "right", "center"]);
  // 未开启时不动
  assert.deepEqual(K.buildPlan({ rows }).removeRows, []);
  // 不同内容不误判
  assert.deepEqual(K.detectDuplicateHeaderRows([["A", "B"], ["C", "D"], ["1", "2"]], 1), []);
});

test("列宽：按内容估算权重 + percent 百分比 + 自定义 columnWeights", () => {
  const K = loadKernel();
  const w = K.estimateColumnWeights(SAMPLE);
  assert.equal(w.weights.length, 4);
  assert.equal(w.weights[0], 6); // 序号列：最长 "序号"=4 + 2 = 6
  assert.equal(w.weights[3], 36); // 备注列封顶
  const sum = w.percents.reduce((s, x) => s + x, 0);
  assert.ok(Math.abs(sum - 100) < 0.5, `百分比之和应约等于 100，实际 ${sum}`);

  const pct = K.buildPlan({ rows: SAMPLE, autoFit: "percent" });
  assert.equal(pct.autoFitValue, 0);
  assert.equal(pct.columnPercents.length, 4);
  assert.deepEqual(pct.columnPercents, w.percents);

  const custom = K.buildPlan({ rows: SAMPLE, autoFit: "percent", columnWeights: [1, 1, 1, 1] });
  assert.deepEqual(custom.columnPercents, [25, 25, 25, 25]);
  const bad = K.buildPlan({ rows: SAMPLE, autoFit: "percent", columnWeights: [1, 2] });
  assert.ok(bad.warnings.some((x) => x.includes("columnWeights")));
  assert.throws(() => K.buildPlan({ rows: SAMPLE, autoFit: "stretch" }), /autoFit 无效/);
});

test("字体与摘要", () => {
  const K = loadKernel();
  const plan = K.buildPlan({ rows: SAMPLE, fontSize: 10.5, headerFontName: "黑体", bodyFontSize: 9 });
  assert.equal(plan.header.fontName, "黑体");
  assert.equal(plan.header.fontSize, 10.5);
  assert.equal(plan.body.fontName, null);
  assert.equal(plan.body.fontSize, 9);
  const text = K.summary(plan);
  assert.ok(text.includes("三线表"));
  assert.ok(text.includes("表头 1 行"));
  assert.ok(text.includes("标题行重复"));
  assert.ok(text.includes("1列居中"));
  assert.ok(text.includes("3列右"));
  assert.ok(text.includes("4列左"));

  const info = K.analyze(SAMPLE);
  assert.equal(info.headerRows, 1);
  assert.deepEqual(info.duplicateHeaderRows, []);
  assert.equal(info.columns.length, 4);
});
