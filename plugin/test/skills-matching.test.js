const test = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function load(fetchImpl) {
  const mem = new Map();
  const localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  const window = {};
  window.WpsAiStore = localStorage;
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "skills.js"), "utf8");
  const factory = vm.runInThisContext(
    "(function(window, localStorage, console, fetch){ " + code + "\n return window.WpsAiSkills; })"
  );
  return factory(window, localStorage, console, fetchImpl || (async () => { throw new Error("no fetch"); }));
}

function frontmatter(file) {
  const text = fs.readFileSync(file, "utf8");
  const m = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/);
  assert.ok(m, `${file} 缺少 frontmatter`);
  const out = {};
  m[1].split(/\r?\n/).forEach((line) => {
    const kv = line.match(/^([A-Za-z_-]+)\s*:\s*(.+)$/);
    if (kv) out[kv[1].toLowerCase()] = kv[2].trim();
  });
  return out;
}

test("内置技能元数据与 SKILL.md frontmatter 保持一致", () => {
  const S = load();
  const builtins = S._builtin;
  assert.ok(builtins.length >= 14);
  for (const b of builtins) {
    assert.ok(b.contentPath, `${b.id} 应使用 contentPath 懒加载`);
    assert.ok(!b.content, `${b.id} 不应再硬编码 content`);
    assert.ok(Array.isArray(b.keywords) && b.keywords.length > 0, `${b.id} 缺少 keywords`);
    const file = path.join(__dirname, "..", b.contentPath);
    assert.ok(fs.existsSync(file), `缺少 ${b.contentPath}`);
    const fm = frontmatter(file);
    assert.strictEqual(fm.description, b.description, `${b.id} description 与 SKILL.md 不一致`);
    assert.ok(fm.name, `${b.id} frontmatter 缺少 name`);
  }
});

test("stripFrontmatter 去掉 YAML 头，保留正文", () => {
  const S = load();
  assert.strictEqual(S.stripFrontmatter("---\nname: a\ndescription: b\n---\n\n# 标题\n正文"), "# 标题\n正文");
  assert.strictEqual(S.stripFrontmatter("# 没有头\n正文"), "# 没有头\n正文");
});

test("loadContent 读取 contentPath 时剥离 frontmatter 并缓存", async () => {
  let calls = 0;
  const S = load(async () => {
    calls += 1;
    return { ok: true, text: async () => "---\nname: demo\ndescription: d\n---\n\n# 正文" };
  });
  const skill = { id: "builtin-demo", contentPath: "skills/demo/SKILL.md" };
  const first = await S.loadContent(skill);
  const second = await S.loadContent(skill);
  assert.strictEqual(first, "# 正文");
  assert.strictEqual(second, "# 正文");
  assert.strictEqual(calls, 1);
});

test("matchSkills: 关键词命中且只在当前宿主筛选", () => {
  const S = load();
  const wpp = S.matchSkills("做个PPT，风格要极简一点", { host: "wpp" }).map((s) => s.name);
  assert.ok(wpp.includes("UI/UX Pro Max 设计智能"), "应命中设计智能：" + wpp.join(","));
  assert.ok(wpp.includes("PPT 视觉设计师"), "应命中 PPT 视觉设计师：" + wpp.join(","));
  assert.ok(!wpp.includes("分镜转 PPT"), "泛化 PPT 请求不应拉出分镜技能：" + wpp.join(","));
  assert.ok(!wpp.includes("演示贴纸素材"));

  const wps = S.matchSkills("帮我给这篇文章配几张插图", { host: "wps" }).map((s) => s.name);
  assert.deepStrictEqual(wps, ["文章智能配图"]);

  const et = S.matchSkills("把这张表按部门汇总一下", { host: "et" }).map((s) => s.name);
  assert.deepStrictEqual(et, ["Excel 数据助手"]);

  // 宿主隔离：Word 里不会命中 PPT 技能，PPT 里不会命中 Excel 技能
  assert.deepStrictEqual(S.matchSkills("做个PPT，风格要极简一点", { host: "wps" }), []);
  assert.deepStrictEqual(S.matchSkills("把这张表按部门汇总一下", { host: "wpp" }), []);
});

test("matchSkills: 产品图相关请求不会误命中产品图标", () => {
  const S = load();
  const hit = S.matchSkills("帮我把这张产品图抠掉背景", { host: "wpp" }).map((s) => s.name);
  assert.ok(!hit.includes("产品图标设计"), "不应命中：" + hit.join(","));
});

test("matchSkills: 用户技能靠名称二元组兜底仍可命中，且尊重 hostFilter", () => {
  const S = load();
  const research = S.addUser({ name: "市场调研写法", description: "做市场调研报告时使用", content: "先列数据来源" });
  const wppOnly = S.addUser({ name: "发布会流程", description: "发布会", content: "x", hostFilter: ["wpp"] });
  S.setEnabled(research.id, true);
  S.setEnabled(wppOnly.id, true);
  const hit = S.matchSkills("帮我写一份市场调研报告", { host: "wps" });
  assert.ok(hit.some((s) => s.id === research.id));
  assert.deepStrictEqual(S.matchSkills("你好", { host: "wps" }), []);
  // 用户技能带 hostFilter 时不会出现在其他宿主
  assert.deepStrictEqual(S.listEnabledForHost("wps").map((s) => s.name).filter((n) => n === "发布会流程"), []);
  assert.ok(S.listEnabledForHost("wpp").some((s) => s.id === wppOnly.id));
});

test("parseCloudIndex 透传 keywords，matchSkills 可用关键词命中云端技能", async () => {
  const S = load(async () => ({
    ok: true,
    json: async () => ({ skills: [
      { id: "kpi", name: "指标口径", description: "统一指标定义", content: "c", keywords: ["北极星指标", "OKR"] }
    ] })
  }));
  const parsed = S.parseCloudIndex([{ id: "kpi", name: "指标口径", description: "d", content: "c", keywords: ["北极星指标", "OKR"] }]);
  assert.deepStrictEqual(parsed[0].keywords, ["北极星指标", "OKR"]);
  await S.loadCloud({ url: "https://x/index.json" });
  S.setEnabled("cloud-kpi", true);
  const hit = S.matchSkills("帮我定一下北极星指标", { host: "wps" });
  assert.ok(hit.some((s) => s.id === "cloud-kpi"));
});
