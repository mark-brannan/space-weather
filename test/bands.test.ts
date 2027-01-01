import { describe, expect, it } from 'vitest'
import {
  DRAP_WIRE_BYTES,
  FOT_RATIO,
  MARINE_BANDS,
  VERDICT_LABEL,
  absorptionBounds,
  bandConditions,
  bandPanelMarkup,
  bandVerdict,
  flareCutoffHz,
  groupVerdict,
  noonAndMidnight
} from '../public/bands.js'
import { DRAP } from '../src/endpoints.js'

const leaf = (value: unknown) => ({ value, timestamp: '2026-08-26T12:00:00Z' })

// Equator, equinox, longitude 0: local noon and UTC noon coincide, so the
// sun's own position is trivial to reason about without floating-point
// solar-geometry arithmetic leaking into the assertions.
const NOON_UTC = new Date('2026-03-20T12:00:00Z')
const equator = { latitude: 0, longitude: 0 }
const eightMHz = MARINE_BANDS.find((b) => b.label === '8 MHz')!.bands[0][1]

describe('bandVerdict: one band against one window', () => {
  it('is poor when the D-RAP floor has reached the band', () => {
    expect(
      bandVerdict(7_000_000, { floorHz: 7_000_000, ceilingHz: 14_000_000 })
    ).toEqual({
      verdict: 'poor',
      reason: 'absorbed'
    })
    // Floor above the band absorbs it too -- "reached" means "at or past".
    expect(
      bandVerdict(7_000_000, { floorHz: 9_000_000, ceilingHz: 14_000_000 })!
        .reason
    ).toBe('absorbed')
  })

  it('is poor above the MUF, with no floor in play', () => {
    expect(
      bandVerdict(14_000_000, { floorHz: null, ceilingHz: 10_000_000 })
    ).toEqual({
      verdict: 'poor',
      reason: 'above-muf'
    })
  })

  it('is fair in the top 15% under the MUF, including exactly at the MUF', () => {
    const ceilingHz = 10_000_000
    expect(bandVerdict(ceilingHz, { floorHz: null, ceilingHz })!.reason).toBe(
      'near-muf'
    )
    expect(
      bandVerdict(ceilingHz * FOT_RATIO + 1, { floorHz: null, ceilingHz })!
        .reason
    ).toBe('near-muf')
  })

  it('is good at or under FOT_RATIO x MUF, above the floor', () => {
    const ceilingHz = 10_000_000
    const judged = bandVerdict(ceilingHz * FOT_RATIO, {
      floorHz: null,
      ceilingHz
    })
    expect(judged).toEqual({ verdict: 'good', reason: 'window' })
    expect(bandVerdict(1_000, { floorHz: null, ceilingHz })!.verdict).toBe(
      'good'
    )
  })

  it('makes no claim with no ceiling, or a non-finite band', () => {
    expect(
      bandVerdict(7_000_000, { floorHz: null, ceilingHz: null })
    ).toBeNull()
    expect(
      bandVerdict(NaN, { floorHz: null, ceilingHz: 10_000_000 })
    ).toBeNull()
  })
})

describe('groupVerdict: a group reads as its best band', () => {
  const window = { floorHz: 5_000_000, ceilingHz: 8_000_000 }
  const group = {
    label: 'test',
    bands: [
      ['low', 3_000_000], // under the floor: poor/absorbed
      ['high', 9_000_000] // above the ceiling: poor/above-muf
    ] as [string, number][]
  }

  it('ranks good over fair over poor', () => {
    const mixed = {
      label: 'mixed',
      bands: [
        ['poor-band', 3_000_000],
        ['good-band', 6_000_000]
      ] as [string, number][]
    }
    expect(groupVerdict(mixed, window)).toEqual({
      verdict: 'good',
      reason: 'window',
      band: 'good-band'
    })
  })

  it('is null only when every band in the group is unjudged', () => {
    expect(groupVerdict(group, { floorHz: null, ceilingHz: null })).toBeNull()
    // Both bands here ARE judged (both poor), so the group still reports one.
    expect(groupVerdict(group, window)).not.toBeNull()
  })
})

describe('noonAndMidnight: the two instants the columns are taken at', () => {
  it('is 12 hours apart, offset from UTC noon by the longitude', () => {
    // Eastern US, UTC-5: local noon is 17:00 UTC.
    const { noon, midnight } = noonAndMidnight(
      -75,
      new Date('2026-01-15T23:00:00Z')
    )
    expect(noon.toISOString()).toBe('2026-01-15T17:00:00.000Z')
    expect(midnight.toISOString()).toBe('2026-01-16T05:00:00.000Z')
  })

  it('takes the UTC day of `at`, not the instant within it', () => {
    const early = noonAndMidnight(0, new Date('2026-01-15T00:00:01Z'))
    const late = noonAndMidnight(0, new Date('2026-01-15T23:59:59Z'))
    expect(early.noon.toISOString()).toBe(late.noon.toISOString())
  })
})

describe('bandConditions: day/night columns', () => {
  const data = {
    f107: leaf(150),
    kp: { observed: leaf(0) },
    position: leaf(equator)
  }

  it('labels the columns, at local noon and midnight', () => {
    const { columns } = bandConditions(data, NOON_UTC)
    expect(columns.map((c) => c.key)).toEqual(['day', 'night'])
    expect(columns.map((c) => c.label)).toEqual(['Day', 'Tonight'])
    const { noon, midnight } = noonAndMidnight(0, NOON_UTC)
    expect(columns[0].at).toEqual(noon)
    expect(columns[1].at).toEqual(midnight)
  })

  it('names the next daylight by the solar day it falls in', () => {
    const labels = (iso: string, longitude = 0) =>
      bandConditions(
        { ...data, position: leaf({ latitude: 0, longitude }) },
        new Date(iso)
      ).columns.map((c) => c.label)
    expect(labels('2026-03-20T22:00:00Z')).toEqual(['Tomorrow', 'Night'])
    expect(labels('2026-03-20T02:00:00Z')).toEqual(['Today', 'Night'])
    // 08:00 UTC is 22:00 solar time the evening before, at 150 W.
    expect(labels('2026-03-20T08:00:00Z', -150)).toEqual(['Tomorrow', 'Night'])
  })

  it('marks the column the vessel is currently in, and only one of them', () => {
    const { columns } = bandConditions(data, NOON_UTC)
    expect(columns.filter((c) => c.current)).toHaveLength(1)
    expect(columns.find((c) => c.key === 'day')!.current).toBe(true)

    const midnightUtc = new Date('2026-03-20T00:00:00Z')
    const atNight = bandConditions(data, midnightUtc)
    expect(atNight.columns.find((c) => c.key === 'night')!.current).toBe(true)
  })

  it('gives every column a modelled ceiling, day warmer than night', () => {
    const { columns } = bandConditions(data, NOON_UTC)
    const [day, night] = columns
    expect(day.ceilingHz).toBeGreaterThan(0)
    expect(night.ceilingHz).toBeGreaterThan(0)
    expect(day.ceilingHz).toBeGreaterThan(night.ceilingHz)
    expect(day.ceilingEstimated).toBe(true)
    expect(night.ceilingEstimated).toBe(true)
  })
})

describe('bandConditions: the D-RAP floor applies only to the current column', () => {
  const dayCutoff = eightMHz + 500_000 // just above the 8 MHz marine edge
  const data = {
    f107: leaf(150),
    kp: { observed: leaf(0) },
    position: leaf(equator),
    drap: { highest_affected_frequency: leaf(dayCutoff) }
  }

  it('absorbs the band in the current column but not the other one', () => {
    const { columns, marine } = bandConditions(data, NOON_UTC) // day is current
    const day = columns.find((c) => c.key === 'day')!
    const night = columns.find((c) => c.key === 'night')!
    expect(day.floorHz).toBe(dayCutoff)
    expect(day.floorMeasured).toBe(true)
    expect(night.floorHz).toBeNull()
    expect(night.floorMeasured).toBe(false)

    const row = marine.find((r) => r.label === '8 MHz')!
    expect(row.cells[0]).toEqual({
      verdict: 'poor',
      reason: 'absorbed',
      band: '8 MHz'
    })
    // Same frequency, night column: no floor reading applies, so absorption
    // cannot be the reason even though the D-RAP cutoff is published.
    expect(row.cells[1]?.reason).not.toBe('absorbed')
  })

  it('prefers a measured MUF over the estimate, only in the current column', () => {
    const measuredMufHz = 12_000_000
    const withMuf = bandConditions(
      { ...data, muf: leaf(measuredMufHz) },
      NOON_UTC
    )
    const [day, night] = withMuf.columns
    expect(day.ceilingHz).toBe(measuredMufHz)
    expect(day.ceilingEstimated).toBe(false)
    expect(night.ceilingEstimated).toBe(true)
  })
})

describe('bandConditions: proton note is additive, never changes a cell', () => {
  const base = {
    f107: leaf(150),
    kp: { observed: leaf(0) },
    position: leaf(equator),
    drap: { highest_affected_frequency: leaf(eightMHz + 500_000) }
  }

  it('flips the polar note at 10 pfu and nowhere else', () => {
    const below = bandConditions(
      { ...base, protonFlux: leaf(9.9 * 1e4) },
      NOON_UTC
    )
    const atThreshold = bandConditions(
      { ...base, protonFlux: leaf(10 * 1e4) },
      NOON_UTC
    )
    expect(below.polarPathsDegraded).toBe(false)
    expect(atThreshold.polarPathsDegraded).toBe(true)
    // Everything that feeds a cell is untouched by the proton reading.
    expect(atThreshold.ham).toEqual(below.ham)
    expect(atThreshold.marine).toEqual(below.marine)
    expect(atThreshold.columns.map((c) => c.ceilingHz)).toEqual(
      below.columns.map((c) => c.ceilingHz)
    )
  })

  it('is false with no proton reading at all', () => {
    expect(bandConditions(base, NOON_UTC).polarPathsDegraded).toBe(false)
  })
})

describe('bandConditions: missing inputs degrade to an empty state, never NaN', () => {
  it('has nothing at all with no data', () => {
    const conditions = bandConditions({}, NOON_UTC)
    expect(conditions.available).toBe(false)
    expect(conditions.columns).toEqual([])
    expect(conditions.missing.sort()).toEqual(['a position fix', 'solar flux'])
    expect(
      conditions.ham.every((row) => row.cells.every((c) => c === null))
    ).toBe(true)
    expect(
      conditions.marine.every((row) => row.cells.every((c) => c === null))
    ).toBe(true)
    expect(JSON.stringify(conditions)).not.toMatch(/NaN/)
  })

  it('names only the input actually missing', () => {
    const noPosition = bandConditions({ f107: leaf(150) }, NOON_UTC)
    expect(noPosition.missing).toEqual(['a position fix'])

    const noFlux = bandConditions({ position: leaf(equator) }, NOON_UTC)
    expect(noFlux.available).toBe(false)
    expect(noFlux.missing).toEqual(['solar flux'])
  })

  it('does not blow up on a partial position, and still reports no position', () => {
    const conditions = bandConditions(
      { f107: leaf(150), position: leaf({ latitude: 47.6 }) },
      NOON_UTC
    )
    expect(conditions.available).toBe(false)
    expect(JSON.stringify(conditions)).not.toMatch(/NaN/)
  })

  it('leaves a cell unjudged, not guessed, in a column with no ceiling at all', () => {
    // Measured MUF covers the current (day) column; nothing covers night
    // because there is no F10.7 to model it from.
    const conditions = bandConditions(
      {
        position: leaf(equator),
        muf: leaf(21_000_000)
      },
      NOON_UTC
    )
    const [day, night] = conditions.columns
    expect(day.ceilingHz).toBe(21_000_000)
    expect(night.ceilingHz).toBeNull()
    const row = conditions.marine.find((r) => r.label === '8 MHz')!
    expect(row.cells[0]).not.toBeNull()
    expect(row.cells[1]).toBeNull()
    expect(JSON.stringify(conditions)).not.toMatch(/NaN/)
  })
})

describe('bandPanelMarkup', () => {
  const populated = {
    f107: leaf(150),
    kp: { observed: leaf(0) },
    position: leaf(equator),
    drap: { highest_affected_frequency: leaf(eightMHz + 500_000) }
  }

  it('renders the empty state by what is missing, with no table', () => {
    const markup = bandPanelMarkup(bandConditions({}, NOON_UTC))
    expect(markup).toContain('Needs')
    expect(markup).toContain('solar flux')
    expect(markup).toContain('a position fix')
    expect(markup).not.toContain('<table')
  })

  it('prints the verdict word in every judged cell, not just its colour', () => {
    const markup = bandPanelMarkup(bandConditions(populated, NOON_UTC))
    expect(markup).toContain(VERDICT_LABEL.poor)
    for (const word of Object.values(VERDICT_LABEL)) {
      expect(markup.includes(word) || markup.includes('bc-none')).toBe(true)
    }
  })

  it('marks the current column "now" and notes the other is ceiling-only', () => {
    const markup = bandPanelMarkup(bandConditions(populated, NOON_UTC))
    expect(markup).toContain('bc-now-tag')
    expect(markup).toContain('ceiling only')
  })

  it('shows the polar-paths note only when a proton event is in progress', () => {
    const quiet = bandPanelMarkup(bandConditions(populated, NOON_UTC))
    const stormy = bandPanelMarkup(
      bandConditions({ ...populated, protonFlux: leaf(10 * 1e4) }, NOON_UTC)
    )
    expect(quiet).not.toContain('Proton event')
    expect(stormy).toContain('Proton event')
  })

  it('draws an unjudged cell as a dash, not a guessed verdict', () => {
    const conditions = bandConditions(
      { position: leaf(equator), muf: leaf(21_000_000) },
      NOON_UTC
    )
    const markup = bandPanelMarkup(conditions)
    expect(markup).toContain('bc-none')
    expect(markup).toContain('&mdash;')
  })

  it('prints the asOf note, stale or not, only when one is given', () => {
    const conditions = bandConditions(populated, NOON_UTC)
    const fresh = bandPanelMarkup(conditions, {
      text: '12:00 UTC',
      stale: false
    })
    const stale = bandPanelMarkup(conditions, {
      text: '02:00 UTC',
      stale: true
    })
    const none = bandPanelMarkup(conditions, null)
    expect(fresh).toContain('12:00 UTC')
    expect(fresh).not.toContain('class="stale"')
    expect(stale).toContain('class="stale"')
    expect(none).not.toContain('Oldest input')
  })
})

describe('flareCutoffHz: NOAA D-RAP relation for a flare', () => {
  it("matches NOAA's own list under the sun", () => {
    // M1 and X1 on NOAA's D-RAP documentation page. Its M5 and X5 entries are
    // rounded: 20 and 30 MHz, where its formula gives 22 and 32.
    for (const [flux, mhz] of [
      [1e-5, 15],
      [1e-4, 25]
    ])
      expect(flareCutoffHz(flux, 1) / 1e6).toBeCloseTo(mhz, 1)
  })

  it('tapers with the sun and is zero from the terminator on', () => {
    expect(flareCutoffHz(1e-4, 0.5) / 1e6).toBeCloseTo(25 * 0.5 ** 0.75, 6)
    expect(flareCutoffHz(1e-4, 0)).toBe(0)
    expect(flareCutoffHz(1e-4, -0.5)).toBe(0)
    expect(flareCutoffHz(0, 1)).toBe(0)
  })
})

describe('absorptionBounds: what a flare level proves about the floor', () => {
  const under = { ...equator, at: NOON_UTC }
  const inMhz = (bounds: number[]) => bounds.map((hz) => Math.round(hz / 1e6))

  it('brackets an R level by the flux it starts at and the next one', () => {
    expect(inMhz(absorptionBounds({ ...under, rLevel: 0 }))).toEqual([0, 15])
    expect(inMhz(absorptionBounds({ ...under, rLevel: 3 }))).toEqual([25, 35])
    expect(absorptionBounds({ ...under, rLevel: 5 })[1]).toBe(Infinity)
  })

  it('is one figure with a measured flux, and open with neither', () => {
    const [low, high] = absorptionBounds({ ...under, fluxWm2: 1e-4 })
    expect(low).toBe(high)
    expect(absorptionBounds(under)).toEqual([0, Infinity])
  })

  it('clears the night side, except near a pole in a proton event', () => {
    const night = { ...equator, at: new Date('2026-03-20T00:00:00Z') }
    expect(absorptionBounds(night)).toEqual([0, 0])
    expect(absorptionBounds({ ...night, sLevel: 2 })).toEqual([0, 0])
    expect(absorptionBounds({ ...night, latitude: 70, sLevel: 2 })).toEqual([
      0,
      Infinity
    ])
  })
})

describe('bandConditions: no D-RAP reading is never a clean bill', () => {
  const at = (value: unknown, minutesAgo = 10) => ({
    value,
    timestamp: new Date(NOON_UTC.getTime() - minutesAgo * 60_000).toISOString()
  })
  const base = {
    f107: leaf(220),
    kp: { observed: leaf(0) },
    position: leaf(equator)
  }
  const dayCells = (extra: object) => {
    const conditions = bandConditions({ ...base, ...extra }, NOON_UTC)
    return Object.fromEntries(
      [...conditions.ham, ...conditions.marine].map((row) => [
        row.label,
        row.cells[0]?.verdict
      ])
    )
  }

  it('is poor through 22 MHz in an R3 blackout under the sun', () => {
    const cells = dayCells({ scalesNow: { R: at(3) } })
    for (const band of MARINE_BANDS) expect(cells[band.label]).toBe('poor')
    expect(cells['80–40 m']).toBe('poor')
  })

  it('is unsure, not good, with nothing to judge absorption by', () => {
    for (const cells of [
      dayCells({}),
      dayCells({ scalesNow: { R: at(0, 180) } })
    ])
      expect(cells['8 MHz']).toBe('unsure')
  })

  it('at R0 is unsure only where a flare below M1 could reach', () => {
    const cells = dayCells({ scalesNow: { R: at(0) } })
    expect(cells['8 MHz']).toBe('unsure')
    expect(cells['22 MHz']).toBe('good')
  })

  it('takes the newer of the X-ray flux and the R level', () => {
    const quiet = 1e-7
    const scalesNow = { R: at(3, 10) }
    expect(dayCells({ scalesNow, xrayFlux: at(quiet, 1) })['8 MHz']).toBe(
      'good'
    )
    expect(dayCells({ scalesNow, xrayFlux: at(quiet, 60) })['8 MHz']).toBe(
      'poor'
    )
  })

  it('leaves the verdicts to D-RAP whenever it has a reading', () => {
    const drap = { highest_affected_frequency: leaf(0) }
    expect(dayCells({ drap, scalesNow: { R: at(3) } })['8 MHz']).toBe('good')
  })

  it('says in the panel that absorption was estimated', () => {
    const scalesNow = { R: at(0) }
    const without = bandPanelMarkup(
      bandConditions({ ...base, scalesNow }, NOON_UTC)
    )
    expect(without).toContain('>Unsure</td>')
    expect(without).toContain('No radio blackout now.')
    expect(without).not.toContain('D-RAP is read')
    const drap = { highest_affected_frequency: leaf(0) }
    const withDrap = bandPanelMarkup(
      bandConditions({ ...base, drap }, NOON_UTC)
    )
    expect(withDrap).not.toContain('radio blackout now')
  })
})

describe('bandConditions: a proton event near the pole', () => {
  const polar = (extra: object, latitude = 65) =>
    bandConditions(
      {
        f107: leaf(220),
        kp: { observed: leaf(0) },
        position: leaf({ latitude, longitude: 0 }),
        scalesNow: { S: leaf(2) },
        ...extra
      },
      NOON_UTC
    )
  const tonight = (conditions: ReturnType<typeof polar>) =>
    [...conditions.ham, ...conditions.marine].map((r) => r.cells[1]?.verdict)

  it('leaves no band Good or Fair in the forecast column', () => {
    expect(tonight(polar({}))).toContain('unsure')
    for (const verdict of tonight(polar({})))
      expect(['unsure', 'poor']).toContain(verdict)
  })

  it('does so with a D-RAP reading too, which speaks only for now', () => {
    const drap = { highest_affected_frequency: leaf(0) }
    expect(tonight(polar({ drap }))).toContain('unsure')
    expect(bandPanelMarkup(polar({ drap }))).toContain(
      'Tonight: may be absorbed'
    )
  })

  it('leaves the forecast alone nearer the equator or with no event', () => {
    expect(tonight(polar({}, 50))).toContain('good')
    expect(tonight(polar({ scalesNow: { S: leaf(0) } }))).toContain('good')
  })
})

describe('bandPanelMarkup: the note with no D-RAP reading', () => {
  const panel = (
    extra: object,
    drap: object | null = { buttonLabel: 'Fetch once', scheduled: false },
    at = NOON_UTC
  ) =>
    bandPanelMarkup(
      bandConditions(
        {
          f107: leaf(220),
          kp: { observed: leaf(0) },
          position: leaf(equator),
          ...extra
        },
        at
      ),
      null,
      drap
    )
  const R = (level: number) => ({
    scalesNow: { R: { value: level, timestamp: NOON_UTC.toISOString() } }
  })

  it('names the unsure bands, the button, its size and the setting', () => {
    const markup = panel(R(3))
    expect(markup).toContain(
      'R3 radio blackout now. 12–10 m may be open or absorbed.'
    )
    expect(markup).toContain('Press &ldquo;Fetch once&rdquo;')
    expect(markup).toContain('about 3 KB')
    expect(markup).toContain('plugin settings</a>')
    expect(DRAP_WIRE_BYTES).toBe(DRAP.wireBytes)
  })

  it('points at no setting when D-RAP is already scheduled', () => {
    const markup = panel(R(3), { buttonLabel: 'Refresh', scheduled: true })
    expect(markup).toContain('Press &ldquo;Refresh&rdquo;')
    expect(markup).not.toContain('plugin settings')
  })

  it('offers no press with no plugin to fetch with', () => {
    expect(panel(R(3), null)).not.toContain('Press')
  })

  it('says so when there is no blackout, and no flare reading', () => {
    expect(panel(R(0))).toContain('No radio blackout now.')
    expect(panel({})).toContain('No recent flare reading.')
  })

  it('reads the R level off the X-ray flux when that is the newer', () => {
    const xrayFlux = { value: 6e-5, timestamp: NOON_UTC.toISOString() }
    expect(panel({ xrayFlux })).toContain('R2 radio blackout now.')
  })

  it('asks for nothing when no band is unsure', () => {
    const midnight = new Date('2026-03-20T00:00:00Z')
    const markup = panel({}, undefined, midnight)
    expect(markup).toContain('Flares absorb nothing at night.')
    expect(markup).not.toContain('Press')
    expect(markup).not.toContain('>Unsure</td>')
  })
})
