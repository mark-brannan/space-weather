// scripts/flare-snapshot.mjs: where a snapshot lands, and whether one taken
// during a flare is kept. The capture itself needs NOAA, so it is replaced by
// a stub that writes what a capture would; what is pinned is everything
// around it -- the name, the skip, and that nothing is left behind.
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beatsKept,
  keepFlareSnapshot,
  outPath,
  snapshotName
} from '../scripts/flare-snapshot.mjs'

const SITE = '/repo/site/snapshot.json'
const HOUR = 60 * 60 * 1000
const at = (iso: string) => Date.parse(iso)

describe('outPath', () => {
  it('is the site snapshot when no --out is given', () => {
    expect(outPath([], SITE)).toBe(SITE)
  })

  it('is the --out path, resolved, when one is given', () => {
    expect(outPath(['--out', 'kept/flare.json'], SITE)).toBe(
      resolve('kept/flare.json')
    )
  })

  it('refuses an --out with no path rather than writing the site snapshot', () => {
    expect(() => outPath(['--out'], SITE)).toThrow(/--out/)
  })
})

describe('beatsKept', () => {
  const kept = snapshotName('2026-12-09T12:00:00.000Z', 21.4)
  const now = at('2026-12-09T12:00:00.000Z')

  it.each([
    ['nothing is kept', [], 5, now, true],
    ['a recent one shows less', [kept], 21.5, now + HOUR, true],
    ['a recent one shows the same', [kept], 21.4, now + HOUR, false],
    ['a recent one shows more', [kept], 12, now + HOUR, false],
    ['the one showing more is hours old', [kept], 12, now + 4 * HOUR, true],
    [
      'the folder holds only other files',
      ['pending.123.json', 'snapshot.json', 'drap-watch.jsonl'],
      5,
      now,
      true
    ]
  ])('when %s', (_case, names, peakMHz, atMs, expected) => {
    expect(beatsKept(names, peakMHz, atMs)).toBe(expected)
  })
})

describe('keepFlareSnapshot', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'flare-snapshot-'))
  })
  afterEach(() => rmSync(dir, { recursive: true }))

  // What capture-snapshot.mjs would have written, down to the grid the peak
  // is read back out of.
  const capturing = (capturedAt: string, peakMHz: number) => (out: string) =>
    writeFileSync(
      out,
      JSON.stringify({
        capturedAt,
        grids: {
          drap: {
            grid: {
              frequenciesMHz: [
                [0, 1.5],
                [peakMHz, 3]
              ]
            }
          }
        }
      })
    )

  it('keeps the capture under its own time and D-RAP peak', async () => {
    const file = await keepFlareSnapshot(
      dir,
      capturing('2026-12-09T12:41:07.123Z', 21.4)
    )
    expect(readdirSync(dir)).toEqual([
      'snapshot.2026-12-09T12-41-07-123Z.21.4MHz.json'
    ])
    expect(file).toBe(join(dir, readdirSync(dir)[0]))
    expect(JSON.parse(readFileSync(file, 'utf8')).capturedAt).toBe(
      '2026-12-09T12:41:07.123Z'
    )
  })

  it('keeps a second one only when it shows more than the first', async () => {
    await keepFlareSnapshot(dir, capturing('2026-12-09T12:41:00.000Z', 21.4))
    expect(
      await keepFlareSnapshot(dir, capturing('2026-12-09T12:56:00.000Z', 18))
    ).toBeNull()
    expect(readdirSync(dir)).toHaveLength(1)

    await keepFlareSnapshot(dir, capturing('2026-12-09T13:11:00.000Z', 30.2))
    expect(readdirSync(dir).sort()).toEqual([
      'snapshot.2026-12-09T12-41-00-000Z.21.4MHz.json',
      'snapshot.2026-12-09T13-11-00-000Z.30.2MHz.json'
    ])
  })

  it('leaves nothing behind when the capture fails', async () => {
    await expect(
      keepFlareSnapshot(dir, async () => {
        throw new Error('D-RAP failed: timeout')
      })
    ).rejects.toThrow('D-RAP failed: timeout')
    expect(readdirSync(dir)).toEqual([])
  })
})
