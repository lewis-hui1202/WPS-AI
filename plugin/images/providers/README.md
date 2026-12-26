# 聊天供应商 Logo 资源

这些 PNG 会随插件一起加载，不依赖运行时外网请求。品牌图使用供应商官网、官方仓库或官方站点引用的图标；无法确认有合适官方 PNG 的供应商使用 `default-provider.png`。

| 文件 | 供应商 | 来源 |
| --- | --- | --- |
| `openai.png` | OpenAI / Codex | [OpenAI 品牌页](https://openai.com/brand/) |
| `anthropic.png` | Anthropic Claude | [Anthropic 官网图标](https://www.anthropic.com/images/icons/apple-touch-icon.png) |
| `gemini.png` | Google Gemini | [Gemini 官方站点图标](https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png) |
| `deepseek.png` | DeepSeek | [DeepSeek 官网图标](https://deepseek.com/favicon.ico)（转换为 PNG） |
| `moonshot.png` | Kimi / Moonshot | [MoonshotAI 官方仓库](https://github.com/MoonshotAI/kimi-cli/blob/main/web/public/logo.png) |
| `qwen.png` | 通义千问 | [Qwen 官方站点图标](https://qwenlm.github.io/favicon.png) |
| `zhipu.png` | 智谱 GLM | [智谱开放平台图标](https://open.bigmodel.cn/static/images/favicon.png) |
| `doubao.png` | 豆包 / 火山引擎 | [豆包官方站点图标](https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao/doubao_avatar_red_favicon.png) |
| `openrouter.png` | OpenRouter | [OpenRouter 官方站点图标](https://openrouter.ai/favicon/glyph.png) |
| `ollama.png` | Ollama | [Ollama 官方站点图标](https://ollama.com/public/icon-64x64.png) |
| `default-provider.png` | Azure、SiliconFlow、自定义端点及未知供应商 | 项目本地生成的通用默认图标 |

`providerLogoHtml()` 还会在本地文件读取失败时自动切换到 `default-provider.png`，避免供应商列表出现空白头像。
