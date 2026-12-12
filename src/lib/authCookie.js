const TOKEN_KEY = 'quantgem_auth_token'
const COOKIE_MAX_AGE = 30 * 24 * 3600

function cookieDomainAttr() {
  try {
    const host = String(window.location.hostname || '').toLowerCase()
    if (host === 'quantgems.com' || host.endsWith('.quantgems.com')) return '; Domain=.quantgems.com'
  } catch {}
  return ''
}

export function syncAuthCookie(token) {
  if (typeof document === 'undefined') return
  const domain = cookieDomainAttr()
  try {
    if (token && String(token).length < 3500) {
      document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; Secure; SameSite=Lax${domain}`
    } else {
      document.cookie = `${TOKEN_KEY}=; Path=/; Max-Age=0; Secure; SameSite=Lax${domain}`
    }
  } catch {}
}

export function readAuthCookie() {
  if (typeof document === 'undefined') return ''
  try {
    for (const part of String(document.cookie || '').split(';')) {
      const idx = part.indexOf('=')
      if (idx === -1) continue
      if (part.slice(0, idx).trim() !== TOKEN_KEY) continue
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
  } catch {}
  return ''
}
