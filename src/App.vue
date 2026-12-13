<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  fetchPortalStats,
  fetchMasterSearch,
  fetchMasterDetail,
  fetchDates,
  fetchRankings,
  fetchTimeseries,
  importLatestWarrants,
  fetchUnderlyingSpotClose,
} from './api'
import { fetchStockPriceHistory } from './services/api.js'
import { buildOAuthStartUrl, isStandalonePwa, syncAuthTokenToMainSite, MAIN_SITE_URL } from './lib/oauthStart'
import { useAuth } from './lib/auth'
import MasterScreener from './components/MasterScreener.vue'
import WarrantHeatView from './components/WarrantHeatView.vue'
import StockChartECharts from './components/StockChartECharts.vue'
import PwaInstallPrompt from './components/PwaInstallPrompt.vue'
import { exportMasterToExcel } from './utils/exportMasterExcel.js'
import { exportHeatToExcel } from './utils/exportHeatExcel.js'
import { excelDownloadStatus } from './utils/downloadExcel.js'
import { buildMasterSearchParams } from './utils/masterSearchParams.js'
import { loadOneClickParams, saveOneClickParams, ONE_CLICK_DEFAULTS } from './utils/oneClickWarrantFilter.js'
import { filterRowsForOneClick } from './utils/oneClickWarrantMetrics.js'
import { filterMasterRowsByQuery, isCodeLikeMasterQuery, isWarrantCodeQuery, buildStockCodeLookupFilters } from './utils/masterSearchMatch.js'
import { isUnexpiredWarrant, computeChangeFromBars, resolveDaysToExpiry, resolveExpiryDate, normalizeWarrantExpiryFields, resolveIssueDateField } from './utils/warrantDisplay.js'
import { canUseProChartFeatures, getCarouselLimitForUser } from './utils/planAccess.js'
import { applyViewPageSeo, isWarrantSubpath, syncViewPath, viewFromPathname } from './utils/pageSeo.js'

const {
  isAuthenticated,
  displayName,
  planLabel,
  isAdmin,
  user,
  setToken,
  fetchCurrentUser,
  consumeOAuthCallbackFromUrl,
} = useAuth()

const authStatus = ref('')

const AUTH_NAME_KEY = 'qg-warrant-auth-name-hidden'
const authNameHidden = ref(false)

function readAuthNameHidden() {
  try {
    return localStorage.getItem(AUTH_NAME_KEY) === '1'
  } catch {
    return false
  }
}

function persistAuthNameHidden() {
  try {
    localStorage.setItem(AUTH_NAME_KEY, authNameHidden.value ? '1' : '0')
  } catch { /* ignore quota / private mode */ }
}

function hideAuthName() {
  authNameHidden.value = true
  persistAuthNameHidden()
}

function showAuthName() {
  authNameHidden.value = false
  persistAuthNameHidden()
}

function handleGoogleLogin() {
  const url = buildOAuthStartUrl('google')
  window.location.href = url
}

const stats = ref(null)
const statusText = ref('')
const importing = ref(false)

const filters = reactive({
  q: '',
  market: 'both',
  type: '',
  expiryFrom: '',
  expiryTo: '',
  closeMin: '',
  closeMax: '',
  exerciseMin: '',
  exerciseMax: '',
  ratioMin: '',
  ratioMax: '',
  volumeMin: '',
  volumeMax: '',
  turnoverMin: '',
  turnoverMax: '',
  issuanceMin: '',
  issuanceMax: '',
  changePctMin: '',
  changePctMax: '',
  daysMin: '',
  daysMax: '',
  avgVolumeMin: '',
  avgVolumeMax: '',
  avgVolumeDays: '5',
  moneynessMin: '',
  moneynessMax: '',
  gearingMin: '',
  gearingMax: '',
  sort: 'expiry',
  sortDir: 'asc',
  page: 1,
  pageSize: 50,
})

const MASTER_SORT_OPTIONS = [
  { key: 'expiry', label: '到期日' },
  { key: 'volume', label: '成交量' },
  { key: 'avg_volume', label: '近5日均量' },
  { key: 'exercise', label: '履約價' },
  { key: 'days', label: '剩餘天數' },
  { key: 'close', label: '收盤' },
  { key: 'nominal_leverage', label: '名目槓桿' },
]

function sortNum(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function rowChangePctForSort(row) {
  const fromApi = sortNum(row?.change_pct)
  if (fromApi != null) return fromApi
  const chg = sortNum(row?.price_change)
  const close = sortNum(row?.close_price)
  if (chg == null || close == null) return null
  const ref = close - chg
  if (!ref) return null
  return (chg / ref) * 100
}

function compareNullableNum(a, b, dir) {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (a === b) return 0
  return a > b ? dir : -dir
}

function compareText(a, b, dir) {
  const sa = String(a || '')
  const sb = String(b || '')
  if (!sa && !sb) return 0
  if (!sa) return 1
  if (!sb) return -1
  return sa.localeCompare(sb, 'zh-Hant', { numeric: true, sensitivity: 'base' }) * dir
}

function applyMasterSort(rows) {
  if (!rows?.length) return rows
  const dir = filters.sortDir === 'desc' ? -1 : 1
  const key = filters.sort === 'change' ? 'price_change' : filters.sort
  return [...rows].sort((a, b) => {
    let cmp = 0
    if (key === 'code') {
      cmp = compareText(a.warrant_code, b.warrant_code, dir)
    } else if (key === 'name') {
      cmp = compareText(a.warrant_name, b.warrant_name, dir)
    } else if (key === 'underlying') {
      cmp = compareText(a.underlying_code, b.underlying_code, dir)
      if (!cmp) cmp = compareText(a.underlying_name, b.underlying_name, dir)
    } else if (key === 'volume') {
      cmp = compareNullableNum(sortNum(a.volume), sortNum(b.volume), dir)
    } else if (key === 'avg_volume') {
      cmp = compareNullableNum(sortNum(a.avg_volume_5), sortNum(b.avg_volume_5), dir)
    } else if (key === 'nominal_leverage') {
      cmp = compareNullableNum(sortNum(a.nominal_leverage), sortNum(b.nominal_leverage), dir)
    } else if (key === 'moneyness_pct') {
      cmp = compareNullableNum(sortNum(a.moneyness_pct), sortNum(b.moneyness_pct), dir)
    } else if (key === 'days') {
      cmp = compareNullableNum(resolveDaysToExpiry(a), resolveDaysToExpiry(b), dir)
    } else if (key === 'close') {
      cmp = compareNullableNum(sortNum(a.close_price), sortNum(b.close_price), dir)
    } else if (key === 'price_change') {
      cmp = compareNullableNum(sortNum(a.price_change), sortNum(b.price_change), dir)
    } else if (key === 'change_pct') {
      cmp = compareNullableNum(rowChangePctForSort(a), rowChangePctForSort(b), dir)
    } else if (key === 'exercise') {
      cmp = compareNullableNum(sortNum(a.latest_exercise_price), sortNum(b.latest_exercise_price), dir)
    } else if (key === 'turnover') {
      cmp = compareNullableNum(sortNum(a.turnover), sortNum(b.turnover), dir)
    } else {
      cmp = compareText(resolveExpiryDate(a), resolveExpiryDate(b), dir)
    }
    if (cmp) return cmp
    return compareText(a.warrant_code, b.warrant_code, 1)
  })
}

function defaultMasterSortDir(key) {
  if (key === 'code' || key === 'name' || key === 'underlying' || key === 'expiry' || key === 'days') {
    return 'asc'
  }
  return 'desc'
}

function setMasterSort(key) {
  const normalized = key === 'change' ? 'price_change' : key
  if (filters.sort === normalized) {
    filters.sortDir = filters.sortDir === 'asc' ? 'desc' : 'asc'
  } else {
    filters.sort = normalized
    filters.sortDir = defaultMasterSortDir(normalized)
  }
  filters.page = 1
  loadMaster()
}

function sortDirLabel() {
  return filters.sortDir === 'asc' ? '升冪 ↑' : '降冪 ↓'
}

let masterLoadRequestId = 0

const masterRows = ref([])
const masterTotal = ref(0)

const loadingMaster = ref(false)
const masterScreenerOpen = ref(true)
const showMasterResults = ref(false)
const exportingMaster = ref(false)
/** Excel 匯出：false=僅個股，true=含加權／台指等指數類 */
const masterExportIncludeIndex = ref(false)
const heatSectionOpen = ref(true)
/** 當日熱度：日期 chip 預設收合，避免大量交易日換行佔滿版面 */
const heatDatesOpen = ref(false)
/** 權證搜尋：基本條件與進階條件皆預設收合 */
const basicSectionOpen = ref(false)
const advSectionOpen = ref(false)
const searchWarrantQ = ref('')
const searchUnderlyingQ = ref('')
const oneClickParams = reactive(loadOneClickParams())
const oneClickSettingsOpen = ref(false)
const oneClickSaveHint = ref('')
const oneClickActive = ref(false)
const DAYS_PRESETS = [
  { key: 'none', label: '不限', max: null },
  { key: '7', label: '7日內', max: 7 },
  { key: '30', label: '30日內', max: 30 },
  { key: '90', label: '90日內', max: 90 },
  { key: '180', label: '半年內', max: 180 },
  { key: 'custom', label: '自訂天數', max: 'custom' },
]
const exportingHeat = ref(false)
/** 站內選單：heat／search／screener 皆為權證引擎功能 */
const isMountedUnderMainSite = isWarrantSubpath()
const homeSiteHref = isMountedUnderMainSite ? '/' : MAIN_SITE_URL
const pricingHref = isMountedUnderMainSite ? '/pricing' : `${MAIN_SITE_URL}/pricing`

/** 權證引擎為付費功能：Pro 試用／Pro／Prime／Admin 才能使用，其餘一律顯示訂閱視窗 */
const authChecked = ref(false)
const paywallChecking = ref(false)
const hasWarrantAccess = computed(() => canUseProChartFeatures(user.value))
const paywallOpen = computed(() => authChecked.value && !hasWarrantAccess.value)

function goToPricing() {
  window.location.assign(pricingHref)
}

async function refreshPaywallPlan() {
  if (!isAuthenticated.value || paywallChecking.value) return
  paywallChecking.value = true
  try {
    await fetchCurrentUser()
  } finally {
    paywallChecking.value = false
  }
}

function onPaywallVisibilityChange() {
  if (document.visibilityState === 'visible' && paywallOpen.value) void refreshPaywallPlan()
}

watch(paywallOpen, (open) => {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('qg-paywall-lock', open)
  if (open) {
    carouselPlaying.value = false
    stopCarouselTimer()
  }
})
const engineView = ref(viewFromPathname(typeof window !== 'undefined' ? window.location.pathname : '/'))
const ENGINE_VIEWS = ['heat', 'search', 'screener']
const PAGE_H1 = {
  heat: '台股權證篩選與當日成交熱度',
  search: '權證搜尋',
  screener: '台股權證總覽：Excel 匯出',
}
const PAGE_LEDE = {
  heat: '查詢台股認購／認售成交熱度，對照上市上櫃排行，找出當日市場焦點權證。',
  search: '依標的、履約價、剩餘天數與成交條件篩選全市場權證，再用全螢幕 K 線研究走勢。',
  screener: '匯出未到期台股權證主檔（可選個股或含指數類）。',
}
const pageH1 = computed(() => PAGE_H1[engineView.value] || PAGE_H1.heat)
const pageLede = computed(() => PAGE_LEDE[engineView.value] || PAGE_LEDE.heat)

const dates = ref([])
const selectedDate = ref('')
const heatMarket = ref('both')
const heatType = ref('') // '' | '認購' | '認售'
const metric = ref('turnover')
const rankings = ref([])
const loadingRankings = ref(false)

const selected = ref(null)
const detail = ref(null)
const loadingDetail = ref(false)
const techChartRef = ref(null)
const chartFullscreen = ref(false)

const masterCarouselRows = ref([])
const carouselIndex = ref(0)
const carouselPlaying = ref(false)
/** heat | screener | list — 用來在熱度切換權證／標的排行時同步輪播清單 */
const carouselSource = ref('')
const CAROUSEL_INTERVAL_MS = 8000
let carouselTimer = null

const masterCarouselEnabled = computed(() => masterCarouselRows.value.length > 1)
const heatCarouselBarVisible = computed(
  () => engineView.value === 'heat' && carouselSource.value === 'heat' && masterCarouselEnabled.value,
)
const screenerCarouselBarVisible = computed(
  () =>
    engineView.value === 'screener'
    && carouselSource.value === 'screener'
    && masterCarouselEnabled.value,
)

const carouselCurrentRow = computed(() =>
  masterCarouselRows.value[carouselIndex.value] || null,
)

const carouselLabelCode = computed(() => {
  const row = carouselCurrentRow.value
  if (!row) return ''
  if (row._kind === 'underlying') {
    return row._underlyingCode || row.underlying_code || row.warrant_code || ''
  }
  return row.warrant_code || ''
})

const carouselLabelName = computed(() => {
  const row = carouselCurrentRow.value
  if (!row) return ''
  if (row._kind === 'underlying') {
    return row._underlyingName || row.underlying_name || row.warrant_name || ''
  }
  return row.warrant_name || ''
})

function stopCarouselTimer() {
  if (carouselTimer) {
    clearInterval(carouselTimer)
    carouselTimer = null
  }
}

function startCarouselTimer() {
  stopCarouselTimer()
  if (!carouselPlaying.value) return
  if (masterCarouselRows.value.length <= 1) return
  carouselTimer = setInterval(() => {
    void goCarouselIndex(carouselIndex.value + 1, { openChart: chartFullscreen.value })
  }, CAROUSEL_INTERVAL_MS)
}

function applyCarouselList(list, selectedRow, source = '') {
  const seen = new Set()
  const next = []
  for (const row of list || []) {
    const code = String(row?.warrant_code || '').trim()
    if (!code || seen.has(code)) continue
    seen.add(code)
    next.push(row)
  }
  const limit = Math.max(getCarouselLimitForUser(user.value, 'watchlist'), 2)
  const code = String(selectedRow?.warrant_code || '').trim()
  const fullIdx = code
    ? next.findIndex((r) => String(r?.warrant_code || '') === code)
    : -1
  if (fullIdx >= limit) {
    const rotated = [...next.slice(fullIdx), ...next.slice(0, fullIdx)]
    masterCarouselRows.value = rotated.slice(0, limit)
    carouselIndex.value = 0
  } else {
    masterCarouselRows.value = next.slice(0, limit)
    carouselIndex.value = fullIdx >= 0 ? fullIdx : 0
  }
  if (source) carouselSource.value = source
  if (masterCarouselRows.value.length <= 1) {
    stopCarouselTimer()
    carouselPlaying.value = false
  } else if (carouselPlaying.value) {
    startCarouselTimer()
  }
}

function onWarrantListSelect(row, list) {
  const source = engineView.value === 'heat' ? 'heat' : 'list'
  applyCarouselList(list, row, source)
  return selectWarrant(row)
}

function onHeatListChange(list) {
  if (engineView.value !== 'heat') return
  if (carouselSource.value !== 'heat') return
  if (!masterCarouselRows.value.length) return
  applyCarouselList(list, selected.value, 'heat')
}

function onHeatStartCarousel(list) {
  if (!Array.isArray(list) || list.length < 2) return
  applyCarouselList(list, list[0], 'heat')
  return startMasterCarousel()
}

function onScreenerStartCarousel(list) {
  const rows = Array.isArray(list) && list.length ? list : masterRows.value
  if (!rows || rows.length < 2) return
  applyCarouselList(rows, rows[0], 'screener')
  return startMasterCarousel()
}

function clearScreenerCarousel() {
  stopCarouselTimer()
  carouselPlaying.value = false
  masterCarouselRows.value = []
  carouselIndex.value = 0
  if (carouselSource.value === 'screener') carouselSource.value = ''
}

async function goCarouselIndex(nextIndex, { openChart = false } = {}) {
  const len = masterCarouselRows.value.length
  if (!len) return
  const idx = ((nextIndex % len) + len) % len
  carouselIndex.value = idx
  await selectWarrant(masterCarouselRows.value[idx], { openChart })
}

function onCarouselPrev() {
  void goCarouselIndex(carouselIndex.value - 1, { openChart: chartFullscreen.value })
}

function onCarouselNext() {
  void goCarouselIndex(carouselIndex.value + 1, { openChart: chartFullscreen.value })
}

function onCarouselToggle() {
  carouselPlaying.value = !carouselPlaying.value
  if (carouselPlaying.value) startCarouselTimer()
  else stopCarouselTimer()
}

async function startMasterCarousel() {
  if (!masterCarouselRows.value.length) return
  if (!requireLoginForChart()) return
  carouselIndex.value = 0
  await selectWarrant(masterCarouselRows.value[0], { openChart: true })
  carouselPlaying.value = true
  startCarouselTimer()
}

async function openCarouselChart() {
  if (!carouselCurrentRow.value) return
  if (!requireLoginForChart()) return
  await selectWarrant(carouselCurrentRow.value, { openChart: true })
}

async function loadStats() {
  try {
    stats.value = await fetchPortalStats()
  } catch (err) {
    console.error(err)
    statusText.value = `統計載入失敗：${err.message}`
  }
}

/** 全市場最新成交日：取上市／上櫃兩者較新者（勿只用 TWSE，否則上櫃較新時會顯示過舊） */
const latestTradeDate = computed(() => {
  const a = stats.value?.twse?.latest_trade_date
  const b = stats.value?.tpex?.latest_trade_date
  if (a && b) return a >= b ? a : b
  return a || b || '—'
})

const heatSummaryLabel = computed(() => {
  if (loadingRankings.value) return '載入中…'
  const parts = []
  if (selectedDate.value) parts.push(selectedDate.value)
  if (rankings.value.length) parts.push(`${rankings.value.length} 檔`)
  else if (rankingsError.value) parts.push('無資料')
  return parts.join(' · ') || '—'
})

const masterSearchSummary = computed(() => {
  const parts = []
  if (oneClickActive.value) parts.push('一鍵篩選')
  if (filters.q?.trim()) parts.push(`關鍵字「${filters.q.trim()}」`)
  if (filters.type) parts.push(filters.type)
  const ratioMin = numOrUndef(filters.ratioMin)
  const ratioMax = numOrUndef(filters.ratioMax)
  if (ratioMin != null || ratioMax != null) {
    const lo = ratioMin ?? '—'
    const hi = ratioMax ?? '—'
    parts.push(`行使比例 ${lo}–${hi}`)
  }
  return parts.length ? parts.join(' · ') : '全部未到期權證'
})

const resultsMetaLabel = computed(() => {
  if (exportingMaster.value) return statusText.value || '匯出 Excel 中…'
  if (loadingMaster.value) return '載入中…'
  if (masterTotal.value > 0) return `符合 ${masterTotal.value.toLocaleString()} 檔 · ${masterSearchSummary.value}`
  if (statusText.value) return statusText.value
  return masterSearchSummary.value
})

const canExportMasterResults = computed(() => masterTotal.value > 0)

function numOrUndef(v) {
  if (v === '' || v == null) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function keepUnexpiredRows(rows) {
  return (rows || []).filter(isUnexpiredWarrant)
}

async function loadMaster() {
  const loadRequestId = ++masterLoadRequestId
  loadingMaster.value = true
  try {
    const codeQuery = isCodeLikeMasterQuery(filters.q)
    const keepOneClick = oneClickActive.value || numOrUndef(filters.avgVolumeMin) != null || numOrUndef(filters.gearingMin) != null

    // 標的／權證代號：優先精確比對
    if (codeQuery && !keepOneClick) {
      statusText.value = '載入當頁代號結果…'
      const lookupFilters = buildStockCodeLookupFilters(filters)
      const data = await fetchMasterSearch(buildMasterSearchParams(lookupFilters, numOrUndef, {
        page: filters.page,
        pageSize: filters.pageSize,
        sort: filters.sort,
        sortDir: filters.sortDir,
      }))
      if (loadRequestId !== masterLoadRequestId) return
      const rows = filterMasterRowsByQuery(keepUnexpiredRows(data.data || []), filters.q)
      masterRows.value = rows
      masterTotal.value = Number(data.total) || rows.length
      scheduleMasterPriceEnrich()
      const qLabel = String(filters.q).trim()
      const doneLabel = rows.length
        ? `標的／代號「${qLabel}」符合 ${masterTotal.value.toLocaleString()} 檔 · 第 ${filters.page} 頁`
        : `標的／代號「${qLabel}」沒有符合的未到期權證（可先按「清除基本面條件」再搜）`
      statusText.value = doneLabel
      return
    }

    const apiFilters = keepOneClick
      ? { ...filters, moneynessMin: '', moneynessMax: '', gearingMin: '', gearingMax: '' }
      : filters
    const data = await fetchMasterSearch(buildMasterSearchParams(apiFilters, numOrUndef, {
      page: filters.page,
      pageSize: filters.pageSize,
      sort: keepOneClick ? 'avg_volume' : filters.sort,
      sortDir: keepOneClick ? 'desc' : filters.sortDir,
    }))
    if (loadRequestId !== masterLoadRequestId) return
    let rows = keepUnexpiredRows(data.data || [])
    if (keepOneClick) {
      rows = filterMasterRowsByQuery(rows, filters.q)
      const spot = await fetchUnderlyingSpotClose(filters.q)
      if (!Number.isFinite(spot)) {
        masterRows.value = []
        masterTotal.value = 0
        statusText.value = '無法取得標的股價，價內外／槓桿條件無法套用，請稍後再試'
        return
      }
      rows = filterRowsForOneClick(rows, oneClickParams, spot)
    }
    masterRows.value = rows
    masterTotal.value = keepOneClick ? rows.length : (Number(data.total) || rows.length)
    statusText.value = keepOneClick
      ? (masterRows.value.length
        ? `一鍵篩選「${String(filters.q).trim()}」${filters.type || ''} 符合 ${masterTotal.value.toLocaleString()} 檔`
        : '一鍵篩選沒有符合的權證，可調整參數後再試')
      : `未到期主檔 ${masterTotal.value.toLocaleString()} 檔 · 顯示第 ${data.page} 頁`
    scheduleMasterPriceEnrich()
  } catch (err) {
    if (loadRequestId !== masterLoadRequestId) return
    console.error(err)
    masterRows.value = []
    masterTotal.value = 0
    statusText.value = `主檔查詢失敗：${err.message}`
  } finally {
    if (loadRequestId === masterLoadRequestId) {
      loadingMaster.value = false
      if (engineView.value === 'screener') {
        if (masterRows.value.length > 1) {
          applyCarouselList(masterRows.value, selected.value, 'screener')
        } else {
          clearScreenerCarousel()
        }
      }
    }
  }
}

async function loadDates() {
  try {
    const list = await fetchDates(120, heatMarket.value)
    dates.value = list
    if (list.length && !selectedDate.value) selectedDate.value = list[0]
  } catch (err) {
    console.error(err)
  }
}

let rankingsReqId = 0
const rankingsMeta = ref({ kind: 'all', type: null })
const rankingsError = ref('')

function heatTypeToKind(v) {
  if (v === '認購') return 'call'
  if (v === '認售') return 'put'
  return 'all'
}

function setHeatType(next) {
  heatType.value = next
  loadRankings()
}

function setHeatMarket(next) {
  heatMarket.value = next
}

function setHeatDate(next) {
  selectedDate.value = next
  heatDatesOpen.value = false
  loadRankings()
}

function toggleHeatDates() {
  heatDatesOpen.value = !heatDatesOpen.value
}

function setMetric(next) {
  metric.value = next
  loadRankings()
}

function rankingHasChange(row) {
  return row?.price_change != null || row?.change_pct != null
}

function shiftIsoDate(iso, days) {
  const raw = String(iso || '').slice(0, 10)
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return ''
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  dt.setUTCDate(dt.getUTCDate() + days)
  const y = dt.getUTCFullYear()
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${mo}-${d}`
}

async function mapPool(items, limit, fn) {
  if (!items.length) return
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++
      await fn(items[idx], idx)
    }
  }
  const n = Math.min(Math.max(1, limit), items.length)
  await Promise.all(Array.from({ length: n }, () => worker()))
}

function scheduleMasterPriceEnrich() {
  const sortKey = filters.sort === 'change' ? 'price_change' : filters.sort
  if (sortKey === 'price_change' || sortKey === 'change_pct') return
  const rows = masterRows.value
  if (!rows?.length) return
  void enrichMasterPriceChange(rows, masterLoadRequestId)
}

async function enrichMasterPriceChange(rows, loadRequestId) {
  const need = (rows || []).filter((row) => {
    if (!row?.warrant_code) return false
    if (!rankingHasChange(row)) return true
    const chg = Number(row.price_change)
    const pct = Number(row.change_pct)
    return (row.price_change == null || chg === 0) && (row.change_pct == null || pct === 0)
  })
  if (!need.length) return
  await mapPool(need, 8, async (row) => {
    if (loadRequestId !== masterLoadRequestId) return
    const end = String(row.latest_trade_date || '').slice(0, 10)
    if (!end) return
    const start = shiftIsoDate(end, -21)
    try {
      const data = await fetchTimeseries({
        code: row.warrant_code,
        start: start || undefined,
        end: end || undefined,
        limitDays: 12,
      })
      const next = computeChangeFromBars(data?.data || data?.rows || [], end)
      if (next.price_change == null && next.change_pct == null) return
      if (loadRequestId !== masterLoadRequestId) return
      const idx = masterRows.value.findIndex(
        (item) => item.warrant_code === row.warrant_code && item.market === row.market,
      )
      if (idx < 0) return
      const current = masterRows.value[idx]
      if (rankingHasChange(current) && Number(current.price_change) !== 0) return
      masterRows.value[idx] = { ...current, ...next }
    } catch {
      /* 單檔失敗不擋整表 */
    }
  })
}

async function enrichRankingPriceChange(rows, tradeDate, reqId) {
  const need = (rows || []).filter((row) => {
    if (!row?.warrant_code) return false
    if (!rankingHasChange(row)) return true
    const chg = Number(row.price_change)
    const pct = Number(row.change_pct)
    return (row.price_change == null || chg === 0) && (row.change_pct == null || pct === 0)
  })
  if (!need.length) return
  const end = String(tradeDate || '').slice(0, 10)
  const start = shiftIsoDate(end, -21)
  await mapPool(need, 8, async (row) => {
    if (reqId !== rankingsReqId) return
    try {
      const data = await fetchTimeseries({
        code: row.warrant_code,
        start: start || undefined,
        end: end || undefined,
        limitDays: 12,
      })
      const next = computeChangeFromBars(data?.data || data?.rows || [], end)
      if (next.price_change == null && next.change_pct == null) return
      if (reqId !== rankingsReqId) return
      const idx = rankings.value.findIndex(
        (item) => item.warrant_code === row.warrant_code && item.market === row.market,
      )
      if (idx < 0) return
      const current = rankings.value[idx]
      if (rankingHasChange(current)) return
      rankings.value[idx] = { ...current, ...next }
    } catch {
      /* 單檔失敗不擋整表 */
    }
  })
}

async function loadRankings() {
  const reqId = ++rankingsReqId
  const expectedKind = heatTypeToKind(heatType.value)
  const expectedType = heatType.value || null
  loadingRankings.value = true
  rankingsError.value = ''
  try {
    const requestOnce = async (dateOverride) =>
      fetchRankings({
        date: dateOverride,
        metric: metric.value,
        market: heatMarket.value,
        type: expectedKind === 'all' ? '' : expectedKind,
        limit: 100,
      })

    let data = await requestOnce(selectedDate.value || undefined)
    if (reqId === rankingsReqId && !(data.rows || []).length && selectedDate.value) {
      data = await requestOnce(undefined)
      if (data.date) selectedDate.value = data.date
    }
    if (reqId !== rankingsReqId) return

    const rows = (data.rows || []).map((r, i) => normalizeWarrantExpiryFields({
      ...r,
      rank: r.rank ?? i + 1,
    }))
    rankings.value = rows
    rankingsMeta.value = { kind: data.kind || expectedKind, type: data.type || expectedType }
    if (data.date) selectedDate.value = data.date
    if (!rows.length) {
      rankingsError.value = expectedType
        ? `沒有「${expectedType}」成交熱度（${data.date || selectedDate.value || '—'}）`
        : `沒有成交資料（日期 ${data.date || selectedDate.value || '—'}）`
    } else {
      const missingChange = rows.some((row) => !rankingHasChange(row))
      const allFlatZero = rows.every((row) => {
        const chg = Number(row.price_change)
        const pct = Number(row.change_pct)
        return (row.price_change == null || chg === 0) && (row.change_pct == null || pct === 0)
      })
      if (missingChange || allFlatZero) {
        void enrichRankingPriceChange(rows, data.date || selectedDate.value, reqId)
      }
    }
  } catch (err) {
    if (reqId !== rankingsReqId) return
    console.error(err)
    rankings.value = []
    rankingsError.value = err.message || '排行查詢失敗'
    statusText.value = `排行失敗：${err.message}`
  } finally {
    if (reqId === rankingsReqId) loadingRankings.value = false
  }
}

function requireLoginForChart() {
  if (isAuthenticated.value) return true
  authStatus.value = '技術分析需先登入（Google）'
  statusText.value = '技術分析需先登入後才能查看'
  return false
}

let warrantDataStartPromise = null
/** 權證成交資料的最早日期；首筆成交日等於它時代表更早的成交沒收錄，不能當發行日 */
function getWarrantDataStart() {
  if (!warrantDataStartPromise) {
    warrantDataStartPromise = fetchDates(2000)
      .then((dates) => (dates || []).reduce((min, x) => {
        const s = String(x?.date ?? x ?? '').slice(0, 10)
        return s && (!min || s < min) ? s : min
      }, ''))
      .catch(() => {
        warrantDataStartPromise = null
        return ''
      })
  }
  return warrantDataStartPromise
}

/** 上市歐式權證沒有可用的發行日：用本期首筆成交日補上 */
async function fillFirstTradeDate(code) {
  if (!code || resolveIssueDateField(detail.value)) return
  try {
    const [resp, dataStart] = await Promise.all([fetchTimeseries({ code, limitDays: 750 }), getWarrantDataStart()])
    const first = String(resp?.data?.[0]?.trade_date || '').slice(0, 10)
    if (!first || !dataStart || first <= dataStart) return
    if (detail.value?.warrant_code !== code) return
    detail.value = { ...detail.value, first_trade_date: first }
  } catch {
    /* 補不到就不顯示發行日 */
  }
}

async function selectWarrant(row, { openChart = true } = {}) {
  if (!row?.warrant_code) return
  const idx = masterCarouselRows.value.findIndex((r) => r.warrant_code === row.warrant_code)
  if (idx >= 0) carouselIndex.value = idx
  selected.value = row
  loadingDetail.value = true
  try {
    const detailResp = await fetchMasterDetail(row.warrant_code).catch(() => null)
    detail.value = detailResp?.data || {
      market: row.market,
      warrant_code: row.warrant_code,
      warrant_name: row.warrant_name,
      warrant_type: row.warrant_type,
      underlying_name: row.underlying_name,
      underlying_code: row.underlying_code,
      latest_exercise_price: row.latest_exercise_price,
      latest_exercise_ratio: row.latest_exercise_ratio,
      expiry_date: row.expiry_date,
      days_to_expiry: row.days_to_expiry,
      issuance: row.issuance,
      close_price: row.close_price,
      latest_close_price: row.close_price,
      volume: row.volume,
    }
    // 主檔列表已有的行情欄位併入詳情，供全螢幕基本資料列顯示
    if (detail.value && row) {
      detail.value = {
        ...detail.value,
        close_price: detail.value.close_price ?? row.close_price,
        latest_close_price: detail.value.latest_close_price ?? row.close_price,
        days_to_expiry: detail.value.days_to_expiry ?? row.days_to_expiry,
        volume: detail.value.volume ?? row.volume,
      }
    }
    // 主檔 API 常回 null 收盤價；改以日線最後一根有效 K 補齊
    if (detail.value?.latest_close_price == null && detail.value?.close_price == null) {
      try {
        const hist = await fetchStockPriceHistory(row.warrant_code, '1D')
        const last = hist.length ? hist[hist.length - 1] : null
        if (last?.close != null) {
          detail.value = {
            ...detail.value,
            close_price: last.close,
            latest_close_price: last.close,
            latest_trade_date: detail.value.latest_trade_date || last.time,
          }
        }
      } catch {
        /* ignore */
      }
    }
    void fillFirstTradeDate(row.warrant_code)
    await nextTick()
    if (openChart) openTechChartOrLogin()
  } catch (err) {
    console.error(err)
    statusText.value = `載入詳情失敗：${err.message}`
  } finally {
    loadingDetail.value = false
  }
}

function onChartFullscreenChange(active) {
  chartFullscreen.value = !!active
  if (active) {
    if (masterCarouselEnabled.value) {
      carouselPlaying.value = true
      startCarouselTimer()
    }
    return
  }
  stopCarouselTimer()
  carouselPlaying.value = false
}

function openTechChart() {
  if (!requireLoginForChart()) return
  techChartRef.value?.enterFullscreen?.()
}

function openTechChartOrLogin() {
  if (!requireLoginForChart()) return
  nextTick(() => {
    techChartRef.value?.enterFullscreen?.()
  })
}

function resetFiltersForScreenerOverview() {
  oneClickActive.value = false
  searchWarrantQ.value = ''
  searchUnderlyingQ.value = ''
  filters.q = ''
  filters.type = ''
  filters.market = 'both'
  filters.expiryFrom = ''
  filters.expiryTo = ''
  filters.closeMin = ''
  filters.closeMax = ''
  filters.exerciseMin = ''
  filters.exerciseMax = ''
  filters.ratioMin = ''
  filters.ratioMax = ''
  filters.volumeMin = ''
  filters.volumeMax = ''
  filters.turnoverMin = ''
  filters.turnoverMax = ''
  filters.issuanceMin = ''
  filters.issuanceMax = ''
  filters.changePctMin = ''
  filters.changePctMax = ''
  filters.daysMin = ''
  filters.daysMax = ''
  filters.avgVolumeMin = ''
  filters.avgVolumeMax = ''
  filters.avgVolumeDays = '5'
  filters.moneynessMin = ''
  filters.moneynessMax = ''
  filters.gearingMin = ''
  filters.gearingMax = ''
  filters.sort = 'expiry'
  filters.sortDir = 'asc'
  filters.page = 1
}

async function loadScreenerOverview() {
  resetFiltersForScreenerOverview()
  await loadMaster()
}

function setEngineView(view) {
  if (!ENGINE_VIEWS.includes(view)) return
  if (view !== engineView.value) {
    stopCarouselTimer()
    carouselPlaying.value = false
  }
  engineView.value = view
  window.scrollTo({ top: 0, behavior: 'smooth' })
  if (view === 'search') syncSearchBoxesFromQ()
  if (view === 'screener') {
    showMasterResults.value = false
    clearScreenerCarousel()
    void loadScreenerOverview()
  }
}

watch(
  engineView,
  (view) => {
    applyViewPageSeo(view)
    syncViewPath(view)
  },
  { immediate: true },
)

function applySearchBoxesToFilters() {
  const warrant = String(searchWarrantQ.value || '').trim()
  const underlying = String(searchUnderlyingQ.value || '').trim()
  filters.q = warrant || underlying
}

function syncSearchBoxesFromQ() {
  const q = String(filters.q || '').trim()
  if (!q) {
    searchWarrantQ.value = ''
    searchUnderlyingQ.value = ''
    return
  }
  if (isWarrantCodeQuery(q)) {
    searchWarrantQ.value = q
    searchUnderlyingQ.value = ''
  } else {
    searchWarrantQ.value = ''
    searchUnderlyingQ.value = q
  }
}

const daysPresetKey = computed(() => {
  if (filters.daysMin === '' && filters.daysMax === '') return 'none'
  if (filters.daysMin === '0' && filters.daysMax === '7') return '7'
  if (filters.daysMin === '0' && filters.daysMax === '30') return '30'
  if (filters.daysMin === '0' && filters.daysMax === '90') return '90'
  if (filters.daysMin === '0' && filters.daysMax === '180') return '180'
  return 'custom'
})

/** 結果頁搜尋框直接改 filters.q；先回寫到搜尋頁欄位，避免 onSearch 用舊關鍵字蓋回去 */
function onResultsSearch() {
  syncSearchBoxesFromQ()
  return onSearch()
}

async function onSearch() {
  oneClickActive.value = false
  applySearchBoxesToFilters()
  filters.page = 1
  masterScreenerOpen.value = true
  engineView.value = 'screener'
  showMasterResults.value = true
  await nextTick()
  window.scrollTo({ top: 0, behavior: 'smooth' })
  await loadMaster()
}

function persistOneClickParams() {
  Object.assign(oneClickParams, saveOneClickParams(oneClickParams))
  oneClickSaveHint.value = '已保存'
  window.setTimeout(() => { if (oneClickSaveHint.value === '已保存') oneClickSaveHint.value = '' }, 1800)
}

function resetOneClickParams() {
  Object.assign(oneClickParams, { ...ONE_CLICK_DEFAULTS })
  persistOneClickParams()
}

function applyOneClickToFilters() {
  const p = oneClickParams
  const abs = Math.abs(Number(p.moneynessAbs) || 0)
  filters.daysMin = String(p.daysMin ?? '')
  filters.daysMax = ''
  filters.closeMin = String(p.closeMin ?? '')
  filters.closeMax = ''
  filters.volumeMin = ''
  filters.volumeMax = ''
  filters.avgVolumeDays = String(p.avgVolumeDays || 5)
  filters.avgVolumeMin = String(p.avgVolumeMin ?? '')
  filters.avgVolumeMax = ''
  filters.moneynessMin = String(-abs)
  filters.moneynessMax = String(abs)
  filters.gearingMin = String(p.gearingMin ?? '')
  filters.gearingMax = String(p.gearingMax ?? '')
  filters.sort = 'avg_volume'
  filters.sortDir = 'desc'
  filters.page = 1
  filters.pageSize = Math.max(Number(filters.pageSize) || 50, 200)
}

async function onOneClickScreener() {
  applySearchBoxesToFilters()
  const underlying = String(searchUnderlyingQ.value || filters.q || '').trim()
  if (!underlying) {
    statusText.value = '請先輸入標的股票代號或名稱'
    return
  }
  if (filters.type !== '認購' && filters.type !== '認售') {
    statusText.value = '請先選擇認購或認售'
    return
  }
  persistOneClickParams()
  oneClickActive.value = true
  filters.q = underlying
  applyOneClickToFilters()
  masterScreenerOpen.value = true
  engineView.value = 'screener'
  showMasterResults.value = true
  await nextTick()
  window.scrollTo({ top: 0, behavior: 'smooth' })
  await loadMaster()
}

function backToSearch() {
  showMasterResults.value = false
  engineView.value = 'search'
  syncSearchBoxesFromQ()
  clearScreenerCarousel()
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function selectMasterWarrant(row) {
  masterScreenerOpen.value = true
  if (masterRows.value.length > 1) {
    applyCarouselList(masterRows.value, row, 'screener')
  } else {
    clearScreenerCarousel()
  }
  await selectWarrant(row)
}

function setMasterType(type) {
  if (filters.type === type) return
  filters.type = type
  filters.page = 1
}

function onOverviewIncludeIndex(value) {
  masterExportIncludeIndex.value = Boolean(value)
}

async function setMasterTypeAndSearch(type) {
  if (filters.type === type && showMasterResults.value) return
  filters.type = type
  filters.page = 1
  if (showMasterResults.value) {
    await onResultsSearch()
  } else if (engineView.value === 'screener') {
    await loadMaster()
  }
}

async function onExportMaster() {
  exportingMaster.value = true
  const includeIndex = masterExportIncludeIndex.value
  const scopeLabel = includeIndex ? '未到期權證（含指數類）' : '未到期個股權證'
  statusText.value = '請選擇儲存位置（預設桌面）…'
  try {
    // 權證總覽：匯出全市場未到期主檔，不受搜尋頁殘留條件影響
    const overviewOnly = engineView.value === 'screener' && !showMasterResults.value
    const exportFilters = overviewOnly
      ? {
          ...filters,
          q: '',
          type: '',
          market: 'both',
          expiryFrom: '',
          expiryTo: '',
          closeMin: '',
          closeMax: '',
          exerciseMin: '',
          exerciseMax: '',
          ratioMin: '',
          ratioMax: '',
          volumeMin: '',
          volumeMax: '',
          turnoverMin: '',
          turnoverMax: '',
          issuanceMin: '',
          issuanceMax: '',
          changePctMin: '',
          changePctMax: '',
          daysMin: '',
          daysMax: '',
          page: 1,
        }
      : filters
    let presetRows = null
    if (!overviewOnly && masterTotal.value > 0 && masterTotal.value <= filters.pageSize) {
      presetRows = masterRows.value
    }
    const { count, method } = await exportMasterToExcel(exportFilters, numOrUndef, {
      rows: presetRows || undefined,
      compact: true,
      individualStockOnly: !includeIndex,
      unexpiredOnly: true,
      onProgress: ({ phase, loaded, scanned }) => {
        if (phase === 'load') {
          const excluded = !includeIndex ? Math.max(0, (scanned || 0) - (loaded || 0)) : 0
          const suffix = excluded > 0
            ? `（已排除指數類 ${excluded.toLocaleString()} 檔）`
            : ''
          statusText.value = `已選位置，載入${scopeLabel}… ${loaded.toLocaleString()} 檔${suffix}`
        }
      },
    })
    statusText.value = excelDownloadStatus(method, count, includeIndex ? 'all' : 'individual')
  } catch (err) {
    console.error(err)
    if (err?.name === 'AbortError') {
      statusText.value = '已取消匯出'
    } else {
      statusText.value = `Excel 匯出失敗：${err.message}`
    }
  } finally {
    exportingMaster.value = false
  }
}

function toggleMasterScreener() {
  const opening = !masterScreenerOpen.value
  masterScreenerOpen.value = opening
  if (opening) loadMaster()
}

function toggleHeatSection() {
  heatSectionOpen.value = !heatSectionOpen.value
}

function toggleBasicSection() {
  basicSectionOpen.value = !basicSectionOpen.value
}

function toggleAdvSection() {
  advSectionOpen.value = !advSectionOpen.value
}

async function onExportHeat() {
  exportingHeat.value = true
  statusText.value = '請選擇儲存位置（預設桌面）…'
  try {
    const { count, method } = await exportHeatToExcel(rankings.value, {
      tradeDate: selectedDate.value,
      onProgress: ({ phase, done, total }) => {
        if (phase === 'master') {
          statusText.value = `熱度 Excel：補齊主檔… ${done.toLocaleString()} / ${total.toLocaleString()} 檔`
        }
      },
    })
    statusText.value = excelDownloadStatus(method, count)
  } catch (err) {
    if (err?.name === 'AbortError') {
      statusText.value = '已取消匯出'
    } else {
      statusText.value = err.message || '熱度匯出失敗'
    }
  } finally {
    exportingHeat.value = false
  }
}

function setMasterMarket(market) {
  filters.market = market
}

function setDaysPreset(key) {
  if (key === 'custom') {
    advSectionOpen.value = true
    if (filters.daysMin === '' && filters.daysMax === '') filters.daysMin = '0'
    return
  }
  if (key === 'none' || key == null) {
    filters.daysMin = ''
    filters.daysMax = ''
    return
  }
  filters.daysMin = '0'
  filters.daysMax = String(key)
}

function clearFundamentalFilters() {
  searchWarrantQ.value = ''
  searchUnderlyingQ.value = ''
  filters.q = ''
  filters.type = ''
  filters.market = 'both'
  filters.expiryFrom = ''
  filters.expiryTo = ''
  filters.closeMin = ''
  filters.closeMax = ''
  filters.exerciseMin = ''
  filters.exerciseMax = ''
  filters.ratioMin = ''
  filters.ratioMax = ''
  filters.volumeMin = ''
  filters.volumeMax = ''
  filters.turnoverMin = ''
  filters.turnoverMax = ''
  filters.issuanceMin = ''
  filters.issuanceMax = ''
  filters.changePctMin = ''
  filters.changePctMax = ''
  filters.daysMin = ''
  filters.daysMax = ''
  filters.avgVolumeMin = ''
  filters.avgVolumeMax = ''
  filters.avgVolumeDays = '5'
  filters.moneynessMin = ''
  filters.moneynessMax = ''
  filters.gearingMin = ''
  filters.gearingMax = ''
  oneClickActive.value = false
  filters.page = 1
  if (showMasterResults.value) loadMaster()
}

function onPage(p) {
  filters.page = p
  loadMaster()
}

async function onImportLatest() {
  if (!isAdmin.value) {
    statusText.value = '更新資料僅限管理員'
    return
  }
  importing.value = true
  statusText.value = '正在同步上市 MI_INDEX 與上櫃日行情…'
  try {
    const resp = await importLatestWarrants()
    statusText.value = `${resp.message || '匯入完成'}`
    await loadDates()
    await loadRankings()
    await loadStats()
  } catch (err) {
    statusText.value = `匯入失敗：${err.message}`
  } finally {
    importing.value = false
  }
}

watch(heatMarket, async () => {
  selectedDate.value = ''
  await loadDates()
  await loadRankings()
})

const IOS_PWA_SAFE_TOP_MIN = 64
const topbarRef = ref(null)
let topbarSafeAreaCleanup = () => {}

function isIphoneStandalone() {
  if (typeof window === 'undefined') return false
  if (!/iPhone|iPod/.test(String(navigator.userAgent || ''))) return false
  return isStandalonePwa()
}

function measureSafeAreaTop() {
  try {
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top, 0px);'
    document.documentElement.appendChild(probe)
    const px = Number.parseFloat(window.getComputedStyle(probe).paddingTop) || 0
    probe.remove()
    return px
  } catch {
    return 0
  }
}

function applyIphonePwaBrandOffset() {
  const on = isIphoneStandalone()
  try {
    document.documentElement.classList.toggle('qg-standalone', isStandalonePwa())
    document.documentElement.classList.toggle('qg-ios-pwa', on)
  } catch {}
  const el = topbarRef.value
  if (!el) return
  if (!on) {
    el.style.removeProperty('padding-top')
  } else {
    const px = Math.max(measureSafeAreaTop(), IOS_PWA_SAFE_TOP_MIN)
    el.style.setProperty('padding-top', `calc(${px}px + 0.65rem)`, 'important')
  }
  const height = Math.round(el.getBoundingClientRect().height || 0)
  if (height > 0) {
    document.documentElement.style.setProperty('--qg-warrant-sticky-nav-top', `${height}px`)
  }
}

onMounted(async () => {
  applyIphonePwaBrandOffset()
  await nextTick()
  applyIphonePwaBrandOffset()
  window.addEventListener('resize', applyIphonePwaBrandOffset)
  window.addEventListener('orientationchange', applyIphonePwaBrandOffset)
  topbarSafeAreaCleanup = () => {
    window.removeEventListener('resize', applyIphonePwaBrandOffset)
    window.removeEventListener('orientationchange', applyIphonePwaBrandOffset)
  }

  authNameHidden.value = readAuthNameHidden()
  const oauth = consumeOAuthCallbackFromUrl()
  if (oauth.error) {
    authStatus.value = `登入失敗：${oauth.error}`
  } else if (oauth.token) {
    setToken(oauth.token)
    if (isStandalonePwa()) syncAuthTokenToMainSite(oauth.token)
    const me = await fetchCurrentUser()
    authStatus.value = me.success ? `已用 Google 登入（${planLabel.value}）` : (me.error || '登入狀態同步失敗')
  } else if (isAuthenticated.value) {
    await fetchCurrentUser()
  }
  authChecked.value = true
  document.addEventListener('visibilitychange', onPaywallVisibilityChange)

  await Promise.all([loadStats(), loadDates()])
  await loadRankings()
  if (engineView.value === 'search') syncSearchBoxesFromQ()
  if (engineView.value === 'screener') {
    await loadScreenerOverview()
  }
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onPaywallVisibilityChange)
  document.documentElement.classList.remove('qg-paywall-lock')
  stopCarouselTimer()
  topbarSafeAreaCleanup()
})
</script>

<template>
  <div
    class="app"
    :class="{ 'app--results': engineView === 'screener' && showMasterResults }"
    :inert="paywallOpen || undefined"
  >
    <PwaInstallPrompt v-if="!isMountedUnderMainSite" />
    <div ref="topbarRef" class="topbar">
      <div class="topbar-start">
        <div class="home-link" aria-label="QuantGems 權證引擎">
          <span class="home-link-brand">QuantGems®</span>
          <span class="home-link-tag">
            <span class="home-link-site">權證引擎</span>
          </span>
        </div>
        <a
          class="btn-home-site"
          :href="homeSiteHref"
          :rel="isMountedUnderMainSite ? undefined : 'noopener noreferrer'"
        >
          <span class="btn-home-site__full">返回主站</span>
          <span class="btn-home-site__short">主站</span>
        </a>
      </div>
      <div class="auth-box">
        <template v-if="isAuthenticated">
          <button
            v-if="authNameHidden"
            type="button"
            class="auth-name-restore"
            aria-label="顯示帳號名稱"
            title="顯示帳號"
            @click="showAuthName"
          >
            <i class="fas fa-user" aria-hidden="true"></i>
          </button>
          <button
            v-else
            type="button"
            class="auth-user"
            :title="`${displayName}，點擊隱藏名稱`"
            aria-label="隱藏帳號名稱"
            @click="hideAuthName"
          >
            <span class="auth-name">{{ displayName }}</span>
            <span class="plan-pill">{{ planLabel }}</span>
          </button>
        </template>
        <template v-else>
          <button type="button" class="btn-auth google" @click="handleGoogleLogin">
            <svg class="g-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            Google 登入
          </button>
        </template>
      </div>
    </div>
    <p v-if="authStatus && !(engineView === 'screener' && showMasterResults)" class="auth-status muted">{{ authStatus }}</p>

    <nav class="engine-nav" aria-label="權證引擎選單">
      <div class="engine-nav-inner">
        <button
          type="button"
          class="nav-item"
          :class="{ active: engineView === 'heat' }"
          @click="setEngineView('heat')"
        >
          <i class="fas fa-fire-alt" aria-hidden="true"></i>
          當日熱度
        </button>
        <button
          type="button"
          class="nav-item"
          :class="{ active: engineView === 'search' }"
          @click="setEngineView('search')"
        >
          <i class="fas fa-search" aria-hidden="true"></i>
          權證搜尋
        </button>
        <button
          type="button"
          class="nav-item"
          :class="{ active: engineView === 'screener' }"
          @click="setEngineView('screener')"
        >
          <i class="fas fa-filter" aria-hidden="true"></i>
          權證總覽
        </button>
      </div>
    </nav>

    <WarrantHeatView
      v-if="engineView === 'heat'"
      :selected-code="selected?.warrant_code || ''"
      @select="onWarrantListSelect"
      @status="statusText = $event"
      @start-carousel="onHeatStartCarousel"
      @list-change="onHeatListChange"
    />

    <div v-if="heatCarouselBarVisible" class="carousel-bar panel carousel-bar--mobile">
      <div class="carousel-bar-main">
        <span class="carousel-indicator">
          輪播 {{ carouselIndex + 1 }} / {{ masterCarouselRows.length }}
        </span>
        <p v-if="carouselCurrentRow" class="carousel-current">
          <span class="mono">{{ carouselLabelCode }}</span>
          {{ carouselLabelName }}
        </p>
      </div>
      <div class="carousel-btns">
        <button type="button" class="carousel-btn" @click="onCarouselPrev">上一檔</button>
        <button
          type="button"
          class="carousel-btn carousel-btn--play"
          :class="{ active: carouselPlaying }"
          @click="onCarouselToggle"
        >{{ carouselPlaying ? '暫停' : '播放' }}</button>
        <button type="button" class="carousel-btn" @click="onCarouselNext">下一檔</button>
        <button type="button" class="carousel-btn carousel-btn--chart" @click="openCarouselChart">
          全螢幕圖
        </button>
        <button type="button" class="carousel-btn carousel-btn--start" @click="startMasterCarousel">
          開始輪播
        </button>
      </div>
    </div>

    <template v-if="engineView === 'search'">
    <section class="search-page">
      <div class="search-card panel">
        <div class="search-card__head">
          <span class="step-num">01</span>
          <h3>快速搜尋</h3>
          <span class="muted">（可直接查詢單一權證或標的股票）</span>
        </div>
        <div class="search-quick-grid">
          <label class="search-field">
            <span>權證代號 <i class="fas fa-info-circle" aria-hidden="true"></i></span>
            <span class="search-field__row">
              <span class="search-field__input">
                <i class="fas fa-search" aria-hidden="true"></i>
                <input
                  v-model="searchWarrantQ"
                  type="text"
                  inputmode="text"
                  enterkeyhint="search"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="off"
                  spellcheck="false"
                  placeholder="輸入權證代號"
                  @keyup.enter="onSearch"
                />
              </span>
              <button
                type="button"
                class="search-field__btn"
                :disabled="loadingMaster"
                @click="onSearch"
              >{{ loadingMaster ? '搜尋中…' : '搜尋' }}</button>
            </span>
          </label>
          <label class="search-field">
            <span>標的股票代號／名稱 <i class="fas fa-info-circle" aria-hidden="true"></i></span>
            <span class="search-field__row">
              <span class="search-field__input">
                <i class="fas fa-search" aria-hidden="true"></i>
                <input
                  v-model="searchUnderlyingQ"
                  type="text"
                  inputmode="search"
                  enterkeyhint="search"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="off"
                  spellcheck="false"
                  placeholder="輸入股票代號或名稱"
                  @keyup.enter="onSearch"
                />
              </span>
              <button
                type="button"
                class="search-field__btn"
                :disabled="loadingMaster"
                @click="onSearch"
              >{{ loadingMaster ? '搜尋中…' : '搜尋' }}</button>
            </span>
          </label>
        </div>
      </div>

      <div class="search-card panel search-card--compact">
        <button
          type="button"
          class="search-card__head search-card__head--toggle"
          :aria-expanded="basicSectionOpen"
          @click="toggleBasicSection"
        >
          <span class="search-card__head-main">
            <span class="step-num">02</span>
            <h3>基本搜尋</h3>
            <span class="muted search-card__muted-full">（常用條件，可收合）</span>
            <span class="muted search-card__muted-short">（可收合）</span>
          </span>
          <span class="search-card__toggle">{{ basicSectionOpen ? '收合' : '展開' }} <i class="fas" :class="basicSectionOpen ? 'fa-chevron-up' : 'fa-chevron-down'" aria-hidden="true"></i></span>
        </button>
        <div v-show="basicSectionOpen" class="search-basic">
          <div class="search-chip-row">
            <span class="search-chip-label">權證類型</span>
            <div class="chip-btns ranking-type-toggle">
              <button type="button" class="chip-btn ranking-type-chip" :class="{ active: filters.type === '' }" @click="setMasterType('')">全部</button>
              <button type="button" class="chip-btn ranking-type-chip" :class="{ active: filters.type === '認購' }" @click="setMasterType('認購')">認購</button>
              <button type="button" class="chip-btn ranking-type-chip" :class="{ active: filters.type === '認售' }" @click="setMasterType('認售')">認售</button>
            </div>
          </div>
          <div class="search-chip-row">
            <span class="search-chip-label">市場</span>
            <div class="chip-btns ranking-period-toggle">
              <button type="button" class="chip-btn period-chip" :class="{ active: filters.market === 'both' }" @click="setMasterMarket('both')">全市場</button>
              <button type="button" class="chip-btn period-chip" :class="{ active: filters.market === 'twse' }" @click="setMasterMarket('twse')">上市</button>
              <button type="button" class="chip-btn period-chip" :class="{ active: filters.market === 'tpex' }" @click="setMasterMarket('tpex')">上櫃</button>
            </div>
          </div>
          <div class="search-chip-row">
            <span class="search-chip-label">剩餘天數</span>
            <div class="chip-btns ranking-period-toggle">
              <button
                v-for="item in DAYS_PRESETS"
                :key="item.key"
                type="button"
                class="chip-btn period-chip"
                :class="{ active: daysPresetKey === item.key }"
                @click="setDaysPreset(item.key)"
              >
                <i v-if="item.key === 'custom'" class="far fa-calendar-alt" aria-hidden="true"></i>
                {{ item.label }}
              </button>
            </div>
          </div>
          <div class="search-range-table">
            <div class="search-range-table__head">
              <span>條件項目</span>
              <span>最低值（含）</span>
              <span>最高值（含）</span>
            </div>
            <div class="search-range-table__row">
              <span>收盤價（元）</span>
              <input v-model="filters.closeMin" type="number" step="any" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.closeMax" type="number" step="any" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>漲跌幅（%）</span>
              <input v-model="filters.changePctMin" type="number" step="any" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.changePctMax" type="number" step="any" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>成交量（張）</span>
              <input v-model="filters.volumeMin" type="number" step="1" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.volumeMax" type="number" step="1" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>成交金額（萬元）</span>
              <input v-model="filters.turnoverMin" type="number" step="1" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.turnoverMax" type="number" step="1" min="0" placeholder="不限" />
            </div>
          </div>
        </div>
      </div>

      <div class="search-card panel search-card--compact">
        <button
          type="button"
          class="search-card__head search-card__head--toggle"
          :aria-expanded="advSectionOpen"
          @click="toggleAdvSection"
        >
          <span class="search-card__head-main">
            <span class="step-num">03</span>
            <h3>進階搜尋</h3>
            <span class="muted search-card__muted-full">（更多條件，可收合）</span>
            <span class="muted search-card__muted-short">（可收合）</span>
          </span>
          <span class="search-card__toggle">{{ advSectionOpen ? '收合' : '展開' }} <i class="fas" :class="advSectionOpen ? 'fa-chevron-up' : 'fa-chevron-down'" aria-hidden="true"></i></span>
        </button>
        <div v-show="advSectionOpen" class="search-basic">
          <div class="search-range-table">
            <div class="search-range-table__head">
              <span>條件項目</span>
              <span>最低值（含）</span>
              <span>最高值（含）</span>
            </div>
            <div class="search-range-table__row">
              <span>履約價（元）</span>
              <input v-model="filters.exerciseMin" type="number" step="any" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.exerciseMax" type="number" step="any" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>行使比例</span>
              <input v-model="filters.ratioMin" type="number" step="any" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.ratioMax" type="number" step="any" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>發行量（張）</span>
              <input v-model="filters.issuanceMin" type="number" step="1" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.issuanceMax" type="number" step="1" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>剩餘天數（自訂）</span>
              <input v-model="filters.daysMin" type="number" step="1" min="0" placeholder="不限" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.daysMax" type="number" step="1" min="0" placeholder="不限" />
            </div>
            <div class="search-range-table__row">
              <span>到期日區間</span>
              <input v-model="filters.expiryFrom" type="date" aria-label="開始日期" />
              <span class="search-range-table__dash">—</span>
              <input v-model="filters.expiryTo" type="date" aria-label="結束日期" />
            </div>
          </div>
        </div>
      </div>

      <div class="one-click-card panel">
        <div class="one-click-card__scope">
          <label class="one-click-card__symbol">
            <span>股票代號</span>
            <span class="search-field__input">
              <i class="fas fa-search" aria-hidden="true"></i>
              <input
                v-model="searchUnderlyingQ"
                type="text"
                inputmode="search"
                enterkeyhint="search"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck="false"
                placeholder="2330、3029、台積電"
                @keyup.enter="onOneClickScreener"
              />
            </span>
          </label>
          <div class="one-click-card__type">
            <span>權證類型</span>
            <div class="chip-btns ranking-type-toggle">
              <button type="button" class="chip-btn ranking-type-chip" :class="{ active: filters.type === '認購' }" @click="setMasterType('認購')">認購</button>
              <button type="button" class="chip-btn ranking-type-chip" :class="{ active: filters.type === '認售' }" @click="setMasterType('認售')">認售</button>
            </div>
          </div>
        </div>
        <div class="one-click-card__row">
          <button
            type="button"
            class="primary search-actions__search one-click-card__run"
            :disabled="loadingMaster"
            @click="onOneClickScreener"
          >
            <i class="fas fa-bolt" aria-hidden="true"></i>
            {{ loadingMaster && oneClickActive ? '篩選中…' : '一鍵權證篩選' }}
          </button>
          <button type="button" class="search-actions__ghost" @click="oneClickSettingsOpen = !oneClickSettingsOpen">
            {{ oneClickSettingsOpen ? '收合參數' : '調整參數' }}
          </button>
          <span v-if="oneClickSaveHint" class="muted">{{ oneClickSaveHint }}</span>
        </div>
        <p class="one-click-card__hint muted">
          請先填股票代號並選擇認購或認售，再一鍵篩選剩餘天數、價內外、收盤、近{{ oneClickParams.avgVolumeDays }}日均量與名目槓桿。預設依近{{ oneClickParams.avgVolumeDays }}日均量由大到小。
        </p>
        <div v-show="oneClickSettingsOpen" class="search-range-table one-click-card__table">
          <div class="search-range-table__head">
            <span>條件</span>
            <span>最低值（含）</span>
            <span>最高值（含）</span>
          </div>
          <div class="search-range-table__row">
            <span>剩餘天數</span>
            <input v-model.number="oneClickParams.daysMin" type="number" min="0" step="1" />
            <span class="search-range-table__dash">以上</span>
            <span class="one-click-card__fixed">不限</span>
          </div>
          <div class="search-range-table__row">
            <span>價內／價外（%）</span>
            <input v-model.number="oneClickParams.moneynessAbs" type="number" min="0" step="1" />
            <span class="search-range-table__dash">±</span>
            <span class="one-click-card__fixed">價內到價外</span>
          </div>
          <div class="search-range-table__row">
            <span>權證收盤（元）</span>
            <input v-model.number="oneClickParams.closeMin" type="number" min="0" step="0.1" />
            <span class="search-range-table__dash">以上</span>
            <span class="one-click-card__fixed">不限</span>
          </div>
          <div class="search-range-table__row">
            <span>近5日均量（張）</span>
            <input v-model.number="oneClickParams.avgVolumeMin" type="number" min="0" step="1" />
            <span class="search-range-table__dash">以上</span>
            <span class="one-click-card__fixed">不限</span>
          </div>
          <div class="search-range-table__row">
            <span>名目槓桿（倍）</span>
            <input v-model.number="oneClickParams.gearingMin" type="number" min="0" step="0.1" />
            <span class="search-range-table__dash">—</span>
            <input v-model.number="oneClickParams.gearingMax" type="number" min="0" step="0.1" />
          </div>
          <div class="one-click-card__save-row">
            <button type="button" class="search-actions__ghost" @click="persistOneClickParams">儲存參數</button>
            <button type="button" class="search-actions__ghost" @click="resetOneClickParams">恢復預設</button>
          </div>
        </div>
      </div>

      <div class="search-actions">
        <button type="button" class="primary search-actions__search" :disabled="loadingMaster" @click="onSearch">
          <i class="fas fa-search" aria-hidden="true"></i>
          {{ loadingMaster ? '搜尋中…' : '搜尋權證' }}
        </button>
        <button
          v-if="isAdmin"
          type="button"
          class="search-actions__ghost"
          :disabled="importing"
          @click="onImportLatest"
        >
          <i class="fas fa-sync-alt" aria-hidden="true"></i>
          {{ importing ? '更新中…' : '更新資料' }}
        </button>
        <button type="button" class="search-actions__ghost" @click="clearFundamentalFilters">
          <i class="fas fa-trash-alt" aria-hidden="true"></i>
          清除條件
        </button>
      </div>
    </section>
    <p v-if="statusText" class="status muted">{{ statusText }}</p>
    </template>

    <template v-if="engineView === 'screener' && !showMasterResults">
    <p v-if="statusText" class="status muted">{{ statusText }}</p>
    <div class="workspace">
      <MasterScreener
        :rows="masterRows"
        :total="masterTotal"
        :stats-total="stats?.total_master || 0"
        :page="filters.page"
        :page-size="filters.pageSize"
        :loading="loadingMaster"
        :exporting="exportingMaster"
        :export-include-index="masterExportIncludeIndex"
        :selected-code="selected?.warrant_code || ''"
        :sort="filters.sort"
        :sort-dir="filters.sortDir"
        :open="true"
        @select="selectMasterWarrant"
        @sort="setMasterSort"
        @page="onPage"
        @export="onExportMaster"
        @update:export-include-index="onOverviewIncludeIndex"
        @start-carousel="onScreenerStartCarousel"
      />
    </div>
    </template>

    <template v-else-if="engineView === 'screener'">
      <section class="results-page">
        <div class="results-toolbar panel">
          <div class="results-toolbar-row results-toolbar-row--main">
            <button type="button" class="back-btn" @click="backToSearch">← 返回</button>
            <span class="results-meta muted" :title="resultsMetaLabel">{{ resultsMetaLabel }}</span>
            <div class="results-export-scope">
              <button
                type="button"
                :class="{ active: !masterExportIncludeIndex }"
                @click="masterExportIncludeIndex = false"
              >個股</button>
              <button
                type="button"
                :class="{ active: masterExportIncludeIndex }"
                @click="masterExportIncludeIndex = true"
              >含指數</button>
            </div>
            <button
              type="button"
              class="results-export-btn"
              :class="{ 'results-export-btn--ready': canExportMasterResults && !exportingMaster && !loadingMaster }"
              :disabled="exportingMaster || loadingMaster || !canExportMasterResults"
              :title="masterExportIncludeIndex ? '匯出未到期權證（含加權／台指等指數類）' : '匯出未到期個股權證'"
              @click="onExportMaster"
            >
              {{ exportingMaster ? '匯出中…' : 'Excel' }}
            </button>
            <button
              type="button"
              class="results-export-btn results-carousel-btn"
              :disabled="loadingMaster || masterRows.length < 2"
              title="以目前搜尋結果開啟全螢幕技術分析輪播"
              @click="onScreenerStartCarousel(masterRows)"
            >
              <i class="fas fa-play" aria-hidden="true"></i>
              輪播
            </button>
          </div>
          <div class="results-toolbar-row results-toolbar-row--search">
            <input
              v-model="filters.q"
              class="results-search-input"
              placeholder="2330、5274、703349、金像電"
              @keyup.enter="onResultsSearch"
            />
            <button type="button" class="primary results-search-btn" :disabled="loadingMaster" @click="onResultsSearch">
              {{ loadingMaster ? '…' : '搜尋' }}
            </button>
            <div class="results-type-chips ranking-type-toggle">
              <button type="button" :class="{ active: filters.type === '' }" @click="setMasterTypeAndSearch('')">全部</button>
              <button type="button" :class="{ active: filters.type === '認購' }" @click="setMasterTypeAndSearch('認購')">認購</button>
              <button type="button" :class="{ active: filters.type === '認售' }" @click="setMasterTypeAndSearch('認售')">認售</button>
            </div>
          </div>
          <div v-if="masterTotal > 0" class="results-toolbar-row results-toolbar-row--sort">
            <span class="results-sort-label">排序</span>
            <div class="results-sort-chips ranking-period-toggle">
              <button
                v-for="opt in MASTER_SORT_OPTIONS"
                :key="opt.key"
                type="button"
                class="chip-btn"
                :class="{ active: filters.sort === opt.key }"
                @click="setMasterSort(opt.key)"
              >{{ opt.label }}</button>
              <button type="button" class="chip-btn sort-dir-btn" @click="setMasterSort(filters.sort)">
                {{ sortDirLabel() }}
              </button>
            </div>
          </div>
        </div>

        <MasterScreener
          results-mode
          :rows="masterRows"
          :total="masterTotal"
          :stats-total="stats?.total_master || 0"
          :page="filters.page"
          :page-size="filters.pageSize"
          :loading="loadingMaster"
          :exporting="exportingMaster"
          :export-include-index="masterExportIncludeIndex"
          :selected-code="selected?.warrant_code || ''"
          :sort="filters.sort"
          :sort-dir="filters.sortDir"
          :open="true"
          @select="selectMasterWarrant"
          @sort="setMasterSort"
          @page="onPage"
          @export="onExportMaster"
          @update:export-include-index="masterExportIncludeIndex = $event"
        />
      </section>
    </template>

    <div v-if="screenerCarouselBarVisible" class="carousel-bar panel carousel-bar--mobile">
      <div class="carousel-bar-main">
        <span class="carousel-indicator">
          輪播 {{ carouselIndex + 1 }} / {{ masterCarouselRows.length }}
        </span>
        <p v-if="carouselCurrentRow" class="carousel-current">
          <span class="mono">{{ carouselLabelCode }}</span>
          {{ carouselLabelName }}
        </p>
      </div>
      <div class="carousel-btns">
        <button type="button" class="carousel-btn" @click="onCarouselPrev">上一檔</button>
        <button
          type="button"
          class="carousel-btn carousel-btn--play"
          :class="{ active: carouselPlaying }"
          @click="onCarouselToggle"
        >{{ carouselPlaying ? '暫停' : '播放' }}</button>
        <button type="button" class="carousel-btn" @click="onCarouselNext">下一檔</button>
        <button type="button" class="carousel-btn carousel-btn--chart" @click="openCarouselChart">
          全螢幕圖
        </button>
        <button type="button" class="carousel-btn carousel-btn--start" @click="startMasterCarousel">
          開始輪播
        </button>
      </div>
    </div>

    <div class="chart-host" aria-hidden="true">
      <StockChartECharts
        v-if="isAuthenticated"
        ref="techChartRef"
        class="warrant-stock-chart"
        :symbol="selected?.warrant_code || ''"
        :stock-name="selected?.warrant_name || ''"
        :warrant-info="detail"
        period="1D"
        :fullscreen-search-enabled="false"
        :carousel-enabled="masterCarouselEnabled"
        :carousel-index="carouselIndex"
        :carousel-length="masterCarouselRows.length"
        :carousel-playing="carouselPlaying"
        @carousel-prev="onCarouselPrev"
        @carousel-next="onCarouselNext"
        @carousel-toggle="onCarouselToggle"
        @fullscreen-change="onChartFullscreenChange"
      />
    </div>
  </div>

  <Teleport to="body">
    <div v-if="paywallOpen" class="paywall" role="dialog" aria-modal="true" aria-labelledby="paywall-title">
      <div class="paywall__panel">
        <div class="paywall__icon" aria-hidden="true"><i class="fas fa-crown"></i></div>
        <h2 id="paywall-title" class="paywall__title">訂閱 Pro 解鎖權證引擎</h2>
        <p class="paywall__lead">權證引擎是 QuantGems® Pro 會員功能，訂閱後即可使用全部功能。</p>
        <ul class="paywall__list">
          <li><i class="fas fa-fire" aria-hidden="true"></i>認購／認售當日成交熱度</li>
          <li><i class="fas fa-search" aria-hidden="true"></i>全市場權證搜尋與一鍵篩選</li>
          <li><i class="fas fa-chart-line" aria-hidden="true"></i>全螢幕 K 線、多空線與技術分析輪播</li>
        </ul>
        <p v-if="isAuthenticated" class="paywall__account">
          目前登入：{{ displayName || '會員' }}（{{ planLabel }}）
        </p>
        <div class="paywall__actions">
          <button type="button" class="paywall__btn paywall__btn--primary" @click="goToPricing">
            查看訂閱方案
          </button>
          <button
            v-if="!isAuthenticated"
            type="button"
            class="paywall__btn paywall__btn--ghost"
            @click="handleGoogleLogin"
          >
            已訂閱？Google 登入
          </button>
          <button
            v-else
            type="button"
            class="paywall__btn paywall__btn--ghost"
            :disabled="paywallChecking"
            @click="refreshPaywallPlan"
          >
            {{ paywallChecking ? '確認中…' : '我已訂閱，重新確認' }}
          </button>
        </div>
        <a class="paywall__home" :href="homeSiteHref">返回 QuantGems 主站</a>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.paywall {
  position: fixed;
  inset: 0;
  z-index: 20000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(4, 8, 16, 0.72);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.paywall__panel {
  width: min(440px, 100%);
  padding: 1.6rem 1.4rem 1.3rem;
  border-radius: 18px;
  text-align: center;
  background: linear-gradient(180deg, rgba(22, 28, 44, 0.98), rgba(10, 14, 24, 0.98));
  border: 1px solid var(--gold-line, rgba(212, 175, 110, 0.28));
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
}
.paywall__icon {
  width: 52px;
  height: 52px;
  margin: 0 auto 0.8rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  font-size: 1.4rem;
  color: var(--gold, #e8c98a);
  background: rgba(232, 201, 138, 0.12);
  border: 1px solid rgba(232, 201, 138, 0.32);
}
.paywall__title {
  margin: 0 0 0.5rem;
  font-size: 1.3rem;
  font-weight: 800;
  color: #f7edd4;
}
.paywall__lead {
  margin: 0 0 1rem;
  color: rgba(247, 237, 212, 0.75);
  line-height: 1.6;
}
.paywall__list {
  margin: 0 0 1rem;
  padding: 0.8rem 1rem;
  list-style: none;
  text-align: left;
  border-radius: 12px;
  background: rgba(232, 201, 138, 0.05);
  border: 1px solid rgba(232, 201, 138, 0.12);
}
.paywall__list li {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0;
  color: #f7edd4;
}
.paywall__list i {
  width: 1.1rem;
  text-align: center;
  color: var(--gold, #e8c98a);
}
.paywall__account {
  margin: 0 0 0.8rem;
  font-size: 0.88rem;
  color: rgba(247, 237, 212, 0.6);
}
.paywall__actions {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.paywall__btn {
  width: 100%;
  min-height: 46px;
  border-radius: 12px;
  font-size: 1rem;
  font-weight: 700;
  cursor: pointer;
}
.paywall__btn--primary {
  border: 0;
  color: var(--gold-ink, #1a140c);
  background: linear-gradient(180deg, #f3d9a4, var(--gold-deep, #d4af6e));
}
.paywall__btn--ghost {
  color: var(--gold, #e8c98a);
  background: transparent;
  border: 1px solid rgba(232, 201, 138, 0.4);
}
.paywall__btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.paywall__home {
  display: inline-block;
  margin-top: 0.9rem;
  font-size: 0.88rem;
  color: rgba(247, 237, 212, 0.55);
}
.app {
  width: min(1280px, calc(100% - 2rem));
  margin: 0 auto;
  padding: 0 0 3rem;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin: 0 -1rem 0.95rem;
  padding: 0.65rem 1rem;
  min-width: 0;
  position: sticky;
  top: 0;
  z-index: 50;
  background: linear-gradient(180deg, rgba(6, 12, 22, 0.96) 0%, rgba(8, 12, 24, 0.92) 100%);
  border-bottom: 1px solid rgba(212, 175, 110, 0.16);
  backdrop-filter: blur(16px);
}
:global(html.qg-standalone) .topbar {
  padding-top: calc(0.65rem + env(safe-area-inset-top, 0px));
  padding-left: max(1rem, env(safe-area-inset-left, 0px));
  padding-right: max(1rem, env(safe-area-inset-right, 0px));
}
@media (display-mode: standalone), (display-mode: fullscreen) {
  .topbar {
    padding-top: calc(0.65rem + env(safe-area-inset-top, 0px));
    padding-left: max(1rem, env(safe-area-inset-left, 0px));
    padding-right: max(1rem, env(safe-area-inset-right, 0px));
  }
}
@supports (-webkit-touch-callout: none) {
  @media (max-width: 480px) {
    :global(html.qg-standalone) .topbar {
      padding-top: calc(0.65rem + max(env(safe-area-inset-top, 0px), 59px));
    }
  }
  @media (display-mode: standalone) and (max-width: 480px),
    (display-mode: fullscreen) and (max-width: 480px) {
    .topbar {
      padding-top: calc(0.65rem + max(env(safe-area-inset-top, 0px), 59px));
    }
  }
}
.topbar-start {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
}
.home-link {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  flex-shrink: 1;
  min-width: 0;
  font-size: 1.42rem;
  line-height: 1;
  color: #f7edd4;
}
.home-link-brand {
  font-size: inherit;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #f7edd4;
  text-shadow: 0 1px 0 rgba(255, 248, 230, 0.18);
  white-space: nowrap;
}
.home-link-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: inherit;
  line-height: 1;
}
.home-link-tag::before {
  content: '';
  width: 1px;
  height: 0.85em;
  background: linear-gradient(180deg, rgba(232, 201, 138, 0), #e8c98a 40%, rgba(232, 201, 138, 0));
}
.home-link-site {
  font-size: 0.72em;
  font-weight: 650;
  letter-spacing: 0.22em;
  color: #e8c98a;
  white-space: nowrap;
}

.engine-nav {
  margin: -0.35rem -1rem 1rem;
  padding: 0 1rem;
  position: sticky;
  top: var(--qg-warrant-sticky-nav-top, 52px);
  z-index: 45;
  background: linear-gradient(180deg, rgba(8, 12, 24, 0.94) 0%, rgba(6, 12, 22, 0.88) 100%);
  border-bottom: 1px solid rgba(212, 175, 110, 0.14);
  backdrop-filter: blur(14px);
}
.engine-nav-inner {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.engine-nav-inner::-webkit-scrollbar {
  display: none;
}
.engine-nav .nav-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-shrink: 0;
  padding: 0.55rem 0.9rem;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: rgba(232, 201, 138, 0.68);
  font-size: 0.88rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  box-shadow: none;
  white-space: nowrap;
  text-decoration: none;
}
.engine-nav .nav-item i {
  font-size: 0.9rem;
  color: inherit;
}
.engine-nav .nav-item::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: linear-gradient(135deg, #e8c98a, #b08a4a);
  transform: translateX(-50%);
  transition: width 0.2s ease;
}
.engine-nav .nav-item:hover {
  color: #f7edd4;
  background: rgba(212, 175, 110, 0.08);
  border-color: transparent;
}
.engine-nav .nav-item.active {
  color: #f4e6c4;
  background: transparent;
  border-color: transparent;
}
.engine-nav .nav-item.active::after {
  width: calc(100% - 1.4rem);
}
.engine-nav .nav-item.active i {
  color: #e8c98a;
}
.auth-box {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  min-width: 0;
  flex: 0 0 auto;
}
.btn-home-site {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0.38rem 0.78rem;
  border-radius: 999px;
  border: 1px solid rgba(232, 201, 138, 0.45);
  background: rgba(212, 175, 110, 0.08);
  color: #e8c98a;
  font-size: 0.82rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-decoration: none;
  white-space: nowrap;
}
.btn-home-site:hover {
  border-color: rgba(232, 201, 138, 0.85);
  color: #f7edd4;
  background: rgba(212, 175, 110, 0.16);
}
.btn-home-site__short {
  display: none;
}
.auth-user {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0;
  padding: 0.12rem 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  font-size: 0.88rem;
  min-width: 0;
  max-width: 12rem;
  cursor: pointer;
  text-align: right;
}
.auth-user:hover,
.auth-user:hover:not(:disabled) {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}
.auth-name-restore {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.85rem;
  height: 1.85rem;
  padding: 0;
  border: 1px solid rgba(232, 201, 138, 0.32);
  border-radius: 999px;
  background: linear-gradient(180deg, #121b2c, #080c16);
  color: #e8c98a;
  cursor: pointer;
}
.auth-name-restore:hover,
.auth-name-restore:hover:not(:disabled) {
  border-color: rgba(232, 201, 138, 0.75);
  color: #f7edd4;
  background: linear-gradient(180deg, #1a2438, #0a101c);
}
.auth-name {
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.plan-pill {
  flex-shrink: 0;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 0.15rem 0.45rem;
  border-radius: 999px;
  color: #1a140c;
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.btn-auth {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  padding: 0.45rem 0.85rem;
  border-radius: 999px;
  font-size: 0.86rem;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
.btn-auth.google {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(66, 133, 244, 0.45);
  color: #e2e8f0;
}
.btn-auth.google:hover {
  border-color: #4285F4;
  background: rgba(66, 133, 244, 0.12);
}
.g-icon { width: 16px; height: 16px; }
.auth-status {
  margin: 0 0 0.75rem;
  font-size: 0.85rem;
}

.hero {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.75rem;
  margin-bottom: 1.15rem;
  padding: 0.15rem 0 0.1rem;
  animation: rise 0.7s ease both;
}
.page-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.7rem 0.85rem;
}
.page-title i {
  font-size: 1.7rem;
  color: #e8c98a;
  filter: drop-shadow(0 0 8px rgba(212, 175, 110, 0.45));
}
.page-title h1 {
  margin: 0;
  font-size: clamp(1.45rem, 2.6vw, 1.75rem);
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #f4e6c4;
  text-shadow: 0 0 16px rgba(212, 175, 110, 0.22);
}
.period-badge {
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(212, 175, 110, 0.4);
  background: rgba(8, 15, 28, 0.55);
  color: #e8c98a;
  font-size: 0.82rem;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.lede {
  margin: 0;
  color: var(--text-dim);
  max-width: 38rem;
  font-size: 0.95rem;
  line-height: 1.55;
}
.hero-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.55rem;
  margin: 0.65rem 0 0;
  color: var(--text-dim);
  font-size: 0.82rem;
  line-height: 1.5;
}
.stat {
  display: inline-flex;
  align-items: baseline;
  gap: 0.3rem;
}
.stat-sep {
  color: rgba(148, 163, 184, 0.45);
  user-select: none;
}
.stat .label {
  color: var(--text-dim);
  font-size: 0.78rem;
}
.stat .label::after {
  content: '\00a0';
}
.stat strong {
  font-size: 0.86rem;
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.search-page {
  display: grid;
  gap: 0.85rem;
  margin-bottom: 1rem;
  animation: rise 1s ease both;
}
.search-card {
  padding: 0.95rem 1.05rem 1.05rem;
  border-radius: 18px;
  border: 1px solid rgba(232, 201, 138, 0.32);
  background:
    radial-gradient(circle at top left, rgba(232, 201, 138, 0.12), transparent 28%),
    linear-gradient(180deg, rgba(16, 24, 40, 0.98), rgba(7, 12, 24, 0.96));
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 248, 230, 0.08);
}
.search-card__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.85rem;
}
.search-card__head h3 {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 700;
  color: #f3d9a4;
}
.search-card__head .muted {
  font-size: 0.86rem;
}
.search-card__head.search-card__head--toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 0.5rem;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
}
.search-card__head--toggle[aria-expanded='true'] {
  margin-bottom: 0.85rem;
}
.search-card__head-main {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  flex-wrap: nowrap;
}
.search-card__head-main h3 {
  flex-shrink: 0;
  white-space: nowrap;
}
.search-card__head-main .muted {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.search-card__muted-short {
  display: none;
}
.search-card__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.2rem;
  min-width: 3.75rem;
  color: #e8c98a;
  font-size: 0.92rem;
  font-weight: 700;
  white-space: nowrap;
  justify-self: end;
}
.search-card__toggle i {
  width: 0.8rem;
  text-align: center;
  flex-shrink: 0;
  font-size: 0.82rem;
}
.search-quick-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.85rem 1.1rem;
}
.search-field {
  display: grid;
  gap: 0.4rem;
  min-width: 0;
}
.search-field > span:first-child {
  color: #f3d9a4;
  font-size: 0.9rem;
  font-weight: 650;
}
.search-field > span:first-child i {
  margin-left: 0.2rem;
  font-size: 0.75rem;
  color: rgba(232, 201, 138, 0.7);
}
.search-field__row {
  display: flex;
  align-items: stretch;
  gap: 0.55rem;
  min-width: 0;
}
.search-field__input {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
  padding: 0.55rem 0.8rem;
  border-radius: 12px;
  border: 1px solid rgba(232, 201, 138, 0.28);
  background: linear-gradient(180deg, rgba(18, 27, 44, 0.92), rgba(8, 12, 22, 0.92));
}
.search-field__input i {
  color: rgba(232, 201, 138, 0.72);
}
.search-field__input input {
  border: 0;
  background: transparent;
  padding: 0;
  box-shadow: none;
  min-width: 0;
  width: 100%;
  font-size: 16px;
  -webkit-user-select: text;
  user-select: text;
  -webkit-appearance: none;
  appearance: none;
  touch-action: manipulation;
}
.search-field__btn {
  flex-shrink: 0;
  min-width: 4.6rem;
  padding: 0 0.95rem;
  border-radius: 12px;
  border: 1px solid rgba(232, 201, 138, 0.95);
  background: linear-gradient(180deg, #f0d7a0, #c49a52);
  color: #1a140c;
  font-size: 0.9rem;
  font-weight: 800;
  letter-spacing: 0.06em;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.22);
}
.search-field__btn:disabled {
  opacity: 0.55;
  cursor: wait;
}
.search-field__btn:hover:not(:disabled) {
  filter: brightness(1.04);
}
.search-basic {
  display: grid;
  gap: 0.7rem;
}

.search-card--compact {
  padding: 0.62rem 0.78rem 0.72rem;
  border-radius: 14px;
  box-shadow: 0 10px 22px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 248, 230, 0.06);
}
.search-card--compact .search-card__head h3 {
  font-size: 0.92rem;
}
.search-card--compact .search-card__head .muted {
  font-size: 0.76rem;
}
.search-card--compact .search-card__head--toggle[aria-expanded='true'] {
  margin-bottom: 0.48rem;
}
.search-card--compact .search-card__toggle {
  font-size: 0.82rem;
}
.search-card--compact .search-card__toggle i {
  font-size: 0.74rem;
}
.search-card--compact .search-basic {
  gap: 0.45rem;
}
.search-card--compact .search-chip-row {
  gap: 0.38rem;
}
.search-card--compact .search-chip-label {
  flex: 0 0 5.5rem;
  font-size: 0.8rem;
}
.search-card--compact .chip-btn,
.search-card--compact .period-chip,
.search-card--compact .ranking-type-chip {
  padding: 0.2rem 0.54rem;
  font-size: 0.74rem;
}
.search-card--compact .search-range-table {
  border-radius: 10px;
}
.search-card--compact .search-range-table__head,
.search-card--compact .search-range-table__row {
  padding: 0.38rem 0.55rem;
  gap: 0.28rem;
  grid-template-columns: minmax(5.5rem, 1fr) minmax(0, 1fr) 0.95rem minmax(0, 1fr);
}
.search-card--compact .search-range-table__head {
  grid-template-columns: minmax(5.5rem, 1fr) minmax(0, 1fr) minmax(0, 1fr);
  font-size: 0.76rem;
}
.search-card--compact .search-range-table__row > span:first-child {
  font-size: 0.8rem;
}
.search-card--compact .search-range-table input {
  padding: 0.28rem 0.38rem;
  border-radius: 8px;
  font-size: 0.82rem;
}
.search-chip-row {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  min-width: 0;
  flex-wrap: wrap;
}
.search-chip-label {
  flex: 0 0 7.5rem;
  color: #f3d9a4;
  font-size: 0.92rem;
  font-weight: 700;
  line-height: 1.35;
}
.search-range-table {
  border: 1px solid rgba(232, 201, 138, 0.18);
  border-radius: 14px;
  overflow: hidden;
  background: rgba(6, 11, 22, 0.28);
}
.search-range-table__head,
.search-range-table__row {
  display: grid;
  grid-template-columns: minmax(7.5rem, 1.1fr) minmax(0, 1fr) 1.4rem minmax(0, 1fr);
  align-items: center;
  gap: 0.45rem;
  padding: 0.62rem 0.85rem;
}
.search-range-table__head {
  grid-template-columns: minmax(7.5rem, 1.1fr) minmax(0, 1fr) minmax(0, 1fr);
  color: #f3d9a4;
  font-weight: 700;
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.14), rgba(176, 138, 74, 0.06));
  border-bottom: 1px solid rgba(232, 201, 138, 0.16);
}
.search-range-table__head span:nth-child(2),
.search-range-table__head span:nth-child(3) {
  text-align: center;
}
.search-range-table__row + .search-range-table__row {
  border-top: 1px solid rgba(232, 201, 138, 0.08);
}
.search-range-table__row > span:first-child {
  color: #f3d9a4;
  font-size: 0.92rem;
  font-weight: 700;
  line-height: 1.35;
}
.search-range-table__dash {
  text-align: center;
  color: rgba(232, 201, 138, 0.55);
}
.search-range-table input {
  width: 100%;
  min-width: 0;
  text-align: center;
  padding: 0.42rem 0.5rem;
  border-radius: 10px;
  border-color: rgba(232, 201, 138, 0.22);
}
.one-click-card {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding: 0.95rem 1rem 1rem;
}
.one-click-card__scope {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(10.5rem, 0.8fr);
  gap: 0.75rem 1rem;
  align-items: end;
}
.one-click-card__symbol,
.one-click-card__type {
  display: grid;
  gap: 0.4rem;
  min-width: 0;
}
.one-click-card__symbol > span,
.one-click-card__type > span {
  color: #f3d9a4;
  font-size: 0.9rem;
  font-weight: 650;
}
.one-click-card__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}
.one-click-card__run {
  min-height: 2.85rem;
}
.one-click-card__hint {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
}
.one-click-card__table {
  margin-top: 0.15rem;
}
.one-click-card__fixed {
  color: rgba(226, 232, 240, 0.55);
  font-size: 0.82rem;
}
.one-click-card__save-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  padding-top: 0.35rem;
}
.search-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.7rem;
  padding: 0.15rem 0 0.35rem;
}
.search-actions__search {
  min-height: 2.85rem;
  padding: 0.7rem 1.45rem;
  border-radius: 14px;
  font-size: 1.02rem;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}
.search-actions__ghost {
  min-height: 2.85rem;
  padding: 0.7rem 1.2rem;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: #f4e6c4;
  border: 1px solid rgba(232, 201, 138, 0.45);
  background: linear-gradient(180deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  font-weight: 700;
}
.search-actions__ghost:hover:not(:disabled) {
  border-color: rgba(232, 201, 138, 0.85);
  background: linear-gradient(180deg, rgba(28, 38, 58, 0.98), rgba(8, 12, 22, 0.95));
}
.search-main label,
.filters label {
  display: block;
  margin-bottom: 0.35rem;
  color: var(--text-muted);
  font-size: 0.82rem;
}
.search-main input {
  width: 100%;
  box-sizing: border-box;
}
.heat-section {
  display: grid;
  gap: 0.85rem;
  margin-bottom: 1rem;
  animation: rise 0.85s ease both;
}
.heat-head-row {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.65rem 1.1rem;
}
.heat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.heat-head.toggle:hover h2 {
  color: #f7edd4;
}
.heat-head-main {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
}
.heat-head-icon {
  color: #e8c98a;
  filter: drop-shadow(0 0 8px rgba(212, 175, 110, 0.4));
  font-size: 1.05rem;
}
.heat-head-main h2 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #f4e6c4;
  white-space: nowrap;
  flex-shrink: 0;
}
.heat-head-main .muted {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.heat-head .chev {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  color: var(--text-dim);
  font-size: 0.82rem;
  font-weight: 600;
  flex-shrink: 0;
  white-space: nowrap;
}
.heat-head .chev-label {
  letter-spacing: 0.02em;
}
.heat-head .chev-icon {
  font-size: 0.9rem;
  line-height: 1;
}
.export-btn {
  flex-shrink: 0;
  border: 1.5px solid rgba(212, 175, 110, 0.45);
  background:
    radial-gradient(circle at top left, rgba(212, 175, 110, 0.22), transparent 60%),
    linear-gradient(135deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  color: #f4e6c4;
  border-radius: 999px;
  padding: 0.4rem 0.85rem;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.export-btn:hover:not(:disabled) {
  border-color: rgba(232, 201, 138, 0.85);
  background:
    radial-gradient(circle at top left, rgba(212, 175, 110, 0.32), transparent 60%),
    linear-gradient(135deg, rgba(22, 32, 52, 0.98), rgba(8, 12, 22, 0.95));
  box-shadow: 0 0 18px rgba(212, 175, 110, 0.28);
}
.export-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.heat-toolbar {
  padding: 0.85rem 1rem 0.95rem;
}
.heat-rows {
  display: grid;
  gap: 0.55rem;
}
.heat-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}
.heat-row--controls {
  flex-wrap: wrap;
  row-gap: 0.45rem;
}
.heat-row-label {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 0.8rem;
  min-width: 2rem;
}
.heat-dates-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.4rem;
}
.heat-dates-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
  width: fit-content;
  max-width: 100%;
  padding: 0.28rem 0.65rem;
  border-radius: 12px;
  border: 1px solid rgba(212, 175, 110, 0.22);
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.42) 0%, rgba(8, 15, 28, 0.88) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 248, 230, 0.08);
  cursor: pointer;
  text-align: left;
}
.heat-dates-toggle:hover {
  border-color: rgba(232, 201, 138, 0.45);
}
.heat-dates-current {
  color: #f4e6c4;
  font-size: 0.84rem;
  font-weight: 650;
  letter-spacing: 0.02em;
}
.heat-dates-toggle .chev {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  color: var(--text-dim);
  font-size: 0.78rem;
  font-weight: 600;
}
.heat-row--dates.is-dates-open {
  align-items: flex-start;
}
.chip-scroll {
  display: flex;
  gap: 0.35rem;
  overflow-x: auto;
  padding-bottom: 0.1rem;
  min-width: 0;
  flex: 1;
  scrollbar-width: thin;
}
.chip-scroll.heat-date-scroll.ranking-period-toggle {
  flex-wrap: nowrap;
  width: 100%;
}
.chip-scroll::-webkit-scrollbar {
  height: 4px;
}
.chip-btns {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.chip-btn,
.period-chip,
.ranking-type-chip {
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 201, 138, 0.68);
  border-radius: 999px;
  padding: 0.28rem 0.72rem;
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.chip-btn:hover,
.period-chip:hover,
.ranking-type-chip:hover {
  color: #f7edd4;
  background: rgba(212, 175, 110, 0.12);
}
.chip-btn.active,
.period-chip.active,
.ranking-type-chip.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background:
    radial-gradient(circle at top, rgba(232, 201, 138, 0.4), transparent 60%),
    linear-gradient(180deg, #e8c98a, #b08a4a);
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.28), inset 0 1px 0 rgba(255, 248, 230, 0.35);
}
.ranking-period-toggle,
.ranking-type-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 4px;
  border-radius: 14px;
  border: 1px solid rgba(212, 175, 110, 0.22);
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.42) 0%, rgba(8, 15, 28, 0.88) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 248, 230, 0.08), 0 8px 22px rgba(0, 0, 0, 0.28);
}
.ranking-type-toggle .btns {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.type-toggle {
  margin-top: 0.55rem;
}
.type-toggle .btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.type-toggle .btns button {
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 201, 138, 0.72);
  border-radius: 999px;
  padding: 0.28rem 0.75rem;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}
.type-toggle .btns button.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.filters {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.75rem;
}
.fund-block {
  border-top: 1px solid rgba(212, 175, 110, 0.14);
  padding-top: 0.7rem;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}
.step-head {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}
.step-num {
  font-family: Inter, "SF Pro Text", "PingFang TC", "Noto Sans TC", sans-serif;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #1a140c;
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
  border-radius: 999px;
  padding: 0.12rem 0.42rem;
  line-height: 1.2;
}
.fund-head.toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin: 0;
  padding: 0.15rem 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
}
.fund-head-main {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}
.fund-head-main .muted {
  font-size: 0.78rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fund-head .chev {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  color: var(--text-dim);
  font-size: 0.82rem;
  font-weight: 600;
  flex-shrink: 0;
  white-space: nowrap;
}
.fund-head .chev-label {
  letter-spacing: 0.02em;
}
.fund-head .chev-icon {
  font-size: 0.9rem;
  line-height: 1;
}
.fund-head .fund-title,
.step-head h3 {
  margin: 0;
  font-size: 0.88rem;
  font-weight: 650;
  color: #f3d9a4;
  white-space: nowrap;
}
.fund-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: flex-start;
  gap: 0.45rem 0.85rem;
  min-width: 0;
  width: 100%;
}
.fund-chip-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex: 0 0 auto;
  width: 100%;
  min-width: 0;
}
.fund-chip-row .chip-btns,
.fund-chip-row .ranking-period-toggle {
  flex: 1 1 auto;
  min-width: 0;
}
.range-field {
  display: inline-flex;
  align-items: center;
  gap: 0.32rem;
  flex: 0 0 auto;
}
.range-field label {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.84rem;
  white-space: nowrap;
}
.range-field .sep {
  color: var(--text-dim);
  font-size: 0.82rem;
  line-height: 1;
  user-select: none;
}
.range-field input {
  width: 4.25rem;
  min-width: 0;
  padding: 0.32rem 0.42rem;
  font-size: 0.86rem;
  border-radius: 6px;
  color: var(--text);
}
.range-field--exercise input {
  width: 5.85rem;
}
.range-field--ratio input {
  width: 3.6rem;
  padding: 0.32rem 0.35rem;
}
.range-field--volume input,
.range-field--turnover input,
.range-field--issuance input {
  width: 5.2rem;
}
.range-field--pct input {
  width: 4.4rem;
}
.range-field--date input {
  width: 8.1rem;
  padding: 0.3rem 0.38rem;
  font-size: 0.84rem;
}
@media (max-width: 768px) {
  .fund-grid {
    flex-direction: column;
    align-items: stretch;
    align-content: flex-start;
    gap: 0.5rem;
  }
  .fund-chip-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.35rem;
  }
  .fund-chip-row .heat-row-label {
    flex: 0 0 auto;
  }
  .fund-chip-row .chip-btns,
  .fund-chip-row .ranking-period-toggle {
    width: 100%;
    flex-wrap: wrap;
  }
  .fund-grid .range-field {
    flex: 0 0 auto;
    width: 100%;
    flex-wrap: nowrap;
  }
}
@media (max-width: 980px) {
  .fund-grid .range-field--days {
    flex: 0 0 auto;
    width: 100%;
  }
}
.ta-block {
  border-top: 1px solid rgba(212, 175, 110, 0.14);
  padding-top: 0.7rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.75rem;
}
.ta-head {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}
.ta-period-badge {
  flex-shrink: 0;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 0.12rem 0.45rem;
  border-radius: 999px;
  color: #e8c98a;
  border: 1px solid rgba(212, 175, 110, 0.4);
  background: rgba(8, 15, 28, 0.55);
}
.ta-hint {
  flex: 1 1 100%;
  margin: -0.15rem 0 0.1rem;
  font-size: 0.76rem;
}
.ta-group {
  display: flex;
  align-items: flex-start;
  gap: 0.45rem 0.7rem;
  flex: 1 1 100%;
  min-width: 0;
}
.ta-group-label {
  flex: 0 0 3.4rem;
  padding-top: 0.28rem;
  font-size: 0.74rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #c9b08a;
}
.ta-chip-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.55rem;
  flex: 1;
  min-width: 0;
}
.ta-chip-row .chip-btn {
  padding: 0.28rem 0.72rem;
  font-size: 0.82rem;
}
.ta-chip-row .chip-label-short {
  display: none;
}
.chip-clear {
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font-size: 0.78rem;
  cursor: pointer;
  padding: 0.2rem 0.35rem;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.chip-clear:hover {
  color: #e8c98a;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}
.actions .primary {
  min-height: 2.55rem;
  padding: 0.55rem 1.15rem;
  font-size: 0.95rem;
  font-weight: 650;
}
.btn-update-data {
  background: rgba(212, 175, 110, 0.12);
  color: #f4e6c4;
  border: 1px solid rgba(212, 175, 110, 0.45);
  box-shadow: none;
}
.btn-update-data:hover:not(:disabled) {
  border-color: rgba(232, 201, 138, 0.75);
  background: rgba(212, 175, 110, 0.2);
  color: #fff8e8;
}
.btn-clear-sm {
  font-size: 0.76rem;
  padding: 0.28rem 0.55rem;
  border-radius: 999px;
  color: var(--text);
  background: rgba(212, 175, 110, 0.06);
  border-color: rgba(212, 175, 110, 0.22);
  white-space: nowrap;
}
.btn-clear-sm:hover:not(:disabled) {
  color: #e8c98a;
  border-color: rgba(212, 175, 110, 0.45);
  background: rgba(212, 175, 110, 0.12);
  transform: none;
  box-shadow: none;
}
.status {
  margin: 0 0 1rem;
  min-height: 1.25rem;
  font-size: 0.9rem;
}
.app--results {
  padding-top: 0.35rem;
}
.app--results .topbar {
  margin-bottom: 0.4rem;
}
.results-page {
  display: grid;
  gap: 0.35rem;
  animation: rise 0.85s ease both;
}
.results-toolbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: grid;
  gap: 0.4rem;
  padding: 0.45rem 0.65rem;
  background: rgba(8, 12, 22, 0.94);
  backdrop-filter: blur(10px);
}
.results-toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.5rem;
  min-width: 0;
}
.results-toolbar-row--main {
  gap: 0.45rem;
}
.results-meta {
  flex: 1;
  min-width: 0;
  font-size: 0.78rem;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.results-export-btn {
  flex-shrink: 0;
  border: 1.5px solid rgba(212, 175, 110, 0.45);
  background:
    radial-gradient(circle at top left, rgba(212, 175, 110, 0.22), transparent 60%),
    linear-gradient(135deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  color: #f4e6c4;
  border-radius: 999px;
  padding: 0.3rem 0.72rem;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.results-carousel-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  border-color: rgba(232, 201, 138, 0.75);
}
.results-carousel-btn i { color: #e8c98a; font-size: 0.68rem; }
.results-export-btn--ready {
  border-color: rgba(232, 201, 138, 0.75);
}
.results-export-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.results-export-scope {
  display: flex;
  gap: 0.28rem;
  flex-shrink: 0;
}
.results-export-scope button {
  border: 1px solid rgba(148, 183, 205, 0.28);
  background: rgba(7, 11, 20, 0.45);
  color: var(--text-dim);
  border-radius: 999px;
  padding: 0.22rem 0.52rem;
  font-size: 0.72rem;
  cursor: pointer;
}
.results-export-scope button.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.overview-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem 0.75rem;
  margin-bottom: 0.65rem;
  padding: 0.55rem 0.75rem;
}
.overview-toolbar-label {
  font-size: 0.74rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #c9b08a;
  flex-shrink: 0;
}
.results-toolbar-row--search {
  gap: 0.35rem;
}
.results-search-input {
  flex: 1 1 8rem;
  min-width: 0;
  padding: 0.36rem 0.55rem;
  border-radius: 7px;
  border: 1px solid rgba(0, 212, 255, 0.22);
  background: rgba(7, 11, 20, 0.55);
  color: var(--text);
  font-size: 0.84rem;
}
.results-search-btn {
  flex-shrink: 0;
  min-width: 3.2rem;
  padding: 0.36rem 0.7rem;
  font-size: 0.82rem;
}
.results-type-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.28rem;
}
.results-type-chips button {
  border: 1px solid rgba(148, 183, 205, 0.28);
  background: rgba(7, 11, 20, 0.45);
  color: var(--text-dim);
  border-radius: 999px;
  padding: 0.22rem 0.58rem;
  font-size: 0.74rem;
  cursor: pointer;
}
.results-type-chips button.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.results-toolbar-row--sort {
  gap: 0.35rem 0.45rem;
}
.carousel-bar--mobile {
  position: relative;
}
.carousel-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem 1rem;
  padding: 0.75rem 1rem;
}
.results-sort {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.45rem;
  padding: 0;
}
.results-sort-label {
  font-size: 0.74rem;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.results-sort-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.28rem;
  flex: 1;
  min-width: 0;
}
.results-sort-chips .chip-btn {
  font-size: 0.74rem;
  padding: 0.22rem 0.52rem;
}
.sort-dir-btn {
  color: #e8c98a;
}
.carousel-bar-main {
  min-width: 0;
  flex: 1;
}
.carousel-indicator {
  font-size: 0.88rem;
  font-weight: 650;
  color: #e8c98a;
}
.carousel-current {
  margin: 0.25rem 0 0;
  font-size: 0.84rem;
  color: var(--text-muted);
  line-height: 1.35;
}
.carousel-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.carousel-btn {
  font-size: 0.78rem;
  padding: 0.32rem 0.62rem;
  border-radius: 999px;
  border: 1px solid rgba(212, 175, 110, 0.28);
  background: rgba(212, 175, 110, 0.06);
  color: var(--text);
  white-space: nowrap;
}
.carousel-btn:hover {
  border-color: rgba(232, 201, 138, 0.55);
  color: #f7edd4;
  background: rgba(212, 175, 110, 0.12);
}
.carousel-btn--play.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.carousel-btn--start {
  color: #e8c98a;
  font-weight: 650;
}
@media (max-width: 640px) {
  .home-link {
    font-size: 1.18rem;
    gap: 8px;
  }
  .home-link-site {
    letter-spacing: 0.14em;
  }
  .topbar-start {
    gap: 0.4rem;
  }
  .auth-box {
    gap: 0.35rem;
  }
  .btn-home-site {
    padding: 0.34rem 0.58rem;
    font-size: 0.76rem;
    letter-spacing: 0.04em;
  }
  .btn-home-site__full {
    display: none;
  }
  .btn-home-site__short {
    display: inline;
  }
  .auth-user {
    max-width: 6.5rem;
  }
  .auth-name {
    font-size: 0.8rem;
  }
  .btn-auth {
    padding: 0.38rem 0.62rem;
    font-size: 0.78rem;
  }
  .engine-nav {
    top: var(--qg-warrant-sticky-nav-top, 48px);
    margin-bottom: 0.75rem;
  }
  .engine-nav .nav-item {
    padding: 0.48rem 0.75rem;
    font-size: 0.82rem;
  }
  .page-title h1 {
    letter-spacing: 0.06em;
  }
  .carousel-bar {
    flex-direction: column;
    align-items: stretch;
  }
  .carousel-bar--mobile {
    position: relative;
    margin-top: 0.15rem;
    margin-bottom: 0.5rem;
  }
  .carousel-btns {
    justify-content: center;
  }
  .carousel-btn--chart,
  .carousel-btn--start {
    display: none;
  }
  .results-sort {
    flex-direction: column;
    align-items: stretch;
  }
  .results-sort-chips {
    justify-content: flex-start;
  }
  .heat-head-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.55rem;
  }
  .heat-head {
    width: 100%;
  }
  .heat-head-row > .export-btn {
    align-self: flex-end;
  }
  .heat-row--controls {
    flex-direction: column;
    align-items: stretch;
    gap: 0.5rem;
  }
  .heat-row--controls .chip-btns {
    width: 100%;
  }
  .ta-head {
    flex: 1 1 100%;
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .ta-period-badge {
    order: -1;
  }
  .ta-chip-row {
    flex: 1 1 100%;
    flex-wrap: wrap;
    overflow-x: visible;
    padding-bottom: 0;
  }
  .ta-chip-row .chip-label-full {
    display: none;
  }
  .ta-chip-row .chip-label-short {
    display: inline;
  }
  .search-card__head--toggle .search-card__muted-full {
    display: none;
  }
  .search-card__head--toggle .search-card__muted-short {
    display: none;
  }
  .search-card__head h3 {
    font-size: 0.98rem;
  }
  .search-card__head .muted {
    font-size: 0.8rem;
  }
  .search-card__head.search-card__head--toggle {
    grid-template-columns: minmax(0, 1fr) 3.75rem;
  }
  .search-card__toggle {
    min-width: 0;
    width: 100%;
  }
  .search-quick-grid {
    grid-template-columns: 1fr;
  }
  .search-chip-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.35rem;
  }
  .search-chip-label {
    flex: none;
  }
  .search-card--compact .search-range-table__head,
  .search-card--compact .search-range-table__row {
    padding: 0.34rem 0.48rem;
    grid-template-columns: minmax(4.8rem, 0.85fr) minmax(0, 1fr) 0.8rem minmax(0, 1fr);
  }
  .search-card--compact .search-range-table__head {
    grid-template-columns: minmax(4.8rem, 0.85fr) minmax(0, 1fr) minmax(0, 1fr);
    font-size: 0.72rem;
  }
  .search-range-table__head,
  .search-range-table__row {
    grid-template-columns: minmax(5.4rem, 0.9fr) minmax(0, 1fr) 0.9rem minmax(0, 1fr);
    padding-inline: 0.6rem;
  }
  .search-range-table__head {
    grid-template-columns: minmax(5.4rem, 0.9fr) minmax(0, 1fr) minmax(0, 1fr);
    font-size: 0.8rem;
  }
  .search-actions,
  .one-click-card__row,
  .one-click-card__save-row {
    flex-direction: column;
    align-items: stretch;
  }
  .one-click-card__scope {
    grid-template-columns: 1fr;
  }
  .search-actions__search,
  .search-actions__ghost,
  .one-click-card__run {
    justify-content: center;
  }
}
.back-btn {
  flex-shrink: 0;
  border: 1px solid rgba(148, 183, 205, 0.35);
  background: rgba(7, 11, 20, 0.85);
  color: var(--text-dim);
  border-radius: 7px;
  padding: 0.32rem 0.62rem;
  font-size: 0.78rem;
  cursor: pointer;
  position: relative;
  z-index: 1;
}
.back-btn:hover {
  border-color: rgba(232, 201, 138, 0.55);
  color: #e8c98a;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}
.col-main {
  display: grid;
  gap: 1rem;
}
.heat-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.65rem;
  align-items: stretch;
}
.chart-host {
  position: fixed;
  width: 0;
  height: 0;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
}
.chart-host:has(.stock-chart.is-fullscreen) {
  opacity: 1;
  pointer-events: auto;
  width: 100vw;
  height: 100vh;
  overflow: visible;
}
.warrant-stock-chart {
  width: 1px;
  height: 1px;
}
:global(body.warrant-ta-fs),
:global(html.warrant-ta-fs) {
  overflow: hidden;
}

@keyframes rise {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes brand-spin {
  to { transform: rotate(360deg); }
}
@keyframes brand-pulse {
  0%, 100% { opacity: 0.45; transform: scale(0.96); }
  50% { opacity: 1; transform: scale(1.04); }
}
@keyframes brand-shine {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}
@keyframes brand-accent-in {
  from { opacity: 0; transform: scaleX(0.35); }
  to { opacity: 1; transform: scaleX(1); }
}

@media (max-width: 980px) {
  .workspace,
  .filters {
    grid-template-columns: 1fr;
  }
  .heat-row--controls {
    gap: 0.35rem 0.55rem;
  }
}
</style>
