const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const GLM = "glm-5.3";
const DEEPSEEK = "deepseek-v4.1-flash-1017";
const KEY = "lingxi_ai_thinking_level_v1";
const APP_SRC = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");

function fakeStore(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem(key) { return m.has(key) ? m.get(key) : null; },
    setItem(key, value) { m.set(key, String(value)); }
  };
}

// 用假 store 加载真实模块；能力探测只认 GLM-5.3 不支持关闭。
function load(store) {
  const code = fs.readFileSync(path.join(__dirname, "../js/chat/thinking-level.js"), "utf8");
  const sandbox = {
    window: {
      WpsAiStore: store,
      WpsAiCapabilities: {
        thinkingOffFallback(modelId) {
          return /glm[-_ ]?5[._]3/i.test(String(modelId || "")) ? "low" : null;
        }
      }
    }
  };
  vm.runInNewContext(code, sandbox, { filename: "thinking-level.js" });
  return sandbox.window.WpsAiChatThinkingLevel;
}

function plain(value) { return JSON.parse(JSON.stringify(value)); }

test("GLM-5.3 的「关」只临时回退 low，不覆盖全局偏好", () => {
  const store = fakeStore({ [KEY]: "off" });
  const thinking = load(store);

  const resolved = thinking.resolve(thinking.read(), GLM);
  assert.deepEqual(plain(resolved), { preference: "off", level: "low", forced: "low" });
  assert.equal(store.getItem(KEY), "off");
});

test("切到 GLM-5.3 再切回支持关闭的模型，偏好始终是「关」", () => {
  const store = fakeStore({ [KEY]: "off" });
  const thinking = load(store);

  // 切到 GLM-5.3：本轮实际用 low，但存储不动
  assert.equal(thinking.resolve(thinking.read(), GLM).level, "low");
  assert.equal(store.getItem(KEY), "off");

  // 切回 DeepSeek：恢复「关」，存储仍是 off
  const back = thinking.resolve(thinking.read(), DEEPSEEK);
  assert.deepEqual(plain(back), { preference: "off", level: "off", forced: null });
  assert.equal(store.getItem(KEY), "off");
});

test("非「关」档位切换模型时不受影响", () => {
  const store = fakeStore({ [KEY]: "high" });
  const thinking = load(store);

  const resolved = thinking.resolve(thinking.read(), GLM);
  assert.deepEqual(plain(resolved), { preference: "high", level: "high", forced: null });
  assert.equal(store.getItem(KEY), "high");
});

test("用户显式写入「关」后，GLM-5.3 的临时回退不会改写它", () => {
  const store = fakeStore();
  const thinking = load(store);

  assert.equal(thinking.write("off"), true);
  assert.equal(store.getItem(KEY), "off");
  assert.equal(thinking.resolve(thinking.read(), GLM).level, "low");
  assert.equal(store.getItem(KEY), "off");
});

test("非法存储值回退 default；write 拒绝非法档位", () => {
  const store = fakeStore({ [KEY]: "turbo" });
  const thinking = load(store);

  assert.equal(thinking.read(), "default");
  assert.equal(thinking.write("turbo"), false);
  assert.equal(store.getItem(KEY), "turbo");

  assert.equal(thinking.write("medium"), true);
  assert.equal(store.getItem(KEY), "medium");
});

test("app.js 的模型切换/发送路径不再写回思考偏好（回归护栏）", () => {
  // 原 bug 就出在 app.js 的 applyThinkingOffFallback：遇到 GLM-5.3 时把 low 写回全局。
  assert.equal(APP_SRC.includes("applyThinkingOffFallback"), false);

  // 模型切换只做提示，不能再出现写入。
  const match = APP_SRC.match(/function notifyThinkingFallbackForActiveModel\(\) \{[\s\S]*?\n  \}/);
  assert.ok(match, "找不到 notifyThinkingFallbackForActiveModel");
  assert.doesNotMatch(match[0], /writeThinkingLevel|WpsAiChatThinkingLevel\.write/);

  // writeThinkingLevel 只允许出现在「定义」和「用户显式点选菜单」两处。
  assert.equal((APP_SRC.match(/writeThinkingLevel\(/g) || []).length, 2);
});
