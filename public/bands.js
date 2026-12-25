// The band-conditions panel: per band group, day and night, Good / Fair /
// Poor -- the shape of N0NBH's hamqsl.com panel, which is the most-embedded
// ham widget there is, and NOT its formula. hamqsl's mapping is unpublished
// (https://www.hamqsl.com/FAQ.html describes inputs, not the mapping), so
// cloning its output would be cloning a black box. What follows is our own
// mapping, every step of it traceable to a published input, and the panel
// labels itself an estimate.
//
// The derivation, in full. A band is judged at its lower edge against the
// same two-edged window the HF gauge draws (docs/hf-operator-view.md in the
// plugin repo: absorption is the floor, the MUF is the ceiling):
//
//   Poor  the D-RAP absorption cutoff has reached the band (measured,
//         >=1 dB), or the band is above the MUF (nothing comes back down).
//   Fair  under the MUF but above FOT_RATIO x MUF -- the top of the window,
//         where the ceiling's day-to-day scatter decides whether it opens.
//   Good  above the floor and at or under FOT_RATIO x MUF.
//   Unsure  clear of the ceiling, but nothing measured says whether it is
//         above the floor: "Good" here would be a guess in the one direction
//         that costs a skipper a missed call.
//
// Without a D-RAP reading the floor is bracketed rather than ignored, from the
// flare side: `absorptionBounds` below. A band under the bracket is Poor for
// certain, one inside it is Unsure, one above it is judged as usual.
//
// The ceiling is `estimateMufHz` from hf.js -- the same model, the same
// anchors, the same Kp storm term the gauge's MUF mark is drawn from -- taken
// at the vessel's local solar noon for the Day column and local midnight for
// the Night one. The floor is D-RAP at the vessel, which is a *now* reading,
// so it is applied only to the column the vessel is in now; the other column
// is ceiling-only and the panel says so. A measured MUF, the day one is
// published, likewise replaces the estimate in the current column only.
//
// X-ray flares and polar-cap absorption both reach the verdicts through the
// D-RAP floor, which models both; Kp reaches them through the ceiling's storm
// term. Protons get one more line of their own: at S1 and up NOAA's own S
// scale says HF is degraded through the polar regions, which is a claim about
// *paths* crossing the caps, not about the vessel's own sky, so it is a note
// under the table rather than a change to any cell.
import {
  MARINE_SSB_BAND_EDGES_HZ,
  R_FLUX_FLOORS,
  S1_PFU,
  cosSolarZenith,
  estimateMufHz,
  toPfu
} from './hf.js'
import { leafTime, leafValue } from './signalk.js'

/**
 * The frequency of optimum traffic as a fraction of the MUF. Convention, not
 * ours and not derived here: the long-standing propagation rule of thumb
 * (FOT / OWF ~= 0.85 MUF) for the frequency that holds up on most days of the
 * month, where the MUF itself holds on about half of them.
 */
export const FOT_RATIO = 0.85

/**
 * hamqsl's four groups, judged at each band's lower edge (Hz). The lower edges
 * are the same in all three ITU regions for these bands. A group reads as its
 * best band: the question the row answers is "is this pair worth trying", and
 * an operator facing a dead 80 m and an open 40 m will be on 40.
 */
export const HAM_BAND_GROUPS = [
  {
    label: '80–40 m',
    bands: [
      ['80 m', 3_500_000],
      ['40 m', 7_000_000]
    ]
  },
  {
    label: '30–20 m',
    bands: [
      ['30 m', 10_100_000],
      ['20 m', 14_000_000]
    ]
  },
  {
    label: '17–15 m',
    bands: [
      ['17 m', 18_068_000],
      ['15 m', 21_000_000]
    ]
  },
  {
    label: '12–10 m',
    bands: [
      ['12 m', 24_890_000],
      ['10 m', 28_000_000]
    ]
  }
]

/**
 * The marine SSB bands a boat actually works -- 4/6/8/12/16/22 MHz -- looked
 * up in `MARINE_SSB_BAND_EDGES_HZ` rather than copied, so these rows are
 * judged at exactly the edges the gauge ticks and the D-RAP zone ladder use.
 */
const MARINE_ROW_MHZ = [4, 6, 8, 12, 16, 22]
export const MARINE_BANDS = MARINE_ROW_MHZ.map((mhz) => {
  const hz = MARINE_SSB_BAND_EDGES_HZ.find(
    (edge) => Math.floor(edge / 1e6) === mhz
  )
  return { label: `${mhz} MHz`, bands: [[`${mhz} MHz`, hz]] }
})

const RANK = { poor: 0, unsure: 1, fair: 2, good: 3 }
export const VERDICT_LABEL = {
  good: 'Good',
  fair: 'Fair',
  unsure: 'Unsure',
  poor: 'Poor'
}

/**
 * How old an R level or an X-ray reading may be and still speak for now. A
 * chosen number: one missed poll at the default hour. A flare rises in minutes
 * and an R3 is over in about an hour, so an older reading can neither rule
 * absorption out nor still assert it.
 */
const FLARE_INPUT_MAX_AGE_MS = 2 * 3_600_000

/**
 * Past this latitude, protons funnelled in by the Earth's field absorb HF by
 * day and night, and no X-ray figure bounds that. A chosen number, the same 60
 * degrees the storm term reaches full weight at, not a measured cap edge.
 */
const POLAR_LATITUDE_DEG = 60

/**
 * What one press of the tile's D-RAP button downloads. A copy of
 * `DRAP.wireBytes` in src/endpoints.ts, which the page cannot import;
 * test/bands.test.ts holds the two together.
 */
export const DRAP_WIRE_BYTES = 2919

/**
 * NOAA's D-RAP relation for a flare, at the point under the sun and tapered by
 * the zenith angle: HAF = 10 log10(flux) + 65 MHz, x cos(zenith)^0.75, zero on
 * the night side. The frequency losing 1 dB, the same cutoff D-RAP publishes.
 * https://www.spaceweather.gov/content/global-d-region-absorption-prediction-documentation
 */
export function flareCutoffHz(fluxWm2, cosZenith) {
  if (cosZenith <= 0 || fluxWm2 <= 0) return 0
  const subsolarMhz = Math.max(0, 10 * Math.log10(fluxWm2) + 65)
  return subsolarMhz * cosZenith ** 0.75 * 1e6
}

/**
 * Where the absorption floor can be when D-RAP does not say, as `[low, high]`
 * in Hz. The measured X-ray flux pins it; an R level brackets it, because R3
 * says at least X1 and less than X10. Neither one leaves it open at the top.
 */
export function absorptionBounds({
  fluxWm2,
  rLevel,
  sLevel,
  latitude,
  longitude,
  at
}) {
  const cosZenith = cosSolarZenith(latitude, longitude, at)
  const cutoff = (flux) => flareCutoffHz(flux, cosZenith)
  let low = 0
  let high = cosZenith > 0 ? Infinity : 0
  if (Number.isFinite(fluxWm2)) low = high = cutoff(fluxWm2)
  else if (R_FLUX_FLOORS[rLevel] !== undefined) {
    low = cutoff(R_FLUX_FLOORS[rLevel])
    const next = R_FLUX_FLOORS[rLevel + 1]
    if (next !== undefined) high = cutoff(next)
  }
  if (inPolarProtonEvent(sLevel, latitude)) high = Infinity
  return [low, high]
}

const inPolarProtonEvent = (sLevel, latitude) =>
  sLevel >= 1 && Math.abs(latitude) >= POLAR_LATITUDE_DEG

/**
 * One band against one window. Null where no claim can be made: with no
 * ceiling there is nothing to judge "usable" against, and saying "Good" on
 * the floor alone is the unbacked claim the gauge refuses to make.
 */
export function bandVerdict(
  hz,
  { floorHz, floorMaxHz = floorHz, floorMeasured = true, ceilingHz }
) {
  if (!Number.isFinite(hz) || !Number.isFinite(ceilingHz)) return null
  if (Number.isFinite(floorHz) && floorHz >= hz)
    return {
      verdict: 'poor',
      reason: floorMeasured ? 'absorbed' : 'flare'
    }
  if (hz > ceilingHz) return { verdict: 'poor', reason: 'above-muf' }
  if (floorMaxHz !== null && floorMaxHz >= hz)
    return { verdict: 'unsure', reason: 'floor-unknown' }
  if (hz > FOT_RATIO * ceilingHz) return { verdict: 'fair', reason: 'near-muf' }
  return { verdict: 'good', reason: 'window' }
}

/** A group reads as its best band; null only when no band could be judged. */
export function groupVerdict(group, window) {
  let best = null
  for (const [name, hz] of group.bands) {
    const judged = bandVerdict(hz, window)
    if (judged && (!best || RANK[judged.verdict] > RANK[best.verdict]))
      best = { ...judged, band: name }
  }
  return best
}

/**
 * The instants the two columns are taken at: local solar noon and local
 * midnight at the vessel's longitude, on the UTC day of `at`. Only the hour
 * angle matters to the zenith term; the declination moves by a fraction of a
 * degree across the day and is far inside the estimate's own error.
 */
export function noonAndMidnight(longitude, at) {
  const time = at instanceof Date ? at : new Date(at)
  const dayStart = Date.UTC(
    time.getUTCFullYear(),
    time.getUTCMonth(),
    time.getUTCDate()
  )
  const noon = dayStart + (12 - longitude / 15) * 3_600_000
  return { noon: new Date(noon), midnight: new Date(noon + 12 * 3_600_000) }
}

const numberOrNull = (node) => {
  const value = leafValue(node)
  return Number.isFinite(value) ? value : null
}

/** A node's number, or null once it is too old to speak for `now`. */
const recentNumber = (node, now) =>
  now.getTime() - Date.parse(leafTime(node)) <= FLARE_INPUT_MAX_AGE_MS
    ? numberOrNull(node)
    : null

/** The R level an X-ray flux amounts to. */
const rLevelOf = (fluxWm2) =>
  R_FLUX_FLOORS.findLastIndex((floor) => fluxWm2 >= floor)

/**
 * The flare reading to judge absorption by: the X-ray flux or the R level,
 * whichever is newer, because an hours-old flux must not talk over an R level
 * that has seen the flare since. Null when neither is recent.
 */
function flareReading(data, now) {
  const xray = data?.xrayFlux
  const blackout = data?.scalesNow?.R
  const fluxWm2 = recentNumber(xray, now)
  const rLevel = recentNumber(blackout, now)
  if (fluxWm2 === null && rLevel === null) return null
  const fluxIsNewest =
    rLevel === null ||
    (fluxWm2 !== null &&
      Date.parse(leafTime(xray)) >= Date.parse(leafTime(blackout)))
  return fluxIsNewest
    ? { node: xray, fluxWm2, rLevel: rLevelOf(fluxWm2) }
    : { node: blackout, fluxWm2: null, rLevel }
}

/**
 * What the column that is not now is called. Solar time at the vessel decides
 * whether the next daylight is today's or tomorrow's.
 */
function forecastLabel(isDay, longitude, now) {
  if (isDay) return 'Tonight'
  const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60
  const solarHours = (utcHours + longitude / 15 + 24) % 24
  return solarHours < 12 ? 'Today' : 'Tomorrow'
}

/**
 * The whole panel, from the same Signal K tree `hfCard` reads. Pure: `at` is
 * a parameter so a fixture decides which column is "now".
 */
export function bandConditions(data, at = new Date()) {
  const sfu = numberOrNull(data?.f107)
  const kp = numberOrNull(data?.kp?.observed)
  const cutoffHz = numberOrNull(data?.drap?.highest_affected_frequency)
  const measuredMufHz = numberOrNull(data?.muf)
  const protonPfu = toPfu(numberOrNull(data?.protonFlux))
  const position = leafValue(data?.position)
  const latitude = position?.latitude
  const longitude = position?.longitude
  const hasPosition = Number.isFinite(latitude) && Number.isFinite(longitude)
  const now = at instanceof Date ? at : new Date(at)

  const estimateAt = (when) =>
    hasPosition
      ? estimateMufHz({ sfu, latitude, longitude, at: when, kp })
      : null

  const flare = cutoffHz === null ? flareReading(data, now) : null
  const sLevel = recentNumber(data?.scalesNow?.S, now)
  const polarProtonEvent = hasPosition && inPolarProtonEvent(sLevel, latitude)

  let columns = []
  if (hasPosition) {
    const { noon, midnight } = noonAndMidnight(longitude, now)
    // Day or night at the vessel now: which column the measured floor reads.
    const isDay = cosSolarZenith(latitude, longitude, now) > 0
    const [floorHz, floorMaxHz] =
      cutoffHz !== null
        ? [cutoffHz, cutoffHz]
        : absorptionBounds({
            fluxWm2: flare?.fluxWm2,
            rLevel: flare?.rLevel,
            sLevel,
            latitude,
            longitude,
            at: now
          })
    const forecast = forecastLabel(isDay, longitude, now)
    // No flare lasts into the other column, but the protons behind a polar
    // event absorb day and night, so there the forecast is left open too.
    const forecastFloorMaxHz = polarProtonEvent ? Infinity : null
    columns = [
      { key: 'day', label: isDay ? 'Day' : forecast, at: noon, current: isDay },
      {
        key: 'night',
        label: isDay ? forecast : 'Night',
        at: midnight,
        current: !isDay
      }
    ].map((column) => {
      const measured = column.current && measuredMufHz !== null
      const ceilingHz = measured ? measuredMufHz : estimateAt(column.at)
      return {
        ...column,
        ceilingHz,
        ceilingEstimated: !measured && ceilingHz !== null,
        floorHz: column.current ? floorHz : null,
        floorMaxHz: column.current ? floorMaxHz : forecastFloorMaxHz,
        floorMeasured: column.current && cutoffHz !== null
      }
    })
  }

  const rows = (groups) =>
    groups.map((group) => ({
      label: group.label,
      cells: columns.map((column) => groupVerdict(group, column))
    }))

  // The oldest input the estimate rests on, so the panel can say it is
  // reading from a cache rather than letting a stale F10.7 pass as today's.
  const times = [
    leafTime(data?.f107),
    leafTime(data?.kp?.observed),
    leafTime(data?.drap?.highest_affected_frequency),
    leafTime(flare?.node)
  ].filter(Boolean)
  const oldestInputAt = times.length
    ? times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b))
    : null

  const judged = columns.some((column) => column.ceilingHz !== null)
  return {
    available: judged,
    missing: judged
      ? []
      : [
          ...(sfu === null ? ['solar flux'] : []),
          ...(hasPosition ? [] : ['a position fix'])
        ],
    columns,
    ham: rows(HAM_BAND_GROUPS),
    marine: rows(MARINE_BANDS),
    rLevel: flare?.rLevel ?? null,
    polarProtonEvent,
    polarPathsDegraded: protonPfu !== null && protonPfu >= S1_PFU,
    oldestInputAt
  }
}

const REASON = {
  absorbed: 'absorbed by D-RAP (measured)',
  flare: 'absorbed, estimated from the X-ray flare level',
  'floor-unknown': 'may be absorbed, nothing measured says',
  'above-muf': 'above the MUF',
  'near-muf': `within ${Math.round((1 - FOT_RATIO) * 100)}% under the MUF`,
  window: 'inside the window'
}

const mhz = (hz) => (hz / 1e6).toFixed(1)

function cellMarkup(cell, column) {
  if (!cell) return '<td class="bc-none">&mdash;</td>'
  const title =
    `${cell.band}: ${REASON[cell.reason]}; ` +
    `MUF ${mhz(column.ceilingHz)} MHz${column.ceilingEstimated ? ' est' : ''}` +
    (column.floorMeasured
      ? `, absorbed below ${mhz(column.floorHz)} MHz`
      : ', floor not measured')
  return `<td class="bc-${cell.verdict}" title="${title}">${VERDICT_LABEL[cell.verdict]}</td>`
}

function tableMarkup(caption, rows, columns) {
  const head = columns
    .map(
      (c) =>
        `<th scope="col"${c.current ? ' class="bc-now"' : ''}>${c.label}${c.current ? ' <span class="bc-now-tag">now</span>' : ''}</th>`
    )
    .join('')
  const body = rows
    .map(
      (r) =>
        `<tr><th scope="row">${r.label}</th>${r.cells.map((cell, i) => cellMarkup(cell, columns[i])).join('')}</tr>`
    )
    .join('')
  return `<table class="bc-table"><caption>${caption}</caption><thead><tr><td></td>${head}</tr></thead><tbody>${body}</tbody></table>`
}

/** The rows of the column marked now that read Unsure, named in one phrase. */
function unsureRows({ columns, ham, marine }) {
  const now = columns.findIndex((column) => column.current)
  const unsure = (rows) =>
    rows
      .filter((row) => row.cells[now]?.verdict === 'unsure')
      .map((row) => row.label)
  const hamLabels = unsure(ham)
  const marineLabels = unsure(marine)
  if (hamLabels.length + marineLabels.length === ham.length + marine.length)
    return 'Any band'
  const marineMhz = marineLabels.map((label) => label.replace(' MHz', ''))
  return [
    hamLabels.join(', '),
    marineMhz.length ? `${marineMhz.join(', ')} MHz marine` : ''
  ]
    .filter(Boolean)
    .join(' and ')
}

/** What is going on now that decides absorption, in a sentence or two. */
function absorptionCause({ columns, rLevel, polarProtonEvent }) {
  const isDay = columns.find((column) => column.current).key === 'day'
  const flare = !isDay
    ? 'Flares absorb nothing at night.'
    : rLevel === null
      ? 'No recent flare reading.'
      : rLevel === 0
        ? 'No radio blackout now.'
        : `R${rLevel} radio blackout now.`
  return polarProtonEvent
    ? `${flare} Proton event near the pole.`
    : flare
}

const SETTINGS_LINK =
  '<a href="../admin/#/apps/configuration/signalk-noaa-space-weather">plugin settings</a>'

/**
 * What stands in for a missing D-RAP reading, and how to get one. The way out
 * is given only where something is Unsure, and only what can work: `drap` is
 * null with no plugin running, and one already on its schedule has no setting
 * left to turn on.
 */
function absorptionNotes(conditions, drap) {
  const cause = absorptionCause(conditions)
  const unsure = unsureRows(conditions)
  if (!unsure)
    return [
      conditions.rLevel === null
        ? cause
        : `${cause} With no D-RAP reading, absorption is estimated from the flare level.`
    ]
  return [
    `${cause} ${unsure} may be open or absorbed.`,
    drap
      ? `Press &ldquo;${drap.buttonLabel}&rdquo; for NOAA&rsquo;s reading here, about ${Math.round(DRAP_WIRE_BYTES / 1024)} KB.`
      : '',
    drap && !drap.scheduled
      ? `To keep it current, turn on HF absorption in the ${SETTINGS_LINK}.`
      : ''
  ]
}

/**
 * The panel as markup. `drap` is the tile's button as the page has it:
 * its label, and whether D-RAP is on a schedule. `asOf` is the page's own formatting of
 * `oldestInputAt` and whether it is stale, so this module needs no clock
 * policy of its own.
 */
export function bandPanelMarkup(conditions, asOf = null, drap = null) {
  const info =
    '<span class="info" tabindex="0">i<span class="bubble">Our own mapping, not ' +
    'hamqsl&rsquo;s (theirs is unpublished). Each band is judged at its lower edge. ' +
    '<b>Poor</b>: under the D-RAP absorption cutoff, or above the MUF. ' +
    '<b>Unsure</b>: no D-RAP reading, and the flare level cannot rule absorption out, or a proton event near the pole. ' +
    `<b>Fair</b>: in the top ${Math.round((1 - FOT_RATIO) * 100)}% under the MUF. ` +
    `<b>Good</b>: below that (the conventional optimum working frequency, ${FOT_RATIO}&times;MUF) ` +
    'and above the cutoff. The MUF is the same estimate the gauge marks &mdash; F10.7, ' +
    'position, time of day and Kp &mdash; at local noon and midnight. D-RAP is a reading for ' +
    'now, so it only applies to the column marked now. A group shows its best band.</span></span>'
  const head = `<div class="bc-head"><span class="bc-title">Band conditions</span><span class="bc-est">estimate</span>${info}</div>`
  if (!conditions.available) {
    return `<div class="bc">${head}<div class="bc-empty">Needs ${conditions.missing.join(' and ') || 'solar flux and a position fix'}.</div></div>`
  }
  const { columns } = conditions
  const other = columns.find((c) => !c.current)
  const now = columns.find((c) => c.current)
  const notes = [
    ...(now.floorMeasured ? [] : absorptionNotes(conditions, drap)),
    conditions.polarProtonEvent
      ? `${other.label}: may be absorbed &mdash; a proton event absorbs HF near the pole day and night.`
      : `${other.label}: ceiling only &mdash; ${now.floorMeasured ? 'D-RAP is read' : 'absorption is judged'} for the half you are in now.`,
    conditions.polarPathsDegraded
      ? '<span class="bc-warn">Proton event (S1+): paths crossing the polar caps are degraded whatever the rows say.</span>'
      : '',
    asOf
      ? `<span${asOf.stale ? ' class="stale"' : ''}>Oldest input ${asOf.text}${asOf.stale ? ' (stale)' : ''}.</span>`
      : ''
  ].filter(Boolean)
  return `<div class="bc">${head}
    <div class="bc-tables">${tableMarkup('Amateur', conditions.ham, columns)}${tableMarkup('Marine SSB', conditions.marine, columns)}</div>
    <div class="bc-notes">${notes.map((n) => `<div>${n}</div>`).join('')}</div>
  </div>`
}
