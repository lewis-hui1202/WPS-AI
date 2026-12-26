const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");

function section(start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `找不到起点 ${start}`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `找不到终点 ${end}`);
  return source.slice(from, to);
}

function providerRegistry(listModels) {
  return { buildProvider: (config) => ({ listModels: () => listModels(config) }) };
}

function chatContext(ctx) {
  const full = Object.assign({
    global: {
      WpsAiRuntime: { proxyBase: () => "http://127.0.0.1:3890" },
      WpsAiProviderRegistry: providerRegistry(ctx.listModels)
    }
  }, ctx);
  vm.runInNewContext(section("  function combineProxyDirectError(", "  async function fetchSpecificProviderModels("), full);
  return full;
}

test("listChatModelsAutoProxy 同时失败时保留代理的真实报错，不只剩直连的 CORS 错误", async () => {
  const ctx = chatContext({
    listModels: (config) => {
      if (config.useProxy) throw new Error("获取模型列表失败：404 Not Found");
      throw new TypeError("Failed to fetch");
    }
  });
  const entry = { id: "custom", type: "openai", enabled: true, apiKey: "k", baseUrl: "https://magpie.example/v1", defaultModel: "" };
  await assert.rejects(
    () => ctx.listChatModelsAutoProxy(entry),
    (error) => {
      assert.match(error.message, /本地代理（http:\/\/127\.0\.0\.1:3890）失败：获取模型列表失败：404 Not Found/);
      assert.match(error.message, /直连重试失败：Failed to fetch/);
      assert.equal(error.proxyError?.message, "获取模型列表失败：404 Not Found");
      assert.equal(error.directError?.message, "Failed to fetch");
      return true;
    }
  );
});

test("listChatModelsAutoProxy 代理失败但直连成功时仍正常返回直连结果", async () => {
  const ctx = chatContext({
    listModels: (config) => {
      if (config.useProxy) throw new Error("本地代理未启动");
      return Promise.resolve(["direct-model"]);
    }
  });
  const entry = { id: "custom", type: "openai", enabled: true, apiKey: "k", baseUrl: "https://open.example/v1", defaultModel: "" };
  const result = await ctx.listChatModelsAutoProxy(entry);
  assert.deepEqual(Array.from(result.models), ["direct-model"]);
  assert.equal(result.useProxy, false);
});

test("fetchSpecificProviderModels 失败提示里如实带上代理错误", async () => {
  const messages = [];
  const health = [];
  const ctx = {
    global: {
      WpsAiRuntime: { proxyBase: () => "http://127.0.0.1:3890" },
      WpsAiProviderRegistry: providerRegistry((config) => {
        if (config.useProxy) throw new Error("模型接口返回空列表");
        throw new TypeError("Load failed");
      })
    },
    setBusy: () => {},
    showMessage: (text, type) => messages.push({ text, type }),
    persistSettings: () => {},
    modelsByProvider: {},
    persistModelsCache: () => {},
    populateModelSelector: () => {},
    recordProviderHealth: (id, info) => health.push({ id, info }),
    renderChatProvidersList: () => {},
    renderProviderState: () => {},
    clearUnavailableCodexDefault: () => false,
    i18nT: (text) => text,
    els: { chatProvidersList: { querySelectorAll: () => [] } },
    Date
  };
  vm.runInNewContext(section("  function combineProxyDirectError(", "  async function testSpecificProvider("), ctx);
  const entry = { id: "magpie", label: "magpie", type: "openai", enabled: true, apiKey: "k", baseUrl: "https://magpie.example/v1", defaultModel: "" };
  await ctx.fetchSpecificProviderModels(entry);
  const last = messages[messages.length - 1];
  assert.equal(last.type, "error");
  assert.match(last.text, /供应商「magpie」测试失败：本地代理（http:\/\/127\.0\.0\.1:3890）失败：模型接口返回空列表；直连重试失败：Load failed/);
  assert.match(health[0].info.error, /模型接口返回空列表/);
});

test("fetchImageModelsAutoProxy 同时失败时也如实带上代理错误", async () => {
  const ctx = {
    global: {
      WpsAiRuntime: { forwardPrefix: () => "http://127.0.0.1:3890/forward/", proxyBase: () => "http://127.0.0.1:3890" }
    },
    fetch: () => Promise.reject(new TypeError("Failed to fetch"))
  };
  vm.runInNewContext(
    section("  function combineProxyDirectError(", "  // 测试某条 chatProvider 的连通性")
      + section("  async function fetchImageModelsWithProxyMode(", "  // Boogu 等本地生图服务没有 /models"),
    ctx
  );
  const entry = { id: "img", label: "img", type: "openai", baseUrl: "https://img.example/v1", apiKey: "k" };
  await assert.rejects(
    () => ctx.fetchImageModelsAutoProxy(entry),
    (error) => {
      assert.match(error.message, /本地代理（http:\/\/127\.0\.0\.1:3890）失败：Failed to fetch；直连重试失败：Failed to fetch/);
      return true;
    }
  );
});
