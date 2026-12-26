<script setup lang="ts">
const props = defineProps<{
  scene: 'ppt' | 'excel' | 'writer'
  isZh: boolean
}>()

const progressOpen = ref(false)
const toolsOpen = ref(false)
const selectedOption = ref<'toc' | 'other'>('toc')
const confirmState = ref<'pending' | 'submitted' | 'skipped'>('pending')
const confirmCollapsed = ref(false)

const streamRef = ref<HTMLElement | null>(null)

const scrollStreamIfNeeded = () => {
  nextTick(() => {
    if (!streamRef.value) return
    if (props.scene === 'writer') {
      streamRef.value.scrollTop = streamRef.value.scrollHeight
    } else {
      streamRef.value.scrollTop = 0
    }
  })
}

watch(() => props.scene, () => {
  progressOpen.value = false
  toolsOpen.value = false
  confirmState.value = 'pending'
  confirmCollapsed.value = false
  selectedOption.value = 'toc'
  scrollStreamIfNeeded()
})

onMounted(scrollStreamIfNeeded)

const meta = computed(() => {
  if (props.scene === 'ppt') {
    return {
      changes: 1,
      modelShort: 'deepseek-v4...',
      modelFull: 'deepseek-v4-flash · 16分21秒',
      modelFullEn: 'deepseek-v4-flash · 16m 21s',
      effort: props.isZh ? '低' : 'Low',
      busy: false,
      toolLabel: props.isZh ? '调用了 1 个技能' : 'Called 1 skill',
      toolTime: '3.2s',
      toolItems: ['ppt_design_skill · 3.2s'],
      tasks: props.isZh
        ? ['联网搜索咖啡机高清配图', '生成 5 页苹果风浅色大纲', '构建封面与视觉规范', '插入痛点与场景对比页', '生成三列核心亮点与参数表', '完成总结页与页码校对']
        : ['Search high-res product images online', 'Draft 5-slide minimal outline', 'Build cover and palette system', 'Insert pain-point comparison slide', 'Generate highlights & spec table', 'Finalize summary slide']
    }
  }
  if (props.scene === 'excel') {
    return {
      changes: 6,
      modelShort: 'deepseek-v4...',
      modelFull: 'deepseek-v4-flash · 4.3s',
      modelFullEn: 'deepseek-v4-flash · 4.3s',
      effort: props.isZh ? '低' : 'Low',
      busy: false,
      toolLabel: props.isZh ? '调用了 4 个工具' : 'Called 4 tools',
      toolTime: '1.6s',
      toolItems: ['et_get_sheet_info · 0.2s', 'et_read_range(B1:C13) · 0.4s', 'et_insert_chart(column) · 0.7s', 'et_style_chart · 0.3s'],
      tasks: []
    }
  }
  return {
    changes: 3,
    modelShort: 'deepseek-v4...',
    modelFull: 'deepseek-v4-flash · 12.3s',
    modelFullEn: 'deepseek-v4-flash · 12.3s',
    effort: props.isZh ? '高' : 'High',
    busy: confirmState.value === 'pending',
    toolLabel: props.isZh ? '调用了 6 个工具' : 'Called 6 tools',
    toolTime: '8.7s',
    toolItems: ['wps_get_outline · 1.2s', 'wps_read_paragraphs(2,31) · 2.4s', 'wps_detect_toc_pattern · 1.5s', 'wps_ask_user · 0.3s'],
    tasks: []
  }
})

const submitConfirm = () => {
  confirmState.value = 'submitted'
}

const skipConfirm = () => {
  confirmState.value = 'skipped'
}

const resetConfirm = () => {
  confirmState.value = 'pending'
  selectedOption.value = 'toc'
}
</script>

<template>
  <div class="bui-win" :aria-label="isZh ? '文小舟插件界面模拟' : 'Wenxiaozhou plugin preview'">
    <!-- Floating macOS Titlebar -->
    <div class="bui-titlebar">
      <div class="bui-traffic" aria-hidden="true">
        <span class="red"></span>
        <span class="yellow"></span>
        <span class="green"></span>
      </div>
      <div class="bui-title">{{ isZh ? '文小舟' : 'Wenxiaozhou' }}</div>
      <span class="bui-title-spacer"></span>
    </div>

    <!-- Real Plugin Header Bar (BoardUI Pill Tabs + Model Select Pill) -->
    <div class="bui-header">
      <div class="bui-header-left">
        <img src="/logo.png" alt="" class="bui-logo" />
        <span class="bui-status-dot" aria-hidden="true"></span>
        <span class="bui-tab active">{{ isZh ? 'AI 助手' : 'AI Chat' }}</span>
        <span class="bui-tab">
          {{ isZh ? '改动记录' : 'Changes' }}
          <span class="bui-count tabular-nums">{{ meta.changes }}</span>
        </span>
        <span class="bui-tab hide-narrow">{{ isZh ? '生图' : 'Image' }}</span>
      </div>

      <div class="bui-header-right">
        <span class="bui-model-pill">
          <Icon name="sparkles" :size="11" />
          <span>{{ meta.modelShort }}</span>
          <Icon name="chevron-right" :size="11" class="caret-down" />
        </span>
      </div>
    </div>

    <!-- Optional Task Progress Bar (PPT Scene) -->
    <div v-if="scene === 'ppt'" class="bui-progress-wrap">
      <button type="button" class="bui-progress-bar" @click="progressOpen = !progressOpen">
        <span class="bui-progress-left">
          <Icon name="chevron-right" :size="12" :class="{ rotated: progressOpen }" />
          <span>{{ isZh ? '任务进度' : 'Task progress' }}</span>
        </span>
        <span class="bui-progress-count tabular-nums">6/6</span>
      </button>
      <ul v-if="progressOpen" class="bui-progress-list">
        <li v-for="(item, idx) in meta.tasks" :key="idx">
          <Icon name="check" :size="12" />
          <span>{{ item }}</span>
        </li>
      </ul>
    </div>

    <!-- BoardUI Rounded Neutral-100 Chat Canvas -->
    <div class="bui-canvas">
      <div ref="streamRef" class="bui-stream">
        <!-- SCENE 1: PPT (NOVA Barista) -->
        <template v-if="scene === 'ppt'">
          <div class="bui-user-bubble">
            <template v-if="isZh">
              帮我做一套 5 页的「智能咖啡机产品介绍」PPT，风格简洁现代、留白充足（偏苹果风浅色系）。<br />
              要求：<br />
              1. 严禁调用 generate_image 生图。<br />
              2. 所有配图必须用 web_image_search 联网查找，选中高清图并 save=true 存素材库复用。<br />
              3. 走 html 模板 / freeform 渲染插入 PPT，包含封面、痛点、核心亮点、参数对比、总结页。<br />
              4. 先给我看大纲，我确认后再生成页面。
            </template>
            <template v-else>
              Create a 5-slide "Smart Coffee Machine" deck in a clean, minimal light style.<br />
              1. Use web_image_search for real product photos and reuse them from the library.<br />
              2. Render via HTML layouts with cover, pain points, 3-col highlights, spec table, and summary.<br />
              3. Share the outline first before generating slides.
            </template>
          </div>

          <div class="bui-ai-block">
            <div class="bui-ai-meta">
              <strong>{{ isZh ? '文小舟' : 'Wenxiaozhou' }}</strong>
              <span>{{ isZh ? meta.modelFull : meta.modelFullEn }}</span>
            </div>

            <button type="button" class="bui-tool-row" @click="toolsOpen = !toolsOpen">
              <Icon name="tool" :size="12" />
              <span>{{ meta.toolLabel }}</span>
              <span class="bui-tool-time tabular-nums">{{ meta.toolTime }}</span>
              <Icon name="check" :size="12" class="bui-ok" />
            </button>
            <div v-if="toolsOpen" class="bui-tool-detail">
              <div v-for="t in meta.toolItems" :key="t">{{ t }}</div>
            </div>

            <div class="bui-ai-text">
              <p>
                {{ isZh
                  ? '下面是 5 页大纲，视觉按你要求的苹果风浅色系来做。'
                  : 'Here is the 5-slide outline styled in a clean light aesthetic.'
                }}
              </p>
              <p>
                <strong>{{ isZh ? '统一视觉设定（用于整套 5 页）' : 'Unified visual system (all 5 slides)' }}</strong>
                {{ isZh
                  ? '底色用浅灰白 #F5F5F7，卡片用纯白 #FFFFFF，标题使用深炭黑 #1D1D1F，整体保持充足留白与克制层次。'
                  : 'Soft gray canvas #F5F5F7, crisp white cards #FFFFFF, charcoal headings #1D1D1F, with generous whitespace.'
                }}
              </p>
            </div>
          </div>
        </template>

        <!-- SCENE 2: EXCEL (Action Box + Blue-dot List) -->
        <template v-else-if="scene === 'excel'">
          <div class="bui-action-box">
            <div class="bui-action-title">{{ isZh ? 'AI 生成图表' : 'AI Generate Chart' }}</div>
            <div class="bui-action-body">
              {{ isZh
                ? '请基于数据生成图表：先用 et_get_sheet_info 拿到当前选区/UsedRange（含表头）作为 dataRange，判断适合的图表类型（趋势→line、占比→pie、对比→column），再用 et_insert_chart 插入并给个标题。完成后说明用了什么图、数据范围是什么。'
                : 'Inspect UsedRange with et_get_sheet_info, pick the best chart type (line, pie, or column), insert it with et_insert_chart, and explain the range and title.'
              }}
            </div>
            <div class="bui-action-note">
              {{ isZh ? '补充要求：帮我结合当前表格，给我做一个图表' : 'Note: Build a chart based on the current table.' }}
            </div>
          </div>

          <div class="bui-ai-block">
            <div class="bui-ai-meta">
              <strong>{{ isZh ? '文小舟' : 'Wenxiaozhou' }}</strong>
              <span>{{ isZh ? meta.modelFull : meta.modelFullEn }}</span>
            </div>

            <button type="button" class="bui-tool-row" @click="toolsOpen = !toolsOpen">
              <Icon name="tool" :size="12" />
              <span>{{ meta.toolLabel }}</span>
              <span class="bui-tool-time tabular-nums">{{ meta.toolTime }}</span>
              <Icon name="check" :size="12" class="bui-ok" />
            </button>
            <div v-if="toolsOpen" class="bui-tool-detail">
              <div v-for="t in meta.toolItems" :key="t">{{ t }}</div>
            </div>

            <div class="bui-ai-text">
              <p>{{ isZh ? '图表已插入「项目数据」工作表。' : 'Chart inserted into the "Project Data" sheet.' }}</p>
              <ul class="bui-dot-list">
                <li>
                  <strong>{{ isZh ? '图表类型：' : 'Chart type: ' }}</strong>
                  {{ isZh
                    ? '柱形图（column）。表中 12 条记录都是不同变电站检修项目的金额，因此适合用柱形图对比各项目金额的高低；这些数据不涉及时间趋势，也不属于占比结构。'
                    : 'Column chart. The 12 rows compare maintenance amounts across substation projects rather than time trends or proportions.'
                  }}
                </li>
                <li>
                  <strong>{{ isZh ? '数据范围：' : 'Data range: ' }}</strong>
                  {{ isZh
                    ? 'B1:C13，即包含表头的「项目名称」和「金额」两列。序号是编号，不适合作为数据使用。'
                    : 'B1:C13 covering Project Name and Amount headers (excluding sequence IDs).'
                  }}
                </li>
                <li>
                  <strong>{{ isZh ? '标题：' : 'Title: ' }}</strong>
                  {{ isZh ? '各项目金额对比' : 'Project Amount Comparison' }}
                </li>
              </ul>
            </div>
          </div>
        </template>

        <!-- SCENE 3: WRITER (Revision Mode + Interactive Confirm Card) -->
        <template v-else>
          <div class="bui-user-bubble short">
            {{ isZh ? '帮我优化一下菜单' : 'Please polish the menu' }}
          </div>

          <div class="bui-ai-block">
            <div class="bui-ai-meta">
              <strong>{{ isZh ? '文小舟' : 'Wenxiaozhou' }}</strong>
              <span>{{ isZh ? meta.modelFull : meta.modelFullEn }}</span>
            </div>

            <button type="button" class="bui-tool-row" @click="toolsOpen = !toolsOpen">
              <Icon name="tool" :size="12" />
              <span>{{ meta.toolLabel }}</span>
              <span class="bui-tool-time tabular-nums">{{ meta.toolTime }}</span>
              <Icon name="check" :size="12" class="bui-ok" />
            </button>
            <div v-if="toolsOpen" class="bui-tool-detail">
              <div v-for="t in meta.toolItems" :key="t">{{ t }}</div>
            </div>

            <div v-if="confirmState === 'pending'" class="bui-live-step">
              <span class="bui-pulse-dot" aria-hidden="true"></span>
              <span>{{ isZh ? '执行工具 · 等待你确认' : 'Running tool · Waiting for confirmation' }}</span>
            </div>

            <!-- Authentic Interactive 待你确认 Card -->
            <div v-if="confirmState === 'pending'" class="bui-confirm-card">
              <div class="bui-confirm-head">
                <div class="bui-confirm-title-wrap">
                  <span class="bui-q-icon" aria-hidden="true">?</span>
                  <div>
                    <div class="bui-confirm-title">{{ isZh ? '待你确认' : 'Confirmation needed' }}</div>
                    <div class="bui-confirm-sub">
                      {{ isZh ? '选好后提交，AI 会按你的选择继续' : 'Select an option and submit to continue' }}
                    </div>
                  </div>
                </div>
                <button type="button" class="bui-collapse-link" @click="confirmCollapsed = !confirmCollapsed">
                  {{ confirmCollapsed ? (isZh ? '展开' : 'Expand') : (isZh ? '收起' : 'Collapse') }}
                </button>
              </div>

              <div v-if="!confirmCollapsed" class="bui-confirm-body">
                <div class="bui-confirm-meta">
                  <strong>{{ isZh ? '优化对象' : 'Target section' }}</strong>
                  <span>{{ isZh ? '单选' : 'Single choice' }}</span>
                </div>
                <div class="bui-confirm-q">
                  {{ isZh
                    ? '你说的“菜单”是指文档开头的这 30 条目录清单吗（1. 变压器 2 ... 30. 调速器 60）？'
                    : 'Do you mean the 30-item table of contents at the top (1. Transformer ... 30. Governor)?'
                  }}
                </div>

                <label class="bui-radio-card" :class="{ selected: selectedOption === 'toc' }">
                  <input v-model="selectedOption" type="radio" value="toc" />
                  <span class="bui-radio-content">
                    <span class="bui-radio-label">
                      {{ isZh ? '是，指开头的目录清单' : 'Yes, the table of contents' }}
                      <em class="bui-rec-tag">{{ isZh ? '推荐' : 'Recommended' }}</em>
                    </span>
                    <span class="bui-radio-desc">
                      {{ isZh ? '文档第 2–31 段，30 条「序号、名称 + 页码」' : 'Paragraphs 2–31, 30 numbered entries with pages' }}
                    </span>
                  </span>
                </label>

                <label class="bui-radio-card" :class="{ selected: selectedOption === 'other' }">
                  <input v-model="selectedOption" type="radio" value="other" />
                  <span class="bui-radio-content">
                    <span class="bui-radio-label">{{ isZh ? '不是，指别的' : 'No, something else' }}</span>
                    <span class="bui-radio-desc">{{ isZh ? '请在下方补充说明是哪部分' : 'Specify which section in the input below' }}</span>
                  </span>
                </label>

                <div class="bui-confirm-actions">
                  <button type="button" class="bui-skip-btn" @click="skipConfirm">
                    {{ isZh ? '跳过' : 'Skip' }}
                  </button>
                  <button type="button" class="bui-submit-btn" @click="submitConfirm">
                    {{ isZh ? '提交' : 'Submit' }}
                  </button>
                </div>
              </div>
            </div>

            <div v-else class="bui-ai-text bui-confirmed-note">
              <p v-if="confirmState === 'submitted'">
                {{ selectedOption === 'toc'
                  ? (isZh ? '已收到确认，正在以修订模式统一优化第 2–31 段目录清单的对齐、点线与页码格式。' : 'Confirmed. Updating paragraphs 2–31 with tracked changes for clean TOC alignment.')
                  : (isZh ? '已取消目录修改。请在下方输入你想优化的具体章节或表格。' : 'Got it. Specify the exact section or table you want to polish.')
                }}
              </p>
              <p v-else>
                {{ isZh ? '已跳过该确认步骤，暂未改动原文。' : 'Skipped confirmation; no edits were made.' }}
              </p>
              <button type="button" class="bui-reset-link" @click="resetConfirm">
                {{ isZh ? '重置确认演示' : 'Reset demo' }}
              </button>
            </div>
          </div>
        </template>
      </div>

      <!-- Revision Mode Lock Strip (Writer scene) -->
      <div v-if="scene === 'writer' && confirmState === 'pending'" class="bui-lock-strip">
        <span class="bui-lock-dot" aria-hidden="true"></span>
        <span>{{ isZh ? 'AI 正在编辑（修订模式，改动记为修订）' : 'AI editing (revision mode, changes tracked)' }}</span>
      </div>

      <!-- BoardUI White Capsule Composer (with exact conic-gradient orbit glow when busy!) -->
      <div class="bui-composer" :class="{ 'is-busy': meta.busy }">
        <div class="bui-composer-placeholder">
          {{ isZh ? '例如：把当前选区内容润色得更专业' : 'e.g. Polish the selected text professionally' }}
        </div>
        <div class="bui-composer-foot">
          <div class="bui-composer-left">
            <span class="bui-circle-ico" aria-hidden="true">+</span>
            <span class="bui-circle-ico" aria-hidden="true">⇄</span>
          </div>
          <div class="bui-composer-right">
            <span class="bui-effort-pill">
              {{ meta.effort }}
            </span>
            <span class="bui-send-btn" aria-hidden="true">
              <Icon name="arrow-right" :size="13" class="arrow-up" />
            </span>
            <span v-if="meta.busy" class="bui-stop-btn" aria-hidden="true">
              <i></i>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ==========================================================================
   Faithful BoardUI Plugin Window Replica (from plugin/css/chat-boardui.css)
   ========================================================================== */
.bui-win {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 16px;
  box-shadow: 0 20px 50px rgba(10, 10, 10, 0.12), 0 2px 8px rgba(10, 10, 10, 0.04);
  display: flex;
  flex-direction: column;
  padding: 8px 10px 10px;
  gap: 8px;
  font-size: 13px;
  line-height: 1.55;
  color: #171717;
  min-width: 0;
  height: 100%;
}

/* Titlebar */
.bui-titlebar {
  display: grid;
  grid-template-columns: 52px 1fr 52px;
  align-items: center;
  padding: 2px 4px 4px;
}

.bui-traffic {
  display: inline-flex;
  gap: 6px;
}

.bui-traffic span {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.bui-traffic .red { background: #ff5f57; }
.bui-traffic .yellow { background: #febc2e; }
.bui-traffic .green { background: #28c840; }

.bui-title {
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  color: #171717;
  letter-spacing: -0.01em;
}

/* Header pill bar */
.bui-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 2px;
  flex-wrap: nowrap;
}

.bui-header-left {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.bui-logo {
  width: 20px;
  height: 20px;
  object-fit: contain;
  flex-shrink: 0;
}

.bui-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
}

.bui-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  color: #525252;
  padding: 4px 8px;
  border-radius: 999px;
  white-space: nowrap;
}

.bui-tab.active {
  background: #eff6ff;
  color: #155dfc;
  font-weight: 600;
}

.bui-count {
  display: inline-grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: #155dfc;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
}

.bui-model-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: #eff6ff;
  border: 1px solid #dbeafe;
  color: #193cb8;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}

.caret-down {
  transform: rotate(90deg);
  opacity: 0.65;
}

/* Task progress collapsible bar */
.bui-progress-wrap {
  border: 1px solid #ebebeb;
  border-radius: 12px;
  background: #fafafa;
  overflow: hidden;
}

.bui-progress-bar {
  width: 100%;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: #262626;
  cursor: pointer;
}

.bui-progress-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bui-progress-left .icon {
  color: #737373;
  transition: transform 180ms ease;
}
.bui-progress-left .icon.rotated {
  transform: rotate(90deg);
}

.bui-progress-count {
  color: #737373;
  font-weight: 500;
}

.bui-progress-list {
  list-style: none;
  margin: 0;
  padding: 0 12px 10px 26px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #525252;
}

.bui-progress-list li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.bui-progress-list .icon { color: #16a34a; }

/* BoardUI #f7f7f7 Chat Canvas */
.bui-canvas {
  flex: 1;
  background: #f7f7f7;
  border-radius: 20px;
  padding: 12px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.bui-stream {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  max-height: 430px;
  padding: 2px 4px 4px;
}

/* User message bubble (BoardUI white rounded-2xl + subtle contact shadow) */
.bui-user-bubble {
  align-self: flex-end;
  max-width: 88%;
  background: #ffffff;
  color: #171717;
  border-radius: 16px;
  padding: 10px 14px;
  font-size: 12.5px;
  line-height: 1.58;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.bui-user-bubble.short {
  padding: 8px 14px;
}

/* Ribbon Action Box (Excel scene) */
.bui-action-box {
  align-self: flex-end;
  max-width: 90%;
  background: #ffffff;
  border-radius: 16px;
  padding: 11px 14px;
  font-size: 12.5px;
  line-height: 1.55;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bui-action-title {
  font-weight: 700;
  color: #0a0a0a;
}

.bui-action-body {
  color: #525252;
}

.bui-action-note {
  color: #262626;
  padding-top: 4px;
  border-top: 1px solid #f0f0f0;
}

/* Assistant block (cardless on #f7f7f7 canvas!) */
.bui-ai-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 4px;
}

.bui-ai-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12.5px;
}

.bui-ai-meta strong {
  color: #0a0a0a;
  font-weight: 700;
}

.bui-ai-meta span {
  color: #737373;
  font-size: 12px;
}

/* Timeline tool call collapse row */
.bui-tool-row {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 2px 0 2px 14px;
  margin-left: 4px;
  border-left: 1.5px solid #d4d4d4;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: inherit;
  font-size: 12px;
  color: #525252;
  cursor: pointer;
  align-self: flex-start;
  transition: color 160ms ease;
}

.bui-tool-row:hover {
  color: #155dfc;
}

.bui-tool-time {
  color: #a3a3a3;
}

.bui-ok {
  color: #16a34a;
}

.bui-tool-detail {
  margin-left: 4px;
  padding: 6px 10px 6px 14px;
  border-left: 1.5px solid #dbeafe;
  font-size: 11.5px;
  color: #525252;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bui-ai-text p {
  margin: 0 0 8px;
  font-size: 12.5px;
  line-height: 1.62;
  color: #262626;
}

.bui-ai-text p:last-child {
  margin-bottom: 0;
}

.bui-dot-list {
  margin: 4px 0 0;
  padding: 0 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.58;
  color: #262626;
}

.bui-dot-list li::marker {
  color: #2b7fff;
}

/* Active step indicator */
.bui-live-step {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding-left: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #155dfc;
}

.bui-pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2b7fff;
  box-shadow: 0 0 0 3px rgba(43, 127, 255, 0.18);
}

/* Authentic Interactive 待你确认 Card */
.bui-confirm-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
}

.bui-confirm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: #fafafa;
  border-bottom: 1px solid #f0f0f0;
}

.bui-confirm-title-wrap {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.bui-q-icon {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #eff6ff;
  color: #155dfc;
  font-weight: 700;
  font-size: 12px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.bui-confirm-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #171717;
}

.bui-confirm-sub {
  font-size: 11.5px;
  color: #737373;
}

.bui-collapse-link {
  appearance: none;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #525252;
  font-family: inherit;
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
}

.bui-confirm-body {
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bui-confirm-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: #737373;
}

.bui-confirm-meta strong {
  color: #155dfc;
}

.bui-confirm-q {
  font-size: 12.5px;
  font-weight: 600;
  color: #171717;
  line-height: 1.5;
}

.bui-radio-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 160ms ease, background-color 160ms ease;
}

.bui-radio-card.selected {
  border-color: #93c5fd;
  background: #f8fbff;
}

.bui-radio-card input {
  margin-top: 3px;
  accent-color: #155dfc;
}

.bui-radio-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bui-radio-label {
  font-size: 12px;
  font-weight: 600;
  color: #171717;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.bui-rec-tag {
  font-style: normal;
  font-size: 11px;
  font-weight: 600;
  color: #155dfc;
  background: #eff6ff;
  padding: 1px 6px;
  border-radius: 5px;
}

.bui-radio-desc {
  font-size: 11.5px;
  color: #737373;
}

.bui-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.bui-skip-btn,
.bui-submit-btn {
  appearance: none;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 14px;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease;
}

.bui-skip-btn {
  border: 1px solid transparent;
  background: transparent;
  color: #525252;
}
.bui-skip-btn:hover { background: #f5f5f5; }

.bui-submit-btn {
  border: 0;
  background: linear-gradient(180deg, #2b7fff 0%, #155dfc 100%);
  color: #ffffff;
}
.bui-submit-btn:hover {
  background: linear-gradient(180deg, #3392ff 0%, #155dfc 100%);
}

.bui-confirmed-note {
  background: #ffffff;
  border-radius: 12px;
  padding: 10px 12px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}

.bui-reset-link {
  appearance: none;
  border: 0;
  background: transparent;
  color: #155dfc;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
  text-decoration: underline;
}

/* Revision mode lock strip */
.bui-lock-strip {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #ebebeb;
  font-size: 12px;
  color: #525252;
}

.bui-lock-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #737373;
  flex-shrink: 0;
}

/* Exact BoardUI White Capsule Composer + Orbiting Conic-Gradient Glow */
@property --bui-site-orbit {
  syntax: "<angle>";
  initial-value: 0deg;
  inherits: false;
}

.bui-composer {
  position: relative;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 20px;
  padding: 10px 12px 9px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}

.bui-composer::before {
  content: '';
  position: absolute;
  inset: -1px;
  padding: 1.5px;
  border-radius: inherit;
  background: conic-gradient(
    from var(--bui-site-orbit),
    rgba(94, 234, 212, 0) 0deg,
    #5eead4 45deg,
    #46baec 135deg,
    #e633a4 225deg,
    #00faa7 305deg,
    rgba(0, 250, 167, 0) 360deg
  );
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  opacity: 0;
  pointer-events: none;
  transition: opacity 360ms ease;
  animation: bui-site-orbit-spin 4.5s linear infinite;
}

.bui-composer.is-busy::before {
  opacity: 0.9;
}

@keyframes bui-site-orbit-spin {
  to { --bui-site-orbit: 360deg; }
}

.bui-composer-placeholder {
  font-size: 12.5px;
  color: #a3a3a3;
  padding: 0 2px;
}

.bui-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.bui-composer-left,
.bui-composer-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bui-circle-ico {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 13px;
  color: #525252;
  background: #fafafa;
  border: 1px solid #f0f0f0;
}

.bui-effort-pill {
  font-size: 11.5px;
  font-weight: 500;
  color: #525252;
  padding: 3px 8px;
  border-radius: 999px;
  background: #f5f5f5;
}

.bui-send-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: linear-gradient(180deg, #2b7fff 0%, #155dfc 100%);
  color: #ffffff;
  display: grid;
  place-items: center;
  box-shadow: 0 1px 2px rgba(21, 93, 252, 0.25);
}

.arrow-up {
  transform: rotate(-90deg);
}

.bui-stop-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #f5f5f5;
  display: grid;
  place-items: center;
}

.bui-stop-btn i {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: #262626;
  display: block;
}

@media (max-width: 640px) {
  .hide-narrow {
    display: none;
  }
  .bui-stream {
    max-height: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bui-composer::before {
    animation: none;
    opacity: 0 !important;
  }
}
</style>
