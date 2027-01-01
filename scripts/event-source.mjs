// What turns scripts/capture-snapshot.mjs from "now, off NOAA" into "then, off
// disk": an event pack's prepared payloads in place of the network, and a clock
// stopped at the pack's moment. A pack is a folder under events/ holding
//
//   event.json     what the event was, and where each endpoint's data is from
//   payloads/      one file per endpoint, in the shape NOAA serves it
//   snapshot.json  what the real products publish from those payloads
//
// Everything downstream of `fetch` and `Date` is the shipping code, so a pack
// cannot show anything the page would not have shown that day.

import fs from 'node:fs'
import path from 'node:path'

/** The value after `flag`, or null without the flag. A bare flag throws. */
export function flagValue(argv, flag) {
  const i = argv.indexOf(flag)
  if (i === -1) return null
  if (!argv[i + 1]) throw new Error(`${flag} needs a path`)
  return argv[i + 1]
}

/** Where a pack keeps the prepared payload for an endpoint. */
export const payloadPath = (dir, subPath) =>
  path.join(dir, 'payloads', path.posix.basename(subPath))

/**
 * Stops the clock at `moment` for everything that asks what time it is, and
 * leaves `new Date(x)` alone. Stopped rather than shifted, so the same
 * payloads give the same snapshot byte for byte on every run.
 */
export function freezeClock(moment) {
  // The advisory's headline is written with the local date, and the page of an
  // evening in 2024 must not depend on where it was rebuilt.
  process.env.TZ = 'UTC'
  const RealDate = Date
  const at = RealDate.parse(moment)
  if (!Number.isFinite(at)) throw new Error(`not a moment: ${moment}`)
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [at]))
    }
    static now() {
      return at
    }
  }
}

/**
 * The pack in `dir`, as a source of payloads. `missed` collects every request
 * it could not answer: the flare classes are best-effort in the scales
 * product, which logs a failed fetch and carries on, and here that would write
 * a hole nobody declared.
 */
export function openEvent(dir, endpoints) {
  const event = JSON.parse(fs.readFileSync(path.join(dir, 'event.json')))
  for (const { subPath } of endpoints) {
    if (!event.endpoints[subPath])
      throw new Error(`event.json says nothing about ${subPath}`)
  }
  const missed = []
  return {
    moment: event.moment,
    missed,
    isAbsent: ({ subPath }) => event.endpoints[subPath].method === 'absent',
    async fetch(url) {
      const { pathname } = new URL(url)
      try {
        if (event.endpoints[pathname]?.method === 'absent')
          throw new Error(`${pathname} is absent from this event`)
        return new Response(fs.readFileSync(payloadPath(dir, pathname)))
      } catch (err) {
        missed.push(pathname)
        throw err
      }
    }
  }
}
