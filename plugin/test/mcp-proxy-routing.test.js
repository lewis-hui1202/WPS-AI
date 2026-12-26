const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TOOLS = [
  { name: "et_list_sheets", hosts: ["et"], description: "[host: et] 列出工作表", parameters: { type: "object", properties: {} } },
  { name: "et_read_range", hosts: ["et"], description: "[host: et] 读取区域", parameters: { type: "object", properties: {} } },
  { name: "wps_read_document", hosts: ["wps"], description: "[host: wps] 读取文档", parameters: { type: "object", properties: {} } },
  { name: "get_host_info", hosts: ["*"], description: "[host: any] 宿主信息", parameters: { type: "object", properties: {} } }
];

test("proxy /mcp/* 端到端：et / wps 两个面板同时长轮询时按宿主与活跃度正确路由", { timeout: 30000 }, async (t) => {
  const port = 4500 + Math.floor(Math.random() * 400);
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "lingxi-mcp-proxy-"));
  const child = spawn(process.execPath, ["--experimental-sqlite", path.join(__dirname, "../tools/proxy-server.js")], {
    env: Object.assign({}, process.env, {
      PROXY_PORT: String(port),
      PROXY_PORT_LADDER_SIZE: "1",
      USERPROFILE: tmpHome,
      HOME: tmpHome
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let logs = "";
  child.stdout.on("data", (b) => { logs += String(b); });
  child.stderr.on("data", (b) => { logs += String(b); });
  const aborts = [];
  t.after(() => {
    for (const ac of aborts) { try { ac.abort(); } catch (e) {} }
    try { child.kill("SIGTERM"); } catch (e) {}
    try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch (e) {}
  });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      const r = await fetch(base + "/healthz");
      if (r.ok) break;
    } catch (e) {}
    if (Date.now() > deadline) throw new Error("proxy 未启动：" + logs.slice(-1000));
    await sleep(100);
  }

  const post = async (p, body) => {
    const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const register = (instance, host, activeAt) => post("/mcp/register", { tools: TOOLS, instance, host, activeAt });
  const holdPoll = (instance, host, activeAt) => {
    const ac = new AbortController();
    aborts.push(ac);
    const promise = fetch(`${base}/mcp/poll?instance=${instance}&host=${host}&activeAt=${activeAt}`, { signal: ac.signal })
      .then((r) => r.json())
      .catch((e) => {
        if (e?.name === "AbortError") return null; // 测试收尾时主动取消长轮询
        throw e;
      });
    return { promise, ac };
  };
  const reply = (callId, value) => post("/mcp/result", { callId, ok: true, value });

  await register("et-1", "et", 200);
  await register("wps-1", "wps", 100);
  const st = await (await fetch(base + "/mcp/status")).json();
  assert.equal(st.pluginAlive, true);
  assert.equal(st.activeHost, "et");
  assert.deepEqual(st.hosts.sort(), ["et", "wps"]);

  // 1) et_* 工具：两个面板都挂着 poll，调用只能落到 et 面板
  const etPoll = holdPoll("et-1", "et", 200);
  const wpsPoll = holdPoll("wps-1", "wps", 100);
  let wpsGot = null;
  wpsPoll.promise.then((j) => { wpsGot = j; });
  await sleep(150);

  const callPromise = post("/mcp/call", { name: "et_list_sheets", args: {} });
  const got1 = await Promise.race([etPoll.promise, sleep(2000).then(() => null)]);
  assert.ok(got1 && got1.call, "et 面板应收到 et_list_sheets：" + logs.slice(-500));
  assert.equal(got1.call.name, "et_list_sheets");
  await sleep(100);
  assert.equal(wpsGot, null, "Word 面板不应收到表格工具");
  await reply(got1.call.callId, { sheets: ["销售数据"] });
  const res1 = await callPromise;
  assert.equal(res1.status, 200);
  assert.equal(res1.body.ok, true);
  assert.deepEqual(res1.body.value, { sheets: ["销售数据"] });

  // 2) wps_* 工具：只落到 Word 面板
  const etPoll2 = holdPoll("et-1", "et", 200);
  let etGot2 = null;
  etPoll2.promise.then((j) => { etGot2 = j; });
  await sleep(150);
  const call2 = post("/mcp/call", { name: "wps_read_document", args: {} });
  const got2 = await Promise.race([wpsPoll.promise, sleep(2000).then(() => null)]);
  assert.ok(got2 && got2.call, "wps 面板应收到 wps_read_document：" + logs.slice(-500));
  assert.equal(got2.call.name, "wps_read_document");
  await sleep(100);
  assert.equal(etGot2, null, "表格面板不应收到 Word 工具");
  await reply(got2.call.callId, { paragraphs: [] });
  const res2 = await call2;
  assert.equal(res2.body.ok, true);

  // 3) 通配工具 get_host_info：最近处理过调用的 wps 面板变为活跃，应稳定回到 wps 面板
  const wpsPoll2 = holdPoll("wps-1", "wps", 100);
  await sleep(150);
  const call3 = post("/mcp/call", { name: "get_host_info", args: {} });
  const got3 = await Promise.race([wpsPoll2.promise, sleep(2000).then(() => null)]);
  assert.ok(got3 && got3.call, "最近活跃的 wps 面板应收到 get_host_info：" + logs.slice(-500));
  assert.equal(got3.call.name, "get_host_info");
  await sleep(100);
  assert.equal(etGot2, null, "通配工具在结果回传前也不应再投给 et 面板");
  await reply(got3.call.callId, { host: "wps", document: "MCP联调副本.docx" });
  const res3 = await call3;
  assert.equal(res3.body.ok, true);
  assert.equal(res3.body.value.host, "wps");
});
