<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { fetchDates, fetchRankings } from '../api'
import { exportHeatToExcel } from '../utils/exportHeatExcel.js'
import { excelDownloadStatus } from '../utils/downloadExcel.js'
import {
  formatVolumeLots,
  isPutWarrant,
  normalizeWarrantExpiryFields,
  resolveVolumeLots,
  warrantTypeLabel,
} from '../utils/warrantDisplay.js'

const props = defineProps({
  selectedCode: { type: String, default: '' },
  starredCodes: { type: Array, default: () => [] },
})

const emit = defineEmits(['select', 'toggle-star', 'status'])

const board = ref('warrant')
const dates = ref([])
const selectedDate = ref('')
const market = ref('both')
const heatType = ref('')
const metric = ref('turnover')
const rows = ref([])
const loading = ref(false)
const boardLoading = ref(false)
const errorText = ref('')
const exporting = ref(false)
let reqId = 0
let boardSwitchTimer = 0

const listBusy = computed(() => loading.value || boardLoading.value)

function setBoard(next) {
  if (board.value === next) return
  board.value = next
  boardLoading.value = true
  if (boardSwitchTimer) clearTimeout(boardSwitchTimer)
  boardSwitchTimer = window.setTimeout(() => {
    boardLoading.value = false
    boardSwitchTimer = 0
  }, 450)
}

const MARKET_OPTIONS = [
  { value: 'both', label: '全市場' },
  { value: 'twse', label: '上市' },
  { value: 'tpex', label: '上櫃' },
]
const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: '認購', label: '認購' },
  { value: '認售', label: '認售' },
]
const METRIC_OPTIONS = [
  { value: 'turnover', label: '成交金額' },
  { value: 'volume', label: '成交張數' },
]

const starredSet = computed(() => new Set(
  (props.starredCodes || []).map((c) => String(c || '').toUpperCase()),
))

const metricLabel = computed(() => (metric.value === 'volume' ? '成交張數' : '成交金額'))

const displayRows = computed(() => {
  const list = rows.value
  if (board.value !== 'underlying') {
    return list.map((row, index) => ({
      ...row,
      _displayRank: index + 1,
      _kind: 'warrant',
    }))
  }
  const map = new Map()
  for (const row of list) {
    const code = String(row.underlying_code || '').trim() || '—'
    const lots = resolveVolumeLots(row.volume, row.close_price, row.turnover) || 0
    const turnover = Number(row.turnover) || 0
    const cur = map.get(code)
    if (!cur) {
      map.set(code, {
        underlying_code: code,
        underlying_name: row.underlying_name || '',
        market: row.market,
        turnover,
        volumeLots: lots,
        count: 1,
        topWarrant: row,
      })
      continue
    }
    cur.turnover += turnover
    cur.volumeLots += lots
    cur.count += 1
    const topVal = metric.value === 'volume'
      ? (resolveVolumeLots(cur.topWarrant.volume, cur.topWarrant.close_price, cur.topWarrant.turnover) || 0)
      : (Number(cur.topWarrant.turnover) || 0)
    const rowVal = metric.value === 'volume' ? lots : turnover
    if (rowVal > topVal) cur.topWarrant = row
    if (!cur.underlying_name && row.underlying_name) cur.underlying_name = row.underlying_name
  }
  const sorted = [...map.values()].sort((a, b) => (
    metric.value === 'volume' ? b.volumeLots - a.volumeLots : b.turnover - a.turnover
  ))
  return sorted.map((item, index) => ({
    ...item.topWarrant,
    _kind: 'underlying',
    _displayRank: index + 1,
    _underlyingCode: item.underlying_code,
    _underlyingName: item.underlying_name,
    _count: item.count,
    turnover: item.turnover,
    _volumeLots: item.volumeLots,
  }))
})

function heatTypeToKind(v) {
  if (v === '認購') return 'call'
  if (v === '認售') return 'put'
  return ''
}

async function loadDateList() {
  try {
    const list = await fetchDates(120, market.value)
    dates.value = list
    if (list.length && !selectedDate.value) selectedDate.value = list[0]
  } catch {
    dates.value = []
  }
}

async function loadRankings() {
  const id = ++reqId
  const kind = heatTypeToKind(heatType.value)
  loading.value = true
  errorText.value = ''
  try {
    const requestOnce = async (dateOverride) => fetchRankings({
      date: dateOverride,
      metric: metric.value,
      market: market.value,
      type: kind,
      limit: 100,
    })
    let data = await requestOnce(selectedDate.value || undefined)
    if (id === reqId && !(data.rows || []).length && selectedDate.value) {
      data = await requestOnce(undefined)
      if (data.date) selectedDate.value = data.date
    }
    if (id !== reqId) return
    if (data.date) selectedDate.value = data.date
    rows.value = (data.rows || []).map((r, i) => normalizeWarrantExpiryFields({
      ...r,
      rank: r.rank ?? i + 1,
    }))
    if (!rows.value.length) {
      errorText.value = heatType.value
        ? `沒有「${heatType.value}」成交熱度（${data.date || selectedDate.value || '—'}）`
        : `沒有成交資料（日期 ${data.date || selectedDate.value || '—'}）`
    }
  } catch (err) {
    if (id !== reqId) return
    rows.value = []
    errorText.value = err.message || '排行查詢失敗'
  } finally {
    if (id === reqId) loading.value = false
  }
}

function isStarred(row) {
  return starredSet.value.has(String(row?.warrant_code || '').toUpperCase())
}

function fmtTurnover(n) {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return '—'
  return v.toLocaleString()
}

function fmtMetric(row) {
  if (metric.value === 'volume') {
    if (row._kind === 'underlying' && row._volumeLots != null) {
      return Number(row._volumeLots) > 0 ? Number(row._volumeLots).toLocaleString() : '—'
    }
    return formatVolumeLots(row.volume, row.close_price, row.turnover)
  }
  return fmtTurnover(row.turnover)
}

function rowKey(row) {
  if (row._kind === 'underlying') return `u-${row._underlyingCode}`
  return `${row.market || ''}-${row.warrant_code}`
}

function onSelect(row) {
  emit('select', row, displayRows.value)
}

async function onExport() {
  if (!rows.value.length || exporting.value) return
  exporting.value = true
  emit('status', '請選擇儲存位置（預設桌面）…')
  try {
    const { count, method } = await exportHeatToExcel(rows.value, {
      tradeDate: selectedDate.value,
      onProgress: ({ phase, done, total }) => {
        if (phase === 'master') {
          emit('status', `熱度 Excel：補齊主檔… ${done.toLocaleString()} / ${total.toLocaleString()} 檔`)
        }
      },
    })
    emit('status', excelDownloadStatus(method, count))
  } catch (err) {
    if (err?.name === 'AbortError') emit('status', '已取消匯出')
    else emit('status', err.message || '熱度匯出失敗')
  } finally {
    exporting.value = false
  }
}

watch(market, async () => {
  selectedDate.value = ''
  await loadDateList()
  await loadRankings()
})

watch([heatType, metric], () => {
  loadRankings()
})

onMounted(async () => {
  await loadDateList()
  await loadRankings()
})

onUnmounted(() => {
  if (boardSwitchTimer) clearTimeout(boardSwitchTimer)
})
</script>

<template>
  <section class="heat-page">
    <div class="heat-card panel">
      <div class="heat-card__head">
        <div class="heat-card__title">
          <span class="heat-card__icon" aria-hidden="true"><i class="fas fa-fire"></i></span>
          <h2>當日熱度</h2>
        </div>
        <span class="heat-card__date mono">{{ selectedDate || '—' }}</span>
      </div>

      <div class="heat-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          class="heat-tab"
          :class="{ active: board === 'warrant' }"
          :aria-selected="board === 'warrant'"
          @click="setBoard('warrant')"
        >權證排行</button>
        <button
          type="button"
          role="tab"
          class="heat-tab"
          :class="{ active: board === 'underlying' }"
          :aria-selected="board === 'underlying'"
          @click="setBoard('underlying')"
        >標的排行</button>
      </div>

      <div class="heat-filters">
        <div class="heat-filter">
          <span class="heat-filter__label">日期</span>
          <label class="heat-date">
            <select v-model="selectedDate" @change="loadRankings">
              <option v-if="!dates.length" value="">—</option>
              <option v-for="d in dates" :key="d" :value="d">{{ d }}</option>
            </select>
          </label>
        </div>
        <div class="heat-filter">
          <span class="heat-filter__label">市場</span>
          <div class="heat-chips">
            <button
              v-for="item in MARKET_OPTIONS"
              :key="item.value"
              type="button"
              class="chip-btn"
              :class="{ active: market === item.value }"
              @click="market = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
        <div class="heat-filter">
          <span class="heat-filter__label">類型</span>
          <div class="heat-chips">
            <button
              v-for="item in TYPE_OPTIONS"
              :key="item.value || 'all'"
              type="button"
              class="chip-btn"
              :class="{ active: heatType === item.value }"
              @click="heatType = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
        <div class="heat-filter">
          <span class="heat-filter__label">指標</span>
          <div class="heat-chips">
            <button
              v-for="item in METRIC_OPTIONS"
              :key="item.value"
              type="button"
              class="chip-btn"
              :class="{ active: metric === item.value }"
              @click="metric = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
      </div>

      <div class="heat-summary">
        <span v-if="listBusy">載入中…</span>
        <span v-else>共 {{ displayRows.length.toLocaleString() }} 檔，依{{ metricLabel }}降冪</span>
        <button
          type="button"
          class="heat-export"
          :disabled="exporting || listBusy || !rows.length"
          @click="onExport"
        >{{ exporting ? '匯出中…' : '下載 Excel' }}</button>
      </div>

      <div v-if="listBusy" class="heat-empty muted">載入中…</div>
      <div v-else-if="!displayRows.length" class="heat-empty muted">{{ errorText || '目前沒有成交熱度資料' }}</div>
      <div v-else class="heat-table">
        <div class="heat-table__head">
          <span>排名</span>
          <span>{{ board === 'underlying' ? '標的代號 / 名稱' : '代號 / 名稱' }}</span>
          <span>{{ metricLabel }} ↓</span>
        </div>
        <button
          v-for="row in displayRows"
          :key="rowKey(row)"
          type="button"
          class="heat-row"
          :class="{ 'is-selected': selectedCode === row.warrant_code }"
          @click="onSelect(row)"
        >
          <span class="heat-row__star" @click.stop="emit('toggle-star', row)">{{ isStarred(row) ? '★' : '☆' }}</span>
          <span class="heat-row__rank">{{ row._displayRank }}</span>
          <span class="heat-row__main">
            <span class="heat-row__code-line">
              <strong class="mono">{{ row._kind === 'underlying' ? row._underlyingCode : row.warrant_code }}</strong>
              <span
                v-if="row._kind === 'warrant' && warrantTypeLabel(row)"
                class="tag"
                :class="isPutWarrant(row) ? 'put' : 'call'"
              >{{ warrantTypeLabel(row) }}</span>
              <span v-else-if="row._kind === 'underlying'" class="tag count">{{ row._count }} 檔</span>
            </span>
            <span class="heat-row__name">
              {{ row._kind === 'underlying' ? (row._underlyingName || '—') : (row.warrant_name || '—') }}
            </span>
          </span>
          <span class="heat-row__metric mono">{{ fmtMetric(row) }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.heat-page { margin-bottom: 1rem; }
.heat-card {
  padding: 1.05rem 1.15rem 1.2rem;
  border-radius: 22px;
  border: 1px solid rgba(232, 201, 138, 0.34);
  background:
    radial-gradient(circle at top left, rgba(232, 201, 138, 0.14), transparent 30%),
    linear-gradient(180deg, #141d32 0%, #0a1222 55%, #070d18 100%);
  box-shadow:
    0 20px 44px rgba(0, 0, 0, 0.28),
    inset 0 1px 0 rgba(255, 248, 230, 0.1);
}
.heat-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.heat-card__title {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}
.heat-card__icon {
  color: #f0d7a0;
  font-size: 1.15rem;
  filter: drop-shadow(0 0 8px rgba(232, 201, 138, 0.4));
}
.heat-card h2 {
  margin: 0;
  font-size: 1.28rem;
  color: #f6e7c4;
  letter-spacing: 0.08em;
  font-weight: 800;
}
.heat-card__date {
  color: rgba(247, 237, 212, 0.72);
  font-size: 0.95rem;
}
.heat-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.7rem;
  margin-bottom: 1.05rem;
}
.heat-tab {
  height: 2.7rem;
  border-radius: 12px;
  border: 1px solid rgba(232, 201, 138, 0.22);
  background: linear-gradient(180deg, rgba(22, 32, 52, 0.92), rgba(10, 16, 30, 0.96));
  color: rgba(232, 201, 138, 0.72);
  font-size: 1rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  cursor: pointer;
}
.heat-tab.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.95);
  background: linear-gradient(180deg, #f0d7a0, #c49a52);
  box-shadow: 0 8px 18px rgba(212, 175, 110, 0.28);
}
.heat-filters {
  display: grid;
  gap: 0.72rem;
  margin-bottom: 0.95rem;
}
.heat-filter {
  display: grid;
  grid-template-columns: 3rem minmax(0, 1fr);
  align-items: center;
  gap: 0.7rem;
}
.heat-filter__label {
  color: rgba(247, 237, 212, 0.78);
  font-size: 0.92rem;
}
.heat-date {
  display: inline-flex;
  align-items: center;
  max-width: 12.5rem;
  border-radius: 999px;
  border: 1px solid rgba(232, 201, 138, 0.95);
  background: linear-gradient(180deg, #f0d7a0, #c49a52);
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.22);
}
.heat-date select {
  appearance: none;
  width: 100%;
  padding: 0.38rem 2rem 0.38rem 0.9rem;
  border: 0;
  border-radius: 999px;
  color: #1a140c;
  font-weight: 800;
  font-size: 0.95rem;
  background: transparent
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath fill='%231a140c' d='M1 1l5 5 5-5'/%3E%3C/svg%3E")
    no-repeat right 0.85rem center;
  cursor: pointer;
}
.heat-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.chip-btn {
  min-height: 2rem;
  padding: 0.28rem 0.92rem;
  border-radius: 999px;
  border: 1px solid rgba(232, 201, 138, 0.28);
  background: linear-gradient(180deg, rgba(22, 32, 52, 0.9), rgba(8, 14, 26, 0.96));
  color: rgba(232, 201, 138, 0.78);
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
}
.chip-btn.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.95);
  background: linear-gradient(180deg, #f0d7a0, #c49a52);
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.28);
}
.heat-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.85rem 0 0.75rem;
  border-top: 1px solid rgba(232, 201, 138, 0.16);
  color: rgba(247, 237, 212, 0.78);
  font-size: 0.92rem;
}
.heat-export {
  border: 0;
  background: transparent;
  color: rgba(232, 201, 138, 0.78);
  font-size: 0.84rem;
  font-weight: 700;
  cursor: pointer;
  padding: 0;
}
.heat-export:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.heat-empty {
  padding: 1.4rem 0.4rem;
  text-align: center;
}
.heat-table { min-width: 0; }
.heat-table__head {
  display: grid;
  grid-template-columns: 5.4rem minmax(0, 1fr) 8.2rem;
  gap: 0.6rem;
  padding: 0.55rem 0.2rem 0.7rem 2.15rem;
  color: rgba(247, 237, 212, 0.62);
  font-size: 0.88rem;
  white-space: nowrap;
  border-bottom: 1px solid rgba(232, 201, 138, 0.12);
}
.heat-table__head span:last-child {
  text-align: right;
  color: #e8c98a;
}
.heat-row {
  width: 100%;
  display: grid;
  grid-template-columns: 1.5rem 3.4rem minmax(0, 1fr) 8.2rem;
  align-items: center;
  gap: 0.45rem;
  padding: 0.82rem 0.2rem;
  border: 0;
  border-bottom: 1px solid rgba(232, 201, 138, 0.08);
  background: transparent;
  color: inherit;
  text-align: left;
  border-radius: 0;
  cursor: pointer;
}
.heat-row:hover,
.heat-row.is-selected {
  background: rgba(232, 201, 138, 0.06);
}
.heat-row__star {
  color: rgba(232, 201, 138, 0.55);
  font-size: 1.12rem;
  line-height: 1;
}
.heat-row__rank {
  color: #f7edd4;
  font-size: 1.18rem;
  font-weight: 700;
}
.heat-row__main {
  min-width: 0;
  display: grid;
  gap: 0.12rem;
}
.heat-row__code-line {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}
.heat-row__code-line strong {
  color: #f7edd4;
  font-size: 1.02rem;
  flex-shrink: 0;
}
.heat-row__name {
  min-width: 0;
  color: rgba(247, 237, 212, 0.62);
  font-size: 0.86rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag {
  display: inline-flex;
  align-items: center;
  padding: 0.04rem 0.32rem;
  border-radius: 4px;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.04em;
}
.tag.call {
  color: #f87171;
  background: rgba(248, 113, 113, 0.12);
}
.tag.put {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.12);
}
.tag.count {
  color: #e8c98a;
  background: rgba(232, 201, 138, 0.12);
}
.heat-row__metric {
  text-align: right;
  color: rgba(247, 237, 212, 0.7);
  font-size: 1.02rem;
}
@media (max-width: 720px) {
  .heat-card { padding: 0.9rem 0.8rem 1rem; }
  .heat-filter { grid-template-columns: 2.6rem minmax(0, 1fr); }
  .heat-table__head {
    grid-template-columns: 3.6rem minmax(0, 1fr) 6.6rem;
    padding-left: 1.9rem;
    font-size: 0.78rem;
  }
  .heat-row { grid-template-columns: 1.3rem 2.4rem minmax(0, 1fr) 6.4rem; }
  .heat-row__metric { font-size: 0.92rem; }
}
</style>
