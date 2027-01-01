// The event packs under events/: a past storm as a snapshot the page can load,
// rebuilt from archived NOAA files (scripts/prepare-events.mjs). What is pinned
// is the rule the packs are made by -- nothing in one is from after its moment
// -- and that each says where every endpoint's data came from.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ENDPOINTS } from '../src/endpoints'
import { PRODUCTS } from '../src/products/registry'
import type * as Site from '../site/signalk.js'

const ROOT = join(__dirname, '..')
const EVENTS = join(ROOT, 'events')
const packs = readdirSync(EVENTS)
const json = (...parts: string[]) =>
  JSON.parse(readFileSync(join(...parts), 'utf8'))

const METHODS = ['captured', 'trimmed', 'recomputed', 'absent']
const KP_FORECAST = '/products/noaa-planetary-k-index-forecast.json'
const KP_BIN_MS = 3 * 60 * 60 * 1000

/** NOAA's zoneless times are UTC; `Date.parse` alone would read them as local. */
const utcMs = (text: string) =>
  Date.parse(/Z$/.test(text) ? text : `${text.replace(' ', 'T')}Z`)

function numbersIn(node: unknown, found: number[] = []): number[] {
  if (typeof node === 'number') found.push(node)
  else if (node && typeof node === 'object')
    for (const child of Object.values(node)) numbersIn(child, found)
  return found
}

afterEach(() => vi.unstubAllGlobals())

it('finds the packs, and leaves them out of the npm package', () => {
  expect(packs.length).toBeGreaterThan(0)
  const { files } = json(ROOT, 'package.json')
  expect(files.filter((name: string) => name.startsWith('events'))).toEqual([])
})

describe.each(packs)('events/%s', (name) => {
  const dir = join(EVENTS, name)
  const event = json(dir, 'event.json')
  const snapshot = json(dir, 'snapshot.json')
  const momentMs = Date.parse(event.moment)
  const payloadFile = (subPath: string) =>
    join(dir, 'payloads', basename(subPath))

  it('says what it is, and that it is not an official product', () => {
    expect(event.title).toBeTypeOf('string')
    expect(event.statement).toMatch(/reconstruction from archived NOAA data/)
    expect(event.statement).toMatch(/not an official NOAA product/)
    expect(event.reached.length).toBeGreaterThan(0)
    for (const { figure, at, source } of event.reached) {
      expect(figure).toBeTypeOf('string')
      expect(source).toBeTypeOf('string')
      expect(Date.parse(at), figure).toBeLessThanOrEqual(momentMs)
    }
  })

  it('has the shape of a snapshot, taken at the moment', () => {
    expect(Object.keys(snapshot).sort()).toEqual(
      Object.keys(json(ROOT, 'site', 'snapshot.json')).sort()
    )
    expect(Date.parse(snapshot.capturedAt)).toBe(momentMs)
    expect(Date.parse(snapshot.routes.status.startedAt)).toBe(momentMs)
    expect(snapshot.routes.advisory.text).toBeTypeOf('string')
    // JSON has no NaN, but it has 1e999, which parses to Infinity.
    expect(numbersIn(snapshot).every(Number.isFinite)).toBe(true)
  })

  it('accounts for every endpoint', () => {
    expect(Object.keys(event.endpoints).sort()).toEqual(
      ENDPOINTS.map(({ subPath }) => subPath).sort()
    )
    for (const [subPath, from] of Object.entries<any>(event.endpoints)) {
      expect(METHODS, subPath).toContain(from.method)
      const absent = from.method === 'absent'
      expect(existsSync(payloadFile(subPath)), subPath).toBe(!absent)
      if (absent) {
        expect(from.note, subPath).toBeTypeOf('string')
        continue
      }
      expect(from.source, subPath).toMatch(
        /^https:\/\/web\.archive\.org\/web\/\d{14}id_\/|^ftp:\/\/ftp\.swpc\.noaa\.gov\/pub\/warehouse\//
      )
      expect(Date.parse(from.asOf), subPath).toBeLessThanOrEqual(momentMs)
    }
  })

  it('publishes each product that has data, and no other', () => {
    const present = ({ subPath }: { subPath: string }) =>
      event.endpoints[subPath].method !== 'absent'
    const drawn = (base: string) =>
      Object.keys(snapshot.values).some((path) => path.startsWith(base))
    for (const which of ['aurora', 'drap'] as const) {
      const product = PRODUCTS.find((p) =>
        p.endpoints.some(({ subPath }) => subPath.includes(which))
      )!
      const has = product.endpoints.every(present)
      expect(snapshot.grids[which] !== null, which).toBe(has)
      expect(drawn(`environment.noaa.swpc.${which}.`), which).toBe(has)
    }
    for (const leaf of [
      'scales.observations.latest.G',
      'xray_flare.class',
      'xray_flare.max24h.class',
      'kp.observed',
      'solar_wind.speed',
      'solar_wind.Bz',
      'f107',
      'xray_flux',
      'proton_flux',
      'a_index',
      'sunspot_number'
    ])
      expect(
        snapshot.values[`environment.noaa.swpc.${leaf}`]?.value,
        leaf
      ).not.toBeUndefined()
  })

  it('publishes no observation from after the moment', () => {
    for (const [path, leaf] of Object.entries<any>(snapshot.values)) {
      if (leaf.timestamp === undefined) continue
      expect(leaf.timestamp, path).toMatch(/Z$/)
      expect(Date.parse(leaf.timestamp), path).toBeLessThanOrEqual(momentMs)
      if (!path.endsWith('.series') || path.includes('outlook27')) continue
      for (const point of leaf.value)
        if (!point.forecast)
          expect(Date.parse(point.time), path).toBeLessThanOrEqual(momentMs)
    }
  })

  it('was made from payloads with nothing from after the moment', () => {
    for (const [subPath, { method }] of Object.entries<any>(event.endpoints)) {
      if (method === 'absent' || !subPath.endsWith('.json')) continue
      const payload = json(payloadFile(subPath))
      if (subPath === KP_FORECAST) {
        for (const [at, , kind] of payload.slice(1))
          if (kind === 'observed')
            expect(utcMs(at) + KP_BIN_MS, at).toBeLessThanOrEqual(momentMs)
        continue
      }
      for (const row of [payload].flat())
        for (const key of [
          'time_tag',
          'issue_datetime',
          'begin_time',
          'max_time',
          'end_time',
          'TimeStamp',
          'Observation Time'
        ])
          if (row[key])
            expect(utcMs(row[key]), `${subPath} ${key}`).toBeLessThanOrEqual(
              momentMs
            )
    }
  })

  it("loads through the site's data layer", async () => {
    vi.resetModules()
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => snapshot
    }))
    const sk = (await import('../site/signalk.js')) as typeof Site
    const data = await sk.readAll(sk.getJson)
    expect(Math.abs(sk.DemoDate.now() - momentMs)).toBeLessThan(5000)
    const latest = 'environment.noaa.swpc.scales.observations.latest.G'
    expect(sk.leafValue(data.scalesNow.G)).toBe(snapshot.values[latest].value)
    expect(sk.leafValue(data.kp.observed)).toBeTypeOf('number')
    expect(sk.leafValue(data.solarWind.speed)).toBeTypeOf('number')
    expect(data.status.startedAt).toBe(snapshot.capturedAt)
    for (const which of ['aurora', 'drap'] as const) {
      if (snapshot.grids[which])
        expect((await sk.fetchGridCache(which)).grid).toBeTypeOf('object')
      else
        await expect(sk.fetchGridCache(which)).rejects.toMatchObject({
          notCached: true
        })
    }
  })
})
