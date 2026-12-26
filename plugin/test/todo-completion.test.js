const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

test("明确全部完成且工具无失败时补齐遗漏的任务进度", () => {
  const { shouldCompleteRemaining } = require(path.join(__dirname, "../js/chat/todo-completion.js"));
  const todos = [{ id: "a", status: "completed" }, { id: "b", status: "pending" }];
  const events = [{ type: "tool_result", name: "wpp_set_notes", result: { ok: true } }];
  // 写入类工具只说完成不算，必须在最后一次写入之后读回校验。
  assert.equal(shouldCompleteRemaining("已完成，全 29 页均写入成功。", todos, events), false);
  const verified = events.concat([{ type: "tool_result", name: "wpp_get_notes", result: { ok: true } }]);
  assert.equal(shouldCompleteRemaining("已完成，全 29 页均写入成功。", todos, verified), true);
  assert.equal(shouldCompleteRemaining("前 28 页完成，第 29 页待处理。", todos, verified), false);
  assert.equal(shouldCompleteRemaining("已完成。", todos, [{ type: "tool_result", result: { ok: false } }]), false);
  assert.equal(shouldCompleteRemaining("已完成。", [{ id: "a", status: "failed" }], verified), false);
});

test("只读工具不要求读回，口头完成可以补齐", () => {
  const { shouldCompleteRemaining } = require(path.join(__dirname, "../js/chat/todo-completion.js"));
  const todos = [{ id: "a", status: "pending" }];
  const events = [{ type: "tool_result", name: "web_fetch", result: { ok: true } }];
  assert.equal(shouldCompleteRemaining("已完成。", todos, events), true);
});

test("模型本轮逐项勾过 todo、只剩最后一个漏勾时，以最终答复收尾即补齐；中途停下的不误判", () => {
  const { shouldCompleteRemaining } = require(path.join(__dirname, "../js/chat/todo-completion.js"));
  const todos = [{ id: "t1", status: "completed" }, { id: "t7", status: "pending" }];
  const events = [
    { type: "tool_call", name: "todo_patch", args: { id: "t1", status: "completed" } },
    { type: "tool_result", name: "todo_patch", result: { ok: true } },
    { type: "tool_result", name: "et_write_range", result: { ok: true } },
    { type: "tool_result", name: "et_read_range", result: { ok: true } }
  ];
  // 最终答复是一份总结报告（没有字面「已完成」）：漏勾的最后一个也能识别
  const report = "Sheet3 的财务模型已经实际写入表格，公式结果也没有错误值。";
  assert.equal(shouldCompleteRemaining(report, todos, events), true);
  // 写完还没读回 → 不算
  assert.equal(shouldCompleteRemaining(report, todos, events.slice(0, 3)), false);
  // 还剩两项、或最后一项仍是 in_progress（中途停下）→ 不误判
  assert.equal(shouldCompleteRemaining(report, [{ id: "t6", status: "pending" }, { id: "t7", status: "pending" }], events), false);
  assert.equal(shouldCompleteRemaining(report, [{ id: "t7", status: "in_progress" }], events), false);
  // 本轮没有勾过任何 todo（不是收尾漏勾，而是压根没管）→ 不替它补
  assert.equal(shouldCompleteRemaining(report, todos, events.filter((e) => e.type !== "tool_call")), false);
  // 答复里明说还有没做完的 → 不算
  assert.equal(shouldCompleteRemaining("已完成一部分，剩余待处理。", todos, events), false);
});
