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
  query: { type: String, default: '' },
  warrantType: { type: String, default: '' },
  sortOptions: {
    type: Array,
    default: () => [
      { key: 'expiry', label: '到期日' },
      { key: 'volume', label: '成交量' },
      { key: 'exercise', label: '履約價' },
      { key: 'days', label: '剩餘天數' },
    ],
  },
})

const emit = defineEmits([
  'select', 'page', 'toggle', 'export', 'update:exportIncludeIndex', 'sort', 'toggle-star',
  'search', 'update:query', 'set-type', 'clear-query',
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
  if (props.statsTotal > 0 && !props.resultsMode) return `未到期權證 · 查詢後顯示`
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
  { key: 'exercise', label: '履約價', align: 'num', sortKey: 'exercise' },
  { key: 'days', label: '剩餘天數', headerLines: ['剩餘', '天數'], align: 'num', sortKey: 'days' },
  { key: 'expiry', label: '到期日', align: 'center', sortKey: 'expiry' },
]
const columns = computed(() => (
  props.resultsMode
    ? allColumns
    : allColumns.filter((col) => ['code', 'name', 'underlying'].includes(col.key))
))

const compactOverview = computed(() => !props.resultsMode)

function sortChipLabel(opt) {
  if (props.sort !== opt.key) return opt.label
  return `${opt.label} ${props.sortDir === 'asc' ? '↑' : '↓'}`
}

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

    <div v-if="compactOverview" class="ov-search">
      <label class="ov-search__field">
        <i class="fas fa-search" aria-hidden="true"></i>
        <input
          :value="query"
          type="search"
          placeholder="輸入標的或權證代號（例：2330）"
          @input="emit('update:query', $event.target.value)"
          @keyup.enter="emit('search')"
        />
        <button
          v-if="query"
          type="button"
          class="ov-search__clear"
          aria-label="清除搜尋"
          @click="emit('clear-query')"
        >×</button>
      </label>
      <button type="button" class="primary ov-search__btn" :disabled="loading" @click="emit('search')">
        <i class="fas fa-search" aria-hidden="true"></i>
        {{ loading ? '搜尋中…' : '搜尋' }}
      </button>
    </div>

    <div v-if="compactOverview" class="ov-filters">
      <div class="chip-btns ranking-type-toggle">
        <button type="button" class="chip-btn ranking-type-chip" :class="{ active: warrantType === '' }" @click="emit('set-type', '')">全部</button>
        <button type="button" class="chip-btn ranking-type-chip" :class="{ active: warrantType === '認購' }" @click="emit('set-type', '認購')">認購</button>
        <button type="button" class="chip-btn ranking-type-chip" :class="{ active: warrantType === '認售' }" @click="emit('set-type', '認售')">認售</button>
      </div>
      <span class="ov-filters__sep" aria-hidden="true"></span>
      <div class="chip-btns ranking-period-toggle">
        <button type="button" class="chip-btn period-chip" :class="{ active: !exportIncludeIndex }" @click="emit('update:exportIncludeIndex', false)">個股</button>
        <button type="button" class="chip-btn period-chip" :class="{ active: exportIncludeIndex }" @click="emit('update:exportIncludeIndex', true)">含指數</button>
      </div>
    </div>

    <div v-if="compactOverview" class="ov-sort">
      <span class="ov-sort__label">排序：</span>
      <div class="chip-btns ranking-period-toggle">
        <button
          v-for="opt in sortOptions"
          :key="opt.key"
          type="button"
          class="chip-btn period-chip"
          :class="{ active: sort === opt.key }"
          @click="emit('sort', opt.key)"
        >{{ sortChipLabel(opt) }}</button>
      </div>
    </div>

    <div v-show="panelOpen">
      <div v-if="loading" class="empty muted">查詢中…</div>
      <div v-else-if="!rows.length" class="empty muted">沒有符合條件的權證</div>
      <div v-else class="table-wrap">
        <table class="data master-table" :class="{ 'master-table--compact': compactOverview }">
          <colgroup>
            <col class="col-star" />
            <col class="col-code" />
            <col class="col-name" />
            <col class="col-underlying" />
            <template v-if="resultsMode">
              <col class="col-close" />
              <col class="col-change" />
              <col class="col-change-pct" />
              <col class="col-volume" />
              <col class="col-exercise" />
              <col class="col-days" />
              <col class="col-expiry" />
            </template>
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
                  @click.stop="onSortColumn(col)"
                >
                  <span v-if="col.headerLines" class="col-label-stacked">
                    <span v-for="(line, i) in col.headerLines" :key="i">{{ line }}</span>
                  </span>
                  <span v-else class="col-label-single">{{ col.label }}</span>
                  <span class="th-sort-icon" aria-hidden="true">{{ sortIcon(col) }}</span>
                </button>
                <template v-else>
                  <span v-if="col.headerLines" class="col-label-stacked">
                    <span v-for="(line, i) in col.headerLines" :key="i">{{ line }}</span>
                  </span>
                  <span v-else class="col-label-single">{{ col.label }}</span>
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
              <template v-if="resultsMode">
                <td class="num mono col-close">{{ fmt(row.close_price, 2) }}</td>
                <td class="num mono col-change" :class="changeToneClass(rowPriceChange(row))">
                  {{ fmtSigned(rowPriceChange(row), 2) }}
                </td>
                <td class="num mono col-change-pct" :class="changeToneClass(rowPriceChange(row))">
                  {{ fmtSignedPct(rowChangePct(row)) }}
                </td>
                <td class="num mono col-volume">{{ fmt(row.volume, 0) }}</td>
                <td class="num mono col-exercise">{{ fmt(row.latest_exercise_price) }}</td>
                <td class="num mono cell-days col-days" :class="daysClass(row)">
                  {{ fmtDays(row) }}
                </td>
                <td class="mono cell-expiry col-expiry" :title="fmtExpiry(row)">
                  <span class="expiry-full">{{ fmtExpiry(row) }}</span>
                  <span class="expiry-short">{{ fmtExpiryShort(row) }}</span>
                </td>
              </template>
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
}
.ov-excel i { color: #3cb371; }
.ov-excel:disabled { opacity: 0.5; cursor: not-allowed; }
.ov-search {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  margin-bottom: 0.75rem;
}
.ov-search__field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.55rem 0.85rem;
  border-radius: 14px;
  border: 1px solid rgba(232, 201, 138, 0.34);
  background: linear-gradient(180deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.92));
}
.ov-search__field i { color: rgba(232, 201, 138, 0.72); }
.ov-search__field input {
  border: 0;
  background: transparent;
  padding: 0;
  box-shadow: none;
  min-width: 0;
}
.ov-search__clear {
  border: 0;
  background: transparent;
  color: rgba(232, 201, 138, 0.7);
  font-size: 1.2rem;
  line-height: 1;
  padding: 0 0.15rem;
}
.ov-search__btn {
  min-height: 2.7rem;
  padding: 0.55rem 1.15rem;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-shrink: 0;
}
.ov-filters,
.ov-sort {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex-wrap: wrap;
  margin-bottom: 0.7rem;
}
.ov-filters__sep {
  width: 1px;
  height: 1.4rem;
  background: linear-gradient(180deg, transparent, rgba(232, 201, 138, 0.45), transparent);
}
.ov-sort__label {
  color: #f3d9a4;
  font-weight: 700;
  font-size: 0.92rem;
}
.chip-btns {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.35rem;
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
.screener--overview .master-table {
  min-width: 0;
  width: 100%;
}
.screener--overview .master-table .col-star { width: 2.4rem; }
.screener--overview .master-table .col-code { width: 7.2rem; }
.screener--overview .master-table .col-name { width: auto; }
.screener--overview .master-table .col-underlying { width: 8.4rem; }
.screener--overview .underlying {
  flex-direction: row;
  align-items: center;
  gap: 0.45rem;
}
.screener--overview table.data th {
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.16), rgba(176, 138, 74, 0.06));
  color: #f3d9a4;
}
.screener--overview .star-btn {
  font-size: 1.25rem;
}
.table-wrap {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.master-table {
  table-layout: fixed;
  min-width: 980px;
}
.master-table .col-star { width: 2.1rem; }
.master-table .col-code { width: 5.6rem; }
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
.master-table .col-name { width: 10.5rem; }
.master-table .col-underlying { width: 5.2rem; }
.master-table .col-close { width: 4rem; }
.master-table .col-change { width: 4rem; }
.master-table .col-change-pct { width: 4.6rem; }
.master-table .col-volume { width: 4.8rem; }
.master-table .col-exercise { width: 4.2rem; }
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
  gap: 0.2rem;
  width: 100%;
  margin: 0;
  padding: 0.55rem 0.45rem;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  line-height: 1.15;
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
.master-table .col-expiry { width: 6.2rem; }
.screener table.data th {
  overflow: visible;
  text-overflow: clip;
  white-space: nowrap;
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
.col-label-stacked {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.05rem;
  line-height: 1.15;
  white-space: normal;
}
.screener table.data th.cell-days {
  white-space: normal;
  text-align: right;
}
.screener table.data th.cell-days .col-label-stacked {
  align-items: flex-end;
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
.head-row {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  margin-bottom: 0.75rem;
}
.export-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.35rem;
  flex-shrink: 0;
}
.export-scope-chips {
  display: flex;
  gap: 0.28rem;
}
.export-scope-chips button {
  border: 1px solid rgba(148, 183, 205, 0.28);
  background: rgba(7, 11, 20, 0.45);
  color: var(--text-dim);
  border-radius: 999px;
  padding: 0.22rem 0.55rem;
  font-size: 0.72rem;
  cursor: pointer;
}
.export-scope-chips button.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.9);
  background: linear-gradient(180deg, #e8c98a, #b08a4a);
}
.head {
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
.export-btn {
  flex-shrink: 0;
  border: 1.5px solid rgba(212, 175, 110, 0.45);
  background:
    radial-gradient(circle at top left, rgba(212, 175, 110, 0.22), transparent 60%),
    linear-gradient(135deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  color: #f4e6c4;
  border-radius: 999px;
  padding: 0.38rem 0.75rem;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.2s, background 0.2s, box-shadow 0.2s;
}
.export-btn--ready {
  border-color: rgba(232, 201, 138, 0.75);
  box-shadow: 0 0 14px rgba(212, 175, 110, 0.22);
}
.export-btn:hover:not(:disabled) {
  border-color: rgba(232, 201, 138, 0.85);
  box-shadow: 0 0 18px rgba(212, 175, 110, 0.28);
}
.export-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.head.toggle:hover h2 {
  color: #f7edd4;
}
.head-static {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  padding: 0;
}
.screener--results {
  margin-top: 0;
  padding: 0.35rem 0.55rem 0.65rem;
}
.head-main {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}
.head-icon {
  color: #e8c98a;
  filter: drop-shadow(0 0 8px rgba(212, 175, 110, 0.4));
  font-size: 1.02rem;
}
.head h2 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #f4e6c4;
}
.chev {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  color: var(--text-dim);
  font-size: 0.82rem;
  font-weight: 600;
  flex-shrink: 0;
  white-space: nowrap;
}
.chev-label {
  letter-spacing: 0.02em;
}
.chev-icon {
  font-size: 0.9rem;
  line-height: 1;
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
  .ov-search,
  .ov-filters,
  .ov-sort {
    flex-direction: column;
    align-items: stretch;
  }
  .ov-count { margin-left: 0; }
  .ov-search__btn,
  .ov-excel { justify-content: center; }
  .master-table {
    min-width: 780px;
  }
  .screener--overview .master-table {
    min-width: 520px;
  }
  .screener table.data th,
  .screener table.data td {
    padding: 0.42rem 0.3rem;
    font-size: 0.76rem;
  }
  .expiry-full { display: none; }
  .expiry-short { display: inline; }
}
</style>
