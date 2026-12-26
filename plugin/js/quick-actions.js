(function attachQuickActions(global) {
  "use strict";

  // 三个宿主的快捷指令定义。每条带：
  //   key       — 唯一稳定标识，ribbon 上点击时通过它反查 prompt
  //   label     — 显示文字
  //   category  — 分组标识，用于 ribbon 菜单分组渲染（写作/润色/翻译/...）
  //   prefill   — true 表示需要用户在 [占位] 处补内容，taskpane 收到后会预填输入框，不自动发送
  //   prompt    — 实际指令
  //   size      — 可选，ribbon 按钮尺寸：'large'（大按钮，默认 normal）
  //   icon      — 可选，按钮专属图标（默认按 category 取 CATEGORY_ICON）
  //   screentip / supertip — 可选，鼠标悬停的短标题与说明（英文 ribbon 会查 i18n 词典）
  const QUICK_ACTIONS = {
    wps: [
      // 写作：主按钮「帮我写」大按钮 + 续写/扩写/缩写；重写归到润色组
      { key: "helpWrite", label: "帮我写", category: "writing", size: "large", icon: "images/icons/writing.svg", prefill: true,
        screentip: "帮我写",
        supertip: "点击后在输入框预填模板：写明主题，AI 会写好并插入光标处。",
        prompt: "请帮我写一段关于 [在这里描述主题，比如：项目复盘的 300 字总结] 的内容。先用 wps_insert_text 插入到当前光标位置（用 markdown 自然成段，会渲染成 Word 原生格式）。" },
      { key: "continue", label: "续写", category: "writing", icon: "images/icons/edit.svg", prefill: true, optionalInput: true,
        screentip: "续写",
        supertip: "读取全文，顺着结尾的语气继续写 1-2 段并插入光标处。",
        prompt: "请用 wps_read_document 读取整篇文档了解上下文，然后基于结尾内容续写 1-2 段，承接已有语气，用 wps_insert_text 插入到当前光标位置。" },
      { key: "expand", label: "扩写", category: "writing", flow: "selectionTone", icon: "images/icons/document.svg",
        screentip: "扩写",
        supertip: "把选中的内容展开，补充原因和逻辑，预览确认后再替换。",
        instruction: "在现有信息基础上展开原因和逻辑，保持原意与关键事实。不得编造事例、数据或来源；信息不足时不强行补充。",
        prompt: "读取当前选区，打开扩写预览弹窗，确认后替换选区。" },
      { key: "shrink", label: "缩写", category: "writing", flow: "selectionTone", icon: "images/icons/scrub.svg",
        screentip: "缩写",
        supertip: "把选区压缩到一半左右，保留关键信息，预览确认后再替换。",
        instruction: "把选区压缩到原来的一半左右，保留核心信息与关键事实，删除冗余修饰与重复表达。",
        prompt: "读取当前选区，打开缩写预览弹窗，确认后替换选区。" },

      // 润色：主按钮「快速润色」大按钮 + 重写/优化 + 五个语气改写，同组图标互不相同
      { key: "polish", label: "快速润色", category: "polish", size: "large", flow: "selectionTone", icon: "images/icons/polish.svg",
        screentip: "快速润色",
        supertip: "润色选区：更通顺、更专业、更书面，保持原意，预览确认后再替换。",
        instruction: "润色选区让表达更流畅、更专业、更书面，保持原意与关键事实不变。",
        prompt: "读取当前选区，打开润色预览弹窗，确认后替换选区。" },
      { key: "rewrite", label: "重写", category: "polish", flow: "selectionTone", icon: "images/icons/edit.svg",
        screentip: "重写",
        supertip: "换一种角度或句式重写选区，保持原意，预览确认后再替换。",
        instruction: "从不同角度或不同句式重写选区，保持原意与关键事实，避免与原文逐字相同。",
        prompt: "读取当前选区，打开重写预览弹窗，确认后替换选区。" },
      { key: "optimize", label: "优化", category: "polish", flow: "selectionOptimize", icon: "images/icons/wand.svg",
        screentip: "优化",
        supertip: "对选区做整体优化，预览对比确认后再替换。",
        prompt: "读取当前选区，打开优化预览弹窗，确认后替换选区。" },
      // 五个语气改写按钮统一走选区预览弹窗：先生成 → HTML 形式对比原文/结果 → 一键高亮差异 → 确认替换
      { key: "polishFormal", label: "更正式", category: "polish", flow: "selectionTone", icon: "images/icons/document.svg",
        screentip: "更正式",
        supertip: "把选区改写成更正式的书面语，去除口语词。",
        instruction: "改写成更正式的书面语风格：去除口语词，调整句式，使用规范书面表达，但保持原意。",
        prompt: "读取当前选区，打开改写预览弹窗，按「更正式」风格改写后确认替换。" },
      { key: "polishAcademic", label: "更学术", category: "polish", flow: "selectionTone", icon: "images/icons/writing.svg",
        screentip: "更学术",
        supertip: "把选区改写成准确、客观的学术表达，保留原意和引用。",
        instruction: "使用准确、客观的学术表达，保持论证边界和原意，保留已有引用。不要堆砌术语、强用被动句或编造文献。",
        prompt: "读取当前选区，打开改写预览弹窗，按「更学术」风格改写后确认替换。" },
      { key: "polishGov", label: "党政风", category: "polish", flow: "selectionTone", icon: "images/icons/palette.svg",
        screentip: "党政风",
        supertip: "把选区改写成规范、简洁的公文表达。",
        instruction: "使用规范、简洁的公文表达，明确事项、责任和要求，保持事实不变。避免空泛口号和四字词堆砌，不新增政策依据。",
        prompt: "读取当前选区，打开改写预览弹窗，按「党政风」风格改写后确认替换。" },
      { key: "polishLively", label: "更活泼", category: "polish", flow: "selectionTone", icon: "images/icons/brush.svg",
        screentip: "更活泼",
        supertip: "把选区改写成轻松自然、贴近读者的表达。",
        instruction: "使用轻松自然、贴近读者的表达，让句子有节奏。保持原意，避免刻意设问、夸张修饰和连续比喻。",
        prompt: "读取当前选区，打开改写预览弹窗，按「更活泼」风格改写后确认替换。" },
      { key: "polishCasual", label: "口语化", category: "polish", flow: "selectionTone", icon: "images/icons/scrub.svg",
        screentip: "口语化",
        supertip: "把选区改写成自然口语化的表达。",
        instruction: "改写成自然口语化表达：像日常聊天一样，去除书面化措辞，但保持原意与关键信息。",
        prompt: "读取当前选区，打开改写预览弹窗，按「口语化」风格改写后确认替换。" },

      // 文档：全文级处理（全文润色/排版/校对/合规）+ 选区翻译
      { key: "polishAll", label: "全文润色", category: "document", flow: "documentRewrite", icon: "images/icons/polish.svg",
        screentip: "全文润色",
        supertip: "对整篇文档做整体润色：结构、事实不变，语言更通顺统一。",
        instruction: "对整篇文档做整体润色：保持结构、章节顺序、关键事实和数据不变，让语言更通顺、更专业；统一术语；删除冗余；不要新增段落或观点。",
        prompt: "读取整篇文档，打开全文润色预览弹窗，确认后替换全文。" },
      { key: "format", label: "AI 排版", category: "document", size: "large", flow: "formatPreview", icon: "images/icons/palette.svg",
        screentip: "AI 排版",
        supertip: "读取全文并生成富文本排版方案，预览确认后替换全文。",
        prompt: "读取全文并打开富文本排版预览，确认后替换全文。" },
      { key: "proofread", label: "批注校对", category: "document", flow: "proofread", icon: "images/icons/check.svg",
        screentip: "批注校对",
        supertip: "对全文做批注式校对：错别字、语病、标点、逻辑问题直接标成 Word 批注。",
        prompt: "对全文做批注式校对：错别字/语病/标点/逻辑问题直接以 Word 批注标在原文位置。" },
      { key: "compliance", label: "合规检查", category: "document", flow: "compliance", icon: "images/icons/document.svg",
        screentip: "合规检查",
        supertip: "按检查清单核查全文，命中问题以批注标注并分级。",
        prompt: "按检查清单核查全文，命中问题以 Word 批注标注并按高/中/低分级。" },
      { key: "genToc", label: "生成/更新目录", category: "document", icon: "images/icons/slides.svg",
        screentip: "生成/更新目录",
        supertip: "基于文档标题样式在开头生成目录，或刷新已有目录页码。",
        prompt: "请先用 wps_get_outline 检查文档标题结构；若已有目录则调用 wps_update_toc_fields 刷新页码，否则调用 wps_insert_toc 在正文开头插入 1-3 级目录。完成后简述结果。" },
      { key: "headerFooter", label: "页眉页脚", category: "document", icon: "images/icons/writing.svg", prefill: true,
        screentip: "页眉页脚",
        supertip: "一键设置文档页眉文字与页脚页码。",
        prompt: "请使用 wps_set_header_footer 为文档设置页眉「[填写页眉文字，如：内部评审稿]」，并在页脚添加居中页码。" },
      { key: "watermark", label: "添加水印", category: "document", icon: "images/icons/brush.svg", prefill: true,
        screentip: "添加水印",
        supertip: "为文档添加「内部资料 / 机密 / 草稿」等斜向水印。",
        prompt: "请使用 wps_add_watermark 为当前文档添加斜向水印「[填写水印文字，如：内部资料]」。" },
      { key: "revisionsSummary", label: "修订处理", category: "document", icon: "images/icons/edit.svg",
        screentip: "修订处理",
        supertip: "列出并汇总当前文档全部修订内容，方便统一审阅或处理。",
        prompt: "请调用 wps_manage_revisions(action=\"list\") 读取全部待处理修订，按作者、位置与改动摘要整理成清单；暂不要自动接受或拒绝，等我确认。" },
      { key: "commentsSummary", label: "批注汇总", category: "document", icon: "images/icons/table.svg",
        screentip: "批注汇总",
        supertip: "汇总全文所有批注，按位置、作者与待办事项整理清单。",
        prompt: "请调用 wps_read_comments 读取全文批注，按「序号 / 位置 / 作者 / 批注意见 / 建议行动」整理成 markdown 表格。" },
      { key: "exportPdf", label: "导出 PDF", category: "document", icon: "images/icons/wand.svg",
        screentip: "导出 PDF",
        supertip: "将当前 Word 文档直接导出为同目录 PDF 文件。",
        prompt: "请调用 wps_export_pdf 将当前文档导出为 PDF 文件，完成后告诉我输出路径。" },
      { key: "translate", label: "翻译选中", category: "polish", flow: "selectionTranslate", icon: "images/icons/translate.svg",
        screentip: "翻译选中",
        supertip: "把选中的内容翻译成目标语言，预览确认后再替换。",
        prompt: "读取当前选区，打开翻译预览弹窗，确认后替换选区。" },

      // 总结问答：读全文后产出（摘要/脑图/问答）
      { key: "summary", label: "全文总结", category: "insight", size: "large", flow: "documentReport", reportKind: "summary", icon: "images/icons/document.svg",
        screentip: "全文总结",
        supertip: "通读全文，生成结构化摘要：主旨、要点、核心结论。",
        instruction: "给一份结构化的中文摘要：一级标题写文档主旨；要点列表覆盖各章节核心；最后一段写「核心结论」总括关键判断。保持中性表述，不展开论证。",
        prompt: "读取整篇文档，打开全文总结预览弹窗，可复制或插入到光标位置。" },
      { key: "mindmap", label: "文档脑图", category: "insight", flow: "documentReport", reportKind: "mindmap", icon: "images/icons/slides.svg",
        screentip: "文档脑图",
        supertip: "提炼全文，生成 markdown 大纲形式的脑图。",
        instruction: "提炼成 markdown 大纲形式的脑图：一级标题用 `# `，二级用 `## `，三级用 `### `，要点用 `- `。只保留层级骨架，每条不超过 20 字。",
        prompt: "读取整篇文档，打开文档脑图预览弹窗，可复制或插入到光标位置。" },
      { key: "qa", label: "文档问答", category: "insight", icon: "images/icons/edit.svg", prefill: true,
        screentip: "文档问答",
        supertip: "点击后在输入框预填问题模板：就当前文档提问，AI 基于全文回答。",
        prompt: "请基于当前文档内容回答这个问题：[在这里写你想问的问题]" },

      // 图像：生图 + 素材库
      { key: "image", label: "AI 生成图片", category: "insight", icon: "images/icons/image.svg", prefill: true,
        screentip: "AI 生成图片",
        supertip: "点击后在输入框预填模板：描述画面，AI 生成图片并插入光标处。",
        prompt: "请生成一张关于 [描述要生成的图片内容，比如：科技感的报告封面，深蓝色背景] 的图片，先调用 generate_image 拿到 URL，再用 wps_insert_image 插入到当前光标位置。" },
      { key: "materialLibrary", label: "素材库", category: "insight", icon: "images/icons/palette.svg", modal: "materialLibrary",
        screentip: "素材库",
        supertip: "打开生图素材库，浏览、编辑并插入已生成的图片。",
        prompt: "打开生图素材库。" },

      // 智能：不单独占一组，作为小按钮并进「文小舟」主入口组（core: true）
      { key: "suggest", label: "智能推荐操作", category: "smart", core: true, icon: "images/icons/wand.svg",
        screentip: "智能推荐操作",
        supertip: "读取当前文档，推荐几条可以直接执行的操作。",
        prompt: "请先用 wps_read_document 读一下整篇文档（如果太长就读前 2000 字），分析它的内容类型、风格、语气、潜在问题。基于这些观察调用 suggest_quick_actions 工具给我 5-8 条针对这篇文档具体可执行的操作建议。每条 label 不超过 12 个字，prompt 要明确指定调用什么工具完成什么。完成 suggest_quick_actions 后简单说一句你看到了什么。" }
    ],

    et: [
      // 一键美化：主按钮（large）+ 高频排版项；低频的居中/智能表/条件格式也在本组，图标各不相同
      { key: "beautify", label: "智能美化", category: "beautify", size: "large", icon: "images/icons/polish.svg",
        screentip: "智能美化",
        supertip: "一键美化当前表格：自适应行列宽、加边框、表头样式和对齐。",
        prompt: "请对当前活动工作表的表格执行智能美化：先用 et_get_sheet_info 确认 UsedRange 或当前选区，然后调用 et_beautify_range 一次完成。按表格特点选档位和样式：layout 选 compact 紧凑（字段多、列窄）/ middle 适中（常规数据表，默认）/ wide 宽松（汇报展示、行少）/ screen 适屏（列多、要铺满一屏）；preset 选 grid 网格（默认）/ stripe 隔行底纹（长表更易读）/ plain 简约（轻量、只要表头下边线）。不要再用 et_format_range / et_set_borders 逐项手工美化。完成后用一句话说明选了哪个档位、哪种样式、处理了哪个区域。" },
      { key: "autofit", label: "自动列宽", category: "beautify", icon: "images/icons/edit.svg",
        screentip: "自动列宽",
        supertip: "按内容自动调整当前表格的行高和列宽。",
        prompt: "请先用 et_get_sheet_info 取到活动工作表的 UsedRange，然后调用 et_autofit 对该区域执行 dimension=both 的自适应。完成后简短告诉我处理了哪个区域。" },
      { key: "freezeHeader", label: "冻结首行", category: "beautify", icon: "images/icons/document.svg",
        screentip: "冻结首行",
        supertip: "冻结表头行，向下滚动查看数据时表头始终可见。",
        prompt: "请冻结首行表头方便滚动查看：用 et_freeze_panes(splitRow=1, splitColumn=0)。如需同时冻结首列告诉我。完成后确认一句。" },
      { key: "centerAll", label: "全部居中", category: "beautify", icon: "images/icons/brush.svg",
        screentip: "全部居中",
        supertip: "把当前数据区全部设为水平居中加垂直居中。",
        prompt: "请用 et_get_sheet_info 取到活动工作表的 UsedRange，然后调用 et_set_alignment 把整个 UsedRange 设为 h=center, v=center, wrap=true。完成后用一句话告诉我。" },
      { key: "createTable", label: "转成智能表", category: "beautify", icon: "images/icons/table.svg",
        screentip: "转成智能表",
        supertip: "把当前数据区转成带筛选和隔行底纹的智能表，可继续套用表格样式。",
        prompt: "请把当前数据区转成智能表（自带筛选 + 隔行底纹）：先用 et_get_sheet_info 找到含表头的 UsedRange，再用 et_create_table（styleName 选一个如 TableStyleMedium2）。完成后告诉我表名和范围。" },
      { key: "conditionalFormat", label: "条件格式高亮", category: "beautify", icon: "images/icons/palette.svg",
        screentip: "条件格式高亮",
        supertip: "用色阶、数据条或极值规则高亮当前选区，让重点数据一眼可见。",
        prompt: "请给当前选区加条件格式突出重点：先用 et_get_sheet_info 确认选区，再用 et_add_conditional_format——数值分布用 color_scale 色阶或 data_bar 数据条；找极值/异常用 top10/bottom10 或 above_average/below_average。完成后说明用了哪种规则。" },
      { key: "protectSheet", label: "保护工作表", category: "beautify", icon: "images/icons/check.svg",
        screentip: "保护工作表",
        supertip: "锁定当前工作表结构与公式，防止误编辑。",
        prompt: "请调用 et_protect_sheet 保护当前活动工作表（不设强密码），并简短提示我已开启保护。" },
      { key: "exportPdf", label: "导出 PDF", category: "beautify", icon: "images/icons/slides.svg",
        screentip: "导出 PDF",
        supertip: "将当前表格直接导出为 PDF 方便分发与打印。",
        prompt: "请调用 et_export_pdf 将当前工作簿导出为 PDF 文件，完成后告诉我输出路径。" },

      // 数据整理：清洗类操作（删空行/去重/分列/合并/汇总）
      { key: "deleteBlank", label: "删除空白行", category: "data", icon: "images/icons/scrub.svg",
        screentip: "删除空白行",
        supertip: "删除当前数据区里完全为空的行。",
        prompt: "请先用 et_get_sheet_info 找到 UsedRange，再用 et_read_range 读取 UsedRange 的全部数据。识别所有完全为空的行（每个单元格都是空字符串或 null），然后调用 et_delete_rows 按从下往上的顺序删除它们。删除完成后告诉我删了哪些行。" },
      { key: "dedupe", label: "数据去重", category: "data", size: "large", icon: "images/icons/check.svg",
        screentip: "数据去重",
        supertip: "删除当前数据区中的重复行，默认按整行判重。",
        prompt: "请先用 et_get_sheet_info 找到含表头的 UsedRange，再用 et_remove_duplicates 去除重复行（columns 省略=按所有列判重；若只按某几列去重，先告诉我列名我再指定）。完成后告诉我删了多少行。" },
      { key: "splitColumns", label: "文本分列", category: "data", icon: "images/icons/edit.svg",
        screentip: "文本分列",
        supertip: "把选中的单列按分隔符拆成多列。",
        prompt: "请把当前选中的单列按分隔符拆成多列：先用 et_get_sheet_info 确认选区，再用 et_text_to_columns（delimiter 选 comma/space/tab/semicolon，其它字符用 other + otherChar）执行。完成后说明分成了几列。" },
      { key: "mergeSame", label: "合并同值", category: "data", icon: "images/icons/table.svg",
        screentip: "合并同值",
        supertip: "把选中列里相邻且内容相同的单元格合并。",
        prompt: "请用 et_get_sheet_info 找到当前选区（如果没有选区就用 UsedRange 的第一列），然后用 et_read_range 读取该列数据。识别相邻、内容相同的单元格段，按段调用 et_merge_cells 合并。完成后告诉我合并了哪些段。" },
      { key: "subtotal", label: "分类汇总", category: "data", icon: "images/icons/document.svg",
        screentip: "分类汇总",
        supertip: "按分组列排序后，对数值列做求和、计数或平均等汇总。",
        prompt: "请对当前数据做分类汇总：先用 et_read_range 读 UsedRange 了解列，确定 [分组列] 和 [要汇总的列]。因为 et_subtotal 要求先按分组列排好序，请先用 et_sort_range 按分组列排序，再用 et_subtotal（func=sum/count/average）汇总。完成后简述结果。" },
      { key: "sortFilter", label: "排序与筛选", category: "data", icon: "images/icons/wand.svg", prefill: true,
        screentip: "排序与筛选",
        supertip: "按指定列升降序排列并开启表头自动筛选。",
        prompt: "请先用 et_get_sheet_info 查看表头与范围，再按 [列名或列号] 做 [升序/降序] 排序（et_sort_range），并为表头开启自动筛选（et_set_autofilter）。" },
      { key: "numberFormat", label: "统一数字格式", category: "data", icon: "images/icons/polish.svg", prefill: true,
        screentip: "统一数字格式",
        supertip: "将指定列统一为货币、百分比、千分位或日期格式。",
        prompt: "请用 et_get_sheet_info 和 et_read_range 识别列类型，然后用 et_set_number_format 把 [目标列或区域] 统一设置为 [货币/百分比/千分位/日期] 格式。" },
      { key: "dataValidation", label: "下拉验证", category: "data", icon: "images/icons/brush.svg", prefill: true,
        screentip: "下拉验证",
        supertip: "为指定列添加枚举下拉菜单或数值范围校验。",
        prompt: "请使用 et_add_data_validation 为 [目标区域，如 C2:C100] 添加下拉列表校验，可选项为：[选项1,选项2,选项3]。" },

      // 公式与解读：写公式（预填模板）+ 解释公式 / 解释数据（只读）
      { key: "genFormula", label: "写公式", category: "formula", size: "large", icon: "images/icons/wand.svg", prefill: true,
        screentip: "写公式",
        supertip: "点击后在输入框预填模板：用中文描述计算逻辑，AI 会写入公式。",
        prompt: "我想在 [目标区域，如 D2:D100] 计算 [用中文描述计算逻辑，如：单价列 × 数量列]。请先用 et_get_sheet_info 看维度/表头和当前选区，再用 et_set_formula 把合适的公式写入目标区域（相对引用会自动逐行填充，公式不用带前导 =）。完成后一句话说明公式含义。" },
      { key: "explainFormula", label: "解释公式", category: "formula", icon: "images/icons/document.svg",
        screentip: "解释公式",
        supertip: "用大白话解释选中单元格里的公式在算什么，不改数据。",
        prompt: "请用 et_get_selection 拿到当前选区的第一个单元格，用 et_read_cell 读取它的 Formula 和 Value。如果是公式，用简单中文解释：这个公式做了什么、每个函数/引用的作用、可能的边界情况；如果不是公式而是常量，说明它可能来自哪个引用。不要改单元格。" },
      { key: "explainRange", label: "解释数据", category: "formula", icon: "images/icons/table.svg",
        screentip: "解释数据",
        supertip: "读出当前表格，说明每列含义、数据分布和可疑之处，不改数据。",
        prompt: "请用 et_get_sheet_info 找到 UsedRange，然后 et_read_range 读取前 30 行数据（大表就采样）。基于列名和数据分布告诉我：这张表是什么内容？每列是什么含义？有没有明显异常（缺失/重复/格式不一致）？不要改数据。" },
      { key: "anomalyCheck", label: "异常检查", category: "formula", icon: "images/icons/check.svg",
        screentip: "异常检查",
        supertip: "只读排查公式报错、空值、重复行与明显离群数值。",
        prompt: "请用 et_get_sheet_info 和 et_read_range 检查当前表格，排查 #REF!/#DIV/0!/#N/A/#VALUE! 等公式错误、关键列空值、重复记录与明显离群值，按「位置 / 问题类型 / 建议修复」列出清单，不直接改数据。" },

      // 图表与图片：可视化生成（图表/迷你图预填模板 + 生图/素材库）
      { key: "insertChart", label: "AI 生成图表", category: "viz", size: "large", icon: "images/icons/slides.svg", prefill: true,
        screentip: "AI 生成图表",
        supertip: "点击后在输入框预填模板：描述想要的图，AI 按数据范围插入图表。",
        prompt: "请基于数据生成图表：先用 et_get_sheet_info 拿到当前选区/UsedRange（含表头）作为 dataRange，判断合适的图表类型（趋势→line、占比→pie、对比→column），再用 et_insert_chart 插入并给个标题。完成后说明用了什么图、数据范围是什么。" },
      { key: "sparkline", label: "迷你图", category: "viz", icon: "images/icons/table.svg",
        screentip: "迷你图",
        supertip: "为每一行数据在旁边生成趋势迷你图。",
        prompt: "请为每行数据生成趋势迷你图：先用 et_get_sheet_info 找到数据区与放置列（通常在数据右侧空列），再用 et_add_sparkline（type=line 折线，location=放迷你图的列如 F2:F10，dataRange=对应每行的数据）。完成后说明放在哪列。" },
      { key: "image", label: "AI 生成图片", category: "viz", icon: "images/icons/image.svg", prefill: true,
        screentip: "AI 生成图片",
        supertip: "点击后在输入框预填模板：描述画面，AI 生成图片并插入表格。",
        prompt: "请生成一张关于 [描述要生成的图片内容，比如：数据主题的装饰插图、报表封面] 的图片：先调用 generate_image 拿到图片 URL，再用 et_insert_image 插入——它默认放到当前选中单元格的左上角。完成后告诉我插到哪里了。" },
      { key: "materialLibrary", label: "素材库", category: "viz", icon: "images/icons/palette.svg", modal: "materialLibrary",
        screentip: "素材库",
        supertip: "打开生图素材库，浏览、编辑并插入已生成的图片。",
        prompt: "打开生图素材库。" },

      { key: "suggest", label: "智能推荐操作", category: "smart", core: true, icon: "images/icons/wand.svg",
        screentip: "智能推荐操作",
        supertip: "读取当前表格，推荐几条可以直接执行的操作。",
        prompt: "请先用 et_get_sheet_info 看一下活动工作表的维度，再用 et_read_range 读取 UsedRange 前 20 行（如果数据少于 20 行就全部）。基于看到的数据特征（列名、值类型、是否有空行、是否有数字等），调用 suggest_quick_actions 工具给我 5-8 条针对这个表的具体可执行操作建议。每条 label 不超过 12 字，prompt 是一句完整指令，用到的工具名要明确写出来。完成 suggest_quick_actions 后简单说一句你看到了什么。" }
    ],

    wpp: [
      { key: "genPpt", label: "AI 生成 PPT", category: "generate", size: "large", icon: "images/icons/slides.svg", prefill: true,
        screentip: "AI 生成 PPT",
        supertip: "输入主题与页数，AI 自动生成整套演示文稿并补充演讲者备注。",
        prompt: "请帮我生成一份关于 [描述主题，如：2026 年第一季度复盘报告，10 页，包含封面/摘要/数据/结论] 的 PPT。流程：先用 wpp_get_presentation_info 看现状；如果是空文档/我要求重做，就为每一页调 wpp_add_slide（合理选择 layout=title/text/sectionHeader/comparison），并通过 title 和 body 字段填入内容；末尾用 wpp_set_notes 给每页加演讲者备注。完成后告诉我每页大概内容。" },
      { key: "fromOutline", label: "大纲生成 PPT", category: "generate", icon: "images/icons/document.svg", modal: "outline",
        screentip: "大纲生成 PPT",
        supertip: "打开大纲编辑弹窗，按章节结构一键生成演示文稿。",
        prompt: "（大纲生成 PPT 走专门的弹窗输入大纲；如果你看到这个 prompt，说明 modal 没正常打开。）" },
      { key: "cover", label: "AI 生成封面", category: "generate", icon: "images/icons/writing.svg", prefill: true,
        screentip: "AI 生成封面",
        supertip: "在演示文稿首页生成主副标题封面页。",
        prompt: "请帮我做一张吸引眼球的封面：主标题 [写主标题，比如：项目 Alpha 启动会]，副标题/作者 [写副标题或留空]。先用 wpp_add_slide(afterIndex=0, layout='title') 在最前面插入一页，再调 wpp_set_title 填主标题，必要时 wpp_add_text_box 加副标题/日期。" },
      { key: "genOne", label: "AI 生成单页", category: "generate", icon: "images/icons/edit.svg", prefill: true,
        screentip: "AI 生成单页",
        supertip: "在当前页后按主题插入一页新幻灯片。",
        prompt: "请在当前位置之后插入一张新幻灯片，主题是 [描述这一页的内容，比如：第二季度销售额同比增长 23%，给出关键数据和原因]。流程：wpp_add_slide(layout='text', title=..., body=...)，根据需要再 wpp_add_text_box 补充。" },
      { key: "genMany", label: "AI 生成多页", category: "generate", icon: "images/icons/wand.svg", prefill: true,
        screentip: "AI 生成多页",
        supertip: "围绕一个主题连续生成多页结构清晰的幻灯片。",
        prompt: "请围绕主题 [描述主题] 生成 [3-5] 页幻灯片，结构层次清晰（如：概述 → 数据 → 案例 → 结论）。每一页用 wpp_add_slide(title, body) 插入，最后告诉我各页大致内容。" },
      { key: "insertChart", label: "插入数据图表", category: "generate", icon: "images/icons/table.svg", prefill: true,
        screentip: "插入数据图表",
        supertip: "根据你的描述或数据绘制图表并插入当前幻灯片。",
        prompt: "请使用 wpp_render_chart 根据以下数据生成图表并插入当前页：[描述图表类型、标题与数据]。完成后简短告知位置。" },
      { key: "image", label: "AI 生成图片", category: "generate", icon: "images/icons/image.svg", prefill: true,
        screentip: "AI 生成图片",
        supertip: "描述画面生成配图，并自动插入到当前幻灯片。",
        prompt: "请生成一张关于 [描述图片，如：未来感的科技城市夜景，蓝紫色调] 的图片，并插入到当前幻灯片：先调 generate_image 拿到 URL，再用 wpp_add_picture(fileName=URL, left=80, top=120, width=560) 放到合适位置。" },
      { key: "materialLibrary", label: "素材库", category: "generate", icon: "images/icons/palette.svg", modal: "materialLibrary",
        screentip: "素材库",
        supertip: "打开生图素材库，浏览、编辑并插入已生成的图片。",
        prompt: "打开生图素材库。" },

      { key: "helpWrite", label: "帮我写", category: "rewrite", icon: "images/icons/writing.svg", prefill: true,
        screentip: "帮我写",
        supertip: "输入主题生成适合 PPT 展示的精炼文案并插入当前页。",
        prompt: "请围绕 [描述主题] 帮我写一段适合放在 PPT 上的内容。如果要替换某个形状的文字，先 wpp_read_slide 找到目标形状的 index，再 wpp_replace_shape_text 写入；如果是新内容，用 wpp_add_text_box 在当前页加一个文本框。" },
      { key: "helpEdit", label: "帮我改", category: "rewrite", icon: "images/icons/edit.svg",
        screentip: "帮我改",
        supertip: "读取当前页文字，优化措辞、错别字与表达结构。",
        prompt: "请用 wpp_read_slide 读当前幻灯片所有形状文本，识别需要改进的地方（措辞、错别字、语气、结构），然后逐个用 wpp_replace_shape_text 改写。改完简短说一下改了什么。" },
      { key: "expand", label: "扩写", category: "rewrite", icon: "images/icons/document.svg", prefill: true,
        screentip: "扩写",
        supertip: "把当前页指定形状的要点扩写成更完整的表达。",
        prompt: "请扩写当前幻灯片中第 [形状序号] 个形状的文字（先用 wpp_read_slide 看一下序号），把要点扩写为完整段落，再用 wpp_replace_shape_text 写回。" },
      { key: "shrink", label: "缩写", category: "rewrite", icon: "images/icons/slides.svg", prefill: true,
        screentip: "缩写",
        supertip: "把当前页指定形状的文字压缩到一半左右，保留重点。",
        prompt: "请缩写当前幻灯片中第 [形状序号] 个形状的文字，压缩到原来一半左右、保留核心要点，用 wpp_replace_shape_text 写回。" },
      { key: "polish", label: "润色", category: "rewrite", icon: "images/icons/polish.svg",
        screentip: "润色",
        supertip: "逐个润色当前页文字，保持原意、更通顺专业。",
        prompt: "请用 wpp_read_slide 读当前幻灯片所有有文字的形状，逐个润色（保持原意，更通顺、更专业），用 wpp_replace_shape_text 写回。完成后总结一下改动。" },
      { key: "simplifyPage", label: "简化这页", category: "rewrite", icon: "images/icons/brush.svg",
        screentip: "简化这页",
        supertip: "把当前页过长的段落提炼成 3-5 条精简要点。",
        prompt: "请用 wpp_read_slide 看当前幻灯片，识别文字过多的形状，用 wpp_replace_shape_text 把每个长段落压缩成 3-5 个要点，保留核心信息，去掉冗余。完成后简短说改了哪些形状。" },
      { key: "alignShapes", label: "一键对齐", category: "rewrite", icon: "images/icons/check.svg",
        screentip: "一键对齐",
        supertip: "将当前页多个文本框或图片整齐对齐、避免错位。",
        prompt: "请先用 wpp_read_slide 查看当前页所有形状位置与尺寸，再用 wpp_align_shapes 对齐排列不齐的元素（保持标题与正文层级），完成后说明做了哪些调整。" },
      { key: "transitionAnim", label: "切换与动画", category: "rewrite", icon: "images/icons/image.svg",
        screentip: "切换与动画",
        supertip: "为整份演示文稿统一设置克制的淡入切换或要点动画。",
        prompt: "请使用 wpp_set_slide_transition 为演示文稿各页设置统一的柔和淡入切换效果（如 fade），如有重点内容页再适当添加入场动画（wpp_add_animation）。" },
      { key: "changeBg", label: "换背景配色", category: "rewrite", icon: "images/icons/table.svg", prefill: true,
        screentip: "换背景配色",
        supertip: "按主题色一键更换当前页或整份 PPT 背景。",
        prompt: "请使用 wpp_set_slide_background 将 [当前页 / 全部页面] 的背景设为 [填写风格或色值，如：深蓝商务风 #102A43]。" },

      { key: "speakerNotes", label: "AI 演讲稿", category: "check", size: "large", icon: "images/icons/writing.svg",
        screentip: "AI 演讲稿",
        supertip: "通读整份 PPT，为每一页生成口语化演讲稿并写入备注。",
        prompt: "请用 wpp_list_slides 看整份演示文稿，再逐页 wpp_read_slide 看每页内容，为每一页生成 1-3 句口语化的演讲稿，用 wpp_set_notes 写入到该页备注。完成后告诉我已为多少页加了备注。" },
      { key: "onePageNotes", label: "这页演讲稿", category: "check", icon: "images/icons/edit.svg",
        screentip: "这页演讲稿",
        supertip: "为当前幻灯片生成 30-60 秒口语化演讲稿并写入备注。",
        prompt: "请用 wpp_read_slide 读当前幻灯片，为其生成 30-60 秒口语化的演讲稿，用 wpp_set_notes 写入到当前页备注。完成后告诉我大意。" },
      { key: "explainSlide", label: "解释这页", category: "check", icon: "images/icons/document.svg",
        screentip: "解释这页",
        supertip: "用大白话解读当前页的核心内容、受众和结论。",
        prompt: "请用 wpp_read_slide 读当前幻灯片的全部文字，用一段自然中文解释这一页在讲什么、面向什么听众、核心结论是什么。不要改文档。" },
      { key: "proofread", label: "AI 检查校对", category: "check", icon: "images/icons/check.svg",
        screentip: "AI 检查校对",
        supertip: "检查整份 PPT 的错别字、语法与一致性问题，只给清单不改稿。",
        prompt: "请用 wpp_list_slides 看整份演示文稿，再 wpp_read_slide 逐页读文字，找出错别字、用词不当、语法错误、不一致之处。直接列出问题清单（按页码 + 形状序号 + 建议改法），不要直接改文档；改不改由我来决定。" },
      { key: "commentsSummary", label: "批注汇总", category: "check", icon: "images/icons/table.svg",
        screentip: "批注汇总",
        supertip: "汇总整份演示文稿所有批注，按页码生成修改清单。",
        prompt: "请调用 wpp_read_comments 读取整份 PPT 的批注，按「页码 / 作者 / 批注内容 / 建议修改」整理成 markdown 表格。" },
      { key: "exportPdf", label: "导出 PDF", category: "check", icon: "images/icons/slides.svg",
        screentip: "导出 PDF",
        supertip: "将当前演示文稿导出为 PDF 文件便于外发审阅。",
        prompt: "请调用 wpp_export_pdf 将当前演示文稿导出为 PDF 文件，完成后告诉我输出路径。" },

      { key: "suggest", label: "智能推荐操作", category: "smart", core: true, icon: "images/icons/wand.svg",
        screentip: "智能推荐操作",
        supertip: "分析当前演示文稿，推荐几条可以直接执行的操作。",
        prompt: "请先用 wpp_get_presentation_info 和 wpp_list_slides 了解当前演示文稿（页数、各页标题/版式/字数），然后调用 suggest_quick_actions 工具给我 5-8 条针对这份 PPT 具体可执行的操作建议（比如：缺封面的话提醒生成封面；某些页文字太多建议拆分；缺备注的话建议生成演讲稿等等）。每条 label ≤12 字，prompt 写明要调用哪些工具。" }
    ],

    pdf: [
      // PDF 走「双通道」（app.js preparePdfContext）：数字版由 proxy /pdf-extract 抽带页码文本
      // 喂给任意模型（便宜、可分块、页码准）；扫描件/无文字层自动回退整文件多模态附件。
      // COM 的 pdf_read_document 在整合阅读模式抓不到字，仅留作回退，标准流程不依赖。
      { key: "parallelTranslate", label: "对照翻译", category: "translate", size: "large", icon: "images/icons/translate.svg", modal: "parallelTranslate",
        screentip: "对照翻译",
        supertip: "打开双栏对照翻译弹窗，按页阅读原文与译文。" },
      { key: "fullTranslate", label: "全文翻译", category: "translate", icon: "images/icons/writing.svg", prefill: true, attachActivePdf: true,
        screentip: "全文翻译",
        supertip: "将当前 PDF 或指定页码范围翻译成目标语言并标注页码。",
        prompt: "请基于当前 PDF 内容作答。请将 [全部页面 / 第 X-Y 页] 翻译成 [目标语言，默认简体中文]，按页码分段输出（如 [P1]），保留原有标题层级、列表与专有名词。" },
      { key: "mindmap", label: "文档脑图", category: "translate", icon: "images/icons/slides.svg", attachActivePdf: true,
        screentip: "文档脑图",
        supertip: "提炼 PDF 章节结构，生成带页码的 Markdown 层级大纲。",
        prompt: "请基于当前 PDF 内容作答。请提炼成带页码的 markdown 大纲形式脑图：一级用 `# `，二级用 `## `，三级用 `### `，要点用 `- ` 并在末尾标明页码（如 [P2]）。每条精炼到 25 字以内。" },

      { key: "summary", label: "全文总结", category: "document", size: "large", icon: "images/icons/document.svg", attachActivePdf: true,
        screentip: "全文总结",
        supertip: "生成带页码引用的结构化摘要：概括、要点与关键结论。",
        prompt: "请基于当前 PDF 内容作答。请输出结构化 markdown 摘要：\n\n## 一句话概括\n（≤30 字）\n\n## 核心要点\n5-8 条，每条结尾标注页码 [P3]\n\n## 关键结论 / 数据\n\n## 我可以基于此追问的 3 个问题\n\n基于 PDF 实际内容写，不要泛泛而谈。" },
      { key: "qa", label: "PDF 问答", category: "document", icon: "images/icons/edit.svg", prefill: true, attachActivePdf: true,
        screentip: "PDF 问答",
        supertip: "就当前 PDF 提问，回答附带对应页码引用。",
        prompt: "请基于当前 PDF 内容作答。请基于 PDF 内容回答：[在这里写你的问题]\n\n回答时引用相关页码（如 [P3]）。PDF 里没有的明确说『PDF 中未提及』，不要编造。" },
      { key: "pageHighlights", label: "逐页要点", category: "document", icon: "images/icons/table.svg", attachActivePdf: true,
        screentip: "逐页要点",
        supertip: "按页码顺序梳理每一页的核心信息与关键数据。",
        prompt: "请基于当前 PDF 内容作答。请按页码顺序（[P1]、[P2]...）逐页提炼核心要点与关键数字，每页 2-4 条，简洁准确，不要遗漏重要页。" },
      { key: "explainTerms", label: "术语解释", category: "document", icon: "images/icons/polish.svg", attachActivePdf: true,
        screentip: "术语解释",
        supertip: "提取并通俗解释文档中的专业术语、缩写和关键概念。",
        prompt: "请基于当前 PDF 内容作答。请提取文档中出现的重要专业术语、英文缩写和关键概念，用表格列出：术语 / 首次出现页码 / 通俗解释 / 在本文中的含义。" },

      { key: "extractInfo", label: "信息提取", category: "review", size: "large", icon: "images/icons/table.svg", attachActivePdf: true,
        screentip: "信息提取",
        supertip: "提取关键字段、日期、金额与表格，输出为结构化清单。",
        prompt: "请基于当前 PDF 内容作答。请提取文档中的关键结构化信息（主体/名称、日期、金额/数值、核心指标、关键条款或表格数据），按清晰的 markdown 表格输出，每条注明来源页码 [Px]。" },
      { key: "riskReview", label: "风险审阅", category: "review", icon: "images/icons/check.svg", attachActivePdf: true,
        screentip: "风险审阅",
        supertip: "排查合同、协议或报告中的潜在风险条款并分级标注页码。",
        prompt: "请基于当前 PDF 内容作答。请以审阅视角检查文档中的潜在风险、模糊表述、权责不对等、违约/限制条款或前后矛盾之处。按高/中/低风险分级列出：问题、原文摘要、页码 [Px]、修改建议。" },
      { key: "paperReview", label: "论文精读", category: "review", icon: "images/icons/document.svg", attachActivePdf: true,
        screentip: "论文精读",
        supertip: "按研究问题、方法、实验数据、结论与局限快速拆解论文。",
        prompt: "请基于当前 PDF 内容作答。请按学术论文精读框架拆解：\n1. 研究问题与动机\n2. 核心方法/模型/框架\n3. 关键实验结果与核心数据\n4. 主要贡献\n5. 局限性与可延伸方向\n每部分均附带相关页码 [Px]。" },

      { key: "suggest", label: "智能推荐操作", category: "smart", core: true, icon: "images/icons/wand.svg", attachActivePdf: true,
        screentip: "智能推荐操作",
        supertip: "识别当前 PDF 类型，推荐几条可直接执行的分析操作。",
        prompt: "请基于当前 PDF 内容作答。判断这是什么类型的 PDF（合同 / 论文 / 报告 / 教材 / 说明书 / 其他），然后调用 suggest_quick_actions 给我 5-8 条针对性建议。每条 label ≤12 字，prompt 写完整指令；最后用一句话告诉我你看到了什么。" }
    ]
  };

  // 分组在 ribbon 菜单里展示的中文标题；顺序也决定了菜单内分组的顺序
  const CATEGORY_LABELS = {
    writing: "写作",
    polish: "润色",
    translate: "翻译",
    document: "文档",
    insight: "总结问答",
    image: "图像",
    generate: "生成",
    rewrite: "改写",
    check: "校对",
    review: "提取与审阅",
    beautify: "一键美化",
    data: "数据整理",
    formula: "公式与解读",
    viz: "图表与图片",
    chart: "图表",
    smart: "智能",
    other: "其他"
  };

  // 每个 category 在 ribbon 上使用的图标（黑白线性 SVG）
  const CATEGORY_ICON = {
    writing: "images/icons/writing.svg",
    polish: "images/icons/polish.svg",
    translate: "images/icons/translate.svg",
    document: "images/icons/document.svg",
    insight: "images/icons/document.svg",
    image: "images/icons/image.svg",
    generate: "images/icons/slides.svg",
    rewrite: "images/icons/edit.svg",
    check: "images/icons/check.svg",
    beautify: "images/icons/brush.svg",
    data: "images/icons/table.svg",
    chart: "images/icons/table.svg",
    formula: "images/icons/document.svg",
    viz: "images/icons/slides.svg",
    smart: "images/icons/wand.svg",
    other: "images/ai.png"
  };

  const CATEGORY_ORDER_BY_HOST = {
    wps: ["writing", "polish", "document", "insight", "image", "smart"],
    et:  ["beautify", "data", "formula", "viz", "smart"],
    wpp: ["generate", "rewrite", "check", "smart"],
    pdf: ["translate", "document", "review", "smart"]
  };

  function findByKey(host, key) {
    const list = QUICK_ACTIONS[host] || [];
    return list.find((a) => a.key === key) || null;
  }

  /**
   * 把宿主下的所有 chip 按 category 分组返回（保留 prefill 标记，
   * ribbon 点击 prefill 类时 taskpane 会预填输入框而不是自动发送）。
   * 同时透传可选的按钮外观字段（size / icon / screentip / supertip / core），供 ribbon 生成器使用。
   * core: true 的指令不单独成组，由 ribbon 生成器并入主入口「文小舟」组。
   * 返回：[{ category, label, actions: [{key,label,prefill,size,icon,screentip,supertip,core}] }, ...]
   */
  function getRibbonGroups(host) {
    const list = QUICK_ACTIONS[host] || [];
    const order = CATEGORY_ORDER_BY_HOST[host] || ["other"];
    const buckets = new Map(order.map((cat) => [cat, []]));
    list.forEach((act) => {
      const cat = act.category && buckets.has(act.category) ? act.category : "other";
      if (!buckets.has(cat)) buckets.set(cat, []);
      buckets.get(cat).push(act);
    });
    const groups = [];
    buckets.forEach((actions, cat) => {
      if (!actions || actions.length === 0) return;
      groups.push({
        category: cat,
        label: CATEGORY_LABELS[cat] || cat,
        actions: actions.map((a) => ({
          key: a.key,
          label: a.label,
          prefill: !!a.prefill,
          flow: a.flow || "",
          size: a.size || "",
          icon: a.icon || "",
          screentip: a.screentip || "",
          supertip: a.supertip || "",
          core: !!a.core
        }))
      });
    });
    return groups;
  }

  global.WpsAiQuickActions = {
    QUICK_ACTIONS,
    CATEGORY_LABELS,
    CATEGORY_ICON,
    CATEGORY_ORDER_BY_HOST,
    findByKey,
    getRibbonGroups
  };
})(window);
