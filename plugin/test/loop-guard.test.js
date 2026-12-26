const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadGuard() {
  const code = fs.readFileSync(path.join(__dirname, "../js/providers/loop-guard.js"), "utf8");
  const ctx = { window: {}, globalThis: null, console, JSON, Number, Math, Object, Array, String, Error };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInNewContext(code, ctx, { filename: "loop-guard.js" });
  return ctx.WpsAiLoopGuard;
}

test("loop-guard: 0 表示不限制，正常值收敛在 5..500", () => {
  const G = loadGuard();
  assert.equal(G.normalizeSettingLimit(0), 0);
  assert.equal(G.resolveMaxIterations(0), Infinity);
  assert.equal(G.isUnlimited(0), true);
  assert.equal(G.normalizeSettingLimit(2), 5);
  assert.equal(G.normalizeSettingLimit(999), 500);
  assert.equal(G.normalizeSettingLimit(NaN), 150);
  assert.equal(G.resolveMaxIterations(120), 120);
});

test("loop-guard: 连续相同调用在 4 次提醒、8 次暂停", () => {
  const G = loadGuard();
  const guard = G.createLoopGuard({ repeatNudgeAt: 4, repeatStopAt: 8 });
  assert.equal(guard.record("wps_format_paragraph", { a: 1, b: 2 }, { ok: true }).action, "ok");
  assert.equal(guard.record("wps_format_paragraph", { b: 2, a: 1 }, { ok: true }).action, "ok");
  assert.equal(guard.record("wps_format_paragraph", { a: 1, b: 2 }, { ok: true }).action, "ok");
  const nudge = guard.record("wps_format_paragraph", { a: 1, b: 2 }, { ok: true });
  assert.equal(nudge.action, "nudge");
  assert.equal(nudge.reason, "repeat");
  assert.match(nudge.message, /wps_batch_format_paragraphs/);

  for (let i = 0; i < 3; i += 1) {
    assert.equal(guard.record("wps_format_paragraph", { a: 1, b: 2 }, { ok: true }).action, "ok");
  }
  const stop = guard.record("wps_format_paragraph", { a: 1, b: 2 }, { ok: true });
  assert.equal(stop.action, "stop");
  assert.equal(stop.reason, "repeat");
});

test("loop-guard: 连续报错在 3 次提醒、6 次暂停，成功后清零", () => {
  const G = loadGuard();
  const guard = G.createLoopGuard({ errorNudgeAt: 3, errorStopAt: 6 });
  assert.equal(guard.record("wps_x", { i: 1 }, { ok: false, error: "bad" }).action, "ok");
  assert.equal(guard.record("wps_x", { i: 2 }, { ok: false, error: "bad" }).action, "ok");
  const nudge = guard.record("wps_x", { i: 3 }, { ok: false, error: "bad" });
  assert.equal(nudge.action, "nudge");
  assert.equal(nudge.reason, "error");

  assert.equal(guard.record("wps_x", { i: 4 }, { ok: true }).action, "ok");
  assert.equal(guard.record("wps_x", { i: 5 }, { ok: false, error: "bad" }).action, "ok");
});

test("loop-guard: 类型化错误包含 code 字段", () => {
  const G = loadGuard();
  const e1 = G.limitReachedError(150);
  assert.equal(e1.code, "MAX_TOOL_ITERATIONS");
  assert.equal(e1.limit, 150);
  const e2 = G.loopStalledError("stalled");
  assert.equal(e2.code, "LOOP_STALLED");
});
