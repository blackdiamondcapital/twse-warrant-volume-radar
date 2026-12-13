import axios from 'axios'
import { isWarrantSubpath } from './utils/pageSeo.js'

const inferDefaultBase = () => {
  if (isWarrantSubpath()) return '/warrant-api'
  if (import.meta.env.VITE_API_BASE) return import.meta.env.VITE_API_BASE
  return '/api'
}

const api = axios.create({
  baseURL: inferDefaultBase(),
  timeout: 120000,
})

function unwrap(resp, fallback = '請求失敗') {
  if (!resp.data?.success) throw new Error(resp.data?.error || fallback)
  return resp.data
}

export async function fetchPortalStats() {
  return unwrap(await api.get('/warrants/portal/stats'), '讀取統計失敗')
}

export async function fetchMasterSearch(params = {}) {
  return unwrap(await api.get('/warrants/portal/master', { params }), '主檔查詢失敗')
}

export async function fetchMasterDetail(code) {
  return unwrap(await api.get(`/warrants/portal/master/${encodeURIComponent(code)}`), '主檔詳情失敗')
}

/** 標的現股收盤（一鍵篩選價內外／槓桿用；相容 2330 與 2330.TW） */
export async function fetchUnderlyingSpotClose(underlyingCode) {
  const raw = String(underlyingCode || '').trim().toUpperCase()
  const base = raw.replace(/\.(TW|TWO|TAI)$/i, '').replace(/\./g, '')
  if (!base) return null
  const candidates = [`${base}.TW`, `${base}.TWO`, base]
  for (const sym of candidates) {
    try {
      const resp = await api.get(`/stock/${encodeURIComponent(sym)}/prices`, {
        params: { _ts: Date.now() },
        headers: { 'Cache-Control': 'no-store' },
      })
      const payload = unwrap(resp, '讀取標的股價失敗')
      const rows = Array.isArray(payload?.data) ? payload.data : []
      if (!rows.length) continue
      const last = rows[rows.length - 1]
      const close = Number(last?.close_price ?? last?.close)
      if (Number.isFinite(close) && close > 0) return close
    } catch {
      /* try next symbol */
    }
  }
  return null
}

export async function fetchDates(limit = 120, market = 'both') {
  const data = unwrap(await api.get('/warrants/dates', { params: { limit, market } }), '載入日期失敗')
  return data.dates || []
}

export async function fetchRankings({ date, metric = 'turnover', market = 'both', type = '', limit = 50 } = {}) {
  const kind = type === 'call' || type === 'put' ? type : ''
  // 用 GET + wtype（勿用 type，易衝突）；加 _ts 避免中間層快取錯結果
  return unwrap(
    await api.get('/warrants/rankings', {
      params: {
        date: date || undefined,
        metric,
        market: market || 'both',
        limit,
        wtype: kind || undefined,
        _ts: Date.now(),
      },
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
    }),
    '排行榜查詢失敗',
  )
}

/** 標的排行：後端以當日完整權證成交加總（非權證排行前 N 檔） */
export async function fetchUnderlyingRankings({
  date,
  metric = 'turnover',
  market = 'both',
  type = '',
  limit = 100,
} = {}) {
  const kind = type === 'call' || type === 'put' ? type : ''
  return unwrap(
    await api.get('/warrants/underlying-rankings', {
      params: {
        date: date || undefined,
        metric,
        market: market || 'both',
        limit,
        wtype: kind || undefined,
        _ts: Date.now(),
      },
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
    }),
    '標的排行查詢失敗',
  )
}

/** 展開標的：該標的當日完整權證成交排行 */
export async function fetchUnderlyingWarrants({
  underlyingCode,
  date,
  metric = 'turnover',
  market = 'both',
  type = '',
  limit = 200,
} = {}) {
  const kind = type === 'call' || type === 'put' ? type : ''
  const code = encodeURIComponent(String(underlyingCode || '').trim())
  return unwrap(
    await api.get(`/warrants/underlying-rankings/${code}/warrants`, {
      params: {
        date: date || undefined,
        metric,
        market: market || 'both',
        limit,
        wtype: kind || undefined,
        _ts: Date.now(),
      },
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
    }),
    '標的權證排行查詢失敗',
  )
}

function isNotFoundError(err) {
  const status = err?.response?.status
  if (status === 404) return true
  return /status code 404|Not Found/i.test(String(err?.message || ''))
}

function rowsHaveReturns(rows) {
  return (rows || []).some((row) => {
    const pct = Number(row?.change_pct)
    return row?.change_pct != null && Number.isFinite(pct)
  })
}

async function tryReturnEndpoint(path, params, headers) {
  const data = unwrap(
    await api.get(path, { params, headers }),
    '報酬排行查詢失敗',
  )
  if (!rowsHaveReturns(data.rows)) {
    throw new Error('報酬排行尚未回傳漲跌幅')
  }
  return data
}

export async function fetchReturnRankings({
  date,
  period = 'daily',
  market = 'both',
  type = '',
  rankingType = 'gainers',
  limit = 100,
} = {}) {
  const kind = type === 'call' || type === 'put' ? type : ''
  const params = {
    date: date || undefined,
    period,
    market: market || 'both',
    limit,
    rankingType,
    metric: 'returns',
    wtype: kind || undefined,
    _ts: Date.now(),
  }
  const headers = { 'Cache-Control': 'no-store', Pragma: 'no-cache' }
  const paths = ['/warrants/rankings', '/warrants/returns', '/warrants/period-returns']
  let lastError = null
  for (const path of paths) {
    try {
      return await tryReturnEndpoint(path, params, headers)
    } catch (err) {
      lastError = err
      if (!isNotFoundError(err) && !/尚未回傳漲跌幅/.test(String(err?.message || ''))) {
        throw err
      }
    }
  }
  throw lastError || new Error('報酬排行載入失敗')
}

function warrantNameKey(name) {
  return String(name || '').replace(/\s+/g, '')
}

/** 權證代號會回收重發：只保留與最新一筆同名稱的最後連續區段（rows 依日期遞增） */
export function trimReusedWarrantRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows
  let latest = ''
  for (let i = rows.length - 1; i >= 0 && !latest; i -= 1) latest = warrantNameKey(rows[i]?.warrant_name)
  if (!latest) return rows
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const key = warrantNameKey(rows[i]?.warrant_name)
    if (key && key !== latest) return rows.slice(i + 1)
  }
  return rows
}

export async function fetchTimeseries({ code, limitDays = 90, start, end } = {}) {
  const resp = unwrap(
    await api.get('/warrants/timeseries', {
      params: {
        code,
        limitDays,
        start: start || undefined,
        end: end || undefined,
      },
    }),
    '時間序列查詢失敗',
  )
  if (Array.isArray(resp?.data)) {
    const data = trimReusedWarrantRows(resp.data)
    if (data.length !== resp.data.length) return { ...resp, data, count: data.length }
  }
  return resp
}

/** 後端批次技術面篩選（全市場／條件範圍，避免逐檔 timeseries） */
export async function fetchTaScreen(params = {}) {
  return unwrap(
    await api.get('/warrants/portal/ta-screen', {
      params,
      timeout: 180000,
    }),
    '技術面篩選失敗',
  )
}

export async function importLatestWarrants() {
  try {
    let authHeader = {}
    try {
      const token = localStorage.getItem('quantgem_auth_token')
      if (token) authHeader = { Authorization: `Bearer ${token}` }
    } catch {
      /* ignore */
    }
    return unwrap(
      await api.post('/warrants/import-latest', null, { headers: authHeader }),
      '匯入失敗',
    )
  } catch (err) {
    const status = err?.response?.status
    const data = err?.response?.data
    if (status === 409 && data?.inProgress) return data
    const msg = data?.error || data?.message || err.message
    throw new Error(msg || '匯入失敗')
  }
}
