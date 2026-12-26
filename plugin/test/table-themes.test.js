const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");

function loadAll() {
  const store = {};
  const sandbox = {
    console,
    WpsAiStore: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of [
    "js/table-style.js",
    "js/table-themes/themes-data.js",
    "js/table-themes/themes.js",
    "js/format-templates.js"
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), sandbox, { filename: rel });
  }
  return { TT: sandbox.WpsAiTableThemes, T: sandbox.WpsAiFormatTemplates, sandbox, store };
}

test("16 套主题源数据与 JSON 一致，转换后字段完整、id 唯一", () => {
  const { TT, sandbox } = loadAll();
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, "js", "table-themes", "cell_typeset_themes.json"), "utf8"));
  assert.equal(json.length, 16);
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.WpsAiTableThemesRaw)), json, "themes-data.js 应与 cell_typeset_themes.json 同步（重跑 tools/build-table-themes.js）");
  const themes = TT.getAll();
  assert.equal(themes.length, 16);
  assert.equal(new Set(themes.map((t) => t.id)).size, 16);
  for (const tpl of themes) {
    assert.match(tpl.id, /^theme-/);
    assert.equal(tpl.builtin, true);
    assert.equal(tpl.theme, true);
    assert.ok(tpl.name && tpl.name.length <= 8, `${tpl.id} 应有简短主题名`);
    assert.ok(tpl.requirement.includes(tpl.name));
    for (const kind of ["title", "heading1", "heading2", "heading3", "heading4", "paragraph"]) {
      assert.ok(tpl.styles[kind], `${tpl.id} 缺少 ${kind} 样式`);
    }
    assert.ok(tpl.tableStyles && tpl.tableStyles.table_column_header && tpl.tableStyles.table_body, `${tpl.id} 应派生表格单元格样式`);
  }
  assert.equal(TT.getById("theme-report-blue").name, "报告深蓝");
  assert.equal(TT.getById("theme-teaching_material").name, "教案表格");
});

test("中文键主题字段映射：字体/字号/加粗/颜色/对齐/首行缩进/行距/段前段后", () => {
  const { TT } = loadAll();
  const reportBlue = TT.getById("theme-report-blue");
  // 文档标题：宋体 18pt 加粗 #1F4E9C 居中 1.5 倍行距 段后 12 磅
  assert.deepEqual(reportBlue.styles.title, {
    font: "宋体", size: 18, bold: true, color: "#1F4E9C", align: "center",
    firstLineIndentChars: 0, lineSpacing: 1.5, spaceBefore: 0, spaceAfter: 12
  });
  // 正文文本：宋体 12pt #000000 两端对齐 首行缩进 2 字符 1.5 倍
  const para = reportBlue.styles.paragraph;
  assert.equal(para.font, "宋体");
  assert.equal(para.size, 12);
  assert.equal(para.color, "#000000");
  assert.equal(para.align, "justify");
  assert.equal(para.firstLineIndentChars, 2);
  assert.equal(para.lineSpacing, 1.5);
  assert.equal(para.bold, undefined);
  // 标题 1：黑体 16pt 不加粗 段前 17 段后 13
  assert.equal(reportBlue.styles.heading1.font, "黑体");
  assert.equal(reportBlue.styles.heading1.bold, false);
  assert.equal(reportBlue.styles.heading1.spaceBefore, 17);
  assert.equal(reportBlue.styles.heading1.spaceAfter, 13);
  // 手册现代蓝：微软雅黑 20pt，正文 1.4/1.5 倍行距
  const manual = TT.getById("theme-manual-modern");
  assert.equal(manual.styles.title.font, "微软雅黑");
  assert.equal(manual.styles.title.size, 20);
  assert.equal(manual.styles.title.color, "#1F4E79");
  assert.equal(manual.styles.heading1.lineSpacing, 1.4);
  // 未在主题里的 block kind 不应出现（quote 回退正文）
  assert.deepEqual(reportBlue.styles.quote, reportBlue.styles.paragraph);
});

test("teaching_material（pPr/rPr 结构）：映射 + 7 个表格标签样式覆盖 10 个单元格标签", () => {
  const { TT } = loadAll();
  const tm = TT.getById("theme-teaching_material");
  // ch1：两端对齐 1.5x 行距 12pt 加粗 宋体
  assert.deepEqual(tm.styles.heading1, {
    align: "justify", lineSpacing: 1.5, firstLineIndentChars: 0, size: 12, bold: true, font: "宋体"
  });
  assert.equal(tm.styles.heading2.size, 10.5);
  assert.equal(tm.styles.heading3.size, 10.5);
  assert.equal(tm.styles.paragraph.size, 10.5);
  assert.equal(tm.styles.paragraph.firstLineIndentChars, 2);
  // 表格标签样式
  assert.deepEqual(tm.tableStyles.table_column_header, {
    align: "center", lineSpacing: 1, firstLineIndentChars: 0, size: 10.5, bold: true, font: "宋体"
  });
  assert.equal(tm.tableStyles.table_row_header.bold, true);
  assert.equal(tm.tableStyles.table_item_key.bold, true);
  assert.equal(tm.tableStyles.table_item_value.bold, false);
  assert.equal(tm.tableStyles.table_item_value.align, "center");
  assert.equal(tm.tableStyles.table_body.bold, false);
  assert.equal(tm.tableStyles.table_label.bold, true);
  assert.equal(tm.tableStyles.table_summary.align, "right");
  assert.equal(tm.tableStyles.table_note.align, "right");
  assert.equal(tm.tableStyles.table_title.size, 12);
  assert.equal(tm.tableStyles.table_title.lineSpacing, 1.5);
  assert.equal(tm.tableStyles.table_section_header.size, 12);
  // 10 个规范标签都有样式
  for (const tag of TT.TAGS) assert.ok(tm.tableStyles[tag], `teaching_material 缺少 ${tag}`);
});

test("其余主题派生表格标签样式：表头加粗居中、正文单倍无缩进、标题取「表格标题」、汇总/注释右对齐", () => {
  const { TT } = loadAll();
  const rb = TT.getById("theme-report-blue");
  const ts = rb.tableStyles;
  assert.deepEqual(ts.table_column_header, {
    font: "宋体", size: 12, color: "#000000", lineSpacing: 1, firstLineIndentChars: 0, bold: true, align: "center"
  });
  assert.equal(ts.table_row_header.bold, true);
  assert.equal(ts.table_body.bold, undefined);
  assert.equal(ts.table_body.align, undefined, "正文单元格不应强制对齐（保留原对齐）");
  assert.equal(ts.table_body.firstLineIndentChars, 0);
  assert.equal(ts.table_body.lineSpacing, 1);
  assert.deepEqual(ts.table_title, { font: "宋体", size: 10.5, color: "#595959", align: "center", bold: true });
  assert.equal(ts.table_summary.align, "right");
  assert.equal(ts.table_summary.bold, true);
  assert.equal(ts.table_note.align, "right");
  assert.equal(ts.table_note.bold, undefined);
});

test("format-templates 接入：16 套主题进入 getAll/getById，写入选项带 tableStyleMap，内置 id 不可覆盖", () => {
  const { T } = loadAll();
  const all = T.getAll();
  assert.equal(all.length, 5 + 16);
  assert.deepEqual(all.filter((t) => !t.theme).map((t) => t.id), ["default", "contract", "gov", "paper", "notice"]);
  const tpl = T.getById("theme-report-blue");
  assert.ok(tpl && tpl.theme);
  const opts = T.resolveWriteOptions("theme-report-blue");
  assert.ok(opts.styleMap && opts.tableStyleMap);
  assert.equal(opts.tableStyleMap.table_column_header.bold, true);
  assert.equal(opts.numbering, null);
  // 普通模板（合同）派生表格样式；通用模板（styles=null）不碰表格
  const contractTable = T.resolveTableStyleMap("contract");
  assert.equal(contractTable.table_column_header.font, "宋体");
  assert.equal(contractTable.table_column_header.bold, true);
  assert.equal(contractTable.table_column_header.align, "center");
  assert.equal(contractTable.table_title.font, "黑体");
  assert.equal(contractTable.table_title.size, 14);
  assert.equal(T.resolveTableStyleMap("default"), null);
  assert.equal(T.resolveWriteOptions("default").tableStyleMap, null);
  // 主题 id 与内置 id 一样不可被自定义模板覆盖
  assert.equal(T.saveCustom({ id: "theme-report-blue", name: "劫持" }), null);
  // sanitizeStyle 新增字段：justify / color / 段前段后
  const saved = T.saveCustom({
    id: T.newCustomId(), name: "主题字段",
    styles: { paragraph: { align: "justify", color: "#1f4e9c", spaceBefore: 6, spaceAfter: 12 }, title: { color: "red" } }
  });
  assert.equal(saved.styles.paragraph.align, "justify");
  assert.equal(saved.styles.paragraph.color, "#1F4E9C");
  assert.equal(saved.styles.paragraph.spaceBefore, 6);
  assert.equal(saved.styles.paragraph.spaceAfter, 12);
  assert.equal(saved.styles.title, undefined, "只有非法颜色的样式整体被剔除");
});

test("标签规范化与样式解析：别名/未知标签回退 table_body/颜色转 BGR", () => {
  const { TT } = loadAll();
  assert.equal(TT.normalizeTag("table_column_header"), "table_column_header");
  assert.equal(TT.normalizeTag("column-header"), "table_column_header");
  assert.equal(TT.normalizeTag("th"), "table_column_header");
  assert.equal(TT.normalizeTag("title"), "table_title");
  assert.equal(TT.normalizeTag("row_header"), "table_row_header");
  assert.equal(TT.normalizeTag("summary"), "table_summary");
  assert.equal(TT.normalizeTag("note"), "table_note");
  assert.equal(TT.normalizeTag("unknown_tag"), null);
  assert.equal(TT.normalizeTag(""), null);
  const tm = TT.getById("theme-teaching_material");
  assert.equal(TT.resolveCellStyle(tm.tableStyles, "table_column_header").bold, true);
  assert.equal(TT.resolveCellStyle(tm.tableStyles, "row_header").bold, true, "别名也能取到样式");
  assert.equal(TT.resolveCellStyle(tm.tableStyles, "nonsense").bold, false, "未知标签回退 table_body");
  assert.equal(TT.resolveCellStyle(null, "table_body"), null);
  assert.equal(TT.colorToBgr("#1F4E9C"), 0x9C4E1F);
  assert.equal(TT.colorToBgr("#000000"), 0);
  assert.equal(TT.colorToBgr("bad"), null);
});

test("本地启发式打标：表头/行标题/汇总行/注释行/表标题行", () => {
  const { TT } = loadAll();
  const tags = TT.heuristicTags([
    ["项目", "数量", "金额"],
    ["A 类", "10", "100"],
    ["B 类", "20", "200"],
    ["合计", "30", "300"],
    ["注：数据为示例", "", ""]
  ], 5, 3);
  assert.deepEqual(tags[0], ["table_column_header", "table_column_header", "table_column_header"]);
  assert.deepEqual(tags[1], ["table_row_header", "table_body", "table_body"]);
  assert.deepEqual(tags[2], ["table_row_header", "table_body", "table_body"]);
  assert.deepEqual(tags[3], ["table_summary", "table_summary", "table_summary"]);
  assert.deepEqual(tags[4], ["table_note", "table_note", "table_note"]);

  // 首行单格 → 表标题行；第二行才是列头
  const titled = TT.heuristicTags([
    ["2026 年销售统计", "", ""],
    ["部门", "销售额", "同比"],
    ["华东", "100", "10%"],
    ["总计", "100", "10%"]
  ], 4, 3);
  assert.deepEqual(titled[0], ["table_title", "table_title", "table_title"]);
  assert.deepEqual(titled[1], ["table_column_header", "table_column_header", "table_column_header"]);
  assert.equal(titled[2][0], "table_row_header");
  assert.equal(titled[2][1], "table_body");
  assert.deepEqual(titled[3], ["table_summary", "table_summary", "table_summary"]);

  // 纯数字列的首列不应被当成行标题；单行表整行列头
  const numericFirst = TT.heuristicTags([
    ["序号", "名称"],
    ["1", "甲"],
    ["2", "乙"]
  ], 3, 2);
  assert.equal(numericFirst[1][0], "table_body");
  assert.equal(numericFirst[1][1], "table_body");
  assert.deepEqual(TT.heuristicTags([["甲", "乙"]], 1, 2), [["table_column_header", "table_column_header"]]);
  // 空表
  assert.deepEqual(TT.heuristicTags([], 0, 0), []);
});

test("单元格标签识别：prompt 构造（截断大表）与响应解析（别名/稀疏/缺失回退）", () => {
  const { TT } = loadAll();
  const small = {
    tableIndex: 1, rows: 3, cols: 3,
    cells: [["项目", "数量", "金额"], ["A", "10", "100"], ["合计", "10", "100"]]
  };
  const msgs = TT.buildRecognizeMessages([small], { requirement: "报告风格" });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, "system");
  for (const tag of TT.TAGS) assert.ok(msgs[0].content.includes(tag), `prompt 应说明标签 ${tag}`);
  assert.ok(msgs[1].content.includes("报告风格"));
  const payload = JSON.parse(msgs[1].content.slice(msgs[1].content.indexOf("{")));
  assert.equal(payload.tables[0].tableIndex, 1);
  assert.equal(payload.tables[0].cells.length, 3);
  assert.equal(payload.tables[0].truncated, undefined);

  // 大表：只发前 400/cols 行并标 truncated
  const bigCells = [];
  for (let r = 0; r < 60; r += 1) bigCells.push(new Array(10).fill("x" + r));
  const bigMsgs = TT.buildRecognizeMessages([{ tableIndex: 2, rows: 60, cols: 10, cells: bigCells }]);
  const bigPayload = JSON.parse(bigMsgs[1].content.slice(bigMsgs[1].content.indexOf("{")));
  assert.equal(bigPayload.tables[0].cells.length, 40);
  assert.equal(bigPayload.tables[0].truncated, true);
  assert.equal(bigPayload.tables[0].rowCount, 60);
  assert.equal(TT.buildRecognizeMessages([]), null);

  // 解析：fenced JSON + 短名别名 + 缺表回退启发式
  const raw = "```json\n" + JSON.stringify({
    tables: [
      { tableIndex: 1, tags: [["title", "title", "title"], ["th", "column_header", "column_header"], ["row_header", "body", "data"]] }
    ]
  }) + "\n```";
  const table1 = { tableIndex: 1, rows: 3, cols: 3, cells: small.cells };
  const table2 = { tableIndex: 2, rows: 2, cols: 2, cells: [["名称", "值"], ["合计", "1"]] };
  const parsed = TT.parseRecognizeResponse(raw, [table1, table2]);
  assert.deepEqual(parsed[1][0], ["table_title", "table_title", "table_title"]);
  assert.deepEqual(parsed[1][1], ["table_column_header", "table_column_header", "table_column_header"]);
  assert.deepEqual(parsed[1][2], ["table_row_header", "table_body", "table_body"]);
  assert.deepEqual(parsed[2][0], ["table_column_header", "table_column_header"], "缺失的表格回退启发式");
  assert.deepEqual(parsed[2][1], ["table_summary", "table_summary"]);

  // 稀疏 {row, col, tag} 形式 + 行/列越界与非法标签被忽略
  const sparse = TT.parseRecognizeResponse({
    tables: [{ tableIndex: 1, cells: [{ row: 1, col: 1, tag: "item_value" }, { row: 9, col: 9, tag: "body" }, { row: 1, col: 0, tag: "bogus" }] }]
  }, [table1]);
  assert.equal(sparse[1][1][1], "table_item_value", "稀疏标签覆盖启发式的 table_body");
  assert.equal(sparse[1][0][1], "table_column_header", "未返回的单元格保留启发式（表头行）");
  assert.equal(sparse[1][1][0], "table_row_header", "非法标签保留启发式结果（首列短标签 → row_header）");

  // 单表二维数组 / 完全无法解析
  const arrParsed = TT.parseRecognizeResponse([["table_column_header", "table_column_header", "table_column_header"]], [table1]);
  assert.deepEqual(arrParsed[1][0], ["table_column_header", "table_column_header", "table_column_header"]);
  assert.equal(arrParsed[1][2][0], "table_summary", "未返回的行用启发式补齐（合计行）");
  const garbage = TT.parseRecognizeResponse("not json at all", [table1]);
  assert.equal(garbage[1][0][0], "table_column_header");
  assert.equal(garbage[1][1][0], "table_row_header");
  // 行数/列数不足时补齐
  const short = TT.parseRecognizeResponse({ tables: [{ tableIndex: 1, tags: [["column_header"]] }] }, [table1]);
  assert.equal(short[1][0].length, 3);
  assert.equal(short[1][0][0], "table_column_header");
  assert.equal(short[1][0][1], "table_column_header", "缺列用启发式补齐");

  // toTagList：转成 [{ tableIndex, tags }] 数组形式（host / dialog 回传用），缺表用启发式补齐
  const tagList = TT.toTagList(parsed, [table1, table2]);
  assert.equal(tagList.length, 2);
  assert.deepEqual(tagList[0], { tableIndex: 1, tags: parsed[1] });
  assert.deepEqual(tagList[1], { tableIndex: 2, tags: parsed[2] });
  const fallbackList = TT.toTagList(null, [table1]);
  assert.equal(fallbackList.length, 1);
  assert.equal(fallbackList[0].tags[0][0], "table_column_header");
  assert.equal(TT.toTagList({}, []), null);
});

test("app.js / main.js / writer.js 接线：主题下拉分组、表格标签识别、替换路径传 tableTags", () => {
  const appJs = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
  const mainJs = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  const writerJs = fs.readFileSync(path.join(ROOT, "js", "hosts", "writer.js"), "utf8");
  assert.match(appJs, /formatTemplateTableStyles = T\.resolveTableStyleMap\?\.\(active\)/);
  assert.match(appJs, /formatTemplateTableStyles = T\.resolveTableStyleMap\?\.\(tpl\)/);
  assert.match(appJs, /createElement\("optgroup"\)/);
  assert.match(appJs, /recognizeFormatTableTags\(structure\.tables/);
  assert.match(appJs, /async function recognizeFormatTableTags/);
  assert.match(appJs, /TT\.parseRecognizeResponse\(raw, tables\)/);
  assert.match(appJs, /TT\.heuristicTags\(tb\.cells, tb\.rows, tb\.cols\)/);
  assert.match(appJs, /global\.WpsAiTableThemes\?\.toTagList\?\.\(tagsMap, structure\.tables\)/);
  assert.match(appJs, /writeOpts\.tableTags = formatPreviewState\.tableTags \|\| null/);
  assert.match(appJs, /tableTags: formatPreviewState\.tableTags \|\| null/);
  assert.match(appJs, /writeOpts\.tableTags = result\.tableTags \|\| null/);
  assert.match(appJs, /TT\?\.resolveCellStyle\?\.\(formatTemplateTableStyles/);
  assert.match(appJs, /function formatPreviewHasContent\(\)/);
  assert.match(writerJs, /async function applyTableThemeStyles\(tableTags, tableStyleMap\)/);
  assert.match(writerJs, /applyTableThemeStyles\(options\.tableTags, options\.tableStyleMap\)/);
  assert.match(writerJs, /applyTemplateFont\(range\.Font, style\)/);
  assert.match(writerJs, /else if \(s\.align === "justify"\) safeSet\(pf, "Alignment", 3\)/);
  assert.match(writerJs, /global\.WpsAiTableThemes\?\.colorToBgr\?\.\(s\.color\)/);
  assert.match(mainJs, /"js\/table-themes\/themes-data\.js"[\s\S]*"js\/table-themes\/themes\.js"[\s\S]*"js\/format-templates\.js"/);
});
