const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const backupJs = fs.readFileSync(path.join(__dirname, "../js/backup.js"), "utf8");

// 造一个最小的 WPS 文档对象：CustomDocumentProperties.Item(name) 在不存在时抛异常，
// 这正是一次 100ms 量级跨进程调用的来源。itemCalls 用来断言缓存命中。
function makeDoc(state) {
  return {
    get FullName() { return state.fullName; },
    get Name() { return state.name; },
    get CustomDocumentProperties() {
      return {
        Item() {
          state.itemCalls += 1;
          if (state.id == null) throw new Error("属性不存在");
          return { Value: state.id };
        },
        Add(_name, _linkToContent, _type, value) {
          state.addCalls += 1;
          state.id = value;
        }
      };
    }
  };
}

function loadBackup(doc, state) {
  const sandbox = {
    console,
    crypto: { randomUUID: () => "uuid-fixed-1" }
  };
  sandbox.window = sandbox;
  sandbox.Application = { ActiveDocument: doc };
  vm.createContext(sandbox);
  vm.runInContext(backupJs, sandbox, { filename: "backup.js" });
  return { api: sandbox.WpsAiBackup, state };
}

function newState(overrides = {}) {
  return Object.assign({
    id: null,
    fullName: "/tmp/a.docx",
    name: "a.docx",
    itemCalls: 0,
    addCalls: 0
  }, overrides);
}

test("文档没有 LingxiDocId 时也缓存负结果，不重复抛异常", () => {
  const state = newState();
  const { api } = loadBackup(makeDoc(state), state);

  assert.equal(api.readDocId(), null);
  assert.equal(api.readDocId(), null);
  assert.equal(api.readDocId(), null);
  // 三次读取只真正走一次 CustomDocumentProperties
  assert.equal(state.itemCalls, 1);
});

test("已有 LingxiDocId 时缓存命中，不重复读属性", () => {
  const state = newState({ id: "doc-uuid-42" });
  const { api } = loadBackup(makeDoc(state), state);

  assert.equal(api.readDocId(), "doc-uuid-42");
  assert.equal(api.readDocId(), "doc-uuid-42");
  assert.equal(state.itemCalls, 1);
});

test("切换文档（路径变化）后重新读，不会把上一篇的 id 用错", () => {
  const state = newState();
  const doc = makeDoc(state);
  const { api } = loadBackup(doc, state);

  assert.equal(api.readDocId(), null);
  assert.equal(state.itemCalls, 1);

  // 打开另一篇文档：路径和名字都变了
  state.fullName = "/tmp/b.docx";
  state.name = "b.docx";
  state.id = "doc-b-uuid";

  assert.equal(api.readDocId(), "doc-b-uuid");
  assert.equal(state.itemCalls, 2);
});

test("另存为（路径变化，id 不变）也能重新读到", () => {
  const state = newState({ id: "same-uuid" });
  const doc = makeDoc(state);
  const { api } = loadBackup(doc, state);

  assert.equal(api.readDocId(), "same-uuid");
  state.fullName = "/tmp/saved-as.docx";
  state.name = "saved-as.docx";
  assert.equal(api.readDocId(), "same-uuid");
  assert.equal(state.itemCalls, 2);
});

test("ensureDocId 写入后缓存立即可用，不再多读一次属性", () => {
  const state = newState();
  const { api } = loadBackup(makeDoc(state), state);

  const id = api.ensureDocId();
  assert.equal(id, "uuid-fixed-1");
  assert.equal(state.addCalls, 1);
  assert.equal(state.itemCalls, 1); // ensureDocId 开头那次读

  assert.equal(api.readDocId(), "uuid-fixed-1");
  assert.equal(state.itemCalls, 1); // 命中 ensureDocId 更新的缓存
});

test("invalidateDocIdCache 后强制重读", () => {
  const state = newState({ id: "doc-uuid-42" });
  const { api } = loadBackup(makeDoc(state), state);

  assert.equal(api.readDocId(), "doc-uuid-42");
  api.invalidateDocIdCache();
  assert.equal(api.readDocId(), "doc-uuid-42");
  assert.equal(state.itemCalls, 2);
});

test("同路径不同 UUID：invalidateDocIdCache 后必须读到新文档的 UUID", () => {
  const stateA = newState({ id: "uuid-A" });
  const stateB = newState({ id: "uuid-B" });
  const sandbox = {
    console,
    crypto: { randomUUID: () => "uuid-fixed-1" }
  };
  sandbox.window = sandbox;
  sandbox.Application = { ActiveDocument: makeDoc(stateA) };
  vm.createContext(sandbox);
  vm.runInContext(backupJs, sandbox, { filename: "backup.js" });
  const api = sandbox.WpsAiBackup;

  assert.equal(api.readDocId(), "uuid-A");

  // 同一路径同一文件名，但换成了另一个文档实例（UUID-B）。
  // 未失效前会命中旧 key，这是缓存本身的已知边界；调用方必须在文档切换时失效。
  sandbox.Application.ActiveDocument = makeDoc(stateB);
  assert.equal(api.readDocId(), "uuid-A");

  api.invalidateDocIdCache();
  assert.equal(api.readDocId(), "uuid-B");
  assert.equal(stateB.itemCalls, 1);
});
