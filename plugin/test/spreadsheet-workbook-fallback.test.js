const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const hostCode = fs.readFileSync(path.join(__dirname, "../js/hosts/spreadsheet.js"), "utf8");
const toolsCode = fs.readFileSync(path.join(__dirname, "../js/tools/spreadsheet.js"), "utf8");

function makeWorkbook(sheetName = "销售数据") {
  const values = [
    ["月份", "产品", "销量", "单价", "销售额"],
    ["1月", "A", 10, 2, 20]
  ];
  const sheet = {
    Name: sheetName,
    UsedRange: { Address: "$A$1:$E$5", Rows: { Count: 5 }, Columns: { Count: 5 }, Value2: values },
    Range(address) {
      return { Address: address, Rows: { Count: 5 }, Columns: { Count: 5 }, Row: 1, Column: 1, Value2: values };
    }
  };
  const workbook = {
    Name: "文小舟Excel测试.xlsx",
    ActiveSheet: sheet,
    Sheets: { Count: 1, Item(i) { return i === 1 || i === sheetName ? sheet : null; } }
  };
  return { workbook, sheet, values };
}

function loadSpreadsheetEnv({ apps = {}, addonApp = null, wpsOverrides = {} } = {}) {
  const tools = new Map();
  const sandbox = {
    console,
    WpsAiToolRegistry: { registerTool(def) { tools.set(def.name, def); } },
    WpsAiReadUtils: require("../js/tools/read-utils.js"),
    ...wpsOverrides
  };
  sandbox.window = sandbox;
  if (apps.et) sandbox.et = { Application: apps.et };
  if (apps.global) sandbox.Application = apps.global;
  sandbox.WpsAiAddon = {
    getApplicationSync() { return addonApp; },
    async getApplication() { return addonApp; }
  };
  vm.createContext(sandbox);
  vm.runInContext(hostCode, sandbox, { filename: "hosts/spreadsheet.js" });
  vm.runInContext(toolsCode, sandbox, { filename: "tools/spreadsheet.js" });
  return { tools, sandbox };
}

test("Mac Address 方法、条件格式、列表、分类汇总及迷你图参数", async () => {
  const { workbook, sheet } = makeWorkbook();
  const { tools } = loadSpreadsheetEnv({ addonApp: { ActiveWorkbook: workbook } });
  const calls = [];
  const Add = (...args) => calls.push(args);
  const range = {
    Address() { return "$B$2"; }, Column: 2, Columns: { Count: 2 },
    FormatConditions: { Add }, Validation: { Delete: () => calls.push("delete"), Add },
    Subtotal: Add, SparklineGroups: { Add }
  };
  sheet.Range = address => { assert.ok(address); return range; };
  const run = (name, args) => tools.get(name).handler({ range: "B2", ...args });
  const result = await run("et_add_conditional_format", { type: "cellIs", operator: "greaterThan", value: "100" });
  assert.equal(result.range, "$B$2");
  assert.deepEqual(calls.pop(), [1, 5, "100"]);
  await assert.rejects(run("et_add_data_validation", { type: "list" }), /source/);
  assert.equal(calls.length, 0);
  await run("et_add_data_validation", { type: "list", formula1: '"是,否"' });
  assert.equal(calls.pop()[3], "是,否");
  await run("et_subtotal", { groupBy: "B", sumColumns: ["C"] });
  assert.deepEqual(calls.pop(), [1, -4157, [2]]);
  await assert.rejects(run("et_subtotal", { groupBy: "A", totalColumns: [1] }), /超出/);
  await run("et_add_sparkline", { dataRange: "D2:D5" });
  assert.deepEqual(calls.pop(), [1, "D2:D5"]);
});

test("et_print 无设备时不调用打印，失败或未确认时不重试", async () => {
  const { workbook } = makeWorkbook();
  let available = false;
  const calls = [];
  let result;
  workbook.PrintOut = (...args) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return result;
  };
  const { tools } = loadSpreadsheetEnv({
    addonApp: { ActiveWorkbook: workbook },
    wpsOverrides: { fetch: async () => ({ ok: true, json: async () => ({ ok: true, available }) }) }
  });
  const print = tools.get("et_print").handler;
  await assert.rejects(print(), /未检测到可用打印机/);
  await assert.rejects(print({ copies: 0 }), /正整数/);
  assert.equal(calls.length, 0);
  available = true;
  await assert.rejects(print(), /未确认/);
  result = false;
  await assert.rejects(print(), /失败/);
  result = new Error("offline");
  await assert.rejects(print({ copies: 2 }), /offline/);
  assert.equal(calls.length, 3);
  result = true;
  assert.equal((await print({ copies: 3 })).submitted, true);
  assert.deepEqual(calls[3], [undefined, undefined, 3]);
});

test("对齐别名、无效参数、中文样式和取消拆分", async () => {
  const { workbook, sheet } = makeWorkbook();
  const win = { FreezePanes: true, SplitRow: 1, SplitColumn: 2, Split: true };
  const { tools } = loadSpreadsheetEnv({ addonApp: { ActiveWorkbook: workbook, ActiveWindow: win } });
  let current = "常规";
  const r = {
    Address: "A1",
    set Style(name) { if (name === "强调文字颜色 1") current = name; },
    get Style() { return { Name: current, NameLocal: "default" }; }
  };
  sheet.Range = () => r;
  const align = tools.get("et_set_alignment").handler;
  await align({ range: "A1", horizontal: "center", vertical: "top" });
  assert.equal(r.HorizontalAlignment, -4108);
  assert.equal(r.VerticalAlignment, -4160);
  await assert.rejects(align({ range: "A1", h: "invalid" }), /无效/);
  await assert.rejects(align({ range: "A1" }), /请指定/);
  const style = tools.get("et_apply_cell_style").handler;
  await style({ range: "A1", styleName: "Accent1" });
  assert.equal(current, "强调文字颜色 1");
  await assert.rejects(style({ range: "A1", styleName: "missing" }), /未能确认/);
  await tools.get("et_unfreeze_panes").handler();
  assert.deepEqual(win, { FreezePanes: false, SplitRow: 0, SplitColumn: 0, Split: false });
});

test("排序键在范围内，按表头偏移，拒绝宿主未实际排序", async () => {
  const { workbook, sheet } = makeWorkbook();
  const { tools } = loadSpreadsheetEnv({ addonApp: { ActiveWorkbook: workbook } });
  const range = { Address: "D3:E6", Column: 4, Row: 3, Columns: { Count: 2 }, Rows: { Count: 4 } };
  const key = { Value2: [[3], [1], [2]] };
  sheet.Range = address => address === range.Address ? range : key;
  sheet.Cells = { Item: (row, col) => ({ Address: (col === 5 ? "E" : "D") + row }) };
  let start;
  sheet.Sort = {
    SortFields: { Clear() {}, Add(cell) { start = cell.Address; } },
    SetRange(r) { assert.equal(r, range); }, Apply() {}
  };
  const sort = keyColumn => tools.get("et_sort_range").handler({ range: range.Address, keyColumn });
  await assert.rejects(sort("E"), /顺序/);
  assert.equal(start, "E4");
  key.Value2 = [[1], [2], [3]];
  await sort("2");
  assert.equal(start, "E4");
  await assert.rejects(sort("F"), /区域/);
});

test("et_save 只保存名称匹配的表格", async () => {
  const { workbook } = makeWorkbook();
  const { tools } = loadSpreadsheetEnv({ addonApp: { ActiveWorkbook: workbook } });
  const save = tools.get("et_save");
  let count = 0;
  workbook.Path = "/test";
  workbook.Save = () => { count++; };
  await assert.rejects(save.handler({ expectedName: "other.xlsx" }), /不匹配/);
  assert.equal(count, 0);
  assert.equal((await save.handler({ expectedName: workbook.Name })).name, workbook.Name);
  assert.equal(count, 1);
});

test("et_list_sheets / et_read_range / et_get_sheet_info 统一从 ET 应用句柄解析工作簿", async () => {
  const { workbook, values } = makeWorkbook();
  const etApp = { ActiveWorkbook: workbook, Selection: { Address: "$A$1" } };
  // 模拟 Mac 上通用句柄拿不到工作簿，只有 ET 专用句柄可用
  const wrongApp = { ActiveWorkbook: null, Workbooks: { Count: 0 } };
  const { tools } = loadSpreadsheetEnv({ apps: { et: etApp }, addonApp: wrongApp });

  const listed = await tools.get("et_list_sheets").handler();
  assert.deepEqual(listed.sheets, ["销售数据"]);
  assert.equal(listed.active, "销售数据");

  const read = await tools.get("et_read_range").handler({ sheet: "销售数据", range: "A1:E5" });
  assert.equal(read.sheet, "销售数据");
  assert.deepEqual(read.values, values);

  const info = await tools.get("et_get_sheet_info").handler();
  assert.equal(info.name, "销售数据");
  assert.equal(info.rowCount, 5);
  assert.equal(info.columnCount, 5);
});

test("wps.EtApplication 专用句柄优先于通用 Application 候选", async () => {
  const { workbook } = makeWorkbook("Sheet1");
  const etApp = { ActiveWorkbook: workbook };
  const wrongApp = { ActiveWorkbook: null };
  const { tools } = loadSpreadsheetEnv({
    addonApp: wrongApp,
    wpsOverrides: { wps: { EtApplication: () => etApp } }
  });

  const listed = await tools.get("et_list_sheets").handler();
  assert.deepEqual(listed.sheets, ["Sheet1"]);
  const read = await tools.get("et_read_range").handler({ sheet: "Sheet1" });
  assert.equal(read.sheet, "Sheet1");
});

test("ActiveWorkbook 为空时回退到 ActiveSheet.Parent", async () => {
  const { workbook, sheet } = makeWorkbook("销售数据");
  const app = {
    get ActiveWorkbook() { return null; },
    ActiveSheet: sheet,
    Selection: { Address: "$A$1" }
  };
  sheet.Parent = workbook;
  const { tools } = loadSpreadsheetEnv({ apps: { et: app } });

  const listed = await tools.get("et_list_sheets").handler();
  assert.deepEqual(listed.sheets, ["销售数据"]);
  const read = await tools.get("et_read_range").handler({ range: "A1:E5" });
  assert.equal(read.sheet, "销售数据");
});

test("ActiveWorkbook 读取抛错时回退到 Workbooks 集合", async () => {
  const { workbook } = makeWorkbook("销售数据");
  const app = {
    get ActiveWorkbook() { throw new Error("not available"); },
    get ActiveSheet() { return null; },
    Workbooks: { Count: 1, Item(i) { return i === 1 ? workbook : null; } }
  };
  const { tools } = loadSpreadsheetEnv({ apps: { et: app } });

  const listed = await tools.get("et_list_sheets").handler();
  assert.deepEqual(listed.sheets, ["销售数据"]);
  const info = await tools.get("et_get_sheet_info").handler({ sheet: "销售数据" });
  assert.equal(info.name, "销售数据");
});

test("仅提供异步 getApplication 时也能解析活动工作簿", async () => {
  const { workbook } = makeWorkbook("销售数据");
  const app = { ActiveWorkbook: workbook, Selection: { Address: "$A$1" } };
  const tools = new Map();
  const sandbox = {
    console,
    WpsAiToolRegistry: { registerTool(def) { tools.set(def.name, def); } },
    WpsAiReadUtils: require("../js/tools/read-utils.js"),
    WpsAiAddon: { async getApplication() { return app; } }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(hostCode, sandbox, { filename: "hosts/spreadsheet.js" });
  vm.runInContext(toolsCode, sandbox, { filename: "tools/spreadsheet.js" });

  const listed = await tools.get("et_list_sheets").handler();
  assert.deepEqual(listed.sheets, ["销售数据"]);
  const read = await tools.get("et_read_range").handler({ range: "A1:E5" });
  assert.equal(read.sheet, "销售数据");
});

test("确实没有打开任何工作簿时仍明确报未检测到活动工作簿", async () => {
  const app = { ActiveWorkbook: null, Workbooks: { Count: 0 } };
  const { tools } = loadSpreadsheetEnv({ apps: { et: app } });

  await assert.rejects(() => tools.get("et_list_sheets").handler(), /未检测到活动工作簿/);
  await assert.rejects(() => tools.get("et_read_range").handler({}), /未检测到活动工作簿/);
  await assert.rejects(() => tools.get("et_get_sheet_info").handler(), /未检测到活动工作簿/);
});
