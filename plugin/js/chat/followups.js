(function (global) {
  "use strict";
  function create() {
    let entries = [];
    let sequence = 0;
    return {
      list: () => entries.slice(),
      add(text, options = {}) {
        const item = { ...options, id: ++sequence, text: String(text), mode: options.mode === "steer" ? "steer" : "queue" };
        // Attachments retain their own turn and cannot be injected as plain text.
        if (item.attachments?.length) item.mode = "queue";
        entries.push(item);
        return item;
      },
      remove(id) { entries = entries.filter((item) => item.id !== id); },
      take(id) {
        const index = entries.findIndex((item) => item.id === id);
        return index < 0 ? undefined : entries.splice(index, 1)[0];
      },
      promote(id) {
        const item = entries.find((entry) => entry.id === id);
        if (!item || item.attachments?.length) return false;
        item.mode = "steer";
        return true;
      },
      takeSteering() {
        const selected = entries.filter((item) => item.mode === "steer");
        entries = entries.filter((item) => item.mode !== "steer");
        return selected;
      },
      takeNext() { return entries.shift(); },
      clear() { entries = []; }
    };
  }
  global.WpsAiFollowups = { create };
})(window);
