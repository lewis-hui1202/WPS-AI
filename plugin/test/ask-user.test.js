const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadAskTool(ui) {
  const sandbox = { window: {}, console, JSON, String, Array, Object, Set, Map, Promise, Error };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/tools/registry.js"), "utf8"), sandbox);
  if (ui) sandbox.WpsAiUI = ui;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/tools/ask-user.js"), "utf8"), sandbox);
  return { registry: sandbox.WpsAiToolRegistry, api: sandbox.WpsAiAskQuestions };
}

test("ask_user_questions 注册进核心工具集（所有宿主默认可见，不暴露给外部 MCP）", () => {
  const { registry } = loadAskTool();
  const def = registry.getDefinition("ask_user_questions");
  assert.ok(def, "工具应已注册");
  assert.equal(def.internal, true);
  assert.equal(def.noTempUnlock, true, "等待用户作答期间不应临时解锁文档");
  assert.ok(registry.coreToolsForHost("et").some((d) => d.name === "ask_user_questions"));
  assert.ok(registry.coreToolsForHost("wps").some((d) => d.name === "ask_user_questions"));
  assert.ok(registry.coreToolsForHost("wpp").some((d) => d.name === "ask_user_questions"));
  assert.ok(!registry.listAll().some((d) => d.name === "ask_user_questions"));
  const qProps = def.parameters.properties.questions.items.properties;
  assert.equal(qProps.multiSelect.type, "boolean");
  assert.ok(qProps.allowCustom, "支持自己填写开关");
  assert.ok(qProps.options, "支持选项列表");
});

test("normalize：推荐项排最前、去重、限制条数、空题与无选项且禁自填的题丢弃", () => {
  const { api } = loadAskTool();
  const out = api.normalize({
    title: " 先确认范围 ",
    questions: [
      {
        id: "q1", header: "输出范围", question: "写哪几张表？", options: [
          { label: "只写利润表" },
          { label: "三张主表", description: "资产负债、利润、现金流", recommended: true },
          { label: "只写利润表" }
        ]
      },
      { question: "颜色偏好？", options: [{ label: "蓝" }, { label: "绿" }], multiSelect: true, allowCustom: false },
      { question: "空选项但可自填", options: [] },
      { question: "空选项且禁自填", options: [], allowCustom: false },
      { question: "   ", options: [{ label: "x" }] },
      ...Array.from({ length: 5 }, (_, i) => ({ question: `多余${i}`, options: [{ label: "A" }] }))
    ]
  });
  assert.equal(out.title, "先确认范围");
  assert.equal(out.questions.length, 6, "最多 6 题");
  assert.equal(out.questions[0].options[0].label, "三张主表", "推荐项排最前");
  assert.equal(out.questions[0].options.length, 2, "同 label 去重");
  assert.equal(out.questions[0].multiSelect, false);
  assert.equal(out.questions[0].allowCustom, true);
  assert.equal(out.questions[1].multiSelect, true);
  assert.equal(out.questions[1].allowCustom, false);
  assert.equal(out.questions[2].allowCustom, true, "无选项时默认允许自己填写");
  assert.equal(out.questions.some((q) => q.question === "空选项且禁自填"), false);
  assert.equal(out.questions.some((q) => q.question === "多余3"), false);
});

test("handler：把问题交给界面并回传用户答案；跳过 / 中止 / 空题各有明确结果", async () => {
  let seen = null;
  let reply = { answered: true, answers: [{ id: "q1", selected: ["三张主表"] }] };
  const { registry } = loadAskTool({
    askQuestions: async (payload, opts) => { seen = { payload, opts }; return reply; }
  });
  const def = registry.getDefinition("ask_user_questions");
  const signal = { aborted: false };

  const res = await def.handler(
    { title: "确认范围", questions: [{ id: "q1", question: "写哪几张表？", options: [{ label: "只写利润表" }, { label: "三张主表", recommended: true }] }] },
    { signal }
  );
  assert.deepEqual(res, { answered: true, answers: [{ id: "q1", selected: ["三张主表"] }] });
  assert.equal(seen.payload.questions[0].options[0].label, "三张主表");
  assert.equal(seen.opts.signal, signal);

  reply = { answered: false, skipped: true, answers: [] };
  const skipped = await def.handler({ questions: [{ question: "继续吗？", options: [{ label: "继续" }] }] }, {});
  assert.equal(skipped.answered, false);
  assert.equal(skipped.skipped, true);
  assert.match(skipped.note, /跳过/);

  reply = { answered: false, aborted: true };
  await assert.rejects(
    () => def.handler({ questions: [{ question: "继续吗？", options: [{ label: "继续" }] }] }, {}),
    /停止/
  );

  await assert.rejects(() => def.handler({ questions: [] }, {}), /至少一个/);
});
