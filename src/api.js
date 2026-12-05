import axios from 'axios'

const inferDefaultBase = () => {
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

function rankingRowsByReturn(data, rankingType, limit) {
  const rows = [...(data?.rows || [])]
  const dir = rankingType === 'losers' ? 1 : -1
  rows.sort((a, b) => ((Number(a.change_pct) || 0) - (Number(b.change_pct) || 0)) * dir)
  return rows.slice(0, Math.max(1, Number(limit) || 100))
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
    wtype: kind || undefined,
    _ts: Date.now(),
  }
  const headers = { 'Cache-Control': 'no-store', Pragma: 'no-cache' }
  try {
    return unwrap(
      await api.get('/warrants/returns', { params, headers }),
      '報酬排行查詢失敗',
    )
  } catch (err) {
    if (!isNotFoundError(err)) throw err
    const resp = await api.get('/warrants/rankings', {
      params: {
        date: date || undefined,
        metric: 'turnover',
        market: market || 'both',
        limit: Math.max(limit, 100),
        wtype: kind || undefined,
        period,
        rankingType,
        _ts: Date.now(),
      },
      headers,
    })
    const data = resp.data || {}
    const rows = rankingRowsByReturn(data, rankingType, limit)
    const periodKey = String(period || 'daily').toLowerCase()
    return {
      success: true,
      date: data.date || date || null,
      period: periodKey,
      market: data.market || market,
      type: kind || data.type || null,
      rankingType,
      rows,
      fallback: true,
      fallbackDailyOnly: periodKey !== 'daily' && periodKey !== 'day' && periodKey !== 'd',
    }
  }
}

export async function fetchTimeseries({ code, limitDays = 90, start, end } = {}) {
  return unwrap(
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
