/**
 * Google 登入：
 * - Safari／Chrome 網頁：先走主站交接（?login=1&return=），兩邊同一 token。
 * - iOS／Android PWA（standalone）：不可先跳 www（會被系統踢出 App 開 Safari），
 *   改在 PWA 內走後端 OAuth 回本站，再另開主站寫入 token 完成連動。
 */
import { isWarrantSubpath } from '../utils/pageSeo.js'

export const MAIN_SITE_URL = String(import.meta.env.VITE_MAIN_SITE_URL || 'https://www.quantgems.com')
  .trim()
  .replace(/\/$/, '')

function backendAuthBase() {
  return String(import.meta.env.VITE_BACKEND_URL || '')
    .trim()
    .replace(/\/$/, '')
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false
  try {
    if (window.navigator?.standalone) return true
  } catch {}
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true
    if (window.matchMedia?.('(display-mode: fullscreen)')?.matches) return true
    if (window.matchMedia?.('(display-mode: minimal-ui)')?.matches) return true
  } catch {}
  return false
}

function currentOrigin() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return String(window.location.origin).replace(/\/$/, '')
  }
  return String(import.meta.env.VITE_SITE_URL || 'https://warrant.quantgems.com')
    .trim()
    .replace(/\/$/, '')
}

export function buildOAuthStartUrl() {
  const origin = currentOrigin()
  const subpath = isWarrantSubpath()
  const returnTo = subpath ? `${origin}/warrant/` : origin
  if (isStandalonePwa()) {
    const authBase = subpath ? origin : backendAuthBase()
    if (authBase) {
      const redirect = subpath ? `${origin}/warrant/` : `${origin}/`
      return `${authBase}/api/auth/google?redirect=${encodeURIComponent(redirect)}`
    }
  }
  const url = new URL(`${MAIN_SITE_URL}/`)
  url.searchParams.set('login', '1')
  if (returnTo) url.searchParams.set('return', returnTo)
  return url.toString()
}

/** PWA 登入後把同一 token 寫進主站（另開分頁；失敗則忽略，不踢出 PWA） */
export function syncAuthTokenToMainSite(token) {
  if (isWarrantSubpath()) return
  const t = String(token || '').trim()
  if (!t || typeof window === 'undefined') return
  try {
    const u = new URL(`${MAIN_SITE_URL}/`)
    u.searchParams.set('token', t)
    u.searchParams.set('provider', 'google')
    const hash = new URLSearchParams()
    hash.set('token', t)
    hash.set('provider', 'google')
    u.hash = hash.toString()
    window.open(u.toString(), '_blank', 'noopener,noreferrer')
  } catch {}
}
