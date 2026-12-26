const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const bridgeCode = fs.readFileSync(path.join(__dirname, "../js/mcp-bridge.js"), "utf8");

function jsonResp(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitFor(fn, deadlineMs = 1000) {
  const end = Date.now() + deadlineMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("waitFor 超时");
    await sleep(5);
  }
}

function loadBridge({ host = "et", definitions = [], execImpl } = {}) {
  const requests = [];
  const resultBodies = [];
  const executed = [];
  const pollQueue = [];
  const pendingPolls = [];
  const store = {};
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    URL,
    crypto: { randomUUID: () => "11111111-2222-3333-4444-555555555555" },
    WpsAiRuntime: { proxyBase: () => "http://127.0.0.1:3890" },
    WpsAiStore: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    },
    WpsAiDocument: { getHostInfo: async () => ({ host, label: host }) },
    WpsAiToolRegistry: {
      listAll: () => definitions,
      getDefinition: (name) => definitions.find((d) => d.name === name) || null,
      execute: async (name, args) => {
        executed.push({ name, args });
        if (execImpl) return execImpl(name, args);
        return { ok: true, value: { host, name, args } };
      }
    },
    fetch: (url, opts = {}) => {
      requests.push({ url, opts });
      if (url.includes("/mcp/register")) return Promise.resolve(jsonResp({ ok: true, count: definitions.length }));
      if (url.includes("/mcp/result")) {
        resultBodies.push(JSON.parse(opts.body));
        return Promise.resolve(jsonResp({ ok: true }));
      }
      if (url.includes("/mcp/poll")) {
        const call = pollQueue.shift();
        if (call) return Promise.resolve(jsonResp({ ok: true, call }));
        return new Promise((resolve, reject) => {
          const entry = { resolve, reject };
          pendingPolls.push(entry);
          const sig = opts.signal;
          const onAbort = () => {
            const idx = pendingPolls.indexOf(entry);
            if (idx >= 0) pendingPolls.splice(idx, 1);
            const e = new Error("aborted"); e.name = "AbortError"; reject(e);
          };
          if (sig) {
            if (sig.aborted) onAbort();
            else sig.addEventListener("abort", onAbort, { once: true });
          }
        });
      }
      return Promise.resolve(jsonResp({ ok: true }));
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bridgeCode, sandbox, { filename: "js/mcp-bridge.js" });
  function pushCall(call) {
    const pending = pendingPolls.shift();
    if (pending) pending.resolve(jsonResp({ ok: true, call }));
    else pollQueue.push(call);
  }
  return { bridge: sandbox.WpsAiMcpBridge, requests, resultBodies, executed, pollQueue, pushCall };
}

test("mcp-bridge 注册与长轮询都携带实例 ID、宿主与活跃时间", async () => {
  const { bridge, requests } = loadBridge({
    host: "et",
    definitions: [{ name: "et_list_sheets", hosts: ["et"], description: "", parameters: { type: "object", properties: {} } }]
  });
  bridge.start();
  try {
    const reg = await waitFor(() => requests.find((r) => r.url.endsWith("/mcp/register")));
    const body = JSON.parse(reg.opts.body);
    assert.ok(body.instance && body.instance.startsWith("inst-"), "register 必须带实例 ID");
    assert.equal(body.host, "et");
    assert.equal(typeof body.activeAt, "number");
    assert.equal(body.tools.length, 1);

    const poll = await waitFor(() => requests.find((r) => r.url.includes("/mcp/poll")));
    const u = new URL(poll.url);
    assert.equal(u.searchParams.get("instance"), body.instance);
    assert.equal(u.searchParams.get("host"), "et");
    assert.ok(Number(u.searchParams.get("activeAt")) > 0);
  } finally {
    bridge.stop();
  }
});

test("mcp-bridge 只执行适用于本宿主的工具；被旧代理误派到别的宿主时直接拒绝", async () => {
  const defs = [
    { name: "et_list_sheets", hosts: ["et"], description: "", parameters: { type: "object", properties: {} } },
    { name: "wps_read_document", hosts: ["wps"], description: "", parameters: { type: "object", properties: {} } }
  ];
  const { bridge, pushCall, executed, resultBodies } = loadBridge({ host: "wps", definitions: defs });
  bridge.start();
  try {
    // 模拟旧版 proxy 把 et 工具按 FIFO 派给了 Word 面板
    pushCall({ callId: "c-et", name: "et_list_sheets", args: {} });
    await waitFor(() => resultBodies.find((r) => r.callId === "c-et"));
    assert.equal(executed.length, 0, "宿主不匹配的工具不得执行");
    const bad = resultBodies.find((r) => r.callId === "c-et");
    assert.equal(bad.ok, false);
    assert.match(bad.error, /仅适用于 et/);

    // 本宿主的 wps 工具正常执行
    pushCall({ callId: "c-wps", name: "wps_read_document", args: { from: 1 } });
    await waitFor(() => resultBodies.find((r) => r.callId === "c-wps"));
    assert.equal(executed.length, 1);
    assert.equal(executed[0].name, "wps_read_document");
    const good = resultBodies.find((r) => r.callId === "c-wps");
    assert.equal(good.ok, true);
  } finally {
    bridge.stop();
  }
});

test("mcp-bridge 通配工具在任意宿主可执行", async () => {
  const defs = [{ name: "get_host_info", hosts: ["*"], description: "", parameters: { type: "object", properties: {} } }];
  const { bridge, pushCall, executed, resultBodies } = loadBridge({ host: "et", definitions: defs });
  bridge.start();
  try {
    pushCall({ callId: "c-info", name: "get_host_info", args: {} });
    await waitFor(() => resultBodies.find((r) => r.callId === "c-info"));
    assert.equal(executed.length, 1);
    assert.equal(resultBodies.find((r) => r.callId === "c-info").ok, true);
  } finally {
    bridge.stop();
  }
});
