(function attachPdfTools(global) {
  "use strict";

  const registry = global.WpsAiToolRegistry;
  if (!registry) return;
  const pdf = () => global.WpsAiHostPdf;

  registry.registerTool({
    name: "pdf_get_info",
    hosts: ["pdf"],
    description: "查询当前 PDF 的基础信息（页数）。",
    parameters: { type: "object", properties: {} },
    handler: async () => {
      const pages = await pdf().pageCount();
      return { pages };
    }
  });

  registry.registerTool({
    name: "pdf_read_document",
    hosts: ["pdf"],
    description: "读取 PDF 纯文本，每页前带『【第 N 页】』标记。startPage/endPage 指定页码区间（1 起，闭区间，省略=全篇）；maxChars 限制总字符数。被 maxChars 截断时返回 truncated=true 与 nextPage，把 nextPage 作为下次的 startPage 即可续读完整篇。",
    parameters: {
      type: "object",
      properties: {
        startPage: { type: "number", description: "起始页码（1 起），也用作续读游标" },
        endPage: { type: "number", description: "结束页码（闭区间）" },
        maxPages: { type: "number", description: "兼容旧参数：从第 1 页起最多读 N 页（等价 startPage=1,endPage=N）" },
        maxChars: { type: "number", description: "总字符上限，默认无上限。长 PDF 建议 8000-15000" }
      }
    },
    handler: async ({ startPage, endPage, maxPages, maxChars } = {}) => {
      let sp = startPage;
      let ep = endPage;
      if (sp == null && ep == null && maxPages != null && maxPages > 0) { sp = 1; ep = maxPages; }
      const r = await pdf().readDocumentRange({ startPage: sp, endPage: ep, maxChars });
      return {
        text: r.text,
        length: r.text.length,
        pagesRead: { from: r.from, to: r.to },
        total: r.total,
        truncated: r.truncated,
        nextPage: r.nextPage
      };
    }
  });

  registry.registerTool({
    name: "pdf_read_page",
    hosts: ["pdf"],
    description: "读取 PDF 指定页码（1-based）的纯文本。",
    parameters: {
      type: "object",
      required: ["page"],
      properties: {
        page: { type: "number", description: "页码，从 1 开始" }
      }
    },
    handler: async ({ page }) => {
      const text = await pdf().readPage(page);
      return { page, text, length: text.length };
    }
  });

  registry.registerTool({
    name: "pdf_search_text",
    hosts: ["pdf"],
    description: "在 PDF 中按关键词搜索定位页码与上下文片段（避免把整本 PDF 塞进上下文）。支持 startPage/endPage 限定页范围，maxHits 默认 20。",
    parameters: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "要搜索的关键词" },
        caseSensitive: { type: "boolean", default: false },
        startPage: { type: "integer", minimum: 1 },
        endPage: { type: "integer", minimum: 1 },
        contextChars: { type: "integer", minimum: 20, maximum: 300, default: 80 },
        maxHits: { type: "integer", minimum: 1, maximum: 100, default: 20 }
      }
    },
    handler: async ({ query, caseSensitive = false, startPage, endPage, contextChars = 80, maxHits = 20 } = {}) => {
      const q = String(query || "");
      if (!q) throw new Error("query 不能为空。");
      const total = Number(await pdf().pageCount()) || 0;
      const from = Math.max(1, Number(startPage) || 1);
      const to = Math.min(total || from, Number(endPage) || total || from);
      const needle = caseSensitive ? q : q.toLowerCase();
      const ctxLen = Math.max(20, Math.min(300, Number(contextChars) || 80));
      const cap = Math.max(1, Math.min(100, Number(maxHits) || 20));
      const hits = [];
      let truncated = false;
      for (let p = from; p <= to; p += 1) {
        const text = String(await pdf().readPage(p) || "");
        const hay = caseSensitive ? text : text.toLowerCase();
        let pos = 0;
        while ((pos = hay.indexOf(needle, pos)) !== -1) {
          if (hits.length >= cap) { truncated = true; break; }
          const s = Math.max(0, pos - ctxLen);
          const e = Math.min(text.length, pos + q.length + ctxLen);
          hits.push({
            page: p,
            offset: pos,
            snippet: text.slice(s, e).replace(/\s+/g, " ").trim()
          });
          pos += needle.length;
        }
        if (truncated) break;
      }
      return { query: q, pagesSearched: { from, to, total }, count: hits.length, truncated, hits };
    }
  });

  registry.registerTool({
    name: "pdf_extract_tables",
    hosts: ["pdf"],
    description: "从指定 PDF 页区间启发式提取疑似表格块，返回结构化二维数组与 Markdown 表格（适合快速导入 Excel 或总结数据）。",
    parameters: {
      type: "object",
      properties: {
        startPage: { type: "integer", minimum: 1 },
        endPage: { type: "integer", minimum: 1 },
        minCols: { type: "integer", minimum: 2, default: 2 },
        minRows: { type: "integer", minimum: 2, default: 2 }
      }
    },
    handler: async ({ startPage, endPage, minCols = 2, minRows = 2 } = {}) => {
      const total = Number(await pdf().pageCount()) || 0;
      const from = Math.max(1, Number(startPage) || 1);
      const to = Math.min(total || from, Number(endPage) || total || from);
      const splitCols = (line) => {
        const trimmed = String(line || "").trim();
        if (!trimmed) return [];
        if (trimmed.includes("\t")) return trimmed.split(/\t+/).map((c) => c.trim()).filter(Boolean);
        if (trimmed.includes("|")) return trimmed.split("|").map((c) => c.trim()).filter(Boolean);
        return trimmed.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
      };
      const tables = [];
      for (let p = from; p <= to; p += 1) {
        const text = String(await pdf().readPage(p) || "");
        const lines = text.split(/\r?\n/);
        let block = [];
        const flush = () => {
          if (block.length >= minRows) {
            const cols = Math.max(...block.map((r) => r.length));
            if (cols >= minCols) {
              const norm = block.map((r) => r.concat(Array(Math.max(0, cols - r.length)).fill("")));
              const md = [
                "| " + norm[0].join(" | ") + " |",
                "| " + norm[0].map(() => "---").join(" | ") + " |",
                ...norm.slice(1).map((r) => "| " + r.join(" | ") + " |")
              ].join("\n");
              tables.push({ page: p, rows: norm.length, cols, data: norm, markdown: md });
            }
          }
          block = [];
        };
        for (const line of lines) {
          const cells = splitCols(line);
          if (cells.length >= minCols) block.push(cells);
          else flush();
        }
        flush();
      }
      return { pagesScanned: { from, to, total }, count: tables.length, tables };
    }
  });

  registry.registerTool({
    name: "pdf_summarize_pages",
    hosts: ["pdf"],
    description: "按页生成 PDF 轻量结构摘要（每页字数、首行标题线索与截断预览），便于先浏览目录结构再精读目标页。",
    parameters: {
      type: "object",
      properties: {
        startPage: { type: "integer", minimum: 1 },
        endPage: { type: "integer", minimum: 1 },
        previewChars: { type: "integer", minimum: 40, maximum: 500, default: 160 }
      }
    },
    handler: async ({ startPage, endPage, previewChars = 160 } = {}) => {
      const total = Number(await pdf().pageCount()) || 0;
      const from = Math.max(1, Number(startPage) || 1);
      const to = Math.min(total || from, Number(endPage) || total || from);
      const cap = Math.max(40, Math.min(500, Number(previewChars) || 160));
      const pages = [];
      for (let p = from; p <= to; p += 1) {
        const raw = String(await pdf().readPage(p) || "");
        const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        pages.push({
          page: p,
          length: raw.length,
          firstLine: (lines[0] || "").slice(0, 80),
          preview: raw.replace(/\s+/g, " ").trim().slice(0, cap)
        });
      }
      return { total, pagesRead: { from, to }, pages };
    }
  });
})(window);
