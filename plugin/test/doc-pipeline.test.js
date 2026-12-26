const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadPipeline() {
  const code = fs.readFileSync(path.join(__dirname, "../js/doc-pipeline.js"), "utf8");
  const sandbox = {
    window: {},
    console,
    Date,
    String,
    Array,
    Object,
    Math,
    JSON,
    Number,
    Set,
    Map,
    RegExp,
    document: {
      createElement(tag) {
        const el = {
          tagName: String(tag).toUpperCase(),
          className: "",
          dataset: {},
          style: {},
          children: [],
          innerHTML: "",
          textContent: "",
          value: "",
          disabled: false,
          appendChild(child) { this.children.push(child); return child; },
          querySelector(sel) {
            if (String(sel).includes("outline-text")) {
              return {
                value: "",
                classList: { add() {}, remove() {} },
                addEventListener() {},
                focus() {}
              };
            }
            return {
              appendChild(child) { this.children = this.children || []; this.children.push(child); },
              children: [],
              value: "",
              textContent: "",
              classList: { add() {}, remove() {} },
              dataset: {},
              addEventListener() {},
              querySelectorAll() { return []; },
              focus() {}
            };
          },
          querySelectorAll() { return []; },
          addEventListener() {},
          classList: { add() {}, remove() {} }
        };
        return el;
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.WpsAiFormatTemplates = {
    getAll() {
      return [
        { id: "default", name: "通用", builtin: true, requirement: "" },
        { id: "contract", name: "合同", builtin: true, requirement: "正式合同" },
        { id: "gov", name: "公文", builtin: true, requirement: "公文" },
        { id: "paper", name: "论文", builtin: true, requirement: "论文" },
        { id: "notice", name: "通知公告", builtin: true, requirement: "通知" }
      ];
    }
  };
  sandbox.WpsAiProviderRegistry = {
    COLOR_SCHEMES: {
      "bold-signal": {
        label: "Bold Signal",
        description: "Pitch",
        design: "对比",
        layoutHints: "cover",
        signatureElement: "橙块",
        primaryColor: "#1A1A1A",
        accentColor: "#FF5722",
        backgroundColor: "#FAFAFA"
      },
      "notebook-tabs": {
        label: "Notebook Tabs",
        description: "报告",
        design: "笔记",
        layoutHints: "sidebar",
        signatureElement: "标签",
        primaryColor: "#1E40AF",
        accentColor: "#B91C1C",
        backgroundColor: "#F8FAFC"
      }
    }
  };
  let savedPipeline = null;
  let clearedTodos = false;
  sandbox.WpsAiConversations = {
    getCurrentId: () => "c-test",
    createNew() {},
    getConversationPipeline() { return savedPipeline; },
    setConversationPipeline(_id, pipeline) { savedPipeline = pipeline; return true; },
    setConversationTodos() { return true; },
    clearConversationTodos() { clearedTodos = true; return true; },
    getConversationTodos() { return { todos: [], meta: { source: "doc_pipeline" } }; }
  };
  vm.runInNewContext(code, sandbox, { filename: "doc-pipeline.js" });
  return {
    api: sandbox.WpsAiDocPipeline,
    getSaved: () => savedPipeline,
    wipeStored: () => { savedPipeline = null; },
    wasTodosCleared: () => clearedTodos
  };
}

test("doc-pipeline 模块挂载", () => {
  const { api } = loadPipeline();
  assert.ok(api);
  assert.equal(typeof api.detectIntent, "function");
  assert.equal(typeof api.start, "function");
  assert.equal(typeof api.detectCancelIntent, "function");
  assert.equal(typeof api.renderWriteResumeGate, "function");
});

test("意图识别：合同文档 / PPT / 排除润色", () => {
  const { api } = loadPipeline();
  const doc = api.detectIntent("帮我写一份劳动合同，包含保密条款", "wps");
  assert.ok(doc);
  assert.equal(doc.kind, "doc");

  const shortDoc = api.detectIntent("写个采购方案", "wps");
  assert.ok(shortDoc);
  assert.equal(shortDoc.kind, "doc");

  const ppt = api.detectIntent("做一份融资路演 PPT", "wpp");
  assert.ok(ppt);
  assert.equal(ppt.kind, "ppt");

  const pptShort = api.detectIntent("帮我做个路演 PPT", "wpp");
  assert.ok(pptShort);

  const rewrite = api.detectIntent("请对全文进行润色", "wps");
  assert.equal(rewrite, null);

  const web = api.detectIntent("写一份方案，参考网上优秀模板", "wps");
  assert.ok(web?.wantWeb);

  assert.equal(api.detectCancelIntent("取消"), true);
  assert.equal(api.detectCancelIntent("算了"), true);
  assert.equal(api.detectCancelIntent("帮我写一份合同"), false);

  const lookup = api.detectIntent("查一下杭州市最新的最低工资标准，整理成三条要点，先不要写进文档。", "wps");
  assert.equal(lookup, null);
  assert.equal(api.detectIntent("整理成三条要点，别写入文档", "wps"), null);
});

test("本地候选：合同优先，PPT 含风格卡", () => {
  const { api } = loadPipeline();
  const docs = api.listLocalCandidates("doc", "写一份采购合同");
  assert.ok(docs.length >= 3);
  assert.equal(docs[0].templateId, "contract");
  assert.equal(docs[0].recommended, true);

  const ppts = api.listLocalCandidates("ppt", "融资路演 BP");
  assert.ok(ppts.length >= 1);
  assert.equal(ppts[0].kind, "ppt");
  assert.equal(ppts[0].recommended, true);
  assert.ok(Array.isArray(ppts[0].swatch));
  assert.ok(ppts[0].swatch.length >= 1);
});

test("阶段推进：选模板 → 大纲 → write prompt", () => {
  const { api, getSaved } = loadPipeline();
  const started = api.start({ kind: "doc", goal: "写一份劳动合同", host: "wps" });
  assert.equal(started.phase, "select_template");
  assert.ok(started.candidates.length);
  assert.equal(api.isGatePhase(started.phase), true);

  const selectedId = started.candidates[0].id;
  const outlined = api.selectCandidate(selectedId);
  assert.equal(outlined.phase, "outline");
  assert.ok(outlined.outline.includes("#"));

  assert.equal(api.confirmOutline("短"), null);

  const writing = api.confirmOutline(outlined.outline);
  assert.equal(writing.phase, "write");
  assert.match(writing.writePrompt, /已确认大纲/);
  assert.equal(getSaved()?.phase, "write");
  assert.equal(api.isResumeWritePhase("write"), true);

  const allow = api.toolWhitelist("write", "wps", { kind: "doc" });
  assert.ok(allow.includes("wps_insert_text"));
  assert.ok(allow.includes("wps_insert_table"));
  assert.ok(allow.includes("wps_replace_paragraph"));
  assert.ok(allow.includes("wps_read_document"));
  assert.ok(!allow.includes("web_fetch"));
  assert.ok(!allow.includes("todo_replace_all"));
  assert.ok(!allow.includes("wps_list_images"));

  const note = api.buildPhaseSystemNote(writing);
  assert.match(note, /只写本轮点名的那一节/);
  assert.match(note, /未完成/);
  assert.ok(note.length < 400);
});

test("现有文档的复合编辑指令不误路由到新文档生成流程", () => {
  const { api } = loadPipeline();
  const compound = [
    "请对当前文档完成以下任务：",
    "1. 将第一段改写为更正式的表述；",
    "2. 将第二段翻译成英文并追加到文末；",
    "3. 在第三段下方插入表格；",
    "4. 润色全文；",
    "5. 生成《AI生成测试》任务报告并追加到文档中。"
  ].join("\n");
  assert.equal(api.detectIntent(compound, "wps"), null);
  assert.equal(api.detectIntent("把第一段改写为更正式的表述", "wps"), null);
  assert.equal(api.detectIntent("翻译第二段并追加到文末", "wps"), null);
  assert.equal(api.detectIntent("在第三段下方插入一个表格", "wps"), null);
  assert.equal(api.detectIntent("直接修改当前文档，不要新建文档", "wps"), null);

  // 真正的新文档请求仍进入生成流程
  assert.equal(api.detectIntent("帮我写一份劳动合同，包含保密条款", "wps")?.kind, "doc");
  assert.equal(api.detectIntent("写个采购方案", "wps")?.kind, "doc");
  assert.equal(api.detectIntent("生成一份周报文档", "wps")?.kind, "doc");
});

test("WPP 下联网找图/搜素材/列出结果等非生成指令不误进 PPT 生成流程", () => {
  const { api } = loadPipeline();
  assert.equal(
    api.detectIntent("不要调用 generate_image。请用 web_image_search 搜索「coffee shop minimal」返回 6 张候选图片，并把 save=true 存到素材库，最后列出找到的图片标题和来源。", "wpp"),
    null
  );
  assert.equal(api.detectIntent("帮我联网找几张科技感背景图存入素材库", "wpp"), null);
  assert.equal(api.detectIntent("请列出当前幻灯片里所有图片", "wpp"), null);
  assert.equal(api.detectIntent("找出每一页的错别字", "wpp"), null);

  // 真正的 PPT 生成请求（含明确禁止生图）仍正常进入 PPT 生成流程
  assert.equal(
    api.detectIntent("帮我做一套 5 页的智能咖啡机产品介绍 PPT，严禁调用 generate_image，配图用 web_image_search", "wpp")?.kind,
    "ppt"
  );
  assert.equal(api.detectIntent("帮我做一套公司年度汇报", "wpp")?.kind, "ppt");
});

test("逐节写入：没写进文档不勾选，写一次才前进一步", () => {
  const { api } = loadPipeline();
  api.start({ kind: "doc", goal: "写一份劳动合同", host: "wps" });
  const id = api.getState().candidates[0].id;
  api.selectCandidate(id);
  api.confirmOutline(api.getState().outline);
  const prompt = api.prepareWriteRun({ reset: true });
  assert.match(prompt, /写第 1\//);
  const stalled = api.advanceWriteCursor(0);
  assert.equal(stalled.cursor, 0);
  assert.ok(stalled.remaining > 1);
  const stepped = api.advanceWriteCursor(1);
  assert.equal(stepped.cursor, 1);
  assert.equal(stepped.remaining, stalled.remaining - 1);
  assert.match(stepped.prompt, /写第 2\//);
});

test("用户消息里的大纲会进闸门，一轮写到后面的标题就不再要下一节", () => {
  const { api } = loadPipeline();
  const goal = ["帮我写一份劳动合同，按这个大纲写：", "", "## 甲乙双方", "甲方", "## 合同期限", "一年", "## 劳动报酬", "月薪"].join("\n");
  api.start({ kind: "doc", goal, host: "wps" });
  api.selectCandidate(api.getState().candidates[0].id);
  assert.match(api.getState().outline, /## 甲乙双方/);
  assert.match(api.getState().outline, /## 劳动报酬/);
  api.confirmOutline(api.getState().outline);
  api.prepareWriteRun({ reset: true });
  const blob = "一、甲乙双方\n甲方为某公司\n二、合同期限\n期限一年\n三、劳动报酬\n月薪 8000";
  const step = api.advanceWriteCursor(3, blob);
  assert.equal(step.remaining, 0);
  assert.equal(step.prompt, "");
});

test("过碎的大纲条目合并成节，一轮只写一块内容", () => {
  const { api } = loadPipeline();
  const md = ["# 合同", "## 甲乙双方", "## 合同期限", "## 工作内容", "岗位职责", "## 劳动报酬", "## 社会保险", "## 解除", "## 附则"].join("\n");
  const sections = api.outlineSections(md);
  assert.ok(sections.length <= 3);
  assert.ok(sections.every((s) => s.body));
  const work = sections.find((s) => s.title.includes("工作内容"));
  assert.ok(work);
  assert.match(work.body, /岗位职责/);
  assert.match(work.body, /劳动报酬/);
  assert.match(work.body, /附则/);
});

test("存盘被冲掉后仍能选中模板进入大纲", () => {
  const { api, wipeStored } = loadPipeline();
  const started = api.start({ kind: "doc", goal: "写一份劳动合同", host: "wps" });
  wipeStored();
  const next = api.selectCandidate(started.candidates[0].id);
  assert.equal(next?.phase, "outline");
  assert.equal(next?.selected?.id, started.candidates[0].id);
  assert.ok(next?.outline);
});

test("取消流程会清掉 pipeline todos", () => {
  const { api, wasTodosCleared } = loadPipeline();
  api.start({ kind: "doc", goal: "写一份通知", host: "wps" });
  api.abort();
  assert.equal(api.getState()?.phase, "aborted");
  assert.equal(wasTodosCleared(), true);
});

test("main.js 注册了 doc-pipeline 脚本", () => {
  const mainJs = fs.readFileSync(path.join(__dirname, "../main.js"), "utf8");
  const fmt = mainJs.indexOf("js/format-templates.js");
  const pipe = mainJs.indexOf("js/doc-pipeline.js");
  const app = mainJs.indexOf("js/app.js");
  assert.ok(pipe > fmt && pipe < app, "doc-pipeline 应在 format-templates 之后、app.js 之前");
});
