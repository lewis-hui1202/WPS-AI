const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadCapabilities() {
  const code = fs.readFileSync(path.join(__dirname, "../js/providers/capabilities.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "capabilities.js" });
  return sandbox.window.WpsAiCapabilities;
}

test("detects local Ollama thinking models", () => {
  const capabilities = loadCapabilities();
  assert.equal(capabilities.supportsThinking("qwen3.5:9b"), true);
  assert.equal(capabilities.supportsThinking("qwen35:9b"), true);
  assert.equal(capabilities.supportsThinking("openbmb/minicpm5:latest"), true);
});

test("detects local Ollama vision models without enabling text-only ones", () => {
  const capabilities = loadCapabilities();
  assert.equal(capabilities.supportsImage("qwen3.5:9b"), true);
  assert.equal(capabilities.supportsImage("qwen35:9b"), true);
  assert.equal(capabilities.supportsImage("openbmb/minicpm5:latest"), false);
});

test("provider capability overrides take precedence over model-name guesses", () => {
  const capabilities = loadCapabilities();
  capabilities.setCapabilityOverrides("ollama", [
    { modelId: "plain-local:latest", capabilities: { image: true, thinking: true, tools: false } },
    { modelId: "qwen3.5:9b", capabilities: { image: false } }
  ]);

  assert.equal(capabilities.getCapabilities("plain-local:latest", "ollama").image, true);
  assert.equal(capabilities.getCapabilities("plain-local:latest", "ollama").thinking, true);
  assert.equal(capabilities.getCapabilities("plain-local:latest", "ollama").tools, false);
  assert.equal(capabilities.getCapabilities("qwen3.5:9b", "ollama").image, false);
  assert.equal(capabilities.getCapabilities("qwen3.5:9b").image, true);
});

test("Kimi K3+ 原生多模态识别为图片模型；K2 及更早不误报", () => {
  const capabilities = loadCapabilities();
  // K3（2026-07 起）原生多模态
  assert.equal(capabilities.supportsImage("kimi-k3"), true);
  assert.equal(capabilities.supportsImage("kimi-k4"), true);
  assert.equal(capabilities.supportsImage("kimi-k10"), true);
  // 视觉专用变体历来支持
  assert.equal(capabilities.supportsImage("kimi-vl"), true);
  // K2 及更早是纯文本，别误报（否则会把图片发过去被服务端拒）
  assert.equal(capabilities.supportsImage("kimi-k2"), false);
  assert.equal(capabilities.supportsImage("kimi-k2-instruct"), false);
  assert.equal(capabilities.supportsImage("moonshot-v1-8k"), false);
  assert.equal(capabilities.supportsImage("kimi-latest"), false);
});

test("DeepSeek V4.1 Flash：默认思考，关闭时必须显式下发 thinking.type=disabled", () => {
  const capabilities = loadCapabilities();
  const model = "deepseek-v4.1-flash-1017";
  assert.equal(capabilities.supportsThinking(model), true);
  assert.equal(capabilities.supportsThinking("deepseek-flash"), true);
  // 带供应商前缀的写法也要识别
  assert.equal(capabilities.supportsThinking("deepseek-ai/DeepSeek-V4.1-Flash-1017"), true);
  // 非 V4 的 deepseek-chat 不应被误判成思考模型
  assert.equal(capabilities.supportsThinking("deepseek-chat"), false);

  // 关：省略参数会被服务端按默认 high 继续思考，必须显式 disabled
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", null, model))),
    { thinking: { type: "disabled" } }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "off", model))),
    { thinking: { type: "disabled" } }
  );
  // 开：thinking.enabled + reasoning_effort（低/中/高 → low/high/max）
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "low", model))),
    { thinking: { type: "enabled" }, reasoning_effort: "low" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "medium", model))),
    { thinking: { type: "enabled" }, reasoning_effort: "high" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "high", model))),
    { thinking: { type: "enabled" }, reasoning_effort: "max" }
  );
  // DeepSeek 支持关闭，不应被当成「始终思考」模型
  assert.equal(capabilities.thinkingOffFallback(model), null);
  // 显式「默认」：完全不发送思考参数
  assert.equal(capabilities.buildThinkingParams("openai", "default", model), null);
});

test("GLM-5.3：始终开启思考，关闭请求临时降级为 low", () => {
  const capabilities = loadCapabilities();
  const model = "glm-5.3";
  assert.equal(capabilities.supportsThinking(model), true);
  assert.equal(capabilities.supportsThinking("zhipu/glm-5.3"), true);
  assert.equal(capabilities.thinkingOffFallback(model), "low");

  // 关：没有关闭开关，请求参数临时降级成最低档 low（不发送 thinking 字段）
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", null, model))),
    { reasoning_effort: "low" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "off", model))),
    { reasoning_effort: "low" }
  );
  // 低/中/高 → low/high/max
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "low", model))),
    { reasoning_effort: "low" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "medium", model))),
    { reasoning_effort: "high" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "high", model))),
    { reasoning_effort: "max" }
  );
  assert.equal("thinking" in capabilities.buildThinkingParams("openai", "high", model), false);
  // 显式「默认」：不发送 reasoning_effort，让 GLM 使用自己的默认 max
  assert.equal(capabilities.buildThinkingParams("openai", "default", model), null);
});

test("Qwen3.8-27B：关闭用 chat_template_kwargs，档位低/中/高 → low/medium/xhigh", () => {
  const capabilities = loadCapabilities();
  const model = "qwen3.8-27b";
  assert.equal(capabilities.supportsThinking(model), true);
  assert.equal(capabilities.supportsThinking("Qwen3.8-27B-FP8"), true);
  // Qwen 支持关闭，不需要降级提示
  assert.equal(capabilities.thinkingOffFallback(model), null);

  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", null, model))),
    { chat_template_kwargs: { enable_thinking: false } }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "off", model))),
    { chat_template_kwargs: { enable_thinking: false } }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "low", model))),
    { reasoning_effort: "low" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "medium", model))),
    { reasoning_effort: "medium" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(capabilities.buildThinkingParams("openai", "high", model))),
    { reasoning_effort: "xhigh" }
  );
  // 显式「默认」：不发送 chat_template_kwargs / reasoning_effort
  assert.equal(capabilities.buildThinkingParams("openai", "default", model), null);
});

test("普通 OpenAI 兼容模型关闭思考时仍不塞思考参数（避免严格网关 400）", () => {
  const capabilities = loadCapabilities();
  assert.equal(capabilities.buildThinkingParams("openai", null, "gpt-4o"), null);
  assert.equal(capabilities.buildThinkingParams("openai", "high", "gpt-4o"), null);
});

test("能力覆盖分层：models.dev 全局 + 供应商专属按键合并（专属胜出，其余保留全局）", () => {
  const caps = loadCapabilities();
  // models.dev 用全局键铺满四项
  caps.setCapabilityOverride("", "acme-1", { image: false, pdf: true, tools: true, thinking: false });
  // 用户手动只改 image=true（供应商专属）
  caps.setCapabilityOverride("myprov", "acme-1", { image: true });
  const c = caps.getCapabilities("acme-1", "myprov");
  assert.equal(c.image, true, "专属 image 覆盖全局");
  assert.equal(c.pdf, true, "全局 pdf 仍生效（未被专属清掉）");
  assert.equal(c.tools, true);
  // 换个没有专属覆盖的 provider → 只吃全局
  assert.equal(caps.getCapabilities("acme-1", "other").image, false);
});

test("clearCapabilityOverride：清单键回到下层；清整条回到全局/正则", () => {
  const caps = loadCapabilities();
  caps.setCapabilityOverride("", "acme-2", { image: false });
  caps.setCapabilityOverride("p", "acme-2", { image: true, pdf: true });
  assert.equal(caps.getCapabilities("acme-2", "p").image, true);
  // 只清 image 键 → 回到全局 image:false，pdf 专属仍在
  caps.clearCapabilityOverride("p", "acme-2", "image");
  assert.equal(caps.getCapabilities("acme-2", "p").image, false);
  assert.equal(caps.getCapabilities("acme-2", "p").pdf, true);
  // 清整条 → pdf 也回落（全局没 pdf → 走正则，acme-2 正则判 false）
  caps.clearCapabilityOverride("p", "acme-2");
  assert.equal(caps.getCapabilities("acme-2", "p").pdf, false);
});

test("学到的 force-off 纠正 models.dev 假阳性（⑤ 的内核）", () => {
  const caps = loadCapabilities();
  // 目录说支持图片
  caps.setCapabilityOverride("", "acme-omni", { image: true });
  assert.equal(caps.getCapabilities("acme-omni", "gw").image, true);
  // 但该网关实际拒绝了 → 学到专属 image:false
  caps.setCapabilityOverride("gw", "acme-omni", { image: false });
  assert.equal(caps.getCapabilities("acme-omni", "gw").image, false, "专属 force-off 压过全局");
  // 别的网关不受影响
  assert.equal(caps.getCapabilities("acme-omni", "gw2").image, true);
});
