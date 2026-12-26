const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function fixture(callbacks = {}) {
  const mutations = [];
  let observer;
  class Element {
    constructor(id) {
      this.id = id;
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      const classes = new Set(id === "first" || id === "second" ? ["hidden"] : []);
      const change = (name, add) => {
        if (classes.has(name) === add) return;
        if (add) classes.add(name); else classes.delete(name);
        if (this.observed) mutations.push({ target: this });
      };
      this.classList = { add: (x) => change(x, true), remove: (x) => change(x, false), contains: (x) => classes.has(x) };
    }
    before() {}
    appendChild(child) { this.children.push(child); child.parentElement = this; }
    append(...children) { this.children.push(...children); }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener(k, v) { this.listeners[k] = v; }
    click() { this.listeners.click?.(); }
    querySelector() { return this.originalClose || null; }
  }
  const panels = [new Element("first"), new Element("second")];
  for (const panel of panels) panel.originalClose = { click: () => { panel.closes = (panel.closes || 0) + 1; panel.classList.add("hidden"); } };
  const shell = new Element("shell");
  shell.draft = "keep this draft";
  const sandbox = {
    window: { dispatchEvent() {} }, Event: class {},
    MutationObserver: class {
      constructor(cb) { observer = cb; }
      observe(el) { el.observed = true; }
    },
    document: {
      querySelector: () => shell,
      getElementById: (id) => panels.find((p) => p.id === id),
      createElement: () => new Element()
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/workspace.js"), "utf8"), sandbox);
  const workspace = sandbox.window.WpsAiWorkspace.create({ panelIds: ["first", "second"], ...callbacks });
  const flush = async () => {
    for (let i = 0; i < 20; i++) {
      if (mutations.length) observer(mutations.splice(0));
      await Promise.resolve();
      if (!mutations.length) break;
    }
  };
  return { workspace, panels, shell, flush, api: sandbox.window.WpsAiWorkspace };
}

test("first open waits for onExpand before applying workspace-open (avoids narrow single-column flash)", async () => {
  let finish;
  const f = fixture({
    onExpand: () => new Promise((r) => { finish = r; }),
    onRestore: () => {}
  });
  const layoutEl = f.shell.parentElement;
  assert.ok(layoutEl);
  f.panels[0].classList.remove("hidden"); await f.flush();
  assert.equal(layoutEl.classList.contains("workspace-open"), false);
  finish(); await f.workspace.settled();
  assert.equal(layoutEl.classList.contains("workspace-open"), true);
});

test("switching panels reuses one workspace and one expanded window; close restores it", async () => {
  const calls = [];
  const f = fixture({ onExpand: () => calls.push("expand"), onRestore: () => calls.push("restore") });
  f.panels[0].classList.remove("hidden"); await f.flush();
  f.panels[1].classList.remove("hidden"); await f.flush();
  await f.workspace.settled();
  assert.equal(f.panels[0].classList.contains("hidden"), true);
  assert.equal(f.panels[0].closes, 1, "switching runs the previous panel's cleanup");
  assert.deepEqual(calls, ["expand"]);
  assert.equal(f.shell.draft, "keep this draft");
  f.workspace.close(); await f.flush(); await f.workspace.settled();
  assert.deepEqual(calls, ["expand", "restore"]);
  assert.equal(f.workspace.isOpen(), false);
});

test("closing while native expansion is in flight restores only after expansion finishes", async () => {
  const calls = [];
  let finish;
  const f = fixture({ onExpand: async () => { calls.push("expanding"); await new Promise((r) => { finish = r; }); calls.push("expanded"); }, onRestore: () => calls.push("restored") });
  f.panels[0].classList.remove("hidden"); await f.flush();
  f.workspace.close(); await f.flush();
  assert.deepEqual(calls, ["expanding"]);
  finish(); await f.workspace.settled();
  assert.deepEqual(calls, ["expanding", "expanded", "restored"]);
});

test("onActiveChange fires when a workspace panel opens and closes", async () => {
  const states = [];
  const f = fixture({ onExpand: () => {}, onRestore: () => {} });
  f.workspace.onActiveChange((open) => states.push(open));
  f.panels[0].classList.remove("hidden"); await f.flush(); await f.workspace.settled();
  assert.deepEqual(states, [false, true]);
  f.workspace.close(); await f.flush(); await f.workspace.settled();
  assert.deepEqual(states, [false, true, false]);
});

test("a panel that refuses closing is retained, rather than hidden without cleanup", async () => {
  const f = fixture();
  f.panels[0].originalClose.click = () => {};
  f.panels[0].classList.remove("hidden"); await f.flush();
  f.panels[1].classList.remove("hidden"); await f.flush();
  assert.equal(f.panels[0].classList.contains("hidden"), false);
  assert.equal(f.panels[1].classList.contains("hidden"), true);
  assert.equal(f.workspace.isOpen(), true);
});
