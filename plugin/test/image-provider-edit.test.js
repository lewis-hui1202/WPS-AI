const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadImageClient({ imageConfig, fetchImpl, extraWindow }) {
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "providers", "image.js"), "utf8");
  const window = Object.assign({
    WpsAiRuntime: {
      proxyBase: () => "http://127.0.0.1:3890",
      forwardPrefix: () => "http://127.0.0.1:3890/forward/"
    },
    WpsAiProviderRegistry: {
      getImageConfig: () => imageConfig
    }
  }, extraWindow || {});
  const factory = vm.runInThisContext(
    "(function(window, fetch, console, setInterval, clearInterval, DOMException){ " + code + "\n return window.WpsAiImage; })"
  );
  return factory(window, fetchImpl, console, setInterval, clearInterval, DOMException);
}

test("editImage: toapis 渠道走上传图片 + generations 编辑任务", async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (String(url).endsWith("/toapis-upload-image")) {
      const body = JSON.parse(opts.body);
      assert.equal(body.baseUrl, "https://toapis.com/v1");
      assert.equal(body.apiKey, "tok");
      assert.equal(body.imageMime, "image/png");
      assert.equal(body.imageBase64, "aGVsbG8=");
      return { ok: true, json: async () => ({ success: true, data: { url: "https://files.toapis.com/u/input.png" } }) };
    }
    if (String(url) === "https://toapis.com/v1/images/generations") {
      const body = JSON.parse(opts.body);
      assert.deepEqual(body.image_urls, ["https://files.toapis.com/u/input.png"]);
      assert.equal(body.model, "gpt-image-2");
      assert.equal(body.prompt, "移除背景");
      assert.equal(body.size, "auto");
      assert.equal(body.quality, "medium");
      assert.equal(body.output_format, "png");
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          result: { data: [{ url: "https://files.toapis.com/u/out.png" }] }
        })
      };
    }
    throw new Error("unexpected fetch " + url);
  };

  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "toapis",
      baseUrl: "https://toapis.com/v1",
      apiKey: "tok",
      model: "gpt-image-2",
      defaultSize: "1:1",
      defaultResolution: "1K",
      useProxy: false
    },
    fetchImpl
  });

  const result = await image.editImage({
    imageDataUrl: "data:image/png;base64,aGVsbG8=",
    prompt: "移除背景",
    background: "transparent"
  });

  assert.deepEqual(result, [{ url: "https://files.toapis.com/u/out.png", b64: null, revisedPrompt: null }]);
  assert.equal(calls.length, 2);
});

test("editImage: toapis 局部重绘上传 mask 并传 mask_url", async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (String(url).endsWith("/toapis-upload-image")) {
      const body = JSON.parse(opts.body);
      const isMask = body.imageBase64 === "bWFzaw==";
      return {
        ok: true,
        json: async () => ({
          success: true,
          data: {
            url: isMask
              ? "https://files.toapis.com/u/mask.png"
              : "https://files.toapis.com/u/input.png"
          }
        })
      };
    }
    if (String(url) === "https://toapis.com/v1/images/generations") {
      const body = JSON.parse(opts.body);
      assert.deepEqual(body.image_urls, ["https://files.toapis.com/u/input.png"]);
      assert.equal(body.mask_url, "https://files.toapis.com/u/mask.png");
      assert.equal(body.quality, "medium");
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          result: { data: [{ url: "https://files.toapis.com/u/out.png" }] }
        })
      };
    }
    throw new Error("unexpected fetch " + url);
  };

  const image = loadImageClient({
    imageConfig: {
      enabled: true,
      type: "toapis",
      baseUrl: "https://toapis.com/v1",
      apiKey: "tok",
      model: "gpt-image-2",
      useProxy: false
    },
    fetchImpl
  });

  const result = await image.editImage({
    imageDataUrl: "data:image/png;base64,aW1hZ2U=",
    maskDataUrl: "data:image/png;base64,bWFzaw==",
    prompt: "重绘涂抹区域"
  });

  assert.deepEqual(result, [{ url: "https://files.toapis.com/u/out.png", b64: null, revisedPrompt: null }]);
  assert.equal(calls.length, 3);
});

function codexOAuthConfig() {
  return { enabled: true, type: "codex-oauth", baseUrl: "", apiKey: "", model: "gpt-5.1-codex" };
}

function codexExtraWindow(events) {
  return {
    WpsAiCodexAuthHeaders: async () => ({ Authorization: "Bearer codex-token", "Content-Type": "application/json" }),
    WpsAiSse: {
      readSse: async (response, onEvent) => {
        (events || []).forEach((payload) => onEvent("response.output_item.done", payload));
      }
    }
  };
}

test("editImage: codex-oauth 走 /codex/responses 的 image_generation + input_image 编辑", async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (String(url) === "http://127.0.0.1:3890/codex/responses") {
      const body = JSON.parse(opts.body);
      assert.equal(body.model, "gpt-5.1-codex");
      assert.equal(body.stream, true);
      assert.equal(body.input[0].content[1].type, "input_image");
      assert.equal(body.input[0].content[1].image_url, "data:image/png;base64,aGVsbG8=");
      assert.equal(body.tools[0].type, "image_generation");
      assert.equal(body.tools[0].background, "transparent");
      assert.match(body.input[0].content[0].text, /透明背景/);
      return { ok: true, status: 200 };
    }
    if (String(url) === "http://127.0.0.1:3890/upload-image") {
      const body = JSON.parse(opts.body);
      assert.match(body.dataUrl, /^data:image\/png;base64,/);
      return { ok: true, json: async () => ({ path: "C:/tmp/edited.png" }) };
    }
    throw new Error("unexpected fetch " + url);
  };

  const image = loadImageClient({
    imageConfig: codexOAuthConfig(),
    fetchImpl,
    extraWindow: codexExtraWindow([{ item: { id: "ig_1", type: "image_generation_call", result: "aGVsbG8=" } }])
  });

  const result = await image.editImage({
    imageDataUrl: "data:image/png;base64,aGVsbG8=",
    prompt: "移除背景",
    background: "transparent"
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].url, "C:/tmp/edited.png");
  assert.equal(calls.length, 2);
  assert.match(calls[0].opts.headers.Authorization, /^Bearer codex-token/);
});

test("editImage: codex-oauth 渠道不支持 background=transparent 时降级重试并标记", async () => {
  const bodies = [];
  const fetchImpl = async (url, opts = {}) => {
    if (String(url) === "http://127.0.0.1:3890/codex/responses") {
      const body = JSON.parse(opts.body);
      bodies.push(body);
      if (bodies.length === 1) {
        assert.equal(body.tools[0].background, "transparent");
        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ error: { message: "transparent background is not supported for this model" } })
        };
      }
      assert.equal(body.tools[0].background, undefined);
      return { ok: true, status: 200 };
    }
    if (String(url) === "http://127.0.0.1:3890/upload-image") {
      return { ok: true, json: async () => ({ path: "C:/tmp/edited.png" }) };
    }
    throw new Error("unexpected fetch " + url);
  };

  const image = loadImageClient({
    imageConfig: codexOAuthConfig(),
    fetchImpl,
    extraWindow: codexExtraWindow([{ item: { id: "ig_1", type: "image_generation_call", result: "aGVsbG8=" } }])
  });

  const result = await image.editImage({
    imageDataUrl: "data:image/png;base64,aGVsbG8=",
    background: "transparent"
  });

  assert.equal(bodies.length, 2);
  assert.equal(result[0].transparentUnsupported, true);
});

test("editImage: codex-oauth 不支持 mask 时直接报错，不发起请求", async () => {
  let called = 0;
  const image = loadImageClient({
    imageConfig: codexOAuthConfig(),
    fetchImpl: async () => { called += 1; throw new Error("should not fetch"); },
    extraWindow: codexExtraWindow([])
  });
  await assert.rejects(
    () => image.editImage({
      imageDataUrl: "data:image/png;base64,aGVsbG8=",
      maskDataUrl: "data:image/png;base64,bWFzaw==",
      prompt: "重绘"
    }),
    /不支持 mask/
  );
  assert.equal(called, 0);
});

test("editImage: codex-oauth 未返回图片时报错", async () => {
  const image = loadImageClient({
    imageConfig: codexOAuthConfig(),
    fetchImpl: async () => ({ ok: true, status: 200 }),
    extraWindow: codexExtraWindow([])
  });
  await assert.rejects(
    () => image.editImage({ imageDataUrl: "data:image/png;base64,aGVsbG8=", prompt: "改图" }),
    /未返回编辑后的图片/
  );
});
