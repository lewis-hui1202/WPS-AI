const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const vm = require("node:vm");
const { spawn } = require("node:child_process");

function loadImageClient({ imageConfig, fetchImpl }) {
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "providers", "image.js"), "utf8");
  const window = {
    WpsAiRuntime: {
      proxyBase: () => "http://127.0.0.1:3890",
      forwardPrefix: () => "http://127.0.0.1:3890/forward/"
    },
    WpsAiProviderRegistry: {
      getImageConfig: () => imageConfig
    }
  };
  const factory = vm.runInThisContext(
    "(function(window, fetch, console, setInterval, clearInterval, DOMException){ " + code + "\n return window.WpsAiImage; })"
  );
  return factory(window, fetchImpl, console, setInterval, clearInterval, DOMException);
}

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForProxy(port, child) {
  const deadline = Date.now() + 5000;
  let lastErr = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (resp.ok) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastErr || new Error("proxy did not start");
}

function stopChild(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch (e) {}
      resolve();
    }, 1500);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill("SIGTERM"); } catch (e) { resolve(); }
  });
}

// 独立的 Volcengine V4 HMAC-SHA256 验证函数（用于核对代理签名输出）
function verifyVolcSignature({ method, path: uri, query, headers, body, accessKey, secretKey, region, service }) {
  const xDate = headers["x-date"];
  const shortDate = xDate.slice(0, 8);
  const contentSha256 = crypto.createHash("sha256").update(body, "utf8").digest("hex");
  assert.equal(headers["x-content-sha256"], contentSha256);
  const canonicalHeaders =
    `content-type:${headers["content-type"]}\n` +
    `host:${headers["host"]}\n` +
    `x-content-sha256:${contentSha256}\n` +
    `x-date:${xDate}\n`;
  const signedHeaders = "content-type;host;x-content-sha256;x-date";
  const canonicalRequest = [method, uri, query, canonicalHeaders, signedHeaders, contentSha256].join("\n");
  const canonicalRequestHash = crypto.createHash("sha256").update(canonicalRequest, "utf8").digest("hex");
  const credentialScope = `${shortDate}/${region}/${service}/request`;
  const stringToSign = ["HMAC-SHA256", xDate, credentialScope, canonicalRequestHash].join("\n");
  const hmac = (k, d) => crypto.createHmac("sha256", k).update(d, "utf8").digest();
  // 火山引擎 kDate 直接用原始 secretKey，不加前缀
  const kSigning = hmac(hmac(hmac(hmac(secretKey, shortDate), region), service), "request");
  const sig = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  const expected = `HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${sig}`;
  assert.equal(headers["authorization"], expected);
}

// ---------- 火山方舟 Ark Seedream ----------

test("generateImage: volc-seedream 将比例映射为 2K 像素，传 watermark，不传 n", async () => {
  const bodies = [];
  const fetchImpl = async (url, opts = {}) => {
    assert.equal(String(url), "https://ark.cn-beijing.volces.com/api/v3/images/generations");
    assert.equal(opts.headers.Authorization, "Bearer ark-test-key");
    const body = JSON.parse(opts.body);
    bodies.push(body);
    return {
      ok: true,
      json: async () => ({ data: [{ url: `https://ark.example.com/${bodies.length}.png` }] })
    };
  };
  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "volc-seedream",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "ark-test-key",
      model: "doubao-seedream-4-0-250828",
      defaultSize: "2K",
      watermark: false,
      useProxy: false
    },
    fetchImpl
  });

  const res = await image.generateImage({ prompt: "山水画", size: "16:9", n: 2 });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].model, "doubao-seedream-4-0-250828");
  assert.equal(bodies[0].size, "2560x1440");
  assert.equal(bodies[0].watermark, false);
  assert.equal(bodies[0].response_format, "url");
  assert.equal("n" in bodies[0], false);
  assert.deepEqual(res.map((x) => x.url), ["https://ark.example.com/1.png", "https://ark.example.com/2.png"]);
});

test("generateImage: volc-seedream 3.0 使用 1K 档像素，显式像素直接透传", async () => {
  const seen = [];
  const fetchImpl = async (url, opts = {}) => {
    seen.push(JSON.parse(opts.body).size);
    return { ok: true, json: async () => ({ data: [{ url: "https://ark.example.com/out.png" }] }) };
  };
  const baseCfg = {
    enabled: true,
    type: "volc-seedream",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiKey: "ark-key",
    model: "doubao-seedream-3-0-t2i-250415",
    useProxy: false
  };
  await loadImageClient({ imageConfig: baseCfg, fetchImpl }).generateImage({ prompt: "p", size: "16:9" });
  await loadImageClient({ imageConfig: baseCfg, fetchImpl }).generateImage({ prompt: "p", size: "1024x768" });
  assert.deepEqual(seen, ["1280x720", "1024x768"]);
});

test("editImage: volc-seedream 传 image dataURL，有 mask 时明确报错", async () => {
  const fetchImpl = async (url, opts = {}) => {
    const body = JSON.parse(opts.body);
    assert.equal(body.image, "data:image/png;base64,aW1n");
    assert.equal(body.watermark, true);
    return { ok: true, json: async () => ({ data: [{ url: "https://ark.example.com/edited.png" }] }) };
  };
  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "volc-seedream",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "ark-key",
      model: "doubao-seedream-4-0-250828",
      defaultSize: "2K",
      watermark: true,
      useProxy: false
    },
    fetchImpl
  });
  const res = await image.editImage({ imageDataUrl: "data:image/png;base64,aW1n", prompt: "换成水彩风" });
  assert.equal(res[0].url, "https://ark.example.com/edited.png");
  await assert.rejects(
    () => image.editImage({ imageDataUrl: "data:image/png;base64,aW1n", maskDataUrl: "data:image/png;base64,bWFzaw==", prompt: "重绘" }),
    /不支持 mask/
  );
});

// ---------- 即梦 AI 官方（火山引擎视觉智能 AK/SK） ----------

test("generateImage: jimeng 走本地代理提交+轮询，正确处理 in_queue → done 与 watermark", async () => {
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, opts = {}) => {
    assert.equal(String(url), "http://127.0.0.1:3890/jimeng-request");
    const req = JSON.parse(opts.body);
    calls.push(req);
    if (req.action === "CVSync2AsyncSubmitTask") {
      assert.equal(req.body.req_key, "jimeng_t2i_v40");
      assert.equal(req.body.width, 2560);
      assert.equal(req.body.height, 1440);
      assert.equal(req.body.force_single, true);
      return { ok: true, json: async () => ({ code: 10000, data: { task_id: "jm-task-1" } }) };
    }
    if (req.action === "CVSync2AsyncGetResult") {
      polls += 1;
      const reqJson = JSON.parse(req.body.req_json);
      assert.equal(reqJson.return_url, true);
      assert.equal(reqJson.logo_info.add_logo, false);
      if (polls < 2) {
        return { ok: true, json: async () => ({ code: 10000, data: { status: "in_queue" } }) };
      }
      return {
        ok: true,
        json: async () => ({ code: 10000, data: { status: "done", image_urls: ["https://jm.example.com/1.png"] } })
      };
    }
    throw new Error("unexpected action " + req.action);
  };
  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "jimeng",
      baseUrl: "https://visual.volcengineapi.com",
      accessKey: "AKTEST",
      secretKey: "SKTEST",
      region: "cn-north-1",
      model: "jimeng_t2i_v40",
      defaultSize: "1:1",
      defaultResolution: "2K",
      watermark: false
    },
    fetchImpl
  });

  const res = await image.generateImage({ prompt: "赛博朋克猫咪", size: "16:9" });
  assert.deepEqual(res, [{ url: "https://jm.example.com/1.png", b64: null, revisedPrompt: null }]);
  assert.equal(polls, 2);
});

test("generateImage: jimeng v3.1 使用 1K 档像素，binary_data_base64 自动落地", async () => {
  const fetchImpl = async (url, opts = {}) => {
    const s = String(url);
    if (s.endsWith("/jimeng-request")) {
      const req = JSON.parse(opts.body);
      if (req.action === "CVSync2AsyncSubmitTask") {
        assert.equal(req.body.req_key, "jimeng_t2i_v31");
        assert.equal(req.body.width, 1328);
        assert.equal(req.body.height, 1328);
        assert.equal("force_single" in req.body, false);
        return { ok: true, json: async () => ({ code: 10000, data: { task_id: "jm-v31" } }) };
      }
      return { ok: true, json: async () => ({ code: 10000, data: { status: "done", binary_data_base64: ["iVBORw0KGgo="] } }) };
    }
    if (s.endsWith("/upload-image")) {
      return { ok: true, json: async () => ({ path: "/tmp/jimeng_out.png" }) };
    }
    throw new Error("unexpected fetch " + s);
  };
  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "jimeng",
      accessKey: "AKTEST",
      secretKey: "SKTEST",
      model: "jimeng_t2i_v31",
      defaultSize: "1:1"
    },
    fetchImpl
  });
  const res = await image.generateImage({ prompt: "茶杯" });
  assert.equal(res[0].url, "/tmp/jimeng_out.png");
});

test("generateImage: jimeng 缺少 AK/SK 或业务错误码时抛出可读错误", async () => {
  const missing = loadImageClient({
    imageConfig: { enabled: true, type: "jimeng", accessKey: "", secretKey: "" },
    fetchImpl: async () => { throw new Error("should not fetch"); }
  });
  await assert.rejects(() => missing.generateImage({ prompt: "p" }), /AccessKey ID.*SecretAccessKey/);

  const bizErr = loadImageClient({
    imageConfig: { enabled: true, type: "jimeng", accessKey: "AK", secretKey: "SK", model: "jimeng_t2i_v40" },
    fetchImpl: async () => ({ ok: true, json: async () => ({ code: 50411, message: "content blocked" }) })
  });
  await assert.rejects(() => bizErr.generateImage({ prompt: "p" }), /50411.*content blocked/);
});

test("editImage: jimeng 明确拒绝抠图/编辑", async () => {
  const image = loadImageClient({
    imageConfig: { enabled: true, type: "jimeng", accessKey: "AK", secretKey: "SK" },
    fetchImpl: async () => ({ ok: true, json: async () => ({}) })
  });
  await assert.rejects(
    () => image.editImage({ imageDataUrl: "data:image/png;base64,aGk=", prompt: "去背景" }),
    /即梦 AI 官方.*不支持抠图/
  );
});

// ---------- proxy /jimeng-request 端到端签名测试 ----------

test("proxy /jimeng-request 使用火山引擎 SigV4 正确签名并拦截非法 Action", async (t) => {
  let received = null;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8")
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 10000, data: { task_id: "signed-ok" } }));
    });
  });
  const upstreamPort = await listen(upstream);
  t.after(() => new Promise((resolve) => upstream.close(resolve)));

  const proxyPort = await freePort();
  const proxyScript = path.join(__dirname, "..", "tools", "proxy-server.js");
  const child = spawn(process.execPath, [proxyScript], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PROXY_PORT: String(proxyPort), PROXY_PORT_LADDER_SIZE: "1" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => stopChild(child));
  await waitForProxy(proxyPort, child);

  const reqBody = { req_key: "jimeng_t2i_v40", prompt: "一只猫", width: 2048, height: 2048, seed: -1 };
  const resp = await fetch(`http://127.0.0.1:${proxyPort}/jimeng-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      region: "cn-north-1",
      service: "cv",
      action: "CVSync2AsyncSubmitTask",
      version: "2022-08-31",
      accessKey: "AK_DEMO_123",
      secretKey: "SK_DEMO_SECRET",
      body: reqBody
    })
  });
  const data = await resp.json();
  assert.equal(resp.status, 200);
  assert.equal(data.data.task_id, "signed-ok");
  assert.equal(received.method, "POST");
  assert.equal(received.url, "/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31");
  verifyVolcSignature({
    method: "POST",
    path: "/",
    query: "Action=CVSync2AsyncSubmitTask&Version=2022-08-31",
    headers: received.headers,
    body: received.body,
    accessKey: "AK_DEMO_123",
    secretKey: "SK_DEMO_SECRET",
    region: "cn-north-1",
    service: "cv"
  });

  // 非法 Action 应被拦截
  const badAction = await fetch(`http://127.0.0.1:${proxyPort}/jimeng-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessKey: "AK", secretKey: "SK", action: "DeleteAccount" })
  });
  assert.equal(badAction.status, 400);

  // 缺 AK/SK 应返回 400
  const missingCred = await fetch(`http://127.0.0.1:${proxyPort}/jimeng-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "CVSync2AsyncSubmitTask" })
  });
  assert.equal(missingCred.status, 400);
});

// ---------- 接线断言 ----------

test("接线：registry 内置 volc-seedream/jimeng + app.js UI/测试/抠图支持", () => {
  const reg = fs.readFileSync(path.join(__dirname, "..", "js", "providers", "registry.js"), "utf8");
  assert.match(reg, /id: "volc-seedream", type: "volc-seedream"/);
  assert.match(reg, /id: "jimeng", type: "jimeng"/);

  const appJs = fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8");
  assert.match(appJs, /p\.type === "volc-seedream"/);
  assert.match(appJs, /p\.type === "jimeng"/);
  assert.match(appJs, /if \(entry\.type === "jimeng"\) return testJimengConnectivity\(entry\)/);
  assert.match(appJs, /"toapis", "codex-bridge", "openai", "openrouter", "boogu", "volc-seedream", "jimeng"/);
  // jimeng 不在支持抠图的渠道列表，volc-seedream 在
  assert.match(appJs, /\["codex-oauth", "codex-bridge", "toapis", "openai", "openrouter", "volc-seedream"\]\.includes\(imageProviderType\)/);
});
