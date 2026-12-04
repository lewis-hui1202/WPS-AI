const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadModules(options = {}) {
  const sandbox = {
    window: {},
    console
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.WpsAiCapabilities = options.capabilities || undefined;
  sandbox.window.WpsAiProviderRegistry = options.registry || undefined;
  vm.createContext(sandbox);
  for (const f of ["js/providers/tool-images.js"]) {
    const code = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    vm.runInContext(code, sandbox);
  }
  return sandbox.window.WpsAiToolImages;
}

test("图片队列：queue → drain 取走并清空，非法 dataUrl 被拒绝", () => {
  const api = loadModules();
  assert.equal(api.queue({ dataUrl: "not-an-image" }), false);
  assert.equal(api.queue({ dataUrl: "https://example.com/a.png" }), false);
  assert.equal(api.queue({ dataUrl: "data:image/png;base64,AAAA", label: "第 1 张" }), true);
  assert.equal(api.pendingCount(), 1);
  const drained = api.drain();
  assert.equal(drained.length, 1);
  assert.equal(drained[0].label, "第 1 张");
  assert.equal(api.pendingCount(), 0);
  assert.deepEqual(api.drain(), []);
});

test("图片队列：单轮最多 3 张，clear 可重置", () => {
  const api = loadModules();
  for (let i = 1; i <= 3; i += 1) {
    assert.equal(api.queue({ dataUrl: `data:image/png;base64,AAAA${i}` }), true);
  }
  assert.equal(api.queue({ dataUrl: "data:image/png;base64,BBBB" }), false);
  api.clear();
  assert.equal(api.pendingCount(), 0);
  assert.equal(api.queue({ dataUrl: "data:image/png;base64,CCCC" }), true);
});

test("图片消息：OpenAI 风格 part 与 Responses item 结构正确", () => {
  const api = loadModules();
  const images = [
    { dataUrl: "data:image/png;base64,AAAA", label: "第 1 张内嵌图片" },
    { dataUrl: "data:image/jpeg;base64,BBBB", label: "第 2 张浮动图片" }
  ];
  const msg = api.buildUserMessage(images);
  assert.equal(msg.role, "user");
  assert.equal(msg.content[0].type, "text");
  assert.match(msg.content[0].text, /第 1 张内嵌图片/);
  assert.equal(msg.content[1].type, "image_url");
  assert.equal(msg.content[1].image_url.url, images[0].dataUrl);
  assert.equal(msg.content[2].type, "image_url");

  const item = api.buildResponsesMessage(images);
  assert.equal(item.type, "message");
  assert.equal(item.role, "user");
  assert.equal(item.content[0].type, "input_text");
  assert.equal(item.content[1].type, "input_image");
  assert.equal(item.content[1].image_url, images[0].dataUrl);
});

test("能力检测：取当前选中模型，不支持图像时返回 false", () => {
  const calls = [];
  const api = loadModules({
    registry: {
      loadSettings: () => ({ activeChatModel: "openai::deepseek-chat" }),
      parseActiveChatModel: (v) => {
        const s = String(v || "");
        const i = s.indexOf("::");
        return i >= 0 ? { providerId: s.slice(0, i), modelId: s.slice(i + 2) } : { providerId: "", modelId: s };
      },
      getActiveConfig: () => ({ id: "openai", defaultModel: "deepseek-chat" })
    },
    capabilities: {
      getCapabilities: (modelId, providerId) => {
        calls.push({ modelId, providerId });
        return { image: /vision|gpt-4o|claude/.test(modelId), pdf: false, thinking: false, tools: true };
      }
    }
  });
  assert.deepEqual(api.activeChatModel(), { providerId: "openai", modelId: "deepseek-chat" });
  assert.equal(api.supportsImageInput(), false);
  assert.deepEqual(calls[0], { modelId: "deepseek-chat", providerId: "openai" });
});

test("能力检测：模型名未知时放行，避免误挡自建网关", () => {
  const api = loadModules({
    registry: {
      loadSettings: () => ({ activeChatModel: "" }),
      parseActiveChatModel: () => ({ providerId: "", modelId: "" }),
      getActiveConfig: () => ({ id: "x", defaultModel: "" })
    },
    capabilities: { getCapabilities: () => ({ image: false }) }
  });
  assert.equal(api.supportsImageInput(), true);
});

test("本轮实际模型优先于 settings：setTurnModel 修正旧 activeChatModel 的误判", () => {
  const api = loadModules({
    registry: {
      loadSettings: () => ({ activeChatModel: "custom::Sage-S2.1-Flash" }),
      parseActiveChatModel: (v) => {
        const s = String(v || "");
        const i = s.indexOf("::");
        return i >= 0 ? { providerId: s.slice(0, i), modelId: s.slice(i + 2) } : { providerId: "", modelId: s };
      },
      getActiveConfig: () => ({ id: "custom", defaultModel: "Sage-S2.1-Flash" })
    },
    capabilities: {
      getCapabilities: (modelId) => ({ image: /deepseek-v4/.test(modelId) })
    }
  });
  // settings 里还是旧模型 → 被误判为不支持图片
  assert.equal(api.supportsImageInput(), false);
  api.setTurnModel({ providerId: "custom", modelId: "deepseek-v4.1-flash-1017" });
  assert.deepEqual(api.activeChatModel(), { providerId: "custom", modelId: "deepseek-v4.1-flash-1017" });
  assert.equal(api.supportsImageInput(), true);
  api.clearTurnModel();
  assert.equal(api.supportsImageInput(), false);
});
