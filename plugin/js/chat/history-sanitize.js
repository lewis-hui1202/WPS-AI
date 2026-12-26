(function attachChatHistorySanitize(global) {
  "use strict";

  // 跨模型安全边界：切到 Anthropic 或不支持工具的模型时，历史只能是 {role, content}。
  // 同一家 OpenAI 兼容供应商连续对话则保留 tool_calls 和 role:"tool"，
  // 否则下一问模型看不见上一轮读过什么、写过什么。reasoning_content 不跨轮带回。
  const ALLOWED_ROLES = new Set(["user", "assistant", "system"]);
  const TOOL_ROLES = new Set(["user", "assistant", "system", "tool"]);

  function sanitizeForModel(history, opts) {
    const keepTools = !!(opts && opts.keepTools);
    const roles = keepTools ? TOOL_ROLES : ALLOWED_ROLES;
    return (history || [])
      .filter((m) => m && typeof m === "object" && roles.has(m.role))
      .map((m) => {
        const out = { role: m.role, content: m.content == null ? "" : m.content };
        if (!keepTools) return out;
        if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
          out.tool_calls = m.tool_calls;
        }
        if (m.role === "tool") {
          if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
          if (m.name) out.name = m.name;
        }
        return out;
      });
  }

  // 从一轮的 UI 事件里抽出要写进历史的工具往返。不带 reasoning。
  function traceFromTurnEvents(events) {
    const out = [];
    const pending = [];
    let n = 0;
    function flush() {
      if (!pending.length) return;
      out.push({
        role: "assistant",
        content: "",
        tool_calls: pending.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.arguments }
        }))
      });
      pending.forEach((c) => {
        out.push({
          role: "tool",
          tool_call_id: c.id,
          name: c.name,
          content: c.content || "{}"
        });
      });
      pending.length = 0;
    }
    (events || []).forEach((ev) => {
      if (!ev) return;
      if (ev.type === "tool_call") {
        n += 1;
        let args = "{}";
        try { args = JSON.stringify(ev.args || {}); } catch (e) { args = "{}"; }
        if (args.length > 4000) args = args.slice(0, 4000) + "…[truncated]";
        pending.push({ id: "call_" + n, name: String(ev.name || ""), arguments: args, content: "" });
        return;
      }
      if (ev.type !== "tool_result" || !pending.length) return;
      const hit = pending.slice().reverse().find((c) => c.name === ev.name && !c.content) || pending[pending.length - 1];
      let content = "";
      try {
        content = global.WpsAiToolRegistry?.serializeResult?.(ev.result) || JSON.stringify(ev.result ?? {});
      } catch (e) {
        content = JSON.stringify({ ok: false, error: String(e?.message || e) });
      }
      hit.content = content || "{}";
      if (pending.every((c) => c.content)) flush();
    });
    flush();
    return out;
  }

  global.WpsAiChatHistory = { sanitizeForModel, traceFromTurnEvents };
})(window);
