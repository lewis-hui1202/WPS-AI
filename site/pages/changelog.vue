<script setup lang="ts">
const { t } = useI18n()
const { messageObjectList } = useI18nMessages()

interface ChangelogSection {
  type: string
  items: string[]
}

interface ChangelogRelease {
  version: string
  date: string
  tag?: string
  summary: string
  rename_fixes?: string[]
  sections: ChangelogSection[]
}

useSeoMeta({
  title: () => t('changelog.head_title'),
  description: () => t('changelog.lead'),
  ogTitle: () => t('changelog.head_title'),
  ogDescription: () => t('changelog.lead'),
  twitterTitle: () => t('changelog.head_title'),
  twitterDescription: () => t('changelog.lead')
})

const changelog = computed(() => messageObjectList<ChangelogRelease>('changelog.releases'))

const sectionIcon = (type: string) => {
  if (type === 'features') return 'sparkles'
  if (type === 'fixes') return 'bug'
  return 'tool'
}
</script>

<template>
  <section class="sub-hero sub-hero-center">
    <div class="container">
      <h1>{{ $t('changelog.h1') }}</h1>
      <p class="lead">{{ $t('changelog.lead') }}</p>
    </div>
  </section>

  <div class="container changelog-wrap">
    <div class="timeline">
      <div v-for="release in changelog" :key="release.version" class="release">
        <div class="version-dot"></div>
        <div class="release-head">
          <h2>v{{ release.version }}</h2>
          <span v-if="release.tag === 'latest'" class="ver-status">{{ $t('changelog.latest') }}</span>
          <span v-if="release.tag === 'beta'" class="ver-status beta">{{ $t('changelog.beta') }}</span>
          <span class="release-date">{{ release.date }}</span>
        </div>
        <p class="release-summary">{{ release.summary }}</p>

        <div v-if="release.rename_fixes?.length" class="release-section">
          <h3 class="release-sec-head">
            <span class="sec-ico fixes"><Icon name="bug" :size="14" /></span>
            <span>{{ $t('changelog.sections.fixes') }}</span>
          </h3>
          <ul>
            <li v-for="(item, idx) in release.rename_fixes" :key="`rename-fix-${idx}`">
              <Icon name="check" :size="14" class="item-ico fixes" />
              <span>{{ item }}</span>
            </li>
          </ul>
        </div>

        <div v-for="(sec, sIdx) in release.sections" :key="sIdx" class="release-section">
          <h3 class="release-sec-head">
            <span class="sec-ico" :class="sec.type"><Icon :name="sectionIcon(sec.type)" :size="14" /></span>
            <span>{{ $t('changelog.sections.' + sec.type) }}</span>
          </h3>
          <ul>
            <li v-for="(item, idx) in sec.items" :key="idx">
              <Icon :name="sec.type === 'chores' ? 'chevron-right' : 'check'" :size="14" class="item-ico" :class="sec.type" />
              <span>{{ item }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
