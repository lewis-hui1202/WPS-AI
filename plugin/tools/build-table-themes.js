#!/usr/bin/env node
// 把 js/table-themes/cell_typeset_themes.json（16 套 AI 排版主题源数据）编译成浏览器可直接加载的
// js/table-themes/themes-data.js（挂 window.WpsAiTableThemesRaw）。运行：
//   node tools/build-table-themes.js
// 改了源 JSON 后重跑一次即可；test/table-themes.test.js 会校验两者一致。
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "js", "table-themes", "cell_typeset_themes.json");
const OUT = path.join(ROOT, "js", "table-themes", "themes-data.js");

function main() {
  const raw = JSON.parse(fs.readFileSync(SRC, "utf8"));
  if (!Array.isArray(raw) || !raw.length) throw new Error("主题源数据为空：" + SRC);
  const banner = [
    "// 由 tools/build-table-themes.js 从 cell_typeset_themes.json 生成，请勿手改。",
    "// 16 套 AI 排版主题源数据（WPS 排版主题结构）；转换逻辑见 js/table-themes/themes.js。",
    "(function (global) {",
    "  \"use strict\";",
    "  global.WpsAiTableThemesRaw = " + JSON.stringify(raw) + ";",
    "})(typeof window !== \"undefined\" ? window : globalThis);",
    ""
  ].join("\n");
  fs.writeFileSync(OUT, banner, "utf8");
  process.stdout.write(`wrote ${path.relative(ROOT, OUT)} (${raw.length} themes, ${banner.length} bytes)\n`);
}

main();
