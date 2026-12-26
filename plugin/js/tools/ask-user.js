(function registerAskUserTool(global) {
  "use strict";

  const registry = global.WpsAiToolRegistry;
  if (!registry) return;

  const MAX_QUESTIONS = 6;
  const MAX_OPTIONS = 8;

  function clipText(value, max) {
    const s = String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim();
    return s.length > max ? s.slice(0, max) : s;
  }

  // 把模型传来的参数整理成 UI 可直接渲染的结构：限制数量/长度、去重、推荐项排最前。
  function normalize(args) {
    const src = args && typeof args === "object" ? args : {};
    const rawQuestions = Array.isArray(src.questions) ? src.questions : [];
    const questions = [];
    rawQuestions.forEach((raw) => {
      if (questions.length >= MAX_QUESTIONS) return;
      const q = raw && typeof raw === "object" ? raw : {};
      const question = clipText(q.question != null ? q.question : q.text, 500);
      if (!question) return;
      const options = [];
      (Array.isArray(q.options) ? q.options : []).slice(0, MAX_OPTIONS).forEach((opt) => {
        const o = opt && typeof opt === "object" ? opt : { label: opt };
        const label = clipText(o.label != null ? o.label : o.text, 160);
        if (!label || options.some((x) => x.label === label)) return;
        options.push({
          label,
          description: clipText(o.description, 240),
          recommended: o.recommended === true
        });
      });
      // 推荐项排最前（其余保持原顺序）——模型偶尔把推荐项放中间
      const sorted = options.filter((o) => o.recommended).concat(options.filter((o) => !o.recommended));
      const allowCustom = q.allowCustom !== false;
      if (!sorted.length && !allowCustom) return;
      const baseId = clipText(q.id, 40) || `q${questions.length + 1}`;
      const id = questions.some((x) => x.id === baseId) ? `${baseId}-${questions.length + 1}` : baseId;
      questions.push({
        id,
        header: clipText(q.header != null ? q.header : q.title, 60),
        question,
        multiSelect: q.multiSelect === true,
        allowCustom,
        options: sorted
      });
    });
    return { title: clipText(src.title, 160), questions };
  }

  registry.registerTool({
    name: "ask_user_questions",
    hosts: ["*"],
    internal: true,
    // 不碰文档：跳过 Word 的“临时解锁→执行→再锁回去”。否则等用户作答期间文档会一直处于解锁状态。
    noTempUnlock: true,
    description: "Show an interactive confirmation card above the chat input and wait for the user's answer. Supports single-select, multi-select and free-text input (allowCustom). Use this instead of asking questions in plain text whenever you need the user to pick a direction, confirm a plan, or supply missing details before continuing. Returns the user's selections when submitted, or skipped=true when the user skips (then proceed with your recommended defaults and say which assumptions you used).",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["questions"],
      properties: {
        title: { type: "string", description: "Optional short heading shown at the top of the card." },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: MAX_QUESTIONS,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["question"],
            properties: {
              id: { type: "string", description: "Optional stable id, e.g. q1." },
              header: { type: "string", description: "Optional short chip label, e.g. 输出范围." },
              question: { type: "string", description: "The question text shown to the user." },
              multiSelect: { type: "boolean", description: "true = user may pick several options (checkboxes); false/omitted = single choice (radio)." },
              allowCustom: { type: "boolean", description: "Default true. Set false to hide the free-text input." },
              options: {
                type: "array",
                maxItems: MAX_OPTIONS,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["label"],
                  properties: {
                    label: { type: "string", description: "Short option label." },
                    description: { type: "string", description: "Optional one-line explanation." },
                    recommended: { type: "boolean", description: "Mark your recommended option; it is moved to the top and badged." }
                  }
                }
              }
            }
          }
        }
      }
    },
    async handler(args, ctx) {
      const payload = normalize(args);
      if (!payload.questions.length) {
        throw new Error("ask_user_questions 需要至少一个带 question 文本的问题（options 可为空，但此时 allowCustom 不能为 false）");
      }
      const ui = global.WpsAiUI;
      if (!ui || typeof ui.askQuestions !== "function") {
        throw new Error("当前界面不支持确认卡片 ask_user_questions");
      }
      const result = await ui.askQuestions(payload, { signal: ctx && ctx.signal });
      if (!result || result.aborted) {
        throw new Error("用户停止了本轮，未得到确认结果");
      }
      if (result.skipped) {
        return {
          answered: false,
          skipped: true,
          note: "用户跳过了确认：请按你推荐的默认方案继续，并在回复里说明采用了哪些默认假设。"
        };
      }
      return { answered: true, answers: Array.isArray(result.answers) ? result.answers : [] };
    }
  });

  global.WpsAiAskQuestions = { normalize };
})(window);
