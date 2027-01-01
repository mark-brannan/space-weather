import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthRequiredError } from '../public/signalk.js'

const SOURCE = readFileSync(
  fileURLToPath(new URL('../data/ne_50m_coastline.geojson', import.meta.url))
)

const answer = (status: number, body: unknown) => ({
  status,
  ok: status === 200,
  json: async () => body
})
/** Each case gets a page of its own: geo.js holds the coastline it loaded. */
async function freshGeo(fetcher: (url: string) => unknown) {
  vi.resetModules()
  const urls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url)
    return fetcher(url)
  })
  return { urls, geo: await import('../public/geo.js') }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock('../public/signalk.js')
})

describe('where the coastline comes from', () => {
  it('reads the coastlines resource under Signal K, once', async () => {
    const { geo, urls } = await freshGeo(() =>
      answer(200, JSON.parse(SOURCE.toString('utf8')))
    )
    expect(geo.coastlineRings()).toEqual([])
    await Promise.all([geo.loadCoastline(), geo.loadCoastline()])
    expect(geo.coastlineRings().length).toBe(1429)
    expect(urls).toEqual(['/signalk/v2/api/resources/geojson/ne-coastline-50m'])
  })

  it('says a refused login is that, and asks again afterwards', async () => {
    let status = 401
    const { geo } = await freshGeo(() =>
      answer(status, { type: 'FeatureCollection', features: [] })
    )
    // By name: resetModules gives the page its own copy of the class.
    const refused = await geo.loadCoastline().catch((err: Error) => err)
    expect(refused.constructor.name).toBe(AuthRequiredError.name)
    status = 200
    await expect(geo.loadCoastline()).resolves.toBeUndefined()
  })

  it.each([
    ['no coastlines plugin', 404, {}],
    ['a body that is no FeatureCollection', 200, { url: '/elsewhere' }]
  ])('rejects on %s, and draws nothing', async (_why, status, body) => {
    const { geo } = await freshGeo(() => answer(status, body))
    await expect(geo.loadCoastline()).rejects.toThrow()
    expect(geo.coastlineRings()).toEqual([])
  })
})

// The bytes a site builds in, through the same loader.
vi.doMock('../public/signalk.js', () => ({
  fetchCoastline: async () => (await import('../public/coastline.js')).default
}))
const { coastlineRings, drawCoastline, loadCoastline } =
  await import('../public/geo.js')
await loadCoastline()
vi.doUnmock('../public/signalk.js')

/**
 * Records what a canvas would have drawn. Only the path calls matter: whether
 * the pen was down between two points is the whole question here.
 */
function recordingContext() {
  const segments: [number, number][][] = []
  let pen: [number, number] | null = null
  return {
    segments,
    save() {},
    restore() {},
    beginPath() {
      pen = null
    },
    stroke() {},
    moveTo(x: number, y: number) {
      pen = [x, y]
    },
    lineTo(x: number, y: number) {
      if (pen) segments.push([pen, [x, y]])
      pen = [x, y]
    }
  }
}

describe('the coastline asset', () => {
  const rings = coastlineRings()

  const source = SOURCE

  it('is Natural Earth v5.1.2 50m, byte for byte', () => {
    // The pin scripts/sync-coastline.mjs checks at build. Swapping in 10m
    // or a newer release is a choice to measure parse and draw on a Pi
    // again (issue #44), not a file to drop in.
    expect(createHash('sha256').update(source).digest('hex')).toBe(
      '271f1c4c1908312bac6b29d158ea1356544beafc129f260005300913aa5ea283'
    )
  })

  it('ships the published file unmodified', () => {
    const asset = readFileSync(
      fileURLToPath(new URL('../public/coastline.js', import.meta.url)),
      'utf8'
    )
    expect(asset).toContain(`export default ${source.toString('utf8').trim()}`)
  })

  it('keeps every line Natural Earth publishes', () => {
    // Nothing simplified, no island dropped: the count the 50m file has.
    expect(rings.length).toBe(1429)
    expect(rings.reduce((n, ring) => n + ring.length, 0)).toBe(60416)
  })

  it('flattens to whole rings of plottable coordinates', () => {
    for (const ring of rings) {
      expect(ring.length).toBeGreaterThanOrEqual(2)
      for (const [lon, lat] of ring) {
        expect(lon).toBeGreaterThanOrEqual(-180)
        expect(lon).toBeLessThanOrEqual(180)
        expect(lat).toBeGreaterThanOrEqual(-90)
        expect(lat).toBeLessThanOrEqual(90)
      }
    }
  })
})

describe('drawCoastline', () => {
  const width = 800
  const projectFor =
    (lonCenter: number) =>
    ([lon, lat]: [number, number]): [number, number] => {
      let d = lon - lonCenter
      if (d > 180) d -= 360
      if (d < -180) d += 360
      return [width / 2 + (d / 180) * (width / 2), 160 - lat]
    }

  // A window centred on Greenwich meets the seam at the antimeridian; one
  // centred near Fiji meets it at Greenwich. Both have to survive it, and the
  // second is the case a dateline-only guard gets wrong.
  for (const lonCenter of [0, 178, -122.3]) {
    it(`joins no two points across the seam at ${lonCenter}`, async () => {
      const ctx = recordingContext()
      await drawCoastline(ctx as never, projectFor(lonCenter), {
        color: '#fff',
        centralMeridian: lonCenter
      })

      expect(ctx.segments.length).toBeGreaterThan(1000)
      for (const [from, to] of ctx.segments) {
        // Half the canvas is 180 degrees of longitude. No coastline moves
        // that far in one step; anything that does is the seam being drawn
        // rather than broken.
        expect(Math.abs(to[0] - from[0])).toBeLessThan(width / 2)
      }
    })
  }
})
