import { describe, expect, it } from 'vitest'
import { documented, pollTotal, verdicts } from '../scripts/check-noaa-live.mjs'

const FLARES = '/json/goes/primary/xray-flares-7-day.json'
const ALERTS = '/products/alerts.json'
const XRAYS = '/json/goes/primary/xrays-6-hour.json'

/** The wire sizes of the 2026-12-21 drift run, a week with few flares. */
const QUIET_WEEK: Record<string, number> = {
  '/products/noaa-scales.json': 211,
  '/json/goes/primary/xray-flares-latest.json': 421,
  [FLARES]: 1126,
  '/products/noaa-planetary-k-index-forecast.json': 494,
  '/products/summary/solar-wind-speed.json': 59,
  '/products/summary/solar-wind-mag-field.json': 60,
  [XRAYS]: 23859,
  '/json/goes/primary/integral-protons-6-hour.json': 7578,
  [ALERTS]: 2765,
  '/json/f107_cm_flux.json': 1229,
  '/json/ovation_aurora_latest.json': 151245,
  '/text/drap_global_frequencies.txt': 1024,
  '/text/advisory-outlook.txt': 480,
  '/text/27-day-outlook.txt': 467,
  '/text/wwv.txt': 345,
  '/text/daily-solar-indices.txt': 779
}

const expected = documented()

function judge(changed: Record<string, number> = {}) {
  const results = Object.entries({ ...QUIET_WEEK, ...changed }).map(
    ([path, wire]) => ({ path, wire, status: 200, failure: null })
  )
  return {
    rows: verdicts(results, expected),
    total: pollTotal(results, expected)
  }
}

describe('the drift check', () => {
  it('passes the 2026-12-21 sizes', () => {
    const { rows, total } = judge()
    expect(rows.drift).toBe(false)
    expect(total.drift).toBe(false)
  })

  it('passes empty event lists, alone and in the total', () => {
    const { rows, total } = judge({ [FLARES]: 2, [ALERTS]: 2 })
    expect(rows.drift).toBe(false)
    expect(total.drift).toBe(false)
  })

  it.each([FLARES, ALERTS])('still fails an oversized %s', (path) => {
    const { rows } = judge({ [path]: expected.rows[path].high * 1.6 })
    expect(rows.drift).toBe(true)
  })

  it('still fails an oversized poll', () => {
    const { total } = judge({ [FLARES]: 20000 })
    expect(total.drift).toBe(true)
  })

  it('keeps the lower limit on every other endpoint', () => {
    const { rows } = judge({ [XRAYS]: 5000 })
    expect(rows.drift).toBe(true)
  })
})
