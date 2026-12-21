#!/usr/bin/env node
/**
 * Checks the live service against docs/noaa-products.md, using the plugin's
 * own client to do the fetching.
 *
 *   npm run build && node scripts/check-noaa-live.mjs
 *
 * Run weekly by .github/workflows/noaa-drift.yml. Never part of `npm test`:
 * the plugin registry scores this package under `firejail --net=none`, and
 * `test/offline.test.ts` pins that property. `test/endpoints.test.ts`
 * is the offline half of this pair -- it catches an endpoint that was never
 * measured; this catches one whose measured cost has moved.
 *
 * Two things are checked, and one of them is not a number: every endpoint is
 * fetched through dist/noaa/client.js, so a run also exercises the conditional
 * headers, the timeout and the torn-payload recovery against real NOAA. What
 * the payload *means* is out of scope -- the parsers are pinned offline
 * against captured fixtures.
 *
 * Sizes are asserted against a documented range, not a value, and the range
 * gets a margin. NOAA's own content follows the Sun: the 7-day flare list went
 * 4.9 -> 3.2 -> 2.0 KB with no code change, and will climb again with the
 * next active year. A size inside the doc's Low-High never fires. The miss
 * this exists to catch was 5 KB against a real 42 KB, an eightfold error, so
 * the margin beyond the range stays small against that.
 *
 * The event lists are the exception: their size is a count of what happened,
 * so they have no lower limit, only the upper one.
 *
 * Exit codes: 0 measured and in band, or could not measure; 1 drift.
 */
import { appendFileSync, readFileSync } from 'fs'
import { fileURLToPath, pathToFileURL } from 'url'
import { ENDPOINTS, wireBytes } from './measure-noaa.mjs'

/**
 * A single endpoint may sit this far beyond the documented range (below its
 * Low or above its High) before it is drift.
 */
const ENDPOINT_BAND = 1.5
/**
 * The total's margin beyond the summed ranges is tighter: it is the number the
 * config panel promises the user, and summing the endpoints averages out the
 * per-endpoint churn.
 */
const TOTAL_BAND = 1.25
/**
 * Below this, the ratio band does not apply. The bulletins are a few hundred
 * bytes and move with their content: advisory-outlook.txt went 768 B -> 1.9 KB
 * -> 399 B across three runs (#4), a ratio no band would hold and a change
 * no bill would notice. A row this small only matters if it grows past the
 * floor, and then the band sees it.
 */
const ENDPOINT_FLOOR = 4 * 1024
/** One record per event, so a quiet Sun can empty them. */
const EVENT_LISTS = new Set([
  '/json/goes/primary/xray-flares-7-day.json',
  '/products/alerts.json'
])
const lowerLimit = (path, row) => (EVENT_LISTS.has(path) ? 0 : row.low)

const doc = fileURLToPath(new URL('../docs/noaa-products.md', import.meta.url))
const clientModule = new URL('../dist/noaa/client.js', import.meta.url)
const endpointsModule = new URL('../dist/endpoints.js', import.meta.url)

const KB = 1024
const SIZE = /^([\d.]+)\s*(B|KB|MB)$/
const UNITS = { B: 1, KB: KB, MB: KB * KB }

function bytesFrom(text) {
  const match = SIZE.exec(text.trim())
  return match ? Number(match[1]) * UNITS[match[2]] : null
}

const show = (bytes) =>
  bytes < KB ? `${Math.round(bytes)} B` : `${(bytes / KB).toFixed(1)} KB`

/** The documented figures: the payload-size table is the thing being checked. */
export function documented() {
  const text = readFileSync(doc, 'utf8')
  const measured = text.match(/Measured (\d{4}-\d{2}-\d{2})/)
  const rows = {}
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim())
    // | `/path` | `product` | interval | wire | low | high | decoded |
    if (cells.length !== 9 || !cells[1].startsWith('`/')) continue
    const wire = bytesFrom(cells[4])
    const low = bytesFrom(cells[5])
    const high = bytesFrom(cells[6])
    if (wire === null || low === null || high === null) continue
    rows[cells[1].replace(/`/g, '')] = {
      interval: cells[3].replace(/`/g, ''),
      wire,
      low,
      high
    }
  }
  return { date: measured ? measured[1] : 'unknown', rows }
}

/** Enough of a Publisher for the client; nothing here reaches a Signal K app. */
function quietPublisher(log) {
  return {
    meta: () => {},
    values: () => {},
    value: () => {},
    selfPath: () => undefined,
    status: () => {},
    fail: (message) => log.push(message),
    error: (message) => log.push(message),
    debug: () => {},
    // The CacheStore half of a Publisher. Nothing here caches anything -- this
    // script only measures endpoints -- but the interface is one object, and a
    // stub missing half of it fails only when something reaches for it.
    readCache: () => null,
    writeCache: () => {}
  }
}

async function measure(client, declaredEndpoints) {
  const results = []
  for (const [path, product] of ENDPOINTS) {
    let wire = null
    let status = null
    let failure = null

    // Two requests on purpose: `fetch` decompresses transparently, so the
    // bytes on the wire can only be counted off a raw socket, while the
    // client is what proves the plugin's own path still works.
    try {
      const raw = await wireBytes(path)
      wire = raw.wire
      status = raw.status
      if (status !== 200) failure = `HTTP ${status}`
    } catch (err) {
      failure = `request failed: ${err.message}`
    }

    if (!failure) {
      // client.json/client.text take the declared Endpoint object, not the
      // path string -- the client refuses (by identity, not by shape) any
      // endpoint that isn't the exact object in src/endpoints.ts's ENDPOINTS.
      const endpoint = declaredEndpoints.find((e) => e.subPath === path)
      if (!endpoint) {
        failure = 'not declared in src/endpoints.ts'
      } else {
        const isJson = path.endsWith('.json')
        try {
          const body = await (isJson
            ? client.json(endpoint, product)
            : client.text(endpoint, product))
          if (body === null || body === undefined || body === '') {
            failure = 'empty payload'
          }
        } catch (err) {
          failure = `client threw: ${err.message}`
        }
      }
    }

    results.push({ path, product, wire, status, failure })
  }
  return results
}

export function verdicts(results, expected) {
  let drift = false
  let unmeasured = 0
  const rows = []

  for (const result of results) {
    const doc = expected.rows[result.path]
    let change = '—'
    let verdict

    if (result.failure) {
      unmeasured++
      verdict = `could not measure (${result.failure})`
    } else if (!doc) {
      // The offline coverage test cannot see this one: the endpoint is in
      // ENDPOINTS but was never written into the doc.
      drift = true
      verdict = 'DRIFT: not in docs/noaa-products.md'
    } else {
      const ratio = result.wire / doc.wire
      change = `${ratio >= 1 ? '+' : ''}${((ratio - 1) * 100).toFixed(0)}%`
      const small = Math.max(result.wire, doc.high) < ENDPOINT_FLOOR
      const low = lowerLimit(result.path, doc)
      const out =
        !small &&
        (result.wire > doc.high * ENDPOINT_BAND ||
          result.wire < low / ENDPOINT_BAND)
      if (out) drift = true
      const range = low
        ? `outside ${show(low)}–${show(doc.high)}`
        : `over ${show(doc.high)}`
      verdict = out
        ? `DRIFT: ${range} by more than ${ENDPOINT_BAND}x`
        : result.wire >= low && result.wire <= doc.high
          ? small
            ? `in range (under ${show(ENDPOINT_FLOOR)})`
            : 'in range'
          : small
            ? `in band (under ${show(ENDPOINT_FLOOR)})`
            : 'in band'
    }

    rows.push({
      path: result.path,
      product: result.product,
      status: result.status ?? '—',
      wire: result.failure ? '—' : show(result.wire),
      documented: doc ? show(doc.wire) : '—',
      change,
      verdict
    })
  }

  return { rows, drift, unmeasured }
}

/** The per-poll figure the config panel quotes: the `updateInterval` rows. */
export function pollTotal(results, expected) {
  const rows = results.filter(
    (result) => expected.rows[result.path]?.interval === 'updateInterval'
  )
  if (rows.length === 0) return null
  if (rows.some((result) => result.failure)) return { incomplete: true }

  const measured = rows.reduce((sum, result) => sum + result.wire, 0)
  const sum = (field) =>
    rows.reduce((total, result) => total + expected.rows[result.path][field], 0)
  const documented = sum('wire')
  const low = sum('low')
  const high = sum('high')
  const floor = rows.reduce(
    (total, { path }) => total + lowerLimit(path, expected.rows[path]),
    0
  )
  const ratio = measured / documented
  return {
    measured,
    documented,
    low,
    high,
    ratio,
    drift: measured > high * TOTAL_BAND || measured < floor / TOTAL_BAND
  }
}

function report(lines) {
  const text = lines.join('\n')
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  }
}

function output(pairs) {
  if (!process.env.GITHUB_OUTPUT) return
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    Object.entries(pairs)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n') + '\n'
  )
}

async function main() {
  const { createClient } = await import(clientModule).catch(() => {
    console.error('dist/noaa/client.js is missing; run `npm run build` first.')
    process.exit(2)
  })
  const { ENDPOINTS: declaredEndpoints } = await import(endpointsModule).catch(
    () => {
      console.error('dist/endpoints.js is missing; run `npm run build` first.')
      process.exit(2)
    }
  )

  const expected = documented()
  const clientLog = []
  const results = await measure(
    createClient(quietPublisher(clientLog)),
    declaredEndpoints
  )
  const { rows, drift: rowDrift, unmeasured } = verdicts(results, expected)
  const total = pollTotal(results, expected)
  const totalDrift = Boolean(total && !total.incomplete && total.drift)
  const drift = rowDrift || totalDrift

  const lines = [
    `## NOAA wire sizes, ${new Date().toISOString().slice(0, 10)}`,
    '',
    `Against \`docs/noaa-products.md\`, measured ${expected.date}. ` +
      `Endpoint: drift only beyond the documented Low–High by ${ENDPOINT_BAND}x, ` +
      `above ${show(ENDPOINT_FLOOR)}; per-poll total: beyond the summed ranges by ` +
      `${TOTAL_BAND}x. Event lists have no lower limit, alone or in the total.`,
    '',
    '| Endpoint | Product | HTTP | Wire now | In docs | Change | Verdict |',
    '| --- | --- | --- | --- | --- | --- | --- |'
  ]
  for (const row of rows) {
    lines.push(
      `| \`${row.path}\` | ${row.product} | ${row.status} | ${row.wire} | ` +
        `${row.documented} | ${row.change} | ${row.verdict} |`
    )
  }
  lines.push('')
  if (!total || total.incomplete) {
    lines.push(
      '**Per-poll total: could not measure** — an `updateInterval` endpoint ' +
        'did not answer, so the sum would understate the cost.'
    )
  } else {
    lines.push(
      `**One \`updateInterval\` poll: ${show(total.measured)}** against ` +
        `${show(total.documented)} priced in the doc, ` +
        `${show(total.low)}–${show(total.high)} across its ranges ` +
        `(${total.ratio >= 1 ? '+' : ''}${((total.ratio - 1) * 100).toFixed(0)}% from priced)` +
        `${total.drift ? ' — **DRIFT**' : '.'}`
    )
  }
  if (unmeasured > 0) {
    lines.push(
      '',
      `${unmeasured} of ${results.length} endpoints could not be measured. ` +
        'That is a NOAA outage or a network failure, not drift, and is never ' +
        'asserted on.'
    )
  }
  if (clientLog.length > 0) {
    lines.push('', '### What the client reported', '')
    for (const message of [...new Set(clientLog)]) lines.push(`- ${message}`)
  }
  if (drift) {
    lines.push(
      '',
      'Re-run `node scripts/measure-noaa.mjs`, widen the Low–High of the ' +
        'payload-size table in `docs/noaa-products.md` to the new extreme (or ' +
        'update the row if the format changed), `wireBytes`/`wireRange` in ' +
        '`src/endpoints.ts` and `public/config-panel.js` (`test/endpoints.test.ts` pins all three), ' +
        'then close this. See ' +
        'https://github.com/mark-brannan/signalk-noaa-space-weather/issues/112.'
    )
  }

  report(lines)
  output({ drift: String(drift), unmeasured: String(unmeasured) })
  process.exit(drift ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
