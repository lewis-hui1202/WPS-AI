const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadWriterTools(options = {}) {
  const tools = new Map();
  const sandbox = {
    window: {},
    console,
    setTimeout,
    clearTimeout
  };
  const win = sandbox.window;
  win.window = win;
  win.WpsAiToolRegistry = {
    registerTool(def) { tools.set(def.name, def); }
  };
  win.WpsAiRuntime = { proxyBase: () => "http://127.0.0.1:3890" };
  win.WpsAiDocument = {
    getApplication: async () => ({ ActiveDocument: { fake: true } })
  };
  win.WpsAiHostWriter = options.hostWriter;
  win.WpsAiToolImages = options.toolImages;
  win.WpsAiPreserveObjects = options.preserveObjects;
  sandbox.fetch = options.fetch;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "tools", "writer.js"), "utf8"), sandbox, {
    filename: "writer-tools.js"
  });
  return { tools, sandbox };
}

function makeToolImages(overrides = {}) {
  const pending = [];
  const api = {
    MAX_PER_BATCH: 3,
    queue(image) {
      if (pending.length >= 3) return false;
      pending.push(image);
      return true;
    },
    pendingCount: () => pending.length,
    supportsImageInput: () => true,
    activeChatModel: () => ({ providerId: "openai", modelId: "gpt-4o" }),
    _pending: pending,
    ...overrides
  };
  return api;
}

function fakeHost(overrides = {}) {
  const saved = [];
  return {
    saved,
    listDocumentImages: async () => ({
      total: 2,
      offset: 0,
      count: 2,
      truncated: false,
      nextOffset: null,
      images: [
        { index: 1, kind: "inline", alt: "架构图", caption: "图 1 架构", inSelection: false },
        { index: 2, kind: "floating", alt: "", caption: "图 2 流程", inSelection: true }
      ]
    }),
    exportDocumentImage: async (index, filePath) => {
      saved.push({ index, filePath });
      return {
        index,
        kind: index === 1 ? "inline" : "floating",
        start: index * 10,
        end: index * 10 + 1,
        width: 300,
        height: 200,
        alt: index === 1 ? "架构图" : "",
        title: "",
        paragraphIndex: index,
        paragraphText: "正文",
        caption: index === 1 ? "图 1 架构" : "图 2 流程"
      };
    },
    ...overrides
  };
}

function okFetch(calls) {
  return async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url.endsWith("/doc-image-target")) {
      return { ok: true, json: async () => ({ path: `/tmp/render/doc-images/${body.ext || "png"}-${calls.length}.png` }) };
    }
    if (url.endsWith("/doc-image-read")) {
      return { ok: true, json: async () => ({ base64: "QUFBQQ==", mediaType: "image/png", size: 4 }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  };
}

test("wps_list_images：返回分页清单并支持只取选区", async () => {
  const host = fakeHost();
  const { tools } = loadWriterTools({ hostWriter: host, toolImages: makeToolImages(), fetch: async () => ({}) });
  const def = tools.get("wps_list_images");
  assert.ok(def, "应注册 wps_list_images");
  const all = await def.handler({});
  assert.equal(all.total, 2);
  assert.equal(all.count, 2);
  const selected = await def.handler({ onlyInSelection: true });
  assert.equal(selected.count, 1);
  assert.equal(selected.images[0].index, 2);
});

test("wps_read_image：导出 → 读回 → 入队，结果不含 base64", async () => {
  const calls = [];
  const images = makeToolImages();
  const host = fakeHost();
  const { tools } = loadWriterTools({ hostWriter: host, toolImages: images, fetch: okFetch(calls) });
  const def = tools.get("wps_read_image");
  assert.ok(def, "应注册 wps_read_image");
  const result = await def.handler({ index: 1 });
  assert.equal(result.count, 1);
  assert.equal(result.images[0].index, 1);
  assert.equal(JSON.stringify(result).includes("QUFBQQ=="), false, "工具结果不能内联 base64");
  assert.equal(images._pending.length, 1);
  assert.match(images._pending[0].dataUrl, /^data:image\/png;base64,QUFBQQ==$/);
  assert.match(images._pending[0].label, /图 1 架构/);
  assert.equal(calls.filter((c) => c.url.endsWith("/doc-image-target")).length, 1);
  assert.equal(calls.filter((c) => c.url.endsWith("/doc-image-read")).length, 1);
});

test("wps_read_image：indexes 去重且一次最多 3 张", async () => {
  const calls = [];
  const images = makeToolImages();
  const { tools } = loadWriterTools({ hostWriter: fakeHost(), toolImages: images, fetch: okFetch(calls) });
  const def = tools.get("wps_read_image");
  await assert.rejects(() => def.handler({ indexes: [1, 1, 2, 3, 4] }), /最多读取 3 张/);
  const result = await def.handler({ index: 1, indexes: [1, 2] });
  assert.equal(result.count, 2);
  assert.equal(images._pending.length, 2);
});

test("wps_read_image：index 越界、没有图片、非多模态模型都给出明确错误", async () => {
  const calls = [];
  const { tools } = loadWriterTools({ hostWriter: fakeHost(), toolImages: makeToolImages(), fetch: okFetch(calls) });
  const def = tools.get("wps_read_image");
  await assert.rejects(() => def.handler({ index: 9 }), /越界.*共 2 张/);

  const emptyHost = fakeHost({
    listDocumentImages: async () => ({ total: 0, images: [], count: 0, truncated: false, nextOffset: null })
  });
  const empty = loadWriterTools({ hostWriter: emptyHost, toolImages: makeToolImages(), fetch: okFetch(calls) });
  await assert.rejects(() => empty.tools.get("wps_read_image").handler({ index: 1 }), /没有可读取的图片/);

  const noVision = loadWriterTools({
    hostWriter: fakeHost(),
    toolImages: makeToolImages({ supportsImageInput: () => false }),
    fetch: okFetch(calls)
  });
  await assert.rejects(() => noVision.tools.get("wps_read_image").handler({ index: 1 }), /不支持图像输入/);
});

test("wps_read_image：本轮累计超过 3 张时拒绝继续", async () => {
  const images = makeToolImages();
  images._pending.push({}, {}, {});
  const { tools } = loadWriterTools({ hostWriter: fakeHost(), toolImages: images, fetch: okFetch([]) });
  await assert.rejects(() => tools.get("wps_read_image").handler({ index: 1 }), /达到 3 张上限/);
});

test("wps_read_image / wps_list_images 属于只读工具（不进改动记录/不触发存盘拦截）", () => {
  const sandbox = { window: {}, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "history.js"), "utf8"), sandbox);
  const H = sandbox.window.WpsAiHistory;
  assert.equal(H.isMutatingTool("wps_read_image"), false);
  assert.equal(H.isMutatingTool("wps_list_images"), false);
});
