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
  hideHeader: { type: Boolean, default: false },
  compactMode: { type: Boolean, default: false },
})

const emit = defineEmits(['select', 'page', 'toggle', 'export', 'update:exportIncludeIndex', 'sort', 'toggle-star'])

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

const columns = computed(() => {
  if (props.compactMode) {
    return [
      { key: 'code', label: '代號', sortKey: 'code' },
      { key: 'name', label: '名稱', sortKey: 'name' },
      { key: 'underlying', label: '標的', sortKey: 'underlying' },
    ]
  }
  return [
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
})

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
  <div class="screener panel" :class="{ 'screener--results': resultsMode, 'screener--compact': compactMode }">
    <div v-if="!hideHeader" class="head-row" :class="{ 'head-row--results': resultsMode }">
      <button
        v-if="!resultsMode"
        type="button"
        class="head toggle"
        :aria-expanded="panelOpen"
        :aria-label="panelOpen ? '收合權證總覽' : '展開權證總覽'"
        @click="emit('toggle')"
      >
        <div class="head-main">
          <i class="fas fa-filter head-icon" aria-hidden="true"></i>
          <h2>權證總覽</h2>
          <span class="muted">{{ countLabel }}</span>
        </div>
        <span class="chev" aria-hidden="true">
          <span class="chev-label">{{ panelOpen ? '收合' : '展開' }}</span>
          <span class="chev-icon">{{ panelOpen ? '▾' : '▸' }}</span>
        </span>
      </button>
      <div v-else class="head head-static">
        <div class="head-main">
          <h2>搜尋結果</h2>
          <span class="muted">{{ countLabel }}</span>
        </div>
      </div>
      <div class="export-actions">
        <div class="export-scope-chips">
          <button
            type="button"
            :class="{ active: !exportIncludeIndex }"
            @click.stop="emit('update:exportIncludeIndex', false)"
          >個股</button>
          <button
            type="button"
            :class="{ active: exportIncludeIndex }"
            @click.stop="emit('update:exportIncludeIndex', true)"
          >含指數</button>
        </div>
        <button
          type="button"
          class="export-btn"
          :class="{ 'export-btn--ready': canExportExcel && !exporting && !loading }"
          :disabled="exporting || loading || !canExportExcel"
          :title="exportBtnTitle"
          @click.stop="emit('export')"
        >
          {{ exporting ? '匯出中…' : '下載 Excel' }}
        </button>
      </div>
    </div>

    <div v-show="panelOpen">
      <div v-if="loading" class="empty muted">查詢中…</div>
      <div v-else-if="!rows.length" class="empty muted">沒有符合條件的權證</div>
      <div v-else class="table-wrap">
        <table class="data master-table">
          <colgroup>
            <col class="col-star" />
            <col class="col-code" />
            <col class="col-name" />
            <col class="col-underlying" />
            <template v-if="!compactMode">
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
              <td class="underlying col-underlying" :class="{ 'underlying--compact': compactMode }">
                <span v-if="row.underlying_code" class="mono code">{{ row.underlying_code }}</span>
                <span v-else class="muted">—</span>
                <span
                  v-if="warrantTypeLabel(row)"
                  class="tag type-sub"
                  :class="isPutWarrant(row) ? 'put' : 'call'"
                >{{ warrantTypeLabel(row) }}</span>
              </td>
              <template v-if="!compactMode">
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
.underlying--compact {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 0.45rem;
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
.screener--compact {
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.screener--compact .table-wrap {
  border: 1px solid rgba(232, 201, 138, 0.24);
  border-radius: 18px;
  overflow: hidden;
  background: rgba(6, 11, 22, 0.28);
}
.screener--compact .master-table {
  min-width: 0;
  width: 100%;
  table-layout: auto;
}
.screener--compact .master-table .col-star { width: 2.6rem; }
.screener--compact .master-table .col-code { width: 8rem; }
.screener--compact .master-table .col-name { width: auto; }
.screener--compact .master-table .col-underlying { width: 11rem; }
.screener--compact table.data th {
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.18), rgba(176, 138, 74, 0.08));
  color: #f3d9a4;
  font-size: 0.98rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  border-bottom: 1px solid rgba(232, 201, 138, 0.18);
}
.screener--compact table.data td {
  font-size: 0.96rem;
  padding-top: 0.72rem;
  padding-bottom: 0.72rem;
}
.screener--compact .star-btn {
  font-size: 1.45rem;
}
.screener--compact .col-code,
.screener--compact .col-underlying .code {
  font-size: 0.95rem;
}
.screener--compact .col-name {
  font-weight: 650;
  color: #f7edd4;
}
.screener--compact .type-sub {
  font-size: 0.82rem;
  padding: 0.22rem 0.7rem;
  border-radius: 999px;
  border: 1px solid currentColor;
  background: rgba(255, 255, 255, 0.03);
}
@media (max-width: 640px) {
  .screener {
    padding-left: 0.45rem;
    padding-right: 0.45rem;
  }
  .master-table {
    min-width: 780px;
  }
  .screener--compact .master-table {
    min-width: 0;
  }
  .screener table.data th,
  .screener table.data td {
    padding: 0.42rem 0.3rem;
    font-size: 0.76rem;
  }
  .screener--compact table.data th,
  .screener--compact table.data td {
    font-size: 0.84rem;
  }
  .screener--compact .underlying--compact {
    gap: 0.32rem;
  }
  .expiry-full { display: none; }
  .expiry-short { display: inline; }
}
</style>
