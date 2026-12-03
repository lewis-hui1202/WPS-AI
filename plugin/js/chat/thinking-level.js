// WpsAiChatThinkingLevel：思考强度偏好的读写 + 按模型解析本轮实际档位。
//
// 关键约束：偏好是全局的（localStorage / SQLite KV），模型能力是局部的。
// 有的模型（GLM-5.3）始终开启思考、没有关闭开关，此时「关」只对当前模型
// 临时回退到最低档，绝不能把回退档位写回全局偏好——否则一次模型切换会
// 永久改变用户设置，切回支持关闭的模型后仍是回退档位。
(function attachThinkingLevel(global) {
  "use strict";

  const KEY = "lingxi_ai_thinking_level_v1";
  const LEVELS = ["default", "off", "low", "medium", "high"];
  const LABELS = { default: "默认", off: "关", low: "低", medium: "中", high: "高" };

  function read() {
    try {
      const v = global.WpsAiStore?.getItem?.(KEY);
      return LEVELS.includes(v) ? v : "default";
    } catch (e) { return "default"; }
  }

  function write(level) {
    if (!LEVELS.includes(level)) return false;
    try {
      global.WpsAiStore?.setItem?.(KEY, level);
      return true;
    } catch (e) { return false; }
  }

  // 全局偏好 + 当前模型 → 本轮实际档位。
  // forced 非空表示「模型不支持关闭，临时回退」；preference 始终是用户存的全局值。
  // 本函数只计算，不写存储。
  function resolve(selected, modelId) {
    const preference = LEVELS.includes(selected) ? selected : "default";
    if (preference !== "off" || !modelId) return { preference, level: preference, forced: null };
    let forced = null;
    try { forced = global.WpsAiCapabilities?.thinkingOffFallback?.(modelId) || null; } catch (e) { forced = null; }
    if (!forced) return { preference, level: preference, forced: null };
    return { preference, level: forced, forced };
  }

  global.WpsAiChatThinkingLevel = { KEY, LEVELS, LABELS, read, write, resolve };
})(window);
