const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const hostCode = fs.readFileSync(path.join(__dirname, "../js/hosts/writer.js"), "utf8");

function loadHost(doc, selection, extra = {}) {
  const sandbox = {
    console,
    ...extra
  };
  sandbox.window = sandbox;
  sandbox.Application = { ActiveDocument: doc, Selection: selection };
  vm.createContext(sandbox);
  vm.runInContext(hostCode, sandbox, { filename: "hosts/writer.js" });
  return { host: sandbox.WpsAiHostWriter, sandbox };
}

function makeFakeDoc(texts, { listFormat = null } = {}) {
  const calls = [];
  const paras = texts.map((text) => ({ text, listFormat }));
  const layout = () => {
    let pos = 0;
    for (const p of paras) {
      p.start = pos;
      p.end = pos + p.text.length + 1;
      pos = p.end;
    }
  };
  layout();
  const selection = {
    _start: 0,
    _end: 0,
    get Start() { return this._start; },
    get End() { return this._end; },
    SetRange(s, e) { this._start = s; this._end = e; },
    Collapse(dir) { if (dir === 1) this._end = this._start; else this._start = this._end; }
  };
  const rangeFor = (p) => ({
    get Start() { return p.start; },
    get End() { return p.end; },
    get Text() { return p.text + "\r"; },
    get ListFormat() { return p.listFormat; },
    Select() {
      selection._start = p.start;
      selection._end = p.end;
      calls.push(["select", p.text]);
    },
    InsertParagraphBefore() {
      const idx = paras.indexOf(p);
      paras.splice(idx, 0, { text: "" });
      layout();
      calls.push(["insertBefore", idx]);
    },
    InsertParagraphAfter() {
      const idx = paras.indexOf(p);
      paras.splice(idx + 1, 0, { text: "" });
      layout();
      calls.push(["insertAfter", idx]);
    }
  });
  const doc = {
    _paras: paras,
    _calls: calls,
    Paragraphs: {
      get Count() { return paras.length; },
      Item(i) {
        const p = paras[i - 1];
        if (!p) throw new Error("out of range");
        return { Range: rangeFor(p) };
      }
    },
    Range(s, e) {
      return {
        Start: s,
        End: e,
        Select() { selection._start = s; selection._end = e; }
      };
    }
  };
  return { doc, selection, calls, paras };
}

function withWriteCapture(doc, selection) {
  const writes = [];
  const { host, sandbox } = loadHost(doc, selection, {
    WpsAiMarkdownToWord: {
      writeBlocks(sel, blocks, options) {
        writes.push({
          start: sel._start,
          end: sel._end,
          blocks: JSON.parse(JSON.stringify(blocks)),
          options: JSON.parse(JSON.stringify(options || {}))
        });
      }
    }
  });
  return { host, writes, sandbox };
}

test("resolveParagraphTarget 支持序号 / 精确文字 / 包含文字 / occurrence", async () => {
  const { doc, selection } = makeFakeDoc(["第一段内容", "目标段落", "目标段落", "目标段落补充"]);
  const { host } = loadHost(doc, selection);

  const byIdx = await host.resolveParagraphTarget({ paragraphIndex: 2 });
  assert.equal(byIdx.paragraphIndex, 2);
  assert.equal(byIdx.text, "目标段落");
  assert.equal(byIdx.mode, "index");

  const exact = await host.resolveParagraphTarget({ matchText: "目标段落" });
  assert.equal(exact.paragraphIndex, 2);
  assert.equal(exact.mode, "exact");
  assert.equal(exact.matchCount, 2);

  const second = await host.resolveParagraphTarget({ matchText: "目标段落", occurrence: 2 });
  assert.equal(second.paragraphIndex, 3);
  assert.equal(second.mode, "exact");

  const contains = await host.resolveParagraphTarget({ matchText: "补充" });
  assert.equal(contains.paragraphIndex, 4);
  assert.equal(contains.mode, "contains");

  await assert.rejects(() => host.resolveParagraphTarget({ paragraphIndex: 99 }), /超出范围/);
  await assert.rejects(() => host.resolveParagraphTarget({ matchText: "不存在" }), /未找到/);
  await assert.rejects(() => host.resolveParagraphTarget({ matchText: "目标段落", occurrence: 3 }), /occurrence/);
  await assert.rejects(() => host.resolveParagraphTarget({}), /需要提供/);
});

test("replaceParagraph 只选中段落正文（不含段落标记），并保留列表格式", async () => {
  const { doc, selection, paras } = makeFakeDoc(["标题", "旧内容", "结尾"], {
    listFormat: { ListType: 3, ListLevelNumber: 1, ListString: "•" }
  });
  const { host, writes } = withWriteCapture(doc, selection);

  const res = await host.replaceParagraph([{ type: "paragraph", text: "新内容" }], { paragraphIndex: 2 });
  assert.equal(res.replaced, 1);
  assert.equal(res.paragraphIndex, 2);
  assert.equal(res.originalText, "旧内容");
  assert.equal(writes.length, 1);
  // 第 2 段 start=3, end=7（含 \r），选区应排除末尾 \r
  assert.equal(writes[0].start, 3);
  assert.equal(writes[0].end, 6);
  assert.equal(writes[0].options.replace, true);
  assert.equal(writes[0].options.listFormat.kind, "bullet");
  assert.equal(paras[1].text, "旧内容"); // 写入由 markdown 模块负责，这里仅校验选区/参数
});

test("replaceParagraph 支持 matchText 定位；空段落用插入模式不删段落标记", async () => {
  const { doc, selection } = makeFakeDoc(["开头", "", "结尾"]);
  const { host, writes } = withWriteCapture(doc, selection);

  await host.replaceParagraph("按文字替换", { matchText: "开头" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].start, 0);
  assert.equal(writes[0].end, 2);
  assert.equal(writes[0].options.replace, true);
  assert.deepEqual(writes[0].blocks, [{ type: "paragraph", text: "按文字替换" }]);

  const res = await host.replaceParagraph([{ type: "paragraph", text: "填入" }], { paragraphIndex: 2 });
  assert.equal(res.paragraphIndex, 2);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].options.replace, false);
  assert.equal(writes[1].start, writes[1].end); // 折叠光标，不删除空段落
});

test("prepareParagraphSlot 在目标段前/后插入空段落并把光标放到新段落开头", async () => {
  const after = makeFakeDoc(["A", "B", "C"]);
  const h1 = loadHost(after.doc, after.selection).host;
  const resAfter = await h1.prepareParagraphSlot({ paragraphIndex: 2, position: "after" });
  assert.equal(resAfter.paragraphIndex, 2);
  assert.equal(resAfter.insertParagraphIndex, 3);
  assert.equal(resAfter.position, "after");
  assert.deepEqual(after.paras.map((p) => p.text), ["A", "B", "", "C"]);
  const newAfter = after.paras[2];
  assert.equal(after.selection._start, newAfter.start);
  assert.equal(after.selection._end, newAfter.start);

  const before = makeFakeDoc(["A", "B"]);
  const h2 = loadHost(before.doc, before.selection).host;
  const resBefore = await h2.prepareParagraphSlot({ matchText: "B", position: "before" });
  assert.equal(resBefore.paragraphIndex, 2);
  assert.equal(resBefore.insertParagraphIndex, 2);
  assert.deepEqual(before.paras.map((p) => p.text), ["A", "", "B"]);
  const newBefore = before.paras[1];
  assert.equal(before.selection._start, newBefore.start);
  assert.equal(before.selection._end, newBefore.start);
});
