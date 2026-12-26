const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const genRibbon = require("../tools/gen-ribbon.js");
const quickActions = genRibbon.loadQuickActions();

function loadI18nDict() {
  const win = {};
  new Function("window", fs.readFileSync(path.join(__dirname, "../js/i18n.js"), "utf8"))(win);
  return win.WpsAiI18n._dict;
}

function contextMenuBlock(xml) {
  const m = xml.match(/<contextMenus>[\s\S]*?<\/contextMenus>/);
  return m ? m[0] : "";
}

function boundCallbacks(script) {
  const bound = { action: new Set(), image: new Set(), label: new Set() };
  for (const m of script.matchAll(/bindAction\("([^"]+)"/g)) bound.action.add(m[1]);
  for (const m of script.matchAll(/bindImage\("([^"]+)"/g)) bound.image.add(m[1]);
  for (const m of script.matchAll(/bindLabel\("([^"]+)"/g)) bound.label.add(m[1]);
  return bound;
}

test("WPS 文字 ribbon 在正文右键菜单挂载选区改写快捷指令", () => {
  const xml = genRibbon.buildRibbon("wps", quickActions);
  const block = contextMenuBlock(xml);
  assert.ok(block, "wps 变体应生成 <contextMenus> 节点");
  assert.match(block, /<contextMenu idMso="ContextMenuText">/);
  assert.match(block, /<menuSeparator id="ctx\.wps\.sep"\/>/);
  assert.match(block, /<button [^>]*id="ctx\.wps\.polish"[^>]*\/>/);
  assert.match(block, /<button [^>]*id="ctx\.wps\.rewrite"[^>]*\/>/);
  assert.match(block, /<button [^>]*id="ctx\.wps\.translate"[^>]*\/>/);
  // 顶层项带品牌前缀，和 WPS 自带 AI 项区分开（WPS 自己也有润色/扩写/缩写/翻译）
  assert.match(block, /id="ctx\.wps\.polish" label="文小舟·快速润色"/);
  assert.match(block, /id="ctx\.wps\.translate" label="文小舟·翻译选中"/);
  // 次级菜单收纳长尾改写风格
  assert.match(block, /<menu id="ctx\.wps\.more" label="文小舟·更多改写">/);
  for (const key of ["optimize", "polishFormal", "polishAcademic", "polishGov", "polishLively", "polishCasual"]) {
    assert.match(block, new RegExp(`<button [^>]*id="ctx\\.wps\\.${key}"`), `次级菜单缺少 ${key}`);
  }
});

test("右键菜单按钮复用 ribbon 快捷指令的回调名与图标", () => {
  const xml = genRibbon.buildRibbon("wps", quickActions);
  const block = contextMenuBlock(xml);
  const btnMatch = block.match(/<button [^>]*id="ctx\.wps\.polish"[^>]*\/>/);
  assert.ok(btnMatch);
  const btn = btnMatch[0];
  assert.match(btn, /onAction="OnAction_quick_wps_polish"/);
  assert.match(btn, /getImage="GetImage_quick_wps_polish"/);
  assert.match(btn, /getLabel="GetLabel_ctx_wps_polish"/);
  assert.doesNotMatch(btn, /size="large"/, "右键菜单项不需要 ribbon 的大按钮尺寸");

  const image = btn.match(/image="([^"]+)"/)[1];
  assert.ok(fs.existsSync(path.join(__dirname, "..", image)), `图标文件不存在: ${image}`);

  const script = genRibbon.buildRibbonCallbackScript("wps", quickActions);
  const bound = boundCallbacks(script);
  assert.ok(bound.action.has("OnAction_quick_wps_polish"));
  assert.ok(bound.image.has("GetImage_quick_wps_polish"));
  assert.ok(bound.label.has("GetLabel_ctx_wps_polish"));
  assert.match(script, /bindAction\("OnAction_quick_wps_polish", "quick\.wps\.polish"\)/);
  assert.match(script, /bindLabel\("GetLabel_ctx_wps_polish", "文小舟·快速润色"\)/);
  assert.match(script, /bindLabel\("GetLabel_ctx_wps_more", "文小舟·更多改写"\)/);
});

test("右键菜单引用的所有回调都已生成绑定，控件 id 不与 ribbon 冲突", () => {
  const xml = genRibbon.buildRibbon("wps", quickActions);
  const script = genRibbon.buildRibbonCallbackScript("wps", quickActions);
  const bound = boundCallbacks(script);
  const block = contextMenuBlock(xml);

  for (const attr of ["onAction", "getImage", "getLabel"]) {
    for (const m of block.matchAll(new RegExp(`${attr}="([^"]+)"`, "g"))) {
      const set = attr === "onAction" ? bound.action : attr === "getImage" ? bound.image : bound.label;
      assert.ok(set.has(m[1]), `${attr} 引用了未绑定的回调: ${m[1]}`);
    }
  }

  const ids = [...xml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, "ribbon.xml 中存在重复控件 id");
  assert.equal(ids.filter((id) => id.startsWith("ctx.wps.")).length, 1 + 1 + 5 + 6, "分隔符 + 次级菜单 + 5 个顶层按钮 + 6 个次级按钮");
});

test("右键菜单英文版走词典翻译，不残留中文", () => {
  const dict = loadI18nDict();
  const xmlEn = genRibbon.buildRibbon("wps", quickActions, (s) => dict[s] || s);
  const block = contextMenuBlock(xmlEn);
  assert.ok(block);
  assert.match(block, /<menu id="ctx\.wps\.more" label="Wenxiaozhou · More rewrites">/);
  assert.match(block, /id="ctx\.wps\.polish" label="Wenxiaozhou · Quick polish"/);
  assert.match(block, /id="ctx\.wps\.translate" label="Wenxiaozhou · Translate selection"/);
  assert.match(block, /id="ctx\.wps\.optimize" label="Optimize"/);
  const chinese = block.match(/[一-龥]+/g);
  assert.equal(chinese, null, `英文右键菜单残留中文: ${chinese && chinese.join(", ")}`);
});

test("非 WPS 文字宿主不生成正文右键菜单", () => {
  for (const host of ["et", "wpp", "pdf"]) {
    const xml = genRibbon.buildRibbon(host, quickActions);
    assert.doesNotMatch(xml, /<contextMenus>/, `${host} 不应生成 contextMenus`);
  }
});
