const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");

function dialogBranch() {
  const start = appJs.indexOf("    if (isSettingsDialog) {");
  assert.ok(start >= 0, "找不到 isSettingsDialog 分支");
  const end = appJs.indexOf("return; // 不跑下面的 TaskPane 初始化逻辑", start);
  assert.ok(end > start, "找不到 isSettingsDialog 分支结尾");
  return appJs.slice(start, end);
}

function functionBody(name) {
  const start = appJs.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  const end = appJs.indexOf("\n  }\n", start);
  assert.ok(end > start, `function ${name} 未闭合`);
  return appJs.slice(start, end + 4);
}

test("独立设置窗口分支也绑定缓存管理按钮与「恢复默认系统提示词」", () => {
  // ?mode=settings 的 boot 在 isSettingsDialog 分支末尾 return，跑不到主 TaskPane init 里的
  // bindCachePanel() / bindEvents()；之前这些按钮在独立设置窗口里点了没反应。
  const dlg = dialogBranch();
  assert.match(dlg, /bindCachePanel\(\)/, "设置窗口分支必须调用 bindCachePanel()（刷新/清除安全缓存/自动清理策略）");
  assert.match(dlg, /bindSystemPromptReset\(\)/, "设置窗口分支必须调用 bindSystemPromptReset()");
  assert.match(dlg, /els\.operationModeSelect\?\.addEventListener\("change", \(\) => renderProviderState\(\)\)/, "操作模式切换监听在设置窗口也要绑");
});

test("恢复默认系统提示词与缓存面板绑定是幂等的（主面板/独立窗口重复调用不会叠加监听）", () => {
  const reset = functionBody("bindSystemPromptReset");
  assert.match(reset, /btn\.dataset\.bound === "1"/, "已绑过就跳过");
  assert.match(reset, /btn\.dataset\.bound = "1"/);
  assert.match(reset, /els\.systemPromptInput\.value = def/, "点击后把系统提示词恢复为默认值");
  assert.match(reset, /showMessage\("已恢复为默认系统提示词，记得点保存。", "info"\)/);

  const bindEventsBody = functionBody("bindEvents");
  assert.match(bindEventsBody, /bindSystemPromptReset\(\)/, "主面板 bindEvents 复用同一份绑定");

  const cachePanel = functionBody("bindCachePanel");
  assert.match(cachePanel, /els\.cacheRefreshBtn\.dataset\.bound !== "1"/, "刷新按钮幂等绑定");
  assert.match(cachePanel, /els\.cacheClearSafeBtn\.dataset\.bound !== "1"/, "清除安全缓存按钮幂等绑定");
  const autoClean = functionBody("bindCacheAutoCleanUI");
  assert.match(autoClean, /el\.dataset\.bound === "1"/, "自动清理策略控件幂等绑定");
});
