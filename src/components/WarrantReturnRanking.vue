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
  { value: '', label: '不限' },
  { value: '100', label: '100張↑' },
  { value: '500', label: '500張↑' },
  { value: '1000', label: '1000張↑' },
]
const EXPIRY_OPTIONS = [
  { value: '', label: '不限' },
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

function fmtSignedPct(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}

function fmtStat(n) {
  const v = Number(n)
  return Number.isFinite(v) ? v.toLocaleString() : '—'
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
    <div class="ret-card panel">
      <div class="ret-hero">
        <div class="ret-hero__title">
          <span class="ret-hero__icon" aria-hidden="true"><i class="fas fa-trophy"></i></span>
          <div>
            <h2>權證報酬排行</h2>
            <p>比較台股權證期間報酬，快速找出相對強弱的認購／認售標的。</p>
          </div>
        </div>
        <div class="ret-hero__stats">
          <span>主檔歷史總數 <strong>{{ fmtStat(stats?.total_master) }}</strong></span>
          <span>上市 <strong>{{ fmtStat(stats?.twse?.master_total) }}</strong></span>
          <span>上櫃 <strong>{{ fmtStat(stats?.tpex?.master_total) }}</strong></span>
        </div>
      </div>

      <div class="ret-toolbar">
        <div class="ret-toolbar__top">
          <div class="ret-date">
            <button type="button" class="ret-date__btn" @click="datesOpen = !datesOpen">
              <i class="far fa-calendar-alt" aria-hidden="true"></i>
              <span class="mono">{{ selectedDate || '—' }}</span>
              <i class="fas fa-chevron-down" aria-hidden="true"></i>
            </button>
            <div v-show="datesOpen" class="ret-date__list">
              <button
                v-for="d in dates"
                :key="d"
                type="button"
                class="chip-btn"
                :class="{ active: selectedDate === d }"
                @click="setDate(d)"
              >{{ d }}</button>
            </div>
          </div>
          <strong class="ret-count">共 {{ filteredRows.length.toLocaleString() }} 檔</strong>
        </div>

        <div class="ret-toolbar__row">
          <span class="ret-label">期別</span>
          <div class="gold-group">
            <button
              v-for="item in PERIOD_OPTIONS"
              :key="item.value"
              type="button"
              class="chip-btn"
              :class="{ active: period === item.value }"
              @click="period = item.value"
            >{{ item.label }}</button>
          </div>
          <span class="ret-label">榜別</span>
          <div class="gold-group">
            <button type="button" class="chip-btn" :class="{ active: rankingType === 'gainers' }" @click="rankingType = 'gainers'">漲幅</button>
            <button type="button" class="chip-btn" :class="{ active: rankingType === 'losers' }" @click="rankingType = 'losers'">跌幅</button>
          </div>
          <div class="gold-group">
            <button type="button" class="chip-btn" :class="{ active: market === 'both' }" @click="market = 'both'">市場</button>
            <button type="button" class="chip-btn" :class="{ active: market === 'twse' }" @click="market = 'twse'">上市</button>
            <button type="button" class="chip-btn" :class="{ active: market === 'tpex' }" @click="market = 'tpex'">上櫃</button>
          </div>
        </div>

        <div class="ret-toolbar__row ret-toolbar__row--extra">
          <span class="ret-label ret-label--purple">權證類型</span>
          <div class="purple-group">
            <button
              v-for="item in TYPE_OPTIONS"
              :key="item.value || 'all'"
              type="button"
              class="chip-btn chip-btn--purple"
              :class="{ active: heatType === item.value }"
              @click="heatType = item.value"
            >{{ item.label }}</button>
          </div>
          <span class="ret-label ret-label--purple">最低成交量</span>
          <div class="purple-group">
            <button
              v-for="item in MIN_VOLUME_OPTIONS"
              :key="item.value || 'vol'"
              type="button"
              class="chip-btn chip-btn--purple"
              :class="{ active: minVolume === item.value }"
              @click="minVolume = item.value"
            >{{ item.label }}</button>
          </div>
          <span class="ret-label ret-label--purple">到期天數</span>
          <div class="purple-group">
            <button
              v-for="item in EXPIRY_OPTIONS"
              :key="item.value || 'exp'"
              type="button"
              class="chip-btn chip-btn--purple"
              :class="{ active: expiryBucket === item.value }"
              @click="expiryBucket = item.value"
            >{{ item.label }}</button>
          </div>
        </div>
      </div>

      <div v-if="loading" class="ret-empty muted">載入排行…</div>
      <div v-else-if="!filteredRows.length" class="ret-empty muted">{{ errorText || '目前沒有符合條件的排行資料' }}</div>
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
          @click="emit('select', row, filteredRows)"
        >
          <span class="ret-row__star" @click.stop="emit('toggle-star', row)">{{ isStarred(row) ? '★' : '☆' }}</span>
          <span class="ret-row__rank" :class="`is-rank-${row._displayRank}`">
            <span v-if="row._displayRank <= 3" class="ret-medal" aria-hidden="true">
              <i class="fas fa-crown"></i>
            </span>
            {{ row._displayRank }}
          </span>
          <span class="ret-row__main">
            <span class="ret-row__code-line">
              <strong class="mono">{{ row.warrant_code }}</strong>
              <span
                v-if="warrantTypeLabel(row)"
                class="tag"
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
  gap: 0.85rem;
  margin-bottom: 1rem;
}
.ret-card {
  padding: 1.05rem 1.1rem 1.15rem;
  border-radius: 22px;
  border: 1px solid rgba(232, 201, 138, 0.34);
  background:
    radial-gradient(circle at top left, rgba(232, 201, 138, 0.16), transparent 28%),
    linear-gradient(180deg, #141d32 0%, #0a1222 55%, #070d18 100%);
  box-shadow:
    0 20px 44px rgba(0, 0, 0, 0.28),
    inset 0 1px 0 rgba(255, 248, 230, 0.1);
}
.ret-hero {
  display: grid;
  gap: 0.7rem;
  margin-bottom: 0.95rem;
}
.ret-hero__title {
  display: flex;
  align-items: flex-start;
  gap: 0.8rem;
}
.ret-hero__icon {
  width: 2.7rem;
  height: 2.7rem;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #f3d9a4;
  background: radial-gradient(circle at 30% 20%, rgba(255, 221, 140, 0.4), rgba(176, 138, 74, 0.12));
  border: 1px solid rgba(232, 201, 138, 0.4);
  box-shadow: 0 0 18px rgba(212, 175, 110, 0.28);
  flex-shrink: 0;
}
.ret-hero__icon i { font-size: 1.2rem; }
.ret-hero h2 {
  margin: 0;
  font-size: 1.7rem;
  color: #f6e7c4;
  letter-spacing: 0.04em;
  text-shadow: 0 0 18px rgba(232, 201, 138, 0.18);
}
.ret-hero p {
  margin: 0.28rem 0 0;
  color: rgba(247, 237, 212, 0.78);
  font-size: 0.95rem;
}
.ret-hero__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 1.35rem;
  color: rgba(232, 201, 138, 0.82);
  font-size: 0.95rem;
}
.ret-hero__stats strong {
  color: #f7edd4;
  font-size: 1.12rem;
  margin-left: 0.2rem;
}
.ret-toolbar {
  display: grid;
  gap: 0.65rem;
  margin-bottom: 0.85rem;
}
.ret-toolbar__top,
.ret-toolbar__row {
  display: flex;
  align-items: center;
  gap: 0.55rem 0.75rem;
  flex-wrap: wrap;
}
.ret-toolbar__top {
  justify-content: space-between;
}
.ret-date { display: grid; gap: 0.4rem; min-width: 0; }
.ret-date__btn {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.5rem 0.85rem;
  border-radius: 14px;
  border: 1px solid rgba(232, 201, 138, 0.38);
  background: linear-gradient(180deg, rgba(22, 32, 52, 0.96), rgba(8, 12, 22, 0.94));
  color: #f7edd4;
  font-weight: 700;
}
.ret-date__list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
.ret-count {
  color: #f7edd4;
  font-size: 1rem;
}
.ret-label {
  color: #f3d9a4;
  font-size: 0.9rem;
  font-weight: 700;
  flex-shrink: 0;
}
.ret-label--purple { color: #cbb6ff; }
.gold-group,
.purple-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 4px;
  border-radius: 14px;
}
.gold-group {
  border: 1px solid rgba(232, 201, 138, 0.28);
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.5) 0%, rgba(8, 15, 28, 0.9) 100%);
}
.purple-group {
  border: 1px solid rgba(167, 139, 250, 0.45);
  background: linear-gradient(180deg, rgba(54, 38, 88, 0.42) 0%, rgba(16, 12, 32, 0.88) 100%);
}
.chip-btn {
  border: 1px solid transparent;
  background: transparent;
  color: rgba(232, 201, 138, 0.72);
  border-radius: 999px;
  padding: 0.32rem 0.82rem;
  font-size: 0.86rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.chip-btn.active {
  color: #1a140c;
  border-color: rgba(232, 201, 138, 0.95);
  background: linear-gradient(180deg, #f0d7a0, #c49a52);
  box-shadow: 0 6px 16px rgba(212, 175, 110, 0.28);
}
.chip-btn--purple {
  color: rgba(203, 182, 255, 0.82);
}
.chip-btn--purple.active {
  color: #1a1030;
  border-color: rgba(196, 181, 253, 0.95);
  background: linear-gradient(180deg, #ddd6fe, #a78bfa);
  box-shadow: 0 6px 16px rgba(167, 139, 250, 0.28);
}
.ret-table {
  border: 1px solid rgba(232, 201, 138, 0.22);
  border-radius: 16px;
  overflow: hidden;
  background: rgba(6, 11, 22, 0.35);
}
.ret-table__head {
  display: grid;
  grid-template-columns: 6.6rem minmax(0, 1fr) 7.6rem;
  gap: 0.6rem;
  padding: 0.75rem 0.95rem;
  color: #f3d9a4;
  font-weight: 700;
  background: linear-gradient(180deg, rgba(232, 201, 138, 0.16), rgba(176, 138, 74, 0.06));
  border-bottom: 1px solid rgba(232, 201, 138, 0.16);
}
.ret-table__head span:last-child {
  text-align: right;
  color: #e8c98a;
}
.ret-row {
  width: 100%;
  display: grid;
  grid-template-columns: 1.6rem 4.4rem minmax(0, 1fr) 7.6rem;
  align-items: center;
  gap: 0.55rem;
  padding: 0.78rem 0.95rem;
  border: 0;
  border-top: 1px solid rgba(232, 201, 138, 0.08);
  background: transparent;
  color: inherit;
  text-align: left;
  border-radius: 0;
}
.ret-row:hover,
.ret-row.is-selected {
  background: rgba(232, 201, 138, 0.07);
}
.ret-row__star {
  color: rgba(232, 201, 138, 0.55);
  font-size: 1.35rem;
  line-height: 1;
}
.ret-row__rank {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  color: #f7edd4;
  font-size: 1.45rem;
  font-weight: 800;
}
.ret-medal {
  width: 1.35rem;
  height: 1.35rem;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.7rem;
}
.is-rank-1 { color: #f6d76a; }
.is-rank-1 .ret-medal { background: linear-gradient(180deg, #ffe38a, #c9a227); color: #3a2a08; }
.is-rank-2 { color: #d7dde8; }
.is-rank-2 .ret-medal { background: linear-gradient(180deg, #f2f4f8, #9aa3b2); color: #2a3038; }
.is-rank-3 { color: #e0b48a; }
.is-rank-3 .ret-medal { background: linear-gradient(180deg, #f0c39a, #b0723a); color: #3a2412; }
.ret-row__main {
  display: grid;
  gap: 0.12rem;
  min-width: 0;
}
.ret-row__code-line {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}
.ret-row__code-line strong {
  color: #f7edd4;
  font-size: 1.05rem;
}
.ret-row__name {
  color: rgba(247, 237, 212, 0.86);
  font-size: 0.9rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ret-row__pct {
  text-align: right;
  font-size: 1.28rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.ret-row__pct.is-up { color: #ff8b96; }
.ret-row__pct.is-down { color: #6ee7b7; }
.ret-empty {
  padding: 2.4rem 1rem;
  text-align: center;
}
@media (max-width: 768px) {
  .ret-hero h2 { font-size: 1.35rem; }
  .ret-hero p,
  .ret-hero__stats,
  .ret-count,
  .chip-btn { font-size: 0.84rem; }
  .ret-toolbar__top,
  .ret-toolbar__row { align-items: flex-start; }
  .ret-table {
    border-radius: 12px;
  }
  .ret-table__head {
    grid-template-columns: 2.4rem minmax(0, 1fr) 4.8rem;
    padding: 0.4rem 0.55rem 0.4rem 2.05rem;
    font-size: 0.74rem;
  }
  .ret-row {
    grid-template-columns: 1.15rem 1.7rem minmax(0, 1fr) 4.8rem;
    gap: 0.28rem;
    padding: 0.36rem 0.5rem;
    min-height: 2.35rem;
  }
  .ret-row__star { font-size: 0.98rem; }
  .ret-row__rank { font-size: 0.92rem; font-weight: 700; }
  .ret-medal { display: none; }
  .ret-row__main {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }
  .ret-row__code-line { flex-shrink: 0; }
  .ret-row__code-line strong { font-size: 0.88rem; }
  .ret-row__name {
    flex: 1;
    min-width: 0;
    font-size: 0.78rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ret-row__pct { font-size: 0.9rem; font-weight: 700; }
}
</style>
