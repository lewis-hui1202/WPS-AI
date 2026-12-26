<div align="center">

<h1>文小舟 · WenXiaoZhou</h1>
<p><strong>面向 WPS Office 四端（文字 / 表格 / 演示 / PDF）的统一 AI 助手。</strong></p>

<p>
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="https://wps-ai.llteac.cn/download"><img src="https://img.shields.io/badge/version-1.4.9-155dfc?style=flat-square" alt="版本 1.4.9" /></a>
  <a href="https://github.com/lewis-hui1202/WPS-AI"><img src="https://img.shields.io/badge/GitHub-WPS--AI-181717?style=flat-square&logo=github" alt="GitHub" /></a>
  <a href="https://gitee.com/lvjinhui/wps-ai"><img src="https://img.shields.io/badge/Gitee-wps--ai-C71D23?style=flat-square&logo=gitee" alt="Gitee" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" alt="许可协议: MIT" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="支持平台" />
  <img src="https://img.shields.io/badge/WPS-文字%20%C2%B7%20表格%20%C2%B7%20演示%20%C2%B7%20PDF-dc2626?style=flat-square" alt="WPS 四端" />
  <img src="https://img.shields.io/badge/AI%20工具-200%2B-0284c7?style=flat-square" alt="200+ AI 工具" />
</p>

<p>
  <a href="https://wps-ai.llteac.cn/download"><strong>立即下载</strong></a> ·
  <a href="https://github.com/lewis-hui1202/WPS-AI">GitHub</a> ·
  <a href="https://gitee.com/lvjinhui/wps-ai">Gitee</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#四端宿主能力">四端能力</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#二次开发">二次开发</a> ·
  <a href="#反馈与交流">反馈</a>
</p>

<br />

<p>
  <img src="img/1.png" width="32%" alt="文小舟截图 1" />
  <img src="img/2.png" width="32%" alt="文小舟截图 2" />
  <img src="img/3.png" width="32%" alt="文小舟截图 3" />
</p>

</div>

> **品牌更名说明**：为避免与 WPS 官方插件名称混淆，本项目已由「灵犀AI」更名为 **「文小舟」**。

> **Vibe Coding 驱动**：架构设计、协议适配、Ribbon 菜单、PPT 模板系统、Word 排版内核、跨平台安装器与文档均通过与 AI 编程助手持续协作迭代而成，欢迎 fork 自行定制。

---

## 核心亮点

| 一套面板 · 四端统一 | 多协议 · 自由接入 | 200+ 工具 · 直接读写文档 |
| :--- | :--- | :--- |
| **文字 / 表格 / 演示 / PDF** 共用统一 TaskPane，自动识别宿主并匹配专属 Ribbon 与右键菜单。 | 内置 **15 条聊天预设**（覆盖 6 类原生协议 + 本地 Ollama）及 **8 类生图渠道**，可同时启用、随时切换。 | 涵盖批量格式/替换/批注、Word 表格排版内核、Excel 一键美化、原生修订模式、逐轮备份回滚与双向 **MCP**。 |

---

## 快速开始

### 1. 下载安装包

前往 **[下载页 → wps-ai.llteac.cn/download](https://wps-ai.llteac.cn/download)** 获取对应平台安装包。安装包已内置 Node.js 运行时，**无需单独安装 Node**。

| 平台 | 安装包 | 约大小 | 说明 |
| :--- | :--- | :--- | :--- |
| **Windows** | `.exe` 安装器 | ~30 MB | 若被杀软误报，安装时可临时关闭实时防护 |
| **macOS** | `.pkg`（Intel + Apple Silicon） | ~35 MB | 未签名包请 **右键 → 打开** 以通过 Gatekeeper |
| **Linux** | x64 / arm64 安装包 | ~35 MB | 支持主流桌面发行版 |

卸载、升级、macOS WebKit 缓存清理与安装器构建见 [INSTALL.md](INSTALL.md)。

### 2. 系统要求

| 项目 | Windows | macOS | Linux |
| :--- | :--- | :--- | :--- |
| **操作系统** | Windows 10 / 11 (x64) | macOS 10.15 Catalina+ | 主流发行版 (x64 / arm64) |
| **WPS 版本** | WPS Office 12.x+ | WPS Office 5.x+ | WPS Office for Linux 11.1+ |
| **内置运行时** | 便携 Node 22 | darwin-x64 / arm64 Node | linux-x64 / arm64 Node |

> 仅支持 WPS 桌面客户端；WebOffice 与移动端 WPS 暂不支持 JSAPI 加载项。

### 3. 配置 AI 模型

1. 完全退出并重启 WPS，在 Ribbon 点击 **「文小舟」** 打开面板。
2. 点击 **设置（⚙）** → **「聊天模型」** → **+ 新增供应商**。
3. 从 **15 条预设**中选择一家（Base URL 已预填），填写 API Key（Codex OAuth 可免 Key 登录，Ollama 可直连本地），点击 **测试对话**。
4. 随时在**聊天框底栏模型选择器**中按供应商切换当前模型。

---

## 核心特性

### AI 接入与对话体验

- **15 条聊天预设 + 自定义 OpenAI 兼容端点**，原生适配 **6 类协议**：Codex（ChatGPT OAuth）、OpenAI Chat Completions、OpenAI Responses API、Anthropic Messages、Google Gemini 原生与 Azure OpenAI。
- **内置预设**：Codex、Anthropic、OpenAI、OpenAI Responses API、Google Gemini、Azure OpenAI、DeepSeek、Kimi / Moonshot、通义千问（DashScope）、智谱 GLM、豆包 / 火山方舟、硅基流动 SiliconFlow、OpenRouter、本地 Ollama 与自定义兼容接口。
- **8 类生图/编辑渠道**：Codex OAuth、Codex 桥接（`sub2api`）、OpenAI（`gpt-image-1` / DALL·E）、OpenRouter、火山方舟 Seedream、即梦 AI 官方、Boogu 本地生图、`toapis.com`（`GPT-Image-2`）。
- **全新底栏模型交互**：单行模型切换器（OpenAI 兼容渠道默认显示 OpenAI 图标，专属品牌保留各自 Logo）、弹窗顶部刷新按钮、实时**上下文进度圆环**与**充能大脑思考强度开关**。
- **流式思考与多模态附件**：按到达顺序实时输出 reasoning，自动映射各协议思考参数；支持 PDF 原生附件与模型能力自动识别。

### Agent 稳定性与安全机制

- **循环守卫（`loop-guard.js`）**：工具循环上限支持填 `0` 不限制（或 `5–500`），内置重复/报错停滞检测，触发后提供**「继续执行 / 调整上限」**卡片，并自动修复异常工具历史记录。
- **内联任务进度与耗时**：参考 Antigravity 风格，将 `steps` 进度清单内联跟随在 AI 回复头部（开始自动展开、完成自动收起），实时统计并持久化总耗时。
- **临时草稿自动落盘与文档锁**：新建未保存文档自动保存至临时工作目录（支持一键另存）；AI 编辑期间锁文档防误操作；支持**直接写入**与**执行前确认**两档模式。
- **原生修订模式（文字）**：开启后 AI 改动记为 Word 原生修订，作者标注为「文小舟」，可逐条审阅。
- **逐轮备份与全新改动记录**：每轮写入自动备份支持一键回滚。重构后的**「改动记录」**按文件分组，展开后采用轻灰抽屉 + `1px` 分割行，点击步骤可打开结构化的**改动前 / 改动后对比与参数弹窗**。
- **可收起确认卡片**：需求模糊时通过 `ask_user_questions` 在输入框上方弹出确认卡片，支持折叠/展开以便对照上方方案。

### 双向 MCP 协议

- **MCP Server**：将 WPS 工具暴露给外部兼容 MCP 的 Agent 与编辑器（如 Cursor、CLI Agent 等），支持一键复制配置 JSON、宿主亲和路由、工具检索与调用日志。
- **MCP Client**：连接外部 MCP 服务（本地 `stdio` 子进程 / 远程 `SSE`），以 `mcp__<服务>__<工具>` 纳入对话直接调用。

### 技能系统与统一设计

- **14 套内置技能**（`plugin/skills/`），同时支持导入 `.md` / `.txt` 与刷新云端目录：
  `ppt-designer`、`word-polish`、`excel-data`、`pdf-reader`、`document-cards`、`article-illustration`、`brand-visual-assets`、`portrait-art-direction`、`prd-ui-concept`、`presentation-stickers`、`product-icon`、`product-multiview`、`storyboard-slides`、`ui-ux-pro-max`。
- **BoardUI 统一视觉体系**：精修全部 10 个设置面板（双列供应商编辑器、实时头部同步、内联模型拉取与自动保存反馈、扁平化缓存管理、Token 消耗 KPI 与圆环图图例）、改动记录、生图、素材库及 Word/Excel/PPT/PDF 弹窗。

---

## 四端宿主能力

当前代码库共注册 **200+ 个 AI 工具**，并配套各宿主专属 Ribbon 与右键菜单：

| 宿主 | 工具数 | Ribbon 布局 | 代表能力 |
| :--- | :---: | :---: | :--- |
| **文字（`wps`）** | **62** | 5 组 · 29 按钮 | Markdown→Word 原生表格与嵌套列表、**Word 表格排版与 AI 美化内核**、批量段落/替换/批注/表格/样式/书签操作、大纲与目录重建、原生修订、页眉/脚注/超链接校验、合规检查 |
| **表格（`et`）** | **62** | 5 组 · 25 按钮 | 批量读写/格式化/公式/批注/清空、**一键 AI 表格美化**、**单元格右键快捷菜单（`ContextMenuCell`）**、排序与分类汇总校验、解冻拆分窗格修复、公式生成与图表 |
| **演示（`wpp`）** | **55** | 4 组 · 24 按钮 | 50+ 精选色板、17 套 HTML 模板与可视化编辑器（拖拽/缩放/吸附参考线）、批量备注/替换/切换/形状/加页/背景/动画、ECharts 图表、全网搜图（DuckDuckGo 空结果自动回退 Bing） |
| **PDF（`pdf`）** | **6** | 4 组 · 11 按钮 | 跨页检索（`pdf_search_text`）、表格提取（`pdf_extract_tables`）、分页总结（`pdf_summarize_pages`）、对照翻译、PDF 问答与生成 PPT 大纲 |
| **通用 / 跨宿主** | **17** | — | `ask_user_questions`、待办清单、生图与改图（`edit_image`）、素材库、`web_image_search`、文档读取辅助 |

---

## 系统架构

```text
WPS Office 宿主（文字 / 表格 / 演示 / PDF）
        │  JSAPI
   TaskPane / 独立弹窗 WebView
   ├── app.js                  主流程编排（对话循环 / 设置 / 时间轴 / 预览）
   ├── hosts/*                 宿主分发与 JSAPI 适配（wps / et / wpp / pdf）
   ├── tools/*                 200+ AI 工具（批量操作 / 表格排版 / PDF / 搜图）
   ├── providers/*             15 预设、6 协议、loop-guard、能力探测、生图
   ├── chat/*                  时间轴块渲染与内联 steps
   ├── html-templates/*        PPT HTML 模板渲染与可视化编辑
   └── skills.js / history.js / mcp-bridge.js / mcp-client-ui.js
        │  本地回环 HTTP（:3889 静态 / :3890 代理与 MCP）
   proxy-server.js（Node.js）
   ├── CORS 代理与 OAuth 辅助
   ├── SQLite / KV 缓存、逐轮备份与草稿自动落盘
   ├── 图片搜索（DuckDuckGo → Bing 回退）与 PDF 解析（pdfjs-dist）
   └── MCP Server / Client 桥接（stdio / SSE）
```

---

## 项目结构

```text
plugin/
├── taskpane.html                 # 业务 UI 与弹窗骨架
├── main.js                       # 声明式脚本加载器
├── manifest.json / ribbon.xml    # 加载项清单与生成的 Ribbon XML
├── css/
│   ├── style.css                 # 基础布局与历史样式
│   ├── boardui-theme.css         # BoardUI 核心变量与对话样式
│   ├── modals-boardui.css        # 弹窗、改动记录与详情对比精修
│   └── settings-polish.css       # 设置弹窗与供应商编辑器精修
├── js/
│   ├── app.js                    # 主 UI 编排
│   ├── hosts/                    # writer / spreadsheet / presentation / pdf
│   ├── providers/                # registry, openai, openai-responses, anthropic,
│   │                             # codex, gemini, capabilities, loop-guard, image
│   ├── tools/                    # writer, spreadsheet, presentation, pdf, web,
│   │                             # image, materials, ask-user, todos, common
│   ├── chat/                     # timeline.js 与 blocks.js
│   ├── html-templates/           # PPT HTML 模板引擎与编辑器
│   ├── history.js / backup.js    # 改动记录与逐轮备份回滚
│   ├── skills.js                 # 内置与自定义技能加载
│   ├── mcp-bridge.js             # MCP Server 桥
│   └── mcp-client*.js            # MCP Client 管理与界面
├── skills/                       # 14 套内置 Markdown 技能包
├── images/providers/             # 本地供应商品牌 PNG 图标
├── test/                         # Node 内置测试回归用例
└── tools/
    ├── proxy-server.js           # 本地代理、缓存、备份与 MCP 端点
    ├── image-search.js           # 全网搜图（DuckDuckGo + Bing 回退）
    ├── mcp-client-manager.js     # Node 侧 stdio / SSE MCP 客户端管理
    ├── mcp-server.js             # 外部 Agent 用 stdio MCP Server
    ├── gen-ribbon.js             # 按宿主生成 Ribbon 与右键菜单
    ├── build-variants.js         # 构建 wps / et / wpp / pdf 四端变体
    └── serve-permanent.js        # 永久模式本地静态服务
```

---

## 二次开发

```bash
cd plugin
npm install

# 拉起本地代理 (:3890) + wpsjs 调试服务 (:3889)
npm run dev:wps   # 或 dev:et / dev:wpp / dev:pdf

# 运行单元测试
node --test test/*.test.js

# 静态检查
npm run check:static

# 构建 4 份宿主变体到永久安装目录
node tools/build-variants.js --out "$HOME/.lingxi-ai" --port 3889
```

**扩展方式：**
- **新增工具**：在 `plugin/js/tools/<host>.js` 调用 `registry.registerTool({ name, hosts, description, parameters, handler })`。
- **新增聊天协议**：新建 `plugin/js/providers/<name>.js`，通过 `WpsAiProviderRegistry.register("<type>", createFn)` 注册，并加入 `plugin/main.js`。
- **新增 Ribbon / 右键按钮**：修改 `plugin/tools/gen-ribbon.js`（及 `plugin/js/quick-actions.js`）后运行 `npm run gen-ribbon`。

---

## 已知限制

- **WPS `26884` 及以上版本**存在兼容性问题，仍在持续排查中。
- 仅支持桌面端 WPS Office，不支持 WebOffice 与移动端 WPS。
- macOS WPS WKWebView 重装永久模式后偶发缓存未刷新，可参考 [INSTALL.md](INSTALL.md) Q7 清理 WebKit 缓存。
- `wpsjs debug` 一次仅注册一个宿主，调试切换宿主需重启。
- Codex OAuth 属于非官方复用方案，OpenAI 调整授权策略时可能需要同步更新 `client_id`。
- Azure 需手动填写资源 endpoint、部署名与 `api-version`；Gemini 图片输入当前仅支持 base64 内联。

---

## 反馈与交流

开源地址：
- **GitHub**：[github.com/lewis-hui1202/WPS-AI](https://github.com/lewis-hui1202/WPS-AI)（[Issues](https://github.com/lewis-hui1202/WPS-AI/issues)）
- **Gitee**：[gitee.com/lvjinhui/wps-ai](https://gitee.com/lvjinhui/wps-ai)（[Issues](https://gitee.com/lvjinhui/wps-ai/issues)）

微信扫码关注公众号，回复 **`ai`** 获取粉丝群入口：

<p>
  <img src="img/qrcode_for_gh_e26e731fb54c_258.jpg" alt="公众号二维码" width="150" />
</p>

反馈 Bug 时请尽量附上：
- 操作系统与 WPS 版本
- 触发的宿主（文字 / 表格 / 演示 / PDF）与工具名称
- 控制台报错（TaskPane 内右键 → 检查）
- `~/.lingxi-ai/server.log` 最后 50 行（永久模式）

---

## 给作者续一杯咖啡~

如果文小舟帮你在日常写作、表格分析或制作 PPT 时省下了时间，欢迎扫码请作者喝杯咖啡支持持续维护。

<table>
  <tr>
    <td align="center">
      <img src="img/donate-wechat.jpg" alt="微信赞赏码" width="180" /><br />
      <sub>微信赞赏</sub>
    </td>
    <td align="center">
      <img src="img/donate-alipay.jpg" alt="支付宝收款码" width="180" /><br />
      <sub>支付宝</sub>
    </td>
  </tr>
</table>

---

## 许可协议

本项目基于 **[MIT License](LICENSE)** 开源，可自由使用、修改、分发与商用，保留版权及许可声明即可。

> 品牌名称「文小舟」、公众号二维码与截图等资产不在 MIT 授权范围内，仅用于标识本项目。
