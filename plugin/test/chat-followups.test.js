const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
function queue() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname, "../js/chat/followups.js"), "utf8"), context);
  return context.window.WpsAiFollowups.create();
}
test("promoting one queued message preserves the other messages and their FIFO order", () => {
  const q = queue();
  q.add("first"); const second = q.add("second"); q.add("third");
  assert.equal(q.promote(second.id), true);
  assert.equal(q.takeSteering().map((x) => x.text).join(), "second");
  assert.equal(q.takeSteering().length, 0);
  assert.equal(q.takeNext().text, "first");
  assert.equal(q.takeNext().text, "third");
});
test("attachments stay in their own turn; removing and clearing never sends messages", () => {
  const q = queue();
  const item = q.add("file", { mode: "steer", attachments: [{ name: "report.pdf" }] });
  assert.equal(item.mode, "queue"); assert.equal(q.promote(item.id), false);
  assert.equal(q.takeSteering().length, 0);
  assert.equal(q.takeNext().attachments[0].name, "report.pdf");
  const removed = q.add("remove"); q.remove(removed.id);
  q.add("clear"); q.clear(); assert.equal(q.takeNext(), undefined);
});
test("an idle selected message can be taken independently without draining the rest", () => {
  const q = queue();
  q.add("keep first"); const selected = q.add("selected"); q.add("keep third");
  assert.equal(q.take(selected.id).text, "selected");
  assert.equal(q.take(selected.id), undefined);
  assert.equal(q.list().map((item) => item.text).join(), "keep first,keep third");
});
