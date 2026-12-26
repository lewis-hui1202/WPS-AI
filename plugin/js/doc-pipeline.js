/**
 * WpsAiDocPipeline — 文档 / PPT 生成阶段机
 *
 * 阶段：idle → research → select_template → outline → write → done|aborted
 * 第一版：本地模板优先；聊天卡片选型 + 大纲闸门；可选联网 enrich。
 */
(function attachDocPipeline(global) {
  "use strict";

  const PHASES = Object.freeze([
    "idle", "research", "select_template", "outline", "write", "polish", "done", "aborted"
  ]);

  const PHASE_LABELS = Object.freeze({
    research: "收集模板",
    select_template: "选择样式",
    outline: "确认大纲",
    write: "生成正文",
    polish: "润色排版",
    done: "已完成",
    aborted: "已取消"
  });

  const DOC_STRUCTURES = Object.freeze({
    default: ["标题", "背景与目的", "正文要点", "结论 / 下一步"],
    contract: ["标题", "甲乙方信息", "定义与解释", "权利义务条款", "违约与争议", "签署页"],
    gov: ["标题", "主送 / 抄送", "事由", "事项正文", "要求与时限", "落款"],
    paper: ["标题", "摘要 / 关键词", "引言", "方法 / 论述", "结果与讨论", "结论", "参考文献"],
    notice: ["标题", "前言", "事项列表", "时间地点要求", "落款日期"]
  });

  function now() { return Date.now(); }

  function normalizePhase(phase) {
    const p = String(phase || "idle");
    return PHASES.includes(p) ? p : "idle";
  }

  function normalizeCandidate(raw, index) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || `cand-${index + 1}`).trim();
    const name = String(raw.name || "").trim().slice(0, 40);
    if (!id || !name) return null;
    const swatch = Array.isArray(raw.swatch)
      ? raw.swatch.map((c) => String(c || "").slice(0, 20)).filter(Boolean).slice(0, 3)
      : [];
    return {
      id,
      name,
      kind: raw.kind === "ppt" ? "ppt" : "doc",
      source: String(raw.source || "local").slice(0, 20),
      description: String(raw.description || "").slice(0, 240),
      structure: Array.isArray(raw.structure)
        ? raw.structure.map((x) => String(x).slice(0, 40)).filter(Boolean).slice(0, 12)
        : [],
      templateId: raw.templateId ? String(raw.templateId).slice(0, 60) : id,
      schemeId: raw.schemeId ? String(raw.schemeId).slice(0, 60) : "",
      requirement: String(raw.requirement || "").slice(0, 1000),
      layoutHints: String(raw.layoutHints || "").slice(0, 500),
      refUrl: raw.refUrl ? String(raw.refUrl).slice(0, 300) : "",
      recommended: !!raw.recommended,
      swatch
    };
  }

  function normalizeSection(raw, index) {
    if (!raw || typeof raw !== "object") return null;
    const title = String(raw.title || "").trim().slice(0, 80);
    if (!title) return null;
    return {
      id: String(raw.id || `sec-${index + 1}`).slice(0, 40),
      title,
      body: String(raw.body || "").slice(0, 1500)
    };
  }

  function normalizePipeline(raw) {
    if (!raw || typeof raw !== "object") return null;
    const kind = raw.kind === "ppt" ? "ppt" : (raw.kind === "doc" ? "doc" : null);
    if (!kind) return null;
    const candidates = Array.isArray(raw.candidates)
      ? raw.candidates.map(normalizeCandidate).filter(Boolean).slice(0, 12)
      : [];
    const selected = raw.selected ? normalizeCandidate(raw.selected, 0) : null;
    return {
      id: String(raw.id || `pipe-${now().toString(36)}`),
      kind,
      host: String(raw.host || (kind === "ppt" ? "wpp" : "wps")),
      phase: normalizePhase(raw.phase),
      goal: String(raw.goal || "").slice(0, 500),
      wantWeb: !!raw.wantWeb,
      webEnabled: !!raw.webEnabled,
      candidates,
      selected,
      outline: String(raw.outline || "").slice(0, 12000),
      writePrompt: String(raw.writePrompt || "").slice(0, 20000),
      writeSections: Array.isArray(raw.writeSections)
        ? raw.writeSections.map(normalizeSection).filter(Boolean).slice(0, 12)
        : [],
      writeCursor: Math.max(0, Math.min(12, Number(raw.writeCursor) || 0)),
      updatedAt: Number(raw.updatedAt) || now()
    };
  }

  function detectCancelIntent(text) {
    const raw = String(text || "").trim();
    if (!raw || raw.length > 80) return false;
    const s = raw.replace(/\s+/g, "");
    return /^(取消|算了|不要了|别生成了|停止生成|退出流程|取消生成)[!！。.?？]*$/i.test(s)
      || /^(取消|算了).{0,12}(这次|文档|PPT|ppt|生成|流程)/i.test(s);
  }

  function isGatePhase(phase) {
    const p = normalizePhase(phase);
    return p === "select_template" || p === "outline" || p === "research";
  }

  function isResumeWritePhase(phase) {
    return normalizePhase(phase) === "write";
  }

  // 判断是否是在「编辑当前已有文档」而不是「新建一份文档」。
  // 改写指定段落 / 翻译追加 / 插入表格 / 带编号的多步编辑等复合指令必须留给普通对话工具循环，
  // 不能进「选模板 → 确认大纲 → 逐节写新文档」的阶段机，否则会生成一篇与原文无关的元文档。
  function looksLikeExistingDocEdit(s) {
    const existsRef = /(当前文档|本文档|这篇文档|这个文档|现有文档|已有文档|原文|原段落|原句|原有内容|已有内容|已有段落|选中|选区|光标|第一段|第二段|第三段|第[0-9一二三四五六七八九十]{1,2}段|这段文字|这段话|下面这段|上述段|上文|下文|本段|该段|全文|通篇|整篇)/.test(s);
    const editVerb = /(改写|修改|编辑|替换|替换成|替换为|改成|改为|调整|润色|精简|扩写|重写|翻译|译成|译为|追加|插入|添加|删除|删掉|移到|移动到)/.test(s);
    if (existsRef && editVerb) return true;
    if (/(把|将)(当前文档|本文档|原文|原段落|原句|选中的?|第一段|第二段|第三段|第[0-9一二三四五六七八九十]{1,2}段|这段|这句|本段|上一段|下一段|该段|以上|上述)[^。！？\n]{0,100}(改写|改成|改为|替换|翻译|译成|译为|追加|插入|添加到|移动到|删掉|删除)/.test(s)) return true;
    if (/(修改|编辑|改写|替换|翻译|润色)(当前|这篇|本文|现有|已有|本|该)(文档|段落|原文|选区|文字|内容)/.test(s)) return true;
    if (/(不要|别|无需|不用|不需要|不必|先不|不)(要)?(生成|新建|创建|写|做)(新|一份|一个|一篇)?(文档|大纲|文件)/.test(s)) return true;
    if (/(在|向|往|到)(当前文档|文档|本文|原文|这段|第一段|第二段|第三段|第[0-9一二三四五六七八九十]{1,2}段)(中|里|末尾|文末|段后|下方)?[^。！？\n]{0,20}(插入|添加|追加|写入|改写|替换|翻译)/.test(s)) return true;
    if (/(直接|只)(修改|编辑|改|更新)(当前|这篇|本文|现有)?(文档)?/.test(s)) return true;
    return false;
  }

  function detectIntent(text, host) {
    const raw = String(text || "").trim();
    if (!raw || raw.length > 4000) return null;
    const s = raw.replace(/\s+/g, "");
    const hostNorm = String(host || "");

    // 明确排除：改写/润色已有文、问答、排版已有文档
    if (/(全文|通篇|整篇).{0,6}(改写|润色|扩写|精简|重写)/.test(s)) return null;
    if (/(排版|校对|翻译|总结一下|解释一下|什么意思)/.test(s) && !/(生成|写一份|写个|做一份|做个|制作|创建)/.test(s)) return null;
    if (detectCancelIntent(raw)) return null;
    // 「不要写进文档」里的「写进文档」不是在要求写一份文档。查资料、整理要点也不进生成流程。
    if (/(不要|先别|先不要|别|不用|无需|先不).{0,6}(写|生成|做|写入|写进|写到)/.test(s)) return null;
    if (/(查一下|查一查|查询|搜一下|搜索一下|整理成|列成|列出).{0,24}(要点|几条|三条)/.test(s)
      && !/(写一份|写个|做一份|做个|生成一份|起草)/.test(s)) return null;
    // 对现有文档的改写/替换/翻译/追加/插表格等编辑指令走普通对话工具循环，不新建文档。
    if (looksLikeExistingDocEdit(s)) return null;

    const wantWeb = /(联网|网上|参考网上|搜(索)?模板|找(一些)?模板|优秀模板|参考模板)/.test(s);

    // 明确排除：单纯的联网找图 / 搜图 / 抓网页 / 查素材库指令（没有明确要做 PPT/文档）必须直接走工具调用，
    // 不能被 WPP 宿主误路由进「选样式 → 确认大纲 → 生成幻灯片」流程。
    const isLookupOnly = /(web_image_search|web_fetch|query_materials|搜(索)?(图片|素材|配图|图)|找(图片|素材|配图|图)|查(找|询)?(图片|素材|配图)|存(到|入)素材库)/.test(s);

    const pptHint = /(PPT|ppt|幻灯片|演示文稿|Pitch|路演|BP)/.test(s)
      || hostNorm === "wpp";
    const pptAct = /(生成|做|制作|写|创建|搭建).{0,24}(一份|一个|套|个|几页|一页)?(PPT|ppt|幻灯片|演示文稿|演示|路演|BP)/.test(s)
      || /出(?:一份|一个|一套|份|个|套|几页|一页).{0,16}(PPT|ppt|幻灯片|演示文稿|演示|路演|BP)/.test(s)
      || /(PPT|ppt|幻灯片|演示文稿|路演材料).{0,8}(生成|制作|做)/.test(s)
      || /(帮我做|给我做|做个|整一个).{0,10}(PPT|ppt|幻灯片|路演)/.test(s);

    const docNoun = "文档|合同|协议|公文|通知|公告|方案|报告|纪要|简历|论文|标书|说明书|计划书|策划案|工作总结";
    const docAct = new RegExp(`(写|撰写|生成|起草|拟|做).{0,12}(一份|一个|一篇|份|个)?(${docNoun})`).test(s)
      || new RegExp(`(${docNoun}).{0,8}(写|生成|起草|拟)`).test(s)
      || new RegExp(`(帮我写|给我写|帮写|写个|整一份).{0,24}(${docNoun})`).test(s);

    if (isLookupOnly && !pptAct && !docAct) return null;

    if (hostNorm === "wpp" || (pptHint && pptAct) || (pptAct && !docAct)) {
      if (!pptAct && hostNorm !== "wpp") return null;
      // 在 WPP 宿主下也不能仅凭「列出/找出/输出」里的单个「出」字或工具名 generate_image 触发生成流程；
      // 没显式提到 PPT/幻灯片时，要求出现明确的新建动作词组（带量词或页面词）。
      const implicitPptAct = /(?:帮我|给我)?(?:生成|制作|搭建|做)(?:一份|一套|一个|几页|一页)/.test(s);
      if (hostNorm === "wpp" && !pptAct && !implicitPptAct) return null;
      return { kind: "ppt", goal: raw.slice(0, 500), wantWeb };
    }

    if (docAct && (hostNorm === "wps" || !hostNorm || hostNorm === "wps")) {
      return { kind: "doc", goal: raw.slice(0, 500), wantWeb };
    }
    if (docAct && hostNorm !== "et" && hostNorm !== "pdf") {
      return { kind: "doc", goal: raw.slice(0, 500), wantWeb };
    }
    return null;
  }

  function guessDocTemplateId(goal) {
    const s = String(goal || "");
    if (/合同|协议|契约/.test(s)) return "contract";
    if (/公文|红头|函|通知公告|决定|意见/.test(s)) return "gov";
    if (/论文|综述|开题|学位论文/.test(s)) return "paper";
    if (/通知|公告|启事|通报/.test(s)) return "notice";
    return "default";
  }

  function listLocalDocCandidates(goal) {
    const T = global.WpsAiFormatTemplates;
    // AI 排版主题（tpl.theme）只用于给已有文档排版，不进文档生成选型
    const all = (T?.getAll?.() || []).filter((tpl) => !tpl.theme);
    const preferred = guessDocTemplateId(goal);
    const ranked = all.slice().sort((a, b) => {
      const ap = a.id === preferred ? 0 : 1;
      const bp = b.id === preferred ? 0 : 1;
      return ap - bp;
    });
    return ranked.slice(0, 6).map((tpl, i) => normalizeCandidate({
      id: `doc-${tpl.id}`,
      name: tpl.name,
      kind: "doc",
      source: tpl.builtin ? "local" : "custom",
      description: tpl.requirement || (tpl.builtin ? "内置排版与章节范式" : "自定义模板"),
      structure: DOC_STRUCTURES[tpl.id] || DOC_STRUCTURES.default,
      templateId: tpl.id,
      requirement: tpl.requirement || "",
      recommended: i === 0
    }, i)).filter(Boolean);
  }

  function listLocalPptCandidates(goal) {
    const schemes = global.WpsAiProviderRegistry?.COLOR_SCHEMES || {};
    const entries = Object.keys(schemes).map((id) => ({ id, scheme: schemes[id] }));
    if (!entries.length) {
      return [normalizeCandidate({
        id: "ppt-studio-default",
        name: "Studio 通用",
        kind: "ppt",
        source: "local",
        description: "通用 HTML 模板 + 当前风格预设",
        structure: ["封面", "目录", "章节页", "内容页", "数据页", "结尾"],
        templateId: "studio",
        layoutHints: "优先 wpp_render_html_template preview=true"
      }, 0)].filter(Boolean);
    }
    // 按目标轻量加权：融资/路演偏 bold-signal；品牌偏 electric/dark；报告偏 notebook
    const s = String(goal || "");
    const boost = (id) => {
      if (/融资|路演|Pitch|BP|融资/.test(s) && id === "bold-signal") return -2;
      if (/品牌|代理|发布/.test(s) && (id === "electric-studio" || id === "dark-botanical")) return -2;
      if (/报告|年报|复盘|纪要/.test(s) && id === "notebook-tabs") return -2;
      if (/产品|介绍|友好/.test(s) && id === "pastel-geometry") return -2;
      return 0;
    };
    entries.sort((a, b) => boost(a.id) - boost(b.id));
    return entries.slice(0, 6).map((e, i) => normalizeCandidate({
      id: `ppt-${e.id}`,
      name: e.scheme.label || e.id,
      kind: "ppt",
      source: "local",
      description: `${e.scheme.description || ""}${e.scheme.design ? " · " + e.scheme.design : ""}`.slice(0, 240),
      structure: ["封面", "目录", "章节分隔", "内容页", "数据强调", "结尾致谢"],
      templateId: "studio",
      schemeId: e.id,
      layoutHints: e.scheme.layoutHints || "",
      requirement: e.scheme.signatureElement || "",
      recommended: i === 0,
      swatch: [e.scheme.primaryColor, e.scheme.accentColor, e.scheme.backgroundColor].filter(Boolean)
    }, i)).filter(Boolean);
  }

  function listLocalCandidates(kind, goal) {
    return kind === "ppt" ? listLocalPptCandidates(goal) : listLocalDocCandidates(goal);
  }

  function defaultOutline(state) {
    const selected = state?.selected;
    const goal = state?.goal || "未命名主题";
    const structure = (selected?.structure && selected.structure.length)
      ? selected.structure
      : (state?.kind === "ppt"
        ? ["封面", "目录", "背景", "方案", "数据", "计划", "结尾"]
        : DOC_STRUCTURES.default);
    if (state?.kind === "ppt") {
      const lines = [`# ${goal.slice(0, 40)}`, ""];
      structure.forEach((title, idx) => {
        lines.push(`## ${idx + 1}. ${title}`);
        lines.push(`- 围绕「${goal.slice(0, 24)}」展开 2-4 个要点`);
        lines.push("");
      });
      return lines.join("\n").trim();
    }
    const lines = [`# ${goal.slice(0, 40)}`, ""];
    structure.forEach((title) => {
      lines.push(`## ${title}`);
      lines.push(`- （待写）与「${goal.slice(0, 24)}」相关的要点`);
      lines.push("");
    });
    return lines.join("\n").trim();
  }

  function toolWhitelist(phase, host, opts) {
    const p = normalizePhase(phase);
    const h = String(host || "");
    const web = !!(opts && opts.webEnabled);
    if (p === "research") {
      return web ? ["web_fetch"] : [];
    }
    if (p === "select_template" || p === "outline") return [];
    if (p === "write") {
      // 只留会改文档的工具。读取、图片、todo 的 schema 对本地小模型是纯开销，进度由系统按写入结果勾选。
      if (h === "wpp" || opts?.kind === "ppt") {
        return [
          "wpp_render_html_template", "wpp_render_html_deck",
          "wpp_add_slide", "wpp_replace_shape_text"
        ];
      }
      return [
        "wps_read_document", "wps_insert_text", "wps_insert_table",
        "wps_replace_selection", "wps_replace_paragraph", "wps_insert_page_break"
      ];
    }
    if (p === "polish") {
      return h === "wpp"
        ? ["wpp_apply_style_preset", "wpp_list_slides", "todo_patch"]
        : ["wps_read_document", "wps_replace_selection", "todo_patch"];
    }
    return null; // null = 不限制（非流水线）
  }

  function buildWritePrompt(state) {
    const selected = state.selected;
    const outline = state.outline || defaultOutline(state);
    if (state.kind === "ppt") {
      return [
        "【任务】按已确认的样式与大纲生成正式 PPT。",
        `【用户目标】${state.goal}`,
        `【已选样式】${selected?.name || "默认"}${selected?.schemeId ? `（scheme=${selected.schemeId}）` : ""}`,
        selected?.description ? `【样式说明】${selected.description}` : "",
        selected?.layoutHints ? `【版式提示】${selected.layoutHints}` : "",
        selected?.requirement ? `【视觉签名】${selected.requirement}` : "",
        "",
        "【已确认大纲】",
        outline,
        "",
        "【执行规则】",
        "1. 先 wpp_get_presentation_info + wpp_get_style_preset；若已选 scheme，生成时色板与版式对齐该风格。",
        "2. 生成新页优先 wpp_render_html_template（默认 preview=true）；批量且用户不要预览时可用 wpp_render_html_deck / preview=false。",
        "3. 打开预览后本轮停止，等待用户在弹窗确认。",
        "4. 用 todo_replace_all 拆步骤并持续 todo_patch。",
        "5. 不要再问样式或大纲，直接执行。"
      ].filter(Boolean).join("\n");
    }
    return [
      "【任务】按已确认的模板样式与大纲，在当前 WPS 文字文档中生成正文。",
      `【用户目标】${state.goal}`,
      `【已选模板】${selected?.name || "通用"}（templateId=${selected?.templateId || "default"}）`,
      selected?.requirement ? `【版式要求】${selected.requirement}` : "",
      "",
      "【已确认大纲】",
      outline,
      "",
      "【执行规则】",
      "1. 使用 wps_insert_text / wps_insert_table / wps_replace_paragraph / wps_replace_selection 等工具，内容必须用 blocks 结构化参数。",
      "2. 章节结构严格遵循大纲；不要改用其它模板风格。",
      "3. 系统会按大纲逐节让你写。每一轮只写点名的那一节，写完就停。",
      "4. 不要自己把任务清单全部标完成，清单由系统按实际写入勾选。",
      "5. AI 排版弹窗流程不要擅自触发；本阶段只负责内容生成。",
      "6. " + (global.WpsAiProviderRegistry?.PROMPT_RULES?.reportTruthRule
        || "如实报告：最终答复逐项说明实际结果；只有本轮工具调用成功完成的才算「已完成」，未执行、被拒绝或失败的要求必须明确写「未完成」并说明原因，不要宣称全部完成。")
    ].filter(Boolean).join("\n");
  }

  function buildPhaseSystemNote(state) {
    if (!state) return "";
    const label = PHASE_LABELS[state.phase] || state.phase;
    const allow = toolWhitelist(state.phase, state.host, {
      kind: state.kind,
      webEnabled: !!state.webEnabled
    });
    if (state.phase === "write") {
      return [
        `【逐节写入】目标：${state.goal}`,
        state.selected ? `模板：${state.selected.name}` : "",
        "只写本轮点名的那一节，写进文档后立刻停止。不要写后面的章节，也不要说全文已经写完。",
        "不要调用 todo 工具，不要读取图片。需要定位或核对现有文档时可调用 wps_read_document。",
        "只报告本轮通过工具实际写入/替换的内容；未完成或未执行的要求必须明确写「未完成」，不得宣称已完成。"
      ].filter(Boolean).join("\n");
    }
    return [
      `【文档生成阶段机】当前阶段：${label}（${state.phase}）`,
      `目标：${state.goal}`,
      state.selected ? `已选模板：${state.selected.name}` : "尚未选择模板",
      "请严格停留在当前阶段允许的动作；选型与大纲确认由界面闸门完成，不要跳过闸门直接长文写作。"
    ].join("\n");
  }

  function todosForPhase(state) {
    const phases = [
      { id: "pipe-research", title: "收集模板候选", phase: "research" },
      { id: "pipe-select", title: "选择样式模板", phase: "select_template" },
      { id: "pipe-outline", title: "确认大纲", phase: "outline" },
      { id: "pipe-write", title: state.kind === "ppt" ? "生成幻灯片" : "写入文档", phase: "write" }
    ];
    const order = ["research", "select_template", "outline", "write", "done"];
    const cur = order.indexOf(state.phase);
    return phases.map((p) => {
      const idx = order.indexOf(p.phase);
      let status = "pending";
      if (state.phase === "done") status = "completed";
      else if (state.phase === "aborted") status = "skipped";
      else if (idx < cur) status = "completed";
      else if (idx === cur) status = "in_progress";
      return { id: p.id, title: p.title, status };
    });
  }

  // 对话存盘是异步合并：回包会整表替换内存，偶尔把刚写上的 pipeline 冲掉。
// 卡片还在屏幕上，但 getState() 已经读不到。这里按当前对话留一份内存副本。
  let memoryState = null;
  let memoryConvId = "";

  function currentConvId() {
    try { return String(global.WpsAiConversations?.getCurrentId?.() || ""); } catch (e) { return ""; }
  }

  function persist(state) {
    const Conv = global.WpsAiConversations;
    if (!Conv) return;
    try {
      if (!Conv.getCurrentId?.()) Conv.createNew?.({ docKey: global.WpsAiApp?.getCurrentDocKey?.() || "" });
      Conv.setConversationPipeline?.(null, state);
      // 逐节写作时清单是大纲章节，不能被阶段清单盖掉。
      if (state && state.phase !== "idle" && !(state.writeSections && state.writeSections.length)) {
        Conv.setConversationTodos?.(null, todosForPhase(state), { enabled: true, source: "doc_pipeline" });
      }
    } catch (e) { /* best-effort */ }
  }

  function readStoredState() {
    try {
      return normalizePipeline(global.WpsAiConversations?.getConversationPipeline?.());
    } catch (e) {
      return null;
    }
  }

  function getState() {
    const id = currentConvId();
    const stored = readStoredState();
    if (memoryState && memoryConvId === id) {
      if (!stored || (Number(memoryState.updatedAt) || 0) >= (Number(stored.updatedAt) || 0)) return memoryState;
    }
    memoryState = stored;
    memoryConvId = id;
    return stored;
  }

  function setState(next) {
    const state = normalizePipeline(next);
    const id = currentConvId();
    if (!state) {
      memoryState = null;
      memoryConvId = id;
      try { global.WpsAiConversations?.setConversationPipeline?.(null, null); } catch (e) {}
      return null;
    }
    state.updatedAt = now();
    memoryState = state;
    memoryConvId = id;
    persist(state);
    return state;
  }

  function clear() {
    memoryState = null;
    memoryConvId = currentConvId();
    try {
      global.WpsAiConversations?.setConversationPipeline?.(null, null);
      const cur = global.WpsAiConversations?.getConversationTodos?.();
      if (cur?.meta?.source === "doc_pipeline") {
        global.WpsAiConversations.clearConversationTodos?.(null);
      }
    } catch (e) {}
  }

  function start({ kind, goal, host, wantWeb }) {
    const k = kind === "ppt" ? "ppt" : "doc";
    const candidates = listLocalCandidates(k, goal);
    const state = setState({
      id: `pipe-${now().toString(36)}`,
      kind: k,
      host: host || (k === "ppt" ? "wpp" : "wps"),
      phase: "select_template",
      goal: String(goal || "").slice(0, 500),
      wantWeb: !!wantWeb,
      webEnabled: !!wantWeb,
      candidates,
      selected: null,
      outline: "",
      writePrompt: ""
    });
    return state;
  }

  // 用户消息里已经写了大纲时，闸门里展示这份，而不是模板的通用骨架。
  function outlineFromGoal(goal) {
    const text = String(goal || "").replace(/\r/g, "").trim();
    const headings = text.match(/^#{1,3}\s+\S.+$/gm) || [];
    if (headings.length < 2) return "";
    return text.slice(0, 12000);
  }

  function selectCandidate(candidateId) {
    const state = getState();
    if (!state) return null;
    const selected = state.candidates.find((c) => c.id === candidateId) || null;
    if (!selected) return state;
    const outline = outlineFromGoal(state.goal) || defaultOutline({ ...state, selected });
    return setState({
      ...state,
      selected,
      outline,
      phase: "outline"
    });
  }

  function setOutline(outlineMd) {
    const state = getState();
    if (!state) return null;
    return setState({
      ...state,
      outline: String(outlineMd || "").trim()
    });
  }

  function confirmOutline(outlineMd) {
    const state = getState();
    if (!state || !state.selected) return null;
    const outline = String(outlineMd != null ? outlineMd : state.outline || "").trim();
    if (!outline || outline.length < 8) return null;
    const next = {
      ...state,
      outline,
      phase: "write"
    };
    next.writePrompt = buildWritePrompt(next);
    return setState(next);
  }

  function markDone() {
    const state = getState();
    if (!state) return null;
    return setState({ ...state, phase: "done" });
  }

  function abort() {
    const state = getState();
    if (!state) return null;
    const next = setState({ ...state, phase: "aborted" });
    try {
      const cur = global.WpsAiConversations?.getConversationTodos?.();
      if (cur?.meta?.source === "doc_pipeline") {
        global.WpsAiConversations.clearConversationTodos?.(null);
      }
    } catch (e) {}
    return next;
  }

  function mergeCandidates(extra) {
    const state = getState();
    if (!state) return null;
    const seen = new Set(state.candidates.map((c) => c.id));
    const merged = state.candidates.slice();
    (extra || []).forEach((c, i) => {
      const n = normalizeCandidate(c, i + merged.length);
      if (!n || seen.has(n.id)) return;
      seen.add(n.id);
      merged.push(n);
    });
    return setState({
      ...state,
      webEnabled: true,
      candidates: merged.slice(0, 12),
      phase: "select_template"
    });
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function setActionsBusy(wrap, busy, busyText) {
    if (!wrap) return;
    // 只锁按钮，不锁卡片。卡片 disabled 会整片变成 wait 光标，
    // 点一下后如果下一阶段没画出来，聊天区就一直转圈。
    wrap.querySelectorAll(".tl-pipeline-btn").forEach((el) => {
      el.disabled = !!busy;
    });
    const webBtn = wrap.querySelector('[data-action="web"]');
    if (webBtn && busy && busyText) {
      webBtn.dataset.label = webBtn.dataset.label || webBtn.textContent;
      webBtn.textContent = busyText;
      webBtn.classList.add("loading");
    } else if (webBtn && !busy) {
      if (webBtn.dataset.label) webBtn.textContent = webBtn.dataset.label;
      webBtn.classList.remove("loading");
    }
    const okBtn = wrap.querySelector('[data-action="confirm"]');
    if (okBtn && busy && busyText) {
      okBtn.dataset.label = okBtn.dataset.label || okBtn.textContent;
      okBtn.textContent = busyText;
      okBtn.classList.add("loading");
    } else if (okBtn && !busy) {
      if (okBtn.dataset.label) okBtn.textContent = okBtn.dataset.label;
      okBtn.classList.remove("loading");
    }
  }

  function renderChoiceCards(container, state, handlers) {
    if (!container) return null;
    const h = handlers || {};
    const wrap = document.createElement("div");
    wrap.className = "tl-pipeline-cards";
    wrap.dataset.pipelineId = state?.id || "";
    const title = state?.kind === "ppt" ? "请选择 PPT 视觉样式" : "请选择文档模板样式";
    wrap.innerHTML = `
      <div class="tl-pipeline-head">
        <div class="tl-pipeline-title">${escapeHtml(title)}</div>
        <div class="tl-pipeline-sub">目标：${escapeHtml(state?.goal || "")} · 本地候选优先${state?.webEnabled ? " · 已含联网补充" : ""} · 点击卡片继续</div>
      </div>
      <div class="tl-pipeline-grid"></div>
      <div class="tl-pipeline-actions"></div>
    `;
    const grid = wrap.querySelector(".tl-pipeline-grid");
    (state?.candidates || []).forEach((c) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "tl-pipeline-card" + (c.recommended ? " recommended" : "");
      card.dataset.id = c.id;
      const struct = (c.structure || []).slice(0, 4).map((x) => escapeHtml(x)).join(" · ");
      const swatchHtml = (c.swatch || []).length
        ? `<div class="tl-pipeline-swatch">${c.swatch.map((color) =>
            `<span style="background:${escapeHtml(color)}"></span>`).join("")}</div>`
        : "";
      const badge = c.recommended ? `<span class="tl-pipeline-badge">推荐</span>` : "";
      card.innerHTML = `
        <div class="tl-pipeline-card-top">
          <div class="tl-pipeline-card-name">${escapeHtml(c.name)}</div>
          ${badge}
        </div>
        ${swatchHtml}
        <div class="tl-pipeline-card-desc">${escapeHtml(c.description || "")}</div>
        <div class="tl-pipeline-card-struct">${struct || "结构化章节"}</div>
        <div class="tl-pipeline-card-meta">${escapeHtml(c.source === "web" ? "联网" : c.source === "custom" ? "自定义" : "本地")}</div>
      `;
      card.addEventListener("click", () => {
        if (wrap.dataset.picking === "1") return;
        wrap.dataset.picking = "1";
        wrap.querySelectorAll(".tl-pipeline-card").forEach((n) => n.classList.remove("selected"));
        card.classList.add("selected");
        try {
          h.onSelect?.(c.id);
        } catch (err) {
          wrap.dataset.picking = "";
          h.onError?.(err);
        }
      });
      grid.appendChild(card);
    });
    const actions = wrap.querySelector(".tl-pipeline-actions");
    const btnWeb = document.createElement("button");
    btnWeb.type = "button";
    btnWeb.className = "tl-pipeline-btn";
    btnWeb.dataset.action = "web";
    btnWeb.textContent = "联网找更多样式";
    btnWeb.addEventListener("click", async () => {
      if (btnWeb.disabled) return;
      setActionsBusy(wrap, true, "联网检索中…");
      try {
        await h.onSearchWeb?.();
      } catch (err) {
        h.onError?.(err);
      } finally {
        // 重新渲染会换掉节点；若仍在同一 wrap 上则恢复
        setActionsBusy(wrap, false);
      }
    });
    const btnSkip = document.createElement("button");
    btnSkip.type = "button";
    btnSkip.className = "tl-pipeline-btn ghost";
    btnSkip.dataset.action = "skip";
    btnSkip.textContent = "跳过，用推荐";
    btnSkip.addEventListener("click", () => {
      if (btnSkip.disabled || wrap.dataset.picking === "1") return;
      const fallback = (state?.candidates || []).find((c) => c.recommended)?.id
        || state?.candidates?.[0]?.id;
      if (!fallback) return;
      wrap.dataset.picking = "1";
      const card = wrap.querySelector(`.tl-pipeline-card[data-id="${fallback}"]`);
      card?.classList?.add("selected");
      try {
        h.onSelect?.(fallback);
      } catch (err) {
        wrap.dataset.picking = "";
        h.onError?.(err);
      }
    });
    const btnAbort = document.createElement("button");
    btnAbort.type = "button";
    btnAbort.className = "tl-pipeline-btn ghost";
    btnAbort.dataset.action = "abort";
    btnAbort.textContent = "取消";
    btnAbort.addEventListener("click", () => {
      if (btnAbort.disabled) return;
      h.onAbort?.();
    });
    actions.appendChild(btnWeb);
    actions.appendChild(btnSkip);
    actions.appendChild(btnAbort);
    wrap.setBusy = (busy, text) => setActionsBusy(wrap, busy, text);
    container.appendChild(wrap);
    try { container.scrollTop = container.scrollHeight; } catch (e) {}
    return wrap;
  }

  function renderOutlineGate(container, state, handlers) {
    if (!container) return null;
    const h = handlers || {};
    const wrap = document.createElement("div");
    wrap.className = "tl-pipeline-outline";
    wrap.dataset.pipelineId = state?.id || "";
    wrap.innerHTML = `
      <div class="tl-pipeline-head">
        <div class="tl-pipeline-title">确认大纲后再生成</div>
        <div class="tl-pipeline-sub">样式：${escapeHtml(state?.selected?.name || "")} · 可直接改大纲文本</div>
      </div>
      <textarea class="tl-pipeline-outline-text" rows="14"></textarea>
      <div class="tl-pipeline-outline-hint">至少保留标题与若干章节；内容过短将无法开始生成。</div>
      <div class="tl-pipeline-actions"></div>
    `;
    const ta = wrap.querySelector(".tl-pipeline-outline-text");
    ta.value = state?.outline || defaultOutline(state);
    const hint = wrap.querySelector(".tl-pipeline-outline-hint");
    const actions = wrap.querySelector(".tl-pipeline-actions");
    const btnOk = document.createElement("button");
    btnOk.type = "button";
    btnOk.className = "tl-pipeline-btn primary";
    btnOk.dataset.action = "confirm";
    btnOk.textContent = state?.kind === "ppt" ? "按此生成 PPT" : "按此写入文档";
    btnOk.addEventListener("click", async () => {
      if (btnOk.disabled) return;
      const value = String(ta.value || "").trim();
      if (!value || value.length < 8) {
        ta.classList.add("invalid");
        if (hint) hint.textContent = "大纲太短，请补充章节后再生成。";
        ta.focus();
        return;
      }
      ta.classList.remove("invalid");
      setActionsBusy(wrap, true, state?.kind === "ppt" ? "审校并生成中…" : "开始写入…");
      try {
        await h.onConfirm?.(value);
      } catch (e) {
        setActionsBusy(wrap, false);
        h.onError?.(e);
      }
    });
    ta.addEventListener("input", () => {
      ta.classList.remove("invalid");
      if (hint) hint.textContent = "至少保留标题与若干章节；内容过短将无法开始生成。";
    });
    const btnBack = document.createElement("button");
    btnBack.type = "button";
    btnBack.className = "tl-pipeline-btn ghost";
    btnBack.dataset.action = "back";
    btnBack.textContent = "重选样式";
    btnBack.addEventListener("click", () => {
      if (btnBack.disabled) return;
      h.onBackToSelect?.();
    });
    actions.appendChild(btnOk);
    actions.appendChild(btnBack);
    wrap.setBusy = (busy, text) => setActionsBusy(wrap, busy, text);
    container.appendChild(wrap);
    try { container.scrollTop = container.scrollHeight; } catch (e) {}
    return wrap;
  }

  function renderWriteResumeGate(container, state, handlers) {
    if (!container || !state) return null;
    const h = handlers || {};
    const wrap = document.createElement("div");
    wrap.className = "tl-pipeline-resume";
    wrap.dataset.pipelineId = state.id || "";
    wrap.innerHTML = `
      <div class="tl-pipeline-head">
        <div class="tl-pipeline-title">生成未完成</div>
        <div class="tl-pipeline-sub">样式：${escapeHtml(state.selected?.name || "")} · 可继续按已确认大纲生成</div>
      </div>
      <div class="tl-pipeline-actions"></div>
    `;
    const actions = wrap.querySelector(".tl-pipeline-actions");
    const btnGo = document.createElement("button");
    btnGo.type = "button";
    btnGo.className = "tl-pipeline-btn primary";
    btnGo.textContent = state.kind === "ppt" ? "继续生成 PPT" : "继续写入文档";
    btnGo.addEventListener("click", () => h.onResume?.());
    const btnOutline = document.createElement("button");
    btnOutline.type = "button";
    btnOutline.className = "tl-pipeline-btn ghost";
    btnOutline.textContent = "返回改大纲";
    btnOutline.addEventListener("click", () => h.onBackToOutline?.());
    const btnAbort = document.createElement("button");
    btnAbort.type = "button";
    btnAbort.className = "tl-pipeline-btn ghost";
    btnAbort.textContent = "取消";
    btnAbort.addEventListener("click", () => h.onAbort?.());
    actions.appendChild(btnGo);
    actions.appendChild(btnOutline);
    actions.appendChild(btnAbort);
    container.appendChild(wrap);
    try { container.scrollTop = container.scrollHeight; } catch (e) {}
    return wrap;
  }

  /**
   * 可选联网：用短 tool-loop（仅 web_fetch）归纳 2 条结构候选。
   * 失败则回退为「模型归纳」候选，不阻断选型。
   */
  async function enrichFromWeb(state, opts) {
    const goal = state?.goal || "";
    const kind = state?.kind || "doc";
    const signal = opts?.signal;
    const extra = [];
    const timeoutMs = Number(opts?.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
    let timeoutId = 0;
    const timeout = new Promise((resolve) => {
      timeoutId = setTimeout(resolve, timeoutMs, "timeout");
    });
    try {
      const tools = (global.WpsAiToolRegistry?.listForHost?.(state.host) || [])
        .filter((t) => t.name === "web_fetch");
      if (tools.length && global.WpsAiOpenAI?.runWithTools) {
        const messages = [
          {
            role: "system",
            content: [
              "你在为办公文档/PPT 搜集「结构模板」参考。",
              "最多调用 web_fetch 1 次；不要写正文。",
              "最终只输出 JSON 数组：[{\"id\":\"web-1\",\"name\":\"...\",\"description\":\"...\",\"structure\":[\"...\"],\"refUrl\":\"...\"}]",
              "最多 2 条；name/description 用中文；structure 3-8 项。"
            ].join("\n")
          },
          {
            role: "user",
            content: `类型=${kind}；用户目标：${goal}\n请检索公开的优秀${kind === "ppt" ? "演示文稿结构" : "公文/合同/方案章节结构"}作参考。`
          }
        ];
        let text = "";
        const raced = await Promise.race([
          global.WpsAiOpenAI.runWithTools({
            messages,
            tools,
            maxIterations: 2,
            signal,
            onEvent: async (ev) => {
              if (ev?.type === "assistant_chunk" && ev.fullText) text = ev.fullText;
              if (ev?.type === "assistant_text_end" && ev.text) text = ev.text;
              if (ev?.type === "done" && ev.text) text = ev.text || text;
            }
          }).then(() => text),
          timeout
        ]);
        if (raced === "timeout") text = "";
        else text = String(raced || text || "");
        const m = String(text || "").match(/\[[\s\S]*\]/);
        if (m) {
          const arr = JSON.parse(m[0]);
          if (Array.isArray(arr)) {
            arr.slice(0, 2).forEach((row, i) => {
              extra.push({
                id: row.id || `web-${i + 1}`,
                name: row.name,
                kind,
                source: "web",
                description: row.description,
                structure: row.structure,
                templateId: kind === "ppt" ? "studio" : guessDocTemplateId(goal),
                refUrl: row.refUrl || "",
                requirement: row.refUrl ? `参考：${row.refUrl}` : ""
              });
            });
          }
        }
      }
    } catch (e) {
      /* fall through */
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
    if (!extra.length) {
      extra.push({
        id: `web-fallback-${now().toString(36)}`,
        name: kind === "ppt" ? "叙事弧线型路演" : "问题-方案-计划型方案",
        kind,
        source: "web",
        description: "联网检索暂不可用，改用模型归纳的常见优秀结构（非网页原文）。",
        structure: kind === "ppt"
          ? ["封面钩子", "问题", "洞察", "方案", "证据", "路线图", "问答"]
          : ["背景", "问题定义", "目标", "方案", "实施计划", "风险", "结论"],
        templateId: kind === "ppt" ? "studio" : guessDocTemplateId(goal)
      });
    }
    return mergeCandidates(extra);
  }

  const DOC_WRITE_TOOLS = new Set([
    "wps_insert_text", "wps_replace_selection", "wps_replace_paragraph", "wps_replace_document", "wps_insert_table"
  ]);
  const PPT_WRITE_TOOLS = new Set([
    "wpp_render_html_template", "wpp_render_html_deck", "wpp_add_slide",
    "wpp_replace_shape_text", "wpp_apply_template", "wpp_apply_visual_template"
  ]);

  function outlineSections(md) {
    const text = String(md || "").replace(/\r/g, "");
    const lines = text.split("\n");
    const marks = [];
    lines.forEach((line, i) => {
      const t = line.trim();
      const heading = /^(#{1,3})\s+(.+)$/.exec(t);
      if (heading) {
        marks.push({ i, level: heading[1].length, title: heading[2].trim() });
        return;
      }
      const numbered = /^(?:第[0-9一二三四五六七八九十]{1,3}[章节条款部分]|[0-9]{1,2}[.、)])\s*\S/.exec(t);
      if (numbered) marks.push({ i, level: 2, title: t.slice(0, 80) });
    });
    const use = marks.some((m) => m.level >= 2) ? marks.filter((m) => m.level >= 2) : marks;
    if (!use.length) {
      const title = (text.trim().split("\n").find((l) => l.trim()) || "正文").replace(/^#+\s*/, "").slice(0, 80);
      return [{ id: "sec-1", title, body: text.trim().slice(0, 1500) }];
    }
    const raw = use.map((m, idx) => {
      const end = use[idx + 1] ? use[idx + 1].i : lines.length;
      return {
        title: m.title.replace(/^#+\s*/, "").slice(0, 80),
        body: lines.slice(m.i + 1, end).join("\n").trim()
      };
    }).filter((s) => s.title);
    return mergeShortSections(raw, 12).map((s, idx) => ({
      id: `sec-${idx + 1}`,
      title: s.title.slice(0, 80),
      body: s.body.slice(0, 1500)
    }));
  }

  // 只有标题、没有要点的条目并进前一节，避免一句话也要单独跑一轮模型。
  function mergeShortSections(sections, maxCount) {
    const out = [];
    const fold = (into, title) => {
      into.body = into.body ? `${into.body}\n${title}` : title;
    };
    const leading = [];
    sections.forEach((s) => {
      if (!s.body) {
        const prev = out[out.length - 1];
        if (prev) fold(prev, s.title);
        else leading.push(s.title);
        return;
      }
      const body = leading.length ? `${leading.splice(0).join("\n")}\n${s.body}` : s.body;
      out.push({ title: s.title, body });
    });
    if (leading.length) {
      const last = out[out.length - 1];
      if (last) leading.splice(0).forEach((title) => fold(last, title));
      else out.push({ title: leading[0], body: leading.slice(1).join("\n") });
    }
    if (out.length <= maxCount) return out;
    const kept = out.slice(0, maxCount - 1);
    const rest = out.slice(maxCount - 1);
    kept.push({
      title: rest[0].title,
      body: rest.map((s) => `## ${s.title}\n${s.body}`).join("\n").trim()
    });
    return kept;
  }

  function sectionPrompt(state, section, index, total) {
    const n = index + 1;
    const how = state?.kind === "ppt"
      ? "用一次 wpp_render_html_template 或 wpp_add_slide，只生成这一页。"
      : "本轮按需选择工具：新建内容用一次 wps_insert_text（blocks）追加到文档末尾；需要替换既有段落时先读取定位，再用 wps_replace_paragraph；需要表格用 wps_insert_table。只处理这一节。";
    return [
      `写第 ${n}/${total} 节「${section.title}」，写完就停。`,
      `目标：${state?.goal || ""}`,
      section.body ? `要点：\n${section.body}` : "",
      how
    ].filter(Boolean).join("\n");
  }

  function seedWriteTodos(sections, cursor) {
    const Conv = global.WpsAiConversations;
    if (!Conv?.setConversationTodos) return;
    const list = sections || [];
    const at = Math.max(0, Math.min(list.length, Number(cursor) || 0));
    const todos = list.map((s, i) => ({
      id: s.id || `sec-${i + 1}`,
      title: s.title,
      status: at >= list.length || i < at ? "completed" : (i === at ? "in_progress" : "pending")
    }));
    try {
      Conv.setConversationTodos(null, todos, { enabled: true, source: "doc_pipeline" });
    } catch (e) {}
  }

  function prepareWriteRun(opts) {
    const reset = !!(opts && opts.reset);
    const state = getState();
    if (!state) return "";
    let sections = Array.isArray(state.writeSections) ? state.writeSections : [];
    let cursor = Number(state.writeCursor) || 0;
    if (reset || !sections.length) {
      sections = outlineSections(state.outline || defaultOutline(state));
      cursor = 0;
    }
    if (cursor > sections.length) cursor = sections.length;
    const saved = setState({
      ...state,
      phase: "write",
      writeSections: sections,
      writeCursor: cursor
    });
    seedWriteTodos(sections, cursor);
    if (!saved || cursor >= sections.length) return "";
    const prompt = sectionPrompt(saved, sections[cursor], cursor, sections.length);
    setState({ ...saved, writePrompt: prompt });
    return prompt;
  }

  function countWriteResults(events, kind) {
    const names = kind === "ppt" ? PPT_WRITE_TOOLS : DOC_WRITE_TOOLS;
    return (events || []).filter((ev) => {
      if (!ev || ev.type !== "tool_result" || !names.has(ev.name)) return false;
      if (ev.result && ev.result.ok === false) return false;
      return true;
    }).length;
  }

  function sectionTitleCovered(title, blob) {
    const raw = String(title || "").trim();
    const core = raw.replace(/^(?:第)?[0-9一二三四五六七八九十]{1,3}[章节、.．)\s]+/, "").trim();
    const needle = core.length >= 2 ? core : raw;
    if (needle.length < 2 || !blob) return false;
    return String(blob).includes(needle);
  }

  function advanceWriteCursor(writeCount, writtenText) {
    const state = getState();
    if (!state) return null;
    const sections = Array.isArray(state.writeSections) ? state.writeSections : [];
    let cursor = Number(state.writeCursor) || 0;
    const wrote = Math.max(0, Number(writeCount) || 0);
    if (wrote > 0 && cursor < sections.length) {
      cursor += 1;
      const blob = String(writtenText || "");
      while (cursor < sections.length && sectionTitleCovered(sections[cursor].title, blob)) cursor += 1;
    }
    const saved = setState({ ...state, phase: "write", writeCursor: cursor });
    seedWriteTodos(sections, cursor);
    const section = sections[cursor] || null;
    return {
      remaining: Math.max(0, sections.length - cursor),
      cursor,
      title: section?.title || "",
      prompt: section && saved ? sectionPrompt(saved, section, cursor, sections.length) : ""
    };
  }

  global.WpsAiDocPipeline = {
    PHASES,
    PHASE_LABELS,
    detectIntent,
    detectCancelIntent,
    isGatePhase,
    isResumeWritePhase,
    listLocalCandidates,
    toolWhitelist,
    buildWritePrompt,
    buildPhaseSystemNote,
    defaultOutline,
    normalizePipeline,
    getState,
    setState,
    clear,
    start,
    selectCandidate,
    setOutline,
    confirmOutline,
    markDone,
    abort,
    mergeCandidates,
    enrichFromWeb,
    renderChoiceCards,
    renderOutlineGate,
    renderWriteResumeGate,
    todosForPhase,
    outlineSections,
    prepareWriteRun,
    countWriteResults,
    advanceWriteCursor
  };
})(window);
