(function attachImageTools(global) {
  "use strict";

  const registry = global.WpsAiToolRegistry;
  if (!registry) return;

  async function cacheGeneratedImageResults(results) {
    const out = [];
    for (const item of (Array.isArray(results) ? results : [])) {
      const url = String(item?.url || "").trim();
      if (!/^https?:\/\//i.test(url)) {
        out.push(item);
        continue;
      }
      try {
        const local = await global.WpsAiImageAssets?.ensureLocalImagePath?.(url);
        if (local && local !== url) {
          out.push(Object.assign({}, item, { url: local, sourceUrl: item.sourceUrl || url }));
          continue;
        }
      } catch (e) {
        console.warn("[image] ToAPI 图片本地缓存失败:", e?.message || e);
      }
      out.push(item);
    }
    return out;
  }

  function proxyBase() {
    return global.WpsAiRuntime?.proxyBase?.() || "http://127.0.0.1:3890";
  }

  // 把本地路径 / http(s) URL / dataURL 统一读成 dataURL（供图像编辑与本地抠图使用）。
  async function imageInputToDataUrl(raw, label) {
    const s = String(raw || "").trim();
    if (!s) throw new Error(`缺少${label || "图片"}。`);
    if (/^data:image\//i.test(s)) return s;
    if (/^https?:\/\//i.test(s)) {
      const resp = await fetch(`${proxyBase()}/fetch-remote-image`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: s })
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok || !payload.dataUrl) throw new Error(payload.error || `拉取远程图片失败：${resp.status}`);
      return payload.dataUrl;
    }
    let p = s;
    if (/^file:\/\//i.test(p)) {
      try {
        const u = new URL(p);
        p = decodeURIComponent(u.pathname || "");
        if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
      } catch (e) { /* keep raw */ }
    }
    const resp = await fetch(`${proxyBase()}/load-local-file`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: p })
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload.base64) throw new Error(payload.error || `读取本地图片失败：${resp.status}`);
    return `data:${payload.mediaType || "image/png"};base64,${payload.base64}`;
  }

  async function dataUrlToLocalPath(dataUrl) {
    try {
      const p = await global.WpsAiImageAssets?.ensureLocalImagePath?.(dataUrl);
      if (p) return p;
    } catch (e) { /* fallthrough to upload */ }
    const resp = await fetch(`${proxyBase()}/upload-image`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl })
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload.path) throw new Error(payload.error || `保存图片失败：${resp.status}`);
    return payload.path;
  }

  registry.registerTool({
    name: "generate_image",
    hosts: ["*"],
    description: "调用当前启用的图像渠道（ToAPI 异步任务 / OpenAI 官方 / OpenRouter / 火山方舟 Seedream / 即梦 AI 官方 / Codex 桥接 / Codex OAuth / Boogu 本地）**从零生成**图片，返回图片路径。需要先在「设置 → 图像生成」中启用并配置渠道。生成后通常配合 wps_insert_image（Word）或 wpp_add_picture（PPT）插入。需要基于已有图片改图、去背景/抠图、局部重绘或参考图重绘时，改用 edit_image（generate_image 不接受参考图）。调用前请基于提示词与插入位置的语境自行决定合适的 size（宽高比），用户未显式指定尺寸时不要省略 size；各渠道会自动把比例折算成自己支持的尺寸参数。",
    parameters: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "图像描述，越具体效果越好（≤4000 字符）" },
        size: {
          type: "string",
          description: "宽高比例（不是像素）。**默认必须根据提示词和插入语境自行判断**：封面/横幅/海报/PPT 主图/章节配图用 16:9 或 21:9；正文小插画/竖向人物/手机海报用 9:16 或 2:3；表情包/头像/方形海报/Logo 用 1:1；A4 文档插图横向 3:2、纵向 2:3；4K 只支持 16:9/9:16/2:1/1:2/21:9/9:21。只有用户提示词里明确给了像素或比例时才直接遵从用户值；其它情况都自行结合上下文决策，不要省略。",
          enum: ["1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "21:9", "9:21"]
        },
        resolution: {
          type: "string",
          description: "分辨率档位：1K 最便宜最快，4K 最贵最慢。省略走默认。",
          enum: ["1K", "2K", "4K"]
        },
        n: { type: "integer", minimum: 1, maximum: 4, default: 1, description: "生成几张" },
        model: { type: "string", description: "覆盖默认模型（如不传使用设置中的默认 gpt-image-2）" }
      }
    },
    handler: async ({ prompt, size, resolution, n, model } = {}) => {
      // 生图进度走专用面板（WpsAiImageUI），原文提示词不再被塞进 chat-progress 单行省略号里——
      // 那里只能塞下 20~30 字，多行提示词完全看不清。专用面板里 3 行 line-clamp，正常可读。
      const imageUI = global.WpsAiImageUI;
      // 尺寸优先级：本次调用显式 size（来自生图弹窗/AI 判断）> 设置里的默认比例 > provider 默认。
      const sizeOverride = (global.WpsAiProviderRegistry?.loadSettings?.() || {}).imageSizeOverride;
      let effectiveSize = size;
      if ((!effectiveSize || !String(effectiveSize).trim()) && typeof sizeOverride === "string" && sizeOverride.trim()) {
        effectiveSize = sizeOverride.trim();
      }
      try { imageUI?.start?.({ prompt }); } catch (e) {}
      let succeeded = false;
      try {
        const results = await global.WpsAiImage.generateImage({
          prompt, size: effectiveSize, resolution, n: n || 1, model,
          onProgress: (info) => {
            try { imageUI?.update?.(info || {}); } catch (e) {}
          }
        });
        const cachedResults = await cacheGeneratedImageResults(results);
        succeeded = true;
        try {
          const imageConfig = global.WpsAiProviderRegistry?.getImageConfig?.() || {};
          const settings = global.WpsAiProviderRegistry?.loadSettings?.() || {};
          // 先确保本对话已有 AI 总结的项目名（一对话一次），首张图也能带上项目标签
          try { await global.WpsAiProject?.ensure?.(); } catch (e) {}
          const added = global.WpsAiMaterialLibrary?.addMany?.(cachedResults, {
            prompt,
            size: effectiveSize || imageConfig.defaultSize || "",
            resolution: resolution || imageConfig.defaultResolution || "",
            model: model || imageConfig.model || "",
            providerType: imageConfig.type || "",
            project: settings.currentProject || "",
            source: "generated"
          }) || [];
          // 自动打内容标签（best-effort，不阻塞返回）：用 prompt 走文本模型。
          added.forEach((entry) => {
            global.WpsAiMaterialTagger?.tagImage?.({ prompt })
              .then((tags) => { if (tags && tags.length) global.WpsAiMaterialLibrary?.update?.(entry.id, { tags }); })
              .catch(() => {});
          });
        } catch (e) {
          console.warn("[image] 写入素材库失败:", e?.message || e);
        }
        return {
          count: cachedResults.length,
          images: cachedResults.map((r) => ({ url: r.url, revisedPrompt: r.revisedPrompt }))
        };
      } catch (err) {
        try { imageUI?.fail?.(err?.message || String(err)); } catch (e) {}
        throw err;
      } finally {
        if (succeeded) {
          try { imageUI?.done?.(); } catch (e) {}
        }
      }
    }
  });

  const CUTOUT_PROMPT_RE = /(去(?:掉|除)?背景|移除背景|扣掉背景|抠图|抠出|透明背景|透明底|cutout|remove\s*background|transparent)/i;

  registry.registerTool({
    name: "edit_image",
    hosts: ["*"],
    description: [
      "对已有图片做编辑，返回编辑后的图片本地路径（可直接传给 wps_insert_image / wpp_add_picture 插入）：",
      "  · 去背景 / 抠图：传 background=\"transparent\"（纯去背景可留空 prompt）——优先用本地离线抠图模型，失败或不可用时自动回退当前图像渠道的 AI 编辑；",
      "  · 改图 / 换风格 / 局部重绘：传 prompt（可配 mask 指定重绘区域，白色=重绘，黑色=保留）；",
      "  · 参考图重绘：以 image 为参考，用 prompt 描述要改成什么。",
      "image 支持本地路径、http(s) URL（如 query_materials 返回的 url、generate_image 返回的路径）或 dataURL。",
      "支持编辑的图像渠道：Codex OAuth、Codex 桥接、ToAPI、OpenAI 官方、OpenRouter、火山方舟 Seedream（不支持 mask）；Boogu 本地与即梦 AI 官方只生图不支持编辑（本地抠图不受渠道限制）。",
      "编辑结果会自动存入素材库；不要把编辑后的图片再当作新生成图片重复描述。"
    ].join("\n"),
    parameters: {
      type: "object",
      required: ["image"],
      properties: {
        image: { type: "string", description: "待编辑图片：本地路径、http(s) URL 或 dataURL" },
        prompt: { type: "string", description: "编辑要求，越具体越好，例如「把背景换成浅灰纯色」「改成水彩插画风格」「去掉左下角的水印文字」。纯去背景/抠图可留空。" },
        background: {
          type: "string",
          enum: ["auto", "transparent", "opaque"],
          description: "输出背景：transparent=去背景/抠图输出透明 PNG；opaque=不透明；auto（默认）=按 prompt 判断"
        },
        mask: { type: "string", description: "可选，局部重绘蒙版（白色=重绘区域，黑色=保留），本地路径/URL/dataURL；Codex OAuth 不支持 mask" }
      }
    },
    handler: async ({ image, prompt, background, mask } = {}) => {
      const promptText = String(prompt || "").trim();
      const wantTransparent = background === "transparent"
        || (background !== "opaque" && (!promptText || CUTOUT_PROMPT_RE.test(promptText)));
      const imageDataUrl = await imageInputToDataUrl(image, "图片 image");
      const maskDataUrl = mask ? await imageInputToDataUrl(mask, "蒙版 mask") : undefined;
      const imageUI = global.WpsAiImageUI;
      const progressPrompt = promptText || (wantTransparent ? "抠图（去背景）" : "编辑图片");
      try { imageUI?.start?.({ prompt: progressPrompt }); } catch (e) {}
      let succeeded = false;
      try {
        let url = "";
        let mode = "ai-edit";
        let transparent = false;
        // 纯去背景（无 mask、无其它改图要求）优先本地离线抠图：不挑渠道、输出发丝级透明 PNG。
        const pureCutout = wantTransparent && !mask && (!promptText || CUTOUT_PROMPT_RE.test(promptText));
        if (pureCutout && global.WpsAiLocalMatting?.isSupported?.()) {
          try {
            const png = await global.WpsAiLocalMatting.cutout(imageDataUrl, {});
            url = await dataUrlToLocalPath(png);
            mode = "local-cutout";
            transparent = true;
          } catch (e) {
            console.warn("[edit_image] 本地抠图失败，回退 AI 编辑:", e?.message || e);
          }
        }
        if (!url) {
          const results = await global.WpsAiImage.editImage({
            imageDataUrl,
            prompt: promptText || (wantTransparent
              ? "移除背景，只保留主体，输出透明背景 PNG，主体边缘干净、不要残留背景色。"
              : "编辑这张图片。"),
            maskDataUrl,
            background: wantTransparent ? "transparent" : (background === "opaque" ? "opaque" : undefined),
            onProgress: (info) => { try { imageUI?.update?.(info || {}); } catch (e) {} }
          });
          const r0 = Array.isArray(results) ? results[0] : null;
          if (!r0) throw new Error("图像编辑没有返回可用图片。");
          url = String(r0.url || "").trim();
          if (!url && r0.b64) url = await dataUrlToLocalPath(`data:image/png;base64,${r0.b64}`);
          if (!url) throw new Error("图像编辑没有返回可用图片。");
          if (/^https?:\/\//i.test(url)) {
            try {
              const local = await global.WpsAiImageAssets?.ensureLocalImagePath?.(url);
              if (local && local !== url) url = local;
            } catch (e) { /* 远程 URL 也可直接插入，保留原值 */ }
          }
          transparent = wantTransparent && !r0.transparentUnsupported;
          // 渠道不支持透明底时，用本地抠图把结果再透明化，保证 background=transparent 的承诺成立。
          if (wantTransparent && r0.transparentUnsupported && global.WpsAiLocalMatting?.isSupported?.()) {
            try {
              const outDataUrl = await imageInputToDataUrl(url, "编辑结果");
              const png = await global.WpsAiLocalMatting.cutout(outDataUrl, {});
              url = await dataUrlToLocalPath(png);
              transparent = true;
            } catch (e) {
              console.warn("[edit_image] 编辑结果本地透明化失败:", e?.message || e);
            }
          }
        }
        succeeded = true;
        // 编辑结果入库（best-effort），用户能在素材库里看到并复用。
        try {
          const settings = global.WpsAiProviderRegistry?.loadSettings?.() || {};
          const imageConfig = global.WpsAiProviderRegistry?.getImageConfig?.() || {};
          const added = global.WpsAiMaterialLibrary?.addMany?.([{ url }], {
            prompt: promptText || (mode === "local-cutout" ? "抠图（去背景）" : "编辑图片"),
            model: imageConfig.model || "",
            providerType: imageConfig.type || "",
            project: settings.currentProject || "",
            source: mode === "local-cutout" ? "cutout" : "edit",
            tags: mode === "local-cutout" ? ["抠图", "编辑"] : ["编辑"]
          }) || [];
          added.forEach((entry) => {
            if (!promptText) return;
            global.WpsAiMaterialTagger?.tagImage?.({ prompt: promptText })
              .then((tags) => { if (tags && tags.length) global.WpsAiMaterialLibrary?.update?.(entry.id, { tags }); })
              .catch(() => {});
          });
        } catch (e) {
          console.warn("[edit_image] 写入素材库失败:", e?.message || e);
        }
        return {
          url,
          mode,
          transparent: wantTransparent ? transparent : undefined,
          note: wantTransparent && !transparent ? "当前渠道与本地抠图均未能输出透明底，结果仍为不透明图片。" : undefined
        };
      } catch (err) {
        try { imageUI?.fail?.(err?.message || String(err)); } catch (e) {}
        throw err;
      } finally {
        if (succeeded) {
          try { imageUI?.done?.(); } catch (e) {}
        }
      }
    }
  });
})(window);
