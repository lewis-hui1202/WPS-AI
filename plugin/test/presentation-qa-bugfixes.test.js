const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadPresentationTools(pres) {
  const registered = new Map();
  const app = { ActivePresentation: pres, ActiveWindow: { View: { Slide: pres.Slides?.Item?.(1) } } };
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Error,
    RegExp,
    JSON,
    window: null,
    WpsAiToolRegistry: {
      registerTool(def) { registered.set(def.name, def); }
    },
    WpsAiHostPresentation: {
      _internal: {
        getApp: async () => app,
        getActivePresentation: async () => pres
      }
    },
    WpsAiImageAssets: {
      ensureLocalImagePath: async (p) => p
    },
    WpsAiI18n: { t: (s) => s }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(__dirname, "../js/tools/presentation.js"), "utf8");
  vm.runInContext(code, ctx, { filename: "tools/presentation.js" });
  return registered;
}

test("wpp_add_slide 无正文占位符时自动用 AddTextbox 兜底并回读确认", async () => {
  const shapes = [];
  const makeShape = (id, name, phType) => ({
    Id: id,
    Name: name,
    HasTextFrame: true,
    PlaceholderFormat: { Type: phType },
    TextFrame: { TextRange: { Text: "" } }
  });
  const titleSh = makeShape(1, "Title 1", 1);
  shapes.push(titleSh);
  const slideObj = {
    SlideIndex: 2,
    Shapes: {
      get Count() { return shapes.length; },
      Item(i) { return shapes[i - 1]; },
      AddTextbox() {
        const tb = makeShape(shapes.length + 1, `TextBox ${shapes.length + 1}`, undefined);
        shapes.push(tb);
        return tb;
      }
    }
  };
  const pres = {
    PageSetup: { SlideWidth: 960, SlideHeight: 540 },
    Slides: {
      Count: 1,
      Item() { return slideObj; },
      Add() { return slideObj; }
    }
  };
  const tools = loadPresentationTools(pres);
  const res = await tools.get("wpp_add_slide").handler({
    layout: "titleOnly",
    title: "第二页标题",
    body: "新增内容"
  });
  assert.equal(res.titleFilled, true);
  assert.equal(res.bodyFilled, true);
  assert.equal(res.bodyFallbackTextbox, true);
  assert.equal(shapes[0].TextFrame.TextRange.Text, "第二页标题");
  assert.equal(shapes[1].TextFrame.TextRange.Text, "新增内容");
});

test("wpp_add_picture 支持布尔参数兜底，且未新增形状时报错不再假成功", async () => {
  const shapes = [];
  const slideOk = {
    SlideIndex: 1,
    Shapes: {
      get Count() { return shapes.length; },
      Item(i) { return shapes[i - 1]; },
      AddPicture(_filePath, linkToFile, saveWithDoc) {
        // 模拟 macOS WPP 只接受 boolean false/true 重载
        if (typeof linkToFile !== "boolean" || typeof saveWithDoc !== "boolean") return null;
        const pic = { Name: "Pic 1" };
        shapes.push(pic);
        return pic;
      }
    }
  };
  const presOk = { Slides: { Count: 1, Item: () => slideOk } };
  const okTools = loadPresentationTools(presOk);
  const res = await okTools.get("wpp_add_picture").handler({
    slide: 1,
    fileName: "/tmp/test.png",
    left: 50,
    top: 60
  });
  assert.equal(res.shapeIndex, 1);

  const slideBroken = {
    SlideIndex: 1,
    Shapes: {
      Count: 0,
      AddPicture() { return null; }
    }
  };
  const presBroken = { Slides: { Count: 1, Item: () => slideBroken } };
  const brokenTools = loadPresentationTools(presBroken);
  await assert.rejects(
    () => brokenTools.get("wpp_add_picture").handler({ slide: 1, fileName: "/tmp/bad.png" }),
    /WPS 未新增图片形状/
  );
});
