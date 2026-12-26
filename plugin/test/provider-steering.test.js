const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

for (const protocol of ["openai", "anthropic", "gemini", "codex", "openai-responses"]) {
  for (const duringTool of [false, true]) {
  test(`${protocol}: steering during ${duringTool ? "tool execution" : "streaming"} is sent once at a safe boundary`, async () => {
    let factory;
    let pending = [];
    const requests = [];
    const fetch = async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, body: {}, headers: { get: () => "text/event-stream" }, json: async () => ({ choices: [{ message: { content: "{}" } }] }) };
    };
    const token = "x." + Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test" } })).toString("base64") + ".x";
    const sandbox = {
      window: {
        WpsAiProviderRegistry: { register: (_type, value) => { factory = value; } },
        WpsAiAuth: { refreshTokenIfNeeded: async () => token },
        WpsAiToolRegistry: {
          toOpenAIToolSpec: (x) => x, toCodexToolSpec: (x) => x, toAnthropicToolSpec: (x) => x,
          execute: async () => { pending.push("change direction"); return { ok: true, value: "tool-result-marker" }; },
          serializeResult: JSON.stringify
        },
        WpsAiSse: { readSse: async (_response, emit) => {
          const text = requests.length === 1 ? "original" : "adjusted";
          if (duringTool && requests.filter((x) => x.stream !== false).length === 1) {
            if (protocol === "openai") await emit(null, { choices: [{ delta: { tool_calls: [{ index: 0, id: "call-1", type: "function", function: { name: "test_tool", arguments: "{}" } }] } }] });
            else if (protocol === "gemini") await emit(null, { candidates: [{ content: { parts: [{ functionCall: { name: "test_tool", args: {} } }] } }] });
            else if (protocol === "anthropic") await emit("content_block_start", { index: 0, content_block: { type: "tool_use", id: "call-1", name: "test_tool", input: {} } });
            else await emit("response.completed", { type: "response.completed", response: { output: [{ type: "function_call", call_id: "call-1", name: "test_tool", arguments: "{}" }] } });
            return;
          }
          if (protocol === "openai") {
            await emit(null, { choices: [{ delta: { content: text } }] });
          } else if (protocol === "gemini") {
            await emit(null, { candidates: [{ content: { parts: [{ text }] } }] });
          } else if (protocol === "anthropic") {
            await emit("content_block_start", { index: 0, content_block: { type: "text" } });
            await emit("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
          } else {
            await emit("response.output_text.delta", { type: "response.output_text.delta", delta: text });
            await emit("response.completed", { type: "response.completed", response: { output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }] } });
          }
        } },
        fetch
      },
      fetch, console, DOMException, atob, escape, setTimeout
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../js/providers/${protocol}.js`), "utf8"), sandbox);
    const provider = factory({ id: "test", apiKey: "test", baseUrl: "https://example.test/v1", useProxy: false });
    await provider.runWithTools({
      model: "test", tools: duringTool ? [{ name: "test_tool", function: { name: "test_tool" }, parameters: {} }] : [], maxIterations: 3,
      messages: [{ role: "user", content: "original request" }],
      takeSteering: () => { const result = pending; pending = []; return result; },
      onEvent: async (ev) => { if (!duringTool && ev.type === "assistant_chunk" && requests.length === 1) pending.push("change direction"); }
    });
    const streams = requests.filter((x) => x.stream !== false);
    assert.equal(streams.length, 2);
    assert.equal(JSON.stringify(streams[0]).includes("change direction"), false);
    const next = JSON.stringify(streams[1]);
    assert.equal((next.match(/change direction/g) || []).length, 1);
    if (duringTool) assert.ok(next.indexOf("tool-result-marker") < next.indexOf("change direction"), "tool results must precede steering");
  });
  }
}
