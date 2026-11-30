<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  fetchDates,
  fetchRankings,
  fetchUnderlyingRankings,
  fetchUnderlyingWarrants,
} from '../api'
import { exportHeatToExcel } from '../utils/exportHeatExcel.js'
import { excelDownloadStatus } from '../utils/downloadExcel.js'
import {
  formatVolumeLots,
  isPutWarrant,
  normalizeWarrantExpiryFields,
  warrantTypeLabel,
} from '../utils/warrantDisplay.js'

const props = defineProps({
  selectedCode: { type: String, default: '' },
  starredCodes: { type: Array, default: () => [] },
})

const emit = defineEmits(['select', 'toggle-star', 'status', 'start-carousel', 'list-change'])

const board = ref('warrant')
const dates = ref([])
const selectedDate = ref('')
const market = ref('both')
const heatType = ref('')
const metric = ref('turnover')
const warrantRows = ref([])
const underlyingRows = ref([])
const loading = ref(false)
const boardLoading = ref(false)
const errorText = ref('')
const exporting = ref(false)
const expandedCode = ref('')
const childRows = ref([])
const childLoading = ref(false)
const childError = ref('')
let reqId = 0
let childReqId = 0
let boardSwitchTimer = 0

const listBusy = computed(() => loading.value || boardLoading.value)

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
  if (board.value === 'underlying') {
    return (underlyingRows.value || []).map((row, index) => ({
      ...row,
      _kind: 'underlying',
      _displayRank: row.rank ?? index + 1,
      _underlyingCode: row.underlying_code,
      _underlyingName: row.underlying_name,
      warrant_code: row.top_warrant_code || row.warrant_code || '',
      warrant_name: row.top_warrant_name || row.warrant_name || '',
    }))
  }
  return (warrantRows.value || []).map((row, index) => ({
    ...row,
    _kind: 'warrant',
    _displayRank: row.rank ?? index + 1,
  }))
})

const carouselRows = computed(() => {
  if (board.value !== 'underlying') return displayRows.value
  // 輪播以展開中的權證為主；未展開時用各標的代表權證（若有）
  if (expandedCode.value && childRows.value.length) {
    return childRows.value.map((row, index) => ({
      ...row,
      _kind: 'warrant',
      _displayRank: row.rank ?? index + 1,
    }))
  }
  return displayRows.value
    .filter((row) => row.warrant_code)
    .map((row) => ({ ...row, _kind: 'warrant' }))
})

function heatTypeToKind(v) {
  if (v === '認購') return 'call'
  if (v === '認售') return 'put'
  return ''
}

function setBoard(next) {
  if (board.value === next) return
  board.value = next
  expandedCode.value = ''
  childRows.value = []
  childError.value = ''
  boardLoading.value = true
  if (boardSwitchTimer) clearTimeout(boardSwitchTimer)
  boardSwitchTimer = window.setTimeout(() => {
    boardLoading.value = false
    boardSwitchTimer = 0
  }, 450)
  void loadBoardData()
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

async function loadWarrantRankings() {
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
    warrantRows.value = (data.rows || []).map((r, i) => normalizeWarrantExpiryFields({
      ...r,
      rank: r.rank ?? i + 1,
    }))
    if (!warrantRows.value.length) {
      errorText.value = heatType.value
        ? `沒有「${heatType.value}」成交熱度（${data.date || selectedDate.value || '—'}）`
        : `沒有成交資料（日期 ${data.date || selectedDate.value || '—'}）`
    }
  } catch (err) {
    if (id !== reqId) return
    warrantRows.value = []
    errorText.value = err.message || '排行查詢失敗'
  } finally {
    if (id === reqId) loading.value = false
  }
}

async function loadUnderlyingRankings() {
  const id = ++reqId
  const kind = heatTypeToKind(heatType.value)
  loading.value = true
  errorText.value = ''
  try {
    const requestOnce = async (dateOverride) => fetchUnderlyingRankings({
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
    underlyingRows.value = (data.rows || []).map((r, i) => ({
      ...r,
      rank: r.rank ?? i + 1,
    }))
    if (!underlyingRows.value.length) {
      errorText.value = heatType.value
        ? `沒有「${heatType.value}」標的熱度（${data.date || selectedDate.value || '—'}）`
        : `沒有標的成交資料（日期 ${data.date || selectedDate.value || '—'}）`
    }
  } catch (err) {
    if (id !== reqId) return
    underlyingRows.value = []
    errorText.value = err.message || '標的排行查詢失敗'
  } finally {
    if (id === reqId) loading.value = false
  }
}

async function loadBoardData() {
  if (board.value === 'underlying') await loadUnderlyingRankings()
  else await loadWarrantRankings()
}

function isStarred(row) {
  return starredSet.value.has(String(row?.warrant_code || '').toUpperCase())
}

function fmtTurnover(n) {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return '—'
  return v.toLocaleString()
}

function fmtLots(n) {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return '—'
  return Math.round(v).toLocaleString()
}

function fmtRatio(row) {
  if (row?.call_put_ratio) return row.call_put_ratio
  const call = Number(row?.call_ratio)
  const put = Number(row?.put_ratio)
  if (!Number.isFinite(call) || !Number.isFinite(put)) return '—'
  return `${Math.round(call * 100)}:${Math.round(put * 100)}`
}

function fmtWarrantMetric(row) {
  if (metric.value === 'volume') {
    if (row.volume != null && Number.isFinite(Number(row.volume)) && !row.close_price) {
      return fmtLots(row.volume)
    }
    return formatVolumeLots(row.volume, row.close_price, row.turnover)
  }
  return fmtTurnover(row.turnover)
}

function rowKey(row) {
  if (row._kind === 'underlying') return `u-${row._underlyingCode || row.underlying_code}`
  return `${row.market || ''}-${row.warrant_code}`
}

function isRowSelected(row) {
  const code = String(props.selectedCode || '').trim().toUpperCase()
  if (!code) return false
  if (row._kind === 'underlying') {
    return String(row.warrant_code || '').toUpperCase() === code
      || String(row._underlyingCode || row.underlying_code || '').toUpperCase() === code
  }
  return String(row.warrant_code || '').toUpperCase() === code
}

function onSelectWarrant(row, list = displayRows.value) {
  emit('select', row, list)
}

function onStartCarousel() {
  if (listBusy.value || carouselRows.value.length < 2) return
  emit('start-carousel', carouselRows.value)
}

async function toggleExpand(row) {
  const code = String(row._underlyingCode || row.underlying_code || '').trim()
  if (!code) return
  if (expandedCode.value === code) {
    expandedCode.value = ''
    childRows.value = []
    childError.value = ''
    return
  }
  expandedCode.value = code
  childRows.value = []
  childError.value = ''
  const id = ++childReqId
  childLoading.value = true
  try {
    const data = await fetchUnderlyingWarrants({
      underlyingCode: code,
      date: selectedDate.value || undefined,
      metric: metric.value,
      market: market.value,
      type: heatTypeToKind(heatType.value),
      limit: 200,
    })
    if (id !== childReqId) return
    if (data.date && !selectedDate.value) selectedDate.value = data.date
    childRows.value = (data.rows || []).map((r, i) => normalizeWarrantExpiryFields({
      ...r,
      rank: r.rank ?? i + 1,
      _kind: 'warrant',
    }))
    if (!childRows.value.length) childError.value = '此標的當日沒有權證成交'
  } catch (err) {
    if (id !== childReqId) return
    childRows.value = []
    childError.value = err.message || '載入標的權證失敗'
  } finally {
    if (id === childReqId) childLoading.value = false
  }
}

async function onExport() {
  if (!warrantRows.value.length || exporting.value) return
  exporting.value = true
  emit('status', '請選擇儲存位置（預設桌面）…')
  try {
    const { count, method } = await exportHeatToExcel(warrantRows.value, {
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

watch([displayRows, board, listBusy], ([list, nextBoard, busy]) => {
  if (busy) return
  emit('list-change', board.value === 'underlying' ? carouselRows.value : list, nextBoard)
})

watch(market, async () => {
  selectedDate.value = ''
  expandedCode.value = ''
  childRows.value = []
  await loadDateList()
  await loadBoardData()
})

watch([heatType, metric], () => {
  expandedCode.value = ''
  childRows.value = []
  loadBoardData()
})

onMounted(async () => {
  await loadDateList()
  await loadBoardData()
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
            <select v-model="selectedDate" @change="loadBoardData">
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
        <span v-if="listBusy" class="heat-summary__text">載入中…</span>
        <span v-else class="heat-summary__text">
          共 {{ displayRows.length.toLocaleString() }} {{ board === 'underlying' ? '檔標的' : '檔' }}，依{{ metricLabel }}降冪
          <template v-if="board === 'underlying'"><span class="heat-summary__note">（當日全量加總）</span></template>
        </span>
        <div class="heat-summary__actions">
          <button
            type="button"
            class="heat-carousel-start"
            :disabled="listBusy || carouselRows.length < 2"
            @click="onStartCarousel"
          >開始輪播</button>
          <button
            v-if="board === 'warrant'"
            type="button"
            class="heat-export"
            :disabled="exporting || listBusy || !warrantRows.length"
            @click="onExport"
          >{{ exporting ? '匯出中…' : '下載 Excel' }}</button>
        </div>
      </div>

      <div v-if="listBusy" class="heat-empty muted">載入中…</div>
      <div v-else-if="!displayRows.length" class="heat-empty muted">{{ errorText || '目前沒有成交熱度資料' }}</div>

      <!-- 權證排行 -->
      <div v-else-if="board === 'warrant'" class="heat-table">
        <div class="heat-table__head">
          <span>排名</span>
          <span>代號 / 名稱</span>
          <span>{{ metricLabel }} ↓</span>
        </div>
        <button
          v-for="row in displayRows"
          :key="rowKey(row)"
          type="button"
          class="heat-row"
          :class="{ 'is-selected': isRowSelected(row) }"
          @click="onSelectWarrant(row)"
        >
          <span class="heat-row__star" @click.stop="emit('toggle-star', row)">{{ isStarred(row) ? '★' : '☆' }}</span>
          <span class="heat-row__rank">{{ row._displayRank }}</span>
          <span class="heat-row__main">
            <span class="heat-row__code-line">
              <strong class="mono">{{ row.warrant_code }}</strong>
              <span
                v-if="warrantTypeLabel(row)"
                class="tag"
                :class="isPutWarrant(row) ? 'put' : 'call'"
              >{{ warrantTypeLabel(row) }}</span>
            </span>
            <span class="heat-row__name">{{ row.warrant_name || '—' }}</span>
          </span>
          <span class="heat-row__metric mono">{{ fmtWarrantMetric(row) }}</span>
        </button>
      </div>

      <!-- 標的排行 -->
      <div v-else class="heat-under">
        <div class="heat-under__head">
          <span class="col-rank">排名</span>
          <span class="col-code">標的代號</span>
          <span class="col-name">標的名稱</span>
          <span class="col-num">認購金額</span>
          <span class="col-num">認售金額</span>
          <span class="col-num">總金額</span>
          <span class="col-num">總張數</span>
          <span class="col-ratio">購／售比</span>
        </div>

        <div
          v-for="row in displayRows"
          :key="rowKey(row)"
          class="heat-under__block"
          :class="{ 'is-open': expandedCode === row._underlyingCode }"
        >
          <button
            type="button"
            class="heat-under__row"
            :class="{ 'is-selected': isRowSelected(row), 'is-open': expandedCode === row._underlyingCode }"
            @click="toggleExpand(row)"
          >
            <span class="col-rank">{{ row._displayRank }}</span>
            <span class="col-code mono">{{ row._underlyingCode }}</span>
            <span class="col-name">
              <span class="heat-under__name">{{ row._underlyingName || '—' }}</span>
              <span class="heat-under__meta">{{ row.warrant_count || 0 }} 檔</span>
              <i
                class="fas heat-under__chev"
                :class="expandedCode === row._underlyingCode ? 'fa-chevron-up' : 'fa-chevron-down'"
                aria-hidden="true"
              ></i>
            </span>
            <span class="col-num col-call mono">{{ fmtTurnover(row.call_turnover) }}</span>
            <span class="col-num col-put mono">{{ fmtTurnover(row.put_turnover) }}</span>
            <span class="col-num col-total mono em">{{ fmtTurnover(row.turnover) }}</span>
            <span class="col-num col-lots mono">{{ fmtLots(row.volume) }}</span>
            <span class="col-ratio mono">{{ fmtRatio(row) }}</span>
            <span class="heat-under__stats" aria-hidden="false">
              <span class="heat-under__stat heat-under__stat--em">
                <span class="heat-under__stat-lbl">總額</span>
                <span class="heat-under__stat-val mono">{{ fmtTurnover(row.turnover) }}</span>
              </span>
              <span class="heat-under__stat">
                <span class="heat-under__stat-lbl">購／售</span>
                <span class="heat-under__stat-val mono">{{ fmtRatio(row) }}</span>
              </span>
              <span class="heat-under__stat heat-under__stat--call">
                <span class="heat-under__stat-lbl">認購</span>
                <span class="heat-under__stat-val mono">{{ fmtTurnover(row.call_turnover) }}</span>
              </span>
              <span class="heat-under__stat heat-under__stat--put">
                <span class="heat-under__stat-lbl">認售</span>
                <span class="heat-under__stat-val mono">{{ fmtTurnover(row.put_turnover) }}</span>
              </span>
              <span class="heat-under__stat heat-under__stat--span">
                <span class="heat-under__stat-lbl">張數</span>
                <span class="heat-under__stat-val mono">{{ fmtLots(row.volume) }}</span>
              </span>
            </span>
          </button>

          <div v-if="expandedCode === row._underlyingCode" class="heat-under__children">
            <div v-if="childLoading" class="heat-under__child-empty muted">載入中…</div>
            <div v-else-if="childError" class="heat-under__child-empty muted">{{ childError }}</div>
            <div v-else-if="!childRows.length" class="heat-under__child-empty muted">沒有權證成交</div>
            <template v-else>
              <div class="heat-under__child-head">
                <span>排名</span>
                <span>權證代號 / 名稱</span>
                <span>{{ metricLabel }}</span>
              </div>
              <button
                v-for="child in childRows"
                :key="`${child.market}-${child.warrant_code}`"
                type="button"
                class="heat-under__child"
                :class="{ 'is-selected': isRowSelected(child) }"
                @click="onSelectWarrant(child, childRows)"
              >
                <span class="heat-under__child-rank">{{ child.rank }}</span>
                <span class="heat-under__child-main">
                  <span class="heat-row__code-line">
                    <strong class="mono">{{ child.warrant_code }}</strong>
                    <span
                      v-if="warrantTypeLabel(child)"
                      class="tag"
                      :class="isPutWarrant(child) ? 'put' : 'call'"
                    >{{ warrantTypeLabel(child) }}</span>
                  </span>
                  <span class="heat-row__name">{{ child.warrant_name || '—' }}</span>
                </span>
                <span class="heat-under__child-metric mono">{{ fmtWarrantMetric(child) }}</span>
                <span
                  class="heat-under__child-star"
                  @click.stop="emit('toggle-star', child)"
                >{{ isStarred(child) ? '★' : '☆' }}</span>
              </button>
            </template>
          </div>
        </div>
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
.heat-summary__text {
  min-width: 0;
  flex: 1 1 auto;
  line-height: 1.45;
}
.heat-summary__note { color: rgba(232, 201, 138, 0.72); }
.heat-summary__actions {
  display: inline-flex;
  align-items: center;
  gap: 0.85rem;
  flex-shrink: 0;
}
.heat-carousel-start,
.heat-export {
  border: 0;
  background: transparent;
  color: rgba(232, 201, 138, 0.78);
  font-size: 0.84rem;
  font-weight: 700;
  cursor: pointer;
  padding: 0;
}
.heat-carousel-start:disabled,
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
.heat-row__metric {
  text-align: right;
  color: rgba(247, 237, 212, 0.7);
  font-size: 1.02rem;
}

/* 標的排行 */
.heat-under { min-width: 0; }
.heat-under__head,
.heat-under__row {
  display: grid;
  grid-template-columns:
    3.2rem
    4.6rem
    minmax(7rem, 1.2fr)
    minmax(5.2rem, 0.9fr)
    minmax(5.2rem, 0.9fr)
    minmax(5.2rem, 0.9fr)
    minmax(4.4rem, 0.7fr)
    4.6rem;
  gap: 0.35rem;
  align-items: center;
}
.heat-under__head {
  padding: 0.45rem 0.15rem 0.55rem;
  color: rgba(247, 237, 212, 0.58);
  font-size: 0.78rem;
  white-space: nowrap;
  border-bottom: 1px solid rgba(232, 201, 138, 0.12);
}
.heat-under__head .col-num,
.heat-under__head .col-ratio { text-align: right; color: #e8c98a; }
.heat-under__row {
  width: 100%;
  padding: 0.55rem 0.1rem;
  border: 0;
  border-bottom: 1px solid rgba(232, 201, 138, 0.08);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.heat-under__row:hover,
.heat-under__row.is-selected,
.heat-under__row.is-open {
  background: rgba(232, 201, 138, 0.06);
}
.heat-under__row .col-rank {
  color: #f7edd4;
  font-size: 1.05rem;
  font-weight: 700;
}
.heat-under__row .col-code { color: #f7edd4; font-weight: 700; }
.heat-under__row .col-name {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}
.heat-under__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgba(247, 237, 212, 0.92);
  font-weight: 700;
}
.heat-under__meta {
  flex-shrink: 0;
  color: rgba(232, 201, 138, 0.7);
  font-size: 0.72rem;
  font-weight: 700;
}
.heat-under__chev {
  margin-left: auto;
  color: rgba(232, 201, 138, 0.55);
  font-size: 0.72rem;
}
.heat-under__row .col-num,
.heat-under__row .col-ratio {
  text-align: right;
  color: rgba(247, 237, 212, 0.72);
  font-size: 0.92rem;
}
.heat-under__row .col-num.em { color: #f0d7a0; font-weight: 700; }
.heat-under__stats { display: none; }
.heat-under__children {
  padding: 0.15rem 0 0.45rem 0.85rem;
  border-bottom: 1px solid rgba(232, 201, 138, 0.1);
  background: rgba(0, 0, 0, 0.14);
}
.heat-under__child-empty {
  padding: 0.7rem 0.4rem;
  text-align: center;
  font-size: 0.86rem;
}
.heat-under__child-head,
.heat-under__child {
  display: grid;
  grid-template-columns: 2.6rem minmax(0, 1fr) 6.4rem 1.4rem;
  gap: 0.35rem;
  align-items: center;
}
.heat-under__child-head {
  padding: 0.35rem 0.2rem;
  color: rgba(247, 237, 212, 0.5);
  font-size: 0.74rem;
}
.heat-under__child-head span:nth-child(3) { text-align: right; color: #e8c98a; }
.heat-under__child {
  width: 100%;
  padding: 0.48rem 0.15rem;
  border: 0;
  border-top: 1px solid rgba(232, 201, 138, 0.06);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.heat-under__child:hover,
.heat-under__child.is-selected {
  background: rgba(232, 201, 138, 0.05);
}
.heat-under__child-rank {
  color: rgba(247, 237, 212, 0.78);
  font-weight: 700;
}
.heat-under__child-main {
  min-width: 0;
  display: grid;
  gap: 0.08rem;
}
.heat-under__child-metric {
  text-align: right;
  color: rgba(247, 237, 212, 0.7);
}
.heat-under__child-star {
  color: rgba(232, 201, 138, 0.5);
  text-align: center;
}

@media (max-width: 900px) {
  .heat-under__head { display: none; }
  .heat-under__row {
    grid-template-columns: 2.1rem 4.2rem minmax(0, 1fr);
    grid-template-areas:
      "rank code name"
      "stats stats stats";
    gap: 0.28rem 0.45rem;
    padding: 0.72rem 0.08rem 0.78rem;
    align-items: start;
  }
  .heat-under__row .col-rank { grid-area: rank; padding-top: 0.12rem; }
  .heat-under__row .col-code { grid-area: code; font-size: 1.05rem; padding-top: 0.08rem; }
  .heat-under__row .col-name {
    grid-area: name;
    flex-wrap: wrap;
    row-gap: 0.12rem;
  }
  .heat-under__row .col-call,
  .heat-under__row .col-put,
  .heat-under__row .col-total,
  .heat-under__row .col-lots,
  .heat-under__row .col-ratio {
    display: none;
  }
  .heat-under__stats {
    grid-area: stats;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.38rem 0.7rem;
    padding: 0.42rem 0.45rem 0.48rem;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.18);
    border: 1px solid rgba(232, 201, 138, 0.1);
  }
  .heat-under__stat {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.45rem;
    min-width: 0;
  }
  .heat-under__stat--span { grid-column: 1 / -1; }
  .heat-under__stat-lbl {
    flex-shrink: 0;
    color: rgba(232, 201, 138, 0.68);
    font-size: 0.76rem;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .heat-under__stat-val {
    min-width: 0;
    text-align: right;
    color: rgba(247, 237, 212, 0.88);
    font-size: 0.92rem;
    font-variant-numeric: tabular-nums;
  }
  .heat-under__stat--em .heat-under__stat-val {
    color: #f0d7a0;
    font-weight: 800;
    font-size: 0.98rem;
  }
  .heat-under__stat--call .heat-under__stat-lbl { color: rgba(248, 113, 113, 0.9); }
  .heat-under__stat--put .heat-under__stat-lbl { color: rgba(74, 222, 128, 0.9); }
  .heat-under__children { padding-left: 0.35rem; }
  .heat-under__child-head,
  .heat-under__child {
    grid-template-columns: 2rem minmax(0, 1fr) 5.2rem 1.2rem;
  }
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
  .heat-summary {
    flex-direction: column;
    align-items: stretch;
    font-size: 0.84rem;
    gap: 0.4rem;
  }
  .heat-summary__actions { justify-content: flex-end; }
}
</style>
