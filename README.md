<div align="center">

<h1>WenXiaoZhou (文小舟)</h1>
<p><strong>A multi-host AI assistant for WPS Office — Writer, Spreadsheets, Presentation, and PDF.</strong></p>

<p>
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://wps-ai.llteac.cn/download"><img src="https://img.shields.io/badge/version-1.4.9-155dfc?style=flat-square" alt="Version 1.4.9" /></a>
  <a href="https://github.com/lewis-hui1202/WPS-AI"><img src="https://img.shields.io/badge/GitHub-WPS--AI-181717?style=flat-square&logo=github" alt="GitHub" /></a>
  <a href="https://gitee.com/lvjinhui/wps-ai"><img src="https://img.shields.io/badge/Gitee-wps--ai-C71D23?style=flat-square&logo=gitee" alt="Gitee" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/WPS-Writer%20%C2%B7%20ET%20%C2%B7%20WPP%20%C2%B7%20PDF-dc2626?style=flat-square" alt="WPS Hosts" />
  <img src="https://img.shields.io/badge/AI%20tools-200%2B-0284c7?style=flat-square" alt="200+ AI Tools" />
</p>

<p>
  <a href="https://wps-ai.llteac.cn/download"><strong>Download</strong></a> ·
  <a href="https://github.com/lewis-hui1202/WPS-AI">GitHub</a> ·
  <a href="https://gitee.com/lvjinhui/wps-ai">Gitee</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#features">Features</a> ·
  <a href="#host-capabilities">Hosts</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a> ·
  <a href="#feedback--support">Feedback</a>
</p>

<br />

<p>
  <img src="img/1.png" width="32%" alt="WenXiaoZhou screenshot 1" />
  <img src="img/2.png" width="32%" alt="WenXiaoZhou screenshot 2" />
  <img src="img/3.png" width="32%" alt="WenXiaoZhou screenshot 3" />
</p>

</div>

> **Brand note:** Formerly known as *Lingxi AI (灵犀AI)*. Renamed to **WenXiaoZhou (文小舟)** to avoid confusion with WPS Office's official add-in.

> **Built via Vibe Coding:** Architecture, provider adapters, Ribbon menus, PPT templates, Word formatting kernels, installers, and docs were iteratively built through human–AI collaboration with AI coding agents. Fork it and make it your own.

---

## Why WenXiaoZhou?

| Multi-Host, One Pane | Bring Any Model | Direct Document Control |
| :--- | :--- | :--- |
| One unified TaskPane across **Writer, Spreadsheets, Presentation, and PDF** with automatic host routing and tailored Ribbon actions. | **15 chat presets** across 6 native protocols (Codex OAuth, OpenAI, Anthropic, Gemini, Azure, Responses API) plus local Ollama and **8 image providers**. | **200+ registered AI tools** including batch operations, native Word table formatting, Excel beautification, Track Changes, per-turn backups, and bidirectional **MCP**. |

---

## Quick Start

### 1. Download

Grab the installer for your platform from **[wps-ai.llteac.cn/download](https://wps-ai.llteac.cn/download)**. Every package ships with a bundled Node.js runtime — **no separate Node installation required**.

| Platform | Package | Approx. Size | Notes |
| :--- | :--- | :--- | :--- |
| **Windows** | `.exe` installer | ~30 MB | Temporarily pause real-time antivirus if flagged during install |
| **macOS** | `.pkg` (Intel + Apple Silicon) | ~35 MB | **Right-click → Open** to bypass Gatekeeper for unsigned packages |
| **Linux** | x64 / arm64 installer | ~35 MB | Supports mainstream desktop distributions |

See [INSTALL.md](INSTALL.md) for upgrades, uninstalling, WebKit cache troubleshooting, and installer builds.

### 2. Requirements

| Item | Windows | macOS | Linux |
| :--- | :--- | :--- | :--- |
| **OS** | Windows 10 / 11 (x64) | macOS 10.15 Catalina+ | Mainstream distros (x64 / arm64) |
| **WPS Office** | 12.x+ | 5.x+ | WPS Office for Linux 11.1+ |
| **Runtime** | Bundled portable Node 22 | Bundled Node (`x64` + `arm64`) | Bundled Node (`x64` + `arm64`) |

> Desktop WPS Office only. WebOffice and mobile WPS do not support JSAPI add-ins.

### 3. Configure a Model

1. Restart WPS completely, then click **文小舟** on the Ribbon.
2. Open **Settings (⚙)** → **Chat Models** → **+ Add Provider**.
3. Pick one of the **15 built-in presets** (base URL is pre-filled), enter your API key (or sign in via Codex OAuth / connect to local Ollama with no key), and click **Test Chat**.
4. Switch active models anytime from the **bottom model picker** right inside the chat composer.

---

## Features

### AI Providers & Composer Experience

- **15 chat presets + custom OpenAI-compatible endpoints** across **6 native protocols**: Codex (ChatGPT OAuth), OpenAI Chat Completions, OpenAI Responses API, Anthropic Messages, Google Gemini native, and Azure OpenAI.
- **Included presets:** Codex (ChatGPT OAuth), Anthropic, OpenAI, OpenAI Responses API, Google Gemini, Azure OpenAI, DeepSeek, Kimi / Moonshot, Qwen (DashScope), Zhipu GLM, Doubao / Volcano Ark, SiliconFlow, OpenRouter, local Ollama, and Custom.
- **8 image generation/editing providers:** Codex OAuth, Codex Bridge (`sub2api`), OpenAI (`gpt-image-1` / DALL·E), OpenRouter, Volcano Ark Seedream, Jimeng AI Official, Boogu Local Image, and `toapis.com` (`GPT-Image-2`).
- **Streamlined chat composer:** bottom-bar model selector with brand icons (OpenAI icon automatically used as default for OpenAI-compatible endpoints), popup refresh button, live **context window progress ring**, and a **reasoning-effort toggle** with animated brain fill indicator.
- **Multimodal & reasoning support:** streams reasoning blocks in order, maps thinking/effort parameters per provider, attaches PDFs natively for multimodal models, and detects model capabilities automatically.

### Agent Harness & Safety

- **Loop guard (`loop-guard.js`):** supports unlimited tool iterations (`0`) or a configurable cap (`5–500`), detects repeated/error doom-loops, surfaces a clean **Continue / Adjust Limit** card, and self-heals corrupted parallel tool-call history.
- **Inline task steps & timing:** collapsible Antigravity-style inline `steps` checklist anchored inside each assistant turn with live and persisted elapsed duration.
- **Draft autosave & document protection:** automatically saves unsaved drafts to a temporary workspace (with one-click Save As), locks the document during AI edits, and supports both **Direct Write** and **Confirm Before Execute** modes.
- **Native Track Changes (Writer):** optional Revise mode records AI edits as native Word revisions attributed to `文小舟`.
- **Per-turn backup & Change History:** every write turn backs up the document for one-click rollback. The redesigned **Change History** tab groups turns by file with clean hairline step lists and a structured **Before / After diff & parameter modal**.
- **Interactive confirmation cards:** ambiguous requests can pop a collapsible `ask_user_questions` card right above the composer so you can confirm plans without losing sight of the proposal.

### Bidirectional MCP

- **MCP Server:** expose WPS tools directly to external MCP-compatible agents and IDEs (e.g. Cursor, CLI agents) with one-click JSON config export, host-aware routing, tool search, and call logs.
- **MCP Client:** connect external MCP servers (local `stdio` subprocess or remote `SSE`) and invoke them inside chat under `mcp__<server>__<tool>`.

### Skills & Unified UI

- **14 built-in skills** (`plugin/skills/`) plus custom `.md` / `.txt` import and cloud catalog refresh:
  `ppt-designer`, `word-polish`, `excel-data`, `pdf-reader`, `document-cards`, `article-illustration`, `brand-visual-assets`, `portrait-art-direction`, `prd-ui-concept`, `presentation-stickers`, `product-icon`, `product-multiview`, `storyboard-slides`, `ui-ux-pro-max`.
- **Polished BoardUI design system:** unified Settings dialog (10 categories with search, 2-column provider editor with live header preview, inline model fetch & auto-save feedback, flattened cache manager, Token usage KPIs & donut chart legend), Materials Library, AI Formatting Preview, Selection Preview, and consistent modals across all 4 hosts.

---

## Host Capabilities

**200+ registered AI tools** across 4 Office hosts plus dedicated Ribbon toolbars and context menus:

| Host | Tools | Ribbon Actions | Highlights |
| :--- | :---: | :---: | :--- |
| **Writer (`wps`)** | **62** | 5 groups · 29 buttons | Native Markdown→Word tables & nested lists, **Word Table Formatting & AI Beautification kernel**, batch paragraph/table/comment/replace/style/bookmark tools, outline & TOC rebuild, Track Changes, header/footer/footnote/hyperlink validation, compliance check |
| **Spreadsheets (`et`)** | **62** | 5 groups · 25 buttons | Batch read/write/format/formula/comment/clear tools, **one-click AI Table Beautify**, **cell right-click context menu** (`ContextMenuCell`), sort & subtotal validation, unfreeze pane cleanup, formulas, charts & auto-fit |
| **Presentation (`wpp`)** | **55** | 4 groups · 24 buttons | 50+ curated palettes, 17 HTML template layouts + visual editor (drag, resize, snap guides), batch notes/replace/transitions/shapes/slides/backgrounds/animations, ECharts charts, autonomous web image search (with Bing fallback), design skills |
| **PDF (`pdf`)** | **6** | 4 groups · 11 buttons | Full-text search (`pdf_search_text`), heuristic table extraction (`pdf_extract_tables`), page summarization (`pdf_summarize_pages`), side-by-side parallel translation, PDF Q&A & PPT outline generation |
| **Cross-host / Common** | **17** | — | `ask_user_questions`, todo checklist, image generation & editing (`edit_image`), material library, `web_image_search`, doc read/metadata helpers |

---

## Architecture

```text
WPS Office Host (Writer / Spreadsheets / Presentation / PDF)
        │  JSAPI
   TaskPane / Dialog WebView
   ├── app.js                  UI orchestration, chat loop, timeline, settings
   ├── hosts/*                 Host dispatch & JSAPI adapters (wps / et / wpp / pdf)
   ├── tools/*                 200+ AI tools (batch, table formatting, PDF, web, MCP)
   ├── providers/*             15 presets, 6 protocols, loop-guard, capabilities, image
   ├── chat/*                  Timeline blocks & inline steps
   ├── html-templates/*        PPT HTML template renderer & studio
   └── skills.js / history.js / mcp-bridge.js / mcp-client-ui.js
        │  HTTP loopback (:3889 static / :3890 proxy & MCP)
   proxy-server.js (Node.js)
   ├── CORS proxy & OAuth helpers
   ├── SQLite / KV cache, backups & draft autosave
   ├── Image search (DuckDuckGo → Bing fallback) & PDF extraction (pdfjs-dist)
   └── MCP Server / Client bridge (stdio / SSE)
```

---

## Project Structure

```text
plugin/
├── taskpane.html                 # Main TaskPane & modal shell
├── main.js                       # Declarative script loader
├── manifest.json / ribbon.xml    # Add-in manifest & generated Ribbon XML
├── css/
│   ├── style.css                 # Base layout & legacy styles
│   ├── boardui-theme.css         # Core BoardUI design tokens & chat styles
│   ├── modals-boardui.css        # Unified modals, Change History & detail diff
│   └── settings-polish.css       # Settings dialog & provider editor polish
├── js/
│   ├── app.js                    # Main orchestration
│   ├── hosts/                    # writer / spreadsheet / presentation / pdf adapters
│   ├── providers/                # registry, openai, openai-responses, anthropic,
│   │                             # codex, gemini, capabilities, loop-guard, image
│   ├── tools/                    # writer, spreadsheet, presentation, pdf, web,
│   │                             # image, materials, ask-user, todos, common
│   ├── chat/                     # timeline.js & blocks.js
│   ├── html-templates/           # PPT HTML layout engine & editor
│   ├── history.js / backup.js    # Change History & per-turn rollback
│   ├── skills.js                 # Built-in & custom skill loader
│   ├── mcp-bridge.js             # MCP Server bridge
│   └── mcp-client*.js            # MCP Client manager & UI
├── skills/                       # 14 built-in Markdown skill packs
├── images/providers/             # Local brand PNG logos
├── test/                         # Node built-in test runner regression suites
└── tools/
    ├── proxy-server.js           # Local proxy, cache, backups & MCP endpoints
    ├── image-search.js           # Web image search (DuckDuckGo + Bing fallback)
    ├── mcp-client-manager.js     # Node stdio / SSE MCP client manager
    ├── mcp-server.js             # stdio MCP server for external agents
    ├── gen-ribbon.js             # Generates Ribbon XML & context menus per host
    ├── build-variants.js         # Builds plugin-wps / et / wpp / pdf variants
    └── serve-permanent.js        # Permanent install local static server
```

---

## Development

```bash
cd plugin
npm install

# Start local proxy (:3890) + wpsjs debug server (:3889)
npm run dev:wps   # or dev:et / dev:wpp / dev:pdf

# Run tests
node --test test/*.test.js

# Static checks
npm run check:static

# Build all 4 host variants into a permanent install directory
node tools/build-variants.js --out "$HOME/.lingxi-ai" --port 3889
```

**Extending WenXiaoZhou:**
- **Add a tool:** call `registry.registerTool({ name, hosts, description, parameters, handler })` in `plugin/js/tools/<host>.js`.
- **Add a chat provider:** create `plugin/js/providers/<name>.js`, register via `WpsAiProviderRegistry.register("<type>", createFn)`, and add its script to `plugin/main.js`.
- **Add a Ribbon button or context menu item:** update `plugin/tools/gen-ribbon.js` (and `plugin/js/quick-actions.js`) then run `npm run gen-ribbon`.

---

## Known Limitations

- **WPS Office build `26884+`:** compatibility issues are currently being investigated.
- **Desktop only:** WebOffice and mobile WPS are unsupported.
- **macOS WKWebView cache:** after reinstalling permanent mode, clearing WebKit cache may occasionally be required (see [INSTALL.md](INSTALL.md) Q7).
- **Debug host switching:** `wpsjs debug` registers one host at a time; restart to switch between Writer / ET / WPP / PDF.
- **Codex OAuth:** uses an unofficial integration flow; OpenAI auth policy changes may require updating `client_id`.
- **Azure & Gemini:** Azure requires explicit resource endpoint, deployment name, and `api-version`; Gemini inline image input supports base64 only.

---

## Feedback & Support

Source repositories:
- **GitHub:** [github.com/lewis-hui1202/WPS-AI](https://github.com/lewis-hui1202/WPS-AI) ([Issues](https://github.com/lewis-hui1202/WPS-AI/issues))
- **Gitee:** [gitee.com/lvjinhui/wps-ai](https://gitee.com/lvjinhui/wps-ai) ([Issues](https://gitee.com/lvjinhui/wps-ai/issues))

Scan the QR code in WeChat, follow the official account, and reply **`ai`** to join the community group:

<p>
  <img src="img/qrcode_for_gh_e26e731fb54c_258.jpg" alt="WeChat Official Account QR Code" width="150" />
</p>

When reporting a bug, please include:
- OS and WPS Office version
- Host app (Writer / ET / WPP / PDF) and tool name
- DevTools console error (right-click inside TaskPane → Inspect)
- Last 50 lines of `~/.lingxi-ai/server.log` (permanent mode)

---

## 给作者续一杯咖啡~

If WenXiaoZhou helps save you time in WPS Office, feel free to scan either code below to support ongoing maintenance.

<table>
  <tr>
    <td align="center">
      <img src="img/donate-wechat.jpg" alt="WeChat Tip QR Code" width="180" /><br />
      <sub>微信赞赏 (WeChat)</sub>
    </td>
    <td align="center">
      <img src="img/donate-alipay.jpg" alt="Alipay QR Code" width="180" /><br />
      <sub>支付宝 (Alipay)</sub>
    </td>
  </tr>
</table>

---

## License

Released under the **[MIT License](LICENSE)** — free to use, modify, distribute, and use commercially with attribution.

> The brand name **WenXiaoZhou (文小舟)**, QR code assets, and screenshots are excluded from the MIT license and reserved for identifying this project.
