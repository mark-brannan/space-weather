// Keeps a full snapshot of a flare while it is still absorbing HF, for the two
// cron scripts that can notice one: watch-drap.mjs in its flare mode and
// capture.mjs's 15-minute active run. scripts/capture-snapshot.mjs captures
// only the moment it runs in and a flare is over within the hour, so the
// capture is taken by whatever is awake when the flare is.
//
// It lands in examples/captures/snapshots/ (gitignored), named by its own
// capture time and D-RAP peak, and never in site/snapshot.json, which changes
// only by hand. To put one on the site and in the README's pictures:
//
//   cp examples/captures/snapshots/<file> site/snapshot.json
//   npm run goldens:update
//
// The capture runs as a child process because capture-snapshot.mjs is a
// script, with a script's process.exit on every failure: here a failed capture
// is an error for the caller to record, not the end of the caller's run. It
// needs a built dist/, the same as running that script by hand.

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gridSummary } from '../public/drapMap.js'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CAPTURE = path.join(REPO, 'scripts', 'capture-snapshot.mjs')
export const SNAPSHOT_DIR = path.join(REPO, 'examples', 'captures', 'snapshots')

// One flare, rise and decay, fits inside this. A snapshot older than that is
// of a different event, so a smaller flare the next day still earns its own.
const RECENT_MS = 3 * 60 * 60 * 1000

// A capture takes seconds. One still going after a minute is NOAA struggling,
// and the cron run that asked for it must not overrun its slot waiting.
const CAPTURE_TIMEOUT_MS = 60_000

/**
 * Where capture-snapshot.mjs writes: `--out <path>` if given, else `fallback`.
 * A flag with no path throws rather than falling back, because the fallback is
 * the site's committed snapshot and the caller asked for anywhere but there.
 */
export function outPath(argv, fallback) {
  const i = argv.indexOf('--out')
  if (i === -1) return fallback
  if (!argv[i + 1]) throw new Error('--out needs a path')
  return path.resolve(argv[i + 1])
}

/** `snapshot.<capture time>.<D-RAP peak>MHz.json`, as drap-raw/ names a grid. */
export const snapshotName = (capturedAt, peakMHz) =>
  `snapshot.${capturedAt.replace(/[:.]/g, '-')}.${peakMHz}MHz.json`

const KEPT =
  /^snapshot\.(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3}Z)\.(\d+(?:\.\d+)?)MHz\.json$/

/**
 * Whether a D-RAP peak of `peakMHz` at `atMs` shows more than every snapshot
 * kept in the hours before it. `names` is the snapshot folder's listing: the
 * file names carry everything the comparison needs.
 */
export function beatsKept(names, peakMHz, atMs) {
  return !names.some((name) => {
    const kept = KEPT.exec(name)
    if (!kept) return false
    const keptMs = Date.parse(`${kept[1]}:${kept[2]}:${kept[3]}.${kept[4]}`)
    return atMs - keptMs <= RECENT_MS && Number(kept[5]) >= peakMHz
  })
}

function runCapture(out) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [CAPTURE, '--out', out],
      { timeout: CAPTURE_TIMEOUT_MS },
      (error, _stdout, stderr) => {
        if (!error) return resolve()
        // One line for a log row: the thrown error if the script crashed,
        // else the last thing it said before exiting.
        const lines = stderr.split('\n').filter((line) => line.trim())
        const said = lines.find((line) => /^\w*Error\b/.test(line))
        reject(
          new Error(
            error.killed
              ? `capture timed out after ${CAPTURE_TIMEOUT_MS / 1000} s`
              : (said ?? lines.at(-1) ?? error.message).trim()
          )
        )
      }
    )
  })
}

/**
 * Captures one snapshot and keeps it unless a recent one already shows an
 * equal or higher D-RAP peak. Answers the kept file's path, or null. The peak
 * in the name is read back out of the snapshot's own grid, so the name
 * describes the file rather than whatever reading prompted it.
 */
export async function keepFlareSnapshot(
  dir = SNAPSHOT_DIR,
  capture = runCapture
) {
  await fs.mkdir(dir, { recursive: true })
  const pending = path.join(dir, `pending.${process.pid}.json`)
  await capture(pending)
  const { capturedAt, grids } = JSON.parse(await fs.readFile(pending, 'utf8'))
  const peakMHz = Number(gridSummary(grids.drap.grid).maxMHz.toFixed(2))
  if (!beatsKept(await fs.readdir(dir), peakMHz, Date.parse(capturedAt))) {
    await fs.rm(pending)
    return null
  }
  const file = path.join(dir, snapshotName(capturedAt, peakMHz))
  await fs.rename(pending, file)
  return file
}
