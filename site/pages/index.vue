<script setup lang="ts">
import { RELEASE_PAGE } from '~/utils/release'

const { siteVersion, loadManifest } = useReleaseManifest()
await loadManifest().catch(() => {})
const localePath = useLocalePath()
const { messageObjectList } = useI18nMessages()
const { t, locale } = useI18n()

useSeoMeta({
  title: () => t('index.head_title'),
  description: () => t('index.lead'),
  ogTitle: () => t('index.head_title'),
  ogDescription: () => t('index.lead'),
  twitterTitle: () => t('index.head_title'),
  twitterDescription: () => t('index.lead')
})

interface FeatureMessage {
  title: string
  desc: string
}

interface StatMessage {
  num: string
  label: string
  sub: string
}

const isZh = computed(() => locale.value === 'zh')
const featureMessages = computed(() => messageObjectList<FeatureMessage>('index.features'))
const stats = computed(() => messageObjectList<StatMessage>('index.stats'))

const activeScene = ref<'ppt' | 'excel' | 'writer'>('ppt')
const sceneOrder: Array<'ppt' | 'excel' | 'writer'> = ['ppt', 'excel', 'writer']
const isPaused = ref(false)
const progressKey = ref(0)
const AUTO_PLAY_MS = 6000
let autoTimer: ReturnType<typeof setInterval> | null = null
let prefersReduced = false

const stopAutoPlay = () => {
  if (autoTimer) {
    clearInterval(autoTimer)
    autoTimer = null
  }
}

const nextScene = () => {
  const idx = sceneOrder.indexOf(activeScene.value)
  activeScene.value = sceneOrder[(idx + 1) % sceneOrder.length]
  progressKey.value++
}

const prevScene = () => {
  const idx = sceneOrder.indexOf(activeScene.value)
  activeScene.value = sceneOrder[(idx - 1 + sceneOrder.length) % sceneOrder.length]
  progressKey.value++
}

const selectScene = (id: 'ppt' | 'excel' | 'writer') => {
  activeScene.value = id
  progressKey.value++
  if (!isPaused.value && !prefersReduced) {
    startAutoPlay()
  }
}

const startAutoPlay = () => {
  stopAutoPlay()
  if (prefersReduced || isPaused.value) return
  autoTimer = setInterval(() => {
    if (!isPaused.value) nextScene()
  }, AUTO_PLAY_MS)
}

const onWbEnter = () => {
  isPaused.value = true
  stopAutoPlay()
}

const onWbLeave = () => {
  isPaused.value = false
  progressKey.value++
  startAutoPlay()
}

const scenes = computed(() => [
  {
    id: 'ppt' as const,
    label: isZh.value ? 'PPT 生成' : 'Slides',
    hostBadge: isZh.value ? 'WPS 演示' : 'WPS Slides',
    file: isZh.value ? '1.dps · 智能咖啡机产品介绍' : '1.dps · Coffee Machine Deck',
    fullImg: '/assets/scene-ppt.jpg',
    hostImg: '',
    galleryTitle: isZh.value ? '联网配图并生成 5 页苹果风 PPT' : '5-slide product deck with web images',
    galleryDesc: isZh.value
      ? '先拟定大纲并统一浅灰白视觉系统，联网搜索高清配图入库复用，通过 HTML 模板一次性插入封面、痛点、亮点、参数对比与总结页。'
      : 'Drafts the outline first, collects web images into the library, and renders cover, pain points, highlights, specs, and summary via HTML layouts.'
  },
  {
    id: 'excel' as const,
    label: isZh.value ? 'AI 图表' : 'Charts',
    hostBadge: isZh.value ? 'WPS 表格' : 'WPS Sheets',
    file: isZh.value ? 'Excel数据表测试.xlsx · 项目数据' : 'Excel_Test.xlsx · Project Data',
    fullImg: '/assets/scene-excel.jpg',
    hostImg: '/assets/scene-excel-host.jpg',
    galleryTitle: isZh.value ? '自动识别数据并插入原生柱形图' : 'Auto-detect range and insert native chart',
    galleryDesc: isZh.value
      ? '从功能区一键触发「AI 生成图表」，自动判断 B1:C13 数据范围与对比关系，生成「各项目金额对比」柱形图并解释选用理由。'
      : 'Triggered from the Ribbon action box. Picks B1:C13 automatically, inserts a native column chart, and explains the choice.'
  },
  {
    id: 'writer' as const,
    label: isZh.value ? '修订与确认' : 'Review',
    hostBadge: isZh.value ? 'WPS 文字' : 'WPS Writer',
    file: isZh.value ? '电力系统技术文档（翻译测试版）' : 'Power_System_Doc.docx',
    fullImg: '/assets/scene-writer.jpg',
    hostImg: '/assets/scene-writer-host.jpg',
    galleryTitle: isZh.value ? '歧义先问再改，修订模式全程留痕' : 'Ask before editing with tracked changes',
    galleryDesc: isZh.value
      ? '面对 61 页技术文档与「优化一下菜单」的模糊指令，AI 先读取目录并通过「待你确认」卡片向用户确认范围，再启用原生修订留痕。'
      : 'On a 61-page doc with an ambiguous prompt, AI inspects the TOC, asks for confirmation first, and applies edits as tracked changes.'
  }
])

const currentScene = computed(() => scenes.value.find(s => s.id === activeScene.value) || scenes.value[0])

const lightboxScene = ref<null | { img: string; title: string }>(null)
const openLightbox = (img: string, title: string) => {
  lightboxScene.value = { img, title }
}
const closeLightbox = () => {
  lightboxScene.value = null
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && lightboxScene.value) closeLightbox()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  startAutoPlay()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopAutoPlay()
})

const ecosystemItems: Array<{ brand: 'codex' | 'openai' | 'anthropic' | 'gemini' | 'azure' | 'deepseek' | 'mcp'; name: string }> = [
  { brand: 'codex', name: 'Codex' },
  { brand: 'openai', name: 'OpenAI' },
  { brand: 'anthropic', name: 'Anthropic Claude' },
  { brand: 'gemini', name: 'Google Gemini' },
  { brand: 'azure', name: 'Azure OpenAI' },
  { brand: 'deepseek', name: 'DeepSeek' },
  { brand: 'mcp', name: 'MCP Protocol' }
]
</script>

<template>
  <!-- Hero Stage (bleeds seamlessly to y = 0 behind borderless header) -->
  <section class="hero-stage">
    <div class="container">
      <div class="hero-center">
        <h1 class="hero-title">{{ $t('index.h1_1') }}</h1>
        <p class="hero-lead">{{ $t('index.lead') }}</p>

        <div class="hero-action">
          <NuxtLink class="btn-primary" :to="localePath('/download')">
            <Icon name="download" :size="17" />
            <span>{{ $t('index.btn_download') }}</span>
          </NuxtLink>
          <p class="hero-meta">
            v{{ siteVersion }} · {{ $t('index.rename_notice') }}
            <a :href="RELEASE_PAGE" target="_blank" rel="noopener">GitHub Releases</a>
          </p>
        </div>
      </div>

      <!-- Real Scenario Interactive Workbench Carousel -->
      <div
        class="real-wb"
        @mouseenter="onWbEnter"
        @mouseleave="onWbLeave"
        @focusin="onWbEnter"
        @focusout="onWbLeave"
      >
        <div class="wb-bar">
          <div class="wb-file">
            <span class="wb-dots" aria-hidden="true"><i></i><i></i><i></i></span>
            <span class="wb-filename">{{ currentScene.file }}</span>
          </div>

          <div class="wb-controls">
            <div class="segmented" role="tablist" aria-label="Real WPS scenarios">
              <button
                v-for="s in scenes"
                :key="s.id"
                type="button"
                role="tab"
                :aria-selected="activeScene === s.id"
                :class="{ active: activeScene === s.id }"
                @click="selectScene(s.id)"
              >
                {{ s.label }}
              </button>
            </div>

            <div class="wb-arrows">
              <button
                type="button"
                class="wb-arrow-btn"
                :aria-label="isZh ? '上一个场景' : 'Previous scenario'"
                @click="prevScene"
              >
                <Icon name="chevron-right" :size="14" class="arrow-left" />
              </button>
              <button
                type="button"
                class="wb-arrow-btn"
                :aria-label="isZh ? '下一个场景' : 'Next scenario'"
                @click="nextScene"
              >
                <Icon name="chevron-right" :size="14" />
              </button>
            </div>
          </div>

          <!-- Auto-advance progress track -->
          <div class="wb-progress-rail" aria-hidden="true">
            <span
              :key="`${activeScene}-${progressKey}-${isPaused}`"
              class="wb-progress-fill"
              :class="{ paused: isPaused }"
            ></span>
          </div>
        </div>

        <div class="real-wb-grid">
          <!-- Left: Real WPS Host Document Canvas (all kept mounted via v-show for zero-flash switching) -->
          <div class="real-wb-host">
            <!-- Scene 1: Real PPT Deck -->
            <div v-show="activeScene === 'ppt'" class="ppt-composite">
              <div class="ppt-rail">
                <img
                  src="/assets/scene-ppt-rail.jpg"
                  :alt="isZh ? 'WPS 演示生成的 5 页幻灯片缩略图' : '5 generated slide thumbnails'"
                />
              </div>
              <div class="ppt-slide-canvas">
                <div class="nova-slide">
                  <div class="nova-copy">
                    <div class="nova-kicker">NOVA · 2025 新品发布</div>
                    <div class="nova-title">一杯好咖啡<br />不该这么难</div>
                    <div class="nova-sub">NOVA Barista 智能咖啡机</div>
                    <div class="nova-specs">19Bar 恒压 · 30 秒预热 · 自动清洗</div>
                  </div>
                  <div class="nova-photo">
                    <img
                      src="/assets/scene-ppt-coffee.jpg"
                      :alt="isZh ? 'NOVA Barista 智能咖啡机配图' : 'NOVA Barista coffee machine'"
                    />
                  </div>
                  <div class="nova-foot">
                    <span>NOVA BARISTA</span>
                    <span class="tabular-nums">01 / 05</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Scene 2: Real Excel Screenshot -->
            <div v-show="activeScene === 'excel'" class="host-shot-frame">
              <img
                src="/assets/scene-excel-host.jpg"
                :alt="isZh ? 'WPS 表格真实运行界面：各项目金额对比柱形图' : 'Real WPS Sheets screenshot showing column chart'"
              />
            </div>

            <!-- Scene 3: Real Writer Screenshot -->
            <div v-show="activeScene === 'writer'" class="host-shot-frame">
              <img
                src="/assets/scene-writer-host.jpg"
                :alt="isZh ? 'WPS 文字真实运行界面：电力系统技术文档目录' : 'Real WPS Writer screenshot showing technical document'"
              />
            </div>

            <button
              type="button"
              class="host-expand-link"
              @click="openLightbox(currentScene.fullImg, currentScene.galleryTitle)"
            >
              {{ isZh ? '查看完整桌面截图' : 'View full screenshot' }}
              <Icon name="external" :size="13" />
            </button>
          </div>

          <!-- Right: Authentic BoardUI Plugin Chat Simulator -->
          <div class="real-wb-chat">
            <PluginChatDemo :scene="activeScene" :is-zh="isZh" />
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- Supported AI Providers Logo Marquee -->
  <section class="marquee-band" aria-label="Supported AI providers">
    <div class="container marquee-inner">
      <span class="marquee-label">
        {{ isZh ? '兼容主流协议与大模型' : 'Leading models & MCP' }}
      </span>
      <div class="marquee-viewport">
        <div class="marquee-track">
          <div v-for="copy in 2" :key="copy" class="marquee-group" :aria-hidden="copy === 2">
            <div v-for="item in ecosystemItems" :key="`${copy}-${item.brand}`" class="marquee-item">
              <ProviderLogo :brand="item.brand" />
              <span>{{ item.name }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- Real Desktop Screenshots Gallery -->
  <section class="gallery-band">
    <div class="container">
      <div class="features-head">
        <h2>{{ isZh ? '来自真实办公文档的运行画面' : 'Real screenshots from daily WPS documents' }}</h2>
        <p>
          {{ isZh
            ? '以下为 macOS 版 WPS Office 实际运行截图，点击任意画面可放大查看完整细节。'
            : 'Captured directly inside WPS Office on macOS. Select any screenshot to inspect full resolution.'
          }}
        </p>
      </div>

      <div class="gallery-grid">
        <article
          v-for="s in scenes"
          :key="s.id"
          class="gallery-card"
          role="button"
          tabindex="0"
          @click="openLightbox(s.fullImg, `${s.hostBadge}：${s.galleryTitle}`)"
          @keydown.enter="openLightbox(s.fullImg, `${s.hostBadge}：${s.galleryTitle}`)"
        >
          <div class="gallery-frame">
            <div class="gallery-frame-bar" aria-hidden="true">
              <span class="gf-dots"><i></i><i></i><i></i></span>
              <span class="gf-file">{{ s.file }}</span>
            </div>
            <div class="gallery-shot">
              <img :src="s.fullImg" :alt="s.galleryTitle" loading="lazy" />
            </div>
          </div>

          <div class="gallery-meta">
            <div class="gallery-host-label">{{ s.hostBadge }}</div>
            <h3>{{ s.galleryTitle }}</h3>
            <p>{{ s.galleryDesc }}</p>
            <div class="gallery-cta">
              <span>{{ isZh ? '查看完整原图' : 'Inspect full screenshot' }}</span>
              <Icon name="arrow-right" :size="14" />
            </div>
          </div>
        </article>
      </div>
    </div>
  </section>

  <!-- Asymmetric Bento Capability Grid (inspired by dalangeo.com .workflow .tiles) -->
  <section class="bento-workflow-band">
    <div class="container">
      <div class="features-head">
        <h2>{{ $t('index.features_title') }}</h2>
        <p>
          {{ isZh
            ? '从文档排版、表格图表到演示生成与 PDF 翻译，所有指令都在同一个侧边栏里直接执行。'
            : 'Formatting, charts, slide generation, and PDF translation all happen inside the same sidebar.'
          }}
        </p>
      </div>

      <div class="wf-grid">
        <!-- Tile 1 (span-2): Four hosts in one sidebar -->
        <article class="wf-tile span-2">
          <div class="wf-art wf-art-hosts" aria-hidden="true">
            <span class="wf-connector"></span>
            <div class="wf-host-node">
              <Icon name="file-text" :size="18" />
              <span>{{ isZh ? '文字' : 'Writer' }}</span>
            </div>
            <div class="wf-host-node">
              <Icon name="table" :size="18" />
              <span>{{ isZh ? '表格' : 'Sheets' }}</span>
            </div>
            <div class="wf-host-node active">
              <Icon name="presentation" :size="18" />
              <span>{{ isZh ? '演示' : 'Slides' }}</span>
            </div>
            <div class="wf-host-node">
              <Icon name="file-pdf" :size="18" />
              <span>PDF</span>
            </div>
          </div>
          <h3>{{ featureMessages[0]?.title }}</h3>
          <p>{{ featureMessages[0]?.desc }}</p>
        </article>

        <!-- Tile 2 (span-1): Switch leading models -->
        <article class="wf-tile">
          <div class="wf-art wf-art-bars" aria-hidden="true">
            <div class="wf-bar-row"><i style="width: 92%"></i></div>
            <div class="wf-bar-row"><i class="teal" style="width: 76%"></i></div>
            <div class="wf-bar-row"><i style="width: 84%"></i></div>
            <div class="wf-bar-row"><i class="soft" style="width: 62%"></i></div>
          </div>
          <h3>{{ featureMessages[1]?.title }}</h3>
          <p>{{ featureMessages[1]?.desc }}</p>
        </article>

        <!-- Tile 3 (span-1): Direct document tools (tilted paper stack) -->
        <article class="wf-tile">
          <div class="wf-art wf-art-stack" aria-hidden="true">
            <div class="wf-paper">
              <span class="wf-paper-line w70"></span>
              <span class="wf-paper-line w100"></span>
              <span class="wf-paper-line w85"></span>
              <span class="wf-paper-line accent w55"></span>
            </div>
          </div>
          <h3>{{ featureMessages[2]?.title }}</h3>
          <p>{{ featureMessages[2]?.desc }}</p>
        </article>

        <!-- Tile 4 (span-1): Multimodal + live reasoning -->
        <article class="wf-tile">
          <div class="wf-art wf-art-think" aria-hidden="true">
            <div class="wf-think-card">
              <span class="wf-think-dot"></span>
              <div class="wf-think-lines">
                <i style="width: 88%"></i>
                <i style="width: 64%"></i>
                <i style="width: 76%"></i>
              </div>
            </div>
          </div>
          <h3>{{ featureMessages[3]?.title }}</h3>
          <p>{{ featureMessages[3]?.desc }}</p>
        </article>

        <!-- Tile 5 (span-1): Slide themes & visual editing -->
        <article class="wf-tile">
          <div class="wf-art wf-art-swatches" aria-hidden="true">
            <span class="sw s1"></span>
            <span class="sw s2"></span>
            <span class="sw s3"></span>
            <span class="sw s4"></span>
          </div>
          <h3>{{ featureMessages[4]?.title }}</h3>
          <p>{{ featureMessages[4]?.desc }}</p>
        </article>

        <!-- Tile 6 (span-2): Cross-platform ready to install -->
        <article class="wf-tile span-2">
          <div class="wf-art wf-art-os" aria-hidden="true">
            <div class="wf-os-row">
              <span class="wf-os-item"><Icon name="check" :size="13" /> Windows 10 / 11</span>
              <span class="wf-os-item"><Icon name="check" :size="13" /> macOS Universal</span>
              <span class="wf-os-item"><Icon name="check" :size="13" /> Ubuntu / Debian</span>
              <span class="wf-os-item"><Icon name="check" :size="13" /> {{ isZh ? '银河麒麟 V10' : 'Kylin V10' }}</span>
              <span class="wf-os-item"><Icon name="check" :size="13" /> {{ isZh ? '统信 UOS' : 'UOS V20' }}</span>
            </div>
          </div>
          <h3>{{ featureMessages[5]?.title }}</h3>
          <p>{{ featureMessages[5]?.desc }}</p>
        </article>
      </div>
    </div>
  </section>

  <!-- Airy Ice-Blue Coverage Stats Ribbon (harmonized with dalangeo.com .analysis-panel .stats) -->
  <section class="stats-ribbon-band" aria-label="Product coverage">
    <div class="container">
      <div class="stats-ribbon">
        <div v-for="(stat, idx) in stats" :key="idx" class="stats-cell">
          <div class="stats-num" :class="{ primary: idx === 0 }">{{ stat.num }}</div>
          <div class="stats-label">{{ stat.label }}</div>
          <div class="stats-sub">{{ stat.sub }}</div>
        </div>
      </div>
    </div>
  </section>

  <!-- Bottom-Right Closable Community QR Floating Card -->
  <CommunityFloat />

  <!-- Fullscreen Lightbox for Real Screenshots -->
  <Teleport to="body">
    <Transition name="lightbox">
      <div
        v-if="lightboxScene"
        class="lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="lightboxScene.title"
        @click.self="closeLightbox"
      >
        <div class="lightbox-dialog">
          <div class="lightbox-head">
            <span>{{ lightboxScene.title }}</span>
            <button type="button" class="lightbox-close" aria-label="Close preview" @click="closeLightbox">
              <Icon name="close" :size="20" />
            </button>
          </div>
          <img :src="lightboxScene.img" :alt="lightboxScene.title" />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
