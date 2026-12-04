// 工具读取到的图片：本轮对话内的临时队列 + 各 provider 的消息构造。
//
// 背景：tool 消息只能是文本（OpenAI Chat Completions 的 role:"tool" 不接受图片），
// 而所有 provider 都已经支持 user 消息里的 image_url part。所以 wps_read_image 执行时
// 把图片放进这个队列，provider 在工具批次结束后取走，追加一条带图片的 user 消息。
//
// 队列只在本轮有效：调用方应在每轮请求开始前 clear()，drain() 取走即清空。
(function attachToolImages(global) {
  "use strict";

  const MAX_PER_BATCH = 3;

  let pending = [];
  // 本轮实际发请求的模型（由 js/openai.js 的 runWithTools 在每轮开始时写入）。
  // 不能只读 settings.activeChatModel：模型下拉的当前值可能还没持久化，或者
  // 与 provider 的 defaultModel 不同，会误判成另一个模型的能力。
  let turnModel = null;

  function normalizeImage(image) {
    if (!image || typeof image !== "object") return null;
    const dataUrl = String(image.dataUrl || "");
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) return null;
    return {
      dataUrl,
      label: String(image.label || "文档图片").slice(0, 200),
      meta: image.meta && typeof image.meta === "object" ? image.meta : {}
    };
  }

  // 返回 false 表示已达本轮上限（或图片非法）。调用方应提示模型不要再读。
  function queue(image) {
    const item = normalizeImage(image);
    if (!item) return false;
    if (pending.length >= MAX_PER_BATCH) return false;
    pending.push(item);
    return true;
  }

  function drain() {
    const out = pending;
    pending = [];
    return out;
  }

  function clear() {
    pending = [];
  }

  function pendingCount() {
    return pending.length;
  }

  function buildText(images) {
    const list = Array.isArray(images) ? images : [];
    const lines = ["工具从当前文档读取了以下图片，请结合图片内容继续回答（图片只在本轮对话中有效）："];
    list.forEach((img, i) => {
      lines.push(`- 图片 ${i + 1}：${img.label || "文档图片"}`);
    });
    return lines.join("\n");
  }

  // OpenAI 风格 content parts（app.js / Anthropic / Gemini / Responses 的转换函数都认）
  function toOpenAIParts(images) {
    const list = Array.isArray(images) ? images : [];
    const parts = [{ type: "text", text: buildText(list) }];
    list.forEach((img) => {
      parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
    });
    return parts;
  }

  function buildUserMessage(images) {
    return { role: "user", content: toOpenAIParts(images) };
  }

  // Responses API（codex / openai-responses）原生 item
  function toResponsesContent(images) {
    const list = Array.isArray(images) ? images : [];
    const parts = [{ type: "input_text", text: buildText(list) }];
    list.forEach((img) => {
      parts.push({ type: "input_image", image_url: img.dataUrl });
    });
    return parts;
  }

  function buildResponsesMessage(images) {
    return { type: "message", role: "user", content: toResponsesContent(images) };
  }

  // 当前选中的聊天模型：优先用本轮 runWithTools 实际发送的 model；
  // 没有时回退到 settings（工具被 MCP 等外部入口单独调用时）。
  function setTurnModel(model) {
    const modelId = String(model?.modelId || "").trim();
    turnModel = modelId ? { providerId: String(model?.providerId || ""), modelId } : null;
  }

  function clearTurnModel() {
    turnModel = null;
  }

  function activeChatModel() {
    if (turnModel?.modelId) return Object.assign({}, turnModel);
    try {
      const reg = global.WpsAiProviderRegistry;
      if (!reg) return { providerId: "", modelId: "" };
      const settings = reg.loadSettings ? reg.loadSettings() : {};
      const parsed = reg.parseActiveChatModel ? reg.parseActiveChatModel(settings.activeChatModel || "") : { providerId: "", modelId: "" };
      let cfg = null;
      try { cfg = reg.getActiveConfig ? reg.getActiveConfig(settings) : null; } catch (e) { cfg = null; }
      return {
        providerId: parsed.providerId || cfg?.id || "",
        modelId: parsed.modelId || cfg?.defaultModel || ""
      };
    } catch (e) {
      return { providerId: "", modelId: "" };
    }
  }

  // 当前模型是否支持图像输入。模型名未知时放行（交给服务端报错，避免误挡自建网关）。
  function supportsImageInput() {
    const { providerId, modelId } = activeChatModel();
    if (!modelId) return true;
    try {
      const caps = global.WpsAiCapabilities?.getCapabilities?.(modelId, providerId);
      return !caps || caps.image !== false;
    } catch (e) {
      return true;
    }
  }

  global.WpsAiToolImages = {
    MAX_PER_BATCH,
    queue,
    drain,
    clear,
    pendingCount,
    buildText,
    toOpenAIParts,
    buildUserMessage,
    toResponsesContent,
    buildResponsesMessage,
    setTurnModel,
    clearTurnModel,
    activeChatModel,
    supportsImageInput
  };
})(window);
