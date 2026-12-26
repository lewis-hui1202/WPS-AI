// API 报错翻译：把各家国内平台（DeepSeek / Kimi / 通义 / 智谱 / 豆包 / 硅基流动）
// 和国际平台的原始错误翻成用户能看懂、能处置的中文。
//
// 纯函数，无 DOM 依赖：聊天、生图、预览、测试都走这一份规则。
// 原始报错不丢弃，只是折进「原始报错」一行，方便排障。
(function attachApiError(global) {
  "use strict";

  // 充值入口按平台写死：用户看到的是「去哪里充」，不是一句通用的「请充值」。
  // 匹配顺序就是优先级：域名比文案里的品牌名更准，放前面。
  const BILLING = [
    { test: /api\.deepseek\.com|deepseek/, name: "DeepSeek", url: "https://platform.deepseek.com/top_up" },
    { test: /api\.moonshot\.(cn|ai)|moonshot|\bkimi\b|exceeded_current_quota_error/, name: "Kimi（Moonshot）", url: "https://platform.moonshot.cn/console/pay" },
    { test: /dashscope\.aliyuncs\.com|dashscope|\b(qwen|tongyi)\b|allocationquota|freetieronly/, name: "通义千问（阿里云百炼）", url: "https://bailian.console.aliyun.com/" },
    { test: /open\.bigmodel\.cn|bigmodel|\b(zhipu|glm)\b/, name: "智谱 GLM", url: "https://open.bigmodel.cn/finance/overview" },
    { test: /volces\.com|volcengine|\b(doubao|豆包)\b|accountoverdue/, name: "豆包（火山方舟）", url: "https://console.volcengine.com/ark/region:ark+cn-beijing/overview" },
    { test: /api\.siliconflow\.(cn|com)|siliconflow|硅基流动/, name: "硅基流动", url: "https://cloud.siliconflow.cn/expensebill" },
    { test: /openrouter\.ai|openrouter/, name: "OpenRouter", url: "https://openrouter.ai/settings/credits" },
    { test: /api\.openai\.com|openai/, name: "OpenAI", url: "https://platform.openai.com/settings/organization/billing" },
    { test: /anthropic\.com|anthropic|claude/, name: "Anthropic Claude", url: "https://console.anthropic.com/settings/billing" },
    { test: /googleapis\.com|generativelanguage|\bgemini\b/, name: "Google Gemini", url: "https://aistudio.google.com/" },
    { test: /minimax|minimaxi/, name: "MiniMax", url: "https://platform.minimaxi.com/user-center/payment/balance" },
    { test: /stepfun|\bstep\b/, name: "阶跃星辰", url: "https://platform.stepfun.com/" },
    { test: /baichuan/, name: "百川智能", url: "https://platform.baichuan-ai.com/" },
    { test: /hunyuan|tencentcloud/, name: "腾讯混元", url: "https://console.cloud.tencent.com/hunyuan" }
  ];

  // 「没额度」要和「请求太频繁」分开：后者等一会就好，前者等不好，必须充值。
  // 这些是各家真实返回过的原文，不是猜的：
  //   DeepSeek 402  Insufficient Balance
  //   Kimi 429       exceeded_current_quota_error / 账户余额不足 / 余额不足，请充值
  //   通义 403        AllocationQuota.FreeTierOnly / Arrearage（欠费）/ insufficient_quota
  //   智谱 429        1113 余额不足或无可用资源包
  //   豆包 403/429    AccountOverdueError（账户逾期）/ QuotaExceeded
  //   硅基 403        30001 余额不足 / insufficient balance
  //   OpenAI 429     insufficient_quota（注意：OpenAI 的 rate_limit_exceeded 是频率，不是额度）
  const QUOTA_RE = /insufficient[_ ]balance|insufficient[_ ]quota|insufficient[_ ]fund|exceeded[_ ]current[_ ]quota|quota[_ ]exceeded|exceeded your current quota|free[_ ]?tier[_ ]?only|allocationquota|arrearage|accountoverdue|overdue balance|accountoverdueerror|余额不足|额度不足|额度已用尽|账户余额不足|账户欠费|账户逾期|欠费|请充值|资源包.*不足|无可用资源包|1113|30001/i;

  // 频率限制：等一会就能过，不该推充值。quota 已经在上面裁掉，这里不再放。
  // 覆盖网关原文：rate_limit_exceeded / trae_rate_limited / 触发上游频率限制（4011）等。
  const RATE_RE = /\brpm\b|rate[_ .]?limit|rate[_ ]?limited|too many requests|\b429\b|requests per minute|每分钟|请求过于频繁|请求频率过|频率限制|限流|throttl|1302|1305/i;

  function textOf(error) {
    if (error == null) return "";
    if (typeof error === "string") return error;
    return String(error.message || error.error || error);
  }

  // 供应商线索：优先用调用方传入的当前渠道（最准），
  // 其次在报错原文里找域名或品牌名。
  function findBilling(raw, providerHint) {
    const hint = String(providerHint || "").toLowerCase();
    if (hint) {
      for (const item of BILLING) {
        if (item.test.test(hint)) return item;
      }
    }
    const lower = String(raw || "").toLowerCase();
    for (const item of BILLING) {
      if (item.test.test(lower)) return item;
    }
    return null;
  }

  function isQuotaError(error) {
    return QUOTA_RE.test(textOf(error));
  }

  function isRateLimitError(error) {
    const raw = textOf(error);
    if (QUOTA_RE.test(raw)) return false;
    return RATE_RE.test(raw);
  }

  function billingLine(item) {
    if (!item) return "请到该平台的费用中心充值，或在设置里换一个还有余额的渠道。";
    return `去 ${item.name} 充值：${item.url}\n也可以在设置里换一个还有余额的渠道。`;
  }

  // 额度用完 → 多行中文；不是额度问题返回 null，交给别的翻译。
  function friendlyQuotaError(error, opts) {
    const raw = textOf(error);
    if (!QUOTA_RE.test(raw)) return null;
    const item = findBilling(raw, opts && opts.provider);
    const who = item ? `「${item.name}」` : "当前渠道";
    return [
      `${who}的账户余额不足，这次请求没有发出去。`,
      "Key 本身是有效的，只是账户里没有可用额度（或账户已欠费）。等待或重试都不会恢复。",
      billingLine(item),
      "",
      `（原始报错：${raw.slice(0, 200)}）`
    ].join("\n");
  }

  function friendlyRateLimitError(error) {
    const raw = textOf(error);
    if (QUOTA_RE.test(raw) || !RATE_RE.test(raw)) return null;
    return [
      "请求太频繁，被模型服务限流了。",
      "触发了所用接口的「每分钟请求次数」上限——不是文档或插件的问题，也不是余额不够。",
      "怎么办：稍等约 1 分钟再继续；若经常遇到，可换一个额度更高的 Key／端点。",
      "",
      `（原始报错：${raw.slice(0, 160)}）`
    ].join("\n");
  }

  // 重试提示用的一句话；不是这两类返回 null。
  function shortReason(error) {
    if (isQuotaError(error)) return "账户余额不足，需要充值";
    if (isRateLimitError(error)) return "请求过于频繁，触发接口限流";
    return null;
  }

  // 生图面板用的短归因：命中返回 { label, tone, hint }，否则 null。
  function classifyQuota(raw, providerHint) {
    const text = textOf(raw);
    if (!QUOTA_RE.test(text)) return null;
    const item = findBilling(text, providerHint);
    return {
      label: "余额不足",
      tone: "quota",
      hint: item
        ? `账户没有可用额度。去 ${item.name} 充值：${item.url}`
        : "账户没有可用额度，请到该平台的费用中心充值，或换一个渠道。"
    };
  }

  global.WpsAiApiError = {
    isQuotaError,
    isRateLimitError,
    friendlyQuotaError,
    friendlyRateLimitError,
    shortReason,
    classifyQuota,
    findBilling,
    BILLING
  };
})(typeof window !== "undefined" ? window : globalThis);
