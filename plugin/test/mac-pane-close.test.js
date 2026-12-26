const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8").replace(/\r\n/g, "\n");
const adapterJs = fs.readFileSync(path.join(ROOT, "js/wps-addon-adapter.js"), "utf8").replace(/\r\n/g, "\n");
const html = fs.readFileSync(path.join(ROOT, "taskpane.html"), "utf8");
const i18nJs = fs.readFileSync(path.join(ROOT, "js/i18n.js"), "utf8");

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `找不到 ${signature}`);
  // 函数体结束：从 start 起找到下一个顶格的 "\n  }\n"
  const end = source.indexOf("\n  }\n", start);
  assert.ok(end > start, `找不到 ${signature} 的结束位置`);
  return source.slice(start, end + 4);
}

test("Mac/Linux 浮动 TaskPane 头部提供可见关闭按钮和菜单关闭项", () => {
  const header = html.slice(html.indexOf('<header class="app-header">'), html.indexOf("</header>"));
  assert.match(header, /id="paneCloseBtn"[^>]*class="[^"]*header-pane-close[^"]*hidden/, "关闭按钮应在 header 中并默认隐藏");
  assert.match(header, /id="paneCloseBtn"[\s\S]*?title="关闭面板"[\s\S]*?aria-label="关闭面板"/);
  assert.match(header, /<button[^>]*data-header-action="closePane"[^>]*id="headerOverflowClose"/, "更多菜单里也要有「关闭面板」入口");
  assert.match(header, /data-header-action="closePane"[\s\S]*?<span class="header-overflow-label">关闭面板<\/span>/);
  assert.ok(header.indexOf('id="paneCloseBtn"') > header.indexOf('id="headerOverflowBtn"'), "关闭按钮应放在右上角更多操作旁");
});

test("usesInPagePaneClose 只在 macOS/Linux 主面板（非 ShowDialog 子窗口）显示页内关闭按钮", () => {
  const fn = extractFunction(appJs, "  function usesInPagePaneClose() {");
  const run = (ua, { detached = false, main = true } = {}) => {
    const sandbox = {
      _isDetachedPane: detached,
      isMainPanelPage: () => main,
      navigator: { userAgent: ua, platform: "" }
    };
    vm.runInNewContext(`${fn}\nresult = usesInPagePaneClose;`, sandbox);
    return sandbox.result();
  };
  assert.equal(run("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), true);
  assert.equal(run("Mozilla/5.0 (X11; Linux x86_64)"), true);
  assert.equal(run("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), false, "Windows 宿主自带关闭按钮，不重复显示");
  assert.equal(run("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", { detached: true }), false, "ShowDialog 子窗口不显示");
  assert.equal(run("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", { main: false }), false, "设置/预览等独立弹窗不显示");
});

test("refreshPaneCloseUI 同步按钮/菜单，并在浮动宿主隐藏无意义的停靠切换项", () => {
  const fn = extractFunction(appJs, "  function refreshPaneCloseUI() {");
  const makeClassList = () => {
    const set = new Set();
    return {
      toggle(name, force) {
        if (force === undefined) { if (set.has(name)) set.delete(name); else set.add(name); }
        else if (force) set.add(name); else set.delete(name);
      },
      add(name) { set.add(name); },
      contains(name) { return set.has(name); }
    };
  };
  const sandbox = {
    els: {
      paneCloseBtn: { classList: makeClassList() },
      headerOverflowClose: { classList: makeClassList() },
      headerOverflowDock: { classList: makeClassList() }
    },
    usesInPagePaneClose: () => true,
    preferFloatingPanel: () => true
  };
  vm.runInNewContext(`${fn}\nrefreshPaneCloseUI();`, sandbox);
  assert.equal(sandbox.els.paneCloseBtn.classList.contains("hidden"), false);
  assert.equal(sandbox.els.headerOverflowClose.classList.contains("hidden"), false);
  assert.equal(sandbox.els.headerOverflowDock.classList.contains("hidden"), true);
});

test("closeMainPane 通过 adapter 隐藏当前 TaskPane，失败时有兜底与提示", () => {
  const fn = extractFunction(appJs, "  function closeMainPane() {");
  const run = ({ closeTaskPane, pane, message } = {}) => {
    const calls = [];
    const sandbox = {
      global: {
        WpsAiAddon: {
          closeTaskPane,
          getCurrentTaskPane: pane === undefined ? undefined : () => pane
        }
      },
      showMessage(text, type) { calls.push([text, type]); }
    };
    vm.runInNewContext(`${fn}\nresult = closeMainPane;`, sandbox);
    return { ok: sandbox.result(), calls };
  };

  let called = 0;
  let r = run({ closeTaskPane: () => { called += 1; return true; } });
  assert.equal(r.ok, true);
  assert.equal(called, 1);
  assert.deepEqual(r.calls, []);

  const pane = { Visible: true };
  r = run({ closeTaskPane: () => false, pane });
  assert.equal(r.ok, true);
  assert.equal(pane.Visible, false, "旧版 adapter 没有 closeTaskPane 时直接切 Visible");

  r = run({ closeTaskPane: () => false, pane: null });
  assert.equal(r.ok, false);
  assert.equal(r.calls.length, 1);
  assert.match(r.calls[0][0], /关闭面板失败/);
});

test("adapter closeTaskPane 只切 Visible=false，并支持内存句柄兜底", () => {
  const fn = extractFunction(adapterJs, "  function closeTaskPane() {");
  const run = ({ currentPane, rememberPane }) => {
    const pane = currentPane || { Visible: true };
    const sandbox = {
      getApplicationSync: () => ({}),
      getCurrentTaskPane: () => currentPane,
      recallTaskPane: () => rememberPane,
      traceStatic() {},
      debugLog() {}
    };
    vm.runInNewContext(`${fn}\nresult = closeTaskPane;`, sandbox);
    return { ok: sandbox.result(), pane };
  };
  const first = run({ currentPane: { Visible: true }, rememberPane: null });
  assert.equal(first.ok, true);
  assert.equal(first.pane.Visible, false);

  const remembered = { Visible: true };
  const second = run({ currentPane: null, rememberPane: remembered });
  assert.equal(second.ok, true);
  assert.equal(remembered.Visible, false, "storage id 丢失时用内存句柄兜底关闭");

  assert.equal(run({ currentPane: null, rememberPane: null }).ok, false);
  assert.match(adapterJs, /global\.WpsAiAddon = \{[\s\S]*?closeTaskPane,/, "closeTaskPane 必须暴露给 app.js");
});

test("更多菜单点击 closePane 走 closeMainPane，且新增文案都有英文词条", () => {
  assert.match(
    appJs,
    /if \(action === "closePane"\) \{ closeMainPane\(\); return; \}/,
    "更多菜单的「关闭面板」必须触发关闭逻辑"
  );
  assert.match(appJs, /els\.paneCloseBtn\?\.addEventListener\("click", \(\) => closeMainPane\(\)\)/);
  assert.match(i18nJs, /"关闭面板": "Close panel"/);
  assert.match(i18nJs, /"关闭面板失败，请在 WPS 功能区再次点击「文小舟」。":/);
});
