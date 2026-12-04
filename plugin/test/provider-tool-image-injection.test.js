const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// OpenAI 兼容通道：完整跑一轮 runWithTools，确认 wps_read_image 入队的图片
// 会作为 image_url 出现在下一次请求的 user 消息里。
function loadSandbox() {
  const bodies = [];
  const sandbox = {
    window: {},
    console,
    setTimeout,
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      if (!body.stream) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: "{\"requiresTools\":true}" } }] })
        };
      }
      const streamCount = bodies.filter((b) => b.stream).length;
      return { ok: true, status: 200, idx: streamCount };
    }
  };
  const win = sandbox.window;
  win.window = win;
  win.WpsAiRuntime = { forwardPrefix: () => "http://127.0.0.1:3890/forward/" };
  win.WpsAiProviderRegistry = { register: (_type, fn) => { win.__factory = fn; } };
  win.WpsAiSse = {
    readSse: async (response, onPayload) => {
      if (response.idx === 1) {
        await onPayload(null, {
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: "call_img",
                function: { name: "wps_read_image", arguments: "{\"index\":1}" }
              }]
            },
            finish_reason: "tool_calls"
          }]
        });
        return;
      }
      await onPayload(null, { choices: [{ delta: { content: "看图完成" }, finish_reason: "stop" }] });
    }
  };
  win.WpsAiCapabilities = { buildThinkingParams: () => null };
  win.WpsAiToolRegistry = {
    toOpenAIToolSpec: (def) => ({ type: "function", function: { name: def.name, parameters: {} } }),
    execute: async (name) => {
      assert.equal(name, "wps_read_image");
      win.WpsAiToolImages.queue({ dataUrl: "data:image/png;base64,QUFBQQ==", label: "第 1 张内嵌图片" });
      return { ok: true, value: { count: 1 } };
    },
    serializeResult: (result) => JSON.stringify(result)
  };
  vm.createContext(sandbox);
  for (const f of ["js/providers/tool-images.js", "js/providers/openai.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", f), "utf8"), sandbox, { filename: f });
  }
  return { sandbox, win, bodies };
}

test("OpenAI 兼容：工具读到的图片在下一轮请求中变成 user 消息里的 image_url", async () => {
  const { win, bodies } = loadSandbox();
  const provider = win.__factory({
    id: "gw", type: "openai", label: "GW",
    baseUrl: "https://gw.example.com/v1", apiKey: "k", useProxy: false
  });
  await provider.runWithTools({
    model: "gpt-4o",
    messages: [{ role: "user", content: "看一下文档第 1 张图" }],
    tools: [{ name: "wps_read_image" }],
    maxIterations: 3,
    onEvent: () => {}
  });

  const streamed = bodies.filter((b) => b.stream);
  assert.ok(streamed.length >= 2, "工具调用后应再请求一轮");
  const second = streamed[1];
  const imageMsg = (second.messages || []).find(
    (m) => m.role === "user" && Array.isArray(m.content) && m.content.some((p) => p.type === "image_url")
  );
  assert.ok(imageMsg, "下一轮请求应包含带图片的 user 消息");
  const imagePart = imageMsg.content.find((p) => p.type === "image_url");
  assert.equal(imagePart.image_url.url, "data:image/png;base64,QUFBQQ==");
  assert.match(imageMsg.content[0].text, /第 1 张内嵌图片/);
  assert.equal(win.WpsAiToolImages.pendingCount(), 0, "取走后队列应清空");
});

// 其余 provider 的注入点用源码守卫（各协议的 SSE 解析差异大，跑完整流的成本高于收益）。
test("Anthropic / Gemini / Codex / Responses 都接入了图片队列", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "js", "providers", f), "utf8");
  const anthropic = read("anthropic.js");
  assert.match(anthropic, /WpsAiToolImages\?\.drain\?\.\(\)/);
  assert.match(anthropic, /normalizeAnthropicContent\(msg\.content\)/);

  const gemini = read("gemini.js");
  assert.match(gemini, /WpsAiToolImages\?\.drain\?\.\(\)/);
  assert.match(gemini, /responseParts\.push\(\.\.\.contentToParts\(msg\.content\)\)/);

  for (const f of ["codex.js", "openai-responses.js"]) {
    const src = read(f);
    assert.match(src, /WpsAiToolImages\?\.drain\?\.\(\)/);
    assert.match(src, /buildResponsesMessage\(toolImages\)/);
  }
});
