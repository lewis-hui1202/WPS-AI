// WpsAiSheetBeautify：ET（WPS 表格）表格美化内核（确定性、纯函数，不碰 COM/DOM）。
//
// 参考 WPS「稻壳表格样式 / AI 表格排版」（konlinetablestyle）的参数设计：
//   - 四档布局：compact(紧凑) / middle(适中) / wide(宽松) / screen(适屏)
//   - 样式预设：grid(网格) / stripe(隔行底纹) / plain(简约)，外加网格线开关 gridLines
//   - 表头加粗/居中/填充/字号/行高、表头下边线、隔行底纹
//   - 正文按列内容自动对齐（复用 js/table-style.js 的 classifyColumn / detectHeaderRows）
//   - 按内容估算列宽（compact/middle/wide 用 padding+上下限；screen 按目标总宽缩放）
//   - 长文本列自动换行、可选行高自适应（AutoFit）
//
// 输入：二维数据（原始值或文本）+ 选项 → 输出可序列化的排版计划 plan；
// 落文档由 js/tools/spreadsheet.js 的 et_beautify_range 负责（ET COM：Borders / Font / Interior /
// HorizontalAlignment / WrapText / ColumnWidth / RowHeight / EntireRow.AutoFit）。
(function attachSheetBeautify(global) {
  "use strict";

  // 四档布局：列宽 padding / 上下限、字号、表头行高、长文本换行、是否行高自适应
  const LAYOUTS = {
    compact: { label: "紧凑", colPadding: 1, colMin: 5, colMax: 22, wrapLong: false, headerFontSize: 10, bodyFontSize: 10, headerRowHeight: 18, autoFitRows: false, totalWidth: null },
    middle: { label: "适中", colPadding: 2, colMin: 8, colMax: 32, wrapLong: true, headerFontSize: 11, bodyFontSize: 10.5, headerRowHeight: 22, autoFitRows: false, totalWidth: null },
    wide: { label: "宽松", colPadding: 4, colMin: 10, colMax: 42, wrapLong: true, headerFontSize: 11, bodyFontSize: 11, headerRowHeight: 26, autoFitRows: false, totalWidth: null },
    screen: { label: "适屏", colPadding: 2, colMin: 6, colMax: 40, wrapLong: true, headerFontSize: 11, bodyFontSize: 10.5, headerRowHeight: 22, autoFitRows: true, totalWidth: 100 }
  };
  const LAYOUT_NAMES = Object.keys(LAYOUTS);

  // 样式预设：网格 / 隔行底纹 / 简约
  const PRESETS = {
    grid: { label: "网格", gridLines: true, headerFill: "#2C5BAA", headerColor: "#FFFFFF", stripeFill: null, headerBottomBorder: null, outline: "thin", inside: "thin" },
    stripe: { label: "隔行底纹", gridLines: true, headerFill: "#2C5BAA", headerColor: "#FFFFFF", stripeFill: "#EEF3FA", headerBottomBorder: null, outline: "thin", inside: "thin" },
    plain: { label: "简约", gridLines: false, headerFill: "#DCE6F1", headerColor: "#1F3864", stripeFill: null, headerBottomBorder: "medium", outline: null, inside: null }
  };
  const PRESET_NAMES = Object.keys(PRESETS);

  const ALIGN_LABEL = { left: "左", center: "居中", right: "右" };
  const DEFAULT_SCREEN_WIDTH = 100;

  function kernel() {
    const k = global.WpsAiTableStyle;
    if (!k || typeof k.buildPlan !== "function") throw new Error("表格排版内核未加载（WpsAiTableStyle）。");
    return k;
  }

  // ---------- 取值归一化 ----------

  function normalizeLayout(value) {
    if (value == null) return null;
    const s = String(value).trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!s) return null;
    if (/^(compact|tight|紧凑)$/.test(s)) return "compact";
    if (/^(middle|medium|adapt|standard|normal|适中|标准)$/.test(s)) return "middle";
    if (/^(wide|loose|relaxed|宽松)$/.test(s)) return "wide";
    if (/^(screen|fitscreen|fit|适屏|适应屏幕)$/.test(s)) return "screen";
    return null;
  }

  function normalizePreset(value) {
    if (value == null) return null;
    const s = String(value).trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!s) return null;
    if (/^(grid|网格|网格线|全网格)$/.test(s)) return "grid";
    if (/^(stripe|striped|zebra|banded|隔行底纹|隔行|斑马纹)$/.test(s)) return "stripe";
    if (/^(plain|simple|minimal|简约|简洁|无框线)$/.test(s)) return "plain";
    return null;
  }

  // ---------- 原始值 → 文本矩阵 ----------

  function cellToText(v) {
    if (v == null) return "";
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return String(v);
      if (Number.isInteger(v)) return String(v);
      // 去掉浮点尾差（0.30000000000000004 → 0.3）
      return String(Math.round(v * 1e9) / 1e9);
    }
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (Object.prototype.toString.call(v) === "[object Date]") {
      const d = v;
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    }
    return String(v);
  }

  function toTextMatrix(values) {
    const src = Array.isArray(values) ? values : [];
    return src.map((row) => (Array.isArray(row) ? row.map(cellToText) : [cellToText(row)]));
  }

  // ---------- 列宽估算 ----------

  // 按列最长内容（视觉单位）估算列宽：max(colMin, min(colMax, maxLen + padding))
  function estimateWidths(rows, layout) {
    const K = kernel();
    const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const widths = [];
    for (let c = 0; c < colCount; c += 1) {
      let maxLen = 0;
      for (const row of rows) {
        const len = K.visualLength(row[c]);
        if (len > maxLen) maxLen = len;
      }
      widths.push(Math.max(layout.colMin, Math.min(layout.colMax, maxLen + layout.colPadding)));
    }
    return widths;
  }

  // 适屏：总宽超过目标时按比例压缩（单列不低于 4），未超时最多放大到 2 倍（不超过 colMax）
  function fitWidths(widths, target, maxWidth) {
    const total = widths.reduce((s, w) => s + w, 0) || 1;
    const cap = maxWidth || 40;
    if (total <= target) {
      return widths.map((w) => Math.min(cap, Math.round(Math.min(w * 2, (w / total) * target) * 10) / 10));
    }
    const scaled = widths.map((w) => Math.max(4, Math.round((w / total) * target * 10) / 10));
    let sum = scaled.reduce((s, w) => s + w, 0);
    let guard = 0;
    while (sum > target + 0.5 && guard < 1000) {
      let idx = 0;
      for (let i = 1; i < scaled.length; i += 1) if (scaled[i] > scaled[idx]) idx = i;
      if (scaled[idx] <= 4) break;
      scaled[idx] = Math.round((scaled[idx] - 0.5) * 10) / 10;
      sum = scaled.reduce((s, w) => s + w, 0);
      guard += 1;
    }
    return scaled;
  }

  // ---------- 颜色选项 ----------

  // 未传 → 预设值；传 none → null；否则解析为 BGR（非法抛错）
  function resolveColor(K, override, presetHex) {
    if (override === undefined || override === null) return presetHex ? K.parseColorBgr(presetHex) : null;
    const s = String(override).trim().toLowerCase();
    if (s === "" || s === "none" || s === "无") return null;
    return K.parseColorBgr(override);
  }

  // ---------- 计划 ----------

  /**
   * 生成表格美化计划（纯函数）。
   * options：{ values, layout, preset, gridLines, headerRows, headerBold, headerFill, stripeFill,
   *   bodyAlign, autoFitColumns, autoFitRows, screenWidthChars }
   */
  function buildPlan(options) {
    const opts = options || {};
    const K = kernel();
    const model = K.normalizeRows(toTextMatrix(opts.values || opts.rows || []));
    if (!model.rowCount || !model.colCount) throw new Error("表格为空，无法美化。");
    const warnings = [];

    const layoutName = opts.layout === undefined || opts.layout === null || opts.layout === "" ? "middle" : normalizeLayout(opts.layout);
    if (!layoutName || !LAYOUTS[layoutName]) {
      throw new Error(`未知 layout：${opts.layout}（可选 ${LAYOUT_NAMES.join(" / ")}）`);
    }
    const layout = LAYOUTS[layoutName];
    const presetName = opts.preset === undefined || opts.preset === null || opts.preset === "" ? "grid" : normalizePreset(opts.preset);
    if (!presetName || !PRESETS[presetName]) {
      throw new Error(`未知 preset：${opts.preset}（可选 ${PRESET_NAMES.join(" / ")}）`);
    }
    const preset = PRESETS[presetName];

    // 表头行数：显式指定优先，否则自动检测（首行像表头则为 1）
    let headerRows;
    if (opts.headerRows !== undefined && opts.headerRows !== null && opts.headerRows !== "") {
      const n = Number(opts.headerRows);
      if (!Number.isFinite(n)) throw new Error(`headerRows 无效：${opts.headerRows}`);
      headerRows = Math.max(0, Math.min(Math.floor(n), model.rowCount));
    } else {
      headerRows = K.detectHeaderRows(model.rows);
    }

    // 列类型与对齐（正文行，不含表头）
    const bodyAlign = opts.bodyAlign === undefined || opts.bodyAlign === null || opts.bodyAlign === "" ? "auto" : opts.bodyAlign;
    if (!["auto", "left", "center", "right"].includes(bodyAlign)) {
      throw new Error(`bodyAlign 无效：${bodyAlign}（可选 auto / left / center / right）`);
    }
    const dataRows = model.rows.filter((_, i) => i >= headerRows);
    const columns = [];
    for (let c = 0; c < model.colCount; c += 1) {
      const col = K.classifyColumn(dataRows.map((r) => r[c]));
      const align = bodyAlign === "auto" ? col.align : bodyAlign;
      columns.push({ index: c + 1, kind: col.kind, align, numericRatio: col.numericRatio, avgLength: col.avgLength, maxLength: col.maxLength, nonEmpty: col.nonEmpty });
    }
    const colAligns = columns.map((c) => c.align);

    // 列宽
    const baseWidths = estimateWidths(model.rows, layout);
    let widths = baseWidths;
    let screenWidthChars = null;
    if (layoutName === "screen") {
      const targetRaw = Number(opts.screenWidthChars);
      screenWidthChars = Number.isFinite(targetRaw) && targetRaw > 0 ? Math.max(40, Math.min(200, targetRaw)) : (layout.totalWidth || DEFAULT_SCREEN_WIDTH);
      widths = fitWidths(baseWidths, screenWidthChars, layout.colMax);
    }
    columns.forEach((col, c) => { col.width = widths[c]; });

    // 长文本列（或内容超过列宽的文本列）在 wrapLong 布局下自动换行
    const wrapCols = [];
    if (layout.wrapLong) {
      for (let c = 0; c < model.colCount; c += 1) {
        if (columns[c].kind === "long_text" || (columns[c].kind !== "empty" && columns[c].maxLength > widths[c])) wrapCols.push(c + 1);
      }
    }

    // 网格线开关：显式传入优先
    const gridLines = typeof opts.gridLines === "boolean" ? opts.gridLines : preset.gridLines;
    const outline = gridLines ? (preset.outline || "thin") : preset.outline;
    const inside = gridLines ? (preset.inside || "thin") : null;
    const headerBottom = headerRows > 0 ? preset.headerBottomBorder : null;

    // 颜色
    const headerFill = resolveColor(K, opts.headerFill, preset.headerFill);
    const headerColor = resolveColor(K, opts.headerColor, preset.headerColor);
    const stripeFill = resolveColor(K, opts.stripeFill, preset.stripeFill);

    // 隔行底纹：数据行里第 2、4、6… 行（范围内行号 = headerRows + 2, +4, …）
    const stripeRows = [];
    if (stripeFill != null) {
      for (let r = headerRows + 2; r <= model.rowCount; r += 2) stripeRows.push(r);
    }

    return {
      layout: layoutName,
      layoutLabel: layout.label,
      preset: presetName,
      presetLabel: preset.label,
      rowCount: model.rowCount,
      colCount: model.colCount,
      headerRows,
      columns,
      colAligns,
      wrapCols,
      header: {
        bold: opts.headerBold !== false,
        align: "center",
        fill: headerFill,
        fillHex: headerFill != null ? K.bgrToHex(headerFill) : null,
        color: headerColor,
        colorHex: headerColor != null ? K.bgrToHex(headerColor) : null,
        fontSize: layout.headerFontSize,
        rowHeight: layout.headerRowHeight,
        wrap: !!layout.wrapLong
      },
      body: {
        fontSize: layout.bodyFontSize,
        align: bodyAlign,
        stripeFill,
        stripeFillHex: stripeFill != null ? K.bgrToHex(stripeFill) : null,
        stripeRows
      },
      gridLines: !!gridLines,
      borders: { outline, inside, headerBottom },
      autoFitColumns: opts.autoFitColumns !== false,
      autoFitRows: typeof opts.autoFitRows === "boolean" ? opts.autoFitRows : layout.autoFitRows,
      screenWidthChars,
      warnings
    };
  }

  function summary(plan) {
    if (!plan) return "";
    const parts = [`${plan.presetLabel}（${plan.preset}）`, `${plan.layoutLabel}（${plan.layout}）`];
    if (plan.headerRows > 0) {
      const headBits = [`表头 ${plan.headerRows} 行`];
      if (plan.header.bold) headBits.push("加粗");
      if (plan.header.fillHex) headBits.push(`填充 ${plan.header.fillHex}`);
      headBits.push(`${plan.header.fontSize}pt`);
      parts.push(headBits.join("、"));
    } else {
      parts.push("无表头");
    }
    parts.push(`正文对齐 ${plan.colAligns.map((a, i) => `${i + 1}列${ALIGN_LABEL[a] || a}`).join(" / ")}`);
    if (plan.autoFitColumns) parts.push(`列宽 ${plan.columns.map((c) => c.width).join("/")}`);
    if (plan.wrapCols.length) parts.push(`第 ${plan.wrapCols.join("、")} 列自动换行`);
    if (plan.body.stripeRows.length) parts.push(`隔行底纹（${plan.body.stripeRows.length} 行）`);
    if (plan.borders.inside) parts.push("网格线");
    else if (plan.borders.headerBottom) parts.push("仅表头下边线");
    if (plan.autoFitRows) parts.push("行高自适应");
    return parts.join("；");
  }

  global.WpsAiSheetBeautify = {
    LAYOUTS,
    LAYOUT_NAMES,
    PRESETS,
    PRESET_NAMES,
    DEFAULT_SCREEN_WIDTH,
    normalizeLayout,
    normalizePreset,
    toTextMatrix,
    estimateWidths,
    fitWidths,
    buildPlan,
    summary
  };
})(window);
