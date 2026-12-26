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

const dict = loadI18nDict();
const xml = genRibbon.buildRibbon("wpp", quickActions);
const enXml = genRibbon.buildRibbon("wpp", quickActions, (s) => dict[s] || s);

function groupIds(source) {
  return [...source.matchAll(/<group id="([^"]+)"/g)].map((m) => m[1]);
}

function groupBlock(source, id) {
  const m = source.match(new RegExp(`<group id="${id}"[\\s\\S]*?</group>`));
  return m ? m[0] : "";
}

function buttons(block) {
  return [...block.matchAll(/<button\b[^>]*\/>/g)].map((m) => m[0]);
}

function attr(btn, name) {
  const m = btn.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? m[1] : "";
}

function labelsOf(block) {
  return buttons(block).map((b) => attr(b, "label"));
}

test("WPP ribbon 收拢为 4 组紧凑布局：智能推荐并入主入口，低频操作收进下拉菜单", () => {
  assert.deepEqual(groupIds(xml), [
    "lingxiCore",
    "lingxi_wpp_generate",
    "lingxi_wpp_rewrite",
    "lingxi_wpp_check"
  ]);

  assert.deepEqual(labelsOf(groupBlock(xml, "lingxiCore")), ["打开文小舟", "智能推荐操作"]);
  const gen = groupBlock(xml, "lingxi_wpp_generate");
  assert.ok(gen.includes('<menu id="menu.wpp.moreGen" label="更多生成"'), "生成组应包含更多生成下拉菜单");
  assert.deepEqual(labelsOf(gen), ["AI 生成 PPT", "大纲生成 PPT", "AI 生成封面", "AI 生成单页", "AI 生成多页", "插入数据图表", "AI 生成图片", "素材库"]);

  const rewrite = groupBlock(xml, "lingxi_wpp_rewrite");
  assert.ok(rewrite.includes('<menu id="menu.wpp.textRewrite" label="文本改写"'), "风格与改写组应包含文本改写下拉菜单");
  assert.ok(rewrite.includes('<menu id="menu.wpp.layoutMotion" label="排版动效"'), "风格与改写组应包含排版动效下拉菜单");
  assert.deepEqual(labelsOf(rewrite), ["PPT 风格", "统一风格", "去 AI 味", "帮我写", "扩写", "缩写", "润色", "简化这页", "帮我改", "一键对齐", "切换与动画", "换背景配色"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_wpp_check")), ["AI 演讲稿", "这页演讲稿", "解释这页", "AI 检查校对", "批注汇总", "导出 PDF"]);

  const bigButtons = [...xml.matchAll(/<button\b[^>]*size="large"[^>]*\/>/g)].map((m) => attr(m[0], "id"));
  assert.deepEqual(
    bigButtons,
    ["openWpsAiPane", "quick.wpp.genPpt", "lingxiStyleBtn", "quick.wpp.speakerNotes"],
    "主入口/生成PPT/PPT风格/AI演讲稿各有一个主按钮"
  );
});

test("WPP ribbon 同组按钮图标互不相同，且图标资源都存在", () => {
  for (const gid of groupIds(xml)) {
    const btns = buttons(groupBlock(xml, gid));
    const icons = btns.map((b) => attr(b, "image"));
    assert.equal(new Set(icons).size, icons.length, `${gid} 组内图标重复: ${icons.join(", ")}`);
    for (const icon of icons) {
      assert.ok(fs.existsSync(path.join(__dirname, "..", icon)), `图标文件不存在: ${icon}`);
    }
  }
});

test("WPP ribbon 的 label / 悬停文案都有英文词条，英文版不残留中文", () => {
  const script = genRibbon.buildRibbonCallbackScript("wpp", quickActions);
  const bound = [...script.matchAll(/bindLabel\("[^"]+",\s*"((?:[^"\\]|\\.)*)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`));
  const missing = bound.filter((l) => !(l in dict));
  assert.deepEqual(missing, [], `WPP ribbon 标签缺英文翻译：${missing.join("、")}`);

  const leftover = (enXml.match(/(?:^|\s)(?:label|screentip|supertip)="[^"]*"/g) || []).filter((s) => /[一-龥]/.test(s));
  assert.deepEqual(leftover, [], `英文 WPP ribbon 残留中文：${leftover.join(" ")}`);
});
