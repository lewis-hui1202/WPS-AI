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
const xml = genRibbon.buildRibbon("wps", quickActions);
const enXml = genRibbon.buildRibbon("wps", quickActions, (s) => dict[s] || s);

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

test("WPS 文字 ribbon 收拢碎组：5 组紧凑布局，润色风格收入下拉菜单，排版与总结提升为主按钮", () => {
  assert.deepEqual(groupIds(xml), [
    "lingxiCore",
    "lingxi_wps_writing",
    "lingxi_wps_polish",
    "lingxi_wps_document",
    "lingxi_wps_insight"
  ]);

  assert.deepEqual(labelsOf(groupBlock(xml, "lingxiCore")), ["打开文小舟", "智能推荐操作"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_wps_writing")), ["帮我写", "续写", "扩写", "缩写"]);
  const polishBlock = groupBlock(xml, "lingxi_wps_polish");
  assert.ok(polishBlock.includes('<menu id="menu.wps.rewriteStyles" label="改写风格"'), "润色组应包含改写风格下拉菜单");
  assert.deepEqual(labelsOf(polishBlock), [
    "快速润色",
    "重写", "优化", "更正式", "更学术", "党政风", "更活泼", "口语化",
    "翻译选中"
  ]);
  assert.deepEqual(
    labelsOf(groupBlock(xml, "lingxi_wps_document")),
    ["全文润色", "AI 排版", "批注校对", "合规检查", "生成/更新目录", "页眉页脚", "添加水印", "修订处理", "批注汇总", "导出 PDF"]
  );
  assert.ok(groupBlock(xml, "lingxi_wps_document").includes('<menu id="menu.wps.docTools" label="文档工具"'), "文档组应包含文档工具下拉菜单");
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_wps_insight")), ["全文总结", "文档脑图", "文档问答", "AI 生成图片", "素材库"]);

  const bigButtons = [...xml.matchAll(/<button\b[^>]*size="large"[^>]*\/>/g)].map((m) => attr(m[0], "id"));
  assert.deepEqual(
    bigButtons,
    ["openWpsAiPane", "quick.wps.helpWrite", "quick.wps.polish", "quick.wps.format", "quick.wps.summary"],
    "主入口/写作/润色/排版/总结各有一个主按钮"
  );
});

test("WPS 文字 ribbon 同组按钮图标互不相同，且图标资源都存在", () => {
  for (const gid of groupIds(xml)) {
    const btns = buttons(groupBlock(xml, gid));
    const icons = btns.map((b) => attr(b, "image"));
    assert.equal(new Set(icons).size, icons.length, `${gid} 组内图标重复: ${icons.join(", ")}`);
    for (const icon of icons) {
      assert.ok(fs.existsSync(path.join(__dirname, "..", icon)), `图标文件不存在: ${icon}`);
    }
  }
});

test("WPS 文字 ribbon 快捷按钮都带 screentip / supertip", () => {
  for (const gid of groupIds(xml)) {
    for (const b of buttons(groupBlock(xml, gid))) {
      if (attr(b, "id") === "openWpsAiPane") continue;
      const id = attr(b, "id");
      assert.ok(attr(b, "screentip"), `${id} 缺 screentip`);
      assert.ok(attr(b, "supertip"), `${id} 缺 supertip`);
    }
  }
  const ctxBlock = (xml.match(/<contextMenus>[\s\S]*?<\/contextMenus>/) || [""])[0];
  assert.ok(ctxBlock, "WPS 右键菜单应仍然生成");
  for (const b of buttons(ctxBlock)) {
    assert.equal(attr(b, "screentip"), "", "右键菜单项不应带 screentip");
  }
});

test("WPS 文字 ribbon 的 label / 悬停文案都有英文词条，英文版不残留中文且回调齐全", () => {
  const script = genRibbon.buildRibbonCallbackScript("wps", quickActions);
  const boundFns = [...script.matchAll(/bindLabel\("([^"]+)"/g)].map((m) => m[1]);
  const bound = [...script.matchAll(/bindLabel\("[^"]+",\s*"((?:[^"\\]|\\.)*)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`));
  const missing = bound.filter((l) => !(l in dict));
  assert.deepEqual(missing, [], `WPS ribbon 标签缺英文翻译：${missing.join("、")}`);

  const actionIds = [...xml.matchAll(/<button\b[^>]*id="(quick\.wps\.[^"]+)"/g)].map((m) => m[1]);
  assert.equal(actionIds.length, 29, "29 个快捷指令都应出现在 ribbon 上（含并入主入口组的智能推荐与文档工具菜单）");
  for (const id of actionIds) {
    assert.ok(boundFns.includes(`GetLabel_${id.replace(/[^A-Za-z0-9]+/g, "_")}`), `缺少 ${id} 的 getLabel 绑定`);
  }

  for (const gid of groupIds(xml)) {
    for (const b of buttons(groupBlock(xml, gid))) {
      if (attr(b, "id") === "openWpsAiPane") continue;
      for (const key of ["screentip", "supertip"]) {
        const v = attr(b, key);
        assert.ok(v in dict, `WPS ${key} 缺英文词条：${v}`);
      }
    }
  }

  const leftover = (enXml.match(/(?:^|\s)(?:label|screentip|supertip)="[^"]*"/g) || []).filter((s) => /[一-龥]/.test(s));
  assert.deepEqual(leftover, [], `英文 WPS ribbon 残留中文：${leftover.join(" ")}`);
});
