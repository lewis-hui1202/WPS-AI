const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadHost(app) {
  global.window = {};
  global.window.WpsAiAddon = { getApplication: async () => app };
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, "..", "js", "hosts", "writer.js"), "utf8"), {
    filename: "writer.js"
  });
  return global.window.WpsAiHostWriter;
}

function collection(items) {
  return {
    Count: items.length,
    Item(index) { return items[index - 1] || null; }
  };
}

function fakeParagraph(text, nextText) {
  return {
    Range: { Text: text },
    Next: () => ({ Range: { Text: nextText } })
  };
}

function fakeRange(start, end, para) {
  return {
    Start: start,
    End: end,
    Paragraphs: { Item: () => para || fakeParagraph("", "") },
    Information(n) { return n === 3 ? 2 : 0; }
  };
}

function makeDoc(images) {
  return {
    InlineShapes: collection(images.inline || []),
    Shapes: collection(images.floating || []),
    Range() { return { Paragraphs: { Count: 1 } }; }
  };
}

function inlineImage(start, opts = {}) {
  const para = fakeParagraph(opts.text || "", opts.nextText || "");
  const shape = {
    Type: 3,
    Width: 300,
    Height: 200,
    AlternativeText: opts.alt || "",
    Title: opts.title || "",
    Range: fakeRange(start, start + 1, para),
    SaveAsPicture(filePath) {
      shape.savedTo = filePath;
    }
  };
  return shape;
}

function floatingImage(anchor, opts = {}) {
  const para = fakeParagraph(opts.text || "", opts.nextText || "");
  const shape = {
    Type: 13,
    Width: 400,
    Height: 300,
    AlternativeText: opts.alt || "",
    Title: opts.title || "",
    Anchor: fakeRange(anchor, anchor + 1, para),
    SaveAsPicture(filePath) {
      shape.savedTo = filePath;
    }
  };
  return shape;
}

test("listDocumentImages：内嵌 + 浮动按文档位置排序，带段落/图注/选区信息", async () => {
  const inline1 = inlineImage(10, { text: "正文一段", nextText: "图 1 系统架构" });
  const floating1 = floatingImage(40, { text: "正文二段", nextText: "" });
  const inline2 = inlineImage(80, { alt: "流程图", text: "流程说明", nextText: "图 2 流程" });
  const app = {
    ActiveDocument: makeDoc({ inline: [inline1, inline2], floating: [floating1] }),
    Selection: { Range: { Start: 30, End: 90 } }
  };
  const host = loadHost(app);
  const result = await host.listDocumentImages({ offset: 0, limit: 10 });
  assert.equal(result.total, 3);
  assert.equal(result.count, 3);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.images.map((img) => img.index), [1, 2, 3]);
  assert.deepEqual(result.images.map((img) => img.kind), ["inline", "floating", "inline"]);
  assert.equal(result.images[0].width, 300);
  assert.equal(result.images[0].caption, "图 1 系统架构");
  assert.equal(result.images[0].inSelection, false);
  assert.equal(result.images[1].inSelection, true);
  assert.equal(result.images[2].inSelection, true);
  assert.equal(result.images[2].alt, "流程图");
  assert.equal(result.images[0].page, 2);
});

test("listDocumentImages：offset/limit 分页返回 truncated 与 nextOffset", async () => {
  const app = {
    ActiveDocument: makeDoc({
      inline: [inlineImage(10), inlineImage(20), inlineImage(30)]
    }),
    Selection: { Range: { Start: 0, End: 0 } }
  };
  const host = loadHost(app);
  const page1 = await host.listDocumentImages({ offset: 0, limit: 2 });
  assert.equal(page1.total, 3);
  assert.equal(page1.count, 2);
  assert.equal(page1.truncated, true);
  assert.equal(page1.nextOffset, 2);
  const page2 = await host.listDocumentImages({ offset: 2, limit: 2 });
  assert.equal(page2.count, 1);
  assert.equal(page2.truncated, false);
  assert.equal(page2.nextOffset, null);
  assert.equal(page2.images[0].index, 3);
});

test("listDocumentImages：非图片形状（文本框/线条）不计入", async () => {
  const textbox = { Type: 17, Width: 100, Height: 100, Anchor: fakeRange(0, 1) };
  const line = { Type: 9, Width: 100, Height: 100, Anchor: fakeRange(5, 6) };
  const app = {
    ActiveDocument: makeDoc({ inline: [], floating: [textbox, line] }),
    Selection: { Range: { Start: 0, End: 0 } }
  };
  const host = loadHost(app);
  const result = await host.listDocumentImages({ offset: 0, limit: 10 });
  assert.equal(result.total, 0);
  assert.deepEqual(result.images, []);
});

test("exportDocumentImage：调用 SaveAsPicture 并返回元数据", async () => {
  const img = inlineImage(10, { alt: "架构图", text: "正文", nextText: "图 1 架构" });
  const app = {
    ActiveDocument: makeDoc({ inline: [img] }),
    Selection: { Range: { Start: 0, End: 0 } }
  };
  const host = loadHost(app);
  const meta = await host.exportDocumentImage(1, "/tmp/lingxi/doc-images/a.png");
  assert.equal(meta.index, 1);
  assert.equal(meta.kind, "inline");
  assert.equal(meta.alt, "架构图");
  assert.equal(meta.caption, "图 1 架构");
  assert.equal(img.savedTo, "/tmp/lingxi/doc-images/a.png");
});

test("exportDocumentImage：index 越界给出可行动错误", async () => {
  const app = {
    ActiveDocument: makeDoc({ inline: [inlineImage(10)] }),
    Selection: { Range: { Start: 0, End: 0 } }
  };
  const host = loadHost(app);
  await assert.rejects(
    () => host.exportDocumentImage(2, "/tmp/a.png"),
    /越界.*共 1 张/
  );
});

test("exportDocumentImage：WPS 版本不支持 SaveAsPicture 时明确报错", async () => {
  const img = inlineImage(10);
  delete img.SaveAsPicture;
  const app = {
    ActiveDocument: makeDoc({ inline: [img] }),
    Selection: { Range: { Start: 0, End: 0 } }
  };
  const host = loadHost(app);
  await assert.rejects(
    () => host.exportDocumentImage(1, "/tmp/a.png"),
    /SaveAsPicture 不可用/
  );
});
