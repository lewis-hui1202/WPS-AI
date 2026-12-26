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

function makeApp(doc, opts = {}) {
  const log = [];
  const revisionsPane = {
    Visible: !!opts.paneVisible,
    set visible(v) { log.push(["pane", v]); this.Visible = v; },
    get visible() { return this.Visible; }
  };
  Object.defineProperty(revisionsPane, "Visible", {
    get() { return revisionsPane._v; },
    set(v) { log.push(["pane", v]); revisionsPane._v = v; }
  });
  revisionsPane._v = !!opts.paneVisible;
  const view = {
    _show: true,
    get ShowRevisionsAndComments() { return this._show; },
    set ShowRevisionsAndComments(v) { log.push(["show", v]); this._show = v; }
  };
  const app = {
    ActiveDocument: doc,
    ActiveWindow: {
      View: view,
      Panes: { Item: (n) => (n === 18 ? revisionsPane : null) }
    },
    _screen: true,
    get ScreenUpdating() { return this._screen; },
    set ScreenUpdating(v) { log.push(["screen", v]); this._screen = v; }
  };
  return { app, log };
}

function makeDoc(opts = {}) {
  let count = opts.count == null ? 3 : opts.count;
  const calls = [];
  const doc = {
    ProtectionType: opts.protected ? 0 : -1,
    TrackRevisions: false,
    Unprotect(token) { calls.push(["unprotect", token]); },
    AcceptAllRevisions() {
      calls.push(["accept", doc.Application.ScreenUpdating, doc.Application.ActiveWindow.Panes.Item(18)._v]);
      if (opts.failPrimary) throw new Error("no AcceptAllRevisions");
      count = 0;
    },
    RejectAllRevisions() {
      calls.push(["reject", doc.Application.ScreenUpdating]);
      count = 0;
    },
    Revisions: {
      get Count() { return count; },
      AcceptAll() { calls.push(["accept-fallback", doc.Application.ScreenUpdating]); count = 0; }
    }
  };
  return { doc, calls, countOf: () => count };
}

test("accept_all freezes screen and revisions pane while applying, keeps pane closed when cleared, and defers view nudge", async () => {
  const { doc, calls } = makeDoc();
  const { app, log } = makeApp(doc, { paneVisible: true });
  doc.Application = app;
  const host = loadHost(app);

  const r = await host.manageRevisions("accept_all");

  assert.deepStrictEqual(r, { action: "accept_all", before: 3, after: 0, applied: true });
  // 修订是在屏幕刷新关闭、审阅窗格隐藏时处理的
  assert.deepStrictEqual(calls, [["accept", false, false]]);
  // 修订已清空时不再同步重开审阅窗格，只恢复屏幕刷新；标记刷新延后一拍执行
  assert.deepStrictEqual(log, [
    ["screen", false], ["pane", false],
    ["screen", true]
  ]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepStrictEqual(log.slice(3), [["show", false], ["show", true]]);
  assert.strictEqual(app.ScreenUpdating, true);
  assert.strictEqual(app.ActiveWindow.Panes.Item(18)._v, false);
});

test("accept_all falls back to Revisions.AcceptAll when the document method is missing", async () => {
  const { doc, calls } = makeDoc({ failPrimary: true });
  const { app } = makeApp(doc);
  doc.Application = app;
  const host = loadHost(app);

  const r = await host.manageRevisions("accept_all");

  assert.strictEqual(r.after, 0);
  assert.deepStrictEqual(calls.map((c) => c[0]), ["accept", "accept-fallback"]);
  assert.strictEqual(app.ScreenUpdating, true);
});

test("accept_all leaves a closed revisions pane closed and still restores the screen", async () => {
  const { doc } = makeDoc();
  const { app, log } = makeApp(doc, { paneVisible: false });
  doc.Application = app;
  const host = loadHost(app);

  await host.manageRevisions("accept_all");

  assert.deepStrictEqual(log.filter((e) => e[0] === "pane"), []);
  assert.strictEqual(app.ScreenUpdating, true);
});

test("accept_all restores the screen even when accepting throws", async () => {
  const { doc } = makeDoc();
  doc.AcceptAllRevisions = () => { throw new Error("boom"); };
  doc.Revisions.AcceptAll = () => { throw new Error("boom too"); };
  const { app } = makeApp(doc, { paneVisible: true });
  doc.Application = app;
  const host = loadHost(app);

  await assert.rejects(() => host.manageRevisions("accept_all"), /未能接受修订/);
  assert.strictEqual(app.ScreenUpdating, true);
  assert.strictEqual(app.ActiveWindow.Panes.Item(18)._v, true);
});

test("reject_all uses RejectAllRevisions and reports the count it cleared", async () => {
  const { doc, calls } = makeDoc({ count: 5 });
  const { app } = makeApp(doc);
  doc.Application = app;
  const host = loadHost(app);

  const r = await host.manageRevisions("reject_all");

  assert.deepStrictEqual({ action: r.action, before: r.before, after: r.after }, { action: "reject_all", before: 5, after: 0 });
  assert.strictEqual(calls[0][0], "reject");
  assert.strictEqual(calls[0][1], false);
});
