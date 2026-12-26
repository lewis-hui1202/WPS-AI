const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SKILLS = [
  { id: "builtin-ppt-designer", name: "PPT 视觉设计师", description: "PPT", content: "PPT 正文", hostFilter: ["wpp"] },
  { id: "builtin-word-polish", name: "Word 中文润色", description: "润色", content: "润色正文", hostFilter: ["wps"] },
  { id: "builtin-ui-ux-pro-max", name: "UI/UX Pro Max 设计智能", description: "设计", content: "设计正文", hostFilter: ["wpp"] }
];

function loadCommon({ host, skills = SKILLS, contents = {} }) {
  const registered = {};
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
    URL,
    DOMException,
    fetch: async () => { throw new Error("测试里不应发请求"); }
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.WpsAiToolRegistry = {
    registerTool(def) { registered[def.name] = def; },
    get(name) { return registered[name] || null; },
    async execute(name, args, ctx) { return registered[name].handler(args, ctx); }
  };
  sandbox.WpsAiDocument = { getHostInfo: async () => ({ host }) };
  const hostMatches = (s, h) => !Array.isArray(s.hostFilter) || !s.hostFilter.length || !h || s.hostFilter.includes(h);
  sandbox.WpsAiSkills = {
    getEnabledSkills: () => skills,
    listEnabledForHost: (h) => skills.filter((s) => hostMatches(s, h)),
    loadContent: async (s) => (s.id in contents ? contents[s.id] : s.content || "")
  };
  const code = fs.readFileSync(path.join(__dirname, "../js/tools/common.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "common.js" });
  return registered.use_skill;
}

test("use_skill 只在当前宿主适用的技能里查找", async () => {
  const wpsTool = loadCommon({ host: "wps" });
  const ok = await wpsTool.handler({ name: "Word 中文润色" }, {});
  assert.strictEqual(ok.skill, "Word 中文润色");
  assert.strictEqual(ok.content, "润色正文");

  await assert.rejects(() => wpsTool.handler({ name: "PPT 视觉设计师" }, {}), (err) => {
    assert.match(err.message, /当前宿主没有启用的技能/);
    assert.match(err.message, /Word 中文润色/);
    assert.doesNotMatch(err.message, /PPT 视觉设计师.*\//, "错误提示只列当前宿主可用技能");
    assert.doesNotMatch(err.message, /UI\/UX Pro Max/);
    return true;
  });

  const wppTool = loadCommon({ host: "wpp" });
  await assert.rejects(() => wppTool.handler({ name: "Word 中文润色" }, {}), /当前宿主没有启用的技能/);
});

test("use_skill 支持按 id、去前缀 id、忽略大小写和空格的名称匹配", async () => {
  const wppTool = loadCommon({ host: "wpp" });
  assert.strictEqual((await wppTool.handler({ name: "builtin-ppt-designer" }, {})).skill, "PPT 视觉设计师");
  assert.strictEqual((await wppTool.handler({ name: "ppt-designer" }, {})).skill, "PPT 视觉设计师");
  assert.strictEqual((await wppTool.handler({ name: "ui/ux pro max 设计智能" }, {})).skill, "UI/UX Pro Max 设计智能");
  // 唯一部分匹配
  assert.strictEqual((await wppTool.handler({ name: "视觉设计师" }, {})).skill, "PPT 视觉设计师");
});

test("use_skill 部分匹配有歧义时不猜", async () => {
  const wppTool = loadCommon({
    host: "wpp",
    skills: [
      { id: "a", name: "品牌视觉素材", content: "a" },
      { id: "b", name: "品牌图标设计", content: "b" }
    ]
  });
  await assert.rejects(() => wppTool.handler({ name: "品牌" }, {}), /当前宿主没有启用的技能/);
});

test("use_skill 超长正文显式截断并标注 fullLength", async () => {
  const long = "长".repeat(7000);
  const wppTool = loadCommon({
    host: "wpp",
    skills: [{ id: "big", name: "超长技能", content: "x" }],
    contents: { big: long }
  });
  const out = await wppTool.handler({ name: "超长技能" }, {});
  assert.strictEqual(out.truncated, true);
  assert.strictEqual(out.fullLength, 7000);
  assert.ok(out.content.length < 7000);
  assert.match(out.content, /已截断/);
});
