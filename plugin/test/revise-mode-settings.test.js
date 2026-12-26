const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const taskpane = fs.readFileSync(path.join(__dirname, "../taskpane.html"), "utf8");
const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");
const themeCss = fs.readFileSync(path.join(__dirname, "../css/boardui-theme.css"), "utf8");
const dict = (() => {
  const win = {};
  new Function("window", fs.readFileSync(path.join(__dirname, "../js/i18n.js"), "utf8"))(win);
  return win.WpsAiI18n._dict;
})();

function generalPanel() {
  const start = taskpane.indexOf('<section class="settings-panel hidden" data-settings-panel="general">');
  const end = taskpane.indexOf("<!-- 技能：", start);
  assert.ok(start >= 0 && end > start, "找不到统一配置面板");
  return taskpane.slice(start, end);
}

// 按 div 嵌套配对取出包含指定标记的整个元素（标记可以是 id="..." 或 class="..."）
function extractDiv(html, marker) {
  const idx = html.indexOf(marker);
  assert.ok(idx >= 0, `找不到 ${marker}`);
  const open = html.lastIndexOf("<div", idx);
  assert.ok(open >= 0, `找不到 ${marker} 的开标签`);
  const tagRe = /<\/?div\b[^>]*>/g;
  tagRe.lastIndex = open;
  let depth = 0;
  let m;
  while ((m = tagRe.exec(html))) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(open, m.index + m[0].length);
  }
  assert.fail(`找不到 ${marker} 的闭合标签`);
}

function drawerBlock() {
  // 输入区「更多」抽屉本体（可收起/展开的 chatComposerMetaDrawer）
  return extractDiv(taskpane, 'id="chatComposerMetaDrawer"');
}

test("修订模式开关位于服务配置的统一配置 → 工作方式，输入区不再有开关", () => {
  const panel = generalPanel();
  assert.match(panel, /id="reviseModeToggle"[^>]*type="checkbox"|type="checkbox"[^>]*id="reviseModeToggle"/);
  assert.match(panel, /修订模式（仅 WPS 文字）/);
  assert.ok(panel.indexOf('id="generalWorkflowTitle"') < panel.indexOf('id="reviseModeToggle"'), "修订模式应放在工作方式分组");
  const drawer = drawerBlock();
  assert.doesNotMatch(drawer, /id="reviseModeToggle"/, "输入区抽屉不应再保留修订模式开关");
  assert.doesNotMatch(drawer, /revise-toggle-track/, "输入区抽屉不应再保留旧开关样式标记");
  assert.doesNotMatch(drawer, /id="reviseModeBar"/, "修订操作条不应放进可收起的「更多」抽屉");
  const stack = extractDiv(taskpane, 'class="chat-composer-stack"');
  assert.match(stack, /id="reviseAcceptAllBtn"/, "接受全部 / 全部回撤按钮仍保留在输入区");
  assert.match(stack, /id="reviseRejectAllBtn"/);
});

test("修订操作条直接显示在输入框上方，不在「更多」抽屉内", () => {
  assert.doesNotMatch(drawerBlock(), /id="reviseModeBar"/, "修订操作条不能放进可收起的「更多」抽屉");
  const stack = extractDiv(taskpane, 'class="chat-composer-stack"');
  const barAt = stack.indexOf('id="reviseModeBar"');
  const inputAt = stack.indexOf('class="chat-input-box"');
  const metaAt = stack.indexOf('id="chatComposerMeta"');
  assert.ok(barAt >= 0 && inputAt > barAt, "修订操作条应在输入框上方直接显示");
  assert.ok(metaAt >= 0 && metaAt < barAt, "修订操作条应在 meta 条之后");
  // 修订操作条必须是 chat-composer-stack 的直接子元素，不被任何抽屉/折叠容器包裹
  const barOpen = stack.lastIndexOf("<div", barAt);
  const before = stack.slice(0, barOpen).replace(/<!--[\s\S]*?-->/g, "");
  const depth = (before.match(/<div\b/g) || []).length - (before.match(/<\/div>/g) || []).length;
  assert.equal(depth, 1, "修订操作条应是 chat-composer-stack 的直接子元素");
});

test("修订模式设置项文案有英文词条", () => {
  assert.equal(dict["修订模式（仅 WPS 文字）"], "Revision mode (WPS Writer only)");
  assert.ok(dict["开启后 AI 对文档的改动会记为 Word 原生修订（可逐条接受 / 拒绝），作者标为「文小舟」，方便像审稿一样审 AI 的改动"]);
});

test("修订模式开关在表单回填 / 读取 / 独立设置窗口里都已接线", () => {
  assert.match(appJs, /els\.reviseModeToggle\.checked\s*=\s*!!s\.reviseMode;/, "applySettingsToForm 需要回填开关状态");
  assert.match(appJs, /currentSettings\.reviseMode\s*=\s*!!els\.reviseModeToggle\.checked;/, "readSettingsFromForm 需要读取开关状态");
  // 主面板 + 独立设置窗口各绑一次 change（onReviseModeToggle 会即时持久化并同步文档修订）
  const bindings = appJs.match(/reviseModeToggle\??\.addEventListener\("change",\s*onReviseModeToggle\)/g) || [];
  assert.equal(bindings.length, 2, "主面板与独立设置窗口都需要绑定修订模式开关 change");
  const dialogBindAt = appJs.indexOf("独立设置窗口里也要即时持久化并同步文档修订状态");
  assert.ok(dialogBindAt > 0, "独立设置窗口分支里需要绑定开关");
  assert.match(
    appJs.slice(dialogBindAt, dialogBindAt + 240),
    /reviseModeToggle\?\.addEventListener\("change", onReviseModeToggle\)/,
    "独立设置窗口分支里需要绑定开关"
  );
});

test("输入区修订操作条只在有修订时显示，开关关闭时整条隐藏", () => {
  assert.match(appJs, /els\.reviseModeActions\.classList\.add\("hidden"\);\s*els\.reviseModeBar\?\.classList\.add\("hidden"\);/);
  assert.match(appJs, /els\.reviseModeActions\.classList\.toggle\("hidden", !hasRevisions\);\s*els\.reviseModeBar\?\.classList\.toggle\("hidden", !hasRevisions\);/);
});

test("修订操作条左侧有「修订内容：」描述并直接显示明细，不做收起展开", () => {
  assert.ok(taskpane.indexOf('id="reviseModeBar"') >= 0, "找不到修订操作条");
  const bar = extractDiv(taskpane, 'id="reviseModeBar"');
  assert.match(bar, />修订内容：</, "左侧需要「修订内容：」描述");
  assert.match(bar, /id="reviseContentList"/, "需要修订内容容器");
  assert.ok(bar.indexOf("reviseContentList") < bar.indexOf('id="reviseModeActions"'), "修订内容应在接受全部/全部回撤左侧");
  assert.doesNotMatch(bar, /aria-expanded|<details|展开|收起/, "修订内容直接显示，不提供收起/展开");
  assert.match(appJs, /readRevisions\?\.\(REVISE_CONTENT_MAX\)/, "操作条应直接读取修订明细渲染");
});

test("修订内容文案有英文词条", () => {
  assert.equal(dict["修订内容："], "Revisions:");
  assert.ok(dict["另有 {n} 条…"]);
});

test("renderReviseContent 直接渲染修订明细，条数不变不重复读取，清空后复位", async () => {
  function makeHost() {
    const host = { children: [], _html: "", _text: "" };
    Object.defineProperty(host, "innerHTML", {
      get() { return host._html; },
      set(v) { host._html = v; if (v === "") host.children = []; }
    });
    Object.defineProperty(host, "textContent", {
      get() { return host._text; },
      set(v) { host._text = v; if (v === "") { host.children = []; host._html = ""; } }
    });
    host.appendChild = (el) => host.children.push(el);
    return host;
  }
  const host = makeHost();
  let reads = 0;
  const ctx = {
    els: { reviseContentList: host },
    i18nT: (s, params) => String(s).replace("{n}", params && params.n != null ? params.n : ""),
    document: { createElement: () => ({ className: "", textContent: "", title: "" }) },
    global: {
      WpsAiHostWriter: {
        readRevisions: async () => {
          reads += 1;
          return {
            total: 5,
            revisions: [
              { index: 1, type: "插入", text: "新增的一句", author: "文小舟" },
              { index: 2, type: "删除", text: "旧的一句", author: "文小舟" },
              { index: 3, type: "替换", text: "把旧词换成新词", author: "文小舟" }
            ]
          };
        }
      }
    }
  };
  const start = appJs.indexOf("  const REVISE_CONTENT_MAX = 30;");
  const end = appJs.indexOf("  function readSelectionSig(", start);
  assert.ok(start >= 0 && end > start, "找不到修订内容渲染函数");
  vm.runInNewContext(appJs.slice(start, end), ctx);

  await ctx.renderReviseContent(5);
  assert.equal(reads, 1);
  assert.equal(host.children.length, 4, "3 条修订 + 1 条剩余提示");
  assert.equal(host.children[0].textContent, "插入：新增的一句");
  assert.match(host.children[0].className, /is-insert/);
  assert.equal(host.children[1].textContent, "删除：旧的一句");
  assert.match(host.children[1].className, /is-delete/);
  assert.equal(host.children[2].textContent, "替换：把旧词换成新词");
  assert.equal(host.children[3].textContent, "另有 2 条…");
  assert.ok(host.children.every((el) => !/hidden/.test(el.className || "")), "明细直接显示，不应带隐藏类");

  await ctx.renderReviseContent(5);
  assert.equal(reads, 1, "条数没变时不重复读修订");

  await ctx.renderReviseContent(0);
  assert.equal(host.textContent, "");
  assert.equal(host.children.length, 0, "没有修订时清空");
});

test("右上角更多菜单每个操作项都带图标且保留文字标签", () => {
  const menuStart = taskpane.indexOf('id="headerOverflowMenu"');
  const menuEnd = taskpane.indexOf("</header>", menuStart);
  assert.ok(menuStart >= 0 && menuEnd > menuStart);
  const menu = taskpane.slice(menuStart, menuEnd);
  const items = [...menu.matchAll(/<button\b[^>]*data-header-action="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.deepEqual(items.map((m) => m[1]), [
    "newConversation", "conversations", "chatFold", "forceUnlock", "dock", "settings", "closePane"
  ]);
  for (const [, action, inner] of items) {
    assert.match(inner, /<svg class="header-overflow-icon"/, `${action} 缺少图标`);
    assert.match(inner, /<span class="header-overflow-label">[^<]+<\/span>/, `${action} 缺少文字标签 span`);
  }
});

test("更多菜单的停靠/浮动文案更新不会冲掉图标", () => {
  const start = appJs.indexOf("function bindHeaderOverflowMenu()");
  const end = appJs.indexOf("function bindComposerMetaExpand()", start);
  const body = appJs.slice(start, end);
  assert.match(body, /querySelector\("\.header-overflow-label"\)/, "需要只更新文字 span");
  assert.doesNotMatch(body, /els\.headerOverflowDock\.textContent\s*=/, "不能直接覆盖按钮 textContent（会删掉 SVG）");
});

test("更多菜单图标与文字排版样式存在", () => {
  assert.match(themeCss, /\.header-overflow-item\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;[^}]*gap:\s*8px;/);
  assert.match(themeCss, /\.header-overflow-icon\s*\{/);
  assert.match(themeCss, /\.header-overflow-label\s*\{/);
});
