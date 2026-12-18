import { afterEach, describe, expect, it, vi } from 'vitest'
import { settingsFrom } from '../src/settings'
import {
  ALERTS_BASE,
  NOTIFICATIONS_BASE,
  STORM_BASE,
  STORM_BASE_RETIRED
} from '../src/paths'
import {
  ALERT_HISTORY_MS,
  ALERT_MAX_AGE_MS,
  MAX_ALERT_NOTIFICATIONS,
  currentAlertNotifications
} from '../src/parse'
import { alerts } from '../src/products/alerts'
import { ALERT_FIXTURES, fixtureJson } from './fixtures'
import {
  parseAlert,
  parseWatchDays,
  stormLevelInForce,
  stormTransition
} from '../src/parse'

const HOUR_MS = 60 * 60 * 1000

/** The moment the payload was captured: its most recent issue time. */
function captureTime(payload: any[]): Date {
  return new Date(
    Math.max(
      ...payload.map((a: any) => new Date(a.issue_datetime + 'Z').getTime())
    )
  )
}

/**
 * The payload as a poll at `now` would have seen it.
 *
 * A fixture is a 30-day archive, so picking a moment inside a storm otherwise
 * hands the selection messages issued days later — harmless against the real
 * clock, where NOAA cannot issue into the future, but it makes any test that
 * moves `now` backwards meaningless.
 */
function asOf(payload: any[], now: Date): any[] {
  return payload.filter(
    (a: any) => new Date(a.issue_datetime + 'Z').getTime() <= now.getTime()
  )
}

function select(name: string, overrides: Record<string, any> = {}) {
  const payload = fixtureJson(name)
  return currentAlertNotifications(payload, {
    now: captureTime(payload),
    maxAgeMs: 24 * HOUR_MS,
    alarmLevel: 5,
    ...overrides
  })
}

/**
 * A fake publisher backed by a mutable model, so a refresh can see what the
 * previous one published. `selfPath` mimics the server's own shape: a leaf
 * request returns the value, a branch request returns its children.
 */
/**
 * The product asks the real clock what "in force" means, so a fixture from
 * 2025 selects nothing at all unless the clock is moved to when it was
 * captured. Only Date is faked -- the refresh awaits real promises.
 */
function atCaptureTime(payload: any[]) {
  vi.useFakeTimers({ now: captureTime(payload), toFake: ['Date'] })
}

function harness(
  payload: any,
  existing: Record<string, any> = {},
  cache: Record<string, string> = {}
) {
  const model: Record<string, any> = { ...existing }
  const published: { path: string; value: any; timestamp: string }[] = []

  const publisher = {
    meta: () => {},
    values: () => {},
    value(path: string, value: any, timestamp: string) {
      published.push({ path, value, timestamp })
      model[path] = value
    },
    selfPath(path: string) {
      if (path.endsWith('.value')) return model[path.slice(0, -'.value'.length)]
      const prefix = path + '.'
      const children: Record<string, any> = {}
      for (const [key, value] of Object.entries(model)) {
        if (!key.startsWith(prefix)) continue
        const leaf = key.slice(prefix.length)
        if (leaf.includes('.')) continue
        children[leaf] = { value }
      }
      return Object.keys(children).length > 0 ? children : undefined
    },
    status: () => {},
    fail: () => {},
    error: () => {},
    debug: () => {},
    // In memory rather than createFileStore: the storm state machine reads
    // its previous step back from the cache, so a store that silently drops
    // writes would make every refresh look like the first.
    readCache: (name: string) => cache[name] ?? null,
    writeCache: (name: string, text: string) => {
      cache[name] = text
    }
  }

  const ctx = {
    client: { json: async () => payload, text: async () => '' },
    publisher,
    settings: settingsFrom({}),
    stopped: () => false
  }

  return {
    ctx,
    model,
    published,
    cache,
    at: (path: string) => model[path],
    paths: () => published.map((p) => p.path)
  }
}

describe('currentAlertNotifications', () => {
  it('reduces a 30-day archive to the handful of live conditions', () => {
    // The defect behind issue #45: every message in the payload became its own
    // permanent notification, the whole archive raised at once.
    for (const name of ALERT_FIXTURES) {
      const payload = fixtureJson(name)
      const { inForce } = select(name)

      // A quiet month still archives dozens.
      expect(payload.length, name).toBeGreaterThan(50)
      expect(inForce.length, name).toBeGreaterThan(0)
      expect(inForce.length, name).toBeLessThanOrEqual(10)
    }
  })

  it('returns what ended in the past week, one per code, none still live', () => {
    for (const name of ALERT_FIXTURES) {
      const payload = fixtureJson(name)
      const now = captureTime(payload)
      const { inForce, ended } = select(name)
      const live = new Set(inForce.map((a) => a.code))
      const codes = ended.map((a) => a.code)

      expect(ended.length, name).toBeGreaterThan(0)
      expect(new Set(codes).size, name).toBe(codes.length)
      for (const alert of ended) {
        expect(live.has(alert.code), `${name} ${alert.code}`).toBe(false)
        const age = now.getTime() - alert.endedAt.getTime()
        expect(age, `${name} ${alert.code}`).toBeGreaterThanOrEqual(0)
        expect(age, `${name} ${alert.code}`).toBeLessThanOrEqual(
          ALERT_HISTORY_MS
        )
      }
      const ends = ended.map((a) => a.endedAt.getTime())
      expect(ends, name).toEqual([...ends].sort((a, b) => b - a))
    }
  })

  it('keeps the newest message for a code that has ended', () => {
    for (const name of ALERT_FIXTURES) {
      const payload = fixtureJson(name)
      for (const alert of select(name).ended) {
        const later = payload.filter(
          (a: any) =>
            a.product_id === alert.code &&
            new Date(a.issue_datetime + 'Z') > alert.issued
        )
        expect(later, `${name} ${alert.code}`).toEqual([])
      }
    }
  })

  it('reaches no further back than the history window', () => {
    for (const name of ALERT_FIXTURES) {
      expect(select(name, { historyMs: 0 }).ended, name).toEqual([])
    }
  })

  it('never exceeds the safety limit', () => {
    for (const name of ALERT_FIXTURES) {
      const { inForce, dropped } = select(name)
      expect(inForce.length).toBeLessThanOrEqual(MAX_ALERT_NOTIFICATIONS)
      // No real payload should be anywhere near it.
      expect(dropped, name).toBe(0)
    }
  })

  it('pins the busiest moment each fixture reaches, and that none of it sounds', () => {
    // docs/noaa-products.md quotes these two figures, and a number in a doc
    // with nothing asserting it is precisely what this repo has already had
    // drift on. Adding a fixture, or changing what counts as in force, should
    // fail here so the doc gets corrected with the code.
    //
    // Evaluated at every issue instant rather than on a time grid: the in-force
    // count can only rise when a message is issued and otherwise decays as
    // messages expire, so the instants are exactly where any peak can occur.
    const peaks: Record<string, number> = {
      'alerts.2025_04_11.json': 8,
      'alerts.2025_04_17.json': 10,
      'alerts.2026_08_01.json': 11,
      'alerts.2026_11_04.json': 12
    }

    for (const name of ALERT_FIXTURES) {
      const payload = fixtureJson(name)
      // Set<number>, not an inferred Set: fixtureJson returns `any`, so the
      // mapped array carries no element type and the spread would widen to
      // unknown[] -- which typechecks nowhere the instants are used as times.
      const instants = [
        ...new Set<number>(
          payload.map((a: any) => new Date(a.issue_datetime + 'Z').getTime())
        )
      ].sort((a, b) => a - b)

      let peak = 0
      let audible = 0
      for (const instant of instants) {
        const now = new Date(instant)
        const { inForce } = currentAlertNotifications(asOf(payload, now), {
          now,
          maxAgeMs: 24 * HOUR_MS,
          alarmLevel: 5
        })
        peak = Math.max(peak, inForce.length)
        audible = Math.max(
          audible,
          inForce.filter((a) => a.method.includes('sound')).length
        )
      }

      expect(peak, name).toBe(peaks[name])
      // The other half of the same documented row: an observed G4 is the worst
      // any captured payload reaches, and G4 is visual-only at the default.
      expect(audible, name).toBe(0)
    }
  })

  it('raises at most one notification per NOAA message code', () => {
    // WARK04 appears 19 times in one capture: keying the path on the serial
    // number made one ongoing warning into 19 permanent paths.
    for (const name of ALERT_FIXTURES) {
      const { inForce } = select(name, { maxAgeMs: 30 * 24 * HOUR_MS })
      const codes = inForce.map((a) => a.code)
      expect(new Set(codes).size, name).toBe(codes.length)
    }
  })

  it('keeps the newest message for a code, whatever order it arrives in', () => {
    // NOAA returns the archive newest-first, but nothing promises that, and
    // "the most recent message for this condition" is the whole contract of a
    // per-code path.
    const entry = (serial: number, issued: string) => ({
      product_id: 'K04W',
      issue_datetime: issued,
      message:
        `Space Weather Message Code: WARK04\nSerial Number: ${serial}\n` +
        'Issue Time: 2026 Aug 01 1200 UTC\n\nWARNING: test\n'
    })
    const now = new Date('2026-08-01T13:00:00Z')
    const pick = (payload: any[]) =>
      currentAlertNotifications(payload, { now, maxAgeMs: 6 * HOUR_MS }).inForce

    const older = entry(1, '2026-08-01 11:00:00.000')
    const newer = entry(2, '2026-08-01 12:00:00.000')
    expect(pick([older, newer])).toHaveLength(1)
    expect(pick([older, newer])[0].serialNumber).toBe('2')
    expect(pick([newer, older])[0].serialNumber).toBe('2')

    // A reissue can share the millisecond; the serial is monotonic per code.
    expect(
      pick([entry(7, '2026-08-01 12:00:00.000'), newer])[0].serialNumber
    ).toBe('7')
  })

  it('drops messages whose stated validity has passed', () => {
    const payload = fixtureJson('alerts.2025_04_17.json')
    const now = captureTime(payload)
    const { inForce } = currentAlertNotifications(payload, {
      now,
      maxAgeMs: 30 * 24 * HOUR_MS
    })

    const expired = inForce.filter(
      (a) => a.validUntil && a.validUntil.getTime() <= now.getTime()
    )
    expect(expired).toEqual([])
    // The window is wide open, so anything held back was held back on its own
    // stated expiry rather than on age.
    expect(inForce.some((a) => a.validUntil !== null)).toBe(true)
  })

  it('bounds a message that states no validity by age instead', () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    const now = captureTime(payload)
    const wide = currentAlertNotifications(payload, {
      now,
      maxAgeMs: 72 * HOUR_MS
    }).inForce
    const narrow = currentAlertNotifications(payload, {
      now,
      maxAgeMs: 6 * HOUR_MS
    }).inForce

    expect(narrow.length).toBeLessThan(wide.length)
    for (const alert of narrow) {
      const age = now.getTime() - alert.issued.getTime()
      // A watch's own forecast table can push its fallback expiry past the
      // flat maxAgeMs window -- see watchFallbackExpiry.
      const latestDay = alert.predictedByDay.reduce(
        (latest, day) => Math.max(latest, Date.parse(day.date)),
        -Infinity
      )
      const boundedByTable =
        Number.isFinite(latestDay) && latestDay + 24 * HOUR_MS > now.getTime()
      expect(
        alert.validUntil !== null || age < 6 * HOUR_MS || boundedByTable
      ).toBe(true)
    }
  })

  it('gives an informational message no method at all', () => {
    // This is the beeping in issue #45: nearly every message in a capture is
    // below the alarm level, and every one of them carried visual+sound.
    for (const name of ALERT_FIXTURES) {
      for (const alert of select(name).inForce) {
        if (alert.state === 'normal' || alert.state === 'alert') {
          expect(alert.method, `${name} ${alert.code}`).toEqual([])
        }
      }
    }
  })

  it('reserves sound for the alarm level', () => {
    // At the peak of the 16 April storm: ALTK08 was issued at 2054 and the
    // next lower reading only at 2140, so the G4 is genuinely current here.
    const now = new Date('2025-04-16T21:00:00Z')
    const payload = asOf(fixtureJson('alerts.2025_04_17.json'), now)
    const loud = currentAlertNotifications(payload, {
      now,
      maxAgeMs: 24 * HOUR_MS,
      alarmLevel: 1
    }).inForce
    const alarms = loud.filter((a) => a.state === 'alarm')

    expect(alarms.length).toBeGreaterThan(0)
    for (const alert of alarms)
      expect(alert.method).toEqual(['visual', 'sound'])
    for (const alert of loud)
      expect(alert.method.includes('sound')).toBe(alert.state === 'alarm')
  })

  it('gets monotonically louder as the alarm level comes down', () => {
    // The setting is the only control over loudness, so it has to behave like
    // one on a real payload: never quieter for a lower number, at any step.
    // Same moment as the test above: the observed G4 is genuinely current, so
    // the ladder has something at every rung. At the payload's capture time a
    // later, lower reading has already stood the G4 down.
    const now = new Date('2025-04-16T21:00:00Z')
    const payload = asOf(fixtureJson('alerts.2025_04_17.json'), now)
    const counts = (alarmLevel: number) => {
      const inForce = currentAlertNotifications(payload, {
        now,
        maxAgeMs: 24 * HOUR_MS,
        alarmLevel
      }).inForce
      return {
        notified: inForce.filter((a) => a.method.length > 0).length,
        audible: inForce.filter((a) => a.method.includes('sound')).length
      }
    }

    const ladder = [5, 4, 3, 2, 1].map(counts)
    for (let i = 1; i < ladder.length; i++) {
      expect(ladder[i].notified).toBeGreaterThanOrEqual(ladder[i - 1].notified)
      expect(ladder[i].audible).toBeGreaterThanOrEqual(ladder[i - 1].audible)
    }

    // This storm peaked at an observed G4, so at the default only a popup is
    // warranted -- and dropping the alarm to 4 is what makes it audible.
    expect(ladder[0]).toEqual({ notified: 1, audible: 0 })
    expect(ladder[1].audible).toBe(1)
  })

  it('resolves a cancellation to normal and silent', () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    const cancel = payload.find((a: any) =>
      a.message.includes('CANCEL WARNING')
    )
    expect(cancel).toBeDefined()

    const { inForce } = currentAlertNotifications([cancel], {
      now: new Date(cancel.issue_datetime + 'Z'),
      maxAgeMs: HOUR_MS,
      alarmLevel: 1
    })
    expect(inForce).toHaveLength(1)
    expect(inForce[0].state).toBe('normal')
    expect(inForce[0].method).toEqual([])
  })

  it('stands a level down when NOAA reports a lower one for the same phenomenon', () => {
    // The gap cancellations and observed-value zones both miss: an ALT message
    // carries no stated expiry, so a G3 stays raised for a full day after the
    // next synoptic period has already reported the storm easing.
    const now = new Date('2026-07-04T15:00:00Z')
    const payload = asOf(fixtureJson('alerts.2026_08_01.json'), now)
    const codes = (p: any[]) =>
      currentAlertNotifications(p, {
        now,
        maxAgeMs: 24 * HOUR_MS,
        alarmLevel: 3
      }).inForce.map((a) => a.code)

    // ALTK07 was issued at 0510 and the last ALTK06 at 1358, both inside the
    // 24-hour window. Only the lower one describes the present.
    expect(codes(payload)).toContain('ALTK06')
    expect(codes(payload)).not.toContain('ALTK07')

    // Without any later lower reading it stays up: this is a downgrade rule,
    // not a blanket age cut.
    const noLowerReadings = payload.filter(
      (a: any) => !/Message Code: ALTK0[456]/.test(a.message)
    )
    expect(codes(noLowerReadings)).toContain('ALTK07')
  })

  it('keeps a level that a lower one only preceded', () => {
    // A storm ramping up issues K4, then K5, then K6. Every lower message is
    // older, and standing the top of the ladder down on those would silence
    // the plugin exactly when it matters.
    const entry = (code: string, issued: string) => ({
      product_id: code,
      issue_datetime: issued,
      message:
        `Space Weather Message Code: ${code}\nSerial Number: 1\n` +
        'Issue Time: 2026 Aug 01 1200 UTC\n\nALERT: test\n'
    })
    const { inForce } = currentAlertNotifications(
      [
        entry('ALTK04', '2026-08-01 10:00:00.000'),
        entry('ALTK05', '2026-08-01 11:00:00.000'),
        entry('ALTK07', '2026-08-01 12:00:00.000')
      ],
      { now: new Date('2026-08-01T13:00:00Z'), maxAgeMs: 24 * HOUR_MS }
    )
    expect(inForce.map((a) => a.code).sort()).toEqual([
      'ALTK04',
      'ALTK05',
      'ALTK07'
    ])
  })

  it('reads a ladder rung from the trailing digits only', () => {
    // ALTK07 is rung 7 of ALTK; a code with no digits or an unlisted family
    // is on no ladder, so a later lower message never retires it.
    const entry = (code: string, issued: string) => ({
      product_id: code,
      issue_datetime: issued,
      message:
        `Space Weather Message Code: ${code}\nSerial Number: 1\n` +
        'Issue Time: 2026 Aug 01 1200 UTC\n\nALERT: test\n'
    })
    const { inForce } = currentAlertNotifications(
      [
        entry('ALTK07', '2026-08-01 10:00:00.000'),
        entry('ALTK05', '2026-08-01 11:00:00.000'),
        entry('ALTKX', '2026-08-01 10:00:00.000'),
        entry('ALTK1X5', '2026-08-01 10:00:00.000'),
        entry('ALTK1X3', '2026-08-01 11:00:00.000')
      ],
      { now: new Date('2026-08-01T13:00:00Z'), maxAgeMs: 24 * HOUR_MS }
    )
    expect(inForce.map((a) => a.code).sort()).toEqual([
      'ALTK05',
      'ALTK1X3',
      'ALTK1X5',
      'ALTKX'
    ])
  })

  it('stays fast on a long digit run followed by a letter', () => {
    const entry = (code: string, issued: string) => ({
      product_id: code,
      issue_datetime: issued,
      message:
        `Space Weather Message Code: ${code}\nSerial Number: 1\n` +
        'Issue Time: 2026 Aug 01 1200 UTC\n\nALERT: test\n'
    })
    const evil = 'ALTK' + '1'.repeat(100000) + 'X'
    const t0 = Date.now()
    const { inForce } = currentAlertNotifications(
      [entry(evil, '2026-08-01 10:00:00.000')],
      { now: new Date('2026-08-01T13:00:00Z'), maxAgeMs: 24 * HOUR_MS }
    )
    expect(inForce.map((a) => a.code)).toEqual([evil])
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('leaves a shared prefix that is not a severity ladder alone', () => {
    // ALTTP2 and ALTTP4 are unrelated emissions, not rungs; see
    // SEVERITY_LADDERS for what that cost.
    const now = new Date('2026-07-30T18:00:00Z')
    const payload = asOf(fixtureJson('alerts.2026_08_01.json'), now)
    const codes = currentAlertNotifications(payload, {
      now,
      maxAgeMs: 24 * HOUR_MS,
      alarmLevel: 3
    }).inForce.map((a) => a.code)

    expect(codes).toContain('ALTTP2')
    expect(codes).toContain('ALTTP4')
  })

  it('keeps codes that only look like one phenomenon', () => {
    // ALTPC0 and ALTPX1 are different particle measurements, and a code with
    // no number at all is on no ladder.
    const entry = (code: string, issued: string) => ({
      product_id: code,
      issue_datetime: issued,
      message:
        `Space Weather Message Code: ${code}\nSerial Number: 1\n` +
        'Issue Time: 2026 Aug 01 1200 UTC\n\nALERT: test\n'
    })
    const { inForce } = currentAlertNotifications(
      [
        entry('ALTPX1', '2026-08-01 10:00:00.000'),
        entry('ALTPC0', '2026-08-01 12:00:00.000'),
        entry('ALTXMF', '2026-08-01 12:00:00.000')
      ],
      { now: new Date('2026-08-01T13:00:00Z'), maxAgeMs: 24 * HOUR_MS }
    )
    expect(inForce).toHaveLength(3)
  })

  it('leaves no stale K-index level raised in any fixture', () => {
    // Named families rather than the implementation's own regex: an invariant
    // written in terms of the rule it is checking passes by construction.
    for (const name of ALERT_FIXTURES) {
      const kIndex = (code: string) => /^(ALTK|WARK)(\d+)$/.exec(code)
      const { inForce } = select(name)
      for (const a of inForce)
        for (const b of inForce) {
          const [ra, rb] = [kIndex(a.code), kIndex(b.code)]
          if (!ra || !rb || ra[1] !== rb[1]) continue
          const stale = Number(ra[2]) > Number(rb[2]) && a.issued < b.issued
          expect(stale, `${name} ${a.code} under ${b.code}`).toBe(false)
        }
    }
  })

  it('counts unparseable entries rather than throwing on them', () => {
    const { inForce, unparseable } = currentAlertNotifications(
      [null, {}, { message: 'nonsense' }],
      { now: new Date(), maxAgeMs: HOUR_MS }
    )
    expect(inForce).toEqual([])
    expect(unparseable).toBe(3)
  })
})

describe('alerts product', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('publishes one path per code under the alerts base', async () => {
    const payload = fixtureJson('alerts.2025_04_17.json')
    atCaptureTime(payload)
    const h = harness(payload)
    await alerts.refresh(h.ctx as any)

    expect(h.paths().length).toBeGreaterThan(0)
    for (const path of h.paths()) {
      if (path === STORM_BASE) continue
      expect(path.startsWith(ALERTS_BASE + '.')).toBe(true)
      expect(path).not.toContain('sn:')
    }
  })

  it('publishes nothing at all once the payload has gone stale', async () => {
    // Every message in a 30-day archive eventually falls out of force, and the
    // right number of notifications for that is zero, not 200.
    const payload = fixtureJson('alerts.2025_04_17.json')
    const h = harness(payload)
    await alerts.refresh(h.ctx as any)
    expect(h.published).toEqual([])
  })

  it('republishes nothing when the payload has not changed', async () => {
    // The old code re-emitted every notification on every poll, so a client
    // resynced the whole set hourly for as long as the server ran.
    const payload = fixtureJson('alerts.2025_04_17.json')
    atCaptureTime(payload)
    const h = harness(payload)
    await alerts.refresh(h.ctx as any)
    expect(h.published.length).toBeGreaterThan(0)

    h.published.length = 0
    await alerts.refresh(h.ctx as any)
    expect(h.published).toEqual([])
  })

  it('backfills what ended in the past week, silent and dated when it ended', async () => {
    // A restart empties the model, so without this the history the webapp
    // shows would only go back as far as the last restart.
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const { inForce, ended } = select('alerts.2026_08_01.json')
    const h = harness(payload)
    await alerts.refresh(h.ctx as any)

    expect(ended.length).toBeGreaterThan(0)
    for (const alert of ended) {
      const entry = h.published.find(
        (p) => p.path === `${ALERTS_BASE}.${alert.code}`
      )
      expect(entry, alert.code).toBeDefined()
      expect(entry.value.state).toBe('normal')
      expect(entry.value.method).toEqual([])
      expect(entry.value.serialNumber).toBe(alert.serialNumber)
      expect(entry.timestamp).toBe(alert.endedAt.toISOString())
    }
    const alertPaths = new Set(
      h.paths().filter((p) => p.startsWith(ALERTS_BASE + '.'))
    )
    expect(alertPaths.size).toBe(inForce.length + ended.length)
  })

  it('backfills once: a second poll of the same payload publishes no ended path', async () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const { ended } = select('alerts.2026_08_01.json')
    const h = harness(payload)
    await alerts.refresh(h.ctx as any)
    const first = h.published.length
    await alerts.refresh(h.ctx as any)

    const endedPaths = new Set(ended.map((a) => `${ALERTS_BASE}.${a.code}`))
    const again = h.published.slice(first).filter((p) => endedPaths.has(p.path))
    expect(again).toEqual([])
  })

  it('does not restamp a message it stood down on the same poll', async () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const [alert] = select('alerts.2026_08_01.json').ended
    const path = `${ALERTS_BASE}.${alert.code}`
    const h = harness(payload, {
      [path]: {
        id: `noaa_swpc_alert_${alert.code}`,
        serialNumber: alert.serialNumber,
        issued: alert.issued.toISOString(),
        state: 'alarm',
        method: ['visual', 'sound']
      }
    })
    await alerts.refresh(h.ctx as any)

    const writes = h.published.filter((p) => p.path === path)
    expect(writes).toHaveLength(1)
    expect(writes[0].value.state).toBe('normal')
  })

  it('leaves a newer message already stood down on its path alone', async () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const [alert] = select('alerts.2026_08_01.json').ended
    const path = `${ALERTS_BASE}.${alert.code}`
    const newer = {
      id: `noaa_swpc_alert_${alert.code}`,
      serialNumber: '999999',
      issued: new Date(alert.issued.getTime() + HOUR_MS).toISOString(),
      state: 'normal',
      method: []
    }
    const h = harness(payload, { [path]: newer })
    await alerts.refresh(h.ctx as any)

    expect(h.paths()).not.toContain(path)
    expect(h.at(path)).toBe(newer)
  })

  it('stands down a code that is no longer in force', async () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const stale = `${ALERTS_BASE}.WATA50`
    const h = harness(payload, {
      [stale]: {
        id: 'noaa_swpc_alert_WATA50',
        serialNumber: '999',
        state: 'alarm',
        method: ['visual', 'sound']
      }
    })
    await alerts.refresh(h.ctx as any)

    expect(h.at(stale).state).toBe('normal')
    expect(h.at(stale).method).toEqual([])
  })

  it('leaves a non-code leaf under the alerts base alone', async () => {
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const derived = `${ALERTS_BASE}.storm`
    const h = harness(payload, {
      [derived]: {
        id: 'noaa_swpc_storm',
        state: 'alarm',
        method: ['visual', 'sound']
      }
    })
    await alerts.refresh(h.ctx as any)

    expect(h.at(derived).state).toBe('alarm')
    expect(h.at(derived).method).toEqual(['visual', 'sound'])
  })

  it('clears the per-serial paths left behind by earlier versions', async () => {
    // Upgrading cannot delete a Signal K path, so the ~200 notifications the
    // old code raised stay up, still asking for a sound, until something
    // explicitly stands them down.
    const payload = fixtureJson('alerts.2026_08_01.json')
    atCaptureTime(payload)
    const old = `${NOTIFICATIONS_BASE}.sn:3713`
    const h = harness(payload, {
      [old]: {
        id: old,
        message: 'ALERT: Electron 2MeV Integral Flux exceeded 1000pfu',
        state: 'normal',
        method: ['visual', 'sound']
      }
    })
    await alerts.refresh(h.ctx as any)

    expect(h.at(old).method).toEqual([])
  })

  it('declares a timeout so clients expire the notification themselves', () => {
    // Matches the age bound the product itself applies, so a client honouring
    // the timeout drops the notification at the same moment this plugin would
    // stop republishing it.
    const meta = alerts.metadata!(settingsFrom({}))
    expect(meta).toHaveLength(2)
    expect(meta[0].path).toBe(ALERTS_BASE)
    expect(meta[0].value.timeout).toBe(ALERT_MAX_AGE_MS / 1000)
    expect(meta[1].path).toBe('notifications.noaa.swpc.storm')
    expect(meta[1].value.timeout).toBe(ALERT_MAX_AGE_MS / 1000)
  })

  it('reports a payload that is not an array instead of publishing', async () => {
    const h = harness({ error: 'nope' })
    await alerts.refresh(h.ctx as any)
    expect(h.published).toEqual([])
  })
})

describe('collapsed storm notification', () => {
  // The Gannon storm, May 2024: the geomagnetic subset (ALTK/WARK/WATA) of
  // NOAA's own message archive, in the alerts.json shape. The heaviest
  // episode in the 2018-2025 record, which is what makes it the fixture for
  // the collapsing behaviour: 26 per-code path deltas, of which 16 were the
  // same level under a fresh serial number (#297, #298).
  const GANNON = 'alerts.gannon.2024_05.json'
  const HOLD_MS = 6 * HOUR_MS

  afterEach(() => {
    vi.useRealTimers()
  })

  /** A harness polling the fixture as the faked clock would have seen it. */
  function stormHarness(startIso: string, cache: Record<string, string> = {}) {
    const payload = fixtureJson(GANNON)
    vi.useFakeTimers({ now: new Date(startIso), toFake: ['Date'] })
    const h = harness(payload, {}, cache)
    h.ctx.client = {
      json: async () => asOf(payload, new Date()),
      text: async () => ''
    }
    return h
  }

  async function refreshAt(h: ReturnType<typeof harness>, iso: string) {
    vi.setSystemTime(new Date(iso))
    h.published.length = 0
    await alerts.refresh(h.ctx as any)
    return h.published.filter((p) => p.path === STORM_BASE)
  }

  it('follows the storm up and down by level, not by serial number', async () => {
    const h = stormHarness('2024-05-10T17:30:00Z')

    // WARK07 (17:16) and ALTK07 (17:18) in force: a G3 storm begins.
    let deltas = await refreshAt(h, '2024-05-10T17:30:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(3)
    expect(deltas[0].value.state).toBe('alert')

    // ALTK08 (17:44): deeper is news.
    deltas = await refreshAt(h, '2024-05-10T18:00:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(4)
    expect(deltas[0].value.state).toBe('warn')

    // ALTK08 serial 32 (19:04): the same level under a fresh serial is the
    // bulk of a storm's issuance and none of it is news.
    deltas = await refreshAt(h, '2024-05-10T19:30:00Z')
    expect(deltas).toEqual([])

    // ALTK09 (23:34): G5.
    deltas = await refreshAt(h, '2024-05-10T23:45:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(5)
    expect(deltas[0].value.state).toBe('alarm')
    expect(deltas[0].value.method).toEqual(['visual', 'sound'])

    // ALTK08 serial 34 (May 11 01:02) supersedes the K9: easing is also news,
    // quietly -- the level follows the storm down so a return to G5 can alarm
    // again as a fresh escalation.
    deltas = await refreshAt(h, '2024-05-11T01:30:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(4)
    expect(deltas[0].value.state).toBe('warn')
  })

  it('watches alone do not raise it', async () => {
    // May 9: G4-severity watches in force ahead of the storm, but nothing
    // observed yet. The watch is the per-code path's job; this path says a
    // storm is happening, not that one is forecast.
    const h = stormHarness('2024-05-09T18:00:00Z')
    const payload = asOf(fixtureJson(GANNON), new Date('2024-05-09T18:00:00Z'))
    const { inForce } = currentAlertNotifications(payload, {
      now: new Date('2024-05-09T18:00:00Z')
    })
    expect(inForce.some((a) => a.code.startsWith('WATA'))).toBe(true)
    expect(stormLevelInForce(inForce).level).toBe(0)

    const deltas = await refreshAt(h, '2024-05-09T18:00:00Z')
    expect(deltas).toEqual([])
  })

  it('rides out the six-hour hold before standing down', async () => {
    const h = stormHarness('2024-05-12T05:00:00Z')

    // ALTK07 serial 155 (04:37): still G3.
    await refreshAt(h, '2024-05-12T05:00:00Z')
    expect(h.at(STORM_BASE).level).toBe(3)

    // May 14: everything has expired. The first quiet poll starts the hold
    // and publishes nothing -- the dips between synoptic periods are not the
    // storm ending.
    let deltas = await refreshAt(h, '2024-05-14T00:00:00Z')
    expect(deltas).toEqual([])
    expect(h.at(STORM_BASE).level).toBe(3)

    deltas = await refreshAt(h, '2024-05-14T05:00:00Z')
    expect(deltas).toEqual([])

    // Six hours quiet: stood down, message kept for the client to read.
    deltas = await refreshAt(h, '2024-05-14T06:01:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(0)
    expect(deltas[0].value.state).toBe('normal')
    expect(deltas[0].value.method).toEqual([])
    expect(deltas[0].value.message).not.toBe('')
  })

  it('republishes into an emptied model without a fresh transition', async () => {
    // A server restart empties the model but not the cache. The path has to
    // come back at its held level -- and silently deciding it is a new storm
    // would re-alarm at an unchanged level.
    const h = stormHarness('2024-05-10T19:30:00Z')
    await refreshAt(h, '2024-05-10T19:30:00Z')
    expect(h.at(STORM_BASE).level).toBe(4)

    const restarted = stormHarness('2024-05-10T19:40:00Z', h.cache)
    const deltas = await refreshAt(restarted, '2024-05-10T19:40:00Z')
    expect(deltas).toHaveLength(1)
    expect(deltas[0].value.level).toBe(4)

    // And once healed, quiet again.
    expect(await refreshAt(restarted, '2024-05-10T19:50:00Z')).toEqual([])
  })

  it('stands down when the toggle is switched off mid-storm', async () => {
    const h = stormHarness('2024-05-10T19:30:00Z')
    await refreshAt(h, '2024-05-10T19:30:00Z')
    expect(h.at(STORM_BASE).level).toBe(4)

    h.ctx.settings = settingsFrom({ stormAlertsEnabled: false })
    await refreshAt(h, '2024-05-10T20:30:00Z')
    expect(h.at(STORM_BASE).state).toBe('normal')
    expect(h.at(STORM_BASE).method).toEqual([])

    // Off means off: nothing comes back while the storm continues.
    expect(await refreshAt(h, '2024-05-10T21:50:00Z')).toEqual([])
  })

  it('stands the retired placeholder path down once, and only once', async () => {
    // Plugin 0.30.8-0.30.11 raised the storm under a placeholder name. Signal K
    // cannot delete a path, so a copy still raised in the model is stood down.
    const raised = {
      id: 'noaa_swpc_storm',
      level: 4,
      state: 'warn',
      method: ['visual']
    }
    const h = stormHarness('2024-05-10T17:30:00Z')
    h.model[STORM_BASE_RETIRED] = raised

    await refreshAt(h, '2024-05-10T17:30:00Z')
    const retired = h.published.filter((p) => p.path === STORM_BASE_RETIRED)
    expect(retired).toHaveLength(1)
    expect(retired[0].value.state).toBe('normal')
    expect(retired[0].value.method).toEqual([])

    await refreshAt(h, '2024-05-10T17:40:00Z')
    expect(h.published.filter((p) => p.path === STORM_BASE_RETIRED)).toEqual([])
  })

  it('loudness follows the two thresholds like every other notification', async () => {
    const h = stormHarness('2024-05-10T17:30:00Z')
    h.ctx.settings = settingsFrom({ alarmLevel: 3, popupLevel: 3 })
    const deltas = await refreshAt(h, '2024-05-10T17:30:00Z')
    expect(deltas[0].value.level).toBe(3)
    expect(deltas[0].value.state).toBe('alarm')
    expect(deltas[0].value.method).toEqual(['visual', 'sound'])
  })

  it('a cancellation never counts as the storm still running', () => {
    // A real CANCEL WARNING under WARK07, from the July 2026 capture. It stays
    // in the in-force set at `normal` -- that is how it stands the per-code
    // path down -- and reading its code as a live G3 kept the storm raised on
    // the strength of the message that ended it.
    const payload = fixtureJson('alerts.2026_08_01.json')
    const cancel = payload.find((a: any) =>
      /CANCEL WARNING: Geomagnetic K-index of 7/.test(a.message)
    )
    expect(cancel).toBeDefined()
    const now = new Date(Date.parse(cancel.issue_datetime + 'Z') + HOUR_MS)
    const { inForce } = currentAlertNotifications(asOf(payload, now), { now })
    expect(inForce.some((a) => a.code === 'WARK07')).toBe(true)
    expect(stormLevelInForce(inForce).level).toBe(0)
  })

  it('steps the state machine exactly on transitions', () => {
    const t0 = new Date('2024-05-10T17:00:00Z')
    const raise = stormTransition(null, 3, t0)
    expect(raise).toEqual({
      next: { level: 3, belowSince: null },
      changed: true
    })

    // Same level: not a transition, whatever serial carried it.
    expect(stormTransition(raise.next, 3, t0).changed).toBe(false)

    const dip = stormTransition(raise.next, 0, t0)
    expect(dip.changed).toBe(false)
    expect(dip.next).toEqual({ level: 3, belowSince: t0.toISOString() })

    // Recovery inside the hold clears the clock without a delta.
    const back = stormTransition(dip.next, 3, new Date(t0.getTime() + HOUR_MS))
    expect(back).toEqual({
      next: { level: 3, belowSince: null },
      changed: false
    })

    const still = stormTransition(
      dip.next,
      0,
      new Date(t0.getTime() + HOLD_MS - 1)
    )
    expect(still.changed).toBe(false)

    const down = stormTransition(dip.next, 0, new Date(t0.getTime() + HOLD_MS))
    expect(down).toEqual({
      next: { level: 0, belowSince: null },
      changed: true
    })
  })
})

describe("a watch's per-day forecast table", () => {
  /** The one message in a fixture that carries the table. */
  function watchIn(name: string) {
    const payload = fixtureJson(name)
    const entry = payload.find((a: any) =>
      /Highest Storm Level Predicted by Day/.test(a.message)
    )
    expect(entry, `${name} carries no watch`).toBeTruthy()
    return parseAlert(entry)!
  }

  it('reads the three days NOAA names, with the year off the issue date', () => {
    const watch = watchIn('alerts.2026_08_01.json')
    expect(watch.alertLevel).toBe('WATCH')
    expect(watch.predictedByDay).toEqual([
      { date: '2026-07-31T00:00:00.000Z', letter: 'G', level: 0 },
      { date: '2026-08-01T00:00:00.000Z', letter: 'G', level: 0 },
      { date: '2026-08-02T00:00:00.000Z', letter: 'G', level: 2 }
    ])
  })

  it('reads a table whose storm is on the first day', () => {
    expect(watchIn('alerts.2025_04_17.json').predictedByDay).toEqual([
      { date: '2025-04-16T00:00:00.000Z', letter: 'G', level: 3 },
      { date: '2025-04-17T00:00:00.000Z', letter: 'G', level: 1 },
      { date: '2025-04-18T00:00:00.000Z', letter: 'G', level: 0 }
    ])
  })

  it('carries the table onto the notification the webapp reads', () => {
    const watch = select('alerts.2026_08_01.json').inForce.find(
      (a) => a.alertLevel === 'WATCH'
    )
    expect(watch?.predictedByDay?.some((d) => d.level > 0)).toBe(true)
  })

  it('is empty for every message that is not a watch', () => {
    for (const name of ALERT_FIXTURES) {
      for (const alert of select(name).inForce) {
        if (alert.alertLevel === 'WATCH') continue
        expect(alert.predictedByDay, alert.code).toEqual([])
      }
    }
  })

  it('stays in force through the last day its own table predicts', () => {
    // No captured watch ever carries "Now Valid Until" -- the flat 24-hour
    // fallback (the one every non-watch message rides) would have dropped
    // this one a day before the G2 it names was even due.
    const message =
      'Space Weather Message Code: WATA50\nSerial Number: 1\n' +
      'Issue Time: 2026 Jan 10 0000 UTC\n\nWATCH: test\n\n' +
      'Highest Storm Level Predicted by Day:\n' +
      'Jan 10:  None (Below G1)   Jan 12:  G2 (Moderate)\n'
    const entry = {
      product_id: 'WATA50',
      issue_datetime: '2026-01-10 00:00:00.000',
      message
    }

    const stillDue = currentAlertNotifications([entry], {
      now: new Date('2026-01-12T12:00:00Z'), // 36h in: past a flat 24h cutoff
      maxAgeMs: 24 * HOUR_MS
    })
    expect(stillDue.inForce.map((a) => a.code)).toContain('WATA50')

    const afterLastDay = currentAlertNotifications([entry], {
      now: new Date('2026-01-13T00:01:00Z'), // past the end of Jan 12
      maxAgeMs: 24 * HOUR_MS
    })
    expect(afterLastDay.inForce.map((a) => a.code)).not.toContain('WATA50')
  })

  it('rolls the year back for a table that spans New Year', () => {
    // NOAA writes `Jan 01` with no year, so a watch issued on Dec 31 names
    // days in two different ones.
    const days = parseWatchDays(
      'Highest Storm Level Predicted by Day:\nDec 31:  G1 (Minor)   Jan 01:  G2 (Moderate)\n',
      new Date('2026-12-31T23:00:00Z')
    )
    expect(days.map((d) => d.date)).toEqual([
      '2026-12-31T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z'
    ])
  })
})
