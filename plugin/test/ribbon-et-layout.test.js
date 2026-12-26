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
const xml = genRibbon.buildRibbon("et", quickActions);
const enXml = genRibbon.buildRibbon("et", quickActions, (s) => dict[s] || s);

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

test("ET ribbon 收拢为 5 组紧凑布局：智能推荐并入主入口，低频操作收进下拉菜单", () => {
  assert.deepEqual(groupIds(xml), [
    "lingxiCore",
    "lingxi_et_beautify",
    "lingxi_et_data",
    "lingxi_et_formula",
    "lingxi_et_viz"
  ]);

  assert.deepEqual(labelsOf(groupBlock(xml, "lingxiCore")), ["打开文小舟", "智能推荐操作"]);
  const beautify = groupBlock(xml, "lingxi_et_beautify");
  assert.match(beautify, /<group id="lingxi_et_beautify" label="一键美化"/);
  assert.ok(beautify.includes('<menu id="menu.et.enhance" label="表格增强"'), "一键美化组应包含表格增强下拉菜单");
  assert.deepEqual(labelsOf(beautify), ["智能美化", "自动列宽", "冻结首行", "全部居中", "转成智能表", "条件格式高亮", "保护工作表", "导出 PDF"]);

  const data = groupBlock(xml, "lingxi_et_data");
  assert.ok(data.includes('<menu id="menu.et.dataTools" label="整理工具"'), "数据整理组应包含整理工具下拉菜单");
  assert.deepEqual(labelsOf(data), ["删除空白行", "数据去重", "文本分列", "合并同值", "分类汇总", "排序与筛选", "统一数字格式", "下拉验证"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_et_formula")), ["写公式", "解释公式", "解释数据", "异常检查"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_et_viz")), ["AI 生成图表", "迷你图", "AI 生成图片", "素材库"]);

  const bigButtons = [...xml.matchAll(/<button\b[^>]*size="large"[^>]*\/>/g)].map((m) => attr(m[0], "id"));
  assert.deepEqual(
    bigButtons,
    ["openWpsAiPane", "quick.et.beautify", "quick.et.dedupe", "quick.et.genFormula", "quick.et.insertChart"],
    "主入口/美化/去重/写公式/生成图表各有一个主按钮"
  );
});

test("ET ribbon 同组按钮图标互不相同，且图标资源都存在", () => {
  for (const gid of groupIds(xml)) {
    const btns = buttons(groupBlock(xml, gid));
    const icons = btns.map((b) => attr(b, "image"));
    assert.equal(new Set(icons).size, icons.length, `${gid} 组内图标重复: ${icons.join(", ")}`);
    for (const icon of icons) {
      assert.ok(fs.existsSync(path.join(__dirname, "..", icon)), `图标文件不存在: ${icon}`);
    }
  }
});

test("ET ribbon 分类按钮都带 screentip / supertip（右键菜单项不带）", () => {
  for (const gid of groupIds(xml)) {
    if (gid === "lingxiCore") continue;
    for (const b of buttons(groupBlock(xml, gid))) {
      const id = attr(b, "id");
      assert.ok(attr(b, "screentip"), `${id} 缺 screentip`);
      assert.ok(attr(b, "supertip"), `${id} 缺 supertip`);
    }
  }
  const ctxBlock = (xml.match(/<contextMenus>[\s\S]*?<\/contextMenus>/) || [""])[0];
  assert.ok(ctxBlock.includes('idMso="ContextMenuCell"'), "ET ribbon 应生成 ContextMenuCell 右键菜单");
  const ctxBtns = buttons(ctxBlock);
  assert.ok(ctxBtns.length >= 10, `ET 右键菜单应包含高频操作与更多子菜单（实际 ${ctxBtns.length}）`);
  for (const b of ctxBtns) {
    assert.equal(attr(b, "screentip"), "", "ET 右键菜单项不应带 screentip");
  }
  const wpsXml = genRibbon.buildRibbon("wps", quickActions);
  const wpsCtx = (wpsXml.match(/<contextMenus>[\s\S]*?<\/contextMenus>/) || [""])[0];
  assert.ok(wpsCtx);
  for (const b of buttons(wpsCtx)) {
    assert.equal(attr(b, "screentip"), "", "右键菜单项不应带 screentip");
  }
});

test("ET ribbon 的 label / 悬停文案都有英文词条，英文版不残留中文", () => {
  const script = genRibbon.buildRibbonCallbackScript("et", quickActions);
  const bound = [...script.matchAll(/bindLabel\("[^"]+",\s*"((?:[^"\\]|\\.)*)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.ok(bound.length >= 20, `应绑定全部标签（实际 ${bound.length}）`);
  const missing = bound.filter((l) => !(l in dict));
  assert.deepEqual(missing, [], `ET ribbon 标签缺英文翻译：${missing.join("、")}`);

  for (const gid of groupIds(xml)) {
    if (gid === "lingxiCore") continue;
    for (const b of buttons(groupBlock(xml, gid))) {
      for (const key of ["screentip", "supertip"]) {
        const v = attr(b, key);
        assert.ok(v in dict, `ET ${key} 缺英文词条：${v}`);
      }
    }
  }

  const leftover = (enXml.match(/(?:^|\s)(?:label|screentip|supertip)="[^"]*"/g) || []).filter((s) => /[一-龥]/.test(s));
  assert.deepEqual(leftover, [], `英文 ET ribbon 残留中文：${leftover.join(" ")}`);
});
