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
const xml = genRibbon.buildRibbon("pdf", quickActions);
const enXml = genRibbon.buildRibbon("pdf", quickActions, (s) => dict[s] || s);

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

test("PDF ribbon 扩展为 4 组 12 个入口：智能推荐并入主入口，覆盖翻译/总结/提取/审阅", () => {
  assert.deepEqual(groupIds(xml), [
    "lingxiCore",
    "lingxi_pdf_translate",
    "lingxi_pdf_document",
    "lingxi_pdf_review"
  ]);

  assert.deepEqual(labelsOf(groupBlock(xml, "lingxiCore")), ["打开文小舟", "智能推荐操作"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_pdf_translate")), ["对照翻译", "全文翻译", "文档脑图"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_pdf_document")), ["全文总结", "PDF 问答", "逐页要点", "术语解释"]);
  assert.deepEqual(labelsOf(groupBlock(xml, "lingxi_pdf_review")), ["信息提取", "风险审阅", "论文精读"]);

  const bigButtons = [...xml.matchAll(/<button\b[^>]*size="large"[^>]*\/>/g)].map((m) => attr(m[0], "id"));
  assert.deepEqual(
    bigButtons,
    ["openWpsAiPane", "quick.pdf.parallelTranslate", "quick.pdf.summary", "quick.pdf.extractInfo"]
  );
});

test("PDF ribbon 同组按钮图标互不相同，且图标资源都存在", () => {
  for (const gid of groupIds(xml)) {
    const btns = buttons(groupBlock(xml, gid));
    const icons = btns.map((b) => attr(b, "image"));
    assert.equal(new Set(icons).size, icons.length, `${gid} 组内图标重复: ${icons.join(", ")}`);
    for (const icon of icons) {
      assert.ok(fs.existsSync(path.join(__dirname, "..", icon)), `图标文件不存在: ${icon}`);
    }
  }
});

test("PDF ribbon 的 label / 悬停文案都有英文词条，英文版不残留中文", () => {
  const script = genRibbon.buildRibbonCallbackScript("pdf", quickActions);
  const bound = [...script.matchAll(/bindLabel\("[^"]+",\s*"((?:[^"\\]|\\.)*)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`));
  const missing = bound.filter((l) => !(l in dict));
  assert.deepEqual(missing, [], `PDF ribbon 标签缺英文翻译：${missing.join("、")}`);

  const leftover = (enXml.match(/(?:^|\s)(?:label|screentip|supertip)="[^"]*"/g) || []).filter((s) => /[一-龥]/.test(s));
  assert.deepEqual(leftover, [], `英文 PDF ribbon 残留中文：${leftover.join(" ")}`);
});
