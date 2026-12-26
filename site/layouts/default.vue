<script setup lang="ts">
import { REPO_URL } from '~/utils/release'

const route = useRoute()
const localePath = useLocalePath()
const switchLocalePath = useSwitchLocalePath()
const { locale } = useI18n()

const isScrolled = ref(false)
const mobileOpen = ref(false)

const isActive = (path: string) => {
  const target = localePath(path)
  if (path === '/') {
    return route.path === target || route.path === target + '/'
  }
  return route.path === target || route.path === target + '/' || route.path.startsWith(target + '/')
}

const onScroll = () => {
  isScrolled.value = (window.scrollY || document.documentElement.scrollTop || 0) > 8
}

watch(() => route.fullPath, () => {
  mobileOpen.value = false
})

onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
})
</script>

<template>
  <div class="site-shell">
    <header class="topbar" :class="{ 'is-scrolled': isScrolled || mobileOpen }">
      <div class="container topbar-inner">
        <NuxtLink class="brand" :to="localePath('/')">
          <img class="brand-mark" src="/logo.png" alt="文小舟" />
          <span class="brand-name">{{ locale === 'zh' ? '文小舟' : 'Wenxiaozhou' }}</span>
        </NuxtLink>

        <nav class="nav" aria-label="Primary">
          <NuxtLink :to="localePath('/')" :class="{ active: isActive('/') }">
            {{ $t('nav.home') }}
          </NuxtLink>
          <NuxtLink :to="localePath('/download')" :class="{ active: isActive('/download') }">
            {{ $t('nav.download') }}
          </NuxtLink>
          <NuxtLink :to="localePath('/docs')" :class="{ active: isActive('/docs') }">
            {{ $t('nav.docs') }}
          </NuxtLink>
          <NuxtLink :to="localePath('/changelog')" :class="{ active: isActive('/changelog') }">
            {{ $t('nav.changelog') }}
          </NuxtLink>
        </nav>

        <div class="top-actions">
          <NuxtLink
            :to="switchLocalePath(locale === 'zh' ? 'en' : 'zh')"
            class="top-link lang-switch"
            :title="locale === 'zh' ? 'Switch to English' : '切换到简体中文'"
          >
            <Icon name="globe" :size="15" />
            <span>{{ locale === 'zh' ? 'EN' : '中文' }}</span>
          </NuxtLink>
          <a
            :href="REPO_URL"
            target="_blank"
            rel="noopener"
            class="top-link github-link"
            aria-label="GitHub"
          >
            <Icon name="github" :size="16" />
          </a>
          <NuxtLink :to="localePath('/download')" class="top-cta">
            {{ $t('nav.download') }}
          </NuxtLink>
          <button
            type="button"
            class="menu-toggle"
            :aria-expanded="mobileOpen"
            :aria-label="mobileOpen ? 'Close menu' : 'Open menu'"
            @click="mobileOpen = !mobileOpen"
          >
            <Icon :name="mobileOpen ? 'close' : 'menu'" :size="20" />
          </button>
        </div>
      </div>

      <Transition name="drawer">
        <nav v-if="mobileOpen" class="mobile-drawer" aria-label="Mobile">
          <div class="container mobile-drawer-inner">
            <NuxtLink :to="localePath('/')" :class="{ active: isActive('/') }">{{ $t('nav.home') }}</NuxtLink>
            <NuxtLink :to="localePath('/download')" :class="{ active: isActive('/download') }">{{ $t('nav.download') }}</NuxtLink>
            <NuxtLink :to="localePath('/docs')" :class="{ active: isActive('/docs') }">{{ $t('nav.docs') }}</NuxtLink>
            <NuxtLink :to="localePath('/changelog')" :class="{ active: isActive('/changelog') }">{{ $t('nav.changelog') }}</NuxtLink>
            <div class="mobile-drawer-meta">
              <NuxtLink :to="switchLocalePath(locale === 'zh' ? 'en' : 'zh')">
                {{ locale === 'zh' ? 'Switch to English' : '切换到简体中文' }}
              </NuxtLink>
              <a :href="REPO_URL" target="_blank" rel="noopener">GitHub</a>
            </div>
          </div>
        </nav>
      </Transition>
    </header>

    <main>
      <slot />
    </main>

    <footer class="footer">
      <div class="container">
        <div class="footer-top">
          <div class="footer-brand">
            <NuxtLink class="brand" :to="localePath('/')">
              <img class="brand-mark" src="/logo.png" alt="文小舟" />
              <span class="brand-name">{{ locale === 'zh' ? '文小舟' : 'Wenxiaozhou' }}</span>
            </NuxtLink>
            <p class="footer-tagline">
              {{ locale === 'zh'
                ? '为 WPS 文字、表格、演示与 PDF 打造的多宿主 AI 助手，直接调用工具读写文档。'
                : 'A multi-host AI assistant for WPS Writer, Spreadsheets, Presentation, and PDF.'
              }}
            </p>
          </div>

          <div class="footer-nav">
            <NuxtLink :to="localePath('/')">{{ $t('nav.home') }}</NuxtLink>
            <NuxtLink :to="localePath('/download')">{{ $t('nav.download') }}</NuxtLink>
            <NuxtLink :to="localePath('/docs')">{{ $t('nav.docs') }}</NuxtLink>
            <NuxtLink :to="localePath('/changelog')">{{ $t('nav.changelog') }}</NuxtLink>
            <a :href="REPO_URL" target="_blank" rel="noopener">GitHub</a>
            <a href="https://v6.51.la/report/overview?comId=3181204" target="_blank" rel="noopener">{{ $t('footer.stats') }}</a>
          </div>
        </div>

        <div class="footer-bottom">
          <div>{{ $t('footer.copy', { year: new Date().getFullYear() }) }}</div>
          <div class="footer-meta">Windows · macOS · Linux · UOS · Kylin</div>
        </div>
      </div>
    </footer>
  </div>
</template>
