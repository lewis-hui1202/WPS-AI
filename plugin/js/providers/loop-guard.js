(function attachWpsAiLoopGuard(global) {
  "use strict";

  const DEFAULT_LIMIT = 150;
  const MIN_FINITE_LIMIT = 5;
  const MAX_FINITE_LIMIT = 500;

  function normalizeSettingLimit(raw, fallback = DEFAULT_LIMIT) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    const v = Math.floor(n);
    if (v === 0) return 0; // 0 = 不限轮数（依靠停滞检测 + 用户停止按钮兜底）
    if (v < 0) return fallback;
    return Math.max(MIN_FINITE_LIMIT, Math.min(MAX_FINITE_LIMIT, v));
  }

  function resolveMaxIterations(raw, fallback = DEFAULT_LIMIT) {
    const normalized = normalizeSettingLimit(raw, fallback);
    return normalized === 0 ? Infinity : normalized;
  }

  function isUnlimited(raw) {
    return Number(raw) === 0;
  }

  function stableStringify(value, depth = 0) {
    if (depth > 4) return "\"[depth]\"";
    if (value == null) return String(value);
    const t = typeof value;
    if (t === "number" || t === "boolean") return String(value);
    if (t === "string") return JSON.stringify(value.length > 240 ? value.slice(0, 240) : value);
    if (Array.isArray(value)) {
      return "[" + value.slice(0, 20).map((x) => stableStringify(x, depth + 1)).join(",") + "]";
    }
    if (t === "object") {
      const keys = Object.keys(value).sort().slice(0, 20);
      return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k], depth + 1)).join(",") + "}";
    }
    return JSON.stringify(String(value));
  }

  function limitReachedError(maxIterations) {
    const err = new Error(`工具调用循环达到上限（${maxIterations}），任务尚未结束。`);
    err.code = "MAX_TOOL_ITERATIONS";
    err.limit = maxIterations;
    return err;
  }

  function loopStalledError(message, details = {}) {
    const err = new Error(message || "检测到连续重复调用或持续报错，已自动暂停。");
    err.code = "LOOP_STALLED";
    Object.assign(err, details);
    return err;
  }

  function createLoopGuard(options = {}) {
    const repeatNudgeAt = Math.max(2, Number(options.repeatNudgeAt) || 4);
    const repeatStopAt = Math.max(repeatNudgeAt + 1, Number(options.repeatStopAt) || 8);
    const errorNudgeAt = Math.max(2, Number(options.errorNudgeAt) || 3);
    const errorStopAt = Math.max(errorNudgeAt + 1, Number(options.errorStopAt) || 6);

    let lastCallSig = "";
    let repeatCount = 0;
    let repeatNudged = false;

    let lastErrorTool = "";
    let errorCount = 0;
    let errorNudged = false;

    function record(toolName, args, result) {
      const name = String(toolName || "").trim() || "unknown";
      const sig = `${name}:${stableStringify(args)}`;
      if (sig === lastCallSig) {
        repeatCount += 1;
      } else {
        lastCallSig = sig;
        repeatCount = 1;
        repeatNudged = false;
      }

      const failed = !!(result && result.ok === false);
      if (failed) {
        if (name === lastErrorTool) errorCount += 1;
        else {
          lastErrorTool = name;
          errorCount = 1;
          errorNudged = false;
        }
      } else {
        lastErrorTool = "";
        errorCount = 0;
        errorNudged = false;
      }

      if (repeatCount >= repeatStopAt) {
        return {
          action: "stop",
          reason: "repeat",
          tool: name,
          count: repeatCount,
          message: `工具「${name}」已连续 ${repeatCount} 次使用相同参数重复调用，已自动暂停以防死循环。`
        };
      }
      if (errorCount >= errorStopAt) {
        return {
          action: "stop",
          reason: "error",
          tool: name,
          count: errorCount,
          message: `工具「${name}」已连续 ${errorCount} 次调用失败，已自动暂停。`
        };
      }
      if (!repeatNudged && repeatCount >= repeatNudgeAt) {
        repeatNudged = true;
        return {
          action: "nudge",
          reason: "repeat",
          tool: name,
          count: repeatCount,
          message: `[系统提示] 检测到工具「${name}」已连续 ${repeatCount} 次使用相同参数调用。请停止重复：先检查是否已完成或参数有误；若需处理多个段落，优先改用 wps_batch_format_paragraphs 等批量工具一次完成。`
        };
      }
      if (!errorNudged && errorCount >= errorNudgeAt) {
        errorNudged = true;
        return {
          action: "nudge",
          reason: "error",
          tool: name,
          count: errorCount,
          message: `[系统提示] 检测到工具「${name}」已连续 ${errorCount} 次报错。请不要原样重试：仔细阅读错误信息，调整参数、换用其他工具，或向用户如实说明卡点。`
        };
      }
      return { action: "ok" };
    }

    return { record };
  }

  global.WpsAiLoopGuard = {
    DEFAULT_LIMIT,
    MIN_FINITE_LIMIT,
    MAX_FINITE_LIMIT,
    normalizeSettingLimit,
    resolveMaxIterations,
    isUnlimited,
    stableStringify,
    createLoopGuard,
    limitReachedError,
    loopStalledError
  };
})(typeof window !== "undefined" ? window : globalThis);
