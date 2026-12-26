const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const sandbox = { window: {}, console, JSON, String, Array, Object, Math, Date, Number, RegExp, Promise, fetch: async () => { throw new Error("no"); } };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/providers/openai.js"), "utf8"), sandbox);
  return sandbox.WpsAiOpenAIPlanCheck;
}

const answer = "截至2026年12月，杭州市执行浙江省统一的最低工资标准：\n\n1. **月最低工资标准：**杭州市属于一档地区，月最低工资为 **2,660元**。\n2. **非全日制小时最低工资：**一档地区小时最低工资为 **25元**。\n3. **实施及依据：**上述标准自 **2024年1月1日**起执行。未写入文档。";

test("已经列出要点的回答不当成未完成计划", () => {
  const { looksLikeUnfinishedToolPlan: check } = load();
  assert.equal(check(answer), false);
  assert.equal(check("先不要写进文档。三条要点：一、月最低工资 2660 元。"), false);
});

test("只说打算写入、还没做的仍算未完成", () => {
  const { looksLikeUnfinishedToolPlan: check } = load();
  assert.equal(check("我先创建表格，然后写入表头和示例数据，最后调整列宽。"), true);
});

test("这张表大概是干什么的，要读表，而且不要被系统提示里的写入带偏", () => {
  const { looksLikeSpreadsheetReadRequest } = load();
  const messages = [
    { role: "system", content: "必须调用 et_read_range。要改文档时调用写入工具。" },
    { role: "user", content: "这张表大概是干什么的？用一句话回答，不要逐格罗列，也不要改表。" }
  ];
  assert.equal(looksLikeSpreadsheetReadRequest(messages), true);
  assert.equal(looksLikeSpreadsheetReadRequest([{ role: "user", content: "冻结首行，并给已用区域打开自动筛选。" }]), false);
});

test("思考里说要 run_subagent 但无正文应判定为卡死", () => {
  const { looksLikeReasoningStalledToolIntent } = load();
  const specs = [{ function: { name: "run_subagent" } }, { function: { name: "web_fetch" } }];
  const reasoning = "用户要查杭州最低工资，应该用 run_subagent 来查询，让我用子智能体查资料。";
  const messages = [{ role: "user", content: "查杭州市最低工资标准，整理三条要点" }];
  assert.equal(looksLikeReasoningStalledToolIntent(reasoning, "", messages, specs), true);
  assert.equal(looksLikeReasoningStalledToolIntent(reasoning, "1. 月最低 2660 元\n2. …", messages, specs), false);
});
