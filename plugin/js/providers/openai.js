(function attachOpenAIProvider(global) {
  "use strict";

  // 端口由 WpsAiRuntime 在启动时探测得出（默认 3890；被占时自动切到 3891.. 上限 20 个）。
  // 这里每次调用都现拿，不缓存模块级常量——因为探测是异步的，模块加载时还可能未完成。
  function proxyForwardPrefix() {
    return (global.WpsAiRuntime?.forwardPrefix?.() || "http://127.0.0.1:3890/forward/");
  }

  function resolveBase(config) {
    const base = (config.baseUrl || "").replace(/\/+$/, "");
    if (!base) {
      throw new Error("请在设置中填写 OpenAI 兼容服务的 Base URL。");
    }
    if (config.useProxy === false) {
      return base;
    }
    return proxyForwardPrefix() + encodeURIComponent(base);
  }

  function allowsEmptyApiKey(config) {
    const text = `${config.id || ""} ${config.label || ""} ${config.baseUrl || ""}`.toLowerCase();
    return text.includes("ollama") || /(^|[/:])11434(\/|$)/.test(text);
  }

  function isOllamaConfig(config) {
    const text = `${config.id || ""} ${config.label || ""} ${config.baseUrl || ""}`.toLowerCase();
    return text.includes("ollama") || /(^|[/:])11434(\/|$)/.test(text);
  }

  function ollamaApiBase(config) {
    const raw = String(config.baseUrl || "").replace(/\/+$/, "").replace(/\/v1$/i, "");
    if (!raw) return "";
    return config.useProxy === false ? raw : proxyForwardPrefix() + encodeURIComponent(raw);
  }

  function devLog(tag, message, data) {
    try { global.WpsAiLog?.dev?.(tag, message, data); } catch (e) {}
    if (!global.WpsAiLog?.dev) {
      try { console.log(`[lingxi-dev][${tag}] ${message}`, data || ""); } catch (e) {}
    }
  }

  function isAzureConfig(config) {
    return config && config.type === "azure";
  }

  // Azure OpenAI 的 chat/completions 走「部署名 + api-version」这套 URL，鉴权用 api-key 头（非 Bearer）。
  // 响应体和标准 OpenAI 完全一致，所以只在「请求端」分叉，解析逻辑整段复用。
  function azureApiVersion(config) {
    return config.apiVersion || "2024-10-21";
  }

  // chat/completions 端点（Azure 感知）。Azure 用选中的 model 当部署名（deployment），
  // 也可用 config.deployment 显式覆盖（部署名和模型名不一致时）。
  function chatCompletionsUrl(config, model) {
    const b = resolveBase(config);
    if (isAzureConfig(config)) {
      const dep = encodeURIComponent(config.deployment || model || config.defaultModel || "");
      return `${b}/openai/deployments/${dep}/chat/completions?api-version=${encodeURIComponent(azureApiVersion(config))}`;
    }
    return `${b}/chat/completions`;
  }

  // 流式 delta.content 兼容：绝大多数服务发字符串，但少数网关（含部分 Azure / 聚合器）
  // 把它发成分片数组 [{type:"text",text:"…"}]。不兼容会整段丢字，这里统一压平成字符串。
  function deltaContentToString(content) {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content.map((p) => (typeof p === "string" ? p : (typeof p?.text === "string" ? p.text : ""))).join("");
    }
    return "";
  }

  function buildHeaders(config, { stream = false } = {}) {
    if (!config.apiKey && !allowsEmptyApiKey(config)) {
      throw new Error("请在设置中填写 API Key。");
    }
    const headers = {
      "Content-Type": "application/json"
    };
    if (config.apiKey) {
      // Azure OpenAI 用 api-key 头；其余 OpenAI 兼容端点用 Authorization: Bearer。
      if (isAzureConfig(config)) headers["api-key"] = config.apiKey;
      else headers.Authorization = `Bearer ${config.apiKey}`;
    }
    if (stream) {
      headers.Accept = "text/event-stream";
    }
    return headers;
  }

  // 流式请求发送。默认带 stream_options.include_usage（为了 token 统计），
  // 但少数严格校验请求体的 OpenAI 兼容网关不认这个字段会直接回 400，导致对话整个失败。
  // 因此：先带着发；若回 400，去掉 stream_options 重试一次——对话优先，丢失的只是该网关的 token 统计。
  // makeBody(includeUsage, dropToolChoice, dropTemperature, dropThinking, dropParallel, dropReasoning)
  // 需返回请求体对象；由调用方决定 model/messages 等其余字段。
  // 严格网关拒绝可选字段时按错误文本降级重试，对话不被一个可选字段搞挂：
  //   - stream_options.include_usage：老网关不认
  //   - tool_choice：思考模式只接受 auto，强制 required / 指定函数会 400
  //   - parallel_tool_calls：部分中转不认这个字段
  //   - reasoning_content：新一轮用户消息不该带上一轮的思考；错误说不允许时剔掉重试
  //   - thinking / reasoning_effort / chat_template_kwargs：网关不认思考参数
  //   - temperature：推理模型只认 temperature=1
  async function postStream(url, config, makeBody, signal) {
    const attempt = (includeUsage, dropToolChoice, dropTemperature, dropThinking, dropParallel, dropReasoning) => fetch(url, {
      method: "POST",
      headers: buildHeaders(config, { stream: true }),
      body: JSON.stringify(makeBody(includeUsage, dropToolChoice, dropTemperature, dropThinking, dropParallel, dropReasoning)),
      signal
    });
    const response = await attempt(true, false, false, false, false, false);
    if (response.ok || response.status !== 400) return response;

    let errText = "";
    try { errText = await response.clone().text(); } catch (e) {} // clone 不可用 → 按 include_usage 处理
    // 只在错误确实指向某个可选参数时才去掉它。别的 400（密钥错/模型名错）只降一次 include_usage。
    const blamesTemperature = /temperature/i.test(errText);
    const blamesParallel = /parallel_tool_calls/i.test(errText);
    const blamesReasoningContent = /reasoning_content/i.test(errText);
    const reasoningForbidden = blamesReasoningContent
      && /not allowed|unexpected|unknown|must not|extra|unrecognized|invalid|unsupported/i.test(errText);
    const blamesToolChoice = !blamesParallel && (/tool_choice/i.test(errText)
      || (/thinking/i.test(errText) && /tool/i.test(errText)));
    // reasoning_content 不算 thinking 参数。错误文本带 reasoning 时不能把思考开关一并删掉。
    const blamesThinking = !blamesTemperature && !blamesToolChoice && !blamesParallel && !blamesReasoningContent
      && /thinking|reasoning_effort|chat_template_kwargs|enable_thinking/i.test(errText);
    // [带 include_usage?, 去掉 tool_choice?, 去掉 temperature?, 去掉 thinking?, 去掉 parallel?, 去掉 reasoning_content?]
    let ladder;
    if (blamesTemperature) ladder = [[true, false, true, false, false, false], [false, false, true, false, false, false]];
    else if (blamesToolChoice) ladder = [[true, true, false, false, false, false], [false, true, false, false, false, false]];
    else if (blamesParallel) ladder = [[true, false, false, false, true, false], [false, false, false, false, true, false]];
    else if (reasoningForbidden) ladder = [[true, false, false, false, false, true], [false, false, false, false, false, true]];
    else if (blamesThinking) ladder = [[true, false, false, true, false, false], [false, false, false, true, false, false]];
    else ladder = [[false, false, false, false, false, false]];
    for (const [usage, dropTc, dropTemp, dropThink, dropParallel, dropReasoning] of ladder) {
      const retry = await attempt(usage, dropTc, dropTemp, dropThink, dropParallel, dropReasoning).catch(() => null);
      if (retry && retry.ok) return retry;
    }
    return response;
  }

  // ---- 单轮请求遇到限流 / 5xx 时的等待重试 ----
  // 工具已经执行过后，下一轮请求被上游限流（网关常见 429 + reset_at），不能把半截结果直接丢给用户：
  // 按上游给的恢复时间睡一会儿，再把同一轮请求发出去。等太久（超过上限）才把错误抛出来。
  const ITERATION_HTTP_RETRY_MAX = 3;
  const ITERATION_HTTP_RETRY_MAX_WAIT_MS = 90000;

  function isRetryableHttpStatus(status) {
    return status === 408 || status === 409 || status === 425 || status === 429
      || status === 500 || status === 502 || status === 503 || status === 504
      || status === 520 || status === 521 || status === 522 || status === 524 || status === 529;
  }

  // 保留 HTTP 状态码与上游 error.code / reset_at：错误分类（限流 vs 额度）和重试都要用，
  // 只抛 payload.error.message 会把「429」丢掉，调用方认不出是限流。
  function httpErrorFromResponse(response, payload) {
    const status = Number(response?.status) || 0;
    const info = payload && payload.error && typeof payload.error === "object" ? payload.error : (payload || {});
    const detail = (payload && payload.error && payload.error.message)
      || (typeof payload?.message === "string" ? payload.message : "");
    const err = new Error(detail ? `请求失败：${status} ${detail}` : `请求失败：${status}`);
    err.status = status;
    if (info.code) err.code = String(info.code);
    if (info.type) err.type = String(info.type);
    const resetAt = Number(info.reset_at);
    if (Number.isFinite(resetAt)) err.resetAt = resetAt;
    return err;
  }

  // 上游建议的等待时长：优先 reset_at（毫秒或秒级时间戳），其次 retry_after / Retry-After 头，最后指数退避。
  function retryAfterMsOf(response, errPayload, attemptIndex) {
    const info = errPayload && errPayload.error && typeof errPayload.error === "object" ? errPayload.error : (errPayload || {});
    const resetAtRaw = Number(info.reset_at);
    if (Number.isFinite(resetAtRaw) && resetAtRaw > 0) {
      const resetAtMs = resetAtRaw < 1e12 ? resetAtRaw * 1000 : resetAtRaw;
      const delta = resetAtMs - Date.now();
      return delta > 0 ? delta + 400 : 800;
    }
    const retryAfter = Number(info.retry_after);
    if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000 + 400;
    try {
      const header = Number(response?.headers?.get?.("retry-after"));
      if (Number.isFinite(header) && header > 0) return header * 1000 + 400;
    } catch (e) {}
    return Math.min(1000 * Math.pow(2, attemptIndex), 8000);
  }

  function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
      let timer = null;
      const onAbort = () => {
        if (timer) clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      timer = setTimeout(() => {
        try { signal?.removeEventListener?.("abort", onAbort); } catch (e) {}
        resolve();
      }, ms);
      try { signal?.addEventListener?.("abort", onAbort, { once: true }); } catch (e) {}
    });
  }

  function fallbackModels() {
    return [
      "gpt-4o",
      "gpt-4o-mini",
      "gpt-4.1",
      "gpt-4.1-mini",
      "gpt-3.5-turbo"
    ];
  }

  function modelRecordId(m) {
    return typeof m === "string" ? m : (m && (m.id || m.name || m.slug));
  }

  function textOfModelRecord(m) {
    if (typeof m === "string") return m;
    if (!m || typeof m !== "object") return "";
    const parts = [
      m.id, m.name, m.slug, m.type, m.object, m.mode, m.category, m.family,
      m.endpoint, m.endpoints, m.task, m.tasks, m.owned_by, m.description,
      m.modalities, m.input_modalities, m.output_modalities,
      m.capabilities && Object.keys(m.capabilities).filter((k) => m.capabilities[k]).join(" ")
    ];
    return parts.flatMap((x) => Array.isArray(x) ? x : [x]).filter(Boolean).join(" ").toLowerCase();
  }

  function modelNameLooksImage(id) {
    const s = String(id || "").toLowerCase();
    return /\b(dall[-_ ]?e|gpt[-_ ]?image|imagen|imagegen|image[-_ ]?generation|text[-_ ]?to[-_ ]?image|flux|stable[-_ ]?diffusion|sdxl|sd3|midjourney|recraft|ideogram|seedream|jimeng)\b/.test(s);
  }

  function modelNameLooksVideo(id) {
    const s = String(id || "").toLowerCase();
    return /\b(sora|veo|video[-_ ]?generation|text[-_ ]?to[-_ ]?video|runway|kling|pika|hailuo|wan[-_ ]?\d|luma|ray[-_ ]?2)\b/.test(s);
  }

  function recordLooksImage(m) {
    const id = modelRecordId(m);
    const text = textOfModelRecord(m);
    return modelNameLooksImage(id)
      || /(^|\W)(image_generation|image-generation|images\/generations|image_generation_model|text_to_image|text-to-image)(\W|$)/.test(text)
      || (/(\bimage\b|\bimages\b)/.test(text) && !/vision|image[_-]?input|multimodal|vl\b/.test(text) && !/chat|text/.test(text));
  }

  function recordLooksVideo(m) {
    const id = modelRecordId(m);
    const text = textOfModelRecord(m);
    return modelNameLooksVideo(id)
      || /(^|\W)(video_generation|video-generation|videos\/generations|text_to_video|text-to-video)(\W|$)/.test(text)
      || (/\bvideo\b/.test(text) && !/chat|text/.test(text));
  }

  function recordLooksAudioOnly(m) {
    const text = textOfModelRecord(m);
    return /(^|\W)(audio|speech|tts|transcription|whisper)(\W|$)/.test(text)
      && !/chat|text|multimodal/.test(text);
  }

  function recordLooksChat(m) {
    if (recordLooksImage(m) || recordLooksVideo(m) || recordLooksAudioOnly(m)) return false;
    if (typeof m === "string") return true;
    const text = textOfModelRecord(m);
    if (/(^|\W)(chat|chat_completions|chat-completions|messages|text|language|llm)(\W|$)/.test(text)) return true;
    if (/vision|multimodal|vl\b/.test(text) && !recordLooksImage(m) && !recordLooksVideo(m)) return true;
    // 兼容很多 OpenAI-compatible /models 只返回 { id, object:"model" } 的服务。
    return true;
  }

  function normalizeModelIds(payload, kind = "any") {
    const source = Array.isArray(payload)
      ? payload
      : payload.data || payload.models || payload.items || [];
    const filtered = source.filter((m) => {
      if (kind === "chat") return recordLooksChat(m);
      if (kind === "image") return recordLooksImage(m);
      if (kind === "video") return recordLooksVideo(m);
      return true;
    });
    return filtered
      .map(modelRecordId)
      .filter((id) => typeof id === "string")
      .sort((a, b) => a.localeCompare(b));
  }

  function arrayHasCapability(list, name) {
    return (list || []).some((item) => String(item || "").toLowerCase() === name);
  }

  function ollamaShowToCapabilities(payload) {
    const caps = Array.isArray(payload?.capabilities) ? payload.capabilities : [];
    return {
      image: arrayHasCapability(caps, "vision"),
      thinking: arrayHasCapability(caps, "thinking"),
      tools: arrayHasCapability(caps, "tools"),
      pdf: arrayHasCapability(caps, "pdf") || arrayHasCapability(caps, "document")
    };
  }

  async function refreshOllamaCapabilityOverrides(config, models) {
    if (!isOllamaConfig(config) || !models.length) return;
    const root = ollamaApiBase(config);
    if (!root) return;
    const records = await Promise.all(models.map(async (modelId) => {
      try {
        const response = await fetch(`${root}/api/show`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: modelId })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || `Ollama /api/show ${response.status}`);
        return { modelId, capabilities: ollamaShowToCapabilities(payload) };
      } catch (error) {
        devLog("ollama.capabilities.error", "failed to read Ollama model capabilities", {
          providerId: config.id,
          model: modelId,
          error: error?.message || String(error)
        });
        return null;
      }
    }));
    global.WpsAiCapabilities?.setCapabilityOverrides?.(config.id || "", records.filter(Boolean));
  }

  global.WpsAiModelFilters = Object.assign({}, global.WpsAiModelFilters || {}, {
    filterChatModels(modelsOrPayload) { return normalizeModelIds(modelsOrPayload, "chat"); },
    filterImageModels(modelsOrPayload) { return normalizeModelIds(modelsOrPayload, "image"); },
    filterVideoModels(modelsOrPayload) { return normalizeModelIds(modelsOrPayload, "video"); },
    classify(model) {
      if (recordLooksImage(model)) return "image";
      if (recordLooksVideo(model)) return "video";
      if (recordLooksAudioOnly(model)) return "audio";
      if (recordLooksChat(model)) return "chat";
      return "unknown";
    }
  });

  // OpenAI chat/completions 引用 PDF 必须先把 base64 上传到 Files API 拿 file_id。
  // 通过本地 proxy /openai-file-upload 走（避免 multipart 在浏览器里手搓）。
  // 缓存：同一份 base64 + provider 只上传一次，复用 file_id。
  const fileIdCache = new Map(); // hash(apiKey+baseUrl+全量base64) → file_id
  // 修 B39：双哈希（两个不同种子）降低碰撞率，且对全量内容取哈希，不再只取前 256 字符。
  function fullHash(s) {
    let h1 = 0x811c9dc5, h2 = 0;
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      h1 = (h1 ^ c) * 0x01000193 | 0;
      h2 = (h2 * 31 + c) | 0;
    }
    return ((h1 >>> 0).toString(16)) + (h2 >>> 0).toString(16) + ":" + s.length;
  }

  async function ensureFileId({ config, base64, filename }) {
    // 修 B39：缓存键纳入 apiKey（换账号/换 org 后旧 file_id 会 404/无权限，不能复用），
    // 并对全量 base64 取哈希（旧的只取前 256 字符会让同头部同长度的不同文件命中同一个错误 file_id）。
    const key = (config.baseUrl || "") + "::" + fullHash(config.apiKey || "") + "::" + fullHash(base64);
    if (fileIdCache.has(key)) return fileIdCache.get(key);
    const res = await fetch(global.WpsAiRuntime.proxyUrl("/openai-file-upload"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: (config.baseUrl || "").replace(/\/+$/, ""),
        apiKey: config.apiKey,
        base64, filename: filename || "file.pdf", purpose: "user_data"
      })
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error?.message || payload.error || `上传文件失败：${res.status}`);
    const fileId = payload.id;
    if (!fileId) throw new Error("Files API 未返回 file_id");
    fileIdCache.set(key, fileId);
    return fileId;
  }

  // OpenAI 官方需要走 Files API，其他 OpenAI 兼容服务（DeepSeek/Kimi/Ollama 等）多数没有
  // /v1/files 端点，强行上传会 404。这里按 baseUrl 选路径：
  //   - api.openai.com 域名：上传 → 拿 file_id → 替换 part.file.file_id
  //   - 其他域名：保持 inline file_data，让 provider 自行处理（支持的会消化，不支持的会回 4xx）
  function isOfficialOpenAI(baseUrl) {
    return /(^|\/\/)api\.openai\.com\b/i.test(String(baseUrl || ""));
  }

  async function resolveAttachments(messages, config) {
    const needUpload = isOfficialOpenAI(config.baseUrl);
    const out = [];
    for (const msg of messages) {
      if (!Array.isArray(msg.content)) { out.push(msg); continue; }
      const parts = [];
      for (const part of msg.content) {
        if (needUpload && part?.type === "file" && part.file?.file_data && !part.file.file_id) {
          const m = /^data:application\/pdf;base64,(.+)$/i.exec(String(part.file.file_data));
          if (m) {
            try {
              const fileId = await ensureFileId({ config, base64: m[1], filename: part.file.filename || "file.pdf" });
              parts.push({ type: "file", file: { file_id: fileId } });
              continue;
            } catch (e) {
              // 上传失败（端点 404 / 鉴权问题）→ 降级到 inline file_data，让 provider 直接吃
              console.warn("[openai-compat] Files API 上传失败，降级 inline file_data:", e.message);
            }
          }
        }
        parts.push(part);
      }
      out.push({ ...msg, content: parts });
    }
    return out;
  }

  function normalizeMessagesForChat(messages) {
    const src = Array.isArray(messages) ? messages : [];
    const out = [];
    for (let i = 0; i < src.length; i += 1) {
      const raw = src[i];
      if (!raw || typeof raw !== "object") continue;
      const msg = raw.content == null ? { ...raw, content: "" } : raw;
      if (msg.role === "tool") {
        // 丢弃前面没有配对 assistant(tool_calls) 的孤立 role:'tool'
        continue;
      }
      if (msg.role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
        const expected = msg.tool_calls.map((c) => String(c?.id || "")).filter(Boolean);
        const expectedSet = new Set(expected);
        const matched = [];
        const matchedIds = new Set();
        let j = i + 1;
        while (j < src.length && src[j] && src[j].role === "tool") {
          const toolRaw = src[j];
          const toolMsg = toolRaw.content == null ? { ...toolRaw, content: "" } : toolRaw;
          const tid = String(toolMsg.tool_call_id || "");
          if (tid && expectedSet.has(tid) && !matchedIds.has(tid)) {
            matchedIds.add(tid);
            matched.push(toolMsg);
          }
          j += 1;
        }
        i = j - 1;
        if (matched.length === expected.length && expected.length > 0) {
          out.push(msg, ...matched);
        } else {
          // 历史被截断或中途插入 user 导致 tool_calls 未完全配对：保留正文部分，丢弃残缺 tool_calls / tool
          const cleanText = typeof msg.content === "string" ? msg.content.trim() : msg.content;
          if (cleanText && (!Array.isArray(cleanText) || cleanText.length)) {
            const copy = { ...msg };
            delete copy.tool_calls;
            out.push(copy);
          }
        }
        continue;
      }
      out.push(msg);
    }
    return out;
  }

  function looksLikeUnfinishedToolPlan(text) {
    const s = String(text || "").trim();
    if (!s) return false;
    if (/已(经)?(完成|写入|插入|创建|设置|添加|调整)|完成了|处理好了|操作完成|已为你/i.test(s)) return false;
    // 已经给出条目和具体内容的是回答，不是计划。用户要求先不写入时也不是没做完。
    if (/(不要|先别|先不要|别|不用|无需).{0,4}(写|写入|写进|修改)/.test(s)) return false;
    if (/(^|\n)\s*(?:\d+[.、．)]|[一二三四五六七八九十][、.])/m.test(s) && /[：:]\s*\S{4,}/.test(s)) return false;
    const planning = /(我先|先在|准备|接着|然后|最后|下一步|会|将|一次性写入|写入表头|示例数据|格式美化|自动筛选|调整行列|创建.*表格|整理好)/i.test(s);
    const needsTool = /(写入|插入|创建|设置|添加|筛选|格式|美化|调整|表头|数据|工作表|Sheet|单元格|行列|列宽|行高|冻结|边框)/i.test(s);
    return planning && needsTool;
  }

  /** 思考里已决定查资料/调工具，但本轮没有 tool_calls 也没有正文（推理模型常见卡死） */
  function looksLikeReasoningStalledToolIntent(reasoningText, assistantText, messages, toolSpecs) {
    if (!toolSpecs || !toolSpecs.length) return false;
    const r = String(reasoningText || "").trim();
    const t = String(assistantText || "").trim();
    if (t && (/(^|\n)\s*(?:\d+[.、．)]|[一二三四五六七八九十][、.])/m.test(t) && /\S{4,}/.test(t))) return false;
    if (t.length > 60) return false;
    const blob = (r + "\n" + t).trim();
    if (!blob) return false;
    const userText = textFromMessages(messages);
    const researchTask = /(查|查询|搜索|联网|整理|要点|最新|标准|政策|数据)/i.test(userText);
    const mentionsTool = /(run_subagent|web_fetch|use_skill|子智能体)/i.test(blob)
      || toolSpecs.some((spec) => {
        const n = spec?.function?.name || "";
        return n && blob.includes(n);
      });
    const intentToAct = /(应该|让我|需要|打算|准备|用|调用|使用|来查|去查)/i.test(blob);
    if (researchTask && mentionsTool && intentToAct) return true;
    return !t && r.length >= 30 && mentionsTool && intentToAct;
  }

  function looksLikeLookupLeftUnanswered(assistantText, messages, toolSpecs) {
    if (String(assistantText || "").trim()) return false;
    if (!toolSpecs || !toolSpecs.length) return false;
    const user = researchGoalFromConversation(messages);
    if (!user) return false;
    const lookup = /(查|查询|搜索|联网|整理成|要点|最新|标准)/.test(user);
    const noWrite = /(不要|先别|先不要|别|不用).{0,8}(写|写入|写进|修改)/.test(user);
    return lookup && noWrite;
  }

  function researchGoalFromConversation(messages) {
    for (const msg of messages || []) {
      if (msg?.role !== "user") continue;
      const raw = msg.content;
      const text = typeof raw === "string"
        ? raw
        : (Array.isArray(raw) ? raw.map((p) => p?.text || "").join("\n") : "");
      const trimmed = String(text || "").trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("你在思考里") || trimmed.startsWith("你刚才只说明了计划")) continue;
      return trimmed.slice(0, 1200);
    }
    return "";
  }

  // DeepSeek 思考 token 算进 max_tokens。4096 经常被推理吃光，正文和 tool_calls 都是空的。
  // 按思考档位给预算：关 4k，低 8k，中 16k，高 32k。
  function completionBudget(thinkingLevel) {
    // 「默认」在 DeepSeek V4 上就是开着思考，4k 会被推理吃光。
    return { low: 8192, medium: 16384, high: 32768, default: 16384 }[thinkingLevel] || 4096;
  }

  function textFromMessages(messages) {
    return (messages || []).map((msg) => {
      const c = msg?.content;
      if (typeof c === "string") return c;
      if (Array.isArray(c)) {
        return c.map((part) => typeof part?.text === "string" ? part.text : "").join("\n");
      }
      return "";
    }).join("\n");
  }

  function looksLikeSpreadsheetReadRequest(messages) {
    // 只看用户自己说的话。循环不再按这个分叉，读表和别的工具走同一条恢复。
    const s = (messages || []).filter((msg) => msg?.role === "user").map((msg) => {
      const raw = msg.content;
      if (typeof raw === "string") return raw;
      return Array.isArray(raw) ? raw.map((part) => part?.text || "").join("\n") : "";
    }).join("\n");
    if (!s.trim()) return false;
    if (/你还没有读取当前|你已经获取了工作表基本信息|上面是刚刚读取到的表格/.test(s) && !/(这张表|这个表|当前表|表格)/.test(s)) return false;
    const hasSheet = /(这张表|这个表|当前表|表里|表中|表格|工作表|sheet|spreadsheet|excel|单元格)/i.test(s);
    const hasRead = /(干什么|做什么|是什么|大概|几个|多少|数量|读取|读一下|看一下|分析|总结|检查|解释|统计|识别|告诉我|查看|read|count|how many|analy[sz]e|inspect|summari[sz]e|check)/i.test(s);
    const saysNoWrite = /(不要|先别|先不要|别|不用).{0,8}(改|写|修改)/.test(s);
    const hasMutation = /(写入|插入|删除|替换|格式|美化|合并|排序|筛选|冻结|生成|write|insert|delete|update|format|merge|sort|filter)/i.test(s);
    return hasSheet && hasRead && (saysNoWrite || !hasMutation);
  }

  // 没发出 tool_calls 时要不要再要一次。不看是哪一个工具、也不看是哪一个模型。
  function turnNeedsToolCall(fullText, reasoningText, conversation, toolSpecs, awaiting) {
    if (!toolSpecs || !toolSpecs.length) return false;
    const text = String(fullText || "").trim();
    if (!text && !awaiting) return true;
    if (looksLikeUnfinishedToolPlan(text)) return true;
    if (looksLikeReasoningStalledToolIntent(reasoningText, text, conversation, toolSpecs)) return true;
    if (looksLikeLookupLeftUnanswered(text, conversation, toolSpecs)) return true;
    const blob = String(reasoningText || "") + "\n" + text;
    const named = toolSpecs.some((spec) => {
      const name = spec?.function?.name;
      return name && blob.includes(name);
    });
    const intent = /(调用|使用|我先|先调用|需要调用|发出)/.test(blob);
    return named && intent && text.length < 200;
  }

  function toolCallNudge(fullText, reasoningText, toolSpecs) {
    const blob = String(reasoningText || "") + "\n" + String(fullText || "");
    const names = [];
    for (const spec of toolSpecs || []) {
      const name = spec?.function?.name;
      if (name && blob.includes(name) && !names.includes(name)) names.push(name);
    }
    if (names.length) {
      return "上一轮没有发出 tool_calls，这些工具没有执行：" + names.join("、")
        + "。请现在直接发出 tool_calls，不要只用文字描述。如果已经可以回答用户，直接给出答案。";
    }
    return "上一轮没有发出 tool_calls，所以没有执行任何工具。任务还没完成就现在发出 tool_calls；已经可以回答就直接给出答案，不要只写计划。";
  }

  function extractJsonObject(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    const candidate = fenced ? fenced[1].trim() : raw;
    try { return JSON.parse(candidate); } catch (e) {}
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { return JSON.parse(candidate.slice(start, end + 1)); } catch (e) {}
    }
    return null;
  }

  // 中转或思考模型常把工具调用写进正文，而不是 API 的 tool_calls。
  // 只认协议格式（DSML、DeepSeek tool token、<tool_call>），以及几乎整段都是一次调用的 JSON。
  // 回答里顺手提一句示例不算调用。名字必须在本轮工具清单里。
  function recoverLeakedToolCalls(text, toolSpecs) {
    const known = new Set((toolSpecs || []).map((spec) => spec?.function?.name).filter(Boolean));
    const raw = String(text || "");
    if (!known.size || !raw.trim()) return { calls: [], text: raw };
    const calls = [];
    const add = (name, args) => {
      if (!known.has(name)) return false;
      let argumentsText = "{}";
      if (typeof args === "string") {
        argumentsText = args.trim() || "{}";
      } else if (args && typeof args === "object") {
        argumentsText = JSON.stringify(args);
      }
      calls.push({ id: "", type: "function", function: { name, arguments: argumentsText } });
      return true;
    };
    const bar = "[|｜]";
    let rest = raw.replace(
      new RegExp(`<${bar}DSML${bar}invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)<\\/${bar}DSML${bar}invoke>`, "gi"),
      (whole, name, body) => {
        const args = {};
        const param = new RegExp(
          `<${bar}DSML${bar}parameter\\s+name="([^"]+)"(?:\\s+string="(true|false)")?\\s*>([\\s\\S]*?)<\\/${bar}DSML${bar}parameter>`,
          "gi"
        );
        let matched = false;
        let item;
        while ((item = param.exec(body))) {
          const isString = item[2] !== "false";
          if (isString) args[item[1]] = item[3];
          else {
            try { args[item[1]] = JSON.parse(item[3]); } catch (e) { args[item[1]] = item[3]; }
          }
          matched = true;
        }
        if (!matched && !add(name, {})) return whole;
        if (matched && !add(name, args)) return whole;
        return "";
      }
    );
    rest = rest.replace(
      new RegExp(`<${bar}tool[_▁]calls[_▁]begin${bar}>([\\s\\S]*?)<${bar}tool[_▁]calls[_▁]end${bar}>`, "gi"),
      (whole, body) => {
        const one = new RegExp(
          `<${bar}tool[_▁]call[_▁]begin${bar}>[\\s\\S]*?<${bar}tool[_▁]sep${bar}>\\s*([A-Za-z0-9_.:-]+)([\\s\\S]*?)<${bar}tool[_▁]call[_▁]end${bar}>`,
          "gi"
        );
        let found = false;
        let item;
        while ((item = one.exec(body))) {
          const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(item[2]);
          const jsonText = fenced ? fenced[1] : ((/\{[\s\S]*\}/.exec(item[2]) || ["{}"])[0]);
          if (add(item[1], jsonText.trim() || "{}")) found = true;
        }
        return found ? "" : whole;
      }
    );
    rest = rest.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi, (whole, body) => {
      const parsed = extractJsonObject(body);
      const jsonName = parsed && (parsed.name || parsed.function?.name);
      if (jsonName && add(jsonName, parsed.arguments || parsed.parameters || {})) return "";
      const fn = /<(?:function=|name>)([A-Za-z0-9_.:-]+)/i.exec(body);
      if (!fn) return whole;
      const argTag = /<arguments>\s*([\s\S]*?)\s*<\/arguments>/i.exec(body);
      if (argTag && add(fn[1], argTag[1].trim() || "{}")) return "";
      const args = {};
      const paramRe = /<parameter=([^>]+)>\s*([\s\S]*?)\s*<\/parameter>/gi;
      let item;
      let any = false;
      while ((item = paramRe.exec(body))) {
        any = true;
        const rawVal = item[2].trim();
        try { args[item[1]] = JSON.parse(rawVal); } catch (e) { args[item[1]] = rawVal; }
      }
      if (any && add(fn[1], args)) return "";
      return whole;
    });
    if (!calls.length) {
      const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(rest);
      if (fence) {
        const parsed = extractJsonObject(fence[1]);
        const name = parsed?.name || parsed?.function?.name;
        const args = parsed?.arguments ?? parsed?.parameters;
        if (name && args && typeof args === "object" && add(name, args)) {
          const stripped = rest.replace(fence[0], "").trim();
          if (stripped.length <= 80) rest = stripped;
          else calls.pop();
        }
      }
    }
    rest = rest.replace(new RegExp(`<\\/?${bar}DSML${bar}tool_calls>`, "gi"), "").trim();
    return { calls, text: rest };
  }

  function toolResultReminder(toolResults) {
    const names = Array.from(new Set((toolResults || []).map((r) => r.name).filter(Boolean))).join(", ");
    const sheetInfo = (toolResults || []).find((r) => r.name === "et_get_sheet_info" && r.result?.ok && r.result.value);
    const usedRange = sheetInfo?.result?.value?.usedRange || "";
    const sheetName = sheetInfo?.result?.value?.name || "";
    return [
      "上面是工具返回的真实 JSON 结果。",
      names ? `已调用工具：${names}。` : "",
      usedRange ? `下一步如需读取当前表格数据，必须调用 et_read_range，参数：range="${usedRange}"${sheetName ? `，sheet="${sheetName}"` : ""}。` : "",
      "回答必须只基于这些工具结果；不要猜测、不要编造未出现在工具结果里的单元格、行列、字段或数值。",
      "如果工具结果不足以回答用户问题，请继续调用读取类工具补充信息；如果已经足够，请用简洁中文总结。"
    ].filter(Boolean).join("\n");
  }

  function createOpenAIProvider(config) {
    const base = () => resolveBase(config);

    return {
      type: isAzureConfig(config) ? "azure" : "openai",
      label: config.label || (isAzureConfig(config) ? "Azure OpenAI" : "OpenAI 兼容"),
      defaultModel: config.defaultModel || "gpt-4o-mini",
      requiresOAuth: false,

      async ensureReady() {
        if (!config.apiKey && !allowsEmptyApiKey(config)) {
          throw new Error("请在设置中填写 API Key。");
        }
        if (!config.baseUrl) {
          throw new Error("请在设置中填写 Base URL。");
        }
      },

      async listModels() {
        const url = `${base()}/models`;
        const response = await fetch(url, {
          method: "GET",
          headers: buildHeaders(config)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(payload.error?.message || `获取模型列表失败：${response.status}`);
        }
        const models = normalizeModelIds(payload, "chat");
        if (models.length === 0) {
          throw new Error("模型接口返回空列表");
        }
        await refreshOllamaCapabilityOverrides(config, models);
        return models;
      },

      getFallbackModels: fallbackModels,

      async chat({ model, messages, temperature }) {
        const url = chatCompletionsUrl(config, model);
        const resolved = normalizeMessagesForChat(await resolveAttachments(messages, config));
        // 修 B40：把上层传下来的 temperature 真正带进请求 body（之前被静默丢弃）。
        const send = (dropTemperature) => {
          const body = { model, messages: resolved, stream: false };
          if (!dropTemperature && typeof temperature === "number" && Number.isFinite(temperature)) body.temperature = temperature;
          return fetch(url, { method: "POST", headers: buildHeaders(config), body: JSON.stringify(body) });
        };
        let response = await send(false);
        // GPT-5 / o 系列等只认 temperature=1，传别的值 400「invalid temperature: only 1 is
        // allowed for this model」。错误确实指向 temperature 才去掉它重试（见 postStream 同款处理）。
        if (!response.ok && response.status === 400) {
          let errText = "";
          try { errText = await response.clone().text(); } catch (e) {}
          if (/temperature/i.test(errText)) {
            const retry = await send(true).catch(() => null);
            if (retry) response = retry;
          }
        }
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw httpErrorFromResponse(response, payload);
        try {
          const u = payload.usage;
          if (u) global.WpsAiTokenUsage?.record({ provider: config.label || "openai", model, input: u.prompt_tokens, output: u.completion_tokens });
        } catch (e) {}
        return payload.choices?.[0]?.message?.content || "";
      },

      // 子智能体：一次不带工具的短请求。中间过程不进主对话，调用方只拿返回的文本。
      async completeOnce({ model, messages, signal, maxTokens = 1200 }) {
        const url = chatCompletionsUrl(config, model);
        const base = { model, messages: normalizeMessagesForChat(messages), stream: false, max_tokens: maxTokens };
        if (isOllamaConfig(config)) base.options = { num_predict: maxTokens };
        const post = (body) => fetch(url, {
          method: "POST",
          headers: buildHeaders(config),
          body: JSON.stringify(body),
          signal
        });
        // 按模型家族关思考：DeepSeek 用 thinking.type，Qwen 用 chat_template_kwargs，
        // GLM 关不掉就降到最低档。写死 thinking:disabled 会让后两家先 400。
        const off = global.WpsAiCapabilities?.buildThinkingParams?.("openai", null, model);
        let response = off ? await post(Object.assign({}, off, base)) : await post(base);
        if (!response.ok && response.status === 400 && off) {
          const retry = await post(base).catch(() => null);
          if (retry) response = retry;
        }
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw httpErrorFromResponse(response, payload);
        try {
          const u = payload.usage;
          if (u) global.WpsAiTokenUsage?.record({ provider: config.label || "openai", model, input: u.prompt_tokens, output: u.completion_tokens });
        } catch (e) {}
        const msg = payload.choices?.[0]?.message || {};
        // 思考模式经常把正文放进 reasoning_content，content 为空。子智能体要的是可解析文本。
        const content = String(msg.content || "").trim();
        const reasoning = String(msg.reasoning_content || "").trim();
        return content || reasoning;
      },

      async streamChat({ model, messages, onToken, onActivity, temperature, signal }) {
        const url = chatCompletionsUrl(config, model);
        const resolved = normalizeMessagesForChat(await resolveAttachments(messages, config));
        // 修 B40：透传 temperature。include_usage / temperature 由 postStream 负责
        //（严格网关 / 只认 temperature=1 的模型回 400 时自动去掉对应参数重试）。
        const makeBody = (includeUsage, _dropToolChoice, dropTemperature) => {
          const body = { model, messages: resolved, stream: true };
          if (includeUsage) body.stream_options = { include_usage: true };
          if (!dropTemperature && typeof temperature === "number" && Number.isFinite(temperature)) body.temperature = temperature;
          return body;
        };
        const response = await postStream(url, config, makeBody, signal);
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw httpErrorFromResponse(response, payload);
        }
        let fullText = "";
        let usage = null;
        await global.WpsAiSse.readSse(response, (_eventType, payload) => {
          if (!payload) return;
          // usage 可能和最后一个 delta 挤在同一个 chunk 里（agentToApi 网关就是这样，tool_calls 会跟在 usage 后面），
          // 不能拿到 usage 就 return，否则同一个 chunk 的正文/工具调用会被整块丢掉。
          if (payload.usage) usage = payload.usage;
          const deltaObj = payload.choices?.[0]?.delta || {};
          const reasoning = deltaObj.reasoning_content || deltaObj.reasoning || "";
          if (reasoning) onActivity?.(deltaContentToString(reasoning) || String(reasoning));
          const delta = deltaContentToString(deltaObj.content);
          if (delta) {
            fullText += delta;
            onToken?.(delta, fullText);
          }
        });
        try {
          if (usage) global.WpsAiTokenUsage?.record({ provider: config.label || "openai", model, input: usage.prompt_tokens, output: usage.completion_tokens });
        } catch (e) {}
        return fullText;
      },

      /**
       * Tool-use 流式循环：
       * - 每轮 /chat/completions 用 stream:true，边接收边触发 assistant_chunk 事件
       * - tool_calls 通过 delta 累积（按 index 拼接 name/arguments）
       * - 文本结束时 emit assistant_text_end；如果有 tool_calls 则执行并继续下一轮
       */
      async runWithTools({ model, messages, tools = [], maxIterations = 50, onEvent, approveTool, signal, thinkingLevel, takeSteering }) {
        const effectiveMaxIterations = global.WpsAiLoopGuard?.resolveMaxIterations?.(maxIterations)
          ?? (Number(maxIterations) === 0 ? Infinity : (Math.max(1, Number(maxIterations) || 50)));
        const loopGuard = global.WpsAiLoopGuard?.createLoopGuard?.() || null;
        const url = chatCompletionsUrl(config, model);
        const conversation = normalizeMessagesForChat(await resolveAttachments(messages.slice(), config));
        const toolSpecs = tools.map((def) => global.WpsAiToolRegistry.toOpenAIToolSpec(def));
        // tool_search 取回的工具并进本轮清单，下一轮模型就能直接调用。
        const specNames = new Set(toolSpecs.map((spec) => spec?.function?.name).filter(Boolean));
        const thinkingParams = global.WpsAiCapabilities?.buildThinkingParams("openai", thinkingLevel, model);
        let consecutiveEmptyAfterTools = 0;
        let consecutiveNoTool = 0;
        let consecutiveLengthContinue = 0;
        let awaitingToolFollowup = false;

        for (let iter = 0; iter < effectiveMaxIterations; iter += 1) {
          if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
          for (const text of takeSteering?.() || []) conversation.push({ role: "user", content: text });
          // include_usage / thinking 由 postStream 负责（严格网关回 400 时自动去掉重试）。
          const makeBody = (includeUsage, _dropToolChoice, _dropTemperature, dropThinking, dropParallel, dropReasoning) => {
            let messages = normalizeMessagesForChat(conversation);
            // 网关不允许把 reasoning_content 带进下一轮用户消息时，整段剥掉再重试。
            if (dropReasoning) {
              messages = messages.map((msg) => {
                if (!msg || !msg.reasoning_content) return msg;
                const copy = { ...msg };
                delete copy.reasoning_content;
                return copy;
              });
            }
            const body = { model, messages, stream: true };
            const budget = completionBudget(thinkingLevel);
            body.max_tokens = budget;
            if (isOllamaConfig(config)) {
              body.options = Object.assign({}, body.options || {}, { num_predict: budget });
            }
            if (includeUsage) body.stream_options = { include_usage: true };
            if (toolSpecs.length > 0) {
              body.tools = toolSpecs;
              // WPS 的 COM 不能并发。思考模式不接受强制 tool_choice，所以这里不发。
              if (!dropParallel) body.parallel_tool_calls = false;
            }
            if (thinkingParams && !dropThinking) Object.assign(body, thinkingParams);
            return body;
          };

          // 上游临时限流 / 5xx：等它恢复后重发这一轮（工具执行完之后的下一轮被 429 掐掉时，
          // 不该让用户只看到半截的工具记录、没有答案）。等太久就直接抛出，交给上层展示。
          let response = null;
          for (let httpTry = 0; ; httpTry += 1) {
            if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
            response = await postStream(url, config, makeBody, signal);
            if (response.ok) break;
            const errPayload = await response.json().catch(() => ({}));
            const httpErr = httpErrorFromResponse(response, errPayload);
            if (!isRetryableHttpStatus(response.status) || httpTry >= ITERATION_HTTP_RETRY_MAX - 1) throw httpErr;
            const waitMs = retryAfterMsOf(response, errPayload, httpTry);
            if (waitMs > ITERATION_HTTP_RETRY_MAX_WAIT_MS) throw httpErr;
            const waitSec = Math.max(1, Math.round(waitMs / 1000));
            const nextTry = httpTry + 2;
            devLog("openai.http.retry", "iteration request failed transiently; waiting before retrying", {
              providerId: config.id,
              model,
              iteration: iter + 1,
              status: response.status,
              code: httpErr.code || "",
              waitMs,
              nextTry,
              maxTries: ITERATION_HTTP_RETRY_MAX
            });
            await onEvent?.({
              type: "status",
              status: "retrying",
              text: `上游限流/暂不可用（${response.status}），${waitSec}s 后重试（${nextTry}/${ITERATION_HTTP_RETRY_MAX}）`
            });
            await sleepAbortable(waitMs, signal);
          }

          let fullText = "";
          let reasoningText = ""; // DeepSeek deepseek-reasoner: delta.reasoning_content
          let finishReason = null;
          let usage = null;
          const toolCallsByIndex = {};

          await global.WpsAiSse.readSse(response, async (_eventType, payload) => {
            if (!payload) return;
            // 同上：usage 和 tool_calls 可能同 chunk 到达，先记 usage 再照常处理 choices。
            if (payload.usage) usage = payload.usage;
            const choice = payload.choices?.[0];
            if (!choice) return;
            const delta = choice.delta || {};

            // DeepSeek reasoning 模型的思考过程 token，独立于 content 流
            const reasoningDelta = typeof delta.reasoning_content === "string"
              ? delta.reasoning_content
              : (typeof delta.reasoning === "string" ? delta.reasoning : "");
            if (reasoningDelta.length > 0) {
              reasoningText += reasoningDelta;
              // 思考 token 按到达顺序实时发出，让时间轴里"思考过程"出现在它真实的位置。
              // 之前是攒到流末尾一次性发 → 思考总排在答案后面（错乱）。
              await onEvent?.({ type: "reasoning_chunk", delta: reasoningDelta, fullText: reasoningText });
            }

            const contentPiece = deltaContentToString(delta.content);
            if (contentPiece.length > 0) {
              fullText += contentPiece;
              await onEvent?.({ type: "assistant_chunk", delta: contentPiece, fullText });
            }

            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolCallsByIndex[idx]) {
                  toolCallsByIndex[idx] = { id: "", type: "function", function: { name: "", arguments: "" } };
                }
                if (tc.id) toolCallsByIndex[idx].id = tc.id;
                if (tc.function?.name) toolCallsByIndex[idx].function.name += tc.function.name;
                if (tc.function?.arguments) toolCallsByIndex[idx].function.arguments += tc.function.arguments;
              }
            }

            if (choice.finish_reason) {
              finishReason = choice.finish_reason;
            }
          });

          try {
            if (usage) global.WpsAiTokenUsage?.record({ provider: config.label || "openai", model, input: usage.prompt_tokens, output: usage.completion_tokens });
          } catch (e) {}

          // 按 index 排序得到完整 tool_calls 数组
          const sortedKeys = Object.keys(toolCallsByIndex).map((k) => parseInt(k, 10)).sort((a, b) => a - b);
          let toolCalls = sortedKeys.map((k) => toolCallsByIndex[k]).filter((tc) => tc.function.name);
          // 结构化 tool_calls 优先。没有时，正文里的协议格式调用也执行，不限工具、不限模型。
          if (!toolCalls.length && fullText) {
            const recovered = recoverLeakedToolCalls(fullText, toolSpecs);
            if (recovered.calls.length) {
              devLog("openai.tool_calls.recovered", "tool call leaked into content; executing it as a real tool_call", {
                providerId: config.id,
                model,
                names: recovered.calls.map((call) => call.function.name)
              });
              toolCalls = recovered.calls;
              fullText = recovered.text;
            }
          }
          devLog("openai.iteration.end", "OpenAI-compatible stream iteration ended", {
            providerId: config.id,
            providerLabel: config.label,
            baseUrl: config.baseUrl,
            model,
            iteration: iter + 1,
            finishReason,
            textLength: fullText.length,
            reasoningLength: reasoningText.length,
            toolCallCount: toolCalls.length,
            toolCallNames: toolCalls.map((tc) => tc.function?.name || "")
          });

          // assistant message 进 conversation。
          // DeepSeek reasoner 要求把上一轮的 reasoning_content 带回，否则下轮报错。
          const assistantMessage = { role: "assistant", content: fullText || "" };
          if (reasoningText) assistantMessage.reasoning_content = reasoningText;
          if (toolCalls.length > 0) assistantMessage.tool_calls = toolCalls;
          conversation.push(assistantMessage);

          // 思考已在流中实时发出，这里只补一个收尾（把状态从 running 收成 ok）。
          // 去掉 toolCalls===0 限制：带工具调用的轮次也会有思考，同样需要收尾。
          if (reasoningText) {
            await onEvent?.({ type: "reasoning_end", text: reasoningText });
          }

          const wasAwaitingToolFollowup = awaitingToolFollowup;

          if (fullText) {
            awaitingToolFollowup = false;
            consecutiveEmptyAfterTools = 0;
            await onEvent?.({ type: "assistant_text_end", text: fullText });
          }

          if (toolCalls.length === 0) {
            const steering = iter + 1 < effectiveMaxIterations ? takeSteering?.() || [] : [];
            if (steering.length) {
              for (const text of steering) conversation.push({ role: "user", content: text });
              continue;
            }
            // 思考把预算吃光，finish_reason=length。当成答完会丢掉后半。续写，最多两次。
            // 上一轮 assistant（含 reasoning_content）留在对话里，DeepSeek 下一轮才认。
            if (finishReason === "length" && consecutiveLengthContinue < 2 && iter + 1 < effectiveMaxIterations) {
              consecutiveLengthContinue += 1;
              devLog("openai.length.continue", "output hit max_tokens; asking the model to continue", {
                providerId: config.id, model, iteration: iter + 1, consecutiveLengthContinue
              });
              conversation.push({
                role: "user",
                content: "你的上一条回复被长度截断了。请从截断处接着写完；如果还没调用该调用的工具，请现在发出 tool_calls，不要重写已经输出的部分。"
              });
              continue;
            }
            if (!fullText && wasAwaitingToolFollowup && consecutiveEmptyAfterTools < 2 && iter + 1 < effectiveMaxIterations) {
              consecutiveEmptyAfterTools += 1;
              devLog("openai.empty_after_tools.retry", "model returned empty response after tool results; asking it to continue", {
                providerId: config.id, model, iteration: iter + 1, consecutiveEmptyAfterTools
              });
              conversation.push({
                role: "user",
                content: "工具已经执行并返回结果。请不要再只返回空内容；请根据用户原始需求继续完成任务。如果还需要操作表格/文档，请继续调用合适的工具；如果已经完成，请用一句话说明结果。"
              });
              continue;
            }
            // 没发出 tool_calls 就再要一次，所有工具同一条路。不代跑、不按场景改写成报错。
            if (
              turnNeedsToolCall(fullText, reasoningText, conversation, toolSpecs, wasAwaitingToolFollowup)
              && consecutiveNoTool < 2
              && iter + 1 < effectiveMaxIterations
            ) {
              consecutiveNoTool += 1;
              devLog("openai.no_tool_call.nudge", "model finished without tool_calls; asking it to emit them", {
                providerId: config.id, model, iteration: iter + 1, consecutiveNoTool
              });
              conversation.push({
                role: "user",
                content: toolCallNudge(fullText, reasoningText, toolSpecs)
              });
              continue;
            }
            await onEvent?.({ type: "done", text: fullText });
            return { content: fullText, iterations: iter + 1 };
          }
          consecutiveEmptyAfterTools = 0;
          consecutiveNoTool = 0;

          const currentToolResults = [];
          const pendingLoopNudges = [];
          for (const call of toolCalls) {
            // 让出一个宏任务：Excel 等宿主里工具是连续同步 COM，await 只排微任务、不给 DOM 事件机会，
            // 「停止」点击一直派发不出来、signal.aborted 永远置不上。先 setTimeout(0) 让点击落地再检查。
            await new Promise((r) => setTimeout(r, 0));
            if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
            // 截断的 arguments 是坏 JSON。用空参数去执行会改错文档，把错误交回让模型重发。
            let parsedArgs = null;
            let argsError = null;
            try {
              parsedArgs = JSON.parse(call.function?.arguments || "{}");
            } catch (e) {
              argsError = e;
              devLog("openai.tool_args_parse_error", "failed to parse streamed tool call arguments; returning the error instead of executing", {
                providerId: config.id,
                model,
                toolName: call.function?.name,
                rawArguments: call.function?.arguments || "",
                error: e
              });
            }
            // DeepSeek 要求每条 tool 消息都有 tool_call_id，空 id 下一轮会被拒。
            if (!call.id) call.id = "call-" + iter + "-" + currentToolResults.length;

            let result;
            if (argsError) {
              result = { ok: false, error: "参数不是合法 JSON，工具没有执行。请重新发出这条 tool_call，arguments 必须是完整的 JSON 对象。" };
              await onEvent?.({ type: "tool_call", id: call.id, name: call.function?.name, args: { _invalid: String(call.function?.arguments || "").slice(0, 200) } });
            } else {
              await onEvent?.({ type: "tool_call", id: call.id, name: call.function?.name, args: parsedArgs });
              const decision = approveTool ? await approveTool({ id: call.id, name: call.function?.name, args: parsedArgs }) : { approved: true };
              if (!decision.approved) {
                result = { ok: false, error: decision.reason || "用户拒绝执行该工具" };
              } else {
                result = await global.WpsAiToolRegistry.execute(call.function?.name, parsedArgs, { signal });
              }
            }
            await onEvent?.({ type: "tool_result", id: call.id, name: call.function?.name, result });
            currentToolResults.push({ name: call.function?.name, result });
            if (call.function?.name === "tool_search" && result?.ok && Array.isArray(result.value?.tools)) {
              for (const found of result.value.tools) {
                if (!found?.name || specNames.has(found.name)) continue;
                const def = global.WpsAiToolRegistry?.getDefinition?.(found.name);
                if (!def) continue;
                toolSpecs.push(global.WpsAiToolRegistry.toOpenAIToolSpec(def));
                specNames.add(found.name);
              }
            }

            conversation.push({
              role: "tool",
              tool_call_id: call.id,
              name: call.function?.name,
              content: global.WpsAiToolRegistry.serializeResult(result)
            });
            if (loopGuard) {
              const verdict = loopGuard.record(call.function?.name, parsedArgs, result);
              if (verdict.action === "nudge") {
                devLog("openai.loop_guard.nudge", verdict.message, { tool: verdict.tool, reason: verdict.reason, count: verdict.count });
                // 先暂存，等本批全部 parallel tool_calls 的 role:'tool' 消息都追加完再插入，
                // 避免拆断 assistant(tool_calls) → tool[] 序列触发 DeepSeek/OpenAI 400。
                pendingLoopNudges.push(verdict.message);
              } else if (verdict.action === "stop") {
                devLog("openai.loop_guard.stop", verdict.message, { tool: verdict.tool, reason: verdict.reason, count: verdict.count });
                await onEvent?.({ type: "done", text: "", aborted: true });
                throw global.WpsAiLoopGuard.loopStalledError(verdict.message, { reason: verdict.reason, tool: verdict.tool, count: verdict.count });
              }
            }
            awaitingToolFollowup = true;
          }
          for (const nudgeText of pendingLoopNudges) {
            conversation.push({ role: "user", content: nudgeText });
          }
          if (isOllamaConfig(config) && currentToolResults.length > 0) {
            conversation.push({ role: "user", content: toolResultReminder(currentToolResults) });
          }
          // wps_read_image 等工具读到的图片：作为一条带 image_url 的 user 消息回灌给模型
          // （tool 角色只能放文本，所有 provider 都支持 user 消息里的 image_url part）。
          try {
            const toolImages = global.WpsAiToolImages?.drain?.() || [];
            if (toolImages.length) {
              conversation.push(global.WpsAiToolImages.buildUserMessage(toolImages));
            }
          } catch (e) { /* ignore */ }

          // 修 B23：能走到这里说明本轮有 tool_calls 且已执行（无 tool_calls 时上面 289 行已 return）。
          // 工具结果必须回传给模型再跑一轮，绝不能因 finish_reason==="stop" 提前结束——
          // 很多 OpenAI 兼容实现（vLLM 老版 / 部分中转 / Ollama）即使返回了 tool_calls 也报 stop，
          // 此时工具已真实执行（可能已改了用户文档），提前 return 会丢掉后续总结/确认。
        }

        await onEvent?.({ type: "done", text: "", aborted: true });
        throw (global.WpsAiLoopGuard?.limitReachedError?.(effectiveMaxIterations)
          || Object.assign(new Error(`工具调用循环达到上限（${effectiveMaxIterations}），仍未结束。`), { code: "MAX_TOOL_ITERATIONS", limit: effectiveMaxIterations }));
      }
    };
  }

  global.WpsAiProviderRegistry?.register("openai", createOpenAIProvider);
  global.WpsAiOpenAIPlanCheck = {
    looksLikeUnfinishedToolPlan,
    looksLikeReasoningStalledToolIntent,
    looksLikeSpreadsheetReadRequest,
    recoverLeakedToolCalls
  };
  // Azure OpenAI 复用整套 chat/completions 解析（响应体一致），仅请求端 URL/鉴权分叉（见 chatCompletionsUrl / buildHeaders）。
  global.WpsAiProviderRegistry?.register("azure", createOpenAIProvider);
})(window);
