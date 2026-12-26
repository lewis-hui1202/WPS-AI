const test = require("node:test");
const assert = require("node:assert");
const { createMcpRouter } = require("../tools/mcp-router.js");

const TOOLS_ET = [
  { name: "et_list_sheets", hosts: ["et"] },
  { name: "et_read_range", hosts: ["et"] }
];
const TOOLS_WPS = [
  { name: "wps_read_document", hosts: ["wps"] }
];
const TOOLS_ALL = [
  { name: "et_list_sheets", hosts: ["et"] },
  { name: "et_read_range", hosts: ["et"] },
  { name: "wps_read_document", hosts: ["wps"] },
  { name: "get_host_info", hosts: ["*"] },
  { name: "reveal_location", hosts: ["wps", "et", "wpp"] }
];

function makeFakeRes() {
  return { writableEnded: false, destroyed: false };
}

function makeHarness() {
  let clock = 1_000_000;
  const sent = [];
  const router = createMcpRouter({
    now: () => clock,
    sendJson(res, status, body) {
      res.writableEnded = true;
      res.status = status;
      res.body = body;
      sent.push({ res, status, body });
    }
  });
  return {
    router,
    sent,
    advance(ms) { clock += ms; },
    now() { return clock; }
  };
}

function registerBoth(router, { wpsAt, etAt } = {}) {
  router.register({ tools: TOOLS_ALL, instance: "wps-1", host: "wps", activeAt: wpsAt || 100 });
  router.register({ tools: TOOLS_ALL, instance: "et-1", host: "et", activeAt: etAt || 200 });
}

test("单宿主工具只投递给对应宿主的 poller（et_* 不会落到 Word 面板）", () => {
  const { router, sent } = makeHarness();
  registerBoth(router);
  const wpsRes = makeFakeRes();
  const etRes = makeFakeRes();
  router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 200 });
  router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });
  assert.equal(sent.length, 0);

  const target = router.resolveTarget("et_list_sheets");
  assert.equal(target.ok, true);
  router.dispatch({ callId: "c1", name: "et_list_sheets", args: {} }, target.target);
  assert.equal(etRes.writableEnded, true);
  assert.equal(etRes.body.call.callId, "c1");
  assert.equal(wpsRes.writableEnded, false, "Word 面板的 poller 不应收到表格工具");
});

test("wps_* 只投递给 Word 面板；两边同时在线互不干扰", () => {
  const { router, sent } = makeHarness();
  registerBoth(router);
  const wpsRes = makeFakeRes();
  const etRes = makeFakeRes();
  router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });
  router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 200 });

  const target = router.resolveTarget("wps_read_document");
  router.dispatch({ callId: "c2", name: "wps_read_document", args: {} }, target.target);
  assert.equal(wpsRes.body.call.callId, "c2");
  assert.equal(etRes.writableEnded, false);
  assert.equal(sent.length, 1);
});

test("没有任何匹配宿主在线时直接返回 503 明确错误，不误投给其它宿主", () => {
  const { router, sent } = makeHarness();
  router.register({ tools: TOOLS_ALL, instance: "wps-1", host: "wps", activeAt: 100 });
  const wpsRes = makeFakeRes();
  router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });

  const target = router.resolveTarget("et_list_sheets");
  assert.equal(target.ok, false);
  assert.equal(target.status, 503);
  assert.match(target.error, /表格/);
  assert.match(target.error, /et/);
  assert.equal(sent.length, 0);
  assert.equal(wpsRes.writableEnded, false);
});

test("通配工具（get_host_info）投给最近活跃的实例，结果回传后保持稳定不来回跳", () => {
  const { router, sent } = makeHarness();
  registerBoth(router, { wpsAt: 100, etAt: 200 }); // et 更活跃
  const wpsRes = makeFakeRes();
  router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });

  for (let i = 0; i < 3; i += 1) {
    const t = router.resolveTarget("get_host_info");
    assert.equal(t.target.mode, "instance");
    assert.equal(t.target.instance, "et-1");
    const res = makeFakeRes();
    router.poll({ res, instance: "et-1", host: "et", activeAt: 200 });
    router.dispatch({ callId: `g${i}`, name: "get_host_info", args: {} }, t.target);
    assert.equal(res.body.call.name, "get_host_info", "连续通配调用都必须落到 et 面板");
    router.result(`g${i}`);
    // wps 在这期间重新 poll，仍不应抢到通配调用
    const wpsAgain = makeFakeRes();
    router.poll({ res: wpsAgain, instance: "wps-1", host: "wps", activeAt: 100 });
    assert.equal(wpsAgain.writableEnded, false);
  }
  assert.ok(sent.every((x) => x.res !== wpsRes));
});

test("用户切到 Word 面板（activeAt 更新）后通配工具改投 Word，且只影响之后的新调用", () => {
  const { router, advance } = makeHarness();
  registerBoth(router, { wpsAt: 100, etAt: 200 });
  let t = router.resolveTarget("get_host_info");
  assert.equal(t.target.instance, "et-1");

  advance(5000);
  // Word 面板轮询时带上新的 activeAt（等价于 focus/点击触发的注册/轮询）
  router.poll({ res: makeFakeRes(), instance: "wps-1", host: "wps", activeAt: 5000 });
  t = router.resolveTarget("get_host_info");
  assert.equal(t.target.instance, "wps-1");
});

test("poller 尚未挂起时调用进入队列，仅由匹配宿主的 poller 取走", () => {
  const { router, sent } = makeHarness();
  registerBoth(router);
  const t = router.resolveTarget("et_read_range");
  const out = router.dispatch({ callId: "q1", name: "et_read_range", args: { range: "A1" } }, t.target);
  assert.equal(out.queued, true);

  const wpsRes = makeFakeRes();
  const wpsPoll = router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });
  assert.equal(wpsPoll.delivered, false);
  assert.equal(sent.length, 0);

  const etRes = makeFakeRes();
  const etPoll = router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 200 });
  assert.equal(etPoll.delivered, true);
  assert.equal(etRes.body.call.callId, "q1");
});

test("多宿主工具（reveal_location）只会投给 hosts 列表内且最近活跃的宿主", () => {
  const { router } = makeHarness();
  registerBoth(router, { wpsAt: 100, etAt: 200 });
  const wpsRes = makeFakeRes();
  const etRes = makeFakeRes();
  router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 100 });
  router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 200 });
  const t = router.resolveTarget("reveal_location");
  assert.equal(t.ok, true);
  router.dispatch({ callId: "r1", name: "reveal_location", args: {} }, t.target);
  assert.equal(etRes.body.call.callId, "r1");
  assert.equal(wpsRes.writableEnded, false);
});

test("旧版插件（不带 instance/host）保持 FIFO 兼容，且不抢新实例的定向调用", () => {
  const { router } = makeHarness();
  // 仅旧版插件
  router.register({ tools: TOOLS_ALL });
  const legacyRes = makeFakeRes();
  router.poll({ res: legacyRes });
  const t = router.resolveTarget("et_list_sheets");
  assert.equal(t.ok, true);
  assert.equal(t.target.mode, "legacy");
  router.dispatch({ callId: "l1", name: "et_list_sheets", args: {} }, t.target);
  assert.equal(legacyRes.body.call.callId, "l1");

  // 新实例 et 在线后，et 工具优先投给新实例；旧路径仍可处理 wps 工具
  router.register({ tools: TOOLS_ALL, instance: "et-1", host: "et", activeAt: 900 });
  const etRes = makeFakeRes();
  router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 900 });
  const t2 = router.resolveTarget("et_list_sheets");
  assert.equal(t2.target.mode, "host");
  router.dispatch({ callId: "l2", name: "et_list_sheets", args: {} }, t2.target);
  assert.equal(etRes.body.call.callId, "l2");

  const legacyRes2 = makeFakeRes();
  router.poll({ res: legacyRes2 });
  const t3 = router.resolveTarget("wps_read_document");
  assert.equal(t3.target.mode, "legacy");
});

test("目标实例下线后，排队的通配调用可由其它在线实例接手", () => {
  const { router, advance } = makeHarness();
  registerBoth(router, { wpsAt: 100, etAt: 200 });
  const t = router.resolveTarget("get_host_info");
  assert.equal(t.target.instance, "et-1");
  router.dispatch({ callId: "x1", name: "get_host_info", args: {} }, t.target);
  assert.equal(router._state.queue.length, 1);

  // et 实例失联超过 60s
  advance(70_000);
  // 仅 wps 心跳续上（activeAt 更新），此时 wps poll 应接手排队调用
  router.register({ tools: TOOLS_ALL, instance: "wps-1", host: "wps", activeAt: 70_000 });
  const wpsRes = makeFakeRes();
  const out = router.poll({ res: wpsRes, instance: "wps-1", host: "wps", activeAt: 70_000 });
  assert.equal(out.delivered, true);
  assert.equal(wpsRes.body.call.callId, "x1");
});

test("轮询超时 / 断开的 poller 在 GC 时被清理，并返回空 call", () => {
  const { router, advance } = makeHarness();
  registerBoth(router);
  const res = makeFakeRes();
  router.poll({ res, instance: "et-1", host: "et", activeAt: 200 });
  advance(26_000);
  const expired = router.gc();
  assert.deepEqual(expired, [res]);
  assert.equal(router._state.pollers.length, 0);

  const dead = makeFakeRes();
  dead.destroyed = true;
  router.poll({ res: dead, instance: "et-1", host: "et", activeAt: 200 });
  router.gc();
  assert.equal(router._state.pollers.length, 0);
});

test("cancelCall 清理排队调用与目标记录；status 汇总在线宿主与活跃宿主", () => {
  const { router } = makeHarness();
  registerBoth(router, { wpsAt: 100, etAt: 300 });
  const t = router.resolveTarget("get_host_info");
  router.dispatch({ callId: "z1", name: "get_host_info", args: {} }, t.target);
  assert.equal(router._state.queue.length, 1);
  router.cancelCall("z1");
  assert.equal(router._state.queue.length, 0);

  const st = router.status();
  assert.equal(st.pluginAlive, true);
  assert.equal(st.toolCount, TOOLS_ALL.length);
  assert.equal(st.activeHost, "et");
  assert.deepEqual(st.hosts.sort(), ["et", "wps"]);
  assert.equal(st.instances.length, 2);
});

test("轮询早于注册到达时先占位，注册后补全工具清单并按宿主路由", () => {
  const { router } = makeHarness();
  const etRes = makeFakeRes();
  router.poll({ res: etRes, instance: "et-1", host: "et", activeAt: 200 });
  assert.equal(router.getTools().length, 0);
  router.register({ tools: TOOLS_ALL, instance: "et-1", host: "et", activeAt: 200 });
  assert.equal(router.getTools().length, TOOLS_ALL.length);

  const t = router.resolveTarget("et_list_sheets");
  assert.equal(t.ok, true);
  assert.equal(t.target.mode, "host");
  router.dispatch({ callId: "p1", name: "et_list_sheets", args: {} }, t.target);
  assert.equal(etRes.body.call.callId, "p1");
});
