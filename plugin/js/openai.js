(function attachAiClient(global) {
  "use strict";

  // configOverride：调用方在发送时锁定的 provider 配置。传了就用它、不再读全局
  // activeChatModel——这样一轮对话进行中用户切换模型下拉（改的是全局 activeChatModel），
  // 不会把在跑的这轮 provider 换掉，避免「新模型名发到旧供应商 → 模型不存在」的错配。
  function getProvider(configOverride) {
    const registry = global.WpsAiProviderRegistry;
    if (!registry) {
      throw new Error("Provider 注册表未加载。");
    }
    const config = configOverride || registry.getActiveConfig();
    return { provider: registry.buildProvider(config), config };
  }

  async function listModels() {
    const { provider } = getProvider();
    return provider.listModels();
  }

  function getFallbackModels() {
    try {
      const { provider } = getProvider();
      return provider.getFallbackModels();
    } catch (error) {
      return ["gpt-4o-mini"];
    }
  }

  function getDefaultModel() {
    try {
      const { provider } = getProvider();
      return provider.defaultModel;
    } catch (error) {
      return "gpt-4o-mini";
    }
  }

  async function chatCompletion({ model, messages, temperature }) {
    const { provider } = getProvider();
    await provider.ensureReady?.();
    return provider.chat({ model: model || provider.defaultModel, messages, temperature });
  }

  async function streamChatCompletion({ model, messages, temperature, onToken, onActivity, signal }) {
    const { provider } = getProvider();
    await provider.ensureReady?.();
    return provider.streamChat({ model: model || provider.defaultModel, messages, temperature, onToken, onActivity, signal });
  }

  async function runWithTools({ model, messages, tools, onEvent, approveTool, maxIterations, signal, thinkingLevel, config, takeSteering }) {
    // config：本轮发送时锁定的 provider 配置，中途切模型不影响在跑的这轮（见 getProvider）
    const { provider } = getProvider(config);
    await provider.ensureReady?.();
    if (typeof provider.runWithTools !== "function") {
      throw new Error(`当前 provider（${provider.label}）不支持工具调用。`);
    }
    const resolvedModel = model || provider.defaultModel;
    // 告诉图片工具本轮真正发送的模型：模型下拉的当前值可能尚未写进 settings，
    // 用它做能力判断才不会误判成另一个模型（实测出现过把 deepseek-v4 判成 Sage-S2.1-Flash）。
    try {
      global.WpsAiToolImages?.setTurnModel?.({
        providerId: config?.id || provider.id || "",
        modelId: resolvedModel
      });
    } catch (e) { /* ignore */ }
    const emitStandardEvent = async (ev) => {
      if (!onEvent) return;
      const normalizer = global.WpsAiChatEvents?.normalizeEvent;
      if (!normalizer) {
        await onEvent(ev);
        return;
      }
      const events = normalizer(ev, {
        provider: provider.type || "",
        providerId: provider.id || "",
        model: resolvedModel
      });
      for (const event of events) {
        await onEvent(event);
      }
    };
    try {
      return await provider.runWithTools({
        model: resolvedModel,
        messages,
        tools: tools || [],
        onEvent: emitStandardEvent,
        approveTool,
        maxIterations,
        takeSteering,
        signal,
        thinkingLevel
      });
    } finally {
      try { global.WpsAiToolImages?.clearTurnModel?.(); } catch (e) { /* ignore */ }
    }
  }

  function getActiveModel() {
    try {
      const registry = global.WpsAiProviderRegistry;
      const settings = registry.loadSettings?.() || {};
      const parsed = registry.parseActiveChatModel?.(settings.activeChatModel);
      if (parsed?.modelId) return parsed.modelId;
    } catch (e) {}
    return getDefaultModel();
  }

  // 子智能体走这里，不直接摸供应商对象。当前供应商没有 completeOnce 时退回普通 chat。
  async function completeOnce({ model, messages, signal, maxTokens, config } = {}) {
    const { provider } = getProvider(config);
    await provider.ensureReady?.();
    const resolved = model || getActiveModel();
    if (typeof provider.completeOnce === "function") {
      return provider.completeOnce({ model: resolved, messages, signal, maxTokens });
    }
    if (typeof provider.chat === "function") {
      const text = await provider.chat({ model: resolved, messages });
      return String(text || "").trim();
    }
    throw new Error("当前模型不支持子智能体。");
  }

  function getActiveProviderInfo() {
    try {
      const { provider, config } = getProvider();
      return {
        id: config.id,
        type: provider.type,
        label: provider.label,
        requiresOAuth: Boolean(provider.requiresOAuth),
        defaultModel: provider.defaultModel
      };
    } catch (error) {
      return null;
    }
  }

  global.WpsAiOpenAI = {
    getFallbackModels,
    getDefaultModel,
    listModels,
    chatCompletion,
    streamChatCompletion,
    runWithTools,
    getActiveModel,
    completeOnce,
    getActiveProviderInfo
  };
})(window);
