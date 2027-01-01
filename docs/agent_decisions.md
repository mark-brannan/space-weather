# Agent decisions

Append-only. Each entry is a call an agent made in pencil: a default it took
under the one-way-door test, with its undo. Written by `agent-decision`; the
heading is the UTC stamp, so `agent_decisions.md#<stamp>` links one entry.

### 20261010t204015z
- Coastline is Natural Earth 50m, not 10m: on a 4x-throttled Chromium canvas 50m parses in 32 ms and draws in 30 ms per map, 10m in 166 ms and 153 ms. Undo: swap data/ to ne_10m_coastline.geojson and its sha256 pin, re-measure ([#45](https://github.com/mark-brannan/space-weather/pull/45))

### 20261225t005637z
- event packs commit their prepared payloads, so a pack rebuilds without the archive the peak pack drops the Kp period still running at its moment, whose final value was not yet known Undo: revert the PR ([#85](https://github.com/mark-brannan/space-weather/pull/85))

### 20261225t011456z
- a band that may be absorbed with no D-RAP reading reads Unsure, ranked between Poor and Fair a flare reading over 2 hours old counts as none past 60 degrees in an S1+ proton event absorption is never ruled out Undo: revert the PR ([#86](https://github.com/mark-brannan/space-weather/pull/86))

### 20261225t013227z
- At night the daylight column reads Tomorrow before local solar midnight and Today after it Undo: one function, forecastLabel in public/bands.js ([#86](https://github.com/mark-brannan/space-weather/pull/86))

### 20270101t144913z
- coastlines is a dependency of space-weather, not of the plugin, so the map and its data arrive in one release a missing or switched-off coastlines plugin also gets a note on the map, not only a 401 Undo: move the line to the plugin repo's package.json (no PR, branch main)
