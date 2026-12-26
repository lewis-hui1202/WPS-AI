const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadWriterContext(doc, appExtras = {}) {
  const registered = new Map();
  const app = {
    ActiveDocument: doc,
    ActiveWindow: { ActivePane: { View: { SeekView: 0 } } },
    Selection: doc._selection || {
      StoryType: 1,
      Range: { Start: 0, End: 0, Text: "", StoryType: 1, Duplicate: { Start: 0, End: 0, Collapse() {} } },
      TypeText(t) { this._typed = (this._typed || "") + t; },
      Collapse() {}
    },
    ...appExtras
  };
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
    wps: { Application: app, WpsApplication: () => app },
    WpsAiAddon: { getApplication: async () => app },
    WpsAiDocument: { getApplication: async () => app },
    WpsAiRuntime: { getApplication: async () => app },
    WpsAiToolRegistry: {
      registerTool(def) { registered.set(def.name, def); }
    },
    WpsAiI18n: { t: (s) => s }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const rel of ["../js/hosts/writer.js", "../js/tools/writer.js"]) {
    const code = fs.readFileSync(path.join(__dirname, rel), "utf8");
    vm.runInContext(code, ctx, { filename: rel });
  }
  Object.assign(ctx.WpsAiDocument, {
    replaceParagraph: (...args) => ctx.WpsAiHostWriter.replaceParagraph(...args)
  });
  return { ctx, app, tools: registered, host: ctx.WpsAiHostWriter };
}

test("listStyles 支持时间预算截断，避免样式过多导致 60s 超时", async () => {
  let now = 1000;
  const styles = {
    Count: 300,
    Item(i) {
      now += 200;
      return { NameLocal: `样式${i}`, Type: 1, BuiltIn: false, InUse: true };
    }
  };
  const doc = { Styles: styles };
  const { ctx, host } = loadWriterContext(doc);
  ctx.Date = { now: () => now };

  const res = await host.listStyles(200, { maxDurationMs: 1000 });
  assert.equal(res.truncated, true);
  assert.equal(res.total, 300);
  assert.ok(res.count < 200, `应在时间预算内提前截断，实际 count=${res.count}`);
  assert.ok(res.count > 0);
});

test("sampleDocumentFormatting 支持时间预算截断并返回准确 nextOffset", async () => {
  let now = 1000;
  const total = 100;
  const paragraphs = {
    Count: total,
    Item(i) {
      now += 300;
      return {
        Style: { NameLocal: "正文" },
        Range: {
          Start: (i - 1) * 10,
          End: i * 10,
          Font: { Name: "宋体", Size: 12, Bold: 0, Italic: 0, Color: 0 }
        },
        Format: { Alignment: 0, LineSpacingRule: 0, LineSpacing: 12, SpaceBefore: 0, SpaceAfter: 0, FirstLineIndent: 0 }
      };
    }
  };
  const doc = { Content: { Paragraphs: paragraphs }, Paragraphs: paragraphs };
  const { ctx, host } = loadWriterContext(doc);
  ctx.Date = { now: () => now };

  const res = await host.sampleDocumentFormatting({ scope: "document", mode: "page", offset: 0, maxParagraphs: 50, maxDurationMs: 1000 });
  assert.equal(res.truncated, true);
  assert.ok(res.sampledParagraphs < 50 && res.sampledParagraphs > 0);
  assert.equal(res.nextOffset, res.sampledParagraphs);
});

test("setHeaderFooter 写页眉失败时不再假成功，SeekView 兜底成功并恢复主视图", async () => {
  const brokenRange = {
    get Text() { return ""; },
    set Text(_v) {},
    Delete() {},
    InsertAfter() {},
    InsertBefore() {}
  };
  const brokenDoc = {
    Sections: { Count: 1, Item: () => ({ Headers: { Item: () => ({ Range: brokenRange }) }, Footers: { Item: () => ({ Range: brokenRange }) } }) }
  };
  const { host: brokenHost, app: brokenApp } = loadWriterContext(brokenDoc);
  await assert.rejects(
    () => brokenHost.setHeaderFooter({ target: "header", text: "年度报告" }),
    /设置页眉后未能确认文本写入文档/
  );
  assert.equal(brokenApp.ActiveWindow.ActivePane.View.SeekView, 0);

  let headerText = "";
  const seekViewRange = {
    get Text() { return headerText; },
    set Text(_v) {},
    Delete() {},
    InsertAfter() {},
    InsertBefore() {}
  };
  const fallbackDoc = {
    Sections: { Count: 1, Item: () => ({ Headers: { Item: () => ({ Range: seekViewRange }) }, Footers: { Item: () => ({ Range: seekViewRange }) } }) }
  };
  const { host: fallbackHost, app: fallbackApp } = loadWriterContext(fallbackDoc, {
    Selection: {
      StoryType: 1,
      WholeStory() {},
      Delete() { headerText = ""; },
      TypeText(t) { headerText += t; }
    }
  });
  const okRes = await fallbackHost.setHeaderFooter({ target: "header", text: "年度报告" });
  assert.equal(okRes.applied, true);
  assert.equal(headerText, "年度报告");
  assert.equal(fallbackApp.ActiveWindow.ActivePane.View.SeekView, 0);
});

test("insertFootnote 传 undefined 占位且补写文本，失败不假成功并恢复正文视图", async () => {
  const addCalls = [];
  let noteText = "";
  let appRef = null;
  const footnotes = {
    _items: [],
    get Count() { return this._items.length; },
    Item(i) { return this._items[i - 1]; },
    Add(range, ref, text) {
      addCalls.push([range, ref, text]);
      const note = {
        Range: {
          get Text() { return noteText; },
          set Text(v) { noteText = v; }
        }
      };
      this._items.push(note);
      appRef.ActiveWindow.ActivePane.View.SeekView = 7;
      return note;
    }
  };
  const doc = {
    Footnotes: footnotes,
    Content: { End: 20, Start: 0 },
    Range(s, e) { return { Start: s, End: e, StoryType: 1, Select() {} }; }
  };
  const { host, app } = loadWriterContext(doc);
  appRef = app;
  const res = await host.insertFootnote({ text: "数据来源：2025年报" });
  assert.equal(res.applied, true);
  assert.equal(addCalls[0][1], undefined);
  assert.equal(noteText, "数据来源：2025年报");
  assert.equal(app.ActiveWindow.ActivePane.View.SeekView, 0);

  const brokenDoc = {
    Footnotes: { Count: 0, Add() { return { Range: { Text: "" } }; } },
    Content: { End: 10 },
    Range(s, e) { return { Start: s, End: e, StoryType: 1, Select() {} }; }
  };
  const { host: brokenHost } = loadWriterContext(brokenDoc);
  await assert.rejects(() => brokenHost.insertFootnote({ text: "不会被写入" }), /文档中未新增脚注/);
});

test("wps_insert_hyperlink 支持空选区写文本兜底，并在未落盘时报错", async () => {
  const links = [];
  let insertedText = "";
  const makeRange = (s, e) => ({
    Start: s,
    End: e,
    get Text() { return insertedText; },
    set Text(v) { insertedText = v; this.End = this.Start + String(v).length; },
    Collapse() { this.End = this.Start; },
    get Duplicate() { return makeRange(this.Start, this.End); }
  });
  const doc = {
    _selection: { StoryType: 1, Range: makeRange(0, 0) },
    Hyperlinks: {
      get Count() { return links.length; },
      Add(anchor, address, subAddress, screenTip, textToDisplay) {
        if (subAddress !== "") throw new Error("SubAddress 必须为空字符串");
        if (anchor.Start === anchor.End && !insertedText) return null;
        const link = { Address: address, TextToDisplay: textToDisplay, Range: { Text: textToDisplay } };
        links.push(link);
        return link;
      }
    },
    Range: makeRange
  };
  const { tools } = loadWriterContext(doc);
  const res = await tools.get("wps_insert_hyperlink").handler({
    url: "https://example.com",
    textToDisplay: "官网链接"
  });
  assert.equal(res.textToDisplay, "官网链接");
  assert.equal(links.length, 1);

  const brokenDoc = {
    Hyperlinks: { Count: 0, Add() { return null; } },
    Range(s, e) { return { Start: s, End: e, Text: "" }; }
  };
  const { tools: brokenTools } = loadWriterContext(brokenDoc);
  await assert.rejects(
    () => brokenTools.get("wps_insert_hyperlink").handler({ url: "https://example.com", textToDisplay: "官网链接" }),
    /插入超链接失败|未能确认/
  );
});

test("wps_replace_paragraph 接受 index 作为 paragraphIndex 别名", async () => {
  let replacedArgs = null;
  const doc = { Paragraphs: { Count: 2 } };
  const { tools, host } = loadWriterContext(doc);
  host.replaceParagraph = async (_payload, opts) => {
    replacedArgs = opts;
    return { replaced: true, paragraphIndex: opts.paragraphIndex };
  };
  const res = await tools.get("wps_replace_paragraph").handler({
    index: 2,
    text: "新段落内容"
  });
  assert.equal(res.paragraphIndex, 2);
  assert.equal(replacedArgs.paragraphIndex, 2);
});

test("wps_manage_revisions 支持 action=list，wps_accept_reject_revision 支持 revisionIndex 且越界报错清晰", async () => {
  const revList = [
    { Author: "Alice", Type: 1, Date: "2026-01-01", Range: { Text: "新增内容" }, Accept() { revList.splice(0, 1); } }
  ];
  const doc = {
    TrackRevisions: true,
    Revisions: {
      get Count() { return revList.length; },
      Item(i) { return revList[i - 1]; }
    }
  };
  const { tools } = loadWriterContext(doc);

  const listed = await tools.get("wps_manage_revisions").handler({ action: "list" });
  assert.equal(listed.total, 1);
  assert.equal(listed.revisions[0].author, "Alice");

  await assert.rejects(
    () => tools.get("wps_accept_reject_revision").handler({ index: 5, action: "accept" }),
    /修订序号 5 超出范围/
  );

  const accepted = await tools.get("wps_accept_reject_revision").handler({ revisionIndex: 1, action: "accept" });
  assert.equal(accepted.applied, true);
  assert.equal(accepted.remaining, 0);

  await assert.rejects(
    () => tools.get("wps_accept_reject_revision").handler({ index: 1, action: "accept" }),
    /当前文档没有待处理的修订/
  );
});

test("wps_insert_toc 在脚注/页眉故事中自动切回正文，且检出目录错误提示时报错", async () => {
  let tocInsertedRange = null;
  const doc = {
    Content: { Start: 0, End: 50 },
    Range(s, e) { return { Start: s, End: e, StoryType: 1, Select() {} }; },
    TablesOfContents: {
      Add(range) {
        tocInsertedRange = range;
        return { Range: { Text: "第一章\t1" } };
      }
    }
  };
  const { tools, app } = loadWriterContext(doc, {
    ActiveWindow: { ActivePane: { View: { SeekView: 7 } } },
    Selection: {
      StoryType: 2,
      Range: { Start: 0, End: 0, StoryType: 2 }
    }
  });
  const res = await tools.get("wps_insert_toc").handler({});
  assert.equal(res.relocatedToMainBody, true);
  assert.equal(app.ActiveWindow.ActivePane.View.SeekView, 0);
  assert.equal(tocInsertedRange.StoryType, 1);

  let deleted = false;
  const errDoc = {
    Content: { Start: 0, End: 50 },
    Range(s, e) { return { Start: s, End: e, StoryType: 1, Select() {} }; },
    TablesOfContents: {
      Add() {
        return {
          Range: { Text: "错误！脚注、尾注、页眉或页脚中不允许有目录。" },
          Delete() { deleted = true; }
        };
      }
    }
  };
  const { tools: errTools } = loadWriterContext(errDoc);
  await assert.rejects(
    () => errTools.get("wps_insert_toc").handler({}),
    /插入目录失败/
  );
  assert.equal(deleted, true);
});

test("setHeaderFooter 兼容 header/footer 快捷参数且拒绝空参数假成功", async () => {
  let headerText = "";
  let footerText = "";
  const doc = {
    Sections: {
      Count: 1,
      Item: () => ({
        Headers: { Item: () => ({ Range: { get Text() { return headerText; }, set Text(v) { headerText = v; } } }) },
        Footers: { Item: () => ({ Range: { get Text() { return footerText; }, set Text(v) { footerText = v; } } }) }
      })
    }
  };
  const { tools } = loadWriterContext(doc);

  const res = await tools.get("wps_set_header_footer").handler({ header: "复测页眉2", footer: "复测页脚2" });
  assert.equal(res.applied, true);
  assert.equal(res.target, "both");
  assert.equal(res.header, "复测页眉2");
  assert.equal(res.footer, "复测页脚2");
  assert.equal(headerText, "复测页眉2");
  assert.equal(footerText, "复测页脚2");

  await assert.rejects(
    () => tools.get("wps_set_header_footer").handler({ target: "header" }),
    /设置页眉\/页脚缺少内容参数/
  );
});

test("wps_insert_hyperlink 兼容 address 与 text 别名并在缺少链接地址时明确报错", async () => {
  const links = [];
  const doc = {
    _selection: {
      StoryType: 1,
      Range: { Start: 0, End: 4, Text: "链接2", Duplicate: { Start: 0, End: 0, Collapse() {} } }
    },
    Hyperlinks: {
      get Count() { return links.length; },
      Add(_anchor, address, _sub, _tip, textToDisplay) {
        const link = { Address: address, TextToDisplay: textToDisplay, Range: { Text: textToDisplay } };
        links.push(link);
        return link;
      }
    }
  };
  const { tools } = loadWriterContext(doc);

  const res = await tools.get("wps_insert_hyperlink").handler({
    text: "链接2",
    address: "https://example.com/2"
  });
  assert.equal(res.url, "https://example.com/2");
  assert.equal(res.textToDisplay, "链接2");
  assert.equal(links.length, 1);
  assert.equal(links[0].Address, "https://example.com/2");

  await assert.rejects(
    () => tools.get("wps_insert_hyperlink").handler({ text: "只有文本" }),
    /需要 url（或 address）参数/
  );
});
