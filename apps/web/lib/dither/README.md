# dithercn engine

Adapted from https://dithercn.dev/r/dither-core.json (`progress-bar.json`, `not-found.json`),
upstream https://github.com/opencoredev/dithercn (MIT license: [LICENSE](./LICENSE)).

Trimmed to the subset Sniptide uses: hatched CSS mask fills (`hatchedFillStyle`), 4x4 Bayer
thresholding (`isInked`), theme colour resolution (`useDitherColor`, `subscribeToTheme`),
reduced-motion detection (`usePrefersReducedMotion`), `ProgressBar`, and static `DitherCode`.
