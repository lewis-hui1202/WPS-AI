const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");

function loadWheelSetup() {
  const start = appJs.indexOf("  function setupSettingsSidebarWheelScroll() {");
  assert.ok(start >= 0, "找不到 setupSettingsSidebarWheelScroll");
  const end = appJs.indexOf("\n  }\n", start);
  assert.ok(end > start, "setupSettingsSidebarWheelScroll 未闭合");
  const body = appJs.slice(start, end) + "\n  }";
  return new Function("document", "getComputedStyle", `${body}\nreturn setupSettingsSidebarWheelScroll;`);
}

function makeSidebar({ flexDirection = "row", scrollWidth = 600, clientWidth = 200 } = {}) {
  const listeners = [];
  const sidebar = {
    dataset: {},
    scrollLeft: 0,
    scrollWidth,
    clientWidth,
    addEventListener(type, fn, options) {
      listeners.push({ type, fn, options });
    }
  };
  const doc = { querySelector(sel) { return sel === "#settingsModal .settings-sidebar" ? sidebar : null; } };
  const style = () => ({ flexDirection });
  return { sidebar, listeners, doc, style };
}

function fireWheel(sidebar, listeners, init = {}) {
  const ev = Object.assign({ deltaY: 120, deltaX: 0, deltaMode: 0, preventDefault() { this.defaultPrevented = true; } }, init);
  for (const l of listeners) if (l.type === "wheel") l.fn(ev);
  return ev;
}

test("设置侧栏横向 tab 条：纵向滚轮转成左右滚动并阻止页面滚动", () => {
  const { sidebar, listeners, doc, style } = makeSidebar();
  const setup = loadWheelSetup()(doc, style);
  setup();
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "wheel");
  assert.equal(listeners[0].options.passive, false, "需要 preventDefault，监听必须是 passive:false");

  const down = fireWheel(sidebar, listeners, { deltaY: 120 });
  assert.equal(sidebar.scrollLeft, 120);
  assert.equal(down.defaultPrevented, true);

  fireWheel(sidebar, listeners, { deltaY: -40 });
  assert.equal(sidebar.scrollLeft, 80);

  fireWheel(sidebar, listeners, { deltaY: 3, deltaMode: 1 });
  assert.equal(sidebar.scrollLeft, 128, "deltaMode=1（行）按 16px/行换算");

  fireWheel(sidebar, listeners, { deltaY: 1, deltaMode: 2 });
  assert.equal(sidebar.scrollLeft, 328, "deltaMode=2（页）按一个可视宽度换算");
});

test("设置侧栏滚轮：触控板横向手势、纵向侧栏、无溢出时都不接管", () => {
  // 触控板横向手势交给原生滚动
  let env = makeSidebar();
  loadWheelSetup()(env.doc, env.style)();
  let ev = fireWheel(env.sidebar, env.listeners, { deltaY: 10, deltaX: 80 });
  assert.equal(env.sidebar.scrollLeft, 0);
  assert.equal(ev.defaultPrevented, undefined);

  // 宽屏纵向侧栏不拦截
  env = makeSidebar({ flexDirection: "column" });
  loadWheelSetup()(env.doc, env.style)();
  ev = fireWheel(env.sidebar, env.listeners, { deltaY: 120 });
  assert.equal(env.sidebar.scrollLeft, 0);
  assert.equal(ev.defaultPrevented, undefined);

  // 横向布局但内容没溢出（tab 都能放下）不拦截
  env = makeSidebar({ scrollWidth: 200, clientWidth: 200 });
  loadWheelSetup()(env.doc, env.style)();
  ev = fireWheel(env.sidebar, env.listeners, { deltaY: 120 });
  assert.equal(env.sidebar.scrollLeft, 0);
  assert.equal(ev.defaultPrevented, undefined);
});

test("设置侧栏滚轮绑定幂等，且在主面板与独立设置窗口的 early return 之前调用", () => {
  const env = makeSidebar();
  const setup = loadWheelSetup()(env.doc, env.style);
  setup();
  setup();
  assert.equal(env.listeners.length, 1, "重复调用不应叠加监听");

  const callAt = appJs.indexOf("    setupSettingsSidebarWheelScroll();");
  assert.ok(callAt > 0, "boot 里没有调用 setupSettingsSidebarWheelScroll");
  const dialogBranch = appJs.indexOf("    // 独立设置窗口：只跑设置相关的 init");
  assert.ok(dialogBranch > callAt, "必须在独立设置窗口分支之前调用，否则 ?mode=settings 窗口滚轮无效");
});
