import { isPutWarrant } from './warrantDisplay.js'
import { normalizeStockCodeQuery } from './masterSearchMatch.js'

export function computeMoneynessPct(row, underlyingClose) {
  const k = Number(row?.latest_exercise_price)
  const s = Number(underlyingClose)
  if (!Number.isFinite(k) || k === 0 || !Number.isFinite(s)) return null
  if (isPutWarrant(row)) return ((k - s) / k) * 100
  return ((s - k) / k) * 100
}

export function computeNominalLeverage(row, underlyingClose) {
  const s = Number(underlyingClose)
  const w = Number(row?.close_price)
  const ratio = Number(row?.latest_exercise_ratio)
  if (!Number.isFinite(s) || !Number.isFinite(w) || w === 0 || !Number.isFinite(ratio)) return null
  return (s * ratio) / w
}

export function enrichRowWithOneClickMetrics(row, underlyingClose) {
  const moneyness_pct = computeMoneynessPct(row, underlyingClose)
  const nominal_leverage = computeNominalLeverage(row, underlyingClose)
  return {
    ...row,
    underlying_close: underlyingClose,
    moneyness_pct,
    nominal_leverage,
  }
}

/** 價內外／名目槓桿在 API 修復前由前端用標的現價計算 */
export function filterRowsForOneClick(rows, params, underlyingClose) {
  const s = Number(underlyingClose)
  if (!Number.isFinite(s)) return []

  const abs = Math.abs(Number(params?.moneynessAbs) || 0)
  const daysMin = Number(params?.daysMin)
  const closeMin = Number(params?.closeMin)
  const avgMin = Number(params?.avgVolumeMin)
  const gMin = Number(params?.gearingMin)
  const gMax = Number(params?.gearingMax)

  return (rows || [])
    .map((row) => enrichRowWithOneClickMetrics(row, s))
    .filter((row) => {
      const days = Number(row?.days_to_expiry)
      if (Number.isFinite(daysMin) && !(days >= daysMin)) return false

      const close = Number(row?.close_price)
      if (Number.isFinite(closeMin) && !(close >= closeMin)) return false

      const avg = Number(row?.avg_volume_5)
      if (Number.isFinite(avgMin) && !(avg >= avgMin)) return false

      const m = row.moneyness_pct
      if (m == null || m < -abs || m > abs) return false

      const g = row.nominal_leverage
      if (g == null) return false
      if (Number.isFinite(gMin) && g < gMin) return false
      if (Number.isFinite(gMax) && g > gMax) return false

      return true
    })
    .sort((a, b) => (Number(b.avg_volume_5) || 0) - (Number(a.avg_volume_5) || 0))
}

export function underlyingSymbolCandidates(code) {
  const base = normalizeStockCodeQuery(code).replace(/\./g, '')
  if (!base) return []
  return [`${base}.TW`, `${base}.TWO`, base]
}