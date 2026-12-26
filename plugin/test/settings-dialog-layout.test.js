const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");
const themeCss = fs.readFileSync(path.join(__dirname, "../css/boardui-theme.css"), "utf8");

function mediaBlock(query) {
  const start = themeCss.indexOf(query);
  assert.ok(start >= 0, `找不到媒体查询 ${query}`);
  const open = themeCss.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < themeCss.length; i++) {
    if (themeCss[i] === "{") depth++;
    else if (themeCss[i] === "}") {
      depth--;
      if (depth === 0) return themeCss.slice(start, i + 1);
    }
  }
  assert.fail(`媒体查询 ${query} 未闭合`);
}

function pickDialogSizeSource() {
  const text = appJs.replace(/\r\n/g, "\n");
  const start = text.indexOf("  function pickDialogSize(");
  assert.ok(start >= 0, "找不到 pickDialogSize");
  const end = text.indexOf("\n  }\n", start);
  assert.ok(end > start, "pickDialogSize 未闭合");
  return text.slice(start, end + 5);
}

function loadPickDialogSize(screen, dpr) {
  const sandbox = {
    window: { screen, devicePixelRatio: dpr },
    Math,
    Number
  };
  vm.runInNewContext(`${pickDialogSizeSource()}; result = pickDialogSize;`, sandbox);
  return sandbox.result;
}

test("设置窗窄屏媒体查询把侧栏改为顶部横条时，布局方向同步切为 column", () => {
  // 521–640px 宽区间曾只命中 boardui 的 640 媒体查询：侧栏变横排但 layout 仍是 row，
  // 横向侧栏被 flex:none 撑到上千像素宽，内容区被挤出屏幕（拖动窗口到一半时整块空白）。
  const narrow = mediaBlock("@media (max-width: 640px)");
  assert.match(
    narrow,
    /#settingsModal \.settings-modal-layout\s*\{[^}]*flex-direction:\s*column\s*;/,
    "窄屏下布局必须改成纵向，侧栏在上、内容区在下"
  );
  assert.match(
    narrow,
    /#settingsModal \.settings-modal-layout\s*\{[^}]*align-items:\s*stretch\s*;/,
    "纵向布局时侧栏/内容区应铺满宽度"
  );
  assert.match(
    narrow,
    /#settingsModal \.settings-sidebar\s*\{[^}]*flex-direction:\s*row\s*;/,
    "侧栏保持顶部横排分段条"
  );
  assert.match(
    narrow,
    /#settingsModal \.settings-content\s*\{[^}]*flex:\s*1 1 auto\s*;/,
    "内容区吸收剩余高度"
  );
  assert.match(
    narrow,
    /#settingsModal \.settings-content\s*\{[^}]*min-height:\s*0\s*;/,
    "内容区允许在纵向 flex 里收缩，内部滚动才生效"
  );
});

test("ShowDialog 尺寸按 devicePixelRatio 换算成物理像素", () => {
  const screen = { availWidth: 1920, availHeight: 1040 };
  const at100 = loadPickDialogSize(screen, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(at100(960, 720))), { w: 960, h: 720 });

  // 200% 缩放：1920×1440 物理像素 → CSS 视口仍是设计的 960×720，不再缩成 ~480 宽
  const at200 = loadPickDialogSize(screen, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(at200(960, 720))), { w: 1920, h: 1440 });

  // 先按 CSS 像素裁剪到屏幕可用区，再乘 DPR：150% 屏上裁剪后尺寸（1180×660 CSS）不超过可用区（1280×800 CSS）
  const small = loadPickDialogSize({ availWidth: 1280, availHeight: 800 }, 1.5);
  assert.deepEqual(JSON.parse(JSON.stringify(small(1600, 1000, { minW: 960, minH: 640 }))), { w: 1770, h: 990 });
  // 缺省 DPR 或异常值时按 1 处理
  const noDpr = loadPickDialogSize(screen, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(noDpr(960, 720))), { w: 960, h: 720 });
});

test("设置独立窗口把 pickDialogSize 的结果直接交给 ShowDialog", () => {
  const text = appJs.replace(/\r\n/g, "\n");
  const start = text.indexOf("function openSettingsAsDialog(");
  assert.ok(start >= 0, "找不到 openSettingsAsDialog");
  const body = text.slice(start, text.indexOf("\n  }\n", start) + 5);
  assert.match(body, /const \{ w, h \} = pickDialogSize\(960, 720\);/, "设置窗使用 960×720 设计尺寸");
  assert.match(body, /app\.ShowDialog\(url, i18nDialogTitle\("设置"\), w, h, true\);/, "宽高应原样传给 ShowDialog");
});
