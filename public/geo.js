// Geography shared by every map this webapp draws. The aurora grid and the
// D-RAP absorption grid are both bare numbers over a sphere: without a
// coastline the reader has a coloured rectangle and a dot, and no way to tell
// whether the bright patch is over their passage or over Siberia.
//
// It is drawn here rather than borrowed from the boat's own charts because
// every chart source Signal K can offer is Web Mercator, which cannot show a
// pole -- and polar absorption is half of what these maps exist to show. The
// argument against the alternatives is on
// https://github.com/mark-brannan/signalk-noaa-space-weather/issues/32
//
// The geography is Natural Earth's 50m coastline as published, and
// "coast-wright" turns it into rings and draws them. Under Signal K it comes
// from the server's `coastlines` plugin, so a boat's plugins can share one
// copy; a site with no server behind it has its own signalk.js, which hands
// over the file scripts/sync-coastline.mjs builds in.
import { geojsonRings, limn } from './vendor/coast-wright/index.js'
import { fetchCoastline } from './signalk.js'

let rings = []
let loading = null

/**
 * Loads the coastline once; the draws after it show it. Rejects when the
 * server refuses or has none, and the next call asks again.
 */
export function loadCoastline() {
  loading ??= fetchCoastline().then(
    (geojson) => {
      rings = geojsonRings(geojson)
    },
    (err) => {
      loading = null
      throw err
    }
  )
  return loading
}

/** The coastline as rings of [lon, lat]; none until `loadCoastline` resolves. */
export function coastlineRings() {
  return rings
}

/**
 * The coastline as coast-wright's port takes it: an async iterable of rings,
 * so the day a provider hands rings over piece by piece this is the one
 * function that changes and `limn`'s caller does not.
 */
export async function* coastlineSource() {
  yield* coastlineRings()
}

/**
 * Draws the coastline through a map's own projection. See coast-wright's
 * `limn` for what `project` and `centralMeridian` mean and why the seam guard
 * tests against `centralMeridian` rather than the antimeridian.
 */
export function drawCoastline(ctx, project, options) {
  return limn(ctx, coastlineSource(), project, options)
}

export { limn }
