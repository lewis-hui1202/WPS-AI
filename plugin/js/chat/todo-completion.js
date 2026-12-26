(function (global) {
  "use strict";

  // 写入类工具：改了文档。口头说「已完成」不能勾掉待办，必须先读回校验。
  const WRITE_TOOLS = new Set([
    "wps_insert_text", "wps_replace_selection", "wps_replace_paragraph", "wps_replace_document", "wps_insert_table",
    "wps_insert_page_break", "wps_format_paragraph", "wps_format_table", "wps_beautify_table", "wps_apply_style",
    "wpp_add_slide", "wpp_render_html_template", "wpp_render_html_deck", "wpp_replace_shape_text",
    "wpp_apply_template", "wpp_apply_visual_template", "wpp_set_notes",
    "et_write_range", "et_set_cell", "et_format_range", "et_set_autofilter", "et_autofit", "et_beautify_range"
  ]);
  const READBACK_TOOLS = new Set([
    "wps_read_document", "wps_read_selection", "wps_get_doc_stats", "wps_get_outline", "wps_read_table",
    "wpp_read_slide", "wpp_get_notes", "wpp_list_slides", "wpp_get_presentation_info",
    "et_get_sheet_info", "et_read_range", "et_list_sheets"
  ]);

  // 最终答复里明确说做完了 / 没做完的口吻。
  const CLAIM_DONE = /(已完成|全部完成|均已完成|全部写入成功|全部写入了|都已完成|已全部完成|已全部写入)/;
  const DENY_DONE = /(未完成|待处理|尚未|失败|部分完成|未成功|还需|还需要|剩余|剩下|下一步|接下来)/;

  // 本轮工具事件里，模型有没有主动把 todo 勾成 completed（说明它在逐项维护进度）。
  function markedTodoDone(events) {
    return events.some((e) => {
      if (!e || e.type !== "tool_call") return false;
      if (e.name === "todo_patch") return e.args && e.args.status === "completed";
      if (e.name === "todo_replace_all") {
        return Array.isArray(e.args && e.args.todos) && e.args.todos.some((t) => t && t.status === "completed");
      }
      return false;
    });
  }

  function shouldCompleteRemaining(answer, todos, events) {
    const text = String(answer || "").trim();
    if (!text) return false;
    if (DENY_DONE.test(text)) return false;
    if (!Array.isArray(todos)) return false;
    const remaining = todos.filter((t) => t && (t.status === "pending" || t.status === "in_progress"));
    if (!remaining.length) return false;
    if (todos.some((t) => t && t.status === "failed")) return false;
    const list = events || [];
    if (!list.some((e) => e.type === "tool_result" && e.result?.ok === true)) return false;
    if (list.some((e) => e.type === "tool_result" && e.result?.ok === false)) return false;
    const wrote = list.some((e) => e.type === "tool_result" && WRITE_TOOLS.has(e.name));
    if (wrote) {
      const lastWriteAt = list.reduce((at, e, i) => (e.type === "tool_result" && WRITE_TOOLS.has(e.name) ? i : at), -1);
      const readBack = list.slice(lastWriteAt + 1).some((e) => e.type === "tool_result" && READBACK_TOOLS.has(e.name) && e.result?.ok === true);
      if (!readBack) return false;
    }
    // ① 最终答复明确宣告全部完成 → 补齐所有漏勾项
    if (CLAIM_DONE.test(text)) return true;
    // ② 漏勾收尾：模型本轮已经在逐项勾 todo，只剩最后一个 pending 没勾且已给出最终答复
    //    （无失败、写后读过回）。只认「恰好剩 1 项且未开始」—— 还剩多项、或有 in_progress（中途停下）不算。
    if (remaining.length === 1 && remaining[0].status === "pending" && markedTodoDone(list)) return true;
    return false;
  }
  global.WpsAiTodoCompletion = { shouldCompleteRemaining, WRITE_TOOLS, READBACK_TOOLS };
  if (typeof module !== "undefined") module.exports = { shouldCompleteRemaining };
})(typeof window !== "undefined" ? window : globalThis);
