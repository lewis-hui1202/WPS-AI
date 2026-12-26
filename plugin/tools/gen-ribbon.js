#!/usr/bin/env node
/**
 * 根据 js/quick-actions.js + package.json 的 addonType，生成 ribbon.xml。
 *
 * 思路：
 *   - 读取当前 addonType（wps/et/wpp/pdf）
 *   - 加载 quick-actions.js 拿到该宿主的 QUICK_ACTIONS、CATEGORY_LABELS、CATEGORY_ICON
 *   - 按分类生成 <group label="写作"><button .../></group> 这样的 ribbon 结构
 *   - 每个 button 的 image 用对应分类的线性图标
 *
 * 用法：
 *   node tools/gen-ribbon.js          # 按当前 addonType 生成
 *   node tools/gen-ribbon.js wps      # 强制指定宿主
 */

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const generatedRibbonCallbacksPath = path.resolve(root, "js", "ribbon-callbacks.generated.js");

function loadQuickActions() {
  const code = fs.readFileSync(path.resolve(root, "js/quick-actions.js"), "utf8");
  const win = {};
  new Function("window", code)(win);
  if (!win.WpsAiQuickActions) throw new Error("quick-actions.js 没有挂到 window.WpsAiQuickActions");
  return win.WpsAiQuickActions;
}

// 加载 i18n 词典（zh→en），生成英文版 ribbon.en.xml 用。
// i18n.js 是浏览器 IIFE，无 DOM 时内部全部 try/catch 安全跳过。
function loadI18nDict() {
  try {
    const code = fs.readFileSync(path.resolve(root, "js/i18n.js"), "utf8");
    const win = {};
    new Function("window", code)(win);
    return (win.WpsAiI18n && win.WpsAiI18n._dict) || {};
  } catch (e) {
    console.warn("[gen-ribbon] 加载 i18n 词典失败（英文 ribbon 将回退中文 label）:", e.message);
    return {};
  }
}

function readAddonType() {
  const cliArg = process.argv[2];
  if (cliArg && ["wps", "et", "wpp", "pdf"].includes(cliArg)) return cliArg;
  const pkg = JSON.parse(fs.readFileSync(path.resolve(root, "package.json"), "utf8"));
  return pkg.addonType || "wps";
}

function escapeXml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

// 右键菜单：WPS 的 customUI 引擎同样支持 Office 的 <contextMenus> 节点，
// - WPS 文字：<contextMenu idMso="ContextMenuText">（res/wpscommon.kuip: id="Text"）
// - WPS 表格：<contextMenu idMso="ContextMenuCell">（res/etcommon.kuip: id="Cell"）
// 在正文/选区或单元格上右键即可看到这里声明的按钮。
// 顶层菜单项文案统一带「文小舟·」前缀：右键菜单里同时有 WPS 自带的 AI 润色/扩写/
// 缩写或表格操作，必须让用户一眼分清哪个是我们的。
// 按钮的 onAction / getImage 复用 ribbon 快捷指令已有的生成回调（quick.<host>.<key>），
// 点击后与功能区快捷按钮走完全相同的流程；getLabel 用 ctx 自己的回调，
// 这样带前缀的文案也能走 i18n 词典。
const CONTEXT_MENU_PREFIX = "文小舟·";
const CONTEXT_MENUS = {
  wps: {
    idMso: "ContextMenuText",
    // 顶层按钮：高频选区改写操作（文案带「文小舟·」前缀）
    entries: [
      { key: "polish", prefixed: true },
      { key: "rewrite", prefixed: true },
      { key: "expand", prefixed: true },
      { key: "shrink", prefixed: true },
      { key: "translate", prefixed: true },
      {
        id: "ctx.wps.more",
        label: "更多改写",
        prefixed: true,
        items: [
          { key: "optimize" },
          { key: "polishFormal" },
          { key: "polishAcademic" },
          { key: "polishGov" },
          { key: "polishLively" },
          { key: "polishCasual" }
        ]
      }
    ]
  },
  et: {
    idMso: "ContextMenuCell",
    // 顶层按钮：单元格/选区高频操作（文案带「文小舟·」前缀）
    entries: [
      { key: "beautify", prefixed: true },
      { key: "explainFormula", prefixed: true },
      { key: "explainRange", prefixed: true },
      { key: "genFormula", prefixed: true },
      { key: "insertChart", prefixed: true },
      {
        id: "ctx.et.more",
        label: "更多表格操作",
        prefixed: true,
        items: [
          { key: "autofit" },
          { key: "dedupe" },
          { key: "deleteBlank" },
          { key: "splitColumns" },
          { key: "mergeSame" },
          { key: "subtotal" },
          { key: "conditionalFormat" },
          { key: "anomalyCheck" }
        ]
      }
    ]
  }
};

// 某个右键菜单按钮的中文原文（同时用作 getLabel 的回退文本和 i18n 查词键）。
function contextMenuButtonZhLabel(entry) {
  const act = entry.act;
  return entry.prefixed ? CONTEXT_MENU_PREFIX + act.label : act.label;
}

// 收集某个宿主右键菜单里所有按钮的中文 label，供回调脚本绑定 getLabel。
function collectContextMenuLabelBindings(host, qa) {
  const conf = CONTEXT_MENUS[host];
  if (!conf) return [];
  const bindings = [];
  const add = (item, prefixed) => {
    const act = qa.findByKey(host, item.key);
    if (!act) return;
    const id = `ctx.${host}.${item.key}`;
    bindings.push([labelCallbackName(id), contextMenuButtonZhLabel({ act, prefixed })]);
  };
  conf.entries.forEach((entry) => {
    if (entry.items) {
      bindings.push([labelCallbackName(entry.id), entry.prefixed ? CONTEXT_MENU_PREFIX + entry.label : entry.label]);
      entry.items.forEach((item) => add(item, false));
    } else {
      add(entry, !!entry.prefixed);
    }
  });
  return bindings;
}

// 生成右键菜单按钮一行。<button> 不写 size（菜单项只有普通尺寸），
// onAction / getImage 与 ribbon 上同名快捷按钮完全复用；getLabel 用 ctx 独立回调。
function contextMenuButtonLine(host, qa, key, prefixed, tr, indent) {
  const rid = `quick.${host}.${key}`;
  const cid = `ctx.${host}.${key}`;
  const act = qa.findByKey(host, key);
  if (!act) throw new Error(`[gen-ribbon] 右键菜单引用了不存在的快捷指令: ${host}.${key}`);
  const iconPath = iconPathForButton(host, qa, rid, act, act.category);
  const labelZh = contextMenuButtonZhLabel({ act, prefixed });
  const attrs = [
    `id="${escapeXml(cid)}"`,
    `label="${escapeXml(tr(labelZh))}"`,
    `getLabel="${labelCallbackName(cid)}"`,
    `image="${escapeXml(iconPath)}"`,
    `onAction="${actionCallbackName(rid)}"`,
    `getImage="${imageCallbackName(rid)}"`
  ];
  return `${indent}<button ${attrs.join(" ")}/>`;
}

function buildContextMenuLines(host, qa, tr) {
  const conf = CONTEXT_MENUS[host];
  if (!conf) return [];
  const lines = [];
  lines.push('  <contextMenus>');
  lines.push(`    <contextMenu idMso="${escapeXml(conf.idMso)}">`);
  lines.push(`      <menuSeparator id="${escapeXml(`ctx.${host}.sep`)}"/>`);
  conf.entries.forEach((entry) => {
    if (entry.items) {
      const labelZh = entry.prefixed ? CONTEXT_MENU_PREFIX + entry.label : entry.label;
      lines.push(`      <menu id="${escapeXml(entry.id)}" label="${escapeXml(tr(labelZh))}">`);
      entry.items.forEach((item) => {
        lines.push(contextMenuButtonLine(host, qa, item.key, false, tr, "        "));
      });
      lines.push('      </menu>');
    } else {
      lines.push(contextMenuButtonLine(host, qa, entry.key, !!entry.prefixed, tr, "      "));
    }
  });
  lines.push('    </contextMenu>');
  lines.push('  </contextMenus>');
  return lines;
}

function callbackSuffixFromId(id) {
  return String(id || "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    || "unknown";
}

function actionCallbackName(id) {
  return `OnAction_${callbackSuffixFromId(id)}`;
}

function imageCallbackName(id) {
  return `GetImage_${callbackSuffixFromId(id)}`;
}

// 国际化：label 走 getLabel 回调动态取（英文界面返回翻译，词典没有回退中文）。
// 静态 label 属性保留作兜底 —— 老 WPS 不认 getLabel 时仍显示中文。
function labelCallbackName(id) {
  return `GetLabel_${callbackSuffixFromId(id)}`;
}

function pngIconPath(iconPath) {
  return String(iconPath || "images/ai.png").replace(/\.svg(?:$|\?)/, (match) => match.replace(".svg", ".png"));
}

function iconPathForButton(host, qa, id, action, category) {
  if (id === "openWpsAiPane") return "images/ai.png";
  if (id === "lingxiStyleBtn") return "images/icons/palette.png";
  if (id === "lingxiUnifyBtn") return "images/icons/wand.png";
  if (id === "lingxiDeAiBtn") return "images/icons/scrub.png";
  // 快捷指令自带专属图标时优先用它（同一分组里每个按钮可以有不同图标）
  if (action && action.icon) return pngIconPath(action.icon);
  const resolvedCategory = category || action?.category || "";
  return pngIconPath(qa.CATEGORY_ICON?.[resolvedCategory]);
}

function buttonAttrs({ id, label, size, iconPath, visible = false, screentip = "", supertip = "" }) {
  const attrs = [
    `id="${escapeXml(id)}"`,
    `label="${escapeXml(label)}"`,
    `getLabel="${labelCallbackName(id)}"`,
    `size="${escapeXml(size)}"`,
    `image="${escapeXml(iconPath)}"`,
    `onAction="${actionCallbackName(id)}"`,
    `getImage="${imageCallbackName(id)}"`
  ];
  if (screentip) attrs.push(`screentip="${escapeXml(screentip)}"`);
  if (supertip) attrs.push(`supertip="${escapeXml(supertip)}"`);
  if (visible) attrs.push('getVisible="OnGetVisible"');
  attrs.push('getEnabled="OnGetEnabled"');
  return attrs.join(" ");
}

function buildRibbonCallbackScript(host, qa) {
  const BUILTIN_LABELS = {
    openWpsAiPane: "打开文小舟",
    lingxiStyleBtn: "PPT 风格",
    lingxiUnifyBtn: "统一风格",
    lingxiDeAiBtn: "去 AI 味"
  };
  const ids = ["openWpsAiPane"];
  if (host === "wpp") ids.push("lingxiStyleBtn", "lingxiUnifyBtn", "lingxiDeAiBtn");
  const labelById = Object.assign({}, BUILTIN_LABELS);
  // 分组 / Tab 的 getLabel 绑定（fnName → 中文原文）
  const extraLabels = [[labelCallbackName("tab.wpsAiTab"), "文小舟"], [labelCallbackName("group.lingxiCore"), "文小舟"]];
  // 右键菜单按钮的 getLabel：文案带「文小舟·」前缀，不能复用 quick 的无前缀回调
  extraLabels.push(...collectContextMenuLabelBindings(host, qa));
  // 宿主专属分组标题与下拉菜单收拢（避免 Word 润色组 8 个按钮平铺太拥挤）
  const GROUP_LABEL_OVERRIDES = {
    wps: {
      polish: "润色与翻译",
      insight: "理解与配图"
    },
    wpp: {
      generate: "生成与配图",
      rewrite: "风格与改写",
      check: "校对与演讲"
    },
    pdf: {
      translate: "阅读与翻译",
      document: "总结与问答",
      review: "提取与审阅"
    }
  };
  const RIBBON_MENUS = {
    wps: {
      polish: {
        id: "menu.wps.rewriteStyles",
        label: "改写风格",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "改写风格",
        supertip: "按重写、优化、正式、学术、党政风、活泼或口语化风格改写选区。",
        keys: ["rewrite", "optimize", "polishFormal", "polishAcademic", "polishGov", "polishLively", "polishCasual"]
      },
      document: {
        id: "menu.wps.docTools",
        label: "文档工具",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "文档工具",
        supertip: "目录、页眉页脚、水印、修订处理、批注汇总与导出 PDF。",
        keys: ["genToc", "headerFooter", "watermark", "revisionsSummary", "commentsSummary", "exportPdf"]
      }
    },
    et: {
      beautify: {
        id: "menu.et.enhance",
        label: "表格增强",
        icon: "images/icons/table.png",
        size: "normal",
        screentip: "表格增强",
        supertip: "转成智能表、条件格式高亮、保护工作表或导出 PDF。",
        keys: ["createTable", "conditionalFormat", "protectSheet", "exportPdf"]
      },
      data: {
        id: "menu.et.dataTools",
        label: "整理工具",
        icon: "images/icons/edit.png",
        size: "normal",
        screentip: "整理工具",
        supertip: "分列、合并同值、分类汇总、排序筛选、数字格式与下拉验证。",
        keys: ["splitColumns", "mergeSame", "subtotal", "sortFilter", "numberFormat", "dataValidation"]
      }
    },
    wpp: {
      generate: {
        id: "menu.wpp.moreGen",
        label: "更多生成",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "更多生成",
        supertip: "单独生成封面、单页、多页或插入数据图表。",
        keys: ["cover", "genOne", "genMany", "insertChart"]
      },
      rewrite: [
        {
          id: "menu.wpp.textRewrite",
          label: "文本改写",
          icon: "images/icons/polish.png",
          size: "normal",
          screentip: "文本改写",
          supertip: "帮我写、扩写、缩写、润色或简化当前页文字。",
          keys: ["helpWrite", "expand", "shrink", "polish", "simplifyPage"]
        },
        {
          id: "menu.wpp.layoutMotion",
          label: "排版动效",
          icon: "images/icons/table.png",
          size: "normal",
          screentip: "排版动效",
          supertip: "一键对齐元素、设置切换与动画或更换背景配色。",
          keys: ["alignShapes", "transitionAnim", "changeBg"]
        }
      ]
    }
  };
  function groupDisplayLabel(host, group) {
    return (GROUP_LABEL_OVERRIDES[host] && GROUP_LABEL_OVERRIDES[host][group.category]) || group.label;
  }

  qa.getRibbonGroups(host).forEach((group) => {
    extraLabels.push([labelCallbackName(`group.lingxi_${host}_${group.category}`), groupDisplayLabel(host, group)]);
    const rawMenu = RIBBON_MENUS[host] && RIBBON_MENUS[host][group.category];
    const menus = Array.isArray(rawMenu) ? rawMenu : (rawMenu ? [rawMenu] : []);
    menus.forEach((m) => extraLabels.push([labelCallbackName(m.id), m.label]));
    group.actions.forEach((act) => {
      const id = `quick.${host}.${act.key}`;
      ids.push(id);
      labelById[id] = act.label;
    });
  });

  const lines = [];
  lines.push("// Auto-generated by tools/gen-ribbon.js. Do not edit manually.");
  lines.push("(function registerGeneratedRibbonCallbacks(global) {");
  lines.push('  "use strict";');
  lines.push("  const bindAction = global.__lingxiBindRibbonAction;");
  lines.push("  const bindImage = global.__lingxiBindRibbonImage;");
  lines.push("  const bindLabel = global.__lingxiBindRibbonLabel;");
  lines.push("  const trace = global.__lingxiTraceStatic;");
  lines.push(`  if (typeof trace === "function") trace("generated.ribbonCallbacks.start", ${JSON.stringify({ host, count: ids.length })});`);
  ids.forEach((id) => {
    lines.push(`  if (typeof bindAction === "function") bindAction(${JSON.stringify(actionCallbackName(id))}, ${JSON.stringify(id)});`);
    lines.push(`  if (typeof bindImage === "function") bindImage(${JSON.stringify(imageCallbackName(id))}, ${JSON.stringify(id)});`);
    if (labelById[id]) {
      lines.push(`  if (typeof bindLabel === "function") bindLabel(${JSON.stringify(labelCallbackName(id))}, ${JSON.stringify(labelById[id])});`);
    }
  });
  extraLabels.forEach(([fnName, zhLabel]) => {
    lines.push(`  if (typeof bindLabel === "function") bindLabel(${JSON.stringify(fnName)}, ${JSON.stringify(zhLabel)});`);
  });
  lines.push(`  if (typeof trace === "function") trace("generated.ribbonCallbacks.done", ${JSON.stringify({ host, ids })});`);
  lines.push("})(window);");
  lines.push("");
  return lines.join("\n");
}

// 一条快捷指令对应的 ribbon <button> 行（尺寸 / 专属图标 / 悬停提示都从指令定义里取）
function quickButtonLine(host, qa, act, category, tr, indent) {
  const id = `quick.${host}.${act.key}`;
  return `${indent}<button ${buttonAttrs({
    id,
    label: tr(act.label),
    size: act.size === "large" ? "large" : "normal",
    iconPath: iconPathForButton(host, qa, id, act, category),
    screentip: act.screentip ? tr(act.screentip) : "",
    supertip: act.supertip ? tr(act.supertip) : ""
  })}/>`;
}

// translate：label 翻译函数（zh 版恒等返回，en 版查词典、查不到回退中文）
function buildRibbon(host, qa, translate) {
  const tr = translate || ((s) => s);
  const groups = qa.getRibbonGroups(host);
  // core: true 的指令不单独成组，直接并进主入口「文小舟」组（避免出现只有 1 个按钮的碎组）
  const coreActions = [];
  groups.forEach((g) => g.actions.forEach((act) => { if (act.core) coreActions.push({ act, category: g.category }); }));
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<customUI xmlns="http://schemas.microsoft.com/office/2006/01/customui" onLoad="OnAddinLoad">');
  lines.push('  <ribbon startFromScratch="false">');
  lines.push('    <tabs>');
  // 所有四个宿主都把文小舟 插在"开始"前面。WPS Office 主程序里 wps/et/wpp/PDF 阅读模式
  // 的"开始"标签 mso id 统一是 TabHome（早期排查 PDF 不显示其实是 serve-permanent
  // 的 /pdf/* 路由 404 导致的，跟 anchor 无关）。
  lines.push(`      <tab id="wpsAiTab" label="${escapeXml(tr("文小舟"))}" getLabel="${labelCallbackName("tab.wpsAiTab")}" 	insertBeforeMso="TabHome">`);

  // 主入口 group：「打开文小舟」 + core 指令
  lines.push(`        <group id="lingxiCore" label="${escapeXml(tr("文小舟"))}" getLabel="${labelCallbackName("group.lingxiCore")}">`);
  lines.push(`          <button ${buttonAttrs({ id: "openWpsAiPane", label: tr("打开文小舟"), size: "large", iconPath: iconPathForButton(host, qa, "openWpsAiPane"), visible: true })}/>`);
  coreActions.forEach(({ act, category }) => {
    lines.push(quickButtonLine(host, qa, act, category, tr, "          "));
  });
  lines.push('        </group>');

  const GROUP_LABEL_OVERRIDES = {
    wps: {
      polish: "润色与翻译",
      insight: "理解与配图"
    },
    wpp: {
      generate: "生成与配图",
      rewrite: "风格与改写",
      check: "校对与演讲"
    },
    pdf: {
      translate: "阅读与翻译",
      document: "总结与问答",
      review: "提取与审阅"
    }
  };
  const RIBBON_MENUS = {
    wps: {
      polish: {
        id: "menu.wps.rewriteStyles",
        label: "改写风格",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "改写风格",
        supertip: "按重写、优化、正式、学术、党政风、活泼或口语化风格改写选区。",
        keys: ["rewrite", "optimize", "polishFormal", "polishAcademic", "polishGov", "polishLively", "polishCasual"]
      },
      document: {
        id: "menu.wps.docTools",
        label: "文档工具",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "文档工具",
        supertip: "目录、页眉页脚、水印、修订处理、批注汇总与导出 PDF。",
        keys: ["genToc", "headerFooter", "watermark", "revisionsSummary", "commentsSummary", "exportPdf"]
      }
    },
    et: {
      beautify: {
        id: "menu.et.enhance",
        label: "表格增强",
        icon: "images/icons/table.png",
        size: "normal",
        screentip: "表格增强",
        supertip: "转成智能表、条件格式高亮、保护工作表或导出 PDF。",
        keys: ["createTable", "conditionalFormat", "protectSheet", "exportPdf"]
      },
      data: {
        id: "menu.et.dataTools",
        label: "整理工具",
        icon: "images/icons/edit.png",
        size: "normal",
        screentip: "整理工具",
        supertip: "分列、合并同值、分类汇总、排序筛选、数字格式与下拉验证。",
        keys: ["splitColumns", "mergeSame", "subtotal", "sortFilter", "numberFormat", "dataValidation"]
      }
    },
    wpp: {
      generate: {
        id: "menu.wpp.moreGen",
        label: "更多生成",
        icon: "images/icons/wand.png",
        size: "normal",
        screentip: "更多生成",
        supertip: "单独生成封面、单页、多页或插入数据图表。",
        keys: ["cover", "genOne", "genMany", "insertChart"]
      },
      rewrite: [
        {
          id: "menu.wpp.textRewrite",
          label: "文本改写",
          icon: "images/icons/polish.png",
          size: "normal",
          screentip: "文本改写",
          supertip: "帮我写、扩写、缩写、润色或简化当前页文字。",
          keys: ["helpWrite", "expand", "shrink", "polish", "simplifyPage"]
        },
        {
          id: "menu.wpp.layoutMotion",
          label: "排版动效",
          icon: "images/icons/table.png",
          size: "normal",
          screentip: "排版动效",
          supertip: "一键对齐元素、设置切换与动画或更换背景配色。",
          keys: ["alignShapes", "transitionAnim", "changeBg"]
        }
      ]
    }
  };
  function groupDisplayLabel(host, group) {
    return (GROUP_LABEL_OVERRIDES[host] && GROUP_LABEL_OVERRIDES[host][group.category]) || group.label;
  }

  // 各分类 group（core 指令已并入主入口组，这里跳过；没有剩余按钮的分组也不渲染）
  groups.forEach((g) => {
    const visible = g.actions.filter((act) => !act.core);
    if (!visible.length) return;
    const groupId = `lingxi_${host}_${g.category}`;
    const groupLabel = groupDisplayLabel(host, g);
    const rawMenu = RIBBON_MENUS[host] && RIBBON_MENUS[host][g.category];
    const menus = Array.isArray(rawMenu) ? rawMenu : (rawMenu ? [rawMenu] : []);
    const keyToMenu = new Map();
    menus.forEach((m) => m.keys.forEach((k) => keyToMenu.set(k, m)));
    lines.push(`        <group id="${escapeXml(groupId)}" label="${escapeXml(tr(groupLabel))}" getLabel="${labelCallbackName(`group.${groupId}`)}">`);
    if (host === "wpp" && g.category === "rewrite") {
      lines.push(`          <button ${buttonAttrs({ id: "lingxiStyleBtn", label: tr("PPT 风格"), size: "large", iconPath: iconPathForButton(host, qa, "lingxiStyleBtn") })}/>`);
      lines.push(`          <button ${buttonAttrs({ id: "lingxiUnifyBtn", label: tr("统一风格"), size: "normal", iconPath: iconPathForButton(host, qa, "lingxiUnifyBtn") })}/>`);
      lines.push(`          <button ${buttonAttrs({ id: "lingxiDeAiBtn", label: tr("去 AI 味"), size: "normal", iconPath: iconPathForButton(host, qa, "lingxiDeAiBtn") })}/>`);
    }
    const renderedMenuIds = new Set();
    visible.forEach((act) => {
      const menuConf = keyToMenu.get(act.key);
      if (menuConf) {
        if (renderedMenuIds.has(menuConf.id)) return;
        renderedMenuIds.add(menuConf.id);
        const menuKeySet = new Set(menuConf.keys);
        const menuItems = visible.filter((item) => menuKeySet.has(item.key));
        const menuAttrs = [
          `id="${escapeXml(menuConf.id)}"`,
          `label="${escapeXml(tr(menuConf.label))}"`,
          `getLabel="${labelCallbackName(menuConf.id)}"`,
          `size="${escapeXml(menuConf.size || "normal")}"`,
          `image="${escapeXml(menuConf.icon)}"`,
          `screentip="${escapeXml(tr(menuConf.screentip || menuConf.label))}"`,
          `supertip="${escapeXml(tr(menuConf.supertip || ""))}"`,
          'getEnabled="OnGetEnabled"'
        ];
        lines.push(`          <menu ${menuAttrs.join(" ")}>`);
        menuItems.forEach((item) => {
          const id = `quick.${host}.${item.key}`;
          const attrs = [
            `id="${escapeXml(id)}"`,
            `label="${escapeXml(tr(item.label))}"`,
            `getLabel="${labelCallbackName(id)}"`,
            `image="${escapeXml(iconPathForButton(host, qa, id, item, g.category))}"`,
            `onAction="${actionCallbackName(id)}"`,
            `getImage="${imageCallbackName(id)}"`,
            item.screentip ? `screentip="${escapeXml(tr(item.screentip))}"` : "",
            item.supertip ? `supertip="${escapeXml(tr(item.supertip))}"` : "",
            'getEnabled="OnGetEnabled"'
          ].filter(Boolean);
          lines.push(`            <button ${attrs.join(" ")}/>`);
        });
        lines.push("          </menu>");
        return;
      }
      lines.push(quickButtonLine(host, qa, act, g.category, tr, "          "));
    });
    lines.push('        </group>');
  });

  lines.push('      </tab>');
  lines.push('    </tabs>');
  lines.push('  </ribbon>');
  // WPS 文字：把选区改写快捷指令挂到内置文字右键菜单（正文右键即可修改）
  lines.push(...buildContextMenuLines(host, qa, tr));
  lines.push('</customUI>');
  return lines.join("\n") + "\n";
}

function main() {
  const qa = loadQuickActions();
  const host = readAddonType();
  // 双语言双文件：ribbon.xml（中文，默认）+ ribbon.en.xml（英文）。
  // 静态服务按 ~/.lingxi-ai/ui-lang.txt 决定给 WPS 哪份（getLabel 动态回调
  // 在部分 WPS 版本不生效，label 必须在 xml 里就是目标语言；重启 WPS 生效）。
  const dict = loadI18nDict();
  const trEn = (s) => dict[s] || s;
  const xmlZh = buildRibbon(host, qa);
  const xmlEn = buildRibbon(host, qa, trEn);
  const callbackJs = buildRibbonCallbackScript(host, qa);
  const target = path.resolve(root, "ribbon.xml");
  const targetEn = path.resolve(root, "ribbon.en.xml");
  fs.writeFileSync(target, xmlZh);
  fs.writeFileSync(targetEn, xmlEn);
  fs.writeFileSync(generatedRibbonCallbacksPath, callbackJs);
  const groups = qa.getRibbonGroups(host);
  const buttonCount = groups.reduce((sum, g) => sum + g.actions.length, 0);
  console.log(`[gen-ribbon] addonType=${host} → ${groups.length} 组、${buttonCount} 个快捷按钮，写入 ${target} + ${path.basename(targetEn)}`);
}

if (require.main === module) {
  main();
}

module.exports = {
  actionCallbackName,
  buildRibbon,
  buildRibbonCallbackScript,
  buttonAttrs,
  iconPathForButton,
  imageCallbackName,
  loadQuickActions,
  pngIconPath,
  readAddonType
};
