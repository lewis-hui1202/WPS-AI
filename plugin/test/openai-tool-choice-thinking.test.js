const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadOpenAIProvider(fetchImpl, options = {}) {
  let factory;
  const readSse = options.readSse || (async () => {});
  const sandbox = {
    window: {
      WpsAiRuntime: { forwardPrefix: () => "http://127.0.0.1:3890/forward/" },
      WpsAiProviderRegistry: { register: (_type, fn) => { factory = fn; } },
      WpsAiSse: { readSse },
      WpsAiCapabilities: options.capabilities,
      WpsAiToolRegistry: {
        toOpenAIToolSpec: (def) => ({ type: "function", function: { name: def.name, parameters: {} } }),
        execute: async () => ({ ok: true, value: { done: true } }),
        serializeResult: (result) => JSON.stringify(result)
      },
      fetch: fetchImpl
    },
    fetch: fetchImpl,
    console,
    setTimeout
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "providers", "openai.js"), "utf8");
  vm.runInContext(code, sandbox);
  return factory;
}

const PLAN_RESPONSE = {
  ok: true,
  status: 200,
  json: async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          taskType: "spreadsheet_qa",
          requiresTools: true,
          requiresSpreadsheetRead: true,
          requiredTools: ["et_get_sheet_info", "et_read_range"],
          reason: "need values"
        })
      }
    }]
  })
};

function reject400(message) {
  const payload = JSON.stringify({ error: { message } });
  return {
    ok: false,
    status: 400,
    clone: () => ({ text: async () => payload }),
    text: async () => payload,
    json: async () => JSON.parse(payload)
  };
}

// 工具调用写进正文时，按真实 tool_calls 执行。不限是哪一个工具，思考内容原样带回。
test("正文里泄漏的工具调用会执行，思考内容带回下一轮", async () => {
  const bodies = [];
  const events = [];
  const dsml = [
    "<｜DSML｜invoke name=\"et_read_range\">",
    "<｜DSML｜parameter name=\"range\" string=\"true\">A1:C4</｜DSML｜parameter>",
    "<｜DSML｜parameter name=\"maxRows\" string=\"false\">30</｜DSML｜parameter>",
    "</｜DSML｜invoke>"
  ].join("\n");
  let streams = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, idx: bodies.length };
    },
    {
      readSse: async (_response, cb) => {
        streams += 1;
        if (streams === 1) {
          await cb(null, { choices: [{ delta: { reasoning_content: "先读已用区域" } }] });
          await cb(null, { choices: [{ delta: { content: dsml }, finish_reason: "stop" }] });
          return;
        }
        await cb(null, { choices: [{ delta: { content: "三个小区。" }, finish_reason: "stop" }] });
      }
    }
  );

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  const result = await provider.runWithTools({
    model: "deepseek-v4",
    messages: [{ role: "user", content: "当前表格有几个小区" }],
    tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }, { name: "wps_read_document" }],
    maxIterations: 3,
    onEvent: async (event) => { events.push(event); }
  });

  const called = events.filter((event) => event.type === "tool_call");
  assert.equal(called.length, 1);
  assert.equal(called[0].name, "et_read_range");
  assert.deepEqual(called[0].args, { range: "A1:C4", maxRows: 30 });
  const next = bodies[1];
  assert.equal("tool_choice" in next, false);
  const assistant = next.messages.find((msg) => msg.role === "assistant" && msg.tool_calls);
  assert.equal(assistant.reasoning_content, "先读已用区域");
  assert.ok(next.messages.some((msg) => msg.role === "tool"));
  assert.equal(result.content, "三个小区。");
});

test("usage 和 tool_calls 挤在同一个 chunk 里也照常执行工具并拿到答案", async () => {
  const bodies = [];
  const events = [];
  let streams = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, idx: bodies.length };
    },
    {
      readSse: async (_response, cb) => {
        streams += 1;
        if (streams === 1) {
          await cb(null, { choices: [{ delta: { reasoning_content: "先看表结构" } }] });
          // agentToApi 网关：usage 和 tool_calls 出现在同一个 SSE chunk 里
          await cb(null, {
            usage: { prompt_tokens: 120, completion_tokens: 24 },
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "et_get_sheet_info", arguments: "{}" }
                }]
              },
              finish_reason: "tool_calls"
            }]
          });
          return;
        }
        await cb(null, {
          usage: { prompt_tokens: 140, completion_tokens: 16 },
          choices: [{ delta: { content: "这是一份小区户数台账。" }, finish_reason: "stop" }]
        });
      }
    }
  );

  const provider = factory({
    id: "custom", type: "openai", label: "agentToApi",
    baseUrl: "https://agentapi.llteac.cn/v1", apiKey: "k", useProxy: false
  });

  const result = await provider.runWithTools({
    model: "DeepSeek-V4-Flash",
    messages: [{ role: "user", content: "这张表大概是干什么的？" }],
    tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
    maxIterations: 3,
    onEvent: async (event) => { events.push(event); }
  });

  const called = events.filter((event) => event.type === "tool_call");
  assert.equal(called.length, 1, "同 chunk 的 tool_calls 不能被 usage 分支吞掉");
  assert.equal(called[0].name, "et_get_sheet_info");
  assert.equal(bodies.length, 2);
  assert.ok(bodies[1].messages.some((msg) => msg.role === "tool"));
  assert.equal(result.content, "这是一份小区户数台账。");
});

test("工具执行后下一轮被上游限流（429 + reset_at）→ 等到恢复时间自动重发并拿到答案", async () => {
  const bodies = [];
  const events = [];
  let calls = 0;
  let streams = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      calls += 1;
      if (calls === 2) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: {
              code: "trae_rate_limited",
              message: "Trae 触发上游频率限制（4011），请稍后重试",
              type: "rate_limit_exceeded",
              reset_at: Date.now() + 40
            }
          })
        };
      }
      return { ok: true, status: 200, idx: calls };
    },
    {
      readSse: async (response, cb) => {
        streams += 1;
        if (streams === 1) {
          await cb(null, {
            usage: { prompt_tokens: 10, completion_tokens: 5 },
            choices: [{
              delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "et_get_sheet_info", arguments: "{}" } }] },
              finish_reason: "tool_calls"
            }]
          });
          return;
        }
        await cb(null, { choices: [{ delta: { content: "这是一份小区户数台账。" }, finish_reason: "stop" }] });
      }
    }
  );

  const provider = factory({
    id: "custom", type: "openai", label: "agentToApi",
    baseUrl: "https://agentapi.llteac.cn/v1", apiKey: "k", useProxy: false
  });

  const startedAt = Date.now();
  const result = await provider.runWithTools({
    model: "DeepSeek-V4-Flash",
    messages: [{ role: "user", content: "这张表大概是干什么的？" }],
    tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
    maxIterations: 4,
    onEvent: async (event) => { events.push(event); }
  });

  assert.equal(result.content, "这是一份小区户数台账。", "等限流恢复后要把答案拿回来");
  assert.equal(bodies.length, 3, "被 429 的那一轮要原样重发");
  assert.ok(Date.now() - startedAt >= 30, "要按 reset_at 等一会儿再重发");
  const retry = events.find((event) => event.type === "status" && event.status === "retrying");
  assert.ok(retry, "等待期间要发出重试状态事件");
  assert.match(retry.text, /429/);
  assert.match(retry.text, /2\/3/);
});

test("上游限流恢复时间太远 → 不等待，报错保留 429 状态与上游 code", async () => {
  const bodies = [];
  let calls = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      calls += 1;
      if (calls === 2) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: {
              code: "trae_rate_limited",
              message: "Trae 触发上游频率限制（4011），请稍后重试",
              type: "rate_limit_exceeded",
              reset_at: Date.now() + 10 * 60 * 1000
            }
          })
        };
      }
      return { ok: true, status: 200, idx: calls };
    },
    {
      readSse: async (response, cb) => {
        if (response.idx === 1) {
          await cb(null, { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "et_get_sheet_info", arguments: "{}" } }] }, finish_reason: "tool_calls" }] });
          return;
        }
        await cb(null, { choices: [{ delta: { content: "不该到这里" }, finish_reason: "stop" }] });
      }
    }
  );

  const provider = factory({
    id: "custom", type: "openai", label: "agentToApi",
    baseUrl: "https://agentapi.llteac.cn/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "DeepSeek-V4-Flash",
      messages: [{ role: "user", content: "这张表大概是干什么的？" }],
      tools: [{ name: "et_get_sheet_info" }],
      maxIterations: 4
    }),
    (err) => {
      assert.match(err.message, /请求失败：429/);
      assert.match(err.message, /Trae 触发上游频率限制/);
      assert.equal(err.status, 429);
      assert.equal(err.code, "trae_rate_limited");
      return true;
    }
  );
  assert.equal(bodies.length, 2, "等太久就不重试，直接把错误抛出来");
});

test("模型直接回答就原样返回，不代跑工具", async () => {
  const bodies = [];
  const events = [];
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, idx: 1 };
    },
    {
      readSse: async (response, cb) => {
        if (response.idx === 1) {
          await cb(null, { choices: [{ delta: { content: "这是一份小区户数台账。" }, finish_reason: "stop" }] });
        }
      }
    }
  );

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  const result = await provider.runWithTools({
    model: "deepseek-v4",
    messages: [{ role: "user", content: "这张表大概是干什么的？不要改表。" }],
    tools: [{ name: "et_read_range" }, { name: "wps_read_document" }],
    maxIterations: 3,
    onEvent: async (event) => { events.push(event); }
  });

  assert.equal(result.content, "这是一份小区户数台账。");
  assert.equal(events.filter((event) => event.type === "tool_call").length, 0);
  assert.equal(bodies.length, 1);
});

test("点了工具名但没发出 tool_calls 时追问一次，不代跑", async () => {
  const bodies = [];
  const events = [];
  let streams = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, idx: bodies.length };
    },
    {
      readSse: async (_response, cb) => {
        streams += 1;
        if (streams === 1) {
          await cb(null, { choices: [{ delta: { reasoning_content: "需要调用 wps_read_document" } }] });
          await cb(null, { choices: [{ delta: { content: "我先调用 wps_read_document 再回答。" }, finish_reason: "stop" }] });
          return;
        }
        await cb(null, { choices: [{ delta: { content: "文档共三页。" }, finish_reason: "stop" }] });
      }
    }
  );

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  const result = await provider.runWithTools({
    model: "deepseek-v4",
    messages: [{ role: "user", content: "这份文档有多长" }],
    tools: [{ name: "wps_read_document" }, { name: "et_read_range" }],
    maxIterations: 3,
    onEvent: async (event) => { events.push(event); }
  });

  assert.equal(events.filter((event) => event.type === "tool_call").length, 0);
  const assistant = bodies[1].messages.find((msg) => msg.role === "assistant");
  assert.equal(assistant.reasoning_content, "需要调用 wps_read_document");
  assert.ok(bodies[1].messages.some((msg) => msg.role === "user" && String(msg.content).includes("wps_read_document")));
  assert.equal(result.content, "文档共三页。");
});

test("思考模型从第一轮就不发 tool_choice，也不先发规划请求", async () => {
  const bodies = [];
  const capabilities = {
    buildThinkingParams: () => ({ thinking: { type: "enabled" }, reasoning_effort: "high" })
  };
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      return { ok: true, status: 200, idx: 1 };
    },
    { capabilities, readSse: async (response) => { if (response.idx === 1) throw new Error("reached stream"); } }
  );

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "deepseek-v4",
      messages: [{ role: "user", content: "当前表格有几个小区" }],
      tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
      maxIterations: 1,
      thinkingLevel: "high"
    }),
    /reached stream/
  );

  const chat = bodies.find((b) => b.stream === true);
  assert.equal("tool_choice" in chat, false, "思考模型不得强制 tool_choice");
  assert.equal(chat.parallel_tool_calls, false);
  assert.equal(chat.max_tokens, 32768, "高档思考预算要给推理留够");
  assert.equal(bodies.some((b) => b.stream === false), false, "思考模型跳过规划请求");
});

test("非 tool_choice 的 400 仍走原来的 include_usage 降级", async () => {
  const bodies = [];
  let call = 0;
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      if (body.stream_options) return reject400("unknown field: stream_options");
      return { ok: true, status: 200, idx: 1 };
    },
    { readSse: async (response) => { if (response.idx === 1) throw new Error("reached stream"); } }
  );

  const provider = factory({
    id: "gw", type: "openai", label: "GW",
    baseUrl: "https://gw.example.com/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "some-model",
      messages: [{ role: "user", content: "当前表格有几个小区" }],
      tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
      maxIterations: 2
    }),
    /reached stream/
  );

  const streamed = bodies.filter((b) => b.stream === true);
  const last = streamed[streamed.length - 1];
  assert.equal(last.stream_options, undefined, "应去掉 include_usage");
  // 读表不再靠 tool_choice 逼，错误与 tool_choice 无关时也不该重新带上。
  assert.equal("tool_choice" in last, false, "读表回退不应强制 tool_choice");
});

test("DeepSeek V4 开思考时跳过规划请求，主对话按用户档位下发 thinking", async () => {
  const bodies = [];
  const capabilities = {
    buildThinkingParams: (_providerType, level, model) => {
      if (!/deepseek-v4/.test(String(model))) return null;
      return level
        ? { thinking: { type: "enabled" }, reasoning_effort: level }
        : { thinking: { type: "disabled" } };
    }
  };
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      if (!body.stream) return PLAN_RESPONSE;
      return { ok: true, status: 200, idx: 1 };
    },
    { capabilities, readSse: async (response) => { if (response.idx === 1) throw new Error("reached stream"); } }
  );

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "deepseek-v4.1-flash-1017",
      messages: [{ role: "user", content: "当前表格有几个小区" }],
      tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
      maxIterations: 1,
      thinkingLevel: "high"
    }),
    /reached stream/
  );

  assert.equal(bodies.some((b) => b.stream === false), false, "思考模型跳过规划请求，不再发那次 512 token 的规划");
  const chat = bodies.find((b) => b.stream === true);
  assert.deepEqual(chat.thinking, { type: "enabled" });
  assert.equal(chat.reasoning_effort, "high");
});

test("网关拒绝 thinking 字段 → 自动去掉思考参数重试并成功", async () => {
  const bodies = [];
  const capabilities = {
    buildThinkingParams: () => ({ thinking: { type: "disabled" } })
  };
  const factory = loadOpenAIProvider(
    async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      if (!body.stream) return PLAN_RESPONSE;
      if (body.thinking) return reject400("unknown field: thinking");
      return { ok: true, status: 200, idx: 1 };
    },
    { capabilities, readSse: async (response) => { if (response.idx === 1) throw new Error("reached stream"); } }
  );

  const provider = factory({
    id: "gw", type: "openai", label: "GW",
    baseUrl: "https://gw.example.com/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "deepseek-v4.1-flash-1017",
      messages: [{ role: "user", content: "你好" }],
      tools: [{ name: "et_get_sheet_info" }],
      maxIterations: 1
    }),
    /reached stream/
  );

  const streamed = bodies.filter((b) => b.stream === true);
  assert.ok(streamed.length >= 2, "应当发生了一次去掉 thinking 的降级重试");
  assert.deepEqual(streamed[0].thinking, { type: "disabled" }, "首次仍带思考参数");
  assert.equal("thinking" in streamed[streamed.length - 1], false, "重试必须去掉 thinking");
});

test("重试仍失败 → 把原始错误信息抛给用户（不吞成通用 400）", async () => {
  const factory = loadOpenAIProvider(async (_url, options) => {
    const body = JSON.parse(options.body);
    if (!body.stream) return PLAN_RESPONSE;
    return reject400("unknown field: stream_options");
  });

  const provider = factory({
    id: "ds", type: "openai", label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1", apiKey: "k", useProxy: false
  });

  await assert.rejects(
    () => provider.runWithTools({
      model: "deepseek-v4",
      messages: [{ role: "user", content: "当前表格有几个小区" }],
      tools: [{ name: "et_get_sheet_info" }, { name: "et_read_range" }],
      maxIterations: 2
    }),
    /unknown field: stream_options/,
    "全部重试失败时要保留原始错误信息，便于排查"
  );
});
