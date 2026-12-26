// 技能（Skills）模块：
// - 内置技能（hardcoded）：针对 WPS 各宿主调好的指令模板（PPT 设计师 / Word 润色 / Excel 数据助手 / PDF 阅读）
// - 用户导入技能：从 .md / .txt 文件读，存 localStorage
// - 启用的技能在 chat 时拼到 system prompt 后面
//
// 数据形状：
//   skill = { id, name, description, content, builtin?: boolean }
//   localStorage:
//     - lingxi_skills_user_v1: { entries: [skill, ...], savedAt }
//     - lingxi_skills_enabled_v1: { ids: [skillId, ...] }
(function attachSkills(global) {
  "use strict";

  const USER_KEY = "lingxi_skills_user_v1";
  const ENABLED_KEY = "lingxi_skills_enabled_v1";
  const CLOUD_KEY = "lingxi_skills_cloud_v1"; // 缓存从 OSS 拉到的云端技能元数据（离线也能列出）
  // 云端技能目录索引（OSS）：{ skills: [{ id, name, description, url|content|contentPath, hostFilter? }] }
  const DEFAULT_CLOUD_SKILLS_URL = "https://llteac-file.oss-cn-hangzhou.aliyuncs.com/wps-ai/skills/index.json";

  // 经本地 proxy 的 /forward/ 转发拉 OSS（避开 WebView 跨域）。返回原始响应体。
  function proxyForward(url) {
    const pre = global.WpsAiRuntime?.forwardPrefix?.() || "http://127.0.0.1:3890/forward/";
    return pre + encodeURIComponent(url);
  }

  // ===== 内置技能（开箱即用，针对 WPS 各宿主场景）=====
  // 所有内置技能正文都放在 plugin/skills/<slug>/SKILL.md，经 contentPath 懒加载；
  // 这里的 name/description/keywords 是模型选技能时唯一能看到的元数据（须与 SKILL.md 保持一致）。
  const BUILTIN = [
    { id: "builtin-portrait-art-direction", name: "人物视觉方案", description: "为文档和演示生成符合场景的人物主题插图或写真方案。", builtin: true, contentPath: "skills/portrait-art-direction/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["人物", "肖像", "写真", "角色形象", "人物插图", "人物配图", "portrait"] },
    { id: "builtin-product-multiview", name: "产品多视图", description: "制作产品多视角概念图；不输出真实 3D 或工程图。", builtin: true, contentPath: "skills/product-multiview/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["多视图", "多视角", "多角度", "三视图", "正面图", "侧面图", "背面图", "multiview"] },
    { id: "builtin-brand-visual-assets", name: "品牌视觉素材", description: "生成产品写真、品牌贴纸和金属 Logo 概念图，遵循已有品牌素材。", builtin: true, contentPath: "skills/brand-visual-assets/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["品牌视觉", "品牌素材", "产品写真", "金属logo", "金属质感", "品牌贴纸", "brand"] },
    { id: "builtin-storyboard-slides", name: "分镜转 PPT", description: "将故事、培训或产品流程编排为连续关键帧与演示页面，不生成视频。", builtin: true, contentPath: "skills/storyboard-slides/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["分镜", "故事板", "关键帧", "镜头", "运镜", "storyboard", "古诗词", "手绘故事", "世界场景"] },
    { id: "builtin-presentation-stickers", name: "演示贴纸素材", description: "为文档和 PPT 制作 3D 卡通或手绘贴纸，按实际工具能力处理透明背景。", builtin: true, contentPath: "skills/presentation-stickers/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["贴纸", "sticker", "3d卡通", "手绘贴纸", "卡通贴纸"] },
    { id: "builtin-product-icon", name: "产品图标设计", description: "为产品方案设计原创应用或功能图标，用于文档和演示。", builtin: true, contentPath: "skills/product-icon/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["图标", "icon", "app图标", "应用图标", "功能图标", "图标设计"] },
    { id: "builtin-article-illustration", name: "文章智能配图", description: "根据文档或选区制作正文插图、文章与报告封面；按任务加载。", builtin: true, contentPath: "skills/article-illustration/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["配图", "插图", "封面", "文章配图", "插画", "illustration"] },
    { id: "builtin-document-cards", name: "长文转卡片", description: "将长文与报告整理为系列卡片或卡片式 PPT，保留原文事实。", builtin: true, contentPath: "skills/document-cards/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["卡片", "长文转卡片", "小红书", "图文卡片", "轮播", "card", "cards"] },
    { id: "builtin-prd-ui-concept", name: "需求文档转 UI 示意图", description: "从 PRD 提炼流程与页面，生成用于评审的 UI 示意图。", builtin: true, contentPath: "skills/prd-ui-concept/SKILL.md", hostFilter: ["wps", "wpp"],
      keywords: ["prd", "ui示意图", "ui界面", "界面示意", "原型图", "线框图", "wireframe", "需求文档转"] },
    { id: "builtin-ppt-designer", name: "PPT 视觉设计师", description: "做 PPT 时遵循专业视觉设计原则：强对比、留白、层级、配色。AI 生成或修改 PPT 时启用。", builtin: true, contentPath: "skills/ppt-designer/SKILL.md", hostFilter: ["wpp"],
      keywords: ["ppt", "幻灯片", "演示文稿", "演示页面", "版式", "视觉设计", "排版", "deck"] },
    { id: "builtin-word-polish", name: "Word 中文润色", description: "改 Word 文档时按中文写作规范润色：简练、主动语态、去口语化、专业措辞。", builtin: true, contentPath: "skills/word-polish/SKILL.md", hostFilter: ["wps"],
      keywords: ["润色", "改写", "措辞", "语病", "文字优化", "语句通顺", "polish"] },
    { id: "builtin-excel-data", name: "Excel 数据助手", description: "处理 Excel 时按数据分析最佳实践：表头清晰、公式规范、命名区域、不破坏原数据。", builtin: true, contentPath: "skills/excel-data/SKILL.md", hostFilter: ["et"],
      keywords: ["excel", "表格", "工作表", "公式", "汇总", "统计", "数据透视", "spreadsheet"] },
    { id: "builtin-pdf-reader", name: "PDF 阅读助手", description: "处理 PDF 文档时按知识工作者节奏：先抓结构、再概要、再深挖；引用具体页码。", builtin: true, contentPath: "skills/pdf-reader/SKILL.md", hostFilter: ["pdf"],
      keywords: ["pdf", "文献", "论文", "扫描件", "阅读"] },
    {
      // HTML 幻灯片设计智能（改写自 nextlevelbuilder/ui-ux-pro-max-skill，MIT）：
      // 只保留对 WPS 演示 freeform 有用的风格配方 / 色板 / 字体 / 版式 / 反 AI 味规则，
      // 去掉原版依赖 Python CLI 查询 CSV 的失效指引与移动端/React Native 内容。
      id: "builtin-ui-ux-pro-max",
      name: "UI/UX Pro Max 设计智能",
      description: "HTML 幻灯片设计智能：风格配方、色板、字体配对、版式与反 AI 味规则；用户指定风格或要求美化 PPT 时启用。来自 nextlevelbuilder/ui-ux-pro-max-skill（MIT）设计知识库改写。",
      builtin: true,
      contentPath: "skills/ui-ux-pro-max/SKILL.md",
      // 只在 PPT 宿主注入；其他宿主聊天不浪费 token
      hostFilter: ["wpp"],
      keywords: ["风格", "极简", "配色", "色板", "设计感", "高级感", "美化", "版式", "视觉", "赛博", "暗黑", "国风", "杂志", "科技感", "设计风格", "minimal", "style"]
    }
  ];

  // 去掉 SKILL.md 开头的 YAML frontmatter（--- ... ---）。正文注入模型时不需要元数据。
  function stripFrontmatter(text) {
    return String(text || "").replace(/^\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, "").trim();
  }

  // 懒加载缓存：内容来源(url/contentPath) → 已 fetch 的 content
  const _contentCache = new Map();
  async function loadContent(skill) {
    if (skill.content) return skill.content;
    const src = skill.url || skill.contentPath;
    if (!src) return "";
    if (_contentCache.has(src)) return _contentCache.get(src);
    try {
      // 绝对 http(s)（云端技能）走 proxy 转发避跨域；相对路径（内置随包）直接取
      const fetchUrl = /^https?:\/\//i.test(src) ? proxyForward(src) : src;
      const resp = await fetch(fetchUrl, { cache: "no-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = stripFrontmatter(await resp.text());
      _contentCache.set(src, text);
      return text;
    } catch (e) {
      console.warn(`[skills] 加载 ${src} 失败:`, e?.message || e);
      return "";
    }
  }

  // ===== 云端技能（从 OSS 目录加载）=====
  // 把一条云端技能原始条目规整成内部 skill 形态；无有效内容来源则返回 null。
  function normalizeCloudSkill(raw) {
    if (!raw) return null;
    const rid = String(raw.id || raw.name || "").trim();
    if (!rid) return null;
    const id = rid.indexOf("cloud-") === 0 ? rid : "cloud-" + rid;
    const out = {
      id,
      name: String(raw.name || rid).trim(),
      description: String(raw.description || "").trim(),
      builtin: false,
      source: "cloud"
    };
    if (typeof raw.content === "string" && raw.content.trim()) out.content = raw.content.trim();
    else if (raw.url) out.url = String(raw.url).trim();
    else if (raw.contentPath) out.contentPath = String(raw.contentPath).trim();
    else return null;
    if (Array.isArray(raw.hostFilter) && raw.hostFilter.length) out.hostFilter = raw.hostFilter.map(String);
    if (Array.isArray(raw.keywords)) {
      const kw = raw.keywords.map((k) => String(k || "").trim()).filter(Boolean);
      if (kw.length) out.keywords = kw;
    }
    return out;
  }

  // 解析云端索引：接受 { skills: [...] } 或直接数组。纯函数。
  function parseCloudIndex(data) {
    const arr = Array.isArray(data) ? data : (Array.isArray(data?.skills) ? data.skills : []);
    const seen = new Set();
    const out = [];
    arr.map(normalizeCloudSkill).forEach((s) => {
      if (!s || seen.has(s.id)) return;
      seen.add(s.id);
      out.push(s);
    });
    return out;
  }

  function readCloudSkills() {
    try {
      const raw = global.WpsAiStore.getItem(CLOUD_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.entries) ? parsed.entries : [];
    } catch (e) { return []; }
  }

  function writeCloudSkills(entries) {
    try { global.WpsAiStore.setItem(CLOUD_KEY, JSON.stringify({ entries, savedAt: Date.now() })); } catch (e) {}
  }

  // 从 OSS 拉云端技能目录，刷新本地缓存。失败回退到缓存（离线可用）。best-effort。
  async function loadCloud(opts) {
    const url = (opts && opts.url)
      || global.WpsAiProviderRegistry?.loadSettings?.().cloudSkillsUrl
      || DEFAULT_CLOUD_SKILLS_URL;
    try {
      const resp = await fetch(proxyForward(url), { cache: "no-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const skills = parseCloudIndex(data);
      writeCloudSkills(skills);
      // 刷新时清掉云端（绝对 URL）的内容缓存，让下次注入拿最新正文，
      // 避免 OSS 同 URL 更新内容后本会话仍用旧缓存。内置的相对 contentPath 缓存不动。
      for (const k of Array.from(_contentCache.keys())) {
        if (/^https?:/i.test(k)) _contentCache.delete(k);
      }
      return skills;
    } catch (e) {
      console.warn("[skills] 云端技能加载失败，用缓存兜底:", e?.message || e);
      return readCloudSkills();
    }
  }

  function readUserSkills() {
    try {
      const raw = global.WpsAiStore.getItem(USER_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.entries) ? parsed.entries : [];
    } catch (e) {
      console.warn("[skills] 读取用户技能失败：", e?.message || e);
      return [];
    }
  }

  function writeUserSkills(entries) {
    try {
      global.WpsAiStore.setItem(USER_KEY, JSON.stringify({ entries, savedAt: Date.now() }));
    } catch (e) {
      console.error("[skills] 写入用户技能失败（localStorage 可能已满）:", e?.message || e);
    }
  }

  // 内置技能默认全部启用 —— 用户装完插件开箱即用，少一步「为什么 AI 不按 PPT 设计师那套来？」
  // 用户不需要的可以在设置 → 技能里逐条关掉。BUILTIN 数组变化时这里也要跟。
  const DEFAULT_ENABLED = BUILTIN.map((s) => s.id);

  function readEnabledIds() {
    try {
      const raw = global.WpsAiStore.getItem(ENABLED_KEY);
      if (!raw) return new Set(DEFAULT_ENABLED);
      const parsed = JSON.parse(raw);
      return new Set(Array.isArray(parsed?.ids) ? parsed.ids : []);
    } catch (e) { return new Set(DEFAULT_ENABLED); }
  }

  function writeEnabledIds(set) {
    try {
      global.WpsAiStore.setItem(ENABLED_KEY, JSON.stringify({ ids: Array.from(set), savedAt: Date.now() }));
    } catch (e) {}
  }

  // 列出全部（内置 → 云端 → 用户自定义）
  function list() {
    return BUILTIN.concat(readCloudSkills()).concat(readUserSkills());
  }

  function get(id) {
    return list().find((s) => s.id === id) || null;
  }

  function isEnabled(id) {
    return readEnabledIds().has(id);
  }

  function setEnabled(id, on) {
    const set = readEnabledIds();
    if (on) set.add(id);
    else set.delete(id);
    writeEnabledIds(set);
  }

  function getEnabledSkills() {
    const set = readEnabledIds();
    return list().filter((s) => set.has(s.id));
  }

  // hostFilter 是否适用于当前宿主。没设 hostFilter / 拿不到宿主 → 视为适用。
  function hostMatches(skill, host) {
    if (!Array.isArray(skill?.hostFilter) || !skill.hostFilter.length) return true;
    return !host || skill.hostFilter.includes(host);
  }

  // 当前宿主可用且已启用的技能（不含正文）。
  function listEnabledForHost(host) {
    return getEnabledSkills().filter((s) => hostMatches(s, host));
  }

  // 匹配用的停用词二元组：这些词在几乎所有描述里出现，命中它们不代表相关。
  const STOP_GRAMS = new Set([
    "文档", "演示", "幻灯", "灯片", "生成", "制作", "内容", "文件", "任务", "使用", "支持",
    "处理", "根据", "帮助", "设计", "图片", "图像", "方案", "用于", "以及", "可以", "需要",
    "进行", "相关", "工作", "美化", "视觉", "专业", "原则", "启用", "实际", "能力", "工具",
    "产品", "用户", "报告", "文章", "文字", "数据", "信息", "场景", "功能", "图表", "结构"
  ]);

  // 把名称/描述切成「中文连续段」和「英文/数字词」再取匹配单元：
  // 中文段取相邻二元组；英文/数字整词保留（如 ppt / ui / icon），不拆成 "pp"/"pt" 这种噪声。
  function bigrams(value) {
    const runs = String(value || "").toLowerCase().match(/[\u3400-\u9fff]+|[a-z0-9]+/g) || [];
    const out = [];
    runs.forEach((run) => {
      if (/^[a-z0-9]+$/.test(run)) {
        if (run.length >= 2) out.push(run);
        return;
      }
      const chars = Array.from(run);
      for (let i = 0; i < chars.length - 1; i += 1) out.push(chars[i] + chars[i + 1]);
    });
    return out;
  }

  // 英文/数字词按整词匹配（避免 icon 命中 silicon），中文按子串匹配。
  function containsTerm(hay, term) {
    if (!term) return false;
    if (/^[a-z0-9]+$/.test(term)) {
      return new RegExp(`(^|[^a-z0-9])${term}([^a-z0-9]|$)`).test(hay);
    }
    return hay.includes(term);
  }

  // 按当前这句话挑技能（只在当前宿主可用、已启用的技能里挑）。
  // 命中规则（任一即算强命中）：
  //   - keywords 里任一关键词出现在文本中（+6/个）
  //   - 技能名整体出现在文本中（+8）
  //   - 名字有 ≥2 个不同二元组命中（老用户/云端技能没有 keywords 时的兜底，如「市场调研写法」）
  // 只有描述二元组零散命中的不算，避免「做个 PPT」把分镜/贴纸全拉出来。
  function matchSkills(text, opts) {
    const host = opts?.host;
    const limit = Math.max(1, Number(opts?.limit) || 4);
    const raw = String(text || "").toLowerCase();
    const compact = raw.replace(/\s+/g, "");
    if (!compact) return [];
    const pool = listEnabledForHost(host);
    const scored = pool.map((s) => {
      const name = String(s.name || "").trim().toLowerCase();
      const desc = String(s.description || "").trim();
      const keywords = Array.isArray(s.keywords) ? s.keywords : [];
      let kwHits = 0;
      keywords.forEach((k) => {
        const kw = String(k || "").trim().toLowerCase();
        if (kw && containsTerm(raw, kw)) kwHits += 1;
      });
      const nameHit = name.length >= 2 && compact.includes(name.replace(/\s+/g, ""));
      const nameHits = new Set(bigrams(name).filter((g) => !STOP_GRAMS.has(g) && containsTerm(raw, g))).size;
      const descHits = new Set(bigrams(desc).filter((g) => !STOP_GRAMS.has(g) && containsTerm(raw, g))).size;
      const score = kwHits * 6 + (nameHit ? 8 : 0) + nameHits * 2 + Math.min(descHits, 2);
      const strong = kwHits > 0 || nameHit || nameHits >= 2;
      return { s, score: strong ? score : 0 };
    }).filter((x) => x.score > 0);
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.s);
  }

  function genId() {
    return "sk-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // 导入用户技能。skill 可以来源于 .md/.txt 解析或直接 JS object。
  // skill: { name (必填), description?, content (必填) }
  function addUser(skill) {
    if (!skill?.name) throw new Error("name 必填");
    if (typeof skill.content !== "string" || !skill.content.trim()) {
      throw new Error("content 必填且非空");
    }
    const entries = readUserSkills();
    const saved = {
      id: genId(),
      name: String(skill.name).trim(),
      description: String(skill.description || "").trim(),
      content: String(skill.content).trim(),
      builtin: false,
      ts: Date.now()
    };
    if (Array.isArray(skill.keywords)) {
      const kw = skill.keywords.map((k) => String(k || "").trim()).filter(Boolean);
      if (kw.length) saved.keywords = kw;
    }
    if (Array.isArray(skill.hostFilter) && skill.hostFilter.length) saved.hostFilter = skill.hostFilter.map(String);
    entries.push(saved);
    writeUserSkills(entries);
    return saved;
  }

  function removeUser(id) {
    const entries = readUserSkills();
    const filtered = entries.filter((e) => e.id !== id);
    writeUserSkills(filtered);
    // 同步清掉 enabled
    const set = readEnabledIds();
    if (set.delete(id)) writeEnabledIds(set);
  }

  // 更新一条用户技能（AI 用 save_skill 持续优化技能时走这里）。id 不在用户技能里 → 返回 null。
  function updateUser(id, patch) {
    const entries = readUserSkills();
    const idx = entries.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const cur = entries[idx];
    if (patch && patch.name != null && String(patch.name).trim()) cur.name = String(patch.name).trim();
    if (patch && patch.description != null) cur.description = String(patch.description).trim();
    if (patch && patch.content != null && String(patch.content).trim()) cur.content = String(patch.content).trim();
    if (patch && Array.isArray(patch.keywords)) {
      const kw = patch.keywords.map((k) => String(k || "").trim()).filter(Boolean);
      if (kw.length) cur.keywords = kw;
      else delete cur.keywords;
    }
    if (patch && Array.isArray(patch.hostFilter)) {
      const hf = patch.hostFilter.map((h) => String(h || "").trim()).filter(Boolean);
      if (hf.length) cur.hostFilter = hf;
      else delete cur.hostFilter;
    }
    cur.ts = Date.now();
    writeUserSkills(entries);
    return cur;
  }

  // markdown 解析：支持开头 frontmatter（--- name: ... description: ... ---）+ 剩余内容
  // 不带 frontmatter 时整篇当 content，name 用 # 标题或文件名
  function parseMarkdownSkill(text, filename) {
    const s = String(text || "");
    const fmMatch = s.match(/^---\s*\n([\s\S]+?)\n---\s*\n([\s\S]*)$/);
    let name = "";
    let description = "";
    let content = s;
    if (fmMatch) {
      const front = fmMatch[1];
      content = fmMatch[2];
      front.split(/\r?\n/).forEach((line) => {
        const m = line.match(/^([A-Za-z_-]+)\s*:\s*(.+)$/);
        if (!m) return;
        const k = m[1].toLowerCase();
        const v = m[2].trim().replace(/^["']|["']$/g, "");
        if (k === "name") name = v;
        else if (k === "description") description = v;
      });
    }
    if (!name) {
      // 找第一个 # 标题
      const h1 = content.match(/^#\s+(.+)$/m);
      if (h1) name = h1[1].trim();
    }
    if (!name && filename) {
      name = filename.replace(/\.(md|txt|markdown)$/i, "");
    }
    if (!name) name = "未命名技能";
    return { name, description, content: content.trim() };
  }

  // 拿"启用的技能"并把每条的真实 content 解析出来（contentPath 形式的会 fetch）。
  // 给 chat 路径用——它的 system prompt 是 async 构造的，所以这里 async 直接拿全文。
  // opts.host: 当前宿主名（wps/wpp/et/pdf）。skill.hostFilter 设了且不包含此 host → 跳过
  async function getEnabledSkillsWithContent(opts) {
    const host = opts?.host;
    const skills = listEnabledForHost(host);
    const out = [];
    for (const s of skills) {
      const content = await loadContent(s);
      if (!content) continue;
      out.push({ id: s.id, name: s.name, description: s.description, content });
    }
    return out;
  }

  global.WpsAiSkills = {
    list,
    get,
    isEnabled,
    setEnabled,
    getEnabledSkills,
    listEnabledForHost,
    hostMatches,
    getEnabledSkillsWithContent,
    matchSkills,
    addUser,
    updateUser,
    removeUser,
    parseMarkdownSkill,
    stripFrontmatter,
    loadContent,
    loadCloud,
    parseCloudIndex,
    readCloudSkills,
    _builtinIds: BUILTIN.map((b) => b.id),
    _builtin: BUILTIN
  };
})(window);
