<script setup lang="ts">
defineProps<{
  brand: 'openai' | 'codex' | 'anthropic' | 'gemini' | 'azure' | 'deepseek' | 'mcp'
}>()
</script>

<template>
  <!-- OpenAI Blossom -->
  <svg v-if="brand === 'openai'" class="brand-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
  </svg>

  <!-- Codex (terminal prompt mark) -->
  <svg v-else-if="brand === 'codex'" class="brand-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="4" />
    <path d="M8 9.5l3 2.5-3 2.5" />
    <path d="M13 14.5h3" />
  </svg>

  <!-- Anthropic / Claude Starburst -->
  <svg v-else-if="brand === 'anthropic'" class="brand-svg anthropic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2l1.6 6.2 5.4-3.4-3.4 5.4L22 12l-6.4 1.8 3.4 5.4-5.4-3.4L12 22l-1.6-6.2-5.4 3.4 3.4-5.4L2 12l6.4-1.8-3.4-5.4 5.4 3.4L12 2z" />
  </svg>

  <!-- Google Gemini 4-point star -->
  <svg v-else-if="brand === 'gemini'" class="brand-svg gemini" viewBox="0 0 24 24" fill="url(#gemini-grad)" aria-hidden="true">
    <defs>
      <linearGradient id="gemini-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
        <stop stop-color="#4285F4" />
        <stop offset="0.55" stop-color="#7B61FF" />
        <stop offset="1" stop-color="#E56B9A" />
      </linearGradient>
    </defs>
    <path d="M12 1.5C12.8 7.4 16.6 11.2 22.5 12C16.6 12.8 12.8 16.6 12 22.5C11.2 16.6 7.4 12.8 1.5 12C7.4 11.2 11.2 7.4 12 1.5Z" />
  </svg>

  <!-- Microsoft Azure OpenAI -->
  <svg v-else-if="brand === 'azure'" class="brand-svg azure" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M13.5 3L5.2 18.8H10.6L16.3 7.6L13.5 3Z" fill="#0078D4" />
    <path d="M10.4 13.7L13.9 20.5H20.8L14.5 9.1L10.4 13.7Z" fill="#50E6FF" />
    <path d="M13.5 3L9.8 14.5L3.2 20.5H13.9L10.4 13.7L16.3 7.6L13.5 3Z" fill="#0078D4" fill-opacity="0.82" />
  </svg>

  <!-- DeepSeek Whale-inspired minimal fin mark -->
  <svg v-else-if="brand === 'deepseek'" class="brand-svg deepseek" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M21.2 9.2c-.9-.2-1.8.2-2.5.8-.7-.9-1.9-1.4-3.3-1.4-2.1 0-3.4 1.3-4.6 2.5-.9.9-1.8 1.7-3.2 1.7-1.1 0-2-.5-2.7-1.2-.3-.3-.8-.3-1.1 0-.9 1-1.3 2.2-1.3 3.4 0 3.2 3.1 5.5 7.4 5.5 5 0 8.5-2.8 9.6-7.2.8-.2 1.6-.7 2.1-1.4.4-.6.3-2.5-.4-2.7zm-9.4 6.5a1.1 1.1 0 1 1 0-2.2 1.1 1.1 0 0 1 0 2.2z" />
    <circle cx="8.5" cy="6.2" r="1.4" opacity="0.65" />
    <circle cx="11.6" cy="4.4" r="1" opacity="0.4" />
  </svg>

  <!-- MCP (Model Context Protocol nodes) -->
  <svg v-else class="brand-svg mcp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4.5 14.5l6.2-6.2a2.5 2.5 0 0 1 3.5 3.5L9.4 16.6" />
    <path d="M9.4 16.6l4.8-4.8a2.5 2.5 0 0 1 3.5 3.5L11.5 21.5" />
    <circle cx="18.2" cy="5.8" r="2.2" fill="currentColor" stroke="none" />
  </svg>
</template>

<style scoped>
.brand-svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: #0b1628;
}
.brand-svg.anthropic { color: #d97757; }
.brand-svg.deepseek { color: #2b65f6; }
.brand-svg.mcp { color: #0f52eb; }
</style>
