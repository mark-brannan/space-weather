# Changelog

## [0.1.8](https://github.com/mark-brannan/space-weather/compare/v0.1.7...v0.1.8) (2026-12-26)


### Fixed

* **hf:** no false Good without a D-RAP reading ([#86](https://github.com/mark-brannan/space-weather/issues/86)) ([5fa9eca](https://github.com/mark-brannan/space-weather/commit/5fa9eca1712a6adf530824621bc74367cca3cf88))

## [0.1.7](https://github.com/mark-brannan/space-weather/compare/v0.1.6...v0.1.7) (2026-12-18)


### Fixed

* **parse:** make ladderRung linear to clear js/polynomial-redos ([#80](https://github.com/mark-brannan/space-weather/issues/80)) ([27b173c](https://github.com/mark-brannan/space-weather/commit/27b173c77d20c5dcd436a2ec7a2e6c1f6db32876))
* **parse:** publish Bz as a clean Tesla number ([#72](https://github.com/mark-brannan/space-weather/issues/72)) ([f9600bd](https://github.com/mark-brannan/space-weather/commit/f9600bd091de176aed0c8abcfba7c48423c9088a))

## [0.1.6](https://github.com/mark-brannan/space-weather/compare/v0.1.5...v0.1.6) (2026-11-04)


### Fixed

* **alerts:** name the storm path swpc.storm ([#42](https://github.com/mark-brannan/space-weather/issues/42)) ([fe99f76](https://github.com/mark-brannan/space-weather/commit/fe99f76b9c1863b7c76ea34f00a31c39e7453f39))

## [0.1.5](https://github.com/mark-brannan/space-weather/compare/v0.1.4...v0.1.5) (2026-11-04)


### Fixed

* **goldens:** start the CI rig with --mock ([#62](https://github.com/mark-brannan/space-weather/issues/62)) ([5d5981d](https://github.com/mark-brannan/space-weather/commit/5d5981d9a0feccff5e3ed8847c4afefdc788959d))
* **outlook27:** zone the peak Kp and G scale; the outlook does forecast Kp 7+ ([#43](https://github.com/mark-brannan/space-weather/issues/43)) ([c047252](https://github.com/mark-brannan/space-weather/commit/c04725287bc762005ab3e637bb39476aa2cb86a0))

## [0.1.4](https://github.com/mark-brannan/space-weather/compare/v0.1.3...v0.1.4) (2026-10-15)


### Added

* **map:** draw the coastline through coast-wright's async port ([#52](https://github.com/mark-brannan/space-weather/issues/52)) ([5d77cfc](https://github.com/mark-brannan/space-weather/commit/5d77cfcc23eee00b99131cf17f1888ee10c9e2b6))

## [0.1.3](https://github.com/mark-brannan/space-weather/compare/v0.1.2...v0.1.3) (2026-10-11)


### Fixed

* **ci:** hold publish on npm 11, not latest ([#48](https://github.com/mark-brannan/space-weather/issues/48)) ([84d80a8](https://github.com/mark-brannan/space-weather/commit/84d80a8c93f4451773572b8d8101acad0d89f228))

## [0.1.2](https://github.com/mark-brannan/space-weather/compare/v0.1.1...v0.1.2) (2026-10-11)


### Added

* **demo:** move the demo viewpoint to Sitka Sound ([#33](https://github.com/mark-brannan/space-weather/issues/33)) ([0021673](https://github.com/mark-brannan/space-weather/commit/0021673c06cc2312859a409f59030687955bc96f))
* **dev:** dark-only PR pictures, and the script that shoots them ([#23](https://github.com/mark-brannan/space-weather/issues/23)) ([04d0f5d](https://github.com/mark-brannan/space-weather/commit/04d0f5d070e97295e4300c13a21deb8aa9d315bb))
* **dev:** print the rig line on every stop ([#31](https://github.com/mark-brannan/space-weather/issues/31)) ([833d905](https://github.com/mark-brannan/space-weather/commit/833d90559e31c3a583b745ffcaa5bfda31cf1d21))
* **goes-flux:** keep 3 days of flux history ([#17](https://github.com/mark-brannan/space-weather/issues/17)) ([55316ad](https://github.com/mark-brannan/space-weather/commit/55316ad17b1a570700c2a73dfab3ef86263f30b2))
* show a week of NOAA messages, backfilled after a restart ([#28](https://github.com/mark-brannan/space-weather/issues/28)) ([2405d8f](https://github.com/mark-brannan/space-weather/commit/2405d8f0959c0fb9d8d3f6813b958ce83732e5f8))
* **site:** merge the demo and the app into one site ([#35](https://github.com/mark-brannan/space-weather/issues/35)) ([3f823d3](https://github.com/mark-brannan/space-weather/commit/3f823d3433c3febcb2b3cfdabdb40e8586fa367a))
* **webapp-ctl:** stop orphaned mock rigs by dead worktree ([#29](https://github.com/mark-brannan/space-weather/issues/29)) ([3bae136](https://github.com/mark-brannan/space-weather/commit/3bae136852e9ae9ab2513ac238e89c55c5687c86))
* **webapp:** add a greyline layer to the map ([#32](https://github.com/mark-brannan/space-weather/issues/32)) ([34eecaa](https://github.com/mark-brannan/space-weather/commit/34eecaad718ac02551538f74ef11acd067ec3fc8))
* **webapp:** align storm scales under the Kp axis ([#22](https://github.com/mark-brannan/space-weather/issues/22)) ([8b6a8e6](https://github.com/mark-brannan/space-weather/commit/8b6a8e6a0ff16118dd09274dd08f844064d8b61c))
* **webapp:** choose where the readings are for ([#27](https://github.com/mark-brannan/space-weather/issues/27)) ([49d8cc0](https://github.com/mark-brannan/space-weather/commit/49d8cc099f91107eff81d63dfdcdd4ea9ed38c39))
* **webapp:** four tabs by kind of answer ([#16](https://github.com/mark-brannan/space-weather/issues/16)) ([a875bf1](https://github.com/mark-brannan/space-weather/commit/a875bf1feb41ff222a3138688f2b003eff7c4212))
* **webapp:** HF band-conditions estimate panel ([#25](https://github.com/mark-brannan/space-weather/issues/25)) ([66d2fdd](https://github.com/mark-brannan/space-weather/commit/66d2fdd73d31736c8721a4c7d1b605c24d957c5e))
* **webapp:** let every map layer switch off independently ([#46](https://github.com/mark-brannan/space-weather/issues/46)) ([ffb10ad](https://github.com/mark-brannan/space-weather/commit/ffb10ad26be0c006d8f78ba9ce928c587b08fa3c))
* **webapp:** reorder and fold dashboard tiles ([#26](https://github.com/mark-brannan/space-weather/issues/26)) ([6b7e7bd](https://github.com/mark-brannan/space-weather/commit/6b7e7bd0ba88590c428260278eb07a457a6f2a7a))


### Fixed

* **ci:** allow the release-please app's real login ([#38](https://github.com/mark-brannan/space-weather/issues/38)) ([3116eb9](https://github.com/mark-brannan/space-weather/commit/3116eb988126a34b994f8e2a8f3755d385bf534a))
* **webapp-ctl:** keep sweeping when one orphan won't die ([#30](https://github.com/mark-brannan/space-weather/issues/30)) ([a073839](https://github.com/mark-brannan/space-weather/commit/a073839fdf95eda6ad636e62ca1c0bd85d84e4e5))

## [0.1.1](https://github.com/mark-brannan/space-weather/compare/v0.1.0...v0.1.1) (2026-09-26)


### Added

* **webapp:** overlay X-ray and proton flux on the Kp chart ([#15](https://github.com/mark-brannan/space-weather/issues/15)) ([52ae306](https://github.com/mark-brannan/space-weather/commit/52ae3061fddf39deab88c826ec90ecf18b24c6f9))
* **webapp:** wheel zoom, snapping slider, thinner toolbar ([#13](https://github.com/mark-brannan/space-weather/issues/13)) ([f8dbceb](https://github.com/mark-brannan/space-weather/commit/f8dbceb5b22e0950b1041c049fc45d4c96c7a495))


### Fixed

* **scales:** cap R-line colour to its severity band ([#11](https://github.com/mark-brannan/space-weather/issues/11)) ([5893dac](https://github.com/mark-brannan/space-weather/commit/5893dac9984b0c3a27301562acf27a538fdbaf91))
* stop release-please from bumping minor version pre-1.0 ([#8](https://github.com/mark-brannan/space-weather/issues/8)) ([efdc71d](https://github.com/mark-brannan/space-weather/commit/efdc71d84c962afb4686e24a0ba5b77dbd6d828d))
* **webapp:** make whole advisory tile the outlook target ([#12](https://github.com/mark-brannan/space-weather/issues/12)) ([7dd7eb3](https://github.com/mark-brannan/space-weather/commit/7dd7eb3fe593203e7c233e2ea08ad353bc3c1b89))
