const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSubagent(opts = {}) {
  const calls = [];
  const sandbox = {
    window: {},
    console,
    JSON,
    String,
    Array,
    Object,
    Set,
    Map,
    Number,
    Math,
    Date,
    Promise,
    DOMException,
    fetch: async () => { throw new Error("测试里不应发请求"); }
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  if (opts.host) sandbox.WpsAiDocument = { getHostInfo: async () => ({ host: opts.host }) };
  if (opts.i18n) sandbox.WpsAiI18n = { resolvedLang: () => opts.i18n };
  if (opts.history) sandbox.WpsAiHistory = opts.history;
  sandbox.WpsAiToolRegistry = {
    tools: new Map(),
    registerTool(def) { this.tools.set(def.name, def); },
    get(name) { return this.tools.get(name) || null; },
    async execute(name, args) {
      calls.push({ name, args });
      const def = this.tools.get(name);
      if (!def) return { ok: false, error: "未知工具" };
      return { ok: true, value: await def.handler(args, {}) };
    }
  };
  const seen = [];
  const seenSystem = [];
  sandbox.WpsAiOpenAI = {
    getActiveModel() { return "qwen-test"; },
    async runWithTools({ messages, tools }) {
      const last = messages[messages.length - 1]?.content || "";
      seen.push(String(last).slice(0, 300));
      seenSystem.push(String(messages[0]?.content || ""));
      const allowed = (tools || []).map((t) => t.name);
      assert.ok(!allowed.includes("wps_insert_text"), "写文档工具不该交给子智能体");
      if (allowed.includes("web_fetch")) {
        const def = tools.find((t) => t.name === "web_fetch");
        const ran = await def.handler({ url: "https://example.com" }, {});
        if (!ran.ok) throw new Error(ran.error);
      }
      return { content: "结论：示例网站说明了用法。" };
    }
  };
  const code = fs.readFileSync(path.join(__dirname, "../js/tools/common.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "common.js" });
  sandbox.WpsAiToolRegistry.registerTool({
    name: "web_fetch",
    hosts: ["*"],
    handler: async ({ url }) => ({ title: "示例", text: String(url || "") })
  });
  sandbox.WpsAiToolRegistry.registerTool({
    name: "wps_insert_text",
    hosts: ["wps"],
    handler: async () => { throw new Error("子任务不该执行写入"); }
  });
  if (opts.extraTools) {
    opts.extraTools.forEach((def) => sandbox.WpsAiToolRegistry.registerTool(def));
  }
  return { tool: sandbox.WpsAiToolRegistry.get("run_subagent"), calls, seen, seenSystem };
}

test("子智能体只交回结论，不执行写文档的工具", async () => {
  const { tool, calls, seen } = loadSubagent();
  assert.ok(tool);
  const value = await tool.handler({ task: "查这个网站讲了什么", tools: ["web_fetch", "wps_insert_text"] }, {});
  assert.match(value.text, /结论/);
  assert.deepStrictEqual(calls.map((c) => c.name), ["web_fetch"], "实际调用：" + JSON.stringify(calls) + " 提示：" + JSON.stringify(seen));
  assert.equal(calls[0].args.url, "https://example.com");
});

test("子智能体没有任务时直接报错", async () => {
  const { tool } = loadSubagent();
  await assert.rejects(() => tool.handler({ task: "  " }, {}), /需要 task/);
});

test("子智能体按 isMutatingTool 拦截未列入静态黑名单的写工具", async () => {
  const { tool, calls } = loadSubagent({
    extraTools: [{ name: "wps_delete_text", hosts: ["wps"], handler: async () => ({ ok: true }) }],
    history: { isMutatingTool: (name) => name === "wps_delete_text" }
  });
  const value = await tool.handler({ task: "查资料", tools: ["web_fetch", "wps_delete_text"] }, {});
  assert.deepStrictEqual(value.toolsUsed, ["web_fetch"]);
  assert.deepStrictEqual(calls.map((c) => c.name), ["web_fetch"]);
});

test("子智能体只接受当前宿主可用的工具", async () => {
  const { tool, calls } = loadSubagent({
    host: "et",
    extraTools: [{ name: "wps_read_document", hosts: ["wps"], handler: async () => ({ ok: true }) }]
  });
  const value = await tool.handler({ task: "查资料", tools: ["web_fetch", "wps_read_document"] }, {});
  assert.deepStrictEqual(value.toolsUsed, ["web_fetch"]);
  assert.deepStrictEqual(calls.map((c) => c.name), ["web_fetch"]);
});

test("子智能体系统提示跟随界面语言并列出可用工具", async () => {
  const zh = loadSubagent({ i18n: "zh" });
  await zh.tool.handler({ task: "查资料", tools: ["web_fetch"] }, {});
  assert.match(zh.seenSystem[0], /默认简体中文/);
  assert.match(zh.seenSystem[0], /web_fetch/);
  assert.match(zh.seenSystem[0], /只能读取和查资料/);

  const en = loadSubagent({ i18n: "en" });
  await en.tool.handler({ task: "look it up", tools: ["web_fetch"] }, {});
  assert.match(en.seenSystem[0], /same language as the task/i);
  assert.match(en.seenSystem[0], /read-only/i);

  const none = loadSubagent({ i18n: "zh" });
  await none.tool.handler({ task: "总结一下" }, {});
  assert.match(none.seenSystem[0], /没有可用工具/);
});
