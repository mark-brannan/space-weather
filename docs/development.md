# Development environment

How to see the page without a server, and the scripts that keep the fixtures
and the measurements honest. [`CLAUDE.md`](../CLAUDE.md) keeps the handful of
things that bite before you get this far.

## Pictures for a PR

`npm run shots -- --state <name>` starts the mock rig on a free port, drives
it with Playwright, and saves a full-page picture of the dashboard to
`shots/` (gitignored). `--view <dashboard|advisories|map|diagnostics>` picks
another view; `--tile <slot>`, repeatable, shoots just those tiles of it
instead (an unknown one lists the view's slots); `--span <72h|27d>` sets the
Kp chart first. `--state` is one of the mock rig's `STATES` keys
(`npm run dev:webapp:mock` prints the list); shots always run under `--mock`. An unknown state or view is an
error rather than a plausible picture of the wrong thing. It hardcodes
`colorScheme: 'dark'` -- dark is the only theme a PR's pictures carry, so
there is no `--theme` flag. Once per machine, `npx playwright install
chromium` fetches the browser `npm ci` doesn't.

`npm run goldens:check` renders a fixed set of states and views off the rig
with its clock pinned (`--now`), plus the shipping site on its saved capture
(`?snapshot`, the one source with real grids under the map), and compares
them with the PNGs committed under `screenshots/goldens/`
(`scripts/goldens.mjs` lists the set and the tolerance); `goldens-out/` gets
the renders and a diff mask per miss. CI runs it as a measurement. A
deliberate change to the page, or a fresh `npm run site:capture`, re-runs
`npm run goldens:update` and commits the result. README.md's pictures are
files from that set, so they move with it and never go stale on their own.

A flare is over before anyone can run `site:capture` on it, so the cron
scripts that notice one at M1 or above (`scripts/watch-drap.mjs`, and
`scripts/capture.mjs fast --only-if-active`) keep a full snapshot of it under
`examples/captures/snapshots/` (gitignored), named by its capture time and
D-RAP peak. To put one on the site and in the README, copy it over
`site/snapshot.json` and run `npm run goldens:update`. The snapshot runs out
of `dist/`, so the checkout cron runs from needs `npm run build` after a pull.

## What a session here can show

Whenever a change could affect anything a reader sees, show it running, as
bare URLs in a list, never inside a code fence (a fenced URL is not a link)
-- and when unsure whether it does, show it. A mock rig
nobody needed costs a click; a UI change nobody saw costs a release:

- mock rig on `localhost`
- mock rig on a LAN- or Tailscale-reachable URL

Windows and phone disagree on which URL resolves -- `localhost` works from the
server's own machine but not the phone, and the LAN/Tailscale URL is the
reverse on Windows -- so give both forms rather than picking one. Find this
machine's addresses with `hostname -I` (LAN is usually the `192.168.x.x` one;
Tailscale is the `100.x.x.x` one) and substitute directly into the URL --
don't paste `127.0.0.1` and call it done.

**There is no Signal K rig in this repo.** That rig runs the plugin's
`index.ts` in a real server through the symlink in `~/.signalk/node_modules/`,
and `index.ts` lives in
[signalk-noaa-space-weather](https://github.com/mark-brannan/signalk-noaa-space-weather).
Until that rig can follow a linked checkout of this package (`npm link` or a
`file:` dependency), rebuild both and restart, a session here can offer the
mock rig and nothing else. Say so plainly rather than offering the mock as if
it were both.

Share it before re-running the test suite, not after. Start it the way this
file documents, with the flags this file documents -- a port or `--upstream`
when the situation calls for one, never an ad hoc proxy or wrapper.

Two hooks in `.claude/settings.json` make this mechanical
(`scripts/rig-hook.mjs`). On every Stop the user sees the rig, one URL per
line so each renders as a link, repeats included:

```
rig  http://localhost:8731/
rig  http://192.168.x.x:8731/
rig  http://100.x.x.x:8731/
stop: node scripts/webapp-ctl.mjs stop 8731
```

or `rig  none for this worktree`, or `rig  unreachable from here (cloud VM)`.
While `public/`, `src/browser/` or `scripts/mock-webapp.mjs` is touched and
no rig serves the worktree, the Stop is blocked until one does; the first
edit under those paths asks for the rig before anyone has to. `node
scripts/webapp-ctl.mjs urls` is the same probe by hand: the URLs of the rigs
whose cwd is this checkout, exit 1 when there are none.

## Working on the webapp ("rig") without a server

```shell
npm run dev:webapp        # live NOAA: the page fetches it itself, no server
npm run dev:webapp:mock   # fabricated states, no server needed
```

Both serve http://127.0.0.1:8731; pass a port to change it. Live NOAA is the
default because fabricated data proves rendering and never data. The three
sources the page can sit on are `--noaa` (the default), `--mock` and
`--upstream <base-url>`; they are mutually exclusive.

It binds every interface, and prints one URL per address it can be reached
at -- loopback, LAN, Tailscale. Showing a change on another device is a
matter of pasting the right line of that output; no proxy, and nothing to
look up with `hostname -I`. To narrow it back to loopback on a network you
don't trust, `npm run dev:webapp -- --host 127.0.0.1` -- the `--` is not
optional, npm swallows the flag without it and leaves the server bound to
every interface, which is the one mistake this option exists to prevent.
Rigs are left running, not killed on exit -- `npm run dev:webapp:orphans`
stops the ones whose worktree is gone. The closing message of any session
that starts a rig carries its stop command.

**In a sandboxed agent session, background it with `&` and `disown` in the
same shell call, and don't use `pkill` to manage it.** `pkill` gets killed
by the sandbox itself the instant it runs -- even `pkill -f
some-pattern-that-matches-nothing` dies with exit 144 -- so any command chain
that runs it can take the whole chain down, including a freshly backgrounded
server. `pgrep -f mock-webapp` to find the pid and plain `kill` to stop it
both work fine; so do `npm run dev:webapp:list` and `npm run dev:webapp:stop`.

Under `--mock`, `scripts/mock-webapp.mjs` serves `public/` with a state
switcher appended and answers the Signal K paths it understands with fabricated data, so the real
`heroState`/`renderTimer`/`renderKp` decide what renders. A strip at the
bottom of the page switches between the states in `STATES`: quiet, an R2 in
the past 24h, a G3 forecast, a G3 eased to G1 and still in force, a G4+S4 in
force, stale data, and no-data-since-start. Most are impractical to reach
against a live server -- a G4 happens a few times a solar cycle, and the last
one means breaking the plugin on purpose -- which is the whole reason the
file exists. **The switcher strip is part of this harness, not the product**
-- a synthetic click meant for the map can land on it instead (it's fixed at
the bottom of the viewport and a tall expanded tile scrolls underneath it),
which navigates the page and looks exactly like the app misbehaving. Verify
a synthetic click's target with `elementFromPoint` before trusting what it
did.

Reach for it instead of hand-editing the DOM in devtools, and add a state
there rather than faking one in the console.

It has no dependencies and nothing imports it. Keep it that way -- it has to
stay invisible to the offline `npm ci`, build and test run.

The map's grids are the one thing here that is not fabricated: a made-up
aurora or D-RAP grid would be mocking the tile renderer rather than the
webapp. The four routes behind them -- `aurora-grid`, `drap-grid`,
`aurora-refresh`, `drap-refresh` -- fall through to the real products, loaded
out of `dist/`, so pressing **Fetch** on the map does a real NOAA request and
caches a real grid on disk under the OS temp dir, live or `--mock`. Those buttons are therefore the one part of this that needs
`npm run build` first and needs the network; under `--mock` everything
else stays fabricated and offline. Until a real fetch has landed, the map renders its
own empty state and the aurora and D-RAP readings come from `payload()` like
every other path. A real `refresh()` also publishes the point value at the
vessel, which the mock captures in place of an `app` object and serves back
on those paths.

`--noaa`, the default, builds the site (`scripts/build-site.mjs`) once at
startup and serves it: the shipping page with the in-tab live layer, fetching
NOAA directly with no server behind it. It needs `npm run build` first and the
network, and `public/` edits show on a restart.

`--upstream <base-url>` uses a running Signal K server's real numbers: the
same paths are proxied there verbatim instead of going through `payload()`, so a branch's `public/` -- a changed card, new
copy -- can be checked against genuine data without repointing that server's
plugin at anything.

```shell
node scripts/mock-webapp.mjs --upstream http://127.0.0.1:3000
```

Check the server's lock file (the plugin repo's `docs/development.md`
describes the shared instances and `~/.signalk/locks/`) before relying on it
being idle. Upstream mode replaces the switcher strip with one naming the upstream instead.

## Fixtures and measurements

Every parser runs against a dated capture in `examples/`, never the live
service, so a new payload shape is fixtured before it is parsed.

- `scripts/capture.mjs` fetches the endpoints and files a capture under
  `examples/captures/` (gitignored) when its "interest key" is new. Promote
  one into `examples/` with `mv` and `git add`. The header comment carries
  the cron lines that keep a capture box running.
- `scripts/measure-noaa.mjs` re-measures wire sizes and cadences for
  `docs/noaa-products.md`; `scripts/check-noaa-live.mjs` compares the live
  service against that document through `dist/noaa/client.js`, and is what
  `.github/workflows/noaa-drift.yml` runs weekly.
- `scripts/measure-kp.mjs` and `scripts/watch-drap.mjs` are the longer
  observations behind the Kp and D-RAP cadence notes in the same document.
  The watch's log row names the flare snapshot it kept as `snapshotKept`.
- `scripts/sync-coastline.mjs` regenerates `public/coastline.js` and
  `public/vendor/` from `data/ne_50m_coastline.geojson` (Natural Earth,
  checked against its pinned sha256) and the `coast-wright` package; it
  runs on `prebuild` and `prepare`, so a clone is complete after
  `npm install`.

Measured facts go into `docs/noaa-products.md` and nowhere else.
