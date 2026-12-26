// WpsAiTableStyle：Writer 表格排版内核（确定性、纯函数，不碰 COM/DOM）。
//
// 输入：表格数据模型 rows（二维纯文本）+ 排版选项 → 输出可序列化的排版计划 plan。
// 落文档由 js/tools/writer.js 的 wps_format_table 负责（COM/JSAPI：Table.Borders / Rows.HeadingFormat /
// Row.AllowBreakAcrossPages / Cell.VerticalAlignment / Cell.Shading / Column.PreferredWidth ...）。
//
// 规则参考 WPS「AI 表格美化」（kwpsaitablestyle）的本地执行器：
//   - 4 套预设：plain(无框线) / threeline(三线表) / grid(网格) / grid-bold(粗外框网格)
//   - 表头：加粗、可选底纹、居中、标题行重复（HeadingFormat）、与下段同页（KeepWithNext）
//   - 正文：按列内容类型自动对齐（数字右对齐、短文本居中、长文本左对齐、序号列居中）
//   - 表格：整体居中、按窗口/内容自动列宽（percent = 按内容长度估算的百分比列宽）
//   - 去重表头：删除与上一行重复的手动重复表头行
(function attachTableStyle(global) {
  "use strict";

  // WdLineWidth 枚举（单位：1/8 磅）：2=0.25pt 4=0.5pt 6=0.75pt 8=1pt 12=1.5pt 18=2.25pt 24=3pt 36=4.5pt 48=6pt
  const LINE_WIDTH = {
    hairline: 2,
    thin: 4,
    medium: 6,
    thick: 8,
    bold: 12,
    heavy: 18,
    extra: 24
  };

  // 边框位置 → WdBorderType（WpsWdBorderType 枚举）
  const BORDER_INDEX = { top: -1, left: -2, bottom: -3, right: -4, insideH: -5, insideV: -6 };

  // 水平对齐 → wdAlignParagraph（WpsWdParagraphAlignment）
  const ALIGN = { left: 0, center: 1, right: 2 };

  // 行/表格整体水平对齐 → WpsWdRowAlignment
  const ROW_ALIGN = { left: 0, center: 1, right: 2 };

  // 垂直对齐 → WpsWdCellVerticalAlignment（top=0, center=1, bottom=3）
  const VALIGN = { top: 0, center: 1, bottom: 3 };

  // 自动调整 → WpsWdAutoFitBehavior（fixed=0, content=1, window=2）；percent 先 fixed 再按百分比设列宽
  const AUTO_FIT = { none: null, fixed: 0, content: 1, window: 2, percent: 0 };

  const ALIGN_LABEL = { left: "左", center: "居中", right: "右" };

  // 默认色：黑色（Word/WPS Color 为 BGR 整数，0 = 黑）
  const line = (width, color) => ({ lineStyle: 1, lineWidth: width, color: color || 0 });

  const PRESETS = {
    plain: {
      label: "无框线",
      borders: { top: null, left: null, bottom: null, right: null, insideH: null, insideV: null, headerBottom: null }
    },
    threeline: {
      label: "三线表",
      borders: {
        top: line(LINE_WIDTH.bold), bottom: line(LINE_WIDTH.bold),
        left: null, right: null, insideH: null, insideV: null,
        headerBottom: line(LINE_WIDTH.medium)
      }
    },
    grid: {
      label: "网格",
      borders: {
        top: line(LINE_WIDTH.thin), left: line(LINE_WIDTH.thin), bottom: line(LINE_WIDTH.thin),
        right: line(LINE_WIDTH.thin), insideH: line(LINE_WIDTH.thin), insideV: line(LINE_WIDTH.thin),
        headerBottom: null
      }
    },
    "grid-bold": {
      label: "粗外框网格",
      borders: {
        top: line(LINE_WIDTH.bold), left: line(LINE_WIDTH.bold), bottom: line(LINE_WIDTH.bold),
        right: line(LINE_WIDTH.bold), insideH: line(LINE_WIDTH.thin), insideV: line(LINE_WIDTH.thin),
        headerBottom: null
      }
    }
  };
  const PRESET_NAMES = Object.keys(PRESETS);

  const BORDER_EDGES = ["top", "left", "bottom", "right", "insideH", "insideV"];
  const DEFAULT_OPTIONS = {
    preset: "threeline",
    headerAlign: "center",
    bodyAlign: "auto",
    verticalAlign: "center",
    autoFit: "window",
    tableAlign: "center"
  };

  // ---------- 文本度量 / 单元格类型 ----------

  // 全角/宽字符占 2 个视觉单位，半角占 1 个（近似列宽与短/长文本判断）
  const WIDE_CHAR_RE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

  function visualLength(text) {
    let n = 0;
    for (const ch of String(text == null ? "" : text)) n += WIDE_CHAR_RE.test(ch) ? 2 : 1;
    return n;
  }

  // 占位符（—、-、/、…）视为空，不参与列类型统计
  const EMPTY_MARK_RE = /^[-—–_/\\.·…]+$/;
  // 数字（可带货币/千分位/小数/百分号/常见单位）
  const NUMERIC_RE = /^[¥￥$€£]?\s*[-+]?(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?\s*(?:%|％|‰|万|亿|千|百|元|万元|亿元|个|人|次|件|天|年|月|日|岁|分|秒|小时|km|m|cm|mm|kg|g|t|GB|MB|KB|㎡|m²|℃|°C)?$/i;
  const RANGE_RE = /^[-+]?\d+(?:\.\d+)?\s*[-~～—–至]\s*[-+]?\d+(?:\.\d+)?$/;
  // 月/日写法只认「/」和「月」（3/5、3月5日），不认「.」和「-」：否则 1.5、95.5、12.34 这类小数
  // 会被当成 M.D 日期，整列小数被误判为日期列（居中）而不是数字列（右对齐）。
  const DATE_RE = /^(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}[/月]\d{1,2}日?|\d{4}[-/.年]\d{1,2}月?|\d{1,2}:\d{2}(?::\d{2})?)$/;

  function cellKind(text) {
    const s = String(text == null ? "" : text).trim();
    if (!s || EMPTY_MARK_RE.test(s)) return "empty";
    if (DATE_RE.test(s)) return "date";
    if (NUMERIC_RE.test(s) || RANGE_RE.test(s)) return "number";
    return "text";
  }

  function toPlainNumber(text) {
    const s = String(text == null ? "" : text).replace(/[¥￥$€£\s,，]/g, "");
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // 序号列：非空单元格全是数字且严格等差（步长 1），至少 3 项
  function isSequenceColumn(values) {
    const nums = [];
    let nonEmpty = 0;
    for (const v of values) {
      if (cellKind(v) === "empty") continue;
      nonEmpty += 1;
      const n = toPlainNumber(v);
      if (n != null) nums.push(n);
    }
    if (nums.length < 3 || nums.length !== nonEmpty) return false;
    if (nums[1] - nums[0] !== 1) return false;
    for (let i = 2; i < nums.length; i += 1) {
      if (nums[i] - nums[i - 1] !== 1) return false;
    }
    return true;
  }

  // 数字列判定阈值：默认数字占比 ≥ 60% 视为数字列；colLineThreshold（百分比 30-95）可调
  const DEFAULT_NUMERIC_THRESHOLD = 0.6;

  function clampNumericThreshold(value) {
    if (value === undefined || value === null || value === "") return DEFAULT_NUMERIC_THRESHOLD;
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_NUMERIC_THRESHOLD;
    return Math.max(0.3, Math.min(0.95, n));
  }

  function resolveNumericThreshold(percent) {
    if (percent === undefined || percent === null || percent === "") return DEFAULT_NUMERIC_THRESHOLD;
    const n = Number(percent);
    if (!Number.isFinite(n)) return DEFAULT_NUMERIC_THRESHOLD;
    return clampNumericThreshold(n / 100);
  }

  /**
   * 分析一列（只传正文单元格，不含表头），返回列类型与建议对齐。
   * kind: empty | number | index | date | short_text | text | long_text
   * options.numericThreshold：数字列占比阈值（0.3-0.95，默认 0.6）
   */
  function classifyColumn(values, options) {
    const numericThreshold = clampNumericThreshold(options && options.numericThreshold);
    const list = Array.isArray(values) ? values : [];
    let nonEmpty = 0, num = 0, date = 0, text = 0, longText = 0, shortText = 0, textChars = 0, maxLength = 0;
    for (const v of list) {
      const kind = cellKind(v);
      if (kind === "empty") continue;
      nonEmpty += 1;
      const len = visualLength(v);
      if (len > maxLength) maxLength = len;
      if (kind === "number") num += 1;
      else if (kind === "date") date += 1;
      else {
        text += 1;
        textChars += len;
        if (len >= 16) longText += 1;
        if (len <= 8) shortText += 1;
      }
    }
    if (!nonEmpty) {
      return { kind: "empty", align: "center", nonEmpty: 0, numericRatio: 0, avgLength: 0, maxLength: 0 };
    }
    const numericRatio = num / nonEmpty;
    const avgLength = text ? textChars / text : 0;
    const base = { nonEmpty, numericRatio: Math.round(numericRatio * 100) / 100, avgLength: Math.round(avgLength * 10) / 10, maxLength };
    if (numericRatio >= numericThreshold) {
      if (isSequenceColumn(list)) return Object.assign({ kind: "index", align: "center" }, base);
      return Object.assign({ kind: "number", align: "right" }, base);
    }
    if ((num + date) / nonEmpty >= numericThreshold) return Object.assign({ kind: "date", align: "center" }, base);
    if (avgLength >= 14 || (text && longText / text >= 0.4)) return Object.assign({ kind: "long_text", align: "left" }, base);
    if (avgLength <= 8 || (text && shortText / text >= 0.7)) return Object.assign({ kind: "short_text", align: "center" }, base);
    return Object.assign({ kind: "text", align: "left" }, base);
  }

  // ---------- 表头检测 / 重复表头 ----------

  const HEADER_PUNCT_RE = /[。；;！!？?]\s*$/;

  // 自动判断首行是否表头（1 = 是，0 = 否）。只看文本特征，不碰 COM：
  //   首行以短文本为主、覆盖至少一半列、无句末标点；正文含数字/日期时更可信；
  //   全文本表里若首行与正文一样长（键值对表），判为无表头。
  function detectHeaderRows(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return 0;
    const colCount = list.reduce((m, r) => Math.max(m, r.length), 0);
    if (!colCount) return 0;
    if (list.length === 1) return 1;
    const first = list[0];
    const nonEmpty = first.filter((c) => cellKind(c) !== "empty");
    if (!nonEmpty.length) return 0;
    if (nonEmpty.length < Math.ceil(colCount * 0.5)) return 0;
    const firstText = nonEmpty.filter((c) => cellKind(c) === "text").length;
    if (firstText / nonEmpty.length < 0.5) return 0;
    if (nonEmpty.some((c) => visualLength(c) > 40 || HEADER_PUNCT_RE.test(c))) return 0;

    let bodyNumeric = 0, bodyTotal = 0, bodyTextChars = 0, bodyTextCount = 0;
    for (let r = 1; r < list.length; r += 1) {
      for (const c of list[r]) {
        const kind = cellKind(c);
        if (kind === "empty") continue;
        bodyTotal += 1;
        if (kind === "number" || kind === "date") bodyNumeric += 1;
        else { bodyTextChars += visualLength(c); bodyTextCount += 1; }
      }
    }
    const firstAvg = nonEmpty.reduce((s, c) => s + visualLength(c), 0) / nonEmpty.length;
    const bodyAvg = bodyTextCount ? bodyTextChars / bodyTextCount : 0;
    // 全文本表：首行不比正文短（如「姓名 | 张三」这类键值对表）→ 不当表头
    if (bodyNumeric === 0 && bodyAvg >= 12 && firstAvg >= 10) return 0;
    return 1;
  }

  function normalizeHeaderCell(text) {
    return String(text == null ? "" : text)
      .replace(/\s+/g, "")
      .replace(/[()（）【】\[\]{}<>《》「」『』：:、,，.。;；/\\|_\-—–]/g, "")
      .toLowerCase();
  }

  // 单格匹配：完全相同，或一方是另一方前缀（如「姓名」vs「姓名（必填）」「备注」vs「备注（续）」）
  function headerCellMatch(x, y) {
    if (!x && !y) return true;
    if (x === y) return true;
    const minLen = Math.min(x.length, y.length);
    if (minLen >= 2 && (x.startsWith(y) || y.startsWith(x))) return true;
    return false;
  }

  // 两行是否算同一表头（逐格去空白/标点后 85% 以上匹配；多列表格至少 2 格匹配）
  function sameHeaderRow(a, b) {
    const len = Math.max(a.length, b.length);
    let nonEmpty = 0, same = 0;
    for (let i = 0; i < len; i += 1) {
      const x = normalizeHeaderCell(a[i]);
      const y = normalizeHeaderCell(b[i]);
      if (!x && !y) continue;
      nonEmpty += 1;
      if (headerCellMatch(x, y)) same += 1;
    }
    if (!nonEmpty) return false;
    if (nonEmpty > 1 && same < 2) return false;
    return same / nonEmpty >= 0.85;
  }

  // 返回需要删除的重复表头行号（1-based，升序）：只查表头附近连续重复的行
  function detectDuplicateHeaderRows(rows, headerRows) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length < 2) return [];
    const header = Math.max(1, Number(headerRows) || 0);
    const limit = Math.min(list.length, header + 2);
    const out = [];
    for (let i = 1; i < limit; i += 1) {
      if (sameHeaderRow(list[i], list[i - 1])) out.push(i + 1);
    }
    return out;
  }

  // ---------- 列宽估算 ----------

  // 按每列最长内容（视觉单位）估算相对权重：短列保底 minWeight、长列封顶 maxWeight
  function estimateColumnWeights(rows, options) {
    const opts = options || {};
    const minWeight = opts.minWeight != null ? opts.minWeight : 4;
    const maxWeight = opts.maxWeight != null ? opts.maxWeight : 36;
    const padding = opts.padding != null ? opts.padding : 2;
    const list = Array.isArray(rows) ? rows : [];
    const colCount = list.reduce((m, r) => Math.max(m, r.length), 0);
    const weights = [];
    for (let c = 0; c < colCount; c += 1) {
      let maxLen = 0;
      for (const row of list) {
        const len = visualLength(row[c]);
        if (len > maxLen) maxLen = len;
      }
      weights.push(Math.max(minWeight, Math.min(maxWeight, maxLen + padding)));
    }
    const total = weights.reduce((s, w) => s + w, 0) || 1;
    const percents = weights.map((w) => Math.round((w / total) * 1000) / 10);
    return { weights, percents, total };
  }

  // ---------- 颜色 ----------

  // #RRGGBB / 0xRRGGBB / RRGGBB → Word BGR 整数（0xBBGGRR）
  function parseColorBgr(input) {
    let s = String(input == null ? "" : input).trim();
    if (s.startsWith("#")) s = s.slice(1);
    if (/^0x/i.test(s)) s = s.slice(2);
    if (/^[0-9a-f]{3}$/i.test(s)) s = s.split("").map((ch) => ch + ch).join("");
    if (!/^[0-9a-f]{6}$/i.test(s)) throw new Error(`颜色格式错误：${input}（应为 #RRGGBB）`);
    const r = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), b = parseInt(s.slice(4, 6), 16);
    return (b << 16) | (g << 8) | r;
  }

  function bgrToHex(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    const b = (n >> 16) & 0xff, g = (n >> 8) & 0xff, r = n & 0xff;
    return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  // ---------- 模型 / 计划 ----------

  function normalizeRows(rows) {
    const src = Array.isArray(rows) ? rows : [];
    const out = [];
    let colCount = 0;
    for (const row of src) {
      const arr = Array.isArray(row)
        ? row.map((c) => String(c == null ? "" : c).replace(/\s+/g, " ").trim())
        : [];
      if (arr.length > colCount) colCount = arr.length;
      out.push(arr);
    }
    for (const arr of out) while (arr.length < colCount) arr.push("");
    return { rows: out, rowCount: out.length, colCount };
  }

  function resolveHeaderRows(rows, options) {
    const raw = options ? options.headerRows : undefined;
    if (raw !== undefined && raw !== null && raw !== "") {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(0, Math.min(Math.floor(n), rows.length));
    }
    return detectHeaderRows(rows);
  }

  function numOrNull(value) {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function assertAlign(value, field) {
    if (value == null) return null;
    if (!Object.prototype.hasOwnProperty.call(ALIGN, value)) {
      throw new Error(`${field} 无效：${value}（可选 left / center / right）`);
    }
    return value;
  }

  /**
   * 纯分析：表头行数、重复表头行、每列类型与建议对齐、列宽权重。
   */
  function analyze(rows, options) {
    const opts = options || {};
    const model = normalizeRows(rows);
    const headerRows = resolveHeaderRows(model.rows, opts);
    const duplicateHeaderRows = detectDuplicateHeaderRows(model.rows, headerRows);
    const dataRows = model.rows.filter((_, i) => i >= headerRows && !duplicateHeaderRows.includes(i + 1));
    const numericThreshold = resolveNumericThreshold(opts.colLineThreshold);
    const columns = [];
    for (let c = 0; c < model.colCount; c += 1) {
      columns.push(classifyColumn(dataRows.map((r) => r[c]), { numericThreshold }));
    }
    const widths = estimateColumnWeights(model.rows, {});
    return {
      rowCount: model.rowCount,
      colCount: model.colCount,
      headerRows,
      duplicateHeaderRows,
      columns,
      columnWeights: widths.weights,
      columnPercents: widths.percents
    };
  }

  /**
   * 生成排版计划（纯函数）。选项全部可选，默认值见 DEFAULT_OPTIONS。
   */
  function buildPlan(options) {
    const opts = options || {};
    const model = normalizeRows(opts.rows);
    if (!model.rowCount || !model.colCount) throw new Error("表格为空，无法排版。");
    const warnings = [];

    const presetName = opts.preset || DEFAULT_OPTIONS.preset;
    const preset = PRESETS[presetName];
    if (!preset) throw new Error(`未知 preset：${presetName}（可选：${PRESET_NAMES.join(" / ")}）`);

    const headerRows = resolveHeaderRows(model.rows, opts);
    const removeRows = opts.removeDuplicateHeader ? detectDuplicateHeaderRows(model.rows, headerRows) : [];

    // 列类型统计用正文（排除表头行与将被删除的重复表头行）；colLineThreshold 调数字列判定阈值
    const dataRows = model.rows.filter((_, i) => i >= headerRows && !removeRows.includes(i + 1));
    const numericThreshold = resolveNumericThreshold(opts.colLineThreshold);
    const columns = [];
    for (let c = 0; c < model.colCount; c += 1) columns.push(classifyColumn(dataRows.map((r) => r[c]), { numericThreshold }));

    const bodyAlign = opts.bodyAlign || DEFAULT_OPTIONS.bodyAlign;
    if (bodyAlign !== "auto") assertAlign(bodyAlign, "bodyAlign");
    const explicitCols = Array.isArray(opts.colAlignments) ? opts.colAlignments : [];
    const colAligns = columns.map((col, c) => {
      if (explicitCols[c] != null && explicitCols[c] !== "") return assertAlign(explicitCols[c], "colAlignments");
      return bodyAlign === "auto" ? col.align : bodyAlign;
    });

    const headerAlign = assertAlign(opts.headerAlign || DEFAULT_OPTIONS.headerAlign, "headerAlign");
    const verticalAlign = opts.verticalAlign || DEFAULT_OPTIONS.verticalAlign;
    if (!Object.prototype.hasOwnProperty.call(VALIGN, verticalAlign)) {
      throw new Error(`verticalAlign 无效：${verticalAlign}（可选 top / center / bottom）`);
    }

    const autoFit = opts.autoFit || DEFAULT_OPTIONS.autoFit;
    if (!Object.prototype.hasOwnProperty.call(AUTO_FIT, autoFit)) {
      throw new Error(`autoFit 无效：${autoFit}（可选 none / window / content / fixed / percent）`);
    }

    let tableAlign = opts.tableAlign === undefined ? DEFAULT_OPTIONS.tableAlign : opts.tableAlign;
    if (tableAlign === null || tableAlign === "none") tableAlign = null;
    else if (!Object.prototype.hasOwnProperty.call(ROW_ALIGN, tableAlign)) {
      throw new Error(`tableAlign 无效：${tableAlign}（可选 left / center / right / none）`);
    }

    // 列宽：percent 用按内容估算的百分比；调用方可传 columnWeights 覆盖（长度必须等于列数）
    const estimated = estimateColumnWeights(model.rows, {});
    let weights = estimated.weights;
    if (Array.isArray(opts.columnWeights)) {
      const custom = opts.columnWeights.map(Number);
      if (custom.length === model.colCount && custom.every((w) => Number.isFinite(w) && w >= 0)) {
        weights = custom;
      } else {
        warnings.push("columnWeights 无效（需与列数等长的非负数组），已改用自动估算");
      }
    }
    const weightTotal = weights.reduce((s, w) => s + w, 0) || 1;
    const percents = weights.map((w) => Math.round((w / weightTotal) * 1000) / 10);

    let shading = null;
    if (opts.headerShading !== undefined && opts.headerShading !== null && opts.headerShading !== "" && opts.headerShading !== "none") {
      shading = parseColorBgr(opts.headerShading);
    }

    const fontName = opts.fontName || null;
    const fontSize = numOrNull(opts.fontSize);
    const headerFontName = opts.headerFontName || fontName || null;
    const headerFontSize = numOrNull(opts.headerFontSize) || fontSize;
    const bodyFontName = opts.bodyFontName || fontName || null;
    const bodyFontSize = numOrNull(opts.bodyFontSize) || fontSize;

    const borders = {};
    for (const edge of BORDER_EDGES) {
      const lineSpec = preset.borders[edge];
      borders[edge] = lineSpec ? { lineStyle: lineSpec.lineStyle, lineWidth: lineSpec.lineWidth, color: lineSpec.color } : null;
    }
    const headerBottom = headerRows > 0 && preset.borders.headerBottom
      ? { lineStyle: preset.borders.headerBottom.lineStyle, lineWidth: preset.borders.headerBottom.lineWidth, color: preset.borders.headerBottom.color }
      : null;

    return {
      preset: presetName,
      presetLabel: preset.label,
      rowCount: model.rowCount,
      colCount: model.colCount,
      headerRows,
      removeRows,
      borders,
      headerBottom,
      header: {
        bold: opts.headerBold !== false,
        align: headerAlign,
        shading,
        shadingHex: shading != null ? bgrToHex(shading) : null,
        repeat: headerRows > 0 && opts.repeatHeader !== false,
        keepWithNext: headerRows > 0 && opts.keepHeaderWithNext !== false,
        fontName: headerFontName,
        fontSize: headerFontSize
      },
      body: {
        align: bodyAlign,
        fontName: bodyFontName,
        fontSize: bodyFontSize
      },
      colAligns,
      columns,
      verticalAlign,
      verticalAlignValue: VALIGN[verticalAlign],
      allowBreakAcrossPages: opts.allowBreakAcrossPages === true,
      autoFit,
      autoFitValue: AUTO_FIT[autoFit],
      tableAlign,
      tableAlignValue: tableAlign == null ? null : ROW_ALIGN[tableAlign],
      columnWeights: weights,
      columnPercents: percents,
      clearStyle: opts.clearStyle !== false,
      warnings
    };
  }

  // 人话摘要（工具结果 / 日志用）
  function summary(plan) {
    if (!plan) return "";
    const parts = [`${plan.presetLabel}（${plan.preset}）`];
    if (plan.headerRows > 0) {
      const headBits = [`表头 ${plan.headerRows} 行`];
      if (plan.header.bold) headBits.push("加粗");
      if (plan.header.shadingHex) headBits.push(`底纹 ${plan.header.shadingHex}`);
      headBits.push(`${ALIGN_LABEL[plan.header.align]}对齐`);
      if (plan.header.repeat) headBits.push("标题行重复");
      parts.push(headBits.join("、"));
    } else {
      parts.push("无表头");
    }
    parts.push(`正文对齐 ${plan.colAligns.map((a, i) => `${i + 1}列${ALIGN_LABEL[a] || a}`).join(" / ")}`);
    if (plan.allowBreakAcrossPages === false) parts.push("行不跨页断开");
    if (plan.tableAlign) parts.push(`表格${ALIGN_LABEL[plan.tableAlign]}`);
    if (plan.autoFit === "percent") parts.push(`列宽按内容百分比 ${plan.columnPercents.join("/")}`);
    else if (plan.autoFit !== "none") parts.push(`列宽 ${plan.autoFit}`);
    if (plan.header.fontName || plan.header.fontSize || plan.body.fontName || plan.body.fontSize) {
      const f = [];
      if (plan.header.fontName || plan.header.fontSize) f.push(`表头 ${plan.header.fontName || ""}${plan.header.fontSize ? " " + plan.header.fontSize + "pt" : ""}`.trim());
      if (plan.body.fontName || plan.body.fontSize) f.push(`正文 ${plan.body.fontName || ""}${plan.body.fontSize ? " " + plan.body.fontSize + "pt" : ""}`.trim());
      parts.push(`字体：${f.join("，")}`);
    }
    if (plan.removeRows && plan.removeRows.length) parts.push(`删除重复表头行 ${plan.removeRows.join("、")}`);
    return parts.join("；");
  }

  global.WpsAiTableStyle = {
    LINE_WIDTH,
    BORDER_INDEX,
    BORDER_EDGES,
    ALIGN,
    ROW_ALIGN,
    VALIGN,
    AUTO_FIT,
    PRESETS,
    PRESET_NAMES,
    DEFAULT_OPTIONS,
    visualLength,
    cellKind,
    classifyColumn,
    resolveNumericThreshold,
    detectHeaderRows,
    detectDuplicateHeaderRows,
    sameHeaderRow,
    estimateColumnWeights,
    parseColorBgr,
    bgrToHex,
    normalizeRows,
    analyze,
    buildPlan,
    summary
  };
})(window);
