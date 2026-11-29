<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { fetchDates, fetchPortalStats, fetchReturnRankings } from '../api'
import {
  normalizeWarrantExpiryFields,
  warrantTypeLabel,
  isPutWarrant,
  resolveDaysToExpiry,
  resolveVolumeLots,
} from '../utils/warrantDisplay.js'

const props = defineProps({
  selectedCode: { type: String, default: '' },
  starredCodes: { type: Array, default: () => [] },
})

const emit = defineEmits(['select', 'toggle-star'])

const dates = ref([])
const selectedDate = ref('')
const datesOpen = ref(false)
const market = ref('both')
const heatType = ref('')
const rankingType = ref('gainers')
const period = ref('daily')
const minVolume = ref('')
const expiryBucket = ref('')
const rows = ref([])
const stats = ref(null)
const loading = ref(false)
const errorText = ref('')
let reqId = 0

const PERIOD_OPTIONS = [
  { value: 'daily', label: '日' },
  { value: 'weekly', label: '週' },
  { value: 'monthly', label: '月' },
]
const TYPE_OPTIONS = [
  { value: '', label: '全部' },
  { value: '認購', label: '認購' },
  { value: '認售', label: '認售' },
]
const MIN_VOLUME_OPTIONS = [
  { value: '', label: '最低成交量' },
  { value: '100', label: '100張以上' },
  { value: '500', label: '500張以上' },
  { value: '1000', label: '1000張以上' },
]
const EXPIRY_OPTIONS = [
  { value: '', label: '到期天數' },
  { value: '7', label: '7日內' },
  { value: '30', label: '30日內' },
  { value: '90', label: '90日內' },
]

const starredSet = computed(() => new Set(
  (props.starredCodes || []).map((c) => String(c || '').toUpperCase()),
))

const filteredRows = computed(() => {
  let list = [...rows.value]
  if (heatType.value) {
    list = list.filter((row) => warrantTypeLabel(row) === heatType.value)
  }
  if (minVolume.value) {
    const min = Number(minVolume.value)
    list = list.filter((row) => {
      const lots = resolveVolumeLots(row?.volume, row?.close_price, row?.turnover)
      return Number.isFinite(lots) && lots >= min
    })
  }
  if (expiryBucket.value) {
    const max = Number(expiryBucket.value)
    list = list.filter((row) => {
      const days = resolveDaysToExpiry(row)
      return Number.isFinite(days) && days >= 0 && days <= max
    })
  }
  const dir = rankingType.value === 'losers' ? 1 : -1
  return list
    .sort((a, b) => (((Number(a.change_pct) || 0) - (Number(b.change_pct) || 0)) * dir))
    .map((row, index) => ({ ...row, _displayRank: index + 1 }))
})

async function loadDateList() {
  try {
    const list = await fetchDates(120, market.value)
    dates.value = list
    if (list.length && !selectedDate.value) selectedDate.value = list[0]
  } catch {
    dates.value = []
  }
}

async function loadStats() {
  try {
    stats.value = await fetchPortalStats()
  } catch {
    stats.value = null
  }
}

async function loadRanking() {
  const id = ++reqId
  loading.value = true
  errorText.value = ''
  try {
    const kind = heatType.value === '認購' ? 'call' : heatType.value === '認售' ? 'put' : ''
    const data = await fetchReturnRankings({
      date: selectedDate.value || undefined,
      period: period.value,
      market: market.value,
      type: kind,
      rankingType: rankingType.value,
      limit: 100,
    })
    if (id !== reqId) return
    if (data.date) selectedDate.value = data.date
    rows.value = (data.rows || []).map((r, i) => normalizeWarrantExpiryFields({
      ...r,
      rank: r.rank ?? i + 1,
    }))
    if (!rows.value.length) errorText.value = '目前沒有可排行的權證成交資料'
  } catch (err) {
    if (id !== reqId) return
    rows.value = []
    errorText.value = err.message || '報酬排行載入失敗'
  } finally {
    if (id === reqId) loading.value = false
  }
}

function setDate(d) {
  selectedDate.value = d
  datesOpen.value = false
  loadRanking()
}

function isStarred(row) {
  return starredSet.value.has(String(row?.warrant_code || '').toUpperCase())
}

function rankBadge(rank) {
  if (rank === 1) return '👑1'
  if (rank === 2) return '🥈2'
  if (rank === 3) return '🥉3'
  return String(rank)
}

function fmtSignedPct(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

watch(market, async () => {
  selectedDate.value = ''
  await loadDateList()
  await loadRanking()
})

watch([rankingType, period, heatType], () => {
  loadRanking()
})

onMounted(async () => {
  await Promise.all([loadDateList(), loadStats()])
  await loadRanking()
})
</script>

<template>
  <section class="ret-section">
    <div class="ret-hero panel">
      <div class="ret-hero__title">
        <span class="ret-hero__icon"><i class="fas fa-trophy" aria-hidden="true"></i></span>
        <div>
          <h2>權證報酬排行</h2>
          <p>比較台股權證期間報酬，快速找出相對強弱的認購／認售標的。</p>
        </div>
      </div>
      <div class="ret-hero__stats">
        <span>主檔歷史總數 <strong>{{ stats?.total_master?.toLocaleString?.() || '—' }}</strong></span>
        <span>上市 <strong>{{ stats?.twse?.master_total?.toLocaleString?.() || '—' }}</strong></span>
        <span>上櫃 <strong>{{ stats?.tpex?.master_total?.toLocaleString?.() || '—' }}</strong></span>
      </div>
    </div>

    <div class="ret-panel panel">
      <div class="ret-panel__top">
        <div class="ret-date-picker">
          <button type="button" class="ret-date-toggle" @click="datesOpen = !datesOpen">
            <i class="far fa-calendar-alt" aria-hidden="true"></i>
            <span class="mono">{{ selectedDate || '—' }}</span>
            <i class="fas fa-chevron-down" aria-hidden="true"></i>
          </button>
          <div v-show="datesOpen" class="ret-date-list ranking-period-toggle">
            <button
              v-for="d in dates"
              :key="d"
              type="button"
              class="chip-btn period-chip"
              :class="{ active: selectedDate === d }"
              @click="setDate(d)"
            >{{ d }}</button>
          </div>
        </div>
        <strong class="ret-count">共 {{ filteredRows.length.toLocaleString() }} 檔</strong>
      </div>

      <div class="ret-panel__controls">
        <div class="ret-control-group">
          <span class="ret-control-label">期別</span>
          <div class="chip-btns ranking-period-toggle">
            <button
              v-for="item in PERIOD_OPTIONS"
              :key="item.value"
              type="button"
              class="chip-btn period-chip"
              :class="{ active: period === item.value }"
              @click="period = item.value"
            >{{ item.label }}</button>
          </div>
        </div>

        <div class="ret-control-group">
          <span class="ret-control-label">榜別</span>
          <div class="chip-btns ranking-type-toggle">
            <button type="button" class="chip-btn ranking-type-chip" :class="{ active: rankingType === 'gainers' }" @click="rankingType = 'gainers'">漲幅</button>
            <button type="button" class="chip-btn ranking-type-chip" :class="{ active: rankingType === 'losers' }" @click="rankingType = 'losers'">跌幅</button>
          </div>
        </div>

        <div class="ret-control-group">
          <span class="ret-control-label">市場</span>
          <div class="chip-btns ranking-period-toggle">
            <button type="button" class="chip-btn period-chip" :class="{ active: market === 'both' }" @click="market = 'both'">市場</button>
            <button type="button" class="chip-btn period-chip" :class="{ active: market === 'twse' }" @click="market = 'twse'">上市</button>
            <button type="button" class="chip-btn period-chip" :class="{ active: market === 'tpex' }" @click="market = 'tpex'">上櫃</button>
          </div>
        </div>
      </div>

      <div class="ret-panel__filters">
        <div class="ret-select">
          <span class="ret-select__label">權證類型</span>
          <div class="chip-btns ranking-period-toggle ret-select__chips">
            <button
              v-for="item in TYPE_OPTIONS"
              :key="item.value || 'all'"
              type="button"
              class="chip-btn period-chip"
              :class="{ active: heatType === item.value }"
              @click="heatType = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
        <div class="ret-select">
          <span class="ret-select__label">最低成交量</span>
          <div class="chip-btns ranking-period-toggle ret-select__chips">
            <button
              v-for="item in MIN_VOLUME_OPTIONS"
              :key="item.value || 'none'"
              type="button"
              class="chip-btn period-chip"
              :class="{ active: minVolume === item.value }"
              @click="minVolume = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
        <div class="ret-select">
          <span class="ret-select__label">到期天數</span>
          <div class="chip-btns ranking-period-toggle ret-select__chips">
            <button
              v-for="item in EXPIRY_OPTIONS"
              :key="item.value || 'none'"
              type="button"
              class="chip-btn period-chip"
              :class="{ active: expiryBucket === item.value }"
              @click="expiryBucket = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
      </div>

      <div v-if="loading" class="ret-empty muted">載入排行…</div>
      <div v-else-if="!filteredRows.length" class="ret-empty muted">
        {{ errorText || '目前沒有符合條件的排行資料' }}
      </div>
      <div v-else class="ret-table">
        <div class="ret-table__head">
          <span>排名</span>
          <span>權證代號／名稱</span>
          <span>報酬率 {{ rankingType === 'losers' ? '↑' : '↓' }}</span>
        </div>
        <button
          v-for="row in filteredRows"
          :key="`${row.market}-${row.warrant_code}`"
          type="button"
          class="ret-row"
          :class="{ 'is-selected': selectedCode === row.warrant_code }"
          @click="emit('select', row)"
        >
          <span class="ret-row__star" @click.stop="emit('toggle-star', row)">{{ isStarred(row) ? '★' : '☆' }}</span>
          <span class="ret-row__rank" :class="{ 'is-podium': row._displayRank <= 3 }">{{ rankBadge(row._displayRank) }}</span>
          <span class="ret-row__main">
            <span class="ret-row__code-line">
              <strong class="mono">{{ row.warrant_code }}</strong>
              <span
                v-if="warrantTypeLabel(row)"
                class="tag ret-row__type"
                :class="isPutWarrant(row) ? 'put' : 'call'"
              >{{ warrantTypeLabel(row) }}</span>
            </span>
            <span class="ret-row__name">{{ row.warrant_name }}</span>
          </span>
          <span class="ret-row__pct" :class="Number(row.change_pct) >= 0 ? 'is-up' : 'is-down'">
            {{ fmtSignedPct(row.change_pct) }}
          </span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ret-section {
  display: grid;
  gap: 0.8rem;
  margin-bottom: 1rem;
}
.ret-hero,
.ret-panel {
  border-radius: 22px;
  border: 1px solid rgba(232, 201, 138, 0.3);
  background:
    radial-gradient(circle at top left, rgba(232, 201, 138, 0.12), transparent 26%),
    linear-gradient(180deg, rgba(16, 24, 40, 0.98), rgba(7, 12, 24, 0.96));
  box-shadow:
    0 18px 42px rgba(0, 0, 0, 0.24),
    inset 0 1px 0 rgba(255, 248, 230, 0.08);
}
.ret-hero {
  padding: 1rem 1.1rem 0.9rem;
  display: grid;
  gap: 0.75rem;
}
.ret-hero__title {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
}
.ret-hero__icon {
  width: 3rem;
  height: 3rem;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(232, 201, 138, 0.3);
  background: radial-gradient(circle at center, rgba(232, 201, 138, 0.22), rgba(8, 15, 28, 0.12));
  color: #e8c98a;
  box-shadow: 0 0 16px rgba(212, 175, 110, 0.2);
}
.ret-hero__icon i {
  font-size: 1.45rem;
}
.ret-hero h2 {
  margin: 0;
  font-size: 2.1rem;
  color: #f7edd4;
  letter-spacing: 0.04em;
}
.ret-hero p {
  margin: 0.28rem 0 0;
  color: rgba(255, 248, 230, 0.82);
  font-size: 1rem;
}
.ret-hero__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem 1.6rem;
  color: rgba(232, 201, 138, 0.82);
  font-size: 1rem;
}
.ret-hero__stats strong {
  color: #f7edd4;
  font-size: 1.18rem;
}
.ret-panel {
  padding: 0.95rem 1rem 1rem;
  display: grid;
  gap: 0.75rem;
}
.ret-panel__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.ret-date-picker {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}
.ret-date-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.7rem;
  width: fit-content;
  max-width: 100%;
  padding: 0.75rem 1rem;
  border-radius: 18px;
  border: 1px solid rgba(232, 201, 138, 0.34);
  background: linear-gradient(180deg, rgba(18, 27, 44, 0.95), rgba(8, 12, 22, 0.9));
  color: #f7edd4;
  font-size: 1rem;
  font-weight: 700;
}
.ret-date-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.ret-count {
  color: #f7edd4;
  font-size: 1.05rem;
}
.ret-panel__controls,
.ret-panel__filters {
  display: grid;
  gap: 0.6rem;
}
.ret-control-group {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex-wrap: wrap;
}
.ret-control-label,
.ret-select__label {
  color: #f3d9a4;
  font-size: 0.98rem;
  font-weight: 700;
  flex-shrink: 0;
}
.ret-select {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex-wrap: wrap;
}
.ret-select__chips {
  flex: 1;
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
.chip-btns {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.chip-btn {
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 201, 138, 0.68);
  border-radius: 999px;
  padding: 0.4rem 0.9rem;
  font-size: 0.9rem;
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
.ret-table {
  border: 1px solid rgba(232, 201, 138, 0.22);
  border-radius: 18px;
  overflow: hidden;
  background: rgba(6, 11, 22, 0.32);
}
.ret-table__head {
  display: grid;
  grid-template-columns: 7rem minmax(0, 1fr) 10rem;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  color: #f3d9a4;
  font-size: 1rem;
  font-weight: 700;
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.14), rgba(176, 138, 74, 0.06));
  border-bottom: 1px solid rgba(232, 201, 138, 0.16);
}
.ret-row {
  width: 100%;
  display: grid;
  grid-template-columns: 1.4rem 4.6rem minmax(0, 1fr) 10rem;
  align-items: center;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  border: 0;
  border-top: 1px solid rgba(232, 201, 138, 0.08);
  background: transparent;
  color: inherit;
  text-align: left;
}
.ret-row:first-of-type {
  border-top: 0;
}
.ret-row:hover,
.ret-row.is-selected {
  background: rgba(232, 201, 138, 0.06);
}
.ret-row__star {
  color: rgba(232, 201, 138, 0.58);
  font-size: 1.5rem;
  line-height: 1;
}
.ret-row__rank {
  color: #f7edd4;
  font-size: 2rem;
  font-weight: 800;
  letter-spacing: 0.02em;
}
.ret-row__rank.is-podium {
  font-size: 1.5rem;
}
.ret-row__main {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
}
.ret-row__code-line {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}
.ret-row__code-line strong {
  color: #f7edd4;
  font-size: 1.1rem;
}
.ret-row__type {
  font-size: 0.8rem;
  padding: 0.14rem 0.56rem;
}
.ret-row__name {
  color: #f7edd4;
  font-size: 0.98rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ret-row__pct {
  text-align: right;
  font-size: 1.2rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ret-row__pct.is-up {
  color: #f78f98;
}
.ret-row__pct.is-down {
  color: #9ee0c3;
}
.ret-empty {
  padding: 2.6rem 1rem;
  text-align: center;
}
@media (max-width: 768px) {
  .ret-hero,
  .ret-panel {
    border-radius: 18px;
    padding-left: 0.8rem;
    padding-right: 0.8rem;
  }
  .ret-hero h2 {
    font-size: 1.6rem;
  }
  .ret-hero p,
  .ret-hero__stats,
  .ret-count,
  .ret-control-label,
  .ret-select__label,
  .chip-btn {
    font-size: 0.88rem;
  }
  .ret-panel__top,
  .ret-control-group,
  .ret-select {
    align-items: flex-start;
    flex-direction: column;
  }
  .ret-table__head {
    grid-template-columns: 5rem minmax(0, 1fr) 6.8rem;
    font-size: 0.88rem;
    padding-inline: 0.7rem;
  }
  .ret-row {
    grid-template-columns: 1rem 3.1rem minmax(0, 1fr) 6.8rem;
    gap: 0.45rem;
    padding: 0.72rem 0.7rem;
  }
  .ret-row__rank {
    font-size: 1.5rem;
  }
  .ret-row__rank.is-podium {
    font-size: 1.16rem;
  }
  .ret-row__code-line strong {
    font-size: 0.95rem;
  }
  .ret-row__name {
    font-size: 0.86rem;
    white-space: normal;
  }
  .ret-row__pct {
    font-size: 1rem;
  }
}
</style>
