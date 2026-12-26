/**
 * 统一埋点辅助：仅在客户端且生产环境 51.la V6 脚本加载后触发。
 */
declare global {
  interface Window {
    LA?: {
      init?: (opts: Record<string, unknown>) => void
      track?: (eventName: string, params?: Record<string, string | number | boolean>) => void
    }
  }
}

export function trackEvent(
  eventName: string,
  params?: Record<string, string | number | boolean>
): void {
  if (!import.meta.client) return
  try {
    window.LA?.track?.(eventName, params)
  } catch {
    // 忽略统计脚本被广告拦截器屏蔽等情况
  }
}
