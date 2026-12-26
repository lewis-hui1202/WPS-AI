(function attachToolRegistry(global) {
  "use strict";

  /**
   * 统一工具注册表，桥接到各宿主的实际操作。
   *
   * 工具定义结构：
   *   {
   *     name: "et_write_range",
   *     hosts: ["et"],                      // 适用宿主，"*" 表示通用
   *     description: "...",
   *     parameters: { ... JSON Schema },    // OpenAI/Anthropic 通用
   *     handler: async (args) => result     // 实际执行
   *   }
   */

  const registry = new Map();

  function registerTool(definition) {
    if (!definition?.name) throw new Error("tool definition missing name");
    if (typeof definition.handler !== "function") throw new Error(`tool ${definition.name} missing handler`);
    registry.set(definition.name, definition);
  }

  function unregisterTool(name) {
    registry.delete(name);
  }

  function getDefinition(name) {
    return registry.get(name) || null;
  }

  function applicableHosts(definition) {
    if (!definition?.hosts) return ["*"];
    return Array.isArray(definition.hosts) ? definition.hosts : [definition.hosts];
  }

  /**
   * 列出当前宿主可用的工具定义（用于发给模型）。
   */
  function listForHost(host) {
    const out = [];
    registry.forEach((def) => {
      const hosts = applicableHosts(def);
      if (hosts.includes("*") || hosts.includes(host)) {
        out.push(def);
      }
    });
    return out;
  }

  // 每轮都带完整 schema 的核心集。其余工具只留名字，模型用 tool_search 取回再用。
  const CORE_TOOLS = new Set([
    "get_host_info", "reveal_location", "run_subagent", "use_skill", "tool_search",
    "todo_replace_all", "todo_patch", "ask_user_questions", "web_fetch",
    "wps_read_document", "wps_read_selection", "wps_insert_text", "wps_insert_table",
    "wps_replace_selection", "wps_replace_paragraph", "wps_replace_document",
    "et_get_sheet_info", "et_read_range", "et_write_range", "et_format_range", "et_beautify_range",
    "wpp_list_slides", "wpp_read_slide", "wpp_render_html_template", "wpp_replace_shape_text",
    "pdf_get_info", "pdf_read_document"
  ]);

  function coreToolsForHost(host) {
    return listForHost(host).filter((def) => CORE_TOOLS.has(def.name));
  }

  function searchTools(host, query) {
    const q = String(query || "").trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    return listForHost(host)
      .filter((def) => !CORE_TOOLS.has(def.name))
      .map((def) => {
        const blob = (def.name + " " + (def.description || "")).toLowerCase();
        const score = words.reduce((n, w) => n + (blob.includes(w) ? 1 : 0), 0);
        return { def, score };
      })
      .filter((x) => !words.length || x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => ({
        name: x.def.name,
        description: x.def.description || "",
        parameters: x.def.parameters || { type: "object", properties: {} }
      }));
  }

  /**
   * 列出 plugin 注册的全部工具（跨所有宿主），MCP 桥用 —— 外部 agent 不应被
   * 当前宿主限制看到的工具集合，能看到完整 API surface（执行时 def.hosts 决定可不可用）
   */
  function listAll() {
    const out = [];
    registry.forEach((def) => {
      if (!def.internal) out.push(def);
    });
    return out;
  }

  function toOpenAIToolSpec(def) {
    return {
      type: "function",
      function: {
        name: def.name,
        description: def.description || "",
        parameters: def.parameters || { type: "object", properties: {} }
      }
    };
  }

  /**
   * Codex 用的 Responses API 工具结构（顶层 type/name/parameters，不嵌套 function）。
   */
  function toCodexToolSpec(def) {
    return {
      type: "function",
      name: def.name,
      description: def.description || "",
      parameters: def.parameters || { type: "object", properties: {} }
    };
  }

  function toAnthropicToolSpec(def) {
    return {
      name: def.name,
      description: def.description || "",
      input_schema: def.parameters || { type: "object", properties: {} }
    };
  }

  /**
   * 执行工具调用，返回 { ok, value, error }。永不抛错。
   * 如果是修改型工具，自动把"调用前 → 调用后"快照写入 WpsAiHistory，
   * 用户在面板「改动记录」Tab 能看到 AI 做了什么。
   */
  async function execute(name, args = {}, ctx = {}) {
    const def = registry.get(name);
    if (!def) {
      return { ok: false, error: `未知工具：${name}` };
    }

    const history = global.WpsAiHistory;
    const snap = global.WpsAiSnapshot;
    const recordable = history && snap && history.isMutatingTool(name);

    let target = null;
    let before = null;
    let captureAfterFn = null;
    let host = "*";
    let docPath = null;

    if (recordable) {
      try {
        host = snap.detectHost();
        // 方案 A 兜底：修改型工具调用前若文档尚无磁盘路径，自动保存到临时草稿目录 ~/.lingxi-ai/drafts/
        docPath = global.WpsAiBackup?.getCurrentDocPath?.() || null;
        if (!docPath && typeof global.WpsAiBackup?.ensureDraftSaved === "function") {
          const drafted = await global.WpsAiBackup.ensureDraftSaved("tool-call");
          if (drafted?.ok && drafted.docPath) docPath = drafted.docPath;
          try { global.WpsAiUpdateDraftBanner?.(); } catch (e) {}
        }
        if (!docPath) {
          return {
            ok: false,
            error: "当前文档尚未保存到磁盘，且自动保存临时草稿失败。请先按 Ctrl-S / Cmd-S 手动保存后再执行修改。"
          };
        }
        // 修改型工具调用前确保本轮已有文档备份（首个修改型工具触发，懒备份）
        try { await history.ensureBackupForTurn?.(); } catch (e) {}
        const pre = await snap.captureBefore(host, name, args);
        target = pre?.target || null;
        before = pre?.before || null;
        captureAfterFn = pre?._captureAfter || null;
      } catch (e) { /* snapshot 失败不影响主流程 */ }
    }

    let result;
    try {
      // Word 用 Document.Protect 锁住后 COM 也写不了，要临时解锁执行后再加锁
      // Excel 用 UserInterfaceOnly 不需要 tempUnlock；PPT 没硬锁也不需要。
      // WpsAiLock.tempUnlock 自动判断：没锁 / 非 Word / 解锁失败 都直接调 fn。
      // noTempUnlock：不碰文档的长耗时工具（如 ask_user_questions 等待用户作答），等待期间不能把文档解锁。
      const runHandler = () => def.handler(args || {}, ctx);
      const runner = def.noTempUnlock
        ? runHandler
        : (global.WpsAiLock?.tempUnlock ? () => global.WpsAiLock.tempUnlock(runHandler) : runHandler);
      const value = await runner();
      result = { ok: true, value };
    } catch (error) {
      result = { ok: false, error: error?.message || String(error) };
    }

    if (recordable) {
      // AI 操作跟随提示：修改成功后把改动位置滚动/选中到可见（Word 滚动跟随 / Excel 选中区域）。
      // 失败静默，绝不影响工具主流程。
      if (result.ok) {
        try { global.WpsAiFollow?.afterMutatingTool?.(host, name, args, result.value); } catch (e) {}
      }
      try {
        const after = result.ok ? await snap.captureAfter(captureAfterFn) : null;
        // 裁剪 params 里特别大的字段（如 body / svg 等）
        const slimParams = sanitizeParams(args);
        const summary = summarizeResult(result);
        history.addEntry({
          host, toolName: name,
          friendlyName: history.getFriendlyName(name),
          target,
          params: slimParams,
          before, after,
          ok: result.ok,
          resultSummary: summary,
          error: result.ok ? null : (result.error || "未知错误"),
          docPath
        });
      } catch (e) {
        console.warn("[tools] history.addEntry 失败", e);
      }
      // AI 修改成功后自动落盘，避免界面已有修订而磁盘文件仍是旧内容。
      // autoSave 不进入模型上下文（serializeResult 只序列化 ok/value），仅供前端提示保存失败。
      if (result.ok && shouldAutoSave(name)) {
        try {
          const save = global.WpsAiBackup?.saveActiveDocument;
          if (typeof save === "function") {
            const autoSave = await save();
            if (autoSave && autoSave.ok === false && !autoSave.skipped) {
              result.autoSave = autoSave;
            } else if (autoSave && autoSave.skipped) {
              result.autoSave = autoSave;
            }
          }
        } catch (e) {
          result.autoSave = { ok: false, error: e?.message || String(e) };
        }
      }
    }

    return result;
  }

  // 仅选中/定位类工具与 wps_save 本身不需要额外自动保存
  function shouldAutoSave(toolName) {
    if (!toolName || toolName === "wps_save" || toolName === "et_save") return false;
    if (/select/i.test(toolName)) return false;
    return true;
  }

  function sanitizeParams(p) {
    if (!p || typeof p !== "object") return p;
    const out = {};
    for (const [k, v] of Object.entries(p)) {
      if (typeof v === "string" && v.length > 500) {
        out[k] = v.slice(0, 500) + `…（共 ${v.length} 字符）`;
      } else if (typeof v === "object") {
        try {
          const s = JSON.stringify(v);
          out[k] = s.length > 1000 ? `[object ${s.length} 字符]` : v;
        } catch (e) { out[k] = "[object]"; }
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function summarizeResult(result) {
    if (!result) return "";
    if (!result.ok) return `失败：${result.error}`;
    const v = result.value;
    if (v == null) return "完成";
    if (typeof v === "string") return v.length > 100 ? v.slice(0, 100) + "…" : v;
    if (typeof v === "object") {
      // 优先一些常见字段
      if (v.slide && v.template) return `第 ${v.slide} 页 → 模板 ${v.template}`;
      if (v.slide && v.chartType) return `第 ${v.slide} 页 → 图表 ${v.chartType}`;
      if (v.slide && v.added) return `第 ${v.slide} 页 → 加了 ${v.added} 项`;
      if (v.affected != null) return `影响 ${v.affected} 项`;
      try {
        const s = JSON.stringify(v);
        return s.length > 100 ? s.slice(0, 100) + "…" : s;
      } catch (e) { return "完成"; }
    }
    return String(v);
  }

  /**
   * 把工具结果序列化成模型能消费的字符串（JSON）。
   */
  const RESULT_CHAR_LIMIT = 8000;

  function serializeResult(result) {
    if (!result) return JSON.stringify({ ok: false, error: "no result" });
    const payload = result.ok
      ? { ok: true, value: result.value }
      : { ok: false, error: result.error };
    let text;
    try { text = JSON.stringify(payload); } catch (e) { return JSON.stringify({ ok: false, error: "result not serializable" }); }
    if (text.length <= RESULT_CHAR_LIMIT) return text;
    // 整段塞回去会在后面每一轮重发。截断并告诉模型用分页参数续读。
    return JSON.stringify({
      ok: result.ok,
      truncated: true,
      totalChars: text.length,
      note: "结果超过 " + RESULT_CHAR_LIMIT + " 字符已截断。请用 maxRows、offset、page 等参数缩小范围后重新读取。",
      preview: text.slice(0, RESULT_CHAR_LIMIT)
    });
  }

  global.WpsAiToolRegistry = {
    registerTool,
    unregisterTool,
    getDefinition,
    listForHost,
    coreToolsForHost,
    searchTools,
    listAll,
    toOpenAIToolSpec,
    toCodexToolSpec,
    toAnthropicToolSpec,
    execute,
    serializeResult
  };
})(window);
