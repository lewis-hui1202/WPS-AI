// WpsAiTableThemes：AI 排版主题（16 套）+ 表格单元格语义标签。
//
// 源数据：js/table-themes/cell_typeset_themes.json → 编译成 themes-data.js（window.WpsAiTableThemesRaw）。
// 两套原始结构都兼容：
//   - OOXML 风格（teaching_material）：{pPr:{jc, spacing:{line:"1.5x"}, ind:{firstLine:"0ch"}}, rPr:{sz, b, rFonts:{eastAsia}}}
//   - 中文键风格（其余 15 套）：{中文字体, 字号:"20pt", 加粗:"true", 字体颜色:"#1F4E79", 对齐方式:"居中", 首行缩进:"0字符", 行距:"1.4倍", 段前, 段后}
// 统一映射到插件样式 { font, size, bold, color, align, lineSpacing, firstLineIndentChars, spaceBefore, spaceAfter }，
// 与 js/format-templates.js 的 style 字段同构（可直接作为排版模板的 styles / tableStyles）。
//
// 表格单元格标签（10 个）：table_title / table_section_header / table_column_header / table_row_header /
//   table_item_key / table_item_value / table_summary / table_label / table_body / table_note
// 只有 teaching_material 带完整单元格标签样式（ttl/tsh/tch/trh/tik/tiv/tsm）；其余主题由「正文文本 / 表格标题」派生。
(function attachTableThemes(global) {
  "use strict";

  const TAGS = Object.freeze([
    "table_title",
    "table_section_header",
    "table_column_header",
    "table_row_header",
    "table_item_key",
    "table_item_value",
    "table_summary",
    "table_label",
    "table_body",
    "table_note"
  ]);

  const TAG_LABELS = Object.freeze({
    table_title: "表标题（表格顶部跨列的表名）",
    table_section_header: "表内分节/分组标题行",
    table_column_header: "列标题（通常是第一行表头）",
    table_row_header: "行标题（每行最左侧的项目/指标名）",
    table_item_key: "键值型表格中的项目名",
    table_item_value: "键值型表格中的取值/内容",
    table_summary: "合计/总计/小计等汇总行",
    table_label: "其他标签/类别单元格",
    table_body: "普通数据单元格（默认）",
    table_note: "表尾注释（注：… / 数据来源：…）"
  });

  // 短名 / 常见别名 → 规范标签
  const TAG_ALIASES = Object.freeze({
    title: "table_title", caption: "table_title",
    section: "table_section_header", section_header: "table_section_header", group: "table_section_header",
    column_header: "table_column_header", col_header: "table_column_header", header: "table_column_header", th: "table_column_header",
    row_header: "table_row_header", rowhead: "table_row_header", first_column: "table_row_header",
    item_key: "table_item_key", key: "table_item_key",
    item_value: "table_item_value", value: "table_item_value",
    summary: "table_summary", total: "table_summary", subtotal: "table_summary",
    label: "table_label", tag: "table_label",
    body: "table_body", data: "table_body", cell: "table_body", td: "table_body",
    note: "table_note", notes: "table_note", footnote: "table_note", footer: "table_note"
  });

  // 插件主题名（与 WPS 内部 label 解耦；teaching_material 的原始 label 偏内部叫法）
  const THEME_NAMES = Object.freeze({
    teaching_material: "教案表格",
    "manual-modern": "手册现代蓝",
    "book-reading": "书稿阅读黑",
    "teaching-clear": "教学简明黑",
    "report-blue": "报告深蓝",
    "steel-blue": "方案钢蓝",
    "news-clean": "新闻稿黑",
    "formal-letter": "申请书黑",
    "official-black": "通用黑色",
    "personal-navy": "藏青蓝",
    "report-slate": "简约灰蓝",
    "academic-black": "学术规范黑",
    "meeting-minutes": "会议纪要黑",
    "regulation-black": "制度规范黑",
    "exercise-clear": "习题清晰黑",
    "speech-comfort": "演讲口播黑"
  });

  // 19 个中文样式 key → 插件 styleMap 的 kind（AI 排版 block 类型能命中的放前面；
  // 其余保留为附加 key，供后续页眉页脚/目录等使用）
  const DOC_KEY_TO_KIND = Object.freeze({
    "文档标题": "title",
    "文档信息": "subtitle",
    "标题 1": "heading1",
    "标题 2": "heading2",
    "标题 3": "heading3",
    "标题 4": "heading4",
    "正文文本": "paragraph",
    "主送对象": "addressee",
    "落款": "signoff",
    "附录标题": "appendixTitle",
    "表格标题": "tableTitle",
    "图片标题": "imageTitle",
    "页眉": "header",
    "页脚": "footer",
    "页码": "pageNumber",
    "目录标题": "tocTitle",
    "目录 1": "toc1",
    "目录 2": "toc2",
    "目录 3": "toc3"
  });

  // teaching_material 的 OOXML 风格 key → 文档 block kind（其余 ccd/cls/cit/cic 等保留在表格/派生层）
  const TEACHING_KEY_TO_KIND = Object.freeze({
    ttl: "title",
    cfm: "subtitle",
    ch1: "heading1",
    ch2: "heading2",
    cnn: "paragraph",
    cmt: "quote"
  });

  function clampNum(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function parseNum(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = String(v == null ? "" : v).trim();
    if (!s) return null;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  function normalizeHex(v) {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(String(v == null ? "" : v).trim());
    return m ? "#" + m[1].toUpperCase() : null;
  }

  function parseAlign(v) {
    const s = String(v == null ? "" : v).trim().toLowerCase();
    if (s === "center" || s === "居中") return "center";
    if (s === "right" || s === "end" || s === "右对齐") return "right";
    if (s === "left" || s === "start" || s === "左对齐") return "left";
    if (s === "both" || s === "justify" || s === "两端对齐") return "justify";
    return null;
  }

  // 行距："1.5x" / "1.4倍" / 1.5 → 倍数（限制 1..4，与 format-templates.sanitizeStyle 一致）
  function parseLineSpacing(v) {
    const n = parseNum(v);
    if (n == null || n < 1 || n > 4) return null;
    return n;
  }

  // 首行缩进："2ch" / "2字符" → 字符数（0..8）
  function parseIndentChars(v) {
    const n = parseNum(v);
    if (n == null || n < 0 || n > 8) return null;
    return n;
  }

  // 颜色 "#RRGGBB" → Word/WPS 的 BGR 整数（0xBBGGRR）
  function colorToBgr(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex == null ? "" : hex).trim());
    if (!m) return null;
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);
    return (b << 16) | (g << 8) | r;
  }

  /**
   * 原始主题样式 → 插件样式（纯函数）。兼容 pPr/rPr 与中文键两种结构。
   * 返回 null 表示该样式无可识别字段。
   */
  function convertStyle(raw) {
    if (!raw || typeof raw !== "object") return null;
    const out = {};
    if (raw.pPr || raw.rPr) {
      const pPr = raw.pPr && typeof raw.pPr === "object" ? raw.pPr : {};
      const rPr = raw.rPr && typeof raw.rPr === "object" ? raw.rPr : {};
      const align = parseAlign(pPr.jc);
      if (align) out.align = align;
      const line = parseLineSpacing(pPr.spacing && pPr.spacing.line);
      if (line != null) out.lineSpacing = line;
      const ind = pPr.ind && typeof pPr.ind === "object" ? pPr.ind : {};
      const indent = parseIndentChars(ind.firstLine);
      if (indent != null) out.firstLineIndentChars = indent;
      const size = parseNum(rPr.sz);
      if (size != null && size >= 6 && size <= 72) out.size = size;
      if (typeof rPr.b === "boolean") out.bold = rPr.b;
      else if (rPr.b === "true" || rPr.b === "false") out.bold = rPr.b === "true";
      const fonts = rPr.rFonts && typeof rPr.rFonts === "object" ? rPr.rFonts : {};
      const font = String(fonts.eastAsia || fonts.ascii || fonts.hAnsi || "").trim();
      if (font) out.font = font.slice(0, 50);
      const color = normalizeHex(rPr.color);
      if (color) out.color = color;
      return Object.keys(out).length ? out : null;
    }
    const font = String(raw["中文字体"] || raw["西文字体"] || "").trim();
    if (font) out.font = font.slice(0, 50);
    const size = parseNum(raw["字号"]);
    if (size != null && size >= 6 && size <= 72) out.size = size;
    const bold = String(raw["加粗"] == null ? "" : raw["加粗"]).trim().toLowerCase();
    if (bold === "true") out.bold = true;
    else if (bold === "false") out.bold = false;
    const color = normalizeHex(raw["字体颜色"]);
    if (color) out.color = color;
    const align = parseAlign(raw["对齐方式"]);
    if (align) out.align = align;
    const indent = parseIndentChars(raw["首行缩进"]);
    if (indent != null) out.firstLineIndentChars = indent;
    const line = parseLineSpacing(raw["行距"]);
    if (line != null) out.lineSpacing = line;
    const before = parseNum(raw["段前"]);
    if (before != null && before >= 0 && before <= 72) out.spaceBefore = before;
    const after = parseNum(raw["段后"]);
    if (after != null && after >= 0 && after <= 72) out.spaceAfter = after;
    return Object.keys(out).length ? out : null;
  }

  // teaching_material：7 个表格标签样式 key（ttl/tsh/tch/trh/tik/tiv/tsm）→ 10 个单元格标签
  function buildTagStyles(rawStyles) {
    const pick = (key) => convertStyle(rawStyles[key]);
    const map = {};
    const put = (tag, style) => { if (style) map[tag] = Object.assign({}, style); };
    const ttl = pick("ttl");
    const tsh = pick("tsh");
    const tch = pick("tch");
    const trh = pick("trh");
    const tik = pick("tik");
    const tiv = pick("tiv");
    const tsm = pick("tsm");
    put("table_title", ttl);
    put("table_section_header", tsh);
    put("table_column_header", tch);
    put("table_row_header", trh);
    put("table_item_key", tik);
    put("table_item_value", tiv);
    put("table_summary", tsm);
    put("table_note", tsm);
    put("table_label", tik);
    put("table_body", tiv);
    return Object.keys(map).length ? map : null;
  }

  // 中文键主题：用「正文文本 / 表格标题 / 标题 2」派生 10 个单元格标签样式
  // （单元格不继承正文的首行缩进 / 段前段后；表头类加粗居中；汇总 / 注释右对齐）
  function deriveTagStyles(rawStyles) {
    const body = convertStyle(rawStyles["正文文本"]) || {};
    const caption = convertStyle(rawStyles["表格标题"]) || {};
    const heading = convertStyle(rawStyles["标题 2"]) || convertStyle(rawStyles["标题 1"]) || {};
    const cellBody = {};
    if (body.font) cellBody.font = body.font;
    if (Number.isFinite(body.size)) cellBody.size = body.size;
    if (body.color) cellBody.color = body.color;
    cellBody.lineSpacing = 1;
    cellBody.firstLineIndentChars = 0;
    const header = Object.assign({}, cellBody, { bold: true, align: "center" });
    const title = {};
    if (caption.font || heading.font) title.font = caption.font || heading.font;
    if (Number.isFinite(caption.size)) title.size = caption.size;
    else if (Number.isFinite(heading.size)) title.size = heading.size;
    if (caption.color || heading.color) title.color = caption.color || heading.color;
    title.align = caption.align || "center";
    if (typeof caption.bold === "boolean") title.bold = caption.bold;
    else title.bold = true;
    if (Number.isFinite(caption.lineSpacing)) title.lineSpacing = caption.lineSpacing;
    return {
      table_title: title,
      table_section_header: Object.assign({}, header),
      table_column_header: Object.assign({}, header),
      table_row_header: Object.assign({}, header),
      table_item_key: Object.assign({}, header),
      table_item_value: Object.assign({}, cellBody),
      table_label: Object.assign({}, header),
      table_body: Object.assign({}, cellBody),
      table_summary: Object.assign({}, header, { align: "right" }),
      table_note: Object.assign({}, cellBody, { align: "right" })
    };
  }

  // 原始主题对象 → 排版模板（与 format-templates 的内置模板同构：id/name/builtin/requirement/styles/tableStyles）
  function buildThemeTemplate(raw) {
    if (!raw || typeof raw !== "object") return null;
    const themeId = String(raw.theme_id || "").trim();
    if (!themeId) return null;
    const rawStyles = raw.styles && typeof raw.styles === "object" ? raw.styles : {};
    const name = THEME_NAMES[themeId] || String(raw.label || themeId).trim();
    const styles = {};
    let tableStyles = null;
    const isDocTheme = Object.prototype.hasOwnProperty.call(rawStyles, "文档标题");
    if (isDocTheme) {
      for (const key of Object.keys(DOC_KEY_TO_KIND)) {
        const kind = DOC_KEY_TO_KIND[key];
        if (!kind || styles[kind]) continue;
        const st = convertStyle(rawStyles[key]);
        if (st) styles[kind] = st;
      }
      tableStyles = deriveTagStyles(rawStyles);
    } else {
      for (const key of Object.keys(TEACHING_KEY_TO_KIND)) {
        const kind = TEACHING_KEY_TO_KIND[key];
        if (!kind || styles[kind]) continue;
        const st = convertStyle(rawStyles[key]);
        if (st) styles[kind] = st;
      }
      if (styles.heading2) {
        if (!styles.heading3) styles.heading3 = Object.assign({}, styles.heading2);
        if (!styles.heading4) styles.heading4 = Object.assign({}, styles.heading2);
      }
      tableStyles = buildTagStyles(rawStyles);
    }
    if (styles.paragraph && !styles.quote) styles.quote = Object.assign({}, styles.paragraph);
    return {
      id: "theme-" + themeId,
      name,
      builtin: true,
      theme: true,
      themeId,
      requirement: `按「${name}」主题排版：标题、各级标题与正文使用主题的字体、字号、配色与段落间距，表格单元格按主题样式排版。`,
      styles,
      tableStyles
    };
  }

  let _cache = null;
  function getAll() {
    if (_cache) return _cache;
    const raw = Array.isArray(global.WpsAiTableThemesRaw) ? global.WpsAiTableThemesRaw : [];
    _cache = raw.map(buildThemeTemplate).filter(Boolean);
    return _cache;
  }

  function getById(id) {
    if (!id) return null;
    return getAll().find((t) => t.id === id) || null;
  }

  function normalizeTag(value) {
    const s = String(value == null ? "" : value).trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!s) return null;
    if (TAGS.includes(s)) return s;
    if (TAGS.includes("table_" + s)) return "table_" + s;
    return TAG_ALIASES[s] || null;
  }

  // 按标签取单元格样式；未知 / 缺失标签回退到 table_body
  function resolveCellStyle(tableStyles, tag) {
    if (!tableStyles || typeof tableStyles !== "object") return null;
    const t = normalizeTag(tag);
    if (t && tableStyles[t]) return tableStyles[t];
    return tableStyles.table_body || null;
  }

  // ---------------- 本地启发式打标（LLM 不可用 / 超限行 / 失败时的兜底） ----------------

  const SUMMARY_RE = /^(?:合\s*计|总\s*计|小\s*计|共\s*计|总\s*额|total|subtotal|sum)$/i;
  const NOTE_RE = /^(?:(?:注|备注|说明|数据来源|资料来源|来源)\s*[:：]|(?:note|notes|source)\b)/i;

  function normalizeGrid(cells, rowCount, colCount) {
    const src = Array.isArray(cells) ? cells : [];
    const R = Math.max(0, rowCount | 0) || src.length;
    let C = Math.max(0, colCount | 0);
    if (!C) {
      for (const row of src) {
        if (Array.isArray(row) && row.length > C) C = row.length;
      }
    }
    const grid = [];
    for (let r = 0; r < R; r += 1) {
      const row = [];
      for (let c = 0; c < C; c += 1) {
        const v = src[r] && src[r][c];
        row.push(String(v == null ? "" : v).trim());
      }
      grid.push(row);
    }
    return { grid, R, C };
  }

  function nonEmptyCount(row) {
    let n = 0;
    for (const x of row || []) if (String(x == null ? "" : x).trim()) n += 1;
    return n;
  }

  function firstNonEmpty(row) {
    for (const x of row || []) {
      const s = String(x == null ? "" : x).trim();
      if (s) return s;
    }
    return "";
  }

  /**
   * 本地启发式单元格标签：表标题行 / 表头行（复用 table-style 内核）/ 汇总行 / 注释行 / 行标题。
   * 返回与表格同形状的二维标签数组。
   */
  function heuristicTags(cells, rowCount, colCount) {
    const { grid, R, C } = normalizeGrid(cells, rowCount, colCount);
    const out = [];
    for (let r = 0; r < R; r += 1) out.push(new Array(C).fill("table_body"));
    if (!R || !C) return out;
    // 1) 表标题行：首行只有一个非空单元格、第二行有多列 → 跨列的表标题
    let bodyStart = 0;
    if (R >= 3 && nonEmptyCount(grid[0]) === 1 && nonEmptyCount(grid[1]) >= 2) {
      for (let c = 0; c < C; c += 1) out[0][c] = "table_title";
      bodyStart = 1;
    }
    const rest = grid.slice(bodyStart);
    // 2) 表头行：复用阶段 1 表格内核（数字列 / 文本列 / 单行表等）
    let headerRows = 0;
    if (rest.length === 1) headerRows = 1;
    else if (rest.length > 1) {
      try {
        const analysis = global.WpsAiTableStyle?.analyze?.(rest);
        headerRows = Math.max(0, Math.min(2, Number(analysis?.headerRows) || 0));
      } catch (e) { headerRows = 0; }
      if (!headerRows && nonEmptyCount(rest[0]) >= 2) headerRows = 1;
    }
    for (let r = 0; r < headerRows; r += 1) {
      for (let c = 0; c < C; c += 1) out[bodyStart + r][c] = "table_column_header";
    }
    // 3) 正文行：汇总行 / 注释行 / 行标题（首列短标签）
    for (let r = bodyStart + headerRows; r < R; r += 1) {
      const row = grid[r];
      const first = firstNonEmpty(row);
      if (!first) continue;
      if (SUMMARY_RE.test(first)) {
        for (let c = 0; c < C; c += 1) out[r][c] = "table_summary";
        continue;
      }
      if (NOTE_RE.test(first)) {
        for (let c = 0; c < C; c += 1) out[r][c] = "table_note";
        continue;
      }
      if (C >= 2 && first === row[0] && first.length <= 12 && !/^\d/.test(first)) out[r][0] = "table_row_header";
    }
    return out;
  }

  // ---------------- LLM 单元格标签识别：prompt 构造 + 结果解析 ----------------

  const MAX_TABLES = 6;
  const MAX_CELLS_PER_TABLE = 400;
  const MAX_COLS = 20;
  const MAX_CELL_CHARS = 80;

  function truncateCell(text) {
    const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    return s.length > MAX_CELL_CHARS ? s.slice(0, MAX_CELL_CHARS) + "…" : s;
  }

  /**
   * 构造「单元格标签识别」的消息（system + user）。tables: [{tableIndex, rows, cols, cells}]。
   * 大表只发前若干行 / 列（truncated 标记），未发送的行由解析阶段用启发式补齐。
   */
  function buildRecognizeMessages(tables, options) {
    const opts = options || {};
    const list = (Array.isArray(tables) ? tables : []).filter((t) => t && Array.isArray(t.cells)).slice(0, MAX_TABLES);
    if (!list.length) return null;
    const payload = {
      tables: list.map((t) => {
        const { grid, R, C } = normalizeGrid(t.cells, t.rows, t.cols);
        const cols = Math.min(C, MAX_COLS);
        const maxRows = Math.max(1, Math.floor(MAX_CELLS_PER_TABLE / Math.max(1, cols)));
        const rows = Math.min(R, maxRows);
        const cells = [];
        for (let r = 0; r < rows; r += 1) {
          const row = [];
          for (let c = 0; c < cols; c += 1) row.push(truncateCell(grid[r][c]));
          cells.push(row);
        }
        const item = { tableIndex: t.tableIndex, rowCount: R, colCount: C, cells };
        if (rows < R || cols < C) item.truncated = true;
        return item;
      })
    };
    const system = [
      "你是 WPS 文字文档的表格结构分析助手。你需要给表格里的每个单元格分配一个语义标签，用于套用排版主题。",
      "只输出 JSON 对象，不要 markdown，不要解释。",
      "JSON 格式：{\"tables\":[{\"tableIndex\":1,\"tags\":[[\"table_column_header\",\"table_column_header\"],[\"table_row_header\",\"table_body\"]]}]}",
      "tags 是与每个表格 cells 同形状的二维数组（行数、列数必须与给出的 cells 完全一致），每个元素必须是下列标签之一："
    ].concat(TAGS.map((tag) => `- ${tag}：${TAG_LABELS[tag]}`)).concat([
      "规则：不要增删行列；空单元格用 table_body；没有把握时用 table_body；不要改写单元格文字；每个表格都要在 tables 里返回。"
    ]).join("\n");
    const requirement = String(opts.requirement || "").trim();
    const user = (requirement ? `用户排版要求：${requirement}\n\n` : "")
      + "请为下面的表格生成单元格标签 JSON：\n\n" + JSON.stringify(payload);
    return [
      { role: "system", content: system },
      { role: "user", content: user }
    ];
  }

  function parseJsonLoose(raw) {
    if (raw && typeof raw === "object") return raw;
    const s = String(raw == null ? "" : raw).trim();
    if (!s) return null;
    const fence = s.match(/```(?:json)?\s*([\s\S]+?)```/i);
    const body = fence ? fence[1].trim() : s;
    try { return JSON.parse(body); } catch (e) {}
    const candidates = [];
    const firstObj = body.indexOf("{");
    const firstArr = body.indexOf("[");
    let start = -1;
    let openCh = "";
    if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) { start = firstObj; openCh = "{"; }
    else if (firstArr >= 0) { start = firstArr; openCh = "["; }
    if (start < 0) return null;
    const closeCh = openCh === "{" ? "}" : "]";
    const end = body.lastIndexOf(closeCh);
    if (end > start) candidates.push(body.slice(start, end + 1));
    candidates.push(body.slice(start));
    for (const c of candidates) {
      try { return JSON.parse(c); } catch (e) {}
    }
    return null;
  }

  /**
   * 把模型返回的 tags（二维数组 / 稀疏 {row,col,tag} 数组 / {tags|cells} 对象）规范化成 rows×cols 的标签矩阵。
   * 缺失或非法标签的位置用 fallbackTags 补齐（没有 fallback 则 table_body）。
   */
  function normalizeTags(input, rowCount, colCount, fallbackTags) {
    const R = Math.max(0, rowCount | 0);
    const C = Math.max(0, colCount | 0);
    const out = [];
    for (let r = 0; r < R; r += 1) {
      const row = [];
      for (let c = 0; c < C; c += 1) {
        const fb = fallbackTags && fallbackTags[r] && fallbackTags[r][c];
        row.push(fb || "table_body");
      }
      out.push(row);
    }
    if (!input || !R || !C) return out;
    if (Array.isArray(input)) {
      if (!input.length) return out;
      // 稀疏列表：[{row, col, tag}, ...] 或 [{r, c, tag}, ...]
      if (input[0] && typeof input[0] === "object" && !Array.isArray(input[0])) {
        for (const item of input) {
          if (!item || typeof item !== "object") continue;
          const r = Number(item.row != null ? item.row : item.r);
          const c = Number(item.col != null ? item.col : (item.c != null ? item.c : item.column));
          const tag = normalizeTag(item.tag != null ? item.tag : (item.type != null ? item.type : item.label));
          if (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < R && c >= 0 && c < C && tag) out[r][c] = tag;
        }
        return out;
      }
      // 单行：[ "table_column_header", ... ]
      const rows = typeof input[0] === "string" ? [input] : input;
      for (let r = 0; r < Math.min(R, rows.length); r += 1) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < Math.min(C, row.length); c += 1) {
          const tag = normalizeTag(row[c]);
          if (tag) out[r][c] = tag;
        }
      }
      return out;
    }
    if (typeof input === "object") {
      if (Array.isArray(input.tags)) return normalizeTags(input.tags, R, C, fallbackTags);
      if (Array.isArray(input.cells)) return normalizeTags(input.cells, R, C, fallbackTags);
    }
    return out;
  }

  /**
   * 解析模型返回 → { [tableIndex]: tags 二维数组 }。缺失的表格 / 行用启发式补齐。
   * tables: [{tableIndex, rows, cols, cells}]（完整表格列表，含未发送给模型的大表）。
   */
  function parseRecognizeResponse(raw, tables) {
    const list = (Array.isArray(tables) ? tables : []).filter((t) => t && t.tableIndex != null);
    const result = {};
    const parsed = parseJsonLoose(raw);
    const entries = [];
    if (Array.isArray(parsed)) {
      if (parsed.length && Array.isArray(parsed[0])) entries.push({ tableIndex: list[0]?.tableIndex, tags: parsed });
      else parsed.forEach((e) => { if (e && typeof e === "object") entries.push(e); });
    } else if (parsed && Array.isArray(parsed.tables)) {
      parsed.tables.forEach((e) => { if (e && typeof e === "object") entries.push(e); });
    } else if (parsed && (parsed.tags || parsed.cells)) {
      entries.push(parsed);
    }
    entries.forEach((entry, i) => {
      const rawIdx = entry.tableIndex != null ? entry.tableIndex : (entry.table_index != null ? entry.table_index : (entry.index != null ? entry.index : entry.table));
      const idx = rawIdx != null ? Number(rawIdx) : NaN;
      let target = Number.isFinite(idx) ? list.find((t) => Number(t.tableIndex) === idx) : null;
      if (!target) target = list[i] || null;
      if (!target) return;
      const tagsInput = entry.tags != null ? entry.tags : (entry.cells != null ? entry.cells : (entry.cellTags != null ? entry.cellTags : entry.labels));
      const fallback = heuristicTags(target.cells, target.rows, target.cols);
      result[target.tableIndex] = normalizeTags(tagsInput, Number(target.rows) || 0, Number(target.cols) || 0, fallback);
    });
    for (const t of list) {
      if (!result[t.tableIndex]) result[t.tableIndex] = heuristicTags(t.cells, t.rows, t.cols);
    }
    return result;
  }

  // 把 { [tableIndex]: tags2D }（parseRecognizeResponse 的结果）转成 [{ tableIndex, tags }]
  // （host.applyTableThemeStyles / dialog 回传用的数组形式）；缺表的用启发式补齐。
  function toTagList(tagsMap, tables) {
    const list = [];
    for (const t of (Array.isArray(tables) ? tables : [])) {
      if (!t || t.tableIndex == null) continue;
      const tags = (tagsMap && tagsMap[t.tableIndex]) || heuristicTags(t.cells, t.rows, t.cols);
      if (tags) list.push({ tableIndex: t.tableIndex, tags });
    }
    return list.length ? list : null;
  }

  global.WpsAiTableThemes = {
    TAGS,
    TAG_LABELS,
    THEME_NAMES,
    convertStyle,
    colorToBgr,
    normalizeTag,
    resolveCellStyle,
    buildThemeTemplate,
    getAll,
    getById,
    heuristicTags,
    buildRecognizeMessages,
    normalizeTags,
    parseRecognizeResponse,
    toTagList,
    _internal: { deriveTagStyles, buildTagStyles, parseJsonLoose, normalizeGrid, DOC_KEY_TO_KIND }
  };
})(window);
