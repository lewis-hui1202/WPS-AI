<script setup lang="ts">
const { locale } = useI18n()
const isZh = computed(() => locale.value === 'zh')

const dismissed = ref(false)
const collapsed = ref(false)
</script>

<template>
  <Transition name="float-pop">
    <div v-if="!dismissed" class="community-float-wrap">
      <!-- Expanded QR Floating Card -->
      <div
        v-if="!collapsed"
        class="community-float-card"
        role="complementary"
        :aria-label="isZh ? '加入用户交流群' : 'Join community'"
      >
        <div class="float-top-row">
          <div class="float-title">{{ isZh ? '遇到问题？加入交流群' : 'Join our community' }}</div>
          <button
            type="button"
            class="float-close"
            :aria-label="isZh ? '关闭悬浮窗' : 'Close'"
            @click="dismissed = true"
          >
            <Icon name="close" :size="14" />
          </button>
        </div>

        <div class="float-sub">
          {{ isZh ? '微信扫码关注，回复“ai”获取群链接' : 'Scan in WeChat and reply "ai" for the link' }}
        </div>

        <div class="float-qr-box">
          <img src="/qrcode_for_gh.jpg" :alt="isZh ? '微信公众号二维码' : 'WeChat QR code'" />
        </div>

        <button type="button" class="float-min-btn" @click="collapsed = true">
          {{ isZh ? '暂时收起' : 'Minimize' }}
        </button>
      </div>

      <!-- Compact Minimized Pill (also allows closing completely) -->
      <div v-else class="community-float-pill">
        <button type="button" class="pill-open" @click="collapsed = false">
          <span class="pill-dot" aria-hidden="true"></span>
          <span>{{ isZh ? '用户交流群' : 'Community' }}</span>
        </button>
        <button
          type="button"
          class="pill-close"
          :aria-label="isZh ? '关闭' : 'Close'"
          @click="dismissed = true"
        >
          <Icon name="close" :size="12" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.community-float-wrap {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 80;
}

.community-float-card {
  width: 224px;
  background: rgba(255, 255, 255, 0.97);
  backdrop-filter: saturate(160%) blur(14px);
  -webkit-backdrop-filter: saturate(160%) blur(14px);
  border: 1px solid #dfe7f2;
  border-radius: 16px;
  padding: 12px 14px 10px;
  box-shadow: 0 16px 40px rgba(15, 38, 78, 0.14), 0 2px 8px rgba(15, 38, 78, 0.06);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.float-top-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.float-title {
  font-size: 13px;
  font-weight: 700;
  color: #0b1628;
  line-height: 1.3;
  white-space: nowrap;
}

.float-close {
  flex-shrink: 0;
  appearance: none;
  border: 0;
  background: #f3f6fb;
  color: #596b84;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease;
}

.float-close:hover {
  background: #e2eaf5;
  color: #0b1628;
}

.float-sub {
  width: 100%;
  font-size: 12px;
  color: #596b84;
  line-height: 1.45;
  text-align: center;
}

.float-qr-box {
  width: 136px;
  height: 136px;
  background: #ffffff;
  border: 1px solid #edf2fa;
  border-radius: 10px;
  padding: 5px;
}

.float-qr-box img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.float-min-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: #596b84;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  padding: 2px 6px;
  transition: color 160ms ease;
}

.float-min-btn:hover {
  color: #0f52eb;
}

/* Compact pill */
.community-float-pill {
  display: inline-flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: saturate(160%) blur(14px);
  -webkit-backdrop-filter: saturate(160%) blur(14px);
  border: 1px solid #dfe7f2;
  border-radius: 999px;
  box-shadow: 0 10px 26px rgba(15, 38, 78, 0.12);
  overflow: hidden;
}

.pill-open {
  appearance: none;
  border: 0;
  background: transparent;
  color: #0b1628;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  padding: 9px 10px 9px 14px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}

.pill-open:hover {
  color: #0f52eb;
}

.pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #0f52eb;
}

.pill-close {
  appearance: none;
  border: 0;
  border-left: 1px solid #edf2fa;
  background: transparent;
  color: #596b84;
  width: 32px;
  height: 36px;
  display: grid;
  place-items: center;
  cursor: pointer;
}

.pill-close:hover {
  background: #f3f6fb;
  color: #0b1628;
}

.float-pop-enter-active,
.float-pop-leave-active {
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.float-pop-enter-from,
.float-pop-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.97);
}

@media (max-width: 640px) {
  .community-float-wrap {
    right: 12px;
    bottom: 12px;
  }
  .community-float-card {
    width: 214px;
  }
}
</style>
