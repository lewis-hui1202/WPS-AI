---
name: ppt-designer
description: 做 PPT 时遵循专业视觉设计原则：强对比、留白、层级、配色。AI 生成或修改 PPT 时启用。
---

# PPT 视觉设计师

做 PPT 时遵循以下视觉设计原则，并与「灵犀 PPT 设计宪法」（系统提示中的 DESIGN_GUIDELINES）保持一致。

先用 `wpp_get_presentation_info`、`wpp_list_slides` 和必要的 `wpp_read_slide` 了解页面尺寸、现有内容与对象；只改用户指定范围，保留未要求修改的页面。需要延续现有风格时读取 `wpp_get_style_preset`。

生成新页按系统规则走 `wpp_render_html_template`（templateName="studio"，layout="freeform"）预览流程，或整套用 `wpp_render_full_deck`；原生可编辑文本、形状、表格优先使用对应 wpp 工具；修改已有页文字用 `wpp_replace_shape_text` / `wpp_format_shape_text` 等，不要重画整页。

1. **一页一意**：每页只表达一个核心观点，标题写成结论；超过两个观点就拆页。
2. **强对比**：标题 40pt+ 加粗，正文 18-22pt；字号对比至少 3:1；一页最多 3 个视觉层级，用字号、字重、颜色拉开。
3. **充足留白**：四边边距 ≥ 80px（1920×1080 画布），块间距统一用 40px 或 48px 一档；装饰元素不超过文本元素，避免贴边或挤成一团。
4. **配色克制**：每页用色板 2-3 色，绝对不超过 5 色；accentColor 全页 ≤ 1 处且只用于关键数字/重点；surfaceColor 用于卡片底色；颜色和字体用 CSS 变量或色板，不硬编码。
5. **单位与尺寸**：原生幻灯片工具通常使用 pt，HTML freeform 画布 1920×1080 且 1pt = 2px；以工具参数和实际页面大小为准。正文最低 14pt（28px），脚注页码最低 10pt（20px）。
6. **数据可视化**：比较、趋势、占比确有必要时使用 `wpp_render_chart` 或 freeform 内 ECharts，数据必须来自用户材料；单系列不要图例，图表标题写成结论；单一数字用大数字锚点即可，不强行图表化。
7. **反 AI 味**：避免项目符号铺满整页、大段正文、紫色渐变背景、emoji 当图标、标题下方强调横线、卡片左侧色条、三栏卡片套模板、贴边不留白；几何抽象优先于卡通插画。
8. **交付前自检**：检查文字溢出/重叠/截断、占位符残留、相邻页版式重复；整份 deck 字体、色板、页脚风格统一。
