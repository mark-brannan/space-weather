# NOAA SWPC products: measured behaviour

**This file is the source of truth for how NOAA's endpoints actually behave.**
Nothing here is inferred from documentation, a header, or a plausible-sounding
argument — every number was produced by `scripts/measure-noaa.mjs` against the
live service, and carries the date it was taken.

Two rules that exist because breaking them cost a day:

- **Don't restate these numbers in a source comment.** They are dated
  observations, and a comment cannot carry a date that anyone will update. Code
  comments get to hold invariants ("a truncated payload must not be recovered")
  and point here for the rest.
- **Don't cite this file as proof of something it doesn't say.** Measuring one
  endpoint is not measuring nine. Where a row is missing, the answer is
  "unmeasured", not "presumably the same".

Re-measure with:

```shell
node scripts/measure-noaa.mjs            # sizes and conditional GET, ~6 min
node scripts/measure-noaa.mjs --cadence  # adds a 15-minute content watch
```

Two checks stand behind this file, because the numbers below went weeks out of
date without anything noticing. `test/endpoints.test.ts` pins that every
endpoint declared in `src/endpoints.ts` is measured here, offline, in the
normal suite -- an endpoint nobody measured cannot show up as missing from a
measurement. `scripts/check-noaa-live.mjs`, run weekly by
`.github/workflows/noaa-drift.yml`, re-measures the payload-size table against
the live service and opens an issue when a row or the per-poll total leaves
its documented range (plus a margin); the event lists have an upper limit only.

## Endpoints

| Endpoint | Product | Notes |
| --- | --- | --- |
| `/products/noaa-scales.json` | `scales` | G/S/R observed + 3-day forecast |
| `/json/goes/primary/xray-flares-latest.json` | `scales` | flare class, e.g. `B5.7` |
| `/json/goes/primary/xray-flares-7-day.json` | `scales` | one record per flare, for the 24-hour peak |
| `/products/noaa-planetary-k-index-forecast.json` | `kp` | shape alternates, see below |
| `/products/summary/solar-wind-speed.json` | `solarWind` | shape changed once, see below |
| `/products/summary/solar-wind-mag-field.json` | `solarWind` | shape changed once, see below |
| `/json/goes/primary/xrays-6-hour.json` | `goesFlux` | X-ray flux time series, both channels |
| `/json/goes/primary/integral-protons-6-hour.json` | `goesFlux` | integral proton flux time series |
| `/products/alerts.json` | `alerts` | rolling 30-day archive, see below |
| `/json/f107_cm_flux.json` | `f107` | three readings a day; only "Noon" is used |
| `/json/ovation_aurora_latest.json` | `aurora` | the largest single payload |
| `/text/drap_global_frequencies.txt` | `drap` | global HF absorption grid, plain text |
| `/text/advisory-outlook.txt` | `advisory` | weekly bulletin, plain text |
| `/text/27-day-outlook.txt` | `outlook27` | daily rows for one solar rotation, plain text |
| `/text/wwv.txt` | `aIndex` | the WWV geophysical alert bulletin, plain text |
| `/text/daily-solar-indices.txt` | `sunspot` | last 30 daily rows (DSD.txt), plain text |

## Payload size

Measured 2026-11-17 and re-measured 2026-12-18, every endpoint the plugin
fetches, in one run of `scripts/measure-noaa.mjs`. Wire size is the bytes off the socket with
`Accept-Encoding: gzip`, which is what the plugin actually costs. The decoded
size is what a fixture on disk shows, and quoting it overstates the cost by
roughly ten times.

**Read the wire column off a raw socket, not off `content-length`.** NOAA
serves the gzipped endpoints chunked, so most of them state no length at all;
`wireBytes` counts raw chunks through `node:https` for that reason. An earlier
version asked `fetch` for the header and reported "unknown" for every endpoint
that mattered, which is part of how the totals below went stale unnoticed.

| Endpoint | Product | Interval | Wire | Low | High | Decoded |
| --- | --- | --- | --- | --- | --- | --- |
| `/products/noaa-scales.json` | `scales` | `updateInterval` | 207 B | 195 B | 223 B | 1.1 KB |
| `/json/goes/primary/xray-flares-latest.json` | `scales` | `updateInterval` | 450 B | 422 B | 452 B | 450 B |
| `/json/goes/primary/xray-flares-7-day.json` | `scales` | `updateInterval` | 4.8 KB | 2.0 KB | 4.9 KB | 27.0 KB |
| `/products/noaa-planetary-k-index-forecast.json` | `kp` | `updateInterval` | 483 B | 478 B | 531 B | 6.7 KB |
| `/products/summary/solar-wind-speed.json` | `solarWind` | `updateInterval` | 59 B | 59 B | 59 B | 59 B |
| `/products/summary/solar-wind-mag-field.json` | `solarWind` | `updateInterval` | 61 B | 59 B | 61 B | 61 B |
| `/json/goes/primary/xrays-6-hour.json` | `goesFlux` | `goesFluxInterval` | 25.1 KB | 21.0 KB | 25.3 KB | 159.4 KB |
| `/json/goes/primary/integral-protons-6-hour.json` | `goesFlux` | `goesFluxInterval` | 7.8 KB | 7.2 KB | 7.9 KB | 58.6 KB |
| `/products/alerts.json` | `alerts` | `updateInterval` | 4.0 KB | 2.6 KB | 5.3 KB | 42.1 KB |
| `/json/ovation_aurora_latest.json` | `aurora` | `auroraInterval` | 152.0 KB | 137.7 KB | 154.9 KB | 901.1 KB |
| `/text/drap_global_frequencies.txt` | `drap` | `drapInterval` | 2.9 KB | 1.0 KB | 2.9 KB | 41.5 KB |
| `/json/f107_cm_flux.json` | `f107` | 4 h | 1.3 KB | 1.2 KB | 1.3 KB | 22.1 KB |
| `/text/wwv.txt` | `aIndex` | 3 h | 346 B | 290 B | 350 B | 540 B |
| `/text/daily-solar-indices.txt` | `sunspot` | 4 h | 830 B | 799 B | 845 B | 2.9 KB |
| `/text/advisory-outlook.txt` | `advisory` | adaptive | 514 B | 399 B | 768 B | 948 B |
| `/text/27-day-outlook.txt` | `outlook27` | 24 h | 477 B | 442 B | 477 B | 1.6 KB |

**Every size here is a range, because NOAA's content follows the Sun.** *Wire*
is the figure the config form prices at (the 2026-11-17 measurement); *Low* and
*High* are the smallest and largest wire size seen across every measurement in
this repo's history up to 2026-12-18: the 2026-08-28, 2026-09-28 and 2026-11-17 tables, the
weekly drift reports of 2026-10-12 and 2026-12-15, and the 2026-12-18 run,
rounded outward to the table's precision. The spread is solar activity, not
the format: one record per flare in the 7-day flare list (4.9 KB in an active
week, 2.0 KB now, with 32 flares and none above C class), the 30-day alerts
archive (5.3 KB down to 2.6 KB as watches and warnings thin out) and D-RAP
(2.9 KB down to 1.0 KB, a grid of mostly zeros once the flares stop). A swing
inside Low–High is the Sun, not a change to re-measure for; a quiet or busy
Sun, at the bottom or top of a cycle, will move these again. Only a value
outside the range, by more than the drift check's margin, is drift. The range
is observed, not forecast: if a very active Sun runs past *High*, widen it to
the new extreme and stop there.

**The two event lists have no lower limit.** The 7-day flare list and the
alerts archive hold one record per event, so a quiet week can take either to
almost nothing. The drift check judges them against *High* only, and counts
them as zero in the poll total's lower limit; their *Low* is what has been
seen, not a bound.

**This table is what `src/endpoints.ts` declares**, at the precision recorded
here; `test/endpoints.test.ts` renders each declaration back into these units
and fails if a cell disagrees. So a re-measurement is two edits rather than
one, and the config form quotes whatever the code declares instead of a
sentence somebody wrote once.

**The seven rows still marked `updateInterval` come to about 10.0 KB a poll**
(priced; 5.8–11.5 KB across the ranges above, and the polls actually measured
ran 6.4–10.5 KB) — roughly 241 KB a day at the hourly default. The alerts archive and the 7-day
flare list are about nine tenths of it.

**`goesFlux` was three quarters of that poll before it was split off.** Its two
time-series windows are 32.9 KB together, against 10.0 KB for the other seven
endpoints put together, and it was the only product on the interval with no
`enabled` toggle
([#112](https://github.com/mark-brannan/signalk-noaa-space-weather/issues/112)).
It now has `goesFluxEnabled`, defaulting **off**, and `goesFluxInterval`,
defaulting to 60 minutes. A fresh install therefore costs about 327 KB a day
rather than the roughly 1.0 MB it did before, and switching the pair on takes
it back to about 1.0 MB.

The rest of the bill, at the defaults: D-RAP 2.9 KB hourly, about 68 KB a day;
the fixed-cadence bulletins and indices about 18 KB a day between them. That
plus the 241 KB poll is the whole of a default install — about 327 KB a day.
The two opt-in products, if switched on: the GOES flux pair 32.9 KB hourly,
about 790 KB a day; aurora 152.0 KB every two hours, about 1.8 MB a day.

**Consequence.** None of the fixed-cadence rows gets a setting. `outlook27` is
477 B a day, `aIndex` 2.7 KB, `sunspot` 4.9 KB, `f107` 7.5 KB and `advisory`
about 2.2 KB — 18 KB a day between the five, against 1.0 MB for the poll. A
switch that saves under 2% of the bill is a dial, not a decision.

Earlier figures this run supersedes: the 2026-09-28 payload table and its "7.7
KB a poll" / "245 KB a day" defaults
([#51](https://github.com/mark-brannan/space-weather/issues/51)).
Routine drift, not a new endpoint or a shape change: the 7-day flare list moved
furthest (+82%, it grows with the week's flares), then D-RAP (+55%) and `advisory` (+29%), and
the poll total rose from 7.7 KB to 10.0 KB.

### The sunspot number is much cheaper from DSD.txt than from its own products

Measured 2026-08-20, same method, on the two SWPC endpoints that carry a
sunspot number directly. Both serve the whole record — back to 1749 and to 1996
respectively — for the one current value, and there is no shorter form of
either.

| Endpoint | Wire | Decoded |
| --- | --- | --- |
| `/json/solar-cycle/observed-solar-cycle-indices.json` | 34 KB | 512 KB |
| `/json/solar-cycle/swpc_observed_ssn.json` | 44 KB | 474 KB |

**Consequence.** `sunspot` reads the daily number out of
`/text/daily-solar-indices.txt` instead, at roughly a fortieth of the wire. The
monthly *smoothed* number, which is the truer cycle-context figure, is only in
the first of these and is not published on its own — so it is not published by
this plugin either.

**Consequence.** Three products have a setting, and the 2026-08-28 re-measure
moved the ground under all three arguments. Aurora (`auroraEnabled`,
`auroraInterval`) is about 1.8 MB a day at the default two-hour interval; that
is still the largest single line, but it is now about 1.6× everything else
combined rather than the thirty times the older figures supported, because the
non-aurora bill grew to roughly 1.0 MB a day. D-RAP (`drapEnabled`,
`drapInterval`) measures 2.9 KB, about 68 KB a day at the hourly default —
7% of the poll it used to ride, not the two thirds recorded here before. Its
switch is not doing the bandwidth job it was given; it stays because it also
governs whether the product runs at all, and because it shipped.

The GOES flux pair (`goesFluxEnabled`, `goesFluxInterval`) is where that
bandwidth job actually was: 790 KB a day, three quarters of the non-aurora
bill and by far the largest thing a boat on a metered link was paying for
hourly. It defaults off, on the same rule as aurora — a default of on would
charge exactly the boat the switch was built for, one that never opens the
configuration screen. That is a behaviour change for an install upgrading
across it, which the README states rather than a migration papering over.
The interval is what a boat that does want the reading can open up; it is
never faster than the source, since NOAA republishes both windows about once
a minute.

## How often the content changes

Measured 2026-08-09, 15 samples one minute apart, comparing a hash of each body.

| Endpoint | Changes in 15 min |
| --- | --- |
| `/products/noaa-scales.json` | 13 |
| `/json/goes/primary/xray-flares-latest.json` | 12 |
| `/products/summary/solar-wind-speed.json` | 7 |
| `/products/alerts.json` | 0 |
| `/products/noaa-planetary-k-index-forecast.json` | 0 |
| `/json/f107_cm_flux.json` | 0 |

**Consequence.** Polling faster than NOAA publishes is harmless and polling
slower only means staler data, so the interval is not worth explaining to a
user. `updateInterval`'s description says what it covers and what it costs, and
nothing about cadence.

## `/text/27-day-outlook.txt` is issued weekly, not daily

Observed 2026-08-13. The endpoint served `:Issued: 2026 Aug 10 0153 UTC`
unchanged from 2026-08-12 through 2026-08-13, and `/text/weekly.txt` ("Weekly
Highlights and Forecasts") carries the **identical** issue timestamp — the
27-day table is part of that bulletin. 2026 Aug 10 was a Monday, which matches
the independent note in `src/products/advisory.ts` that every captured advisory
fixture is issued on a Monday between 0100 and 0400 UTC.

**Cadence, measured 2026-08-13 through 2026-09-28.** A watch outside this repo
([#55](https://github.com/mark-brannan/signalk-noaa-space-weather/issues/55))
polled this endpoint 808 times over eight weeks and saw 10 distinct issues.
Every week's primary issue landed on a Monday (8 of 8), between 00:58 and
03:17 UTC — a roughly 2h20m spread, not a fixed minute, consistent with
`advisory.ts`'s approximate Monday window.

**Two of the eight weeks carried a second issue**, diffed byte-for-byte
against that week's Monday issue:

- 2026-08-24 1801 UTC, 15 hours after that Monday's 0259 issue: a genuine
  correction. Several days' 10.7cm flux shifted by 5–20 sfu, and Sep 01 moved
  from 1151 to 120 — NOAA's own forecast error, the one `OUTLOOK_RANGES` in
  `src/parse.ts` is built around. `OUTLOOK_RANGES` does not reject a value
  like 1151 (f107 has no meaningful upper physical bound), so this class of
  error still reaches `outlook27.series` for as long as the bad issue stands.
- 2026-09-03 1312 UTC, 83.3 hours after the prior Monday's issue: a re-stamp,
  not a correction. The body is byte-identical to 2026-08-31's issue except
  the `:Issued:` line.

**Consecutive issues do not hold their overlap steady.** Diffing 2026-09-07
(Mon 0224 UTC) against 2026-09-14 (Mon 0117 UTC) — the cleanest pair, no
off-cadence issue between them — every one of the 15 calendar days both
windows cover changed in at least one column between issues, from a few sfu
up to a full A-index/Kp category (2026-09-16: A-index 10→20, Kp category
4→5). The nominal 20-day overlap between consecutive issues is a calendar
fact, not a stability guarantee.

**Conditional GET, extended past +300s.** 807 conditional probes across the
watch — gaps from twelve hours down to one hour once the watch tightened its
own cadence — returned exactly one 304, and that one followed its
unconditional counterpart by 0.4s in the watch's very first run: a
back-to-back coincidence, not a real gap. Zero 304s at any measured gap of a
minute or more, extending "Conditional GET never saves anything" (below) past
the +300s ceiling it measured.

**Consequence: the poll interval is unchanged.** `outlook27` still polls once
a day and does not chase the issue time. The measured issue-time cluster
(2h20m) is tight enough that chasing it would be *possible*, but it does not
clear the bar this file already set: chasing costs roughly four times the
bytes for same-morning pickup of a product whose value is at the far end of
its window, and it would not have caught either off-cadence issue anyway —
one arrived 15 hours after the chased window, the other 83 hours after. The
one case with real (if low-stakes) exposure is the 1151 misfire: it is not
caught by validation, but no flux value on `outlook27` carries `zones` or can
raise a notification, so the cost of a visibly anomalous single-day flux value
living for up to a day is a display artifact, not a wrong alarm — and it beats neither
that bar nor "the first three days are already covered better by `kp` and
`scales`." Nothing here argues for a code change.

## `/text/27-day-outlook.txt` does forecast Kp 7+, but only on its first two days

Measured 2026-10-10, from the Wayback Machine's captures of
`https://services.swpc.noaa.gov/text/27-day-outlook.txt` plus the five local
`examples/27-day-outlook.*.txt` files and the live issue of 2026-10-05. It
answers [signalk-noaa-space-weather#57](https://github.com/mark-brannan/signalk-noaa-space-weather/issues/57):
is a `zones` ladder on the peak decoration, because a recurrence forecast never
reaches G3?

**Method.** The CDX index lists 287 HTTP 200 captures from 2014-12-28 to
2026-09-25, 203 distinct bodies by digest. Each was fetched raw (the
`web/<timestamp>id_/` form), one request at a time, and read for its `:Issued:`
line and the `Largest Kp` column. Deduped by `:Issued:` that is **194 distinct
issues, 2014-12-22 to 2026-10-05, 27 rows each (5,238 rows)**. The archive is a
sample: those issues fall in 191 of the 616 weeks in the span, about a third, so
every count below is a floor on what NOAA issued, not a census.

**Peak Kp per issue** (the `maxKp` the product would publish):

| Peak Kp | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Issues | 1 | 6 | 41 | 103 | 35 | 5 | 3 | 0 |

Rows over all 5,238 days: Kp 5 on 402, Kp 6 on 58, Kp 7 on 5, Kp 8 on 3.

**The outlook does reach G3 and G4.** Eight issues peak at Kp 7 or 8, all from
2023 on (3 in 2023, 2 in 2024, 2 in 2025, 1 in 2026), none before:

| Issued (UTC) | Peak | Day of the peak | Offset from issue date |
| --- | --- | --- | --- |
| 2023-02-27 0250 | 7 | 2023-02-27 | 0 |
| 2023-04-24 0342 | 8 | 2023-04-24 | 0 |
| 2023-04-24 1316 | 8 | 2023-04-24 | 0 |
| 2024-07-29 0218 | 7 | 2024-07-30 | 1 |
| 2024-09-16 0227 | 7 | 2024-09-16 | 0 |
| 2025-06-02 0216 | 8 | 2025-06-02 | 0 |
| 2025-12-08 0210 | 7 | 2025-12-09 | 1 |
| 2026-06-08 0244 | 7 | 2026-06-08 | 0 |

(The two 2023-04-24 rows are an issue and its same-day reissue. The 2026-06-08
issue is `examples/27-day-outlook.2026_06_08.txt`.)

**Every one of them is on day 0 or day 1 of the window.** No issue in the
sample has a Kp 7 or higher day at offset 2 or later. Kp 6 does appear at the
far end (31 of the 3,877 rows at offset 7 or later, out to offset 25), so the
recurrence forecast reaches G2 late in the window but has not been seen
reaching G3. The first row is the issue date itself in 192 of 194 issues; that
the Kp 7+ days all sit there suggests the head of the window is closer to a
nowcast than to a recurrence (inference, not measured).

**It did not forecast the Gannon storm.** The issue standing through the
10–12 May 2024 storm is 2024-05-06 0628 UTC, captured on 05-10, 05-11 and
05-12 with the same table: Kp 6 (G2) on 05-06 itself, then Kp 2 on both 05-10
and 05-11. A recurrence estimate has nothing to say about a CME-driven storm
that has not yet launched.

**How often the quiet end turns up**, which is what the earlier no-zones
reasoning leaned on: 146 of 194 issues (75%) contain at least one Kp 5 or
higher day, and 468 of 5,238 rows (8.9%) are Kp 5 or higher, 2.4 days per
27-day window. That is not "roughly monthly". It also does not matter for
loudness: at the default `alarmLevel` of 5, G1 and G2 are `normal` and
interrupt nobody. What reaches a notification is G3 and above, which is 8 of
194 issues (4.1%, none before 2023).

**Consequence: `maxKp` and `maxNoaaScale` carry zones, nothing else on
`outlook27` does.** The premise for leaving them off — that a recurrence
forecast never reaches G3 — is false, so the same ladder as `kp` applies and
the user's own thresholds decide what interrupts. Two things the sample also
says, which the zones do not change:

- A G3+ outlook day is day 0 or 1, which `kp` and `scales` already cover: a second path, not early warning.
- `maxKp` holds the issue's peak until the next issue, so it outlasts the storm it carries.

## Conditional GET never saves anything

Measured 2026-08-09, except `/text/27-day-outlook.txt` on 2026-08-12 by the
same method. Baseline `ETag` and `Last-Modified` echoed back as
`If-None-Match` / `If-Modified-Since`, probed twice.

| Endpoint | +150s | +300s |
| --- | --- | --- |
| `/products/alerts.json` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/products/noaa-scales.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/products/noaa-planetary-k-index-forecast.json` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/products/summary/solar-wind-speed.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/products/summary/solar-wind-mag-field.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/json/f107_cm_flux.json` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/json/goes/primary/xray-flares-latest.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/json/goes/primary/xray-flares-7-day.json` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/json/goes/primary/xrays-6-hour.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/json/goes/primary/integral-protons-6-hour.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/json/ovation_aurora_latest.json` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/text/drap_global_frequencies.txt` | 200, content changed, new ETag | 200, content changed, new ETag |
| `/text/advisory-outlook.txt` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/text/27-day-outlook.txt` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/text/wwv.txt` | 200, content identical, new ETag | 200, content identical, new ETag |
| `/text/daily-solar-indices.txt` | 200, content identical, new ETag | 200, content identical, new ETag |

`/text/wwv.txt` and `/text/daily-solar-indices.txt` are from a 2026-08-20
re-run of the same script; the four GOES rows and D-RAP are from a 2026-08-28
run, the first with every endpoint the plugin fetches in `ENDPOINTS`. Every one
of the three runs found zero 304s on every endpoint; which bodies happened to
be byte-identical differed between them, as the cadence table above says it
would.

**Zero 304s, on any endpoint, at either gap** — including four whose bodies were
byte-identical to the baseline. The ETag is shaped `<size>-<mtime>`:

```
W/"d0ef-658a2be791f5f"        alerts.json
"3b-658a2c008a530"            solar-wind-speed.json   (strong, small body)
"4d4-658a2c1f9fc17-gzip"      advisory-outlook.txt    (gzip suffix)
```

The size half is stable while the body is; the mtime half moves on every
rewrite. `Last-Modified` behaves the same way — every endpoint reports an age of
0–2 minutes, including `f107_cm_flux.json`, whose content moves once a day. So
**neither header is a freshness signal**, and the cache in `noaa/client.ts`
never hits at a realistic poll interval.

Back-to-back requests *do* return 304, which is what makes this easy to get
wrong: probe twice in a row and conditional GET looks like it works.

**Consequence.** Every poll pays full price. That price is small, so this stays a
note rather than a bug, and the conditional headers stay in place — they cost
nothing and NOAA could start honouring them. Do not claim a 304 offsets a poll.

Also recorded in the 0.6.0 changelog when conditional GET was added, then
contradicted on 2026-08-09 by an argument from plausibility. Hence this file.

## Every endpoint is CORS-open, but only to a request with no extra headers

Measured 2026-08-29, all sixteen endpoints, with `Origin:
https://mark-brannan.github.io` — the demo page's own origin.

Every one answers `200` with `Access-Control-Allow-Origin: *`, plus a fixed
pair on every response:

```
access-control-allow-headers: origin, x-requested-with, content-type
access-control-allow-methods: PUT, GET, POST, DELETE, OPTIONS
```

`*` is sent unconditionally rather than reflected, so it does not vary by
origin; `Vary` never names `Origin`.

**The allow-headers list is the constraint, and it excludes conditional GET.**
`If-None-Match` and `If-Modified-Since` are not on the CORS safelist, so a
browser preflights them, and the preflight answers with the same fixed list
that does not contain either. The request is then never sent. Confirmed in
Chromium against the live service, from the demo's own origin: all sixteen
plain GETs returned data; the same GET with either conditional header failed
at the preflight.

This costs nothing. "Conditional GET never saves anything" above is why: not
one endpoint has ever answered 304 at a realistic poll interval, so the
browser data layer omits headers the server would have ignored.

A browser also cannot set `User-Agent` — it is a forbidden header name — so
the `USER_AGENT` that `src/noaa/client.ts` sends is server-only by
construction, not by choice.

Re-measure with `node scripts/measure-noaa.mjs --cors`.

## Files are rewritten in place, and a read can land mid-write

Observed 2026-08-09 on `/json/goes/primary/xray-flares-latest.json`:

```
Failed to fetch X-ray flare class: SyntaxError:
Unexpected non-whitespace character after JSON at position 364
```

The body was a complete JSON array followed by the tail of the previous,
longer version. NOAA rewrites these files about once a minute (see the cadence
table), so any endpoint can do this; the flare product hit it first because it
is one of the fastest-changing.

`firstJsonValue` in `src/parse.ts` recovers the complete leading value, and
`readJson` in `src/noaa/client.ts` uses it as a fallback after a strict parse
fails. **A merely truncated payload must keep throwing** — there is no complete
value to recover, and publishing half a payload as though it were whole is worse
than skipping a poll.

## Payload shapes change without notice

Twice, and both times it silently broke published data:

- solar wind summaries went from `{"Bt": 5, "Bz": -3}` to
  `[{"bt": 4, "bz_gsm": -1}]`, which made the plugin publish `NaN` for months
- the planetary K-index forecast alternates between a header-row table and a
  list of records

So capture a dated fixture into `examples/` before writing a parser, and make
the parser accept the old shape as well as the new one. `parseSolarWind` and
`kpRows` in `src/parse.ts` are the pattern.

## `/products/alerts.json` is an archive, not current conditions

89 to 200 messages per payload, nearly all describing events that ended weeks
ago, and NOAA mints a fresh serial number every time it extends or continues one
condition — one ongoing K-index warning became 19 separate notification paths in
a month. See [#45](https://github.com/mark-brannan/signalk-noaa-space-weather/issues/45).

Counted 2026-11-04 over the four captured fixtures — `alerts.2025_04_11.json`
(180 messages), `alerts.2025_04_17.json` (200), `alerts.2026_08_01.json`
(118) and `alerts.2026_11_04.json` (89, a quiet sky two days after a G2).
Re-count when a fixture is added; every figure below moved the last time one
was.

| At the default alarm level | In force | Audible |
| --- | --- | --- |
| At each fixture's capture time | 4 / 6 / 4 / 1 | 0 |
| Peak over each fixture's whole span | 8 / 10 / 11 / 12 | 0 |

**Nothing in any captured payload is audible at the default**, including both
April 2025 storms: they peaked at an observed G4, which is `warn` — visual only
— until `alarmLevel` is lowered to 4. `test/alerts.test.ts` pins that at the
16 April peak, where the default raises one visual notification and no sound.

The busiest payload is `alerts.2026_11_04.json` at 12 simultaneous conditions,
reached on 10 October, not either April storm; `MAX_ALERT_NOTIFICATIONS` is set well above it.

NOAA also writes a scale as `G3 or greater` when it will not say how bad a storm
will get. That is the level it stated, and grading it as 5 makes an uncertain
forecast louder than a confirmed G4.

## Event frequency by scale

**Not measured here.** Unlike everything else in this file, these are NOAA's
published counts read off their page. They are useful for comparing the three
scales against each other, which is the only thing this section is for. They are
not a rate: dividing a per-cycle count by 11 runs about twice what an ordinary
year sees, which is why nothing in the UI quotes them. The measured figures are
in [What the dropdown actually quotes](#what-the-dropdown-actually-quotes)
below. Don't propagate these into new copies, and don't cite this table as a
measurement.

Read from [NOAA's scales page](https://www.swpc.noaa.gov/noaa-scales-explanation)
on 2026-08-09. One cycle is 11 years. G and R are quoted as days per cycle; S is
quoted as events per cycle only.

NOAA quotes events per cycle for all three, and days per cycle for G and R only.
Compare like with like: events against events.

| Level | G events / days | R events / days | S events | R vs G, by days | G ÷ S, by events |
| --- | --- | --- | --- | --- | --- |
| 1 Minor | 1700 / 900 | 2000 / 950 | 50 | +6% | 34× |
| 2 Moderate | 600 / 360 | 350 / 300 | 25 | −17% | 24× |
| 3 Strong | 200 / 130 | 175 / 140 | 10 | +8% | 20× |
| 4 Severe | 100 / 60 | 8 / 8 | 3 | **−87%** | 33× |
| 5 Extreme | 4 / 4 | 1 / 1 | 1 | **−75%** | 4× |

**They are not interchangeable, and not comparable in one direction either.** R
runs slightly ahead of G at levels 1 and 3, 17% behind at level 2, and 87%
behind at level 4 — the single biggest gap, on one of the two options the
dropdown puts at the top. S is 20–34× rarer than G by event count at levels 1–4
and only 4× rarer at level 5.

`alarmLevel` governs all three scales plus Kp, so no single cadence can label an
option correctly. Its dropdown quotes the G figures and its description says so.
Don't quote one scale's rate as though it covered the others.

### What the dropdown actually quotes

Not the table above. Those are per-cycle totals, and dividing by 11 assumes an
average cycle — which is a real thing, but not the thing a user experiences.
Storm days cluster into a five-year active stretch, and the stretch is bigger in
some cycles than the whole of others.

So the dropdown quotes the measured record instead: geomagnetic storm days per
year, counted from GFZ's Kp archive, 1932–2025, 94 complete years. Regenerate
with `node scripts/measure-kp.mjs`.

| Level and above | Median year | p10 | p90 | Worst year | Dropdown says |
| --- | --- | --- | --- | --- | --- |
| G1+ | 72 | 30 | 133 | 164 | most weeks |
| G2+ | 27 | 8 | 61 | 85 | a couple of times a month |
| G3+ | 10 | 1 | 25 | 39 | several times a year |
| G4+ | 3 | 0 | 9 | 18 | once or twice a year |
| G5+ | 0 | 0 | 3 | 7 | several times a decade |

p90 sits at roughly twice the median at every level, which is the "active
stretch" the description mentions. Cycle 25's started around 2023 and should run
to about 2028.

**Don't fit this to one cycle.** Cycle 24 is the trap: its median year had 30
G1+ days against the record's 72, so labels derived from it come out about half
as loud as the truth. Cycle 22's median year had 104. Any window shorter than
the full record is a cycle-strength sample, not a rate.

The measured medians still run a little over half NOAA's per-cycle figures —
52–57% of them, against about 40% under the old banding — comparing each row
with NOAA's days summed from that level up and divided by 11. Banding is no
longer part of that — the plugin bands where NOAA's scale page bands — so what
is left is that NOAA's long-run average includes cycles stronger than any since.
Both numbers are honest; they answer different questions.

**These count storm *days*, and a label says "times".** A storm running across
two UTC dates counts twice here and is one thing a boat experiences; several
transitions inside one date count once. The error runs in the safe direction —
days over-count occasions, so a label promises slightly more noise than the
plugin will actually make — and it washes out in the rounding at G1+ and G2+.
At G4+ (median 3) and G5+ (median 0, worst year 7) it is the same order as the
number itself, which is why those two labels are deliberately vague.

**The bands are NOAA's, on Kp thirds.** Kp is reported in thirds and NOAA's
`G4 = Kp 8` names the whole 8 band — 8−, 8o, 8+ — so G4 opens at 7.667 and G5
at 8.667. `kpFloorForG` in `src/parse.ts` is the single definition; `zonesForKp`
and `gScaleForKp` both ask it, so a value graded G4 here is graded G4 on
spaceweather.gov. G5 still carries no `upper` key, for the reason given in
`zonesForKp`.

The floors are exact thirds rather than the 7.667 NOAA prints, because the same
value arrives spelled 7.67 from the JSON products and 7.667 from the GFZ
archive, and a floor rounded to either precision drops the other.

## Candidate endpoints for the ham-radio initiative (#81, #83, #84)

Measured 2026-08-20, before any parser exists for these — the repo rule for
adding a data source. None of these are in `ENDPOINTS` in
`scripts/measure-noaa.mjs` yet; they were probed one-off, same method (wire
size with `Accept-Encoding: gzip`, a conditional-GET pair at +150s/+300s).
Dated fixtures are captured into `examples/`.

### D-RAP global frequencies (#81)

`/text/drap_global_frequencies.txt` is a fixed ASCII grid: 90 latitude rows
(89° to −89°, step −2°) by 90 longitude columns (−178° to 178°, step 4°) —
8100 points, each the highest-affected frequency in MHz. Wire 3.3 KB, decoded
41.5 KB, gzip. Conditional GET: content changed and a new ETag at both +150s
and +300s — no 304 was returned at either measured gap, matching the
realistic-interval behaviour documented above, and it changes faster than the
15-minute cadence watch above would even resolve.
Fixture: `examples/drap-global-frequencies.2026_08_20.txt`.

### WWV geophysical alert (#84)

`/text/wwv.txt` is tiny — wire 0.3 KB, decoded 0.6 KB — and already carries
the exact phrase the issue asks for: solar flux, "estimated planetary
A-index", and the current planetary K-index, plus a plain-English 24h-past /
24h-next summary. Conditional GET: content identical, new ETag, at both
probes — consistent with its own text stating one issue time, and unlike
D-RAP nothing here moves inside a 5-minute window. No separate A-index product
is needed; `wwv.txt` covers it. Fixture: `examples/wwv.2026_08_20.txt`.

### Sunspot number (#84)

The issue's own candidates turned out not to fit. `/json/solar-cycle/observed-solar-cycle-indices.json`
and `/json/solar-cycle/sunspots.json` are **monthly**, not daily —
`"time-tag": "2026-07"`, not a date — so neither answers "today's sunspot
number". `/json/solar-cycle/swpc_observed_ssn.json` is genuinely daily, back
to 1996, but has no windowed variant: 9822 records, ~474 KB decoded, the
whole history on every poll for one number.

`/text/daily-solar-indices.txt` (NOAA's `DSD.txt`) is the right fit: the last
30 days only, plain text, wire 0.8 KB / decoded 2.9 KB, with a "SESC Sunspot
Number" column alongside the 10.7cm flux already published as `f107`. Same
shape and cadence as `advisory-outlook.txt`, so the existing text-parsing
pattern applies directly. Conditional GET: content identical, new ETag, at
both probes — issued once daily (`:Issued: 0225 UT 20 Aug 2026`), matching
`f107`'s and `kp`'s own no-change-in-15-minutes result above. Fixture:
`examples/daily-solar-indices.2026_08_20.txt`.

### GOES X-ray and proton flux time series (#83)

Both products are published in matching `-6-hour`, `-1-day` and `-3-day`
windows, one satellite (18, the current GOES primary) at capture time.

| Endpoint | Wire (gzip) | Decoded | Records |
| --- | --- | --- | --- |
| `xrays-6-hour.json` | 26.0 KB | 159.7 KB | ~716 |
| `xrays-1-day.json` | 103.9 KB | 642.0 KB | 2876 |
| `xrays-3-day.json` | 308.8 KB | 1928.0 KB | 8636 |
| `integral-protons-6-hour.json` | 7.9 KB | 58.6 KB | ~568 |
| `integral-protons-1-day.json` | 30.7 KB | 236.7 KB | 2296 |
| `integral-protons-3-day.json` | 91.8 KB | 711.6 KB | 6904 |

### The 7-day flare list, beside the latest-flare endpoint (#122)

Measured 2026-08-26.

| Endpoint | Wire (gzip) | Decoded | Records |
| --- | --- | --- | --- |
| `xray-flares-latest.json` | 449 B | 451 B | 1 |
| `xray-flares-7-day.json` | 4.9 KB | 27,860 B | 72 |

One record per flare over the trailing week rather than a time series, which
is why it stays smaller on the wire than every flux window above — from 1.6x
against the six-hour proton window to 63x against the three-day X-ray one —
despite covering seven days rather than six hours. The latest endpoint is a
single record and too small to compress — its wire and decoded sizes are the
same figure. 72 records is what a week carried on the capture date, not a
rate: flare count is the thing being measured, and it varies by more than an
order of magnitude across a solar cycle.

The fixture is `examples/xray-flares-7-day.2026_08_26.json`, whose 27,860 bytes
are the *decoded* size — the figure to quote for the cost of a poll is the 4.9 KB
wire size, as everywhere else in this file.

**Consequence.** `scales` fetches both: `-latest` answers "is anything
happening now" and `-7-day` is where the strongest flare of the last 24 hours
comes from. At roughly ten times the latest endpoint's bytes and still under
5 KB on the wire, the second fetch is cheap enough that narrowing it was not
worth a NOAA endpoint that does not exist.

X-ray records interleave two energy channels (`0.05-0.4nm`, `0.1-0.8nm`) at
roughly 1-minute cadence each; proton records interleave eight (`>=1 MeV`
through `>=500 MeV`) at roughly 5-minute cadence each. Conditional GET on the
`-6-hour` variants: content changed and a new ETag at both +150s and +300s —
expected, since the series is still being appended to at 1-minute cadence.

**Consequence.** The `-6-hour` variant is the right poll target, as the issue
guessed: `-1-day` is ~4× the bytes for the same latest value, `-3-day` is
~12×. A Signal K path publishes only the newest record per channel, so the
window only needs to be wide enough to seed a web app sparkline, not to answer
"what is it now" — that argues for `-6-hour` over either wider variant.
Fixtures are `examples/xrays-6-hour.2026_08_20.json` and
`examples/integral-protons-6-hour.2026_08_20.json`; the `-1-day`/`-3-day`
variants were measured for wire cost only, not fixture-captured — they are
overlapping windows of the same data, not a different shape to pin.

## Unmeasured

Named so nobody cites this file for them:

- whether any endpoint other than `/text/27-day-outlook.txt` ever returns 304
  at a longer gap than 300s (that one is now measured — see above: zero 304s
  at gaps from a minute to twelve hours,
  [#55](https://github.com/mark-brannan/signalk-noaa-space-weather/issues/55))
- whether `Cache-Control: max-age=60` is honoured by any intermediary
- content cadence for `/json/ovation_aurora_latest.json`,
  `/text/advisory-outlook.txt`, `/text/wwv.txt` and
  `/text/daily-solar-indices.txt` — all four were in the size and
  conditional-GET runs but not the 15-minute cadence watch
- whether `/text/wwv.txt` is reissued on the hour it claims (NOAA documents it
  as three-hourly, and `aIndex` polls on that documented cadence rather than a
  measured one); the daily A index it carries moves once a day either way
