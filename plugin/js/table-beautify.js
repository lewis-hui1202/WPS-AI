// WpsAiTableBeautify：Writer「AI 表格美化」的推荐与校验（纯函数，不碰 COM/DOM）。
//
// 流程（参考 WPS kwpsaitablestyle 的「云端推荐 + 本地执行」架构）：
//   1. buildSummary(rows, meta)：把表格压成摘要（行列数、空表、表头/重复表头、列类型启发式、合并格、现有框线…）
//   2. buildRecommendMessages(summary, opts)：拼 prompt，让插件自有 LLM 输出推荐 JSON
//      { style_detail, repeatHeading, acrossPage, keepNextRange, alignColLine, colLineThreshold, headerRows, tableIntent, summary }
//   3. parseRecommendResponse(raw) + normalizeRecommendation(rec, summary)：宽松解析 + 校验兜底
//   4. localRecommend(summary)：无 LLM / 失败 / 输出不合法时的本地检测器兜底（三线表检测、重复表头、溢出估算）
//   5. recommendationToPlanOptions(rec)：翻译成 js/table-style.js buildPlan 的选项，由 wps_beautify_table 落到文档
(function attachTableBeautify(global) {
  "use strict";

  // style_detail 四值（沿用 WPS 表格美化响应字段命名）↔ 本地预设（table-style.js PRESETS）
  const STYLE_DETAILS = ["threeline", "fullline", "thickborder", "noformat"];
  const STYLE_LABELS = { threeline: "三线表", fullline: "网格", thickborder: "粗外框网格", noformat: "无框线" };
  const PRESET_BY_STYLE = { threeline: "threeline", fullline: "grid", thickborder: "grid-bold", noformat: "plain" };

  // 估算列宽总和超过该视觉单位（约 A4 正文行宽 40+ 汉字）视为可能溢出页面
  const OVERFLOW_WIDTH = 84;

  const SUMMARY_ROW_RE = /^(?:合\s*计|总\s*计|小\s*计|共\s*计|总\s*额|total|subtotal|sum)$/i;

  function kernel() {
    const k = global.WpsAiTableStyle;
    if (!k || typeof k.buildPlan !== "function") throw new Error("表格排版内核未加载（WpsAiTableStyle）。");
    return k;
  }

  function pick(obj, keys) {
    if (!obj || typeof obj !== "object") return undefined;
    for (const key of keys) {
      const v = obj[key];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  }

  function toNumber(value) {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const m = String(value).replace(/[%％]/g, "").trim();
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(m)) return null;
    const n = Number(m);
    return Number.isFinite(n) ? n : null;
  }

  function toBool(value, fallback) {
    if (value === true || value === false) return value;
    if (typeof value === "number") return value !== 0;
    const s = String(value == null ? "" : value).trim().toLowerCase();
    if (/^(true|1|yes|y|是|需要|要|on)$/.test(s)) return true;
    if (/^(false|0|no|n|否|不需要|不要|off|none)$/.test(s)) return false;
    return fallback;
  }

  // ---------- 样式取值归一化 ----------

  // 宽松接受别名 / 中文 / 下划线 / 连字符写法；无法识别返回 null
  function normalizeStyleDetail(value) {
    if (value == null) return null;
    const s = String(value).trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!s) return null;
    if (/^(threeline|threelines|three|3line|三线表?|三线)$/.test(s)) return "threeline";
    if (/^(fullline|full|fullgrid|grid|gridtable|网格|网格线|全线表?|全网格)$/.test(s)) return "fullline";
    if (/^(thickborder|thick|bold|boldborder|gridbold|粗外框网格|粗外框|粗边框|粗框网格)$/.test(s)) return "thickborder";
    if (/^(noformat|none|plain|noborder|noborders|无格式|无框线|无边框|无)$/.test(s)) return "noformat";
    return null;
  }

  // ---------- 表格摘要 ----------

  /**
   * 纯分析：把表格压成摘要（供 prompt 与本地检测器使用）。
   * meta（可选，来自 COM 现状）：{ mergedCells, styleId, repeatHeader, allowBreakAcrossPages, crossPage,
   *   borderLines: { top, left, bottom, right, insideH, insideV, headerBottom } }（边框值为线宽，0=无）
   */
  function buildSummary(rows, meta) {
    const K = kernel();
    const opts = meta || {};
    const model = K.normalizeRows(rows);
    const list = model.rows;
    const rowCount = model.rowCount;
    const colCount = model.colCount;

    // 表标题行：首行只有 1 个非空格，其余行有多列
    const firstNonEmpty = rowCount ? list[0].filter((c) => K.cellKind(c) !== "empty").length : 0;
    const bodyMultiCol = list.slice(1).some((r) => r.filter((c) => K.cellKind(c) !== "empty").length >= 2);
    const hasTitleRow = rowCount > 1 && firstNonEmpty === 1 && bodyMultiCol;

    // 表头行数：自动检测；带跨列大标题时把「标题行 + 列标题行」整体当表头（最多 2 行）
    let headerRows = K.detectHeaderRows(list);
    if (headerRows === 0 && hasTitleRow && rowCount > 2) {
      const rest = K.analyze(list.slice(1));
      if (rest.headerRows > 0) headerRows = Math.min(2, 1 + rest.headerRows);
    }
    const analysis = K.analyze(list, { headerRows });

    let emptyCells = 0;
    let totalChars = 0;
    let maxCellLength = 0;
    for (const row of list) {
      for (const cell of row) {
        if (K.cellKind(cell) === "empty") { emptyCells += 1; continue; }
        const len = K.visualLength(cell);
        totalChars += len;
        if (len > maxCellLength) maxCellLength = len;
      }
    }
    const cellCount = rowCount * colCount;
    const emptyRatio = cellCount ? Math.round((emptyCells / cellCount) * 100) / 100 : 0;

    const columns = analysis.columns.map((col, i) => ({
      index: i + 1,
      kind: col.kind,
      align: col.align,
      numericRatio: col.numericRatio,
      avgLength: col.avgLength,
      maxLength: col.maxLength,
      nonEmpty: col.nonEmpty
    }));
    const numericColumns = columns.filter((c) => c.kind === "number" || c.kind === "index").length;
    const longTextColumns = columns.filter((c) => c.kind === "long_text" || c.maxLength >= 40).length;
    const duplicateHeaderRows = analysis.duplicateHeaderRows;
    const estimatedWidth = analysis.columnWeights.reduce((s, w) => s + w, 0);

    // 汇总行：末行首格（或次格）是 合计/总计/小计/总额/total…
    let hasSummaryRow = false;
    if (rowCount > 1) {
      const last = list[rowCount - 1];
      hasSummaryRow = SUMMARY_ROW_RE.test(String(last[0] || "").trim())
        || (K.cellKind(last[0]) === "empty" && SUMMARY_ROW_RE.test(String(last[1] || "").trim()));
    }

    // 现有框线（来自 COM）→ 是否有框线 / 是否已是三线表
    let hasBorders = null;
    let hasThreeLine = null;
    const bl = opts.borderLines;
    if (bl && typeof bl === "object") {
      const width = (edge) => Number(bl[edge]) || 0;
      hasBorders = ["top", "left", "bottom", "right", "insideH", "insideV"].some((e) => width(e) > 0);
      hasThreeLine = width("top") > 0 && width("bottom") > 0
        && width("left") === 0 && width("right") === 0 && width("insideH") === 0 && width("insideV") === 0
        && (headerRows === 0 || width("headerBottom") > 0);
    }

    // 样本：前 12 行 × 前 10 列，单格截断到 24 字符（供模型判断表意）
    const sampleRowCount = Math.min(rowCount, 12);
    const sampleColCount = Math.min(colCount, 10);
    const sample = [];
    for (let r = 0; r < sampleRowCount; r += 1) {
      const row = [];
      for (let c = 0; c < sampleColCount; c += 1) {
        let text = String(list[r][c] == null ? "" : list[r][c]);
        if (text.length > 24) text = text.slice(0, 23) + "…";
        row.push(text);
      }
      sample.push(row);
    }

    const mergedRaw = toNumber(opts.mergedCells);
    const styleRaw = toNumber(opts.styleId);
    const summary = {
      rowCount,
      colCount,
      cellCount,
      emptyCells,
      emptyRatio,
      totalChars,
      maxCellLength,
      headerRows,
      duplicateHeaderRows,
      hasTitleRow,
      hasSummaryRow,
      columns,
      columnKinds: columns.map((c) => c.kind),
      numericColumns,
      longTextColumns,
      estimatedWidth,
      mergedCells: mergedRaw == null ? null : Math.max(0, Math.floor(mergedRaw)),
      hasBorders,
      hasThreeLine,
      styleId: styleRaw == null ? null : styleRaw,
      repeatHeader: typeof opts.repeatHeader === "boolean" ? opts.repeatHeader : null,
      allowBreakAcrossPages: typeof opts.allowBreakAcrossPages === "boolean" ? opts.allowBreakAcrossPages : null,
      crossPage: typeof opts.crossPage === "boolean" ? opts.crossPage : null,
      sample,
      sampleTruncated: rowCount > sampleRowCount || colCount > sampleColCount
    };
    summary.empty = cellCount === 0 || emptyCells >= cellCount;
    summary.issues = detectIssues(summary);
    return summary;
  }

  // ---------- 本地检测器（三线表 / 重复表头 / 溢出 / 长文本列…） ----------

  function detectIssues(summary) {
    const s = summary || {};
    const issues = [];
    if (s.empty) {
      issues.push({ code: "empty_table", message: "表格为空，无需美化。" });
      return issues;
    }
    if (s.hasThreeLine === true) issues.push({ code: "already_threeline", message: "表格已是三线表。" });
    if (Array.isArray(s.duplicateHeaderRows) && s.duplicateHeaderRows.length) {
      issues.push({ code: "duplicate_header", message: `检测到重复表头行（第 ${s.duplicateHeaderRows.join("、")} 行），可自动删除。` });
    }
    if (s.hasThreeLine === false && s.headerRows > 0 && ((s.numericColumns || 0) >= 1 || (s.rowCount || 0) >= 5)) {
      issues.push({ code: "threeline_recommended", message: "检测到该表适合三线表。" });
    }
    if (s.headerRows > 0 && (s.rowCount || 0) >= 10 && s.repeatHeader === false) {
      issues.push({ code: "no_repeat_header", message: "长表格尚未设置标题行跨页重复。" });
    }
    if ((s.rowCount || 0) >= 25) {
      issues.push({ code: "long_table", message: "表格较长，建议设置标题行重复并允许按页排版。" });
    }
    if ((Number(s.estimatedWidth) || 0) > OVERFLOW_WIDTH) {
      issues.push({ code: "overflow_page", message: "表格估算宽度可能超出页面，建议适宽或调整列宽。" });
    }
    const longCols = (s.columns || []).filter((c) => c.kind === "long_text" || c.maxLength >= 40).map((c) => c.index);
    if (longCols.length) {
      issues.push({ code: "long_text_column", message: `第 ${longCols.join("、")} 列内容较长，建议左对齐。` });
    }
    return issues;
  }

  // ---------- 本地推荐（无 LLM / LLM 失败时的兜底） ----------

  function localRecommend(summary) {
    const s = summary || {};
    const rowCount = Number(s.rowCount) || 0;
    const colCount = Number(s.colCount) || 0;
    const headerRowsRaw = Number.isFinite(Number(s.headerRows)) ? Math.max(0, Math.floor(Number(s.headerRows))) : 0;
    const numericColumns = Number(s.numericColumns) || 0;
    const issues = Array.isArray(s.issues) ? s.issues : detectIssues(s);

    let style = "threeline";
    let reason = "常规数据表，默认三线表";
    if (s.empty) {
      style = "noformat";
      reason = "空表格";
    } else if (s.hasThreeLine === true) {
      style = "threeline";
      reason = "已是三线表，保持";
    } else if (s.hasBorders === false && headerRowsRaw === 0 && numericColumns === 0) {
      style = "noformat";
      reason = "无框线文本表，保持无格式";
    } else if (colCount >= 6 && rowCount >= 6) {
      style = "fullline";
      reason = "宽表数据密集，网格更易对照";
    } else if ((Number(s.emptyRatio) || 0) >= 0.3 && rowCount >= 4) {
      style = "fullline";
      reason = "空白单元格较多，网格便于定位字段";
    } else if (rowCount <= 4 && colCount <= 4 && numericColumns === 0) {
      style = "thickborder";
      reason = "小尺寸纯文本表，粗外框更醒目";
    }

    const headerRows = Math.min(headerRowsRaw, Math.min(2, rowCount || 2));
    const repeatHeading = headerRows > 0 && (rowCount >= 10 || s.repeatHeader === true || s.crossPage === true);
    const acrossPage = rowCount >= 25 || (rowCount >= 12 && (Number(s.maxCellLength) || 0) >= 60);
    const keepNextRange = headerRows > 0;
    const alignColLine = colCount > 0;
    const colLineThreshold = 60;
    const removeDuplicateHeader = Array.isArray(s.duplicateHeaderRows) && s.duplicateHeaderRows.length > 0;

    let tableIntent = "other";
    if (s.empty) tableIntent = "empty";
    else if (headerRows === 0 && colCount === 2 && numericColumns === 0) tableIntent = "keyvalue";
    else if (numericColumns >= 2) tableIntent = "data";
    else if (numericColumns === 1) tableIntent = "list";

    const label = STYLE_LABELS[style];
    const text = `本地规则推荐「${label}」：${reason}${headerRows ? `，${headerRows} 行表头` : ""}。`;
    return {
      style_detail: style,
      style_label: label,
      preset: PRESET_BY_STYLE[style],
      repeatHeading,
      acrossPage,
      keepNextRange,
      alignColLine,
      colLineThreshold,
      headerRows,
      removeDuplicateHeader,
      tableIntent,
      summary: text.slice(0, 160),
      issues
    };
  }

  // ---------- LLM 推荐 prompt ----------

  function buildRecommendMessages(summary, options) {
    const s = summary || {};
    if (!s.rowCount || !s.colCount) return null;
    const opts = options || {};
    const requirement = String(opts.requirement == null ? "" : opts.requirement).trim().slice(0, 300);
    const sys = [
      "你是文档表格排版助手。根据表格摘要，从 4 种表格样式中选出最合适的一种，并给出排版参数。只输出一个 JSON 对象，不要解释，不要 markdown 代码块。",
      "style_detail 取值：",
      '- "threeline"：三线表（顶线/底线粗、表头下细线、无竖线）。学术论文、正式报告、数据表首选。',
      '- "fullline"：全网格（所有横竖线）。列多、数据密集、需要逐格对照，或空白字段多的表单。',
      '- "thickborder"：粗外框网格（外框粗、内线细）。小尺寸表单、清单、需要醒目边框的表。',
      '- "noformat"：无框线。纯文本排版表、空表、已经不需要框线的表。',
      "输出字段：",
      "{",
      '  "style_detail": "threeline|fullline|thickborder|noformat",',
      '  "headerRows": 表头行数（0-2 的整数；通常为 1；没有表头填 0；首行是跨列大标题且下一行是列标题时填 2）,',
      '  "repeatHeading": 表头行是否跨页重复（true/false；长表或可能跨页时 true）,',
      '  "acrossPage": 是否允许一行跨页断开（true/false；行内容长且表很长时 true，一般 false）,',
      '  "keepNextRange": 表头与下一行是否保持同页（true/false）,',
      '  "alignColLine": 是否按列内容自动对齐（数字右对齐、短文本居中、长文本左对齐）（true/false）,',
      '  "colLineThreshold": 判定数字列的百分比阈值（30-95 的整数，默认 60）,',
      '  "removeDuplicateHeader": 是否删除与表头重复的手动重复表头行（true/false）,',
      '  "tableIntent": 表格用途（data 数据表 / list 清单 / form 表单 / keyvalue 键值对 / other）,',
      '  "summary": 一句话推荐理由（不超过 40 字）',
      "}"
    ].join("\n");
    const payload = {
      rowCount: s.rowCount,
      colCount: s.colCount,
      emptyRatio: s.emptyRatio,
      headerRows: s.headerRows,
      duplicateHeaderRows: s.duplicateHeaderRows,
      hasTitleRow: s.hasTitleRow,
      hasSummaryRow: s.hasSummaryRow,
      columns: (s.columns || []).map((c) => ({
        index: c.index, kind: c.kind, numericRatio: c.numericRatio, avgLength: c.avgLength, maxLength: c.maxLength
      })),
      mergedCells: s.mergedCells,
      hasBorders: s.hasBorders,
      hasThreeLine: s.hasThreeLine,
      repeatHeader: s.repeatHeader,
      estimatedWidth: s.estimatedWidth,
      sample: s.sample,
      sampleTruncated: s.sampleTruncated
    };
    const user = [
      "【表格摘要】",
      JSON.stringify(payload),
      requirement ? `【用户排版要求】\n${requirement}` : "",
      "请输出 JSON："
    ].filter(Boolean).join("\n\n");
    return [
      { role: "system", content: sys },
      { role: "user", content: user }
    ];
  }

  // ---------- 响应解析 / 校验 ----------

  function parseJsonLoose(raw) {
    if (raw && typeof raw === "object") return raw;
    let text = String(raw == null ? "" : raw).trim();
    if (!text) return null;
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    const first = text.search(/[{[]/);
    if (first < 0) return null;
    text = text.slice(first);
    let end = -1;
    for (let i = text.length - 1; i >= 0; i -= 1) {
      if (text[i] === "}" || text[i] === "]") { end = i; break; }
    }
    if (end >= 0) text = text.slice(0, end + 1);
    try { return JSON.parse(text); } catch (e) {}
    try { return JSON.parse(text.replace(/,\s*([}\]])/g, "$1")); } catch (e) {}
    return null;
  }

  const STYLE_KEYS = ["style_detail", "stytle_detail", "styleDetail", "style", "preset"];

  function parseRecommendResponse(raw) {
    const parsed = parseJsonLoose(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (Array.isArray(parsed)) {
      const obj = parsed.find((it) => it && typeof it === "object" && !Array.isArray(it));
      return obj || null;
    }
    // 有些模型会包一层：{ recommendation: {...} } / { result: {...} } / { data: {...} }
    for (const key of ["recommendation", "result", "data", "recommend"]) {
      const inner = parsed[key];
      if (inner && typeof inner === "object" && !Array.isArray(inner) && pick(inner, STYLE_KEYS) !== undefined) return inner;
    }
    return parsed;
  }

  /**
   * 校验并补齐模型推荐；style_detail 缺失/非法时返回 null（调用方回退本地推荐）。
   * 其余字段缺失时用本地推荐（localRecommend）的值兜底，数值越界则收敛到合法范围。
   */
  function normalizeRecommendation(raw, summary) {
    if (!raw || typeof raw !== "object") return null;
    const style = normalizeStyleDetail(pick(raw, STYLE_KEYS));
    if (!style) return null;
    const s = summary || {};
    const fb = localRecommend(s);
    const rowCount = Number(s.rowCount) || 0;
    const maxHeader = Math.min(2, rowCount || 2);
    const headerRaw = toNumber(pick(raw, ["headerRows", "header_rows", "headerRow", "header"]));
    const headerRows = headerRaw == null
      ? Math.min(fb.headerRows, maxHeader)
      : Math.max(0, Math.min(Math.round(headerRaw), maxHeader));
    const thresholdRaw = toNumber(pick(raw, ["colLineThreshold", "col_line_threshold", "colThreshold", "threshold"]));
    const colLineThreshold = thresholdRaw == null ? fb.colLineThreshold : Math.max(30, Math.min(95, Math.round(thresholdRaw)));
    const intent = String(pick(raw, ["tableIntent", "table_intent", "intent"]) || fb.tableIntent || "other").trim().slice(0, 24) || "other";
    const explain = String(pick(raw, ["summary", "reason", "explain", "answer"]) || "").trim().slice(0, 160) || fb.summary;
    const label = STYLE_LABELS[style];
    return {
      style_detail: style,
      style_label: label,
      preset: PRESET_BY_STYLE[style],
      repeatHeading: toBool(pick(raw, ["repeatHeading", "repeat_heading"]), headerRows > 0 ? fb.repeatHeading : false),
      acrossPage: toBool(pick(raw, ["acrossPage", "across_page"]), fb.acrossPage),
      keepNextRange: toBool(pick(raw, ["keepNextRange", "keep_next_range"]), headerRows > 0 ? fb.keepNextRange : false),
      alignColLine: toBool(pick(raw, ["alignColLine", "align_col_line"]), fb.alignColLine),
      colLineThreshold,
      headerRows,
      removeDuplicateHeader: toBool(pick(raw, ["removeDuplicateHeader", "remove_duplicate_header"]), fb.removeDuplicateHeader),
      tableIntent: intent,
      summary: explain,
      issues: fb.issues
    };
  }

  // ---------- 推荐 → 排版内核选项 ----------

  function recommendationToPlanOptions(rec) {
    const r = rec || {};
    const style = STYLE_DETAILS.includes(r.style_detail) ? r.style_detail : "threeline";
    const headerRows = Math.max(0, Math.floor(Number(r.headerRows) || 0));
    const threshold = Number(r.colLineThreshold);
    return {
      preset: PRESET_BY_STYLE[style],
      headerRows,
      headerAlign: "center",
      headerBold: true,
      bodyAlign: r.alignColLine === false ? "left" : "auto",
      colLineThreshold: Number.isFinite(threshold) ? threshold : 60,
      verticalAlign: "center",
      repeatHeader: headerRows > 0 && r.repeatHeading !== false,
      keepHeaderWithNext: headerRows > 0 && r.keepNextRange !== false,
      allowBreakAcrossPages: r.acrossPage === true,
      autoFit: "window",
      tableAlign: "center",
      removeDuplicateHeader: r.removeDuplicateHeader === true,
      clearStyle: true
    };
  }

  global.WpsAiTableBeautify = {
    STYLE_DETAILS,
    STYLE_LABELS,
    PRESET_BY_STYLE,
    OVERFLOW_WIDTH,
    buildSummary,
    detectIssues,
    localRecommend,
    buildRecommendMessages,
    parseJsonLoose,
    parseRecommendResponse,
    normalizeStyleDetail,
    normalizeRecommendation,
    recommendationToPlanOptions,
    _internal: { pick, toBool, toNumber }
  };
})(window);
