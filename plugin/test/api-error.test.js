// 测 api-error.js：各家国内平台「没额度」的原文要翻成带充值入口的中文，
// 并且不能和「请求太频繁」混在一起。
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "..", "js", "api-error.js"), "utf8");
const sandbox = { window: {}, console };
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const api = sandbox.window.WpsAiApiError;

function quota(message, provider) {
  const out = api.friendlyQuotaError(new Error(message), provider ? { provider } : undefined);
  assert.ok(out, "应命中额度错误：" + message);
  return out;
}

test("DeepSeek：Insufficient Balance（402）→ 余额不足 + 充值地址", () => {
  const out = quota("Insufficient Balance", "deepseek https://api.deepseek.com/v1");
  assert.match(out, /余额不足/);
  assert.match(out, /platform\.deepseek\.com\/top_up/);
  assert.match(out, /等待或重试都不会恢复/);
  assert.match(out, /原始报错：Insufficient Balance/);
});

test("Kimi：exceeded_current_quota_error → Kimi 充值页", () => {
  const out = quota("exceeded_current_quota_error: 账户余额不足");
  assert.match(out, /Kimi/);
  assert.match(out, /platform\.moonshot\.cn\/console\/pay/);
});

test("Kimi 中文原文：余额不足，请充值", () => {
  const out = quota("余额不足，请充值", "moonshot");
  assert.match(out, /余额不足/);
  assert.match(out, /moonshot/);
});

test("通义：Arrearage（账户欠费）→ 百炼控制台", () => {
  const out = quota("Access denied, account is in Arrearage", "qwen https://dashscope.aliyuncs.com/compatible-mode/v1");
  assert.match(out, /通义千问/);
  assert.match(out, /bailian\.console\.aliyun\.com/);
});

test("通义：AllocationQuota.FreeTierOnly（免费额度用完）", () => {
  const out = quota("AllocationQuota.FreeTierOnly: The free tier of the model has been exhausted.");
  assert.match(out, /余额不足/);
});

test("智谱：1113 余额不足或无可用资源包", () => {
  const out = quota("请求失败：429 {\"code\":\"1113\",\"message\":\"余额不足或无可用资源包，请充值。\"}", "zhipu");
  assert.match(out, /智谱/);
  assert.match(out, /open\.bigmodel\.cn\/finance/);
});

test("豆包：AccountOverdueError（账户逾期）→ 火山方舟", () => {
  const out = quota("AccountOverdueError: Your account has an overdue balance.", "doubao https://ark.cn-beijing.volces.com/api/v3");
  assert.match(out, /豆包/);
  assert.match(out, /console\.volcengine\.com/);
});

test("硅基流动：30001 余额不足", () => {
  const out = quota("请求失败：403 {\"code\":30001,\"message\":\"insufficient balance\"}", "siliconflow");
  assert.match(out, /硅基流动/);
  assert.match(out, /cloud\.siliconflow\.cn/);
});

test("OpenAI：insufficient_quota → OpenAI 账单页", () => {
  const out = quota("You exceeded your current quota, please check your plan and billing details.", "openai https://api.openai.com/v1");
  assert.match(out, /OpenAI/);
  assert.match(out, /platform\.openai\.com/);
});

test("认不出平台时仍说明要充值，只是不给具体网址", () => {
  const out = quota("insufficient balance");
  assert.match(out, /当前渠道/);
  assert.match(out, /费用中心充值/);
  assert.doesNotMatch(out, /https?:/);
});

test("重试包裹后的报错（前缀+原文）仍命中", () => {
  const out = quota("连续重试 5 次仍失败：Insufficient Balance", "deepseek");
  assert.match(out, /platform\.deepseek\.com/);
});

test("限流不是额度：rate limit 不进充值文案", () => {
  assert.equal(api.friendlyQuotaError(new Error("rate limit exceeded")), null);
  assert.equal(api.isQuotaError(new Error("请求失败：429")), false);
  const out = api.friendlyRateLimitError(new Error("请求失败：429 too many requests"));
  assert.match(out, /请求太频繁/);
  assert.doesNotMatch(out, /充值/);
});

test("额度错误不算限流，避免自动重试时提示成『请求过于频繁』", () => {
  const err = new Error("Insufficient Balance");
  assert.equal(api.isQuotaError(err), true);
  assert.equal(api.isRateLimitError(err), false);
  assert.equal(api.shortReason(err), "账户余额不足，需要充值");
});

test("OpenAI 的 rate_limit_exceeded 仍是限流，不是额度", () => {
  const err = new Error("Rate limit reached for gpt-4o: Limit 500, Rate limit exceeded");
  assert.equal(api.isQuotaError(err), false);
  assert.equal(api.isRateLimitError(err), true);
});

test("网关中文限流原文（Trae 触发上游频率限制 4011）→ 识别为限流，不推充值", () => {
  // 错误信息带 HTTP 状态前缀后应命中；不带 429 前缀只凭中文原文也要能认出来。
  for (const msg of [
    "请求失败：429 Trae 触发上游频率限制（4011），请稍后重试",
    "Trae 触发上游频率限制（4011），请稍后重试"
  ]) {
    const err = new Error(msg);
    assert.equal(api.isQuotaError(err), false, msg);
    assert.equal(api.isRateLimitError(err), true, msg);
    const out = api.friendlyRateLimitError(err);
    assert.match(out, /请求太频繁/);
    assert.doesNotMatch(out, /充值/);
  }
});

test("无关报错两头都不认", () => {
  const err = new Error("401 invalid api key");
  assert.equal(api.friendlyQuotaError(err), null);
  assert.equal(api.friendlyRateLimitError(err), null);
  assert.equal(api.shortReason(err), null);
});

test("生图归因：命中额度时给出平台充值入口", () => {
  const cls = api.classifyQuota("insufficient balance", "deepseek");
  assert.equal(cls.label, "余额不足");
  assert.equal(cls.tone, "quota");
  assert.match(cls.hint, /platform\.deepseek\.com/);
  assert.equal(api.classifyQuota("500 server error"), null);
});
