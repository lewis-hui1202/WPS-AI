# CSV 技能接入记录

2026-12-08，输入：asaicv-agent-skills.csv（仅元数据，无正文）。

已新增三个 WPS 专用原创技能：文章智能配图、长文转卡片、需求文档转 UI 示意图。内容依据用户要求和当前插件工具能力编写，没有复制第三方技能正文、模板、资源或代码。

来源核查：
- guizang-social-card-skill 仓库主页标注 AGPL-3.0，本次未引入其材料：https://github.com/op7418/guizang-social-card-skill
- gbro-cover-design 的现有工作流以固定 3:4 封面提示词为主；本次未复制，WPS 版本按文档用途选择比例：https://github.com/pyang5166/gbro-cover-design
- CSV 中正文配图与 PRD UI 条目没有来源地址，未找到本地正文，不能声称已搬运原技能。

接入方式：复用 skills.js 的 contentPath 懒加载与 use_skill 工具。支持文字和演示宿主，不新增视频、外部发布或 Figma 依赖。需已有文档读写及生图工具能力，生图服务未配置时只输出方案。尚未进行真实文档生成验收或安装到本机 WPS。
