const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SETTINGS_KEY = "wps_ai_provider_settings_v1";
const registryJs = fs.readFileSync(path.join(__dirname, "..", "js", "providers", "registry.js"), "utf8");
const appJs = fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8");
const docPipelineJs = fs.readFileSync(path.join(__dirname, "..", "js", "doc-pipeline.js"), "utf8");
const taggerJs = fs.readFileSync(path.join(__dirname, "..", "js", "material-tagger.js"), "utf8");

function makeStorage(seed = {}) {
  const mem = new Map(Object.entries(seed));
  return {
    getItem: (key) => (mem.has(key) ? mem.get(key) : null),
    setItem: (key, value) => { mem.set(key, String(value)); },
    removeItem: (key) => { mem.delete(key); }
  };
}

function loadRegistry({ storeSeed = {} } = {}) {
  const sandbox = { window: { WpsAiStore: makeStorage(storeSeed) }, localStorage: makeStorage(), console };
  vm.createContext(sandbox);
  vm.runInContext(registryJs, sandbox);
  return sandbox.window.WpsAiProviderRegistry;
}

test("默认系统提示词只保留表达偏好，不再重复语言/操作/需求确认/失败处理", () => {
  const registry = loadRegistry();
  const prompt = registry.DEFAULT_SYSTEM_PROMPT;
  assert.match(prompt, /【回答风格】/);
  assert.match(prompt, /【格式克制】/);
  assert.match(prompt, /【避免 AI 套话】/);
  assert.doesNotMatch(prompt, /始终用简体中文回复/);
  assert.doesNotMatch(prompt, /【操作文档时】/);
  assert.doesNotMatch(prompt, /【需求模糊先确认】/);
  assert.doesNotMatch(prompt, /【处理失败】/);
  assert.match(registry.PROMPT_RULES.reportTruthRule, /^如实报告：/);
});

test("旧版默认提示词（v3）读取时自动升级，自定义提示词保持原样", () => {
  const m = registryJs.match(/const LEGACY_SYSTEM_PROMPT_V3 = (\[[\s\S]*?\]\.join\("\\n"\));/);
  assert.ok(m, "应保留 LEGACY_SYSTEM_PROMPT_V3 以便自动升级");
  const legacyV3 = vm.runInNewContext(m[1]);
  const upgraded = loadRegistry({ storeSeed: { [SETTINGS_KEY]: JSON.stringify({ systemPrompt: legacyV3 }) } });
  assert.strictEqual(upgraded.loadSettings().systemPrompt, upgraded.DEFAULT_SYSTEM_PROMPT);

  const custom = "我的自定义回答风格";
  const kept = loadRegistry({ storeSeed: { [SETTINGS_KEY]: JSON.stringify({ systemPrompt: custom }) } });
  assert.strictEqual(kept.loadSettings().systemPrompt, custom);
});

test("如实报告规则只在 registry.js 定义一次，app.js 与 doc-pipeline.js 引用同一份", () => {
  assert.strictEqual((registryJs.match(/如实报告：最终答复/g) || []).length, 1);
  assert.strictEqual((appJs.match(/如实报告：最终答复/g) || []).length, 1);
  assert.strictEqual((docPipelineJs.match(/如实报告：最终答复/g) || []).length, 1);
  assert.match(appJs, /PROMPT_RULES\?\.reportTruthRule/);
  assert.match(docPipelineJs, /PROMPT_RULES\?\.reportTruthRule/);
  assert.match(appJs, /`6\. \$\{reportTruthRule\}`/);
  // 重复的失败提示行已并入【编排】第 4 条
  assert.doesNotMatch(appJs, /"工具失败时分析原因，必要时换实现，不要重复同一种失败调用。"/);
  // 用户偏好不覆盖工具安全/确认/如实报告规则
  assert.match(appJs, /用户偏好（优先于上述回答风格与格式，但不覆盖工具安全、确认与如实报告规则）/);
});

test("detectPptStyleIntent 只把真正的 hex 色值当风格意图", () => {
  const fnMatch = appJs.match(/function detectPptStyleIntent\(text\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "应能找到 detectPptStyleIntent");
  const detect = new Function(fnMatch[0] + "; return detectPptStyleIntent;")();
  assert.strictEqual(detect("用 #FF6600 做主色"), true);
  assert.strictEqual(detect("用 #f60 做主色"), true);
  assert.strictEqual(detect("参考 #1a2b3c4d 颜色"), true);
  assert.strictEqual(detect("第 #123 号文件"), false);
  assert.strictEqual(detect("做个 PPT 介绍公司"), false);
  assert.strictEqual(detect("极简风格"), true);
  assert.strictEqual(detect("cyberpunk deck"), true);
  assert.strictEqual(detect(""), false);
});

test("PPT 预览与组件抽取提示词不再写死布局数量与旧字号底线", () => {
  assert.doesNotMatch(appJs, /现有 8 个固定 layout/);
  assert.match(appJs, /现有 \$\{allLayouts\.filter\(\(l\) => l !== "freeform"\)\.length\} 个固定 layout/);
  assert.doesNotMatch(appJs, /正文 ≥24px/);
  assert.match(appJs, /正文 ≥28px（14pt）、标题 ≥40px（20pt）/);
  assert.match(appJs, /metric 数字 80-200px/);
});

test("素材打标提示词表述清晰", () => {
  assert.doesNotMatch(taggerJs, /不要任何解释、前缀或标点以外的内容/);
  assert.match(taggerJs, /不要输出标签以外的其他文字/);
});
