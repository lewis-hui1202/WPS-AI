const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");
const adapterJs = fs.readFileSync(path.join(__dirname, "../js/wps-addon-adapter.js"), "utf8").replace(/\r\n/g, "\n");

function startResizeSource() {
  const start = appJs.indexOf("  function startResize(ev, edge) {");
  assert.ok(start >= 0, "找不到 startResize");
  const end = appJs.indexOf("\n  // 是否偏好浮窗主面板", start);
  assert.ok(end > start, "找不到 startResize 结束位置");
  return appJs.slice(start, end);
}

function runResize({ edge, from, to, pane = null, detached = false, outer = null }) {
  const listeners = {};
  const calls = { resizeTo: [], moveTo: [] };
  const document = {
    body: { classList: { contains: (name) => name === "is-floating" } },
    addEventListener(type, fn) { listeners[type] = fn; },
    removeEventListener(type) { delete listeners[type]; }
  };
  const win = {
    outerWidth: outer?.width,
    outerHeight: outer?.height,
    screenX: outer?.left,
    screenY: outer?.top,
    resizeTo(w, h) { calls.resizeTo.push([w, h]); },
    moveTo(x, y) { calls.moveTo.push([x, y]); },
    WpsAiAddon: { getCurrentTaskPane: () => pane }
  };
  const sandbox = {
    document,
    global: win,
    _isDetachedPane: detached,
    Math,
    Number
  };
  vm.runInNewContext(`${startResizeSource()}\nresult = startResize;`, sandbox);
  const ev = { screenX: from.x, screenY: from.y, preventDefault() {}, stopPropagation() {} };
  sandbox.result(ev, edge);
  listeners.mousemove({ screenX: to.x, screenY: to.y });
  listeners.mouseup?.();
  return { calls, pane, listeners };
}

test("mac/Linux 主面板走浮动 TaskPane，不再使用 mac 上固定尺寸的 ShowDialog", () => {
  assert.match(
    adapterJs,
    /function preferFloatingTaskPane\(\)\s*\{\s*const platform = detectPanePlatform\(\);\s*return platform === "linux" \|\| platform === "mac";\s*\}/,
    "mac 应与 Linux 一样使用浮动 TaskPane（pane.Width/Height 可写）"
  );
  assert.match(
    adapterJs,
    /function preferDialogPaneForHost\(\)\s*\{\s*const platform = detectPanePlatform\(\);\s*return platform === "windows" && detectHostByApp\(getApplicationSync\(\)\) === "wps";\s*\}/,
    "mac 不应再落入 ShowDialog 分支"
  );
});

test("mac/Linux 隐藏停靠按钮时仍启用 resize 抓手（is-floating）", () => {
  const start = appJs.indexOf("  function refreshDockToggleUI() {");
  assert.ok(start >= 0, "找不到 refreshDockToggleUI");
  const body = appJs.slice(start, appJs.indexOf("\n  }\n", start));
  assert.match(
    body,
    /if \(preferFloatingPanel\(\)\)\s*\{\s*els\.dockToggleBtn\.classList\.add\("hidden"\);\s*document\.body\.classList\.add\("is-floating"\);\s*return;\s*\}/,
    "preferFloatingPanel 早返回前必须给 body 加 is-floating，否则 resize 抓手永远不显示"
  );
});

test("浮动 TaskPane 拖右边/右下角直接改 pane.Width/Height", () => {
  const pane = { Width: 480, Height: 720, Left: 100, Top: 80, DockPosition: 4 };
  const { calls } = runResize({
    edge: "se", from: { x: 100, y: 100 }, to: { x: 180, y: 150 }, pane
  });
  assert.equal(pane.Width, 560);
  assert.equal(pane.Height, 770);
  assert.deepEqual(calls.resizeTo, [], "有 TaskPane 时不应走 window.resizeTo");
});

test("停靠兜底窗格只调整宽度，不改高度/位置", () => {
  const pane = { Width: 480, Height: 720, Left: 100, Top: 80, DockPosition: 2 };
  runResize({ edge: "se", from: { x: 100, y: 100 }, to: { x: 140, y: 160 }, pane });
  assert.equal(pane.Width, 520);
  assert.equal(pane.Height, 720);
  assert.equal(pane.Left, 100);
  assert.equal(pane.Top, 80);
});

test("独立 ShowDialog 弹窗没有 TaskPane 时用 window.resizeTo/moveTo 调整大小", () => {
  const outer = { width: 420, height: 720, left: 10, top: 20 };
  const east = runResize({
    edge: "e", from: { x: 100, y: 100 }, to: { x: 160, y: 100 }, detached: true, outer
  });
  assert.deepEqual(east.calls.resizeTo, [[480, 720]]);
  assert.deepEqual(east.calls.moveTo, []);

  const west = runResize({
    edge: "w", from: { x: 100, y: 100 }, to: { x: 140, y: 100 }, detached: true, outer
  });
  assert.deepEqual(west.calls.resizeTo, [[380, 720]]);
  assert.deepEqual(west.calls.moveTo, [[50, 20]], "拖左边框时左上角要跟着移动");
});

test("最小宽高限制防止窗口被拖没", () => {
  const outer = { width: 420, height: 720, left: 10, top: 20 };
  const r = runResize({ edge: "se", from: { x: 100, y: 100 }, to: { x: -500, y: -900 }, detached: true, outer });
  assert.deepEqual(r.calls.resizeTo, [[280, 240]]);
});
