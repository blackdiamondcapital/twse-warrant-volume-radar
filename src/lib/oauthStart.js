/**
 * Google 登入先走主站交接（?login=1&return=），再帶 token 回權證站。
 * 已在 www 登入會立刻回跳；否則走主站同一套 OAuth。
 * Safari／iOS 不能直連 Render callback：跨站導向常被 ITP 清掉 query token，主站也不會連動。
 */
const MAIN_SITE_URL = String(import.meta.env.VITE_MAIN_SITE_URL || 'https://www.quantgems.com')
  .trim()
  .replace(/\/$/, '')

export function buildOAuthStartUrl() {
  const returnTo =
    typeof window !== 'undefined' && window.location?.origin
      ? String(window.location.origin).replace(/\/$/, '')
      : String(import.meta.env.VITE_SITE_URL || 'https://warrant.quantgems.com')
          .trim()
          .replace(/\/$/, '')
  const url = new URL(`${MAIN_SITE_URL}/`)
  url.searchParams.set('login', '1')
  if (returnTo) url.searchParams.set('return', returnTo)
  return url.toString()
}
