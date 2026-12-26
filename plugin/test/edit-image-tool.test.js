const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadEditTool(opts = {}) {
  const registered = {};
  const added = [];
  const state = {
    editCalls: [],
    cutoutCalls: [],
    saved: [],
    remoteFetches: []
  };
  const sandbox = {
    window: {},
    console,
    JSON,
    String,
    Array,
    Object,
    Set,
    Map,
    Number,
    Math,
    Date,
    Promise,
    URL,
    DOMException,
    fetch: async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (String(url).endsWith("/load-local-file")) {
        state.remoteFetches.push({ url: String(url), body });
        return { ok: true, json: async () => ({ base64: "aW1n", mediaType: "image/png" }) };
      }
      if (String(url).endsWith("/fetch-remote-image")) {
        state.remoteFetches.push({ url: String(url), body });
        return { ok: true, json: async () => ({ dataUrl: "data:image/png;base64,cmVtb3Rl" }) };
      }
      if (String(url).endsWith("/upload-image")) {
        return { ok: true, json: async () => ({ path: "C:/uploaded.png" }) };
      }
      throw new Error("unexpected fetch " + url);
    }
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.WpsAiRuntime = { proxyBase: () => "http://127.0.0.1:3890" };
  sandbox.WpsAiToolRegistry = {
    registerTool(def) { registered[def.name] = def; },
    get(name) { return registered[name] || null; },
    async execute(name, args, ctx) { return registered[name].handler(args, ctx); }
  };
  sandbox.WpsAiProviderRegistry = {
    loadSettings: () => ({ currentProject: "项目A" }),
    getImageConfig: () => ({ type: "codex-oauth", model: "gpt-5.1-codex" })
  };
  sandbox.WpsAiImage = {
    editImage: async (args) => {
      state.editCalls.push(args);
      if (opts.editImpl) return opts.editImpl(args, state);
      return [{ url: "C:/ai-edited.png" }];
    }
  };
  sandbox.WpsAiLocalMatting = opts.matting === false ? undefined : {
    isSupported: () => true,
    cutout: async (dataUrl) => {
      state.cutoutCalls.push(dataUrl);
      if (opts.mattingImpl) return opts.mattingImpl(dataUrl, state);
      return "data:image/png;base64,Y3V0b3V0";
    }
  };
  sandbox.WpsAiImageAssets = {
    ensureLocalImagePath: async (input) => {
      state.saved.push(input);
      return "C:/saved-" + state.saved.length + ".png";
    }
  };
  sandbox.WpsAiMaterialLibrary = {
    addMany(items, meta) {
      items.forEach((item) => added.push(Object.assign({}, meta, item)));
      return added.map((item, index) => Object.assign({ id: "m-" + index }, item));
    }
  };
  sandbox.WpsAiMaterialTagger = { tagImage: async () => ["标签"] };
  sandbox.WpsAiImageUI = { start() {}, update() {}, done() {}, fail() {} };
  const code = fs.readFileSync(path.join(__dirname, "../js/tools/image.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "tools/image.js" });
  return { tool: registered.edit_image, state, added, registered };
}

test("edit_image: 纯去背景优先本地离线抠图并入库", async () => {
  const { tool, state, added } = loadEditTool();
  const out = await tool.handler({ image: "C:/in.png", background: "transparent" }, {});
  assert.strictEqual(out.url, "C:/saved-1.png");
  assert.strictEqual(out.mode, "local-cutout");
  assert.strictEqual(out.transparent, true);
  assert.strictEqual(out.note, undefined);
  assert.strictEqual(state.cutoutCalls.length, 1);
  assert.strictEqual(state.cutoutCalls[0], "data:image/png;base64,aW1n");
  assert.strictEqual(state.editCalls.length, 0);
  assert.strictEqual(added[0].source, "cutout");
  assert.strictEqual(added[0].url, "C:/saved-1.png");
});

test("edit_image: 本地抠图失败时回退 AI 编辑，并把去背景请求传给 editImage", async () => {
  const { tool, state, added } = loadEditTool({
    mattingImpl: async () => { throw new Error("model missing"); }
  });
  const out = await tool.handler({ image: "C:/in.png", prompt: "去掉背景" }, {});
  assert.strictEqual(out.mode, "ai-edit");
  assert.strictEqual(out.transparent, true);
  assert.strictEqual(out.url, "C:/ai-edited.png");
  assert.strictEqual(state.editCalls.length, 1);
  assert.strictEqual(state.editCalls[0].background, "transparent");
  assert.match(state.editCalls[0].prompt, /去掉背景/);
  assert.strictEqual(added[0].source, "edit");
});

test("edit_image: 渠道不支持透明底时用本地抠图二次透明化", async () => {
  const { tool, state } = loadEditTool({
    mattingImpl: async (dataUrl) => {
      if (state.cutoutCalls.length === 1) throw new Error("first local cutout failed");
      return "data:image/png;base64,ZmluYWw=";
    },
    editImpl: async () => [{ url: "C:/ai-edited.png", transparentUnsupported: true }]
  });
  const out = await tool.handler({ image: "C:/in.png", background: "transparent" }, {});
  assert.strictEqual(out.transparent, true);
  assert.strictEqual(out.mode, "ai-edit");
  assert.strictEqual(out.url, "C:/saved-1.png");
  assert.strictEqual(state.cutoutCalls.length, 2);
  // 第二次抠图输入是 AI 编辑结果（本地路径读成 dataURL）
  assert.strictEqual(state.cutoutCalls[1], "data:image/png;base64,aW1n");
});

test("edit_image: 带 prompt 与 mask 的局部重绘不走去背景分支，远程图经代理读取", async () => {
  const { tool, state, added } = loadEditTool();
  const out = await tool.handler({
    image: "https://example.com/in.png",
    mask: "data:image/png;base64,bWFzaw==",
    prompt: "把背景换成浅灰纯色"
  }, {});
  assert.strictEqual(out.mode, "ai-edit");
  assert.strictEqual(out.transparent, undefined);
  assert.strictEqual(state.cutoutCalls.length, 0);
  assert.strictEqual(state.editCalls.length, 1);
  assert.strictEqual(state.editCalls[0].imageDataUrl, "data:image/png;base64,cmVtb3Rl");
  assert.strictEqual(state.editCalls[0].maskDataUrl, "data:image/png;base64,bWFzaw==");
  assert.strictEqual(state.editCalls[0].background, undefined);
  assert.strictEqual(added[0].source, "edit");
});

test("edit_image: 缺少图片参数时报错", async () => {
  const { tool } = loadEditTool();
  await assert.rejects(() => tool.handler({ image: "  " }, {}), /缺少图片/);
});
