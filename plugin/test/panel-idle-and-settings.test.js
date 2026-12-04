const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const backupJs = fs.readFileSync(path.join(__dirname, "../js/backup.js"), "utf8");

// 取一个函数体（从 "function xxx(" 到下一个同缩进的 "function " / 空行收尾不好判，
// 这里按行扫描缩进，够用）。
function functionBody(name) {
  const startRe = new RegExp(`\\n  (?:async )?function ${name}\\(`);
  const m = startRe.exec(appJs);
  assert.ok(m, `找不到 function ${name}`);
  const start = m.index + 1;
  const rest = appJs.slice(start);
  const endRe = /\n {2}(?:async )?function [A-Za-z_$]/;
  const endM = endRe.exec(rest.slice(name.length + 20));
  const end = endM ? start + name.length + 20 + endM.index : appJs.length;
  return appJs.slice(start, end);
}

test("Linux 上打开设置走面板内 modal，不再调用 ShowDialog 新建 CEF 页面", () => {
  const body = functionBody("openSettingsAsDialog");
  const linuxBranchAt = body.indexOf("isLinuxPlatform()");
  const showDialogAt = body.indexOf("app.ShowDialog(");
  assert.ok(linuxBranchAt > -1, "Linux 分支必须存在");
  assert.ok(showDialogAt > -1, "Windows/macOS 分支仍应保留 ShowDialog");
  assert.ok(linuxBranchAt < showDialogAt, "Linux 分支必须早于任何 ShowDialog 调用 return 掉");
  assert.match(body, /if \(isLinuxPlatform\(\) && isMainPanelPage\(\)\)\s*\{[\s\S]{0,200}?openSettingsModal\(/, "Linux 主面板的设置必须复用 inline modal");
  // 设置窗口里再点「检查更新」不应套娃开第二个窗口
  assert.match(body, /if \(isSettingsDialog\)\s*\{[\s\S]{0,120}?openSettingsModal\(/, "设置窗口内必须本地切换页面");
});

test("Linux 打开设置会临时加宽窗格，关闭设置会还原宽度与位置", () => {
  assert.match(appJs, /const SETTINGS_INLINE_PANE_WIDTH = \d+;/, "应有设置专用的窗格宽度常量");
  const open = functionBody("expandPaneForInlineSettings");
  assert.match(open, /pane\.Width = target/, "打开设置要加宽窗格");
  assert.match(open, /pane\.Left = Math\.max\(0, Math\.round\(screenW - target\)\)/, "窗格靠右时加宽不能伸出屏外");
  const restore = functionBody("restorePaneAfterInlineSettings");
  assert.match(restore, /pane\.Width = prev\.width/, "关闭设置要还原宽度");
  assert.match(restore, /pane\.Left = prev\.left/, "关闭设置要还原位置");
  const close = functionBody("closeSettingsModal");
  assert.match(close, /restorePaneAfterInlineSettings\(\)/, "closeSettingsModal 必须触发还原（点 × / Esc / data-close-modal 都走这里）");
});

test("面板可见性判断会读宿主 TaskPane.Visible（CTP 隐藏时 visibilityState 仍是 visible）", () => {
  const body = functionBody("probePaneVisibleByHost");
  assert.match(body, /_paneHandle\.Visible/, "必须直接读宿主窗格的 Visible");
  assert.match(body, /v === false \|\| v === 0/, "Visible 可能是布尔或 0/1");
  // CTP 被关掉时窗口只是 unmapped，document.visibilityState 不变，所以守卫必须两者都看
  const visible = functionBody("isPaneVisible");
  assert.match(visible, /document\.visibilityState === "hidden"/);
  assert.match(visible, /isPaneReallyVisible\(\)/);
  // 连续两次 false 才认定隐藏：宿主偶发读失败不能把轮询停死
  const really = functionBody("isPaneReallyVisible");
  assert.match(really, /falseStreak < 2/);
  assert.match(really, /document\.hasFocus/, "有键盘焦点时一定可见");
});

test("重新显示时只让可见性缓存过期，不重解析窗格句柄（重解析是两次跨进程调用）", () => {
  const refresh = functionBody("refreshPaneVisibilityProbe");
  assert.doesNotMatch(refresh, /_paneHandle = null/, "不能每次 focus 都丢句柄重取，实测这会烧掉几个百分点桥 CPU");
  assert.match(refresh, /_paneVisibleProbe = \{ ts: 0/, "要立刻重判一次可见性");
  const watcher = functionBody("startPendingActionWatcher");
  assert.match(watcher, /refreshPaneVisibilityProbe\(\);[\s\S]{0,60}?consumePendingAction\(true\)/, "focus / visibilitychange 都要刷新句柄再强制消费");
  const consume = functionBody("consumePendingAction");
  assert.match(consume, /if \(!force && !isPaneVisible\(\)\) return;/, "隐藏时跳过，但 force 必须放行");
});

test("加载项侧的日志桥轮询也受面板可见性约束（否则面板没开也会每 500ms 读一次存储）", () => {
  const adapterJs = fs.readFileSync(path.join(__dirname, "../js/wps-addon-adapter.js"), "utf8");
  assert.match(adapterJs, /function shouldPollBridgeLog\(\)/, "需要集中判断要不要轮询日志桥");
  assert.match(adapterJs, /_logBridgePane\.Visible/, "按宿主窗格 Visible 判断");
  assert.match(adapterJs, /if \(!shouldPollBridgeLog\(\)\) return;/, "轮询回调必须先过这道闸");
  // 句柄只解析一次：定时重解析会让 JSAPI 桥每几秒做两次跨进程调用
  assert.doesNotMatch(adapterJs, /now - _logBridgePaneAt > \d+/, "不能按时间反复重解析窗格句柄");
});

test("文档探测：app 侧 getCurrentDocKey 先读 UUID 再用路径兜底，缓存由 backup 提供", () => {
  const body = functionBody("getCurrentDocKey");
  assert.match(body, /backup\?\.readDocId\?\.\(\)/);
  assert.match(body, /backup\?\.getCurrentDocPath\?\.\(\)/);
  assert.match(backupJs, /let _docIdCache = \{ key: "", value: null \};/, "backup.readDocId 需要按文档身份缓存");
});

test("文档切换/面板恢复可见时失效 UUID 缓存，避免同路径新文档复用旧值", () => {
  const watcher = functionBody("startDocWatcher");
  assert.match(watcher, /invalidateDocIdCache/, "startDocWatcher 必须能失效 UUID 缓存");
  assert.match(
    watcher,
    /now !== _lastDocKey[\s\S]{0,400}?invalidateDocIdCache/,
    "文档 key 变化（含切到无文档）后要失效缓存"
  );
  assert.match(
    watcher,
    /_docWatcherPaused[\s\S]{0,300}?invalidateDocIdCache/,
    "面板隐藏期间文档可能被替换，恢复轮询时也要失效"
  );
  const refresh = functionBody("refreshPaneVisibilityProbe");
  assert.match(refresh, /wasHidden/, "只有在隐藏后恢复时才失效，避免每次 focus 都多读一次");
  assert.match(refresh, /invalidateDocIdCache/, "隐藏后恢复可见要失效缓存");
});
