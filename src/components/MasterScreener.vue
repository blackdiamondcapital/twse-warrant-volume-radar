<script setup>
import { computed } from 'vue'
import { warrantTypeLabel, isPutWarrant, resolveDaysToExpiry, resolveExpiryDate } from '../utils/warrantDisplay.js'

const props = defineProps({
  rows: { type: Array, default: () => [] },
  total: { type: Number, default: 0 },
  statsTotal: { type: Number, default: 0 },
  page: { type: Number, default: 1 },
  pageSize: { type: Number, default: 200 },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  selectedCode: { type: String, default: '' },
  open: { type: Boolean, default: false },
  /** 搜尋結果頁：固定展開、不可收合 */
  resultsMode: { type: Boolean, default: false },
  /** Excel 匯出是否含指數類權證 */
  exportIncludeIndex: { type: Boolean, default: false },
  sort: { type: String, default: 'expiry' },
  sortDir: { type: String, default: 'asc' },
  starredCodes: { type: Array, default: () => [] },
})

const emit = defineEmits([
  'select', 'page', 'toggle', 'export', 'update:exportIncludeIndex', 'sort', 'toggle-star', 'start-carousel',
])

const starredSet = computed(() => new Set(
  (props.starredCodes || []).map((c) => String(c || '').toUpperCase()),
))

function isStarred(row) {
  return starredSet.value.has(String(row?.warrant_code || '').toUpperCase())
}

const displayTotal = computed(() => {
  if (props.total > 0) return props.total
  return props.statsTotal
})

const countLabel = computed(() => {
  if (props.loading) return '載入中…'
  if (props.resultsMode && props.total === 0 && !props.loading) return '沒有符合條件'
  if (props.total > 0) return `符合 ${displayTotal.value.toLocaleString()} 檔`
  if (props.statsTotal > 0 && !props.resultsMode) return `未到期權證 · 可匯出`
  return '—'
})

const panelOpen = computed(() => props.resultsMode || props.open)

const allColumns = [
  { key: 'code', label: '代號', sortKey: 'code' },
  { key: 'name', label: '名稱', sortKey: 'name' },
  { key: 'underlying', label: '標的', sortKey: 'underlying' },
  { key: 'close', label: '收盤', align: 'num', sortKey: 'close' },
  { key: 'price_change', label: '漲跌', align: 'num', sortKey: 'price_change' },
  { key: 'change_pct', label: '漲跌幅', align: 'num', sortKey: 'change_pct' },
  { key: 'volume', label: '成交量', align: 'num', sortKey: 'volume' },
  { key: 'avg_volume', label: '均量', title: '近5日均量', align: 'num', sortKey: 'avg_volume' },
  { key: 'moneyness', label: '價內外', align: 'num', sortKey: 'moneyness_pct' },
  { key: 'gearing', label: '槓桿', title: '名目槓桿', align: 'num', sortKey: 'nominal_leverage' },
  { key: 'exercise', label: '履約價', align: 'num', sortKey: 'exercise' },
  { key: 'days', label: '天數', title: '剩餘天數', align: 'num', sortKey: 'days' },
  { key: 'expiry', label: '到期', title: '到期日', align: 'center', sortKey: 'expiry' },
]
const columns = computed(() => allColumns)

const compactOverview = computed(() => !props.resultsMode)

function activeSortKey() {
  return props.sort === 'change' ? 'price_change' : props.sort
}

function sortClass(col) {
  if (!col.sortKey) return ''
  return activeSortKey() === col.sortKey ? 'is-active' : ''
}

function sortIcon(col) {
  if (!col.sortKey) return '↕'
  if (activeSortKey() !== col.sortKey) return '↕'
  return props.sortDir === 'asc' ? '↑' : '↓'
}

function onSortColumn(col) {
  if (!col.sortKey) return
  emit('sort', col.sortKey)
}

const pageCount = computed(() => Math.max(1, Math.ceil((props.total || 0) / props.pageSize)))

const canExportExcel = computed(() => {
  if (props.total > 0) return true
  if (!props.resultsMode && props.statsTotal > 0) return true
  return false
})

const exportBtnTitle = computed(() => {
  if (canExportExcel.value) {
    const scope = props.exportIncludeIndex ? '未到期權證（含加權／台指等指數類）' : '未到期個股權證'
    if (props.total > 0) {
      return `匯出${scope}（${props.total.toLocaleString()} 檔）`
    }
    return `匯出${scope}（含指數時約 3.9 萬檔、僅個股約 3.6 萬檔）`
  }
  return '沒有可匯出的資料'
})

function fmt(n, digits = 2) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: digits })
}

function fmtExpiry(row) {
  return resolveExpiryDate(row) ?? row.expiry_date ?? '—'
}

function fmtExpiryShort(row) {
  const date = fmtExpiry(row)
  if (!date || date === '—') return '—'
  const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return date
  return `${Number(m[2])}/${Number(m[3])}`
}

function fmtDays(row) {
  const days = resolveDaysToExpiry(row)
  return days == null ? '—' : days
}

function fmtMoneyness(row) {
  const v = sortNum(row?.moneyness_pct)
  if (v == null) return '—'
  const abs = fmt(Math.abs(v), 1)
  if (v > 0.05) return `價內 ${abs}%`
  if (v < -0.05) return `價外 ${abs}%`
  return `平價 ${abs}%`
}

function daysClass(row) {
  const days = resolveDaysToExpiry(row)
  if (days == null) return ''
  if (days <= 7) return 'days-urgent'
  if (days <= 30) return 'days-soon'
  return ''
}

function sortNum(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function rowPriceChange(row) {
  return sortNum(row?.price_change)
}

function rowChangePct(row) {
  const fromApi = sortNum(row?.change_pct)
  if (fromApi != null) return fromApi
  const chg = rowPriceChange(row)
  const close = sortNum(row?.close_price)
  if (chg == null || close == null) return null
  const ref = close - chg
  if (!ref) return null
  return (chg / ref) * 100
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
</script>

<template>
  <div class="screener panel" :class="{ 'screener--results': resultsMode, 'screener--overview': compactOverview }">
    <div class="ov-head" v-if="compactOverview">
      <div class="ov-title">
        <span class="ov-title__icon" aria-hidden="true"><i class="fas fa-bars"></i></span>
        <h2>權證總覽</h2>
      </div>
      <strong class="ov-count">{{ countLabel }}</strong>
      <div class="ov-head__actions">
        <button
          type="button"
          class="ov-carousel-start"
          :disabled="loading || rows.length < 2"
          title="以目前列表開啟全螢幕技術分析輪播"
          @click="emit('start-carousel', rows)"
        >
          <i class="fas fa-play" aria-hidden="true"></i>
          開始輪播
        </button>
        <button
          type="button"
          class="ov-excel"
          :disabled="exporting || loading || !canExportExcel"
          :title="exportBtnTitle"
          @click="emit('export')"
        >
          <i class="fas fa-file-excel" aria-hidden="true"></i>
          {{ exporting ? '匯出中…' : 'Excel 匯出' }}
        </button>
      </div>
    </div>

    <div v-if="compactOverview" class="ov-export-scope">
      <span class="ov-export-scope__label">匯出範圍</span>
      <div class="chip-btns ranking-period-toggle">
        <button type="button" class="chip-btn period-chip" :class="{ active: !exportIncludeIndex }" @click="emit('update:exportIncludeIndex', false)">個股</button>
        <button type="button" class="chip-btn period-chip" :class="{ active: exportIncludeIndex }" @click="emit('update:exportIncludeIndex', true)">含指數</button>
      </div>
    </div>

    <div v-if="resultsMode || compactOverview" v-show="resultsMode ? panelOpen : true">
      <div v-if="loading" class="empty muted">查詢中…</div>
      <div v-else-if="!rows.length" class="empty muted">沒有符合條件的權證</div>
      <div v-else class="table-wrap">
        <table class="data master-table">
          <colgroup>
            <col class="col-star" />
            <col class="col-code" />
            <col class="col-name" />
            <col class="col-underlying" />
            <col class="col-close" />
            <col class="col-change" />
            <col class="col-change-pct" />
            <col class="col-volume" />
            <col class="col-avg-volume" />
            <col class="col-moneyness" />
            <col class="col-gearing" />
            <col class="col-exercise" />
            <col class="col-days" />
            <col class="col-expiry" />
          </colgroup>
          <thead>
            <tr>
              <th class="star-col"></th>
              <th
                v-for="col in columns"
                :key="col.key"
                :class="[
                  col.align,
                  `col-head-${col.key}`,
                  col.key === 'expiry' ? 'cell-expiry' : '',
                  col.key === 'days' ? 'cell-days' : '',
                  { 'sortable-th': Boolean(col.sortKey) },
                ]"
              >
                <button
                  v-if="col.sortKey"
                  type="button"
                  class="th-sort"
                  :class="[col.align, sortClass(col)]"
                  :title="col.title || col.label"
                  @click.stop="onSortColumn(col)"
                >
                  <span class="col-label-single">{{ col.label }}</span>
                  <span class="th-sort-icon" aria-hidden="true">{{ sortIcon(col) }}</span>
                </button>
                <template v-else>
                  <span class="col-label-single" :title="col.title || col.label">{{ col.label }}</span>
                </template>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="`${row.market}-${row.warrant_code}`"
              :class="{ selected: selectedCode === row.warrant_code }"
              @click="emit('select', row)"
            >
              <td class="star-col" @click.stop>
                <button
                  type="button"
                  class="star-btn"
                  :class="{ 'is-on': isStarred(row) }"
                  :title="isStarred(row) ? '移出自選' : '加入自選'"
                  @click="emit('toggle-star', row)"
                >{{ isStarred(row) ? '★' : '☆' }}</button>
              </td>
              <td class="mono col-code">{{ row.warrant_code }}</td>
              <td class="col-name" :title="row.warrant_name || ''">{{ row.warrant_name }}</td>
              <td class="underlying col-underlying">
                <span v-if="row.underlying_code" class="mono code">{{ row.underlying_code }}</span>
                <span v-else class="muted">—</span>
                <span
                  v-if="warrantTypeLabel(row)"
                  class="tag type-sub"
                  :class="isPutWarrant(row) ? 'put' : 'call'"
                >{{ warrantTypeLabel(row) }}</span>
              </td>
              <td class="num mono col-close">{{ fmt(row.close_price, 2) }}</td>
              <td class="num mono col-change" :class="changeToneClass(rowPriceChange(row))">
                {{ fmtSigned(rowPriceChange(row), 2) }}
              </td>
              <td class="num mono col-change-pct" :class="changeToneClass(rowPriceChange(row))">
                {{ fmtSignedPct(rowChangePct(row)) }}
              </td>
              <td class="num mono col-volume">{{ fmt(row.volume, 0) }}</td>
              <td class="num mono col-avg-volume">{{ fmt(row.avg_volume_5, 0) }}</td>
              <td class="num mono col-moneyness">{{ fmtMoneyness(row) }}</td>
              <td class="num mono col-gearing">{{ fmt(row.nominal_leverage, 2) }}</td>
              <td class="num mono col-exercise">{{ fmt(row.latest_exercise_price) }}</td>
              <td class="num mono cell-days col-days" :class="daysClass(row)">
                {{ fmtDays(row) }}
              </td>
              <td class="mono cell-expiry col-expiry" :title="fmtExpiry(row)">
                <span class="expiry-full">{{ fmtExpiry(row) }}</span>
                <span class="expiry-short">{{ fmtExpiryShort(row) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="pager" v-if="total > pageSize">
        <button :disabled="page <= 1" @click="emit('page', page - 1)">上一頁</button>
        <span class="muted">{{ page }} / {{ pageCount }}</span>
        <button :disabled="page >= pageCount" @click="emit('page', page + 1)">下一頁</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.screener { padding: 0.65rem 1.1rem 1.1rem; min-width: 0; overflow: hidden; }
.screener--overview {
  padding: 1rem 1.05rem 1.1rem;
  border-radius: 18px;
  border: 1px solid rgba(232, 201, 138, 0.32);
  background:
    radial-gradient(circle at top left, rgba(232, 201, 138, 0.12), transparent 28%),
    linear-gradient(180deg, rgba(16, 24, 40, 0.98), rgba(7, 12, 24, 0.96));
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 248, 230, 0.08);
}
.ov-head {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.85rem;
}
.ov-title {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}
.ov-title__icon {
  width: 2.1rem;
  height: 2.1rem;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #e8c98a;
  border: 1px solid rgba(232, 201, 138, 0.3);
  background: radial-gradient(circle at 30% 20%, rgba(232, 201, 138, 0.24), rgba(8, 15, 28, 0.35));
}
.ov-title h2 {
  margin: 0;
  font-size: 1.45rem;
  color: #f7edd4;
  letter-spacing: 0.04em;
}
.ov-count {
  margin-left: auto;
  color: #f7edd4;
  font-size: 1rem;
  font-weight: 650;
}
.ov-head__actions {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
}
.ov-carousel-start,
.ov-excel {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  border-radius: 12px;
  padding: 0.42rem 0.8rem;
  color: #f4e6c4;
  border: 1px solid rgba(232, 201, 138, 0.4);
  background: linear-gradient(180deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.ov-carousel-start {
  border-color: rgba(232, 201, 138, 0.55);
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.22), rgba(18, 27, 44, 0.95));
  color: #f7edd4;
}
.ov-carousel-start i { color: #e8c98a; font-size: 0.78rem; }
.ov-excel i { color: #3cb371; }
.ov-carousel-start:disabled,
.ov-excel:disabled { opacity: 0.5; cursor: not-allowed; }
.ov-export-scope {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex-wrap: wrap;
}
.ov-export-scope__label {
  color: #f3d9a4;
  font-weight: 700;
  font-size: 0.92rem;
}
.chip-btns {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.ranking-period-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 4px;
  border-radius: 14px;
  border: 1px solid rgba(212, 175, 110, 0.22);
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.42) 0%, rgba(8, 15, 28, 0.88) 100%);
}
.chip-btn {
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 201, 138, 0.68);
  border-radius: 999px;
  padding: 0.32rem 0.82rem;
  font-size: 0.86rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.chip-btn.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.24);
}
.table-wrap {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
.master-table {
  table-layout: fixed;
  width: 1120px;
  min-width: 1120px;
  max-width: none;
}
.master-table .col-star { width: 2.1rem; }
.master-table .col-code { width: 5.4rem; }
.star-col { text-align: center; }
.star-btn {
  border: 0;
  background: transparent;
  color: rgba(232, 201, 138, 0.4);
  font-size: 1.05rem;
  padding: 0.05rem 0.15rem;
  cursor: pointer;
  line-height: 1;
}
.star-btn.is-on,
.star-btn:hover {
  color: #e8c98a;
}
.master-table .col-name { width: 8.4rem; }
.master-table .col-underlying { width: 4.8rem; }
.master-table .col-close { width: 4.2rem; }
.master-table .col-change { width: 4.2rem; }
.master-table .col-change-pct { width: 5rem; }
.master-table .col-volume { width: 4.6rem; }
.master-table .col-avg-volume { width: 4.4rem; }
.master-table .col-moneyness { width: 6.2rem; }
.master-table .col-gearing { width: 4.2rem; }
.master-table .col-exercise { width: 4.4rem; }
.ch-up {
  color: #f87171;
  font-weight: 650;
}
.ch-down {
  color: #4ade80;
  font-weight: 650;
}
.sortable-th {
  padding: 0;
  vertical-align: middle;
}
.th-sort {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 0.15rem;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0.5rem 0.28rem;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  line-height: 1.2;
  white-space: nowrap;
  writing-mode: horizontal-tb;
}
.sortable-th.num .th-sort {
  justify-content: flex-end;
}
.th-sort:hover {
  color: #f7edd4;
}
.th-sort.is-active {
  color: #e8c98a;
}
.th-sort-icon {
  font-size: 0.68rem;
  opacity: 0.45;
  font-weight: 500;
  flex-shrink: 0;
}
.th-sort.is-active .th-sort-icon {
  opacity: 1;
}
.master-table .col-days { width: 3.6rem; }
.master-table .col-expiry { width: 4.6rem; }
.screener table.data th {
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  text-orientation: mixed;
  word-break: keep-all;
  letter-spacing: 0;
}
.screener table.data td {
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
.screener table.data td.underlying {
  overflow: visible;
}
.screener table.data th.num,
.screener table.data td.num {
  text-align: right;
}
.screener table.data th.center,
.screener table.data td.center {
  text-align: center;
}
.col-label-single {
  display: inline-block;
  min-width: 0;
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
  writing-mode: horizontal-tb;
}
.screener table.data th.cell-days {
  white-space: nowrap;
  text-align: right;
}
.screener table.data td.cell-days {
  text-align: right;
  white-space: nowrap;
  padding-left: 0.35rem;
  padding-right: 0.35rem;
}
.screener table.data th.cell-expiry,
.screener table.data td.cell-expiry {
  text-align: center;
  padding-left: 0.35rem;
  padding-right: 0.35rem;
}
.screener table.data td.col-name {
  white-space: nowrap;
}
.expiry-short { display: none; }
.expiry-full { display: inline; }
.screener--results {
  margin-top: 0;
  padding: 0.35rem 0.55rem 0.65rem;
}
.empty {
  padding: 2.5rem 1rem;
  text-align: center;
}
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.85rem;
  margin-top: 0.85rem;
}
.days-soon { color: #e8c98a; font-weight: 600; }
.days-urgent { color: #ff6b6b; font-weight: 700; }
.underlying {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.2rem;
  line-height: 1.25;
}
.underlying .code {
  font-size: 0.84rem;
  font-weight: 600;
}
.type-sub {
  font-size: 0.68rem;
  padding: 0.06rem 0.38rem;
}
.screener table.data tbody tr {
  cursor: pointer;
}
.screener table.data tbody tr:hover {
  background: rgba(212, 175, 110, 0.06);
}
.screener table.data tbody tr.selected {
  background: rgba(212, 175, 110, 0.10);
}
@media (max-width: 640px) {
  .screener {
    padding-left: 0.45rem;
    padding-right: 0.45rem;
  }
  .ov-head,
  .ov-export-scope {
    flex-direction: column;
    align-items: stretch;
  }
  .ov-count { margin-left: 0; }
  .ov-head__actions {
    width: 100%;
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .ov-carousel-start,
  .ov-excel { justify-content: center; }
  .master-table {
    width: 1080px;
    min-width: 1080px;
  }
  .screener table.data th,
  .screener table.data td {
    padding: 0.42rem 0.28rem;
    font-size: 0.76rem;
    writing-mode: horizontal-tb;
  }
  .expiry-full { display: none; }
  .expiry-short { display: inline; }
}
</style>
