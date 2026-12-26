const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSpreadsheetTools(app) {
  const registered = new Map();
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    window: null,
    WpsAiToolRegistry: {
      registerTool(def) { registered.set(def.name, def); }
    },
    WpsAiHostSpreadsheet: {
      _internal: {
        getApp: async () => app,
        getActiveWorkbook: async () => app.ActiveWorkbook,
        getActiveSheet: async () => app.ActiveWorkbook.ActiveSheet
      }
    },
    WpsAiReadUtils: { applyListWindow: (list) => ({ window: list, total: list.length, truncated: false, nextOffset: null }) },
    WpsAiI18n: { t: (s) => s }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(__dirname, "../js/tools/spreadsheet.js"), "utf8");
  vm.runInContext(code, ctx, { filename: "tools/spreadsheet.js" });
  return registered;
}

test("et_unfreeze_panes 清零 SplitVertical/SplitHorizontal（防止 ySplit 820/840 残留）并在残留时报错", async () => {
  const win = {
    FreezePanes: true,
    Split: true,
    SplitRow: 1,
    SplitColumn: 0,
    SplitVertical: 840,
    SplitHorizontal: 120
  };
  const tools = loadSpreadsheetTools({ ActiveWindow: win, ActiveWorkbook: {} });
  const res = await tools.get("et_unfreeze_panes").handler();
  assert.equal(res.ok, true);
  assert.equal(win.FreezePanes, false);
  assert.equal(win.Split, false);
  assert.equal(win.SplitRow, 0);
  assert.equal(win.SplitColumn, 0);
  assert.equal(win.SplitVertical, 0);
  assert.equal(win.SplitHorizontal, 0);

  // 模拟宿主拒绝清零 SplitVertical（残留 ySplit=820）
  const stuckWin = {
    FreezePanes: false,
    Split: false,
    SplitRow: 0,
    SplitColumn: 0,
    get SplitVertical() { return 820; },
    set SplitVertical(_v) {}
  };
  const stuckTools = loadSpreadsheetTools({ ActiveWindow: stuckWin, ActiveWorkbook: {} });
  await assert.rejects(
    () => stuckTools.get("et_unfreeze_panes").handler(),
    /取消冻结后仍有拆分窗格/
  );
});

test("et_sort_range 在 Worksheet.Sort 未生效时自动回退到 Range.Sort 并复验数值顺序", async () => {
  let values = [[30], [10], [20]];
  let rangeSortCalled = false;
  const sheet = {
    Name: "Sheet1",
    Sort: {
      SortFields: { Clear() {}, Add() {} },
      SetRange() {},
      Apply() { /* 模拟 Worksheet.Sort 静默未排序 */ }
    },
    Cells: {
      Item(r, c) {
        const col = String.fromCharCode(64 + c);
        return { Address: () => `$${col}$${r}` };
      }
    },
    Range(addr) {
      if (addr === "$B$2:$B$4") {
        return { get Value2() { return values; } };
      }
      return {
        Row: 1,
        Column: 1,
        Rows: { Count: 4 },
        Columns: { Count: 2 },
        Address: () => "$A$1:$B$4",
        Sort(_key, order) {
          rangeSortCalled = true;
          values = order === 1 ? [[10], [20], [30]] : [[30], [20], [10]];
        }
      };
    }
  };
  const tools = loadSpreadsheetTools({ ActiveWorkbook: { ActiveSheet: sheet } });
  const res = await tools.get("et_sort_range").handler({ range: "A1:B4", keyColumn: "B", order: "asc", hasHeader: true });
  assert.equal(rangeSortCalled, true);
  assert.equal(res.order, "asc");
});

test("et_subtotal 校验分组列未排序与原数据行被改写异常", async () => {
  // 1) 分组列未排序（A 出现后被 B 打断再出现 A）→ 拒绝执行
  const unsortedSheet = {
    Name: "Sheet1",
    Range() {
      return {
        Row: 1,
        Column: 1,
        Rows: { Count: 4 },
        Columns: { Count: 2 },
        Value2: [
          ["部门", "金额"],
          ["研发", 100],
          ["市场", 200],
          ["研发", 150]
        ],
        Subtotal() { throw new Error("不应调用 Subtotal"); }
      };
    }
  };
  const unsortedTools = loadSpreadsheetTools({ ActiveWorkbook: { ActiveSheet: unsortedSheet } });
  await assert.rejects(
    () => unsortedTools.get("et_subtotal").handler({ range: "A1:B4", groupBy: 1, totalColumns: [2] }),
    /分类汇总前需先按分组列排序/
  );

  // 2) 已排序，但模拟 WPS Subtotal 改写了原始数据行 → 检出并报错
  let sheetData = [
    ["部门", "金额"],
    ["研发", 100],
    ["研发", 150],
    ["市场", 200]
  ];
  const overwriteSheet = {
    Name: "Sheet1",
    UsedRange: { Row: 1, Rows: { Count: 4 } },
    Cells: {
      Item(r, c) {
        const col = String.fromCharCode(64 + c);
        return { Address: () => `$${col}$${r}` };
      }
    },
    Range(addr) {
      if (addr === "A1:B4") {
        return {
          Row: 1,
          Column: 1,
          Rows: { Count: 4 },
          Columns: { Count: 2 },
          get Value2() { return sheetData; },
          Subtotal() {
            // 模拟错误覆盖掉原数据行 ["研发", 150]
            sheetData = [
              ["部门", "金额"],
              ["研发", 100],
              ["研发 汇总", 250],
              ["市场", 200]
            ];
          }
        };
      }
      return { get Value2() { return sheetData.slice(1); } };
    }
  };
  const overwriteTools = loadSpreadsheetTools({ ActiveWorkbook: { ActiveSheet: overwriteSheet } });
  await assert.rejects(
    () => overwriteTools.get("et_subtotal").handler({ range: "A1:B4", groupBy: 1, totalColumns: [2] }),
    /分类汇总异常：检测到 1 行原始数据被改写或丢失/
  );
});
