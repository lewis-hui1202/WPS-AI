const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const taskpane = fs.readFileSync(path.join(__dirname, "../taskpane.html"), "utf8");
const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../css/style.css"), "utf8");
const providerAssetsDir = path.join(__dirname, "../images/providers");

function imagePickerBody() {
  const start = appJs.indexOf("function openImageProviderTypePicker(onPick)");
  const end = appJs.indexOf("async function fetchImageModelsWithProxyMode", start);
  assert.ok(start >= 0 && end > start, "找不到生图渠道选择器实现");
  return appJs.slice(start, end);
}

function chatProviderListBody() {
  const start = appJs.indexOf("function renderChatProvidersList()");
  const end = appJs.indexOf("// 把单张卡片的表单值写回 chatProviders 条目", start);
  assert.ok(start >= 0 && end > start, "找不到聊天供应商目录实现");
  return appJs.slice(start, end);
}

function presetPickerBody() {
  const start = appJs.indexOf("function renderPresetPicker()");
  const end = appJs.indexOf("function closePresetPicker()", start);
  assert.ok(start >= 0 && end > start, "找不到聊天供应商预设选择器实现");
  return appJs.slice(start, end);
}

function imageProviderListBody() {
  const start = appJs.indexOf("function renderImageProvidersList()");
  const end = appJs.indexOf("function renderImageProviderBody(p)", start);
  assert.ok(start >= 0 && end > start, "找不到生图渠道目录实现");
  return appJs.slice(start, end);
}

test("新增生图渠道弹窗使用可访问的专用选择器", () => {
  const body = imagePickerBody();
  assert.match(body, /role["']?,\s*["']dialog|setAttribute\(["']role["'],\s*["']dialog/);
  assert.match(body, /image-provider-picker-modal/, "弹窗需要独立 class，避免复用聊天供应商样式");
  assert.match(body, /image-provider-picker-card/, "弹窗卡片需要独立 class");
  assert.match(body, /document\.createElement\(["']button["']\)/, "渠道选项需要是 button");
  assert.match(body, /image-provider-option/, "渠道选项需要独立 class");
  assert.match(body, /onPick\?\.\(preset\)/, "选择渠道仍需调用原有回调");
  assert.match(body, /const trigger = document\.getElementById\(["']addImageProviderBtn["']\)/, "需要记录新增按钮作为焦点返回目标");
  assert.match(body, /trigger\?\.focus\(\)/, "关闭后焦点需要回到新增按钮");
  assert.match(body, /document\.addEventListener\(["']keydown["'],\s*onKeydown,\s*true\)/, "弹窗 Escape 监听需要在捕获阶段优先处理");
  assert.match(body, /stopPropagation\(\)/, "Escape 关闭需要阻止父设置弹窗继续处理");
  assert.match(body, /querySelectorAll\(["']button:not\(\[disabled\]\)["']\)/, "弹窗需要收拢 Tab 焦点");
  assert.match(body, /__lingxiClose/, "重复打开时需要清理旧实例的键盘监听");
  assert.match(body, /i18nT\(preset\.label\)/, "渠道名称需要跟随当前语言");
  assert.match(body, /i18nT\(preset\.desc\)/, "渠道说明需要跟随当前语言");
});

test("新增生图渠道弹窗和统一配置有专用响应式样式", () => {
  assert.match(css, /\.image-provider-picker-card\s*\{/);
  assert.match(css, /\.image-provider-option\s*\{/);
  assert.match(css, /\.image-provider-option:focus-visible\s*\{/);
  assert.match(css, /\.general-settings-grid\s*\{[\s\S]*?display:\s*grid;/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.general-settings-grid[\s\S]*?grid-template-columns:\s*(?:1fr|minmax\(0,\s*1fr\))/);
  assert.match(css, /\.general-settings-grid[\s\S]*?min-width:\s*0/);
});

test("统一配置按功能分组且保留全部现有字段 id", () => {
  const start = taskpane.indexOf('<section class="settings-panel hidden" data-settings-panel="general">');
  const end = taskpane.indexOf("<!-- 技能：", start);
  assert.ok(start >= 0 && end > start, "找不到统一配置面板");
  const body = taskpane.slice(start, end);
  assert.match(body, /general-settings-grid/);
  ["工作方式", "语言与入口", "可用组件", "运行限制", "高级行为", "系统提示词"].forEach((label) => {
    assert.match(body, new RegExp(label), `统一配置缺少「${label}」分组`);
  });
  [
    "uiLanguageSelect", "ribbonPositionSelect", "operationModeSelect", "aiFollowHighlightInput",
    "enableHostWps", "enableHostEt", "enableHostWpp", "enableHostPdf", "maxToolIterationsInput",
    "systemPromptInput", "systemPromptResetBtn", "showToolCallLogsInput", "splitLayersOnInsertInput"
  ].forEach((id) => assert.match(body, new RegExp(`id="${id}"`), `统一配置字段 ${id} 丢失`));
  assert.ok(body.indexOf('id="generalAdvancedTitle"') < body.indexOf('id="generalPromptTitle"'), "高级行为应排在系统提示词之前");
});

test("聊天供应商使用本地品牌标识和目录层级", () => {
  const listBody = chatProviderListBody();
  const pickerBody = presetPickerBody();
  assert.match(appJs, /function providerLogoHtml\(provider\)/, "需要统一的供应商 Logo 渲染器");
  assert.match(listBody, /providerLogoHtml\(p\)/, "已配置供应商行需要显示品牌标识");
  assert.match(pickerBody, /providerLogoHtml\(preset\)/, "新增供应商选择项需要显示品牌标识");
  assert.match(listBody, /chat-provider-card-main/, "供应商行需要独立的名称与地址区");
  assert.match(listBody, /chat-provider-card-status/, "供应商行需要独立的状态区");
  assert.match(listBody, /p\.enabled \? " enabled" : " disabled"/, "启用状态需要有明确 class");
  assert.match(css, /\.provider-logo\s*\{/);
  assert.match(css, /\.chat-provider-card-main\s*\{/);
  assert.match(css, /\.chat-provider-card-status\s*\{/);
  assert.match(css, /@media\s*\(max-width:\s*520px\)[\s\S]*?\.chat-provider-card-head[\s\S]*?grid-template-columns/);
});

test("聊天供应商品牌标识使用本地 PNG 并带默认图标兜底", () => {
  assert.match(appJs, /PROVIDER_BRAND_ASSETS/);
  assert.match(appJs, /images\/providers\//, "品牌标识需要从插件本地资源加载");
  assert.match(appJs, /default-provider\.png/, "没有品牌素材时需要使用默认 PNG");
  assert.match(appJs, /onerror=/, "本地素材加载失败时需要切换默认图标");
  assert.match(css, /\.provider-logo\s+img\s*\{/);
  assert.match(css, /object-fit:\s*contain/);
  assert.ok(fs.existsSync(providerAssetsDir), "供应商品牌资源目录必须存在");
  [
    "openai.png", "anthropic.png", "gemini.png", "deepseek.png", "moonshot.png",
    "qwen.png", "zhipu.png", "doubao.png", "openrouter.png", "ollama.png",
    "default-provider.png"
  ].forEach((filename) => {
    const file = path.join(providerAssetsDir, filename);
    assert.ok(fs.existsSync(file), `缺少供应商 PNG 资源 ${filename}`);
    assert.equal(fs.readFileSync(file).subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${filename} 必须是 PNG`);
  });
});

test("生图模型页使用清晰的渠道目录布局", () => {
  const start = taskpane.indexOf('<section class="settings-panel hidden" data-settings-panel="image">');
  const end = taskpane.indexOf('data-settings-panel="general"', start);
  assert.ok(start >= 0 && end > start, "找不到生图模型设置面板");
  const panel = taskpane.slice(start, end);
  const listBody = imageProviderListBody();
  assert.match(panel, /image-provider-page-intro/, "生图页需要独立的说明区");
  assert.match(panel, /image-provider-settings-bar/, "默认比例需要和渠道目录分开");
  assert.match(panel, /image-provider-directory/, "生图渠道需要独立目录容器");
  assert.match(listBody, /providerLogoHtml\(/, "生图渠道需要复用品牌标识");
  assert.match(listBody, /image-provider-card/, "生图渠道需要独立卡片 class");
  assert.match(listBody, /chat-provider-card-main/, "生图渠道需要名称与地址主信息区");
  assert.match(listBody, /chat-provider-card-status/, "生图渠道需要状态信息区");
  assert.match(appJs.slice(appJs.indexOf("function openImageProviderTypePicker(onPick)")), /image-provider-option-brand/, "新增渠道选择项需要显示品牌标识");
  assert.match(css, /\.image-provider-page-intro\s*\{/);
  assert.match(css, /\.image-provider-settings-bar\s*\{/);
  assert.match(css, /\.image-provider-directory\s*\{/);
  assert.match(css, /@media\s*\(max-width:\s*520px\)[\s\S]*?\.image-provider-settings-bar/);
});
