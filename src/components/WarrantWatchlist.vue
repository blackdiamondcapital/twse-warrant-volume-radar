<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { fetchMasterDetail, fetchMasterSearch } from '../api'
import { warrantTypeLabel, isPutWarrant } from '../utils/warrantDisplay.js'
import { getWatchlistLimitsForUser } from '../utils/planAccess.js'
import { toggleWarrantWatchlist } from '../utils/warrantWatchlist.js'

const props = defineProps({
  user: { type: Object, default: null },
  codes: { type: Array, default: () => [] },
  selectedCode: { type: String, default: '' },
})

const emit = defineEmits(['select', 'changed'])

const query = ref('')
const loading = ref(false)
const loadDone = ref(0)
const loadTotal = ref(0)
const adding = ref(false)
const errorText = ref('')
const rows = ref([])

/** Avoid hammering master search when falling back to per-code lookup. */
const LOOKUP_CONCURRENCY = 6
let loadRequestId = 0

const limits = computed(() => getWatchlistLimitsForUser(props.user))
const countLabel = computed(() => `${props.codes.length} / ${limits.value.maxPerGroup} 檔`)
const loadingLabel = computed(() => {
  if (!loadTotal.value) return '載入自選股…'
  if (loadDone.value <= 0) return `載入自選股…（${loadTotal.value} 檔）`
  return `載入自選股… ${Math.min(loadDone.value, loadTotal.value)} / ${loadTotal.value}`
})

function sortNum(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function fmt(n, digits = 2) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: digits })
}

function fmtSigned(n, digits = 2) {
  const v = sortNum(n)
  if (v == null) return '—'
  const abs = fmt(Math.abs(v), digits)
  if (v > 0) return `+${abs}`
  if (v < 0) return `-${abs}`
  return abs
}

function fmtSignedPct(n) {
  const v = sortNum(n)
  if (v == null) return '—'
  const abs = fmt(Math.abs(v), 2)
  if (v > 0) return `+${abs}%`
  if (v < 0) return `-${abs}%`
  return `${abs}%`
}

function changeToneClass(n) {
  const v = sortNum(n)
  if (v == null || v === 0) return ''
  return v > 0 ? 'ch-up' : 'ch-down'
}

function sortByWatchlistOrder(list, codes) {
  const order = new Map(codes.map((c, i) => [c.toUpperCase(), i]))
  return [...list].sort(
    (a, b) =>
      (order.get(String(a.warrant_code).toUpperCase()) ?? 0)
      - (order.get(String(b.warrant_code).toUpperCase()) ?? 0),
  )
}

function masterList(data) {
  // portal/master uses `data`; some sibling endpoints use `rows`
  if (Array.isArray(data?.data)) return data.data
  if (Array.isArray(data?.rows)) return data.rows
  return []
}

function dedupeByWarrantCode(list) {
  const seen = new Set()
  const out = []
  for (const row of list || []) {
    const code = String(row?.warrant_code || '').toUpperCase()
    if (!code || seen.has(code)) continue
    seen.add(code)
    out.push(row)
  }
  return out
}

function placeholderRow(code) {
  return {
    market: '',
    warrant_code: code,
    warrant_name: '（主檔暫無資料）',
    warrant_type: '',
    underlying_code: '',
    underlying_name: '',
    close_price: null,
    price_change: null,
    change_pct: null,
    _placeholder: true,
  }
}

function detailToWatchlistRow(detail, code) {
  const row = detail?.data && typeof detail.data === 'object' ? detail.data : detail
  if (!row || typeof row !== 'object') return null
  const warrantCode = String(row.warrant_code || code || '').trim()
  if (!warrantCode) return null
  const close = row.close_price ?? row.latest_close_price ?? null
  const change = row.price_change ?? row.latest_price_change ?? null
  let changePct = row.change_pct
  if (changePct == null && close != null && change != null) {
    const prev = Number(close) - Number(change)
    if (Number.isFinite(prev) && prev !== 0) changePct = (Number(change) / prev) * 100
  }
  return {
    market: row.market || '',
    warrant_code: warrantCode,
    warrant_name: row.warrant_name || '',
    warrant_type: row.warrant_type || '',
    warrant_category: row.warrant_category || '',
    underlying_code: row.underlying_code || '',
    underlying_name: row.underlying_name || '',
    expiry_date: row.expiry_date || null,
    days_to_expiry: row.days_to_expiry ?? null,
    close_price: close,
    latest_trade_date: row.latest_trade_date || null,
    turnover: row.turnover ?? row.latest_turnover ?? null,
    volume: row.volume ?? row.latest_volume ?? null,
    price_change: change,
    change_pct: changePct,
  }
}

/**
 * Prefer one batch request (`codes=`). If the API ignores `codes` and returns
 * unrelated market rows, return null so caller can fall back.
 *
 * Avoid sort=volume: that forces a full-market price window join and was the
 * main reason 「載入自選股」felt so slow with N sequential calls.
 */
async function fetchWatchlistBatch(codes) {
  const data = await fetchMasterSearch({
    codes: codes.join(','),
    page: 1,
    // both markets may return two rows per code; keep headroom without a heavy join
    pageSize: Math.min(200, Math.max(codes.length * 2, 10)),
    sort: 'code',
    sortDir: 'asc',
    excludeExpired: 0,
  })
  const list = masterList(data)
  const wanted = new Set(codes.map((c) => c.toUpperCase()))
  const matched = []
  let foreign = 0
  for (const row of list) {
    const code = String(row?.warrant_code || '').toUpperCase()
    if (!code) continue
    if (wanted.has(code)) matched.push(row)
    else foreign += 1
  }
  // Backend ignored codes → page of unrelated warrants (never trust partial luck)
  if (foreign > 0) return null
  return dedupeByWarrantCode(matched)
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const idx = next
      next += 1
      results[idx] = await worker(items[idx], idx)
    }
  }
  const n = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(Array.from({ length: n }, () => run()))
  return results
}

async function lookupOneCode(code) {
  // Detail API does not exclude expired masters — important for 自選股.
  try {
    const detail = await fetchMasterDetail(code)
    const row = detailToWatchlistRow(detail, code)
    if (row) return row
  } catch {
    /* try search below */
  }
  try {
    const data = await fetchMasterSearch({
      q: code,
      page: 1,
      pageSize: 8,
      sort: 'code',
      sortDir: 'asc',
      excludeExpired: 0,
    })
    const list = masterList(data)
    return list.find(
      (row) => String(row.warrant_code || '').toUpperCase() === code.toUpperCase(),
    ) || null
  } catch {
    return null
  }
}

async function fillMissingCodes(codes, haveRows, requestId, { progressive = false } = {}) {
  const have = new Set(haveRows.map((r) => String(r.warrant_code || '').toUpperCase()))
  const missing = codes.filter((c) => !have.has(c.toUpperCase()))
  if (!missing.length) return { rows: haveRows, missing: [] }

  const progressiveList = progressive ? [...haveRows] : null
  const result = await mapPool(missing, LOOKUP_CONCURRENCY, async (code) => {
    if (requestId !== loadRequestId) return { code, row: null }
    try {
      const row = await lookupOneCode(code)
      if (requestId !== loadRequestId) return { code, row: null }
      if (row && progressiveList) {
        progressiveList.push(row)
        rows.value = sortByWatchlistOrder(dedupeByWarrantCode(progressiveList), codes)
      }
      return { code, row }
    } catch {
      return { code, row: null }
    } finally {
      if (requestId === loadRequestId) loadDone.value += 1
    }
  })
  if (requestId !== loadRequestId) return { rows: haveRows, missing }

  const ok = [...haveRows]
  const stillMissing = []
  for (const item of result) {
    if (item?.row) ok.push(item.row)
    else if (item?.code) stillMissing.push(item.code)
  }
  return { rows: dedupeByWarrantCode(ok), missing: stillMissing }
}

async function loadRows() {
  const codes = (props.codes || []).map((c) => String(c).trim()).filter(Boolean)
  const requestId = ++loadRequestId
  if (!codes.length) {
    rows.value = []
    errorText.value = ''
    loading.value = false
    loadDone.value = 0
    loadTotal.value = 0
    return
  }

  loading.value = true
  loadDone.value = 0
  loadTotal.value = codes.length
  errorText.value = ''

  try {
    let found = null
    try {
      found = await fetchWatchlistBatch(codes)
    } catch {
      found = null
    }
    if (requestId !== loadRequestId) return

    let merged = []
    let missing = []

    if (found != null) {
      // Batch trusted (no foreign rows). Still look up any missing codes —
      // empty array is truthy in JS and previously skipped fallback entirely.
      merged = sortByWatchlistOrder(found, codes)
      rows.value = merged
      const have = new Set(merged.map((r) => String(r.warrant_code || '').toUpperCase()))
      missing = codes.filter((c) => !have.has(c.toUpperCase()))
      loadDone.value = Math.max(0, codes.length - missing.length)
      if (missing.length) {
        const filled = await fillMissingCodes(codes, merged, requestId, { progressive: true })
        if (requestId !== loadRequestId) return
        merged = filled.rows
        missing = filled.missing
      } else {
        loadDone.value = codes.length
      }
    } else {
      loadDone.value = 0
      const filled = await fillMissingCodes(codes, [], requestId, { progressive: true })
      if (requestId !== loadRequestId) return
      merged = filled.rows
      missing = filled.missing
    }

    // Keep a visible placeholder for still-missing codes so 「選兩檔」不會只剩一列
    if (missing.length) {
      const have = new Set(merged.map((r) => String(r.warrant_code || '').toUpperCase()))
      for (const code of codes) {
        if (!have.has(code.toUpperCase())) merged.push(placeholderRow(code))
      }
      errorText.value = `有 ${missing.length} 檔暫找不到主檔：${missing.slice(0, 6).join('、')}`
    }

    rows.value = sortByWatchlistOrder(dedupeByWarrantCode(merged), codes)
  } catch (err) {
    if (requestId !== loadRequestId) return
    errorText.value = err.message || '載入自選股失敗'
  } finally {
    if (requestId === loadRequestId) loading.value = false
  }
}

async function addFromQuery() {
  const q = query.value.trim()
  if (!q) return
  adding.value = true
  errorText.value = ''
  try {
    const data = await fetchMasterSearch({
      q,
      page: 1,
      pageSize: 12,
      sort: 'code',
      sortDir: 'asc',
    })
    const list = masterList(data)
    const upper = q.toUpperCase()
    const exact = list.find((row) => String(row.warrant_code || '').toUpperCase() === upper)
      || list.find((row) => String(row.underlying_code || '') === q)
      || list[0]
    if (!exact?.warrant_code) {
      errorText.value = '找不到這檔權證'
      return
    }
    const res = toggleWarrantWatchlist(props.user, exact.warrant_code, limits.value.maxPerGroup)
    if (!res.ok) {
      errorText.value = res.error || '加入失敗'
      return
    }
    if (!res.added) {
      errorText.value = '這檔已在自選股'
      return
    }
    query.value = ''
    emit('changed', res.codes)
  } catch (err) {
    errorText.value = err.message || '加入失敗'
  } finally {
    adding.value = false
  }
}

function removeCode(code) {
  const res = toggleWarrantWatchlist(props.user, code, limits.value.maxPerGroup)
  emit('changed', res.codes)
}

watch(() => props.codes.join(','), () => {
  loadRows()
})

onMounted(loadRows)
</script>

<template>
  <section class="wl-section">
    <div class="wl-head panel">
      <div class="wl-title">
        <i class="fas fa-star" aria-hidden="true"></i>
        <h2>自選股</h2>
        <span class="muted">權證引擎 · {{ countLabel }}</span>
      </div>
      <form class="wl-add" @submit.prevent="addFromQuery">
        <input
          v-model="query"
          type="search"
          placeholder="權證代號或標的（703349、2330）"
          autocomplete="off"
        />
        <button type="submit" class="primary" :disabled="adding || !query.trim()">
          {{ adding ? '加入中…' : '加入' }}
        </button>
      </form>
    </div>
    <p v-if="errorText" class="wl-msg muted">{{ errorText }}</p>
    <div class="wl-body panel">
      <div v-if="loading && !rows.length" class="empty muted">{{ loadingLabel }}</div>
      <div v-else-if="!codes.length" class="empty muted">尚未加入權證。從熱度／總覽點星號，或在上方輸入代號。</div>
      <div v-else-if="!rows.length" class="empty muted">自選股主檔載入中或暫時找不到資料。</div>
      <div v-else class="table-wrap">
        <p v-if="loading" class="wl-progress muted">{{ loadingLabel }}</p>
        <table class="data">
          <thead>
            <tr>
              <th></th>
              <th>代號</th>
              <th>名稱</th>
              <th>標的</th>
              <th class="num">收盤</th>
              <th class="num">漲跌</th>
              <th class="num">漲跌幅</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="`${row.market || 'na'}-${row.warrant_code}`"
              :class="{ selected: selectedCode === row.warrant_code, placeholder: row._placeholder }"
              @click="!row._placeholder && emit('select', row, rows.filter((r) => !r._placeholder))"
            >
              <td class="star-cell">
                <button type="button" class="star-btn is-on" title="移出自選" @click.stop="removeCode(row.warrant_code)">★</button>
              </td>
              <td class="mono">{{ row.warrant_code }}</td>
              <td>{{ row.warrant_name }}</td>
              <td>
                <span v-if="row.underlying_code" class="mono">{{ row.underlying_code }}</span>
                <span
                  v-if="warrantTypeLabel(row)"
                  class="tag"
                  :class="isPutWarrant(row) ? 'put' : 'call'"
                >{{ warrantTypeLabel(row) }}</span>
              </td>
              <td class="num mono">{{ fmt(row.close_price, 2) }}</td>
              <td class="num mono" :class="changeToneClass(row.price_change)">{{ fmtSigned(row.price_change, 2) }}</td>
              <td class="num mono" :class="changeToneClass(row.change_pct)">{{ fmtSignedPct(row.change_pct) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wl-section { display: grid; gap: 0.75rem; margin-bottom: 1rem; }
.wl-head, .wl-body { padding: 0.85rem 1rem; }
.wl-title {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}
.wl-title i { color: #e8c98a; }
.wl-title h2 {
  margin: 0;
  font-size: 1.05rem;
  color: #f4e6c4;
}
.wl-add {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.wl-add input { flex: 1; min-width: 12rem; }
.wl-msg { margin: 0; font-size: 0.82rem; }
.wl-progress { margin: 0 0 0.65rem; font-size: 0.82rem; }
.empty { padding: 1.6rem 0.5rem; text-align: center; }
.star-cell { width: 2.2rem; }
.star-btn {
  border: 0;
  background: transparent;
  color: #e8c98a;
  font-size: 1.05rem;
  padding: 0.1rem 0.2rem;
  cursor: pointer;
}
.ch-up { color: #f87171; font-weight: 650; }
.ch-down { color: #4ade80; font-weight: 650; }
.tag { margin-left: 0.35rem; }
tr.placeholder {
  opacity: 0.72;
  cursor: default;
}
tr.placeholder td {
  color: #9aa7b5;
}
</style>
