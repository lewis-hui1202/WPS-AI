const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadConversations(initial = []) {
  const db = new Map([
    ["lingxi_conversations_v1", JSON.stringify(initial)],
    ["lingxi_current_conversation_v1", initial[0]?.id || ""]
  ]);
  const context = {
    window: {
      WpsAiChatEvents: {
        sanitizeStandardEvent(ev) {
          return Object.assign({ schema: "lingxi.chat.event.v1" }, ev);
        }
      },
      WpsAiStore: {
        getItem(key) { return db.get(key) || ""; },
        setItem(key, value) { db.set(key, String(value)); },
        removeItem(key) { db.delete(key); },
        mergeList(key, arr) {
          db.set(key, JSON.stringify(arr));
          return arr;
        }
      }
    },
    console
  };
  context.window.window = context.window;
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, "..", "js", "conversations.js"), "utf8");
  vm.runInContext(code, context);
  return context.window.WpsAiConversations;
}

test("conversation todos are normalized for old and malformed rows", () => {
  const Conv = loadConversations([{
    id: "c1",
    title: "old",
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    events: [],
    todos: [{ id: "a", title: "Do it", status: "bad" }, { title: "" }],
    todoMeta: { enabled: true, source: "test" }
  }]);

  const state = Conv.getConversationTodos("c1");
  assert.equal(state.todos.length, 1);
  assert.equal(state.todos[0].status, "pending");
  assert.equal(state.meta.enabled, true);
});

test("conversation todo replace, patch and clear persist on current conversation", () => {
  const Conv = loadConversations();
  const conv = Conv.createNew({ docKey: "doc" });

  assert.equal(Conv.setConversationTodos(conv.id, [
    { id: "todo-1", title: "Read document" },
    { id: "todo-2", title: "Rewrite summary", status: "pending" }
  ], { source: "long_task" }), true);

  let state = Conv.getConversationTodos(conv.id);
  assert.equal(state.todos.length, 2);
  assert.equal(state.meta.enabled, true);
  assert.equal(state.meta.source, "long_task");

  assert.equal(Conv.patchConversationTodo(conv.id, "todo-2", {
    status: "completed",
    detail: "done"
  }), true);
  state = Conv.getConversationTodos(conv.id);
  assert.equal(state.todos[1].status, "completed");
  assert.equal(state.todos[1].detail, "done");

  assert.equal(Conv.clearConversationTodos(conv.id), true);
  state = Conv.getConversationTodos(conv.id);
  assert.equal(state.todos.length, 0);
  assert.equal(state.meta.enabled, false);
});

test("conversation persists standard chat events v2", () => {
  const Conv = loadConversations();
  const conv = Conv.createNew({ docKey: "doc" });

  Conv.appendTurnEventsV2([
    { type: "message.end", role: "user", text: "hello", ts: 1 },
    { type: "tool.start", tool: { name: "read", args: {} }, ts: 2 }
  ]);

  const loaded = Conv.loadAsActive(conv.id);
  assert.equal(loaded.eventsV2.length, 2);
  assert.equal(loaded.eventsV2[0].schema, "lingxi.chat.event.v1");
  assert.equal(loaded.eventsV2[1].type, "tool.start");
});

test("persist 慢回包不覆盖更新的 todo_patch（丢更新回归），另一宿主的更新版本仍会采纳", async () => {
  const db = new Map([["lingxi_conversations_v1", "[]"]]);
  const replies = [];
  const window = {
    WpsAiStore: {
      getItem(key) { return db.get(key) || ""; },
      setItem(key, value) { db.set(key, String(value)); },
      removeItem(key) { db.delete(key); },
      // 模拟真实 mergeList：请求发出时冻结快照，响应异步到达（可以晚于后续多次本地修改）
      mergeList(key, arr) {
        const snapshot = JSON.stringify(arr);
        return new Promise((resolve) => replies.push({ key, snapshot, resolve }));
      }
    }
  };
  window.window = window;
  const context = { window, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "conversations.js"), "utf8"), context);
  const Conv = window.WpsAiConversations;

  const conv = Conv.createNew({ docKey: "doc" });          // R0：无 todo
  Conv.setConversationTodos(conv.id, [                     // R1：t1 进行中 / t2 待处理
    { id: "t1", title: "一", status: "in_progress" },
    { id: "t2", title: "二", status: "pending" }
  ], { source: "long_task" });
  Conv.patchConversationTodo(conv.id, "t1", { status: "completed" }); // R2
  Conv.patchConversationTodo(conv.id, "t2", { status: "completed" }); // R3：全部完成
  assert.equal(replies.length, 4);

  // 慢回包 R1（旧状态）这时才到：不能把内存里已完成的 t1/t2 冲回旧值
  replies[1].resolve(JSON.parse(replies[1].snapshot));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(Conv.getConversationTodos(conv.id).todos.map((t) => t.status), ["completed", "completed"]);

  // 更早的 R0 才到（连 todo 都没有）：同样不能回滚
  replies[0].resolve(JSON.parse(replies[0].snapshot));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(Conv.getConversationTodos(conv.id).todos.map((t) => t.status), ["completed", "completed"]);

  // 另一宿主写入的更新版本（updatedAt 更大）→ 采纳服务端的新状态
  const remote = JSON.parse(replies[3].snapshot);
  remote[0].updatedAt = Date.now() + 60000;
  remote[0].todos[1].status = "failed";
  replies[3].resolve(remote);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(Conv.getConversationTodos(conv.id).todos.map((t) => t.status), ["completed", "failed"]);
});

test("current conversation doc key can be rebound after document identity upgrade", () => {
  const Conv = loadConversations();
  const conv = Conv.createNew({ docKey: "C:/docs/new.docx" });
  assert.equal(Conv.rebindCurrentDocKey("id:abc-123"), true);
  const current = Conv.getCurrent();
  assert.equal(current.id, conv.id);
  assert.equal(current.docKey, "id:abc-123");
});
