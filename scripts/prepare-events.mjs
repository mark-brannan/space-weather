// Prepares the event packs' payloads and event.json from archived NOAA files.
// Run by hand, only when a pack's recipe below changes; the archive is a
// folder of downloads, not in this repo. event.json names where each came from.
//
//   node scripts/prepare-events.mjs <archive>
//   npm run build && node scripts/capture-snapshot.mjs --event events/<name>
//
// The one rule: nothing in a pack is information from after its moment. A
// payload is one of
//
//   captured    a Wayback Machine capture of the endpoint itself
//   trimmed     a later or wider capture, with the rows from after the moment
//               (and outside the endpoint's own window) removed
//   recomputed  written in the endpoint's shape from SWPC's yearly files
//   absent      no archive has it, so the pack does not either
//
// A figure revised after the moment cannot always be told from the one read
// that day; where a payload carries one, its note says so.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

import { payloadPath } from './event-source.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARCHIVE = process.argv[2]
if (!ARCHIVE) throw new Error('usage: prepare-events.mjs <archive>')

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const SCALES = '/products/noaa-scales.json'
const FLARE_LATEST = '/json/goes/primary/xray-flares-latest.json'
const FLARES = '/json/goes/primary/xray-flares-7-day.json'
const KP = '/products/noaa-planetary-k-index-forecast.json'
const OUTLOOK = '/text/27-day-outlook.txt'
const WIND_SPEED = '/products/summary/solar-wind-speed.json'
const WIND_FIELD = '/products/summary/solar-wind-mag-field.json'
const F107 = '/json/f107_cm_flux.json'
const XRAYS = '/json/goes/primary/xrays-6-hour.json'
const PROTONS = '/json/goes/primary/integral-protons-6-hour.json'
const WWV = '/text/wwv.txt'
const INDICES = '/text/daily-solar-indices.txt'
const AURORA = '/json/ovation_aurora_latest.json'
const DRAP = '/text/drap_global_frequencies.txt'
const ADVISORY = '/text/advisory-outlook.txt'
const ALERTS = '/products/alerts.json'

const WAREHOUSE = 'ftp://ftp.swpc.noaa.gov/pub/warehouse/2024/'

/** The Wayback Machine keeps some bodies gzipped, whatever their name says. */
function readArchive(name) {
  const bytes = fs.readFileSync(path.join(ARCHIVE, name))
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b
  return (gzipped ? zlib.gunzipSync(bytes) : bytes).toString('utf8')
}

/** NOAA's 2024 payloads write UTC as `2024-05-12 11:20:00.000`, with no zone. */
const utc = (text) =>
  /Z$/.test(text) ? text : text.trim().replace(' ', 'T').split('.')[0] + 'Z'
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z')
const dayOf = (moment) => moment.slice(0, 10)

/** `folder` is where in the archive the capture is, `from` the NOAA path. */
function wayback(id, from, folder = '') {
  return {
    text: () =>
      readArchive(path.join(folder, `${id}.${path.posix.basename(from)}`)),
    source: `https://web.archive.org/web/${id}id_/https://services.swpc.noaa.gov${from}`
  }
}

const captured = (id, from, { folder, note } = {}) => {
  const { text, source } = wayback(id, from, folder)
  return { method: 'captured', source, note, payload: text }
}

/** The solar wind summaries, whose only change is the zone they left out. */
const capturedWind = (id, from, { folder, note } = {}) => {
  const { text, source } = wayback(id, from, folder)
  const zone =
    'TimeStamp is rewritten as ISO 8601 with its Z; NOAA served it with no time zone.'
  return {
    method: 'captured',
    source,
    note: [note, zone].filter(Boolean).join(' '),
    payload: () => {
      const row = JSON.parse(text())
      return JSON.stringify({ ...row, TimeStamp: utc(row.TimeStamp) })
    }
  }
}

/**
 * The six hours of averages that were complete by the moment. A row is tagged
 * with a time and covers `averageMinutes` from it, so the one tagged with the
 * moment itself was still being measured.
 */
const sixHours = (id, from, averageMinutes, { folder } = {}) => {
  const { text, source } = wayback(id, from, folder)
  return {
    method: 'trimmed',
    source,
    note: `The six hours of ${averageMinutes}-minute averages complete by the moment, out of a three-day capture taken after it.`,
    payload: (moment) => {
      const end = Date.parse(moment) - averageMinutes * MINUTE_MS
      return JSON.stringify(
        JSON.parse(text()).filter(({ time_tag }) => {
          const at = Date.parse(time_tag)
          return at <= end && at > end - 6 * HOUR_MS
        })
      )
    }
  }
}

/** One day's rows of a yearly SWPC table, as `[date, ...columns]`. */
const dailyRows = (name) =>
  readArchive(`warehouse/${name}`)
    .split('\n')
    .filter((line) => /^\d{4} \d\d \d\d /.test(line))
    .map((line) => [
      line.slice(0, 10).replaceAll(' ', '-'),
      ...line.slice(10).trim().split(/\s+/)
    ])

const f107 = {
  method: 'recomputed',
  source: `${WAREHOUSE}2024_DSD.txt`,
  note: "The daily 10.7 cm flux of the 30 days before the moment's day, dated at the 20:00Z Noon reading it is taken from. The file was issued at the end of the year, so a flux corrected since would carry the correction.",
  payload: (moment) =>
    JSON.stringify(
      dailyRows('2024_DSD.txt')
        .filter(([day]) => day < dayOf(moment))
        .slice(-30)
        .reverse()
        .map(([day, flux]) => ({
          time_tag: `${day}T20:00:00`,
          frequency: 2800,
          flux: Number(flux),
          reporting_schedule: 'Noon'
        }))
    )
}

/**
 * The X-ray flares that had begun in the week before the moment, oldest first,
 * from the daily event lists. Only what a list states is written: the peak
 * flux to more digits, the ratios and the class at the end are left out, and
 * the products rank on the class without them.
 */
function flaresAt(moment) {
  const now = Date.parse(moment)
  const flares = new Map()
  // A day more than the window, for a flare that began before midnight.
  for (let back = 8; back >= 0; back--) {
    const day = iso(now - back * DAY_MS).slice(0, 10)
    const list = `warehouse/ev/2024_events/${day.replaceAll('-', '')}events.txt`
    for (const line of readArchive(list).split('\n')) {
      const row =
        /^ *\d+ (\+)? +(\d{4}) +(\d{4}) +(\d{4}) +G(\d+) +\S+ +XRA +1-8A +([ABCMX][\d.]+)/.exec(
          line
        )
      if (!row) continue
      const [, preferred, begin, max, end, satellite, flareClass] = row
      // Only the begin time is certainly on the list's own day.
      const beginMs = Date.parse(
        `${day}T${begin.slice(0, 2)}:${begin.slice(2)}Z`
      )
      const after = (hhmm) => {
        const at = Date.parse(`${day}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}Z`)
        return at < beginMs ? at + DAY_MS : at
      }
      if (beginMs > now || beginMs <= now - 7 * DAY_MS) continue
      if (after(max) > now)
        throw new Error(`the ${flareClass} flare had not peaked by ${moment}`)
      // One flare can be listed twice; the `+` marks the preferred report.
      if (flares.has(beginMs) && !preferred) continue
      flares.set(beginMs, {
        time_tag: iso(beginMs),
        begin_time: iso(beginMs),
        max_time: iso(after(max)),
        max_class: flareClass,
        // As NOAA serves a flare still in progress: it has no end yet.
        end_time: after(end) > now ? null : iso(after(end)),
        satellite: Number(satellite)
      })
    }
  }
  return [...flares.values()].sort((a, b) =>
    a.begin_time < b.begin_time ? -1 : 1
  )
}

const flares = (pick, note) => ({
  method: 'recomputed',
  source: `${WAREHOUSE}2024_events.tar.gz`,
  note: `From the XRA rows of the daily event lists, only flares that had begun by the moment. ${note} The lists were edited over the following days, so a class or time may differ slightly from the one first served.`,
  payload: (moment) => JSON.stringify(pick(flaresAt(moment)))
})

const absent = (note) => ({ method: 'absent', source: null, note })

const EVENTS = {
  'gannon-2024-05-after-peak': {
    title: 'Gannon storm, the evening after the peak',
    moment: '2024-05-12T22:13:00Z',
    reached: [
      {
        figure: 'Kp 9.00 (G5)',
        at: '2024-05-10T21:00:00Z',
        source:
          'noaa-planetary-k-index-forecast.json, observed rows; again in the periods from 2024-05-11T00:00Z and 09:00Z'
      },
      {
        figure: 'X5.8 flare (R3)',
        at: '2024-05-11T01:23:00Z',
        source: 'xray-flares-7-day.json'
      },
      {
        figure: 'Estimated planetary A-index 272',
        at: '2024-05-11T00:00:00Z',
        source: 'wwv.txt, for the whole of 11 May'
      }
    ],
    endpoints: {
      [SCALES]: captured('20240512204149', SCALES),
      [FLARE_LATEST]: flares(
        (all) => all.slice(-1),
        'The latest, an M1.1, had ended one minute before the moment.'
      ),
      [FLARES]: flares((all) => all, 'The seven days ending at the moment.'),
      [KP]: captured('20240512211318', KP),
      [OUTLOOK]: captured('20240512195730', OUTLOOK),
      [WIND_SPEED]: capturedWind('20240512220949', WIND_SPEED, {
        note: "The product stamps speed and field with one time, the field's, so in the snapshot this 22:06Z speed reads as 11:20Z."
      }),
      [WIND_FIELD]: capturedWind('20240512112321', WIND_FIELD, {
        note: 'Nearly 11 hours old at the moment. A capture from 22:09Z exists but could not be retrieved.'
      }),
      [F107]: f107,
      [XRAYS]: sixHours(
        '20240513004322',
        '/json/goes/primary/xrays-3-day.json',
        1
      ),
      [PROTONS]: sixHours(
        '20240513140532',
        '/json/goes/primary/integral-protons-3-day.json',
        5
      ),
      [WWV]: captured('20240512195614', WWV),
      [INDICES]: captured('20240511111443', INDICES, {
        note: 'A day old at the moment: its newest row is 10 May.'
      }),
      [AURORA]: captured('20240512200025', AURORA),
      [DRAP]: captured('20240512200017', DRAP),
      [ADVISORY]: captured('20240512195819', ADVISORY),
      [ALERTS]: captured('20240512204247', ALERTS)
    }
  },
  'gannon-2024-05-peak': {
    title: 'Gannon storm, at the peak',
    moment: '2024-05-11T01:30:00Z',
    reached: [
      {
        figure: 'Kp 9.00 (G5)',
        at: '2024-05-10T21:00:00Z',
        source:
          'noaa-planetary-k-index-forecast.json, the last complete 3-hour period'
      },
      {
        figure: 'X5.8 flare (R3), still in progress',
        at: '2024-05-11T01:23:00Z',
        source: 'xray-flares-latest.json; R3 from noaa-scales.json'
      },
      {
        figure: 'G4 in progress',
        at: '2024-05-11T01:20:00Z',
        source: 'noaa-scales.json'
      }
    ],
    endpoints: {
      [SCALES]: captured('20240511012148', SCALES, { folder: 'peak' }),
      [FLARE_LATEST]: flares(
        (all) => all.slice(-1),
        'The X5.8 had peaked but not ended, so its end time is null.'
      ),
      [FLARES]: flares(
        (all) => all,
        'The seven days ending at the moment. The X5.8 had not ended, so its end time is null.'
      ),
      [KP]: {
        method: 'trimmed',
        source: wayback('20240511225235', KP).source,
        note: 'Observed rows of the 3-hour periods complete by the moment. The period from 00:00Z was still running, so its final value was not known and is left out. The predicted rows were made after the moment and are left out: no capture has the forecast that stood at it.',
        payload: (moment) => {
          const [header, ...rows] = JSON.parse(
            wayback('20240511225235', KP, 'peak').text()
          )
          const complete = rows.filter(
            ([at, , kind]) =>
              kind === 'observed' &&
              Date.parse(utc(at)) + 3 * HOUR_MS <= Date.parse(moment)
          )
          return JSON.stringify([header, ...complete])
        }
      },
      [OUTLOOK]: captured('20240512195730', OUTLOOK, {
        note: 'Captured after the moment, but issued 2024-05-06 06:28Z and weekly, so this is the issue that was in force.'
      }),
      [WIND_SPEED]: capturedWind('20240510183050', WIND_SPEED, {
        folder: 'peak',
        note: 'Seven hours old at the moment; the next capture is from after it.'
      }),
      [WIND_FIELD]: capturedWind('20240510183051', WIND_FIELD, {
        folder: 'peak',
        note: 'Seven hours old at the moment; the next capture is from after it.'
      }),
      [F107]: f107,
      [XRAYS]: sixHours(
        '20240513004322',
        '/json/goes/primary/xrays-3-day.json',
        1
      ),
      [PROTONS]: sixHours(
        '20240511084159',
        '/json/goes/primary/integral-protons-3-day.json',
        5,
        { folder: 'peak' }
      ),
      [WWV]: {
        method: 'recomputed',
        // No bulletin was issued to take a time from: the day it describes.
        asOf: '2024-05-10T00:00:00Z',
        source: `${WAREHOUSE}2024_DGD.txt`,
        note: "Not a NOAA bulletin: one sentence in the bulletin's wording, carrying the estimated planetary A of the last complete day. The file was issued at the end of the year, so the estimate broadcast that night may have differed.",
        payload: (moment) => {
          const row = dailyRows('2024_DGD.txt')
            .filter(([day]) => day < dayOf(moment))
            .at(-1)
          // date, then A and eight K for each of Fredericksburg, College and
          // the planetary estimate. A missing K is written -1 with no space
          // before it, so the planetary A is counted from the end.
          const a = Number(row.at(-9))
          const name = (day) =>
            new Date(day).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'long',
              timeZone: 'UTC'
            })
          const at = new Date(moment)
          const month = at.toLocaleDateString('en-US', {
            month: 'short',
            timeZone: 'UTC'
          })
          return [
            ':Product: Reconstruction from 2024_DGD.txt, not a NOAA bulletin',
            `:Issued: ${moment.slice(0, 4)} ${month} ${moment.slice(8, 10)} ${moment.slice(11, 16).replace(':', '')} UTC`,
            `Solar-terrestrial indices for ${name(row[0])} follow.`,
            `Estimated planetary A-index ${a}.`,
            ''
          ].join('\n')
        }
      },
      [INDICES]: {
        method: 'trimmed',
        source: wayback('20240511111443', INDICES).source,
        note: "Issued 2024-05-11 08:25Z, after the moment. Only rows for days before the moment's day are kept, which is all of them: the newest is 10 May.",
        payload: (moment) =>
          wayback('20240511111443', INDICES)
            .text()
            .split('\n')
            .filter(
              (line) =>
                !/^\d{4} \d\d \d\d /.test(line) ||
                line.slice(0, 10).replaceAll(' ', '-') < dayOf(moment)
            )
            .join('\n')
      },
      [AURORA]: absent('No capture of the grid from before 2024-05-12 20:00Z.'),
      [DRAP]: absent('No capture of the grid from before 2024-05-12 20:00Z.'),
      [ADVISORY]: captured('20240512195819', ADVISORY, {
        note: 'Captured after the moment, but issued 2024-05-06 06:30Z and weekly, so this is the issue that was in force.'
      }),
      [ALERTS]: captured('20240511004437', ALERTS, {
        folder: 'peak',
        note: 'Messages issued in the 45 minutes between the capture and the moment are not in it.'
      })
    }
  }
}

const issued = (text) => {
  const [, y, mon, d, hhmm] =
    /\n:Issued: (\d{4}) (\w{3}) (\d\d) (\d{4}) UTC/.exec(text)
  return iso(
    Date.parse(`${d} ${mon} ${y} ${hhmm.slice(0, 2)}:${hhmm.slice(2)} UTC`)
  )
}
const newest = (times) => times.map(utc).sort().at(-1)

/** When each payload's newest observation, or its issue, is from. */
const AS_OF = {
  [SCALES]: (t) => {
    const now = JSON.parse(t)['0']
    return `${now.DateStamp}T${now.TimeStamp}Z`
  },
  [FLARE_LATEST]: (t) => AS_OF[FLARES](t),
  [FLARES]: (t) => newest(JSON.parse(t).map((f) => f.end_time ?? f.max_time)),
  [KP]: (t) =>
    newest(
      JSON.parse(t)
        .slice(1)
        .filter(([, , kind]) => kind === 'observed')
        .map(([at]) => at)
    ),
  [OUTLOOK]: issued,
  [WIND_SPEED]: (t) => JSON.parse(t).TimeStamp,
  [WIND_FIELD]: (t) => JSON.parse(t).TimeStamp,
  [F107]: (t) => newest(JSON.parse(t).map((r) => r.time_tag)),
  [XRAYS]: (t) => newest(JSON.parse(t).map((r) => r.time_tag)),
  [PROTONS]: (t) => newest(JSON.parse(t).map((r) => r.time_tag)),
  [WWV]: issued,
  // The table's newest day, since its issue time can be after the moment.
  [INDICES]: (t) =>
    `${t
      .split('\n')
      .filter((line) => /^\d{4} \d\d \d\d /.test(line))
      .at(-1)
      .slice(0, 10)
      .replaceAll(' ', '-')}T00:00:00Z`,
  [AURORA]: (t) => JSON.parse(t)['Observation Time'],
  [DRAP]: (t) => utc(/Valid At : (.*) UTC/.exec(t)[1] + ':00'),
  [ADVISORY]: issued,
  [ALERTS]: (t) => newest(JSON.parse(t).map((r) => r.issue_datetime))
}

for (const [name, { title, moment, reached, endpoints }] of Object.entries(
  EVENTS
)) {
  const dir = path.join(REPO, 'events', name)
  fs.rmSync(path.join(dir, 'payloads'), { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'payloads'), { recursive: true })
  const provenance = {}
  for (const [subPath, recipe] of Object.entries(endpoints)) {
    const { method, source, note, payload } = recipe
    let asOf = null
    if (payload) {
      const text = payload(moment)
      fs.writeFileSync(payloadPath(dir, subPath), text)
      asOf = recipe.asOf ?? AS_OF[subPath](text)
      if (!(Date.parse(asOf) <= Date.parse(moment)))
        throw new Error(`${name} ${subPath} is from ${asOf}, after the moment`)
    }
    provenance[subPath] = { method, asOf, source, ...(note && { note }) }
  }
  const event = {
    title,
    moment,
    statement:
      'A reconstruction from archived NOAA data, assembled for this project. It is not an official NOAA product, and NOAA has not reviewed or endorsed it.',
    reached,
    endpoints: provenance
  }
  fs.writeFileSync(
    path.join(dir, 'event.json'),
    JSON.stringify(event, null, 2) + '\n'
  )
  console.log(`prepared events/${name}`)
}
