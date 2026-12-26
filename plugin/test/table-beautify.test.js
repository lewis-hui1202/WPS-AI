const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadBeautify() {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of ["js/table-style.js", "js/table-beautify.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", rel), "utf8"), sandbox, { filename: rel });
  }
  return { B: sandbox.WpsAiTableBeautify, K: sandbox.WpsAiTableStyle };
}

const SAMPLE = [
  ["序号", "姓名", "得分", "备注"],
  ["1", "张三", "95.5", "表现很好，值得表扬，继续努力保持下去"],
  ["2", "李四", "88", "进步明显，希望再接再厉取得更好的成绩"],
  ["3", "王五", "92", "稳定发挥"]
];

const TITLE_TABLE = [
  ["2026 年度销售汇总表"],
  ["部门", "一季度", "二季度", "三季度"],
  ["华东", "120", "150", "180"],
  ["华南", "90", "110", "130"],
  ["合计", "210", "260", "310"]
];

const DUP = [
  ["序号", "姓名", "得分"],
  [" 序号 ", "姓名", "得分"],
  ["1", "张三", "90"],
  ["2", "李四", "80"]
];

const LONG = [["序号", "事项", "说明"]];
for (let i = 1; i <= 12; i += 1) {
  LONG.push([String(i), `事项${i}`, "这是一段比较长的说明文字，用来模拟表格里需要换行的长内容，长度超过六十个视觉单位以便触发跨页断开建议。"]);
}

const WIDE = [["项目", "一月", "二月", "三月", "四月", "五月"]];
for (let i = 1; i <= 6; i += 1) WIDE.push([`项目${i}`, "10", "20", "30", "40", "50"]);

const FORM = [
  ["姓名", "", "部门", ""],
  ["职务", "", "电话", ""],
  ["", "", "", ""],
  ["备注", "", "", ""]
];

const SMALL = [["甲方", "乙方"], ["张三", "李四"], ["日期", "2026-01-01"]];

const KV = [
  ["这是一个很长很长的字段名称说明", "这是对应的很长很长的字段内容说明"],
  ["另一个同样很长的字段名称说明", "对应的内容同样也是很长的一段说明文字"]
];

const MIXED = [
  ["项目", "完成率", "负责人"],
  ["A", "90%", "张三"],
  ["B", "80%", "李四"],
  ["C", "70%", "王五"],
  ["D", "未开始", "赵六"]
];

const zeroBorders = () => ({ top: 0, left: 0, bottom: 0, right: 0, insideH: 0, insideV: 0, headerBottom: 0 });
const THREE_LINE = { top: 12, bottom: 12, left: 0, right: 0, insideH: 0, insideV: 0, headerBottom: 6 };
const GRID = { top: 4, bottom: 4, left: 4, right: 4, insideH: 4, insideV: 4, headerBottom: 0 };

test("buildSummary：行列/空值/表头/列类型/宽度估算/样本", () => {
  const { B } = loadBeautify();
  const s = B.buildSummary(SAMPLE);
  assert.equal(s.rowCount, 4);
  assert.equal(s.colCount, 4);
  assert.equal(s.cellCount, 16);
  assert.equal(s.emptyCells, 0);
  assert.equal(s.emptyRatio, 0);
  assert.equal(s.headerRows, 1);
  assert.deepEqual(s.duplicateHeaderRows, []);
  assert.equal(s.hasTitleRow, false);
  assert.equal(s.hasSummaryRow, false);
  assert.deepEqual(s.columnKinds, ["index", "short_text", "number", "long_text"]);
  assert.equal(s.numericColumns, 2);
  assert.equal(s.longTextColumns, 1);
  assert.equal(s.estimatedWidth, 54);
  assert.equal(s.sample.length, 4);
  assert.equal(s.sample[0].length, 4);
  assert.equal(s.sampleTruncated, false);
  assert.equal(s.empty, false);
  // 第 4 列最长 40 视觉单位 → 长文本列提示
  assert.ok(s.issues.some((i) => i.code === "long_text_column" && i.message.includes("第 4 列")));
  // 没有框线信息时不下三线表结论
  assert.equal(s.hasBorders, null);
  assert.equal(s.hasThreeLine, null);
  assert.ok(!s.issues.some((i) => i.code === "threeline_recommended" || i.code === "already_threeline"));
});

test("buildSummary：标题行/汇总行/重复表头/合并格/空值占比", () => {
  const { B } = loadBeautify();
  const titled = B.buildSummary(TITLE_TABLE);
  assert.equal(titled.hasTitleRow, true);
  assert.equal(titled.headerRows, 2, "跨列大标题 + 列标题整体当表头");
  assert.equal(titled.hasSummaryRow, true);
  assert.deepEqual(titled.columnKinds, ["short_text", "number", "number", "number"]);

  const dup = B.buildSummary(DUP);
  assert.equal(dup.headerRows, 1);
  assert.deepEqual(dup.duplicateHeaderRows, [2]);
  assert.ok(dup.issues.some((i) => i.code === "duplicate_header"));

  const form = B.buildSummary(FORM);
  assert.equal(form.emptyCells, 11);
  assert.equal(form.emptyRatio, 0.69);

  const withMeta = B.buildSummary(SAMPLE, { mergedCells: 3, styleId: -111, repeatHeader: false, allowBreakAcrossPages: true });
  assert.equal(withMeta.mergedCells, 3);
  assert.equal(withMeta.styleId, -111);
  assert.equal(withMeta.repeatHeader, false);
  assert.equal(withMeta.allowBreakAcrossPages, true);

  const empty = B.buildSummary([["", ""], ["", ""]]);
  assert.equal(empty.empty, true);
  assert.equal(empty.emptyRatio, 1);
  assert.deepEqual(empty.issues.map((i) => i.code), ["empty_table"]);
});

test("buildSummary：现有框线判定（三线表/网格/无框线）+ 溢出估算", () => {
  const { B } = loadBeautify();
  const three = B.buildSummary(SAMPLE, { borderLines: THREE_LINE });
  assert.equal(three.hasBorders, true);
  assert.equal(three.hasThreeLine, true);
  assert.ok(three.issues.some((i) => i.code === "already_threeline"));
  assert.ok(!three.issues.some((i) => i.code === "threeline_recommended"));

  const grid = B.buildSummary(SAMPLE, { borderLines: GRID });
  assert.equal(grid.hasBorders, true);
  assert.equal(grid.hasThreeLine, false);
  assert.ok(grid.issues.some((i) => i.code === "threeline_recommended"));

  const none = B.buildSummary(SAMPLE, { borderLines: zeroBorders() });
  assert.equal(none.hasBorders, false);
  assert.equal(none.hasThreeLine, false);

  // 缺表头下边线的「假三线」不算三线表
  const fake = B.buildSummary(SAMPLE, { borderLines: Object.assign({}, THREE_LINE, { headerBottom: 0 }) });
  assert.equal(fake.hasThreeLine, false);

  // 长表：未设标题行重复 / 长表提示
  const longNoRepeat = B.buildSummary(LONG, { repeatHeader: false });
  assert.ok(longNoRepeat.issues.some((i) => i.code === "no_repeat_header"));
  assert.ok(!longNoRepeat.issues.some((i) => i.code === "long_table"));

  // 14 列长文本 → 估算宽度溢出
  const big = [];
  for (let r = 0; r < 20; r += 1) {
    const row = [];
    for (let c = 0; c < 14; c += 1) row.push(`格${r}-${c}-很长的内容文本超长超长超长超长超长`);
    big.push(row);
  }
  const bigSummary = B.buildSummary(big);
  assert.ok(bigSummary.estimatedWidth > B.OVERFLOW_WIDTH);
  assert.ok(bigSummary.issues.some((i) => i.code === "overflow_page"));
  assert.equal(bigSummary.sample.length, 12);
  assert.equal(bigSummary.sample[0].length, 10);
  assert.equal(bigSummary.sampleTruncated, true);
  assert.ok(bigSummary.sample[0][0].length <= 24);
});

test("localRecommend：本地检测器兜底（三线表/网格/粗外框/无框线/长表参数/重复表头）", () => {
  const { B } = loadBeautify();

  const sample = B.localRecommend(B.buildSummary(SAMPLE));
  assert.equal(sample.style_detail, "threeline");
  assert.equal(sample.style_label, "三线表");
  assert.equal(sample.preset, "threeline");
  assert.equal(sample.headerRows, 1);
  assert.equal(sample.repeatHeading, false);
  assert.equal(sample.acrossPage, false);
  assert.equal(sample.keepNextRange, true);
  assert.equal(sample.alignColLine, true);
  assert.equal(sample.colLineThreshold, 60);
  assert.equal(sample.removeDuplicateHeader, false);
  assert.equal(sample.tableIntent, "data");
  assert.ok(sample.summary.includes("三线表"));

  const wide = B.localRecommend(B.buildSummary(WIDE));
  assert.equal(wide.style_detail, "fullline");
  assert.equal(wide.preset, "grid");

  const form = B.localRecommend(B.buildSummary(FORM));
  assert.equal(form.style_detail, "fullline");

  const small = B.localRecommend(B.buildSummary(SMALL));
  assert.equal(small.style_detail, "thickborder");
  assert.equal(small.preset, "grid-bold");

  const kv = B.localRecommend(B.buildSummary(KV, { borderLines: zeroBorders() }));
  assert.equal(kv.style_detail, "noformat");
  assert.equal(kv.preset, "plain");
  assert.equal(kv.tableIntent, "keyvalue");
  assert.equal(kv.keepNextRange, false);

  const long = B.localRecommend(B.buildSummary(LONG));
  assert.equal(long.style_detail, "threeline");
  assert.equal(long.headerRows, 1);
  assert.equal(long.repeatHeading, true);
  assert.equal(long.acrossPage, true);

  const dup = B.localRecommend(B.buildSummary(DUP));
  assert.equal(dup.removeDuplicateHeader, true);
  assert.ok(dup.issues.some((i) => i.code === "duplicate_header"));

  const titled = B.localRecommend(B.buildSummary(TITLE_TABLE));
  assert.equal(titled.headerRows, 2);

  const empty = B.localRecommend(B.buildSummary([["", ""], ["", ""]]));
  assert.equal(empty.style_detail, "noformat");
  assert.equal(empty.tableIntent, "empty");
  assert.deepEqual(empty.issues.map((i) => i.code), ["empty_table"]);

  const three = B.localRecommend(B.buildSummary(SAMPLE, { borderLines: THREE_LINE }));
  assert.equal(three.style_detail, "threeline");
  assert.ok(three.issues.some((i) => i.code === "already_threeline"));
  assert.ok(!three.issues.some((i) => i.code === "threeline_recommended"));
});

test("buildRecommendMessages：prompt 带摘要/样本/用户要求，空表返回 null", () => {
  const { B } = loadBeautify();
  assert.equal(B.buildRecommendMessages({ rowCount: 0, colCount: 0 }), null);
  const summary = B.buildSummary(SAMPLE);
  const msgs = B.buildRecommendMessages(summary, { requirement: "学术论文风格，表头不要底纹" });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, "system");
  assert.equal(msgs[1].role, "user");
  for (const key of ["style_detail", "headerRows", "repeatHeading", "acrossPage", "keepNextRange", "alignColLine", "colLineThreshold", "removeDuplicateHeader", "tableIntent", "summary", "threeline", "fullline", "thickborder", "noformat"]) {
    assert.ok(msgs[0].content.includes(key), `system prompt 缺少 ${key}`);
  }
  assert.ok(msgs[1].content.includes("学术论文风格，表头不要底纹"));
  assert.ok(msgs[1].content.includes('"rowCount":4'));
  assert.ok(msgs[1].content.includes('"sample"'));
  const msgs2 = B.buildRecommendMessages(summary);
  assert.ok(!msgs2[1].content.includes("用户排版要求"));
});

test("normalizeStyleDetail / parseRecommendResponse：宽松解析与别名", () => {
  const { B } = loadBeautify();
  assert.equal(B.normalizeStyleDetail("threeline"), "threeline");
  assert.equal(B.normalizeStyleDetail("three_line"), "threeline");
  assert.equal(B.normalizeStyleDetail("三线表"), "threeline");
  assert.equal(B.normalizeStyleDetail("Full-Line"), "fullline");
  assert.equal(B.normalizeStyleDetail("网格"), "fullline");
  assert.equal(B.normalizeStyleDetail("grid-bold"), "thickborder");
  assert.equal(B.normalizeStyleDetail("粗外框网格"), "thickborder");
  assert.equal(B.normalizeStyleDetail("no_format"), "noformat");
  assert.equal(B.normalizeStyleDetail("无框线"), "noformat");
  assert.equal(B.normalizeStyleDetail("fancy"), null);
  assert.equal(B.normalizeStyleDetail(null), null);

  const fenced = '```json\n{"style_detail":"threeline","repeatHeading":true,"acrossPage":false,"keepNextRange":true,"alignColLine":true,"colLineThreshold":60,"tableIntent":"data","summary":"数据表用三线表"}\n```';
  assert.equal(B.parseRecommendResponse(fenced).style_detail, "threeline");
  // WPS 原拼写 stytle_detail 也认
  const typo = B.parseRecommendResponse('结果如下：{"stytle_detail":"fullline","repeatHeading":"是","colLineThreshold":"75%"} 完毕');
  assert.equal(typo.stytle_detail, "fullline");
  // 包一层 result
  const wrapped = B.parseRecommendResponse('{"result":{"style":"三线表","headerRows":1}}');
  assert.equal(wrapped.style, "三线表");
  // 数组取第一个对象
  assert.equal(B.parseRecommendResponse('[{"preset":"grid-bold"}]').preset, "grid-bold");
  // 尾逗号兜底
  assert.equal(B.parseRecommendResponse('{"style_detail":"threeline",}').style_detail, "threeline");
  // 非 JSON / 空 → null
  assert.equal(B.parseRecommendResponse("我觉得用三线表比较好"), null);
  assert.equal(B.parseRecommendResponse(""), null);
});

test("normalizeRecommendation：校验收敛 + 缺字段用本地推荐兜底", () => {
  const { B } = loadBeautify();
  const summary = B.buildSummary(SAMPLE);
  const rec = B.normalizeRecommendation({
    stytle_detail: "full_line",
    repeatHeading: "是",
    acrossPage: "否",
    keepNextRange: 1,
    alignColLine: "false",
    colLineThreshold: "120%",
    headerRows: 9,
    removeDuplicateHeader: "true",
    tableIntent: "数据表",
    summary: "列多，用网格"
  }, summary);
  assert.equal(rec.style_detail, "fullline");
  assert.equal(rec.preset, "grid");
  assert.equal(rec.style_label, "网格");
  assert.equal(rec.repeatHeading, true);
  assert.equal(rec.acrossPage, false);
  assert.equal(rec.keepNextRange, true);
  assert.equal(rec.alignColLine, false);
  assert.equal(rec.colLineThreshold, 95, "阈值收敛到 95");
  assert.equal(rec.headerRows, 2, "表头行数收敛到 min(2, 行数)");
  assert.equal(rec.removeDuplicateHeader, true);
  assert.equal(rec.tableIntent, "数据表");
  assert.equal(rec.summary, "列多，用网格");
  assert.ok(Array.isArray(rec.issues));

  // 只给 style → 其余字段用本地推荐兜底
  const rec2 = B.normalizeRecommendation({ style_detail: "threeline" }, summary);
  assert.equal(rec2.preset, "threeline");
  assert.equal(rec2.headerRows, 1);
  assert.equal(rec2.keepNextRange, true);
  assert.equal(rec2.colLineThreshold, 60);
  assert.equal(rec2.repeatHeading, false, "4 行短表本地不重复表头");
  assert.ok(rec2.summary.includes("三线表"));

  // 显式 headerRows=0 时，重复表头/与下段同页兜底为 false（即使长表本地推荐 true）
  const rec3 = B.normalizeRecommendation({ style_detail: "threeline", headerRows: 0 }, B.buildSummary(LONG));
  assert.equal(rec3.headerRows, 0);
  assert.equal(rec3.repeatHeading, false);
  assert.equal(rec3.keepNextRange, false);

  // style 缺失/非法 → null（调用方回退本地）
  assert.equal(B.normalizeRecommendation({ repeatHeading: true }, summary), null);
  assert.equal(B.normalizeRecommendation({ style_detail: "fancy" }, summary), null);
  assert.equal(B.normalizeRecommendation(null, summary), null);
});

test("recommendationToPlanOptions：推荐字段 → 排版内核选项", () => {
  const { B, K } = loadBeautify();
  const opts = B.recommendationToPlanOptions({
    style_detail: "thickborder", headerRows: 1, repeatHeading: false, keepNextRange: true,
    acrossPage: true, alignColLine: false, colLineThreshold: 80, removeDuplicateHeader: true
  });
  assert.equal(opts.preset, "grid-bold");
  assert.equal(opts.headerRows, 1);
  assert.equal(opts.repeatHeader, false);
  assert.equal(opts.keepHeaderWithNext, true);
  assert.equal(opts.allowBreakAcrossPages, true);
  assert.equal(opts.bodyAlign, "left");
  assert.equal(opts.colLineThreshold, 80);
  assert.equal(opts.removeDuplicateHeader, true);
  assert.equal(opts.clearStyle, true);

  // 未知 style 回退三线表；无表头时重复/同页一律 false
  assert.equal(B.recommendationToPlanOptions({ style_detail: "weird" }).preset, "threeline");
  const noHead = B.recommendationToPlanOptions({ style_detail: "fullline", headerRows: 0, repeatHeading: true, keepNextRange: true });
  assert.equal(noHead.preset, "grid");
  assert.equal(noHead.repeatHeader, false);
  assert.equal(noHead.keepHeaderWithNext, false);

  // 端到端：推荐 → 计划（阈值 80 时 75% 数字列不再右对齐）
  const plan = K.buildPlan(Object.assign({ rows: MIXED }, B.recommendationToPlanOptions(B.localRecommend(B.buildSummary(MIXED)))));
  assert.deepEqual(plan.colAligns, ["center", "right", "center"]);
  const strict = K.buildPlan(Object.assign({ rows: MIXED }, B.recommendationToPlanOptions({ style_detail: "threeline", headerRows: 1, colLineThreshold: 80 })));
  assert.deepEqual(strict.colAligns, ["center", "center", "center"]);
});

test("接线：main.js 在 table-style.js 之后、tools/writer.js 之前加载 table-beautify.js；history / todo-completion 收录工具", () => {
  const root = path.join(__dirname, "..");
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  const idxKernel = main.indexOf('"js/table-style.js"');
  const idxBeautify = main.indexOf('"js/table-beautify.js"');
  const idxTools = main.indexOf('"js/tools/writer.js"');
  assert.ok(idxKernel >= 0 && idxBeautify > idxKernel && idxTools > idxBeautify, "加载顺序：table-style.js → table-beautify.js → tools/writer.js");
  const history = fs.readFileSync(path.join(root, "js/history.js"), "utf8");
  assert.match(history, /wps_beautify_table:\s*"AI 表格美化"/);
  const todo = fs.readFileSync(path.join(root, "js/chat/todo-completion.js"), "utf8");
  assert.match(todo, /"wps_beautify_table"/);
});
