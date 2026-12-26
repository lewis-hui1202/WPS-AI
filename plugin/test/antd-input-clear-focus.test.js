const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const antdModalsJs = fs.readFileSync(path.join(__dirname, "../js/antd-modals.js"), "utf8").replace(/\r\n/g, "\n");
const appJs = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8").replace(/\r\n/g, "\n");

function section(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `找不到 ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `找不到 ${endMarker}`);
  return source.slice(start, end);
}

test("antd 输入框的隐藏原生 input 排在可见 input 之后，避免 label 激活时聚焦隐藏密码框", () => {
  const fn = section(antdModalsJs, "function enhanceTextInput(input) {", "function enhanceCheckbox(input) {");
  const appendRoot = fn.indexOf("shell.appendChild(root)");
  const appendInput = fn.indexOf("shell.appendChild(input)");
  assert.ok(appendRoot >= 0 && appendInput >= 0, "缺少 shell.appendChild(root/input)");
  assert.ok(appendRoot < appendInput, "隐藏原生 input 必须在 .antd-input-root 之后插入，<label> 才会把点击/焦点交给可见的 antd 输入框");
  assert.match(fn, /input\.tabIndex = -1/, "隐藏原生 input 不应进入 Tab 顺序");
  assert.match(fn, /input\.setAttribute\("aria-hidden", "true"\)/, "隐藏原生 input 应对辅助技术隐藏");
});

test("点击输入控件内部图标（清除/显示隐藏/复制）不触发非输入区的 window.focus 兜底", () => {
  const pointerdown = section(appJs, 'onDoc("pointerdown", (ev) => {', "// 编辑快捷键按下的瞬间再让一次焦点");
  assert.match(pointerdown, /isEditable\(ev\.target\) && !isInputControlTarget\(ev\.target\)/, "pointerdown 应识别输入控件内部的 span/svg 图标，避免调用 window.focus()");
  assert.match(appJs, /const isInputControlTarget = \(el\) => \{[\s\S]*?\.antd-input-shell[\s\S]*?\}/, "应覆盖 .antd-input-shell 内的清除/显示隐藏/复制按钮");
});

test("点击 label 文字/字段提示（同为输入控件语义）不触发 window.focus 兜底", () => {
  const helper = section(appJs, "const isInputControlTarget = (el) => {", "const editableTarget =");
  assert.match(helper, /el\.closest\("label"\)/, "应识别 label 内的文字/提示点击");
  assert.match(helper, /label\.querySelector\("input, select, textarea, button, \[role='switch'\]"\)/, "只把关联了表单控件的 label 视为输入控件");
});

test("antd 开关的隐藏原生 checkbox 排在可见 Switch 之后，且不进入 Tab 顺序", () => {
  const fn = section(antdModalsJs, "function enhanceCheckbox(input) {", "// 面板是否处于隐藏状态");
  assert.match(fn, /input\.parentNode\.insertBefore\(root, input\)/, "隐藏原生 checkbox 必须排在可见 Switch 之后，<label> 才会把点击/焦点交给可见开关");
  assert.match(fn, /input\.tabIndex = -1/, "隐藏原生 checkbox 不应进入 Tab 顺序");
  assert.match(fn, /input\.setAttribute\("aria-hidden", "true"\)/, "隐藏原生 checkbox 应对辅助技术隐藏");
  assert.match(fn, /if \(this\.checked === next && input\.checked === next\) return;/, "Switch 同时触发 update:checked/change 时应去重，原生 change 只触发一次");
});

test("antd 输入框同一次输入只向原生 input 发一轮事件", () => {
  const fn = section(antdModalsJs, "updateValue(value, event) {", "copyValue() {");
  assert.match(fn, /const next = value == null \? "" : String\(value\);/, "应归一化目标值");
  assert.match(fn, /if \(this\.value === next && input\.value === next\) return;/, "update:value/onChange/onInput 重复回调应去重");
  assert.equal((fn.match(/emitNativeChange\(input\)/g) || []).length, 1, "同一段逻辑只应有一处 emitNativeChange");
});

test("供应商卡片的「启用」标签点击不连带展开/收起卡片", () => {
  const guarded = appJs.match(/if \(ev\.target\.closest\('\[data-role="toggle"\], \.chat-provider-card-toggle, [^\n]+?\)\) return;/g) || [];
  assert.equal(guarded.length, 2, "聊天模型和生图模型卡片的 head 点击处理都应排除 .chat-provider-card-toggle");
});
