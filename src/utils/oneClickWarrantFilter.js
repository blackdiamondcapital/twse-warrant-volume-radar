const STORAGE_KEY = 'quantgems_warrant_one_click'

export const ONE_CLICK_DEFAULTS = {
  daysMin: 90,
  moneynessAbs: 10,
  closeMin: 0.5,
  avgVolumeDays: 5,
  avgVolumeMin: 100,
  gearingMin: 3,
  gearingMax: 8,
}

function numOr(v, fallback) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function loadOneClickParams() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...ONE_CLICK_DEFAULTS }
    const parsed = JSON.parse(raw)
    return {
      daysMin: numOr(parsed.daysMin, ONE_CLICK_DEFAULTS.daysMin),
      moneynessAbs: numOr(parsed.moneynessAbs, ONE_CLICK_DEFAULTS.moneynessAbs),
      closeMin: numOr(parsed.closeMin, ONE_CLICK_DEFAULTS.closeMin),
      avgVolumeDays: numOr(parsed.avgVolumeDays, ONE_CLICK_DEFAULTS.avgVolumeDays),
      avgVolumeMin: numOr(parsed.avgVolumeMin, ONE_CLICK_DEFAULTS.avgVolumeMin),
      gearingMin: numOr(parsed.gearingMin, ONE_CLICK_DEFAULTS.gearingMin),
      gearingMax: numOr(parsed.gearingMax, ONE_CLICK_DEFAULTS.gearingMax),
    }
  } catch {
    return { ...ONE_CLICK_DEFAULTS }
  }
}

export function saveOneClickParams(params) {
  const next = {
    daysMin: numOr(params?.daysMin, ONE_CLICK_DEFAULTS.daysMin),
    moneynessAbs: numOr(params?.moneynessAbs, ONE_CLICK_DEFAULTS.moneynessAbs),
    closeMin: numOr(params?.closeMin, ONE_CLICK_DEFAULTS.closeMin),
    avgVolumeDays: numOr(params?.avgVolumeDays, ONE_CLICK_DEFAULTS.avgVolumeDays),
    avgVolumeMin: numOr(params?.avgVolumeMin, ONE_CLICK_DEFAULTS.avgVolumeMin),
    gearingMin: numOr(params?.gearingMin, ONE_CLICK_DEFAULTS.gearingMin),
    gearingMax: numOr(params?.gearingMax, ONE_CLICK_DEFAULTS.gearingMax),
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  return next
}
