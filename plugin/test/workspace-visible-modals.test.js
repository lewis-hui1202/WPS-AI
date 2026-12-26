const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "../taskpane.html"), "utf8");
const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");
const styleCss = fs.readFileSync(path.join(__dirname, "../css/style.css"), "utf8");

test("presetPickerModal 必须放在 .app-shell 之外，工作区隐藏 app-shell 时仍能弹出", () => {
  // 功能工作区在 ≤1039px 且 workspace-open 时会把 .app-shell 整个 display:none；
  // 预设选单若留在 app-shell 里，设置页点「+ 新增供应商」时弹层虽然去掉 hidden 也看不见。
  const mainStart = html.indexOf("<main class=\"app-shell\">");
  const mainEnd = html.indexOf("</main>", mainStart);
  assert.ok(mainStart > 0 && mainEnd > mainStart, "找不到 <main class=app-shell> 区块");
  const mainHtml = html.slice(mainStart, mainEnd);
  assert.equal(mainHtml.includes("id=\"presetPickerModal\""), false, "presetPickerModal 不能留在 .app-shell 内");
  assert.equal(/id="presetPickerModal"[\s\S]{0,2000}?id="settingsView"/.test(mainHtml), false, "预设选单已移出 main");
  const bodyAfterMain = html.slice(mainEnd);
  assert.match(bodyAfterMain, /<div id="presetPickerModal" class="modal-overlay hidden"/, "presetPickerModal 应作为 body 直接子节点（与其它全局 modal 同级）");
  // 触发入口仍存在
  assert.match(mainHtml, /id="addChatProviderBtn"/, "设置页「+ 新增供应商」按钮仍在 settingsModal 内");
});

test("功能工作区展开时 #message 提示条挪进工作区、关闭时还原", () => {
  const start = appJs.indexOf("  function setupFunctionWorkspace() {");
  assert.ok(start >= 0, "找不到 setupFunctionWorkspace");
  const end = appJs.indexOf("\n  }\n", start);
  assert.ok(end > start, "setupFunctionWorkspace 未闭合");
  const body = appJs.slice(start, end);
  assert.match(body, /els\.message/, "必须操作全局提示条 els.message");
  assert.match(body, /onActiveChange\?\.\(\(open\) => \{/, "必须监听工作区开关状态");
  assert.match(body, /aside\.insertBefore\(messageEl, content\)/, "打开工作区时把提示条插到工具栏与内容区之间");
  assert.match(body, /messageHome\.parent\.insertBefore\(messageEl, next\)/, "关闭工作区时把提示条放回 .app-shell 原位");
  // 工作区展开后 .app-shell 在窄视口会隐藏，提示条必须在工作区内部才看得见
  assert.match(styleCss, /\.function-workspace > #message\.message\s*\{[^}]*flex:\s*none\s*;[^}]*\}/, "工作区里的提示条需要不参与伸缩并留边距");
});
