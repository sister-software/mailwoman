# Option 2 global cross-geocoder benchmark — Mailwoman `13.1.0` (`2026-12-19`)

Evaluated `mailwoman@13.1.0` (`bd355dc29987`, model `13.1.0` / `v9.5.0-bytestem-global-v095-s42`, `model.onnx` MD5 `b57ed04a6ad1ad2e3c5d240a986e01a7`, gazetteer `candidate-global-2026-12-18a.db`) on the frozen `32,000`-query Option 2 global benchmark (`249` countries, `19` scripts) plus the preregistered `2,000`-query five-engine paired subsample, reusing the frozen `v12.5.0` full-planet competitor answers (`pelias-planet`, `photon-1.3.0`, and `nominatim-osmf-planet`). All five engines answered identical bare, hintless top-1 queries (`countryScope: "none"`).

Reproduce every number offline with zero network access:

```sh
node docs/static/benchmarks/v13.1.0/score-benchmarks.mjs --require-all
```

Archive root: `docs/static/benchmarks/v13.1.0/`.

## Headline results (`v12.5.0` to `v13.1.0`)

| Tier and scope                                              | Metric                 |      `mw-permissive` (`12.5.0` -> `13.1.0`) |        `mw-plus-osm` (`12.5.0` -> `13.1.0`) | `pelias-planet` |          `photon-1.3.0` |
| ----------------------------------------------------------- | ---------------------- | ------------------------------------------: | ------------------------------------------: | --------------: | ----------------------: |
| Tier A1 rooftop (`n = 10,465`, `31` countries)              | `<= 1 km` / `<= 100 m` | 88.81% -> **89.53%** / 81.58% -> **82.14%** |     95.58% -> **95.75%** / 90.30% -> 90.13% | 70.58% / 57.22% |         73.28% / 56.90% |
| `shared_national_register` (`n = 9,065`, `26` countries)    | `<= 1 km` / `<= 100 m` | 96.40% -> **96.66%** / 91.03% -> **91.08%** |     96.55% -> **96.66%** / 91.15% -> 91.09% | 71.57% / 57.96% |         70.13% / 51.85% |
| `independent_or_osm_only` (`n = 1,400`, `DE/GB/ID/PK/VN`)   | `<= 1 km` / `<= 100 m` | 39.64% -> **43.36%** / 20.36% -> **24.29%** |     89.29% -> **89.86%** / 84.79% -> 83.93% | 64.14% / 52.43% | **93.71%** / **89.64%** |
| Tier B1 settlements (`n = 6,776`, `248` countries)          | `<= 5 km` / `<= 25 km` | 90.75% -> **91.59%** / 93.61% -> **94.38%** | 92.90% -> **93.37%** / 95.47% -> **95.88%** | 79.49% / 86.50% |         69.78% / 81.60% |
| Tier B2 civic POIs (`n = 5,000`, `222` countries)           | `<= 1 km` / `<= 5 km`  | 78.66% -> **78.92%** / 81.84% -> **82.20%** | 79.32% -> **79.66%** / 82.46% -> **82.94%** | 37.18% / 50.68% |         48.18% / 59.90% |
| Tier B3a multilingual addresses (`n = 750`, `26` countries) | `<= 1 km` / `<= 25 km` | 27.20% -> **28.27%** / 82.27% -> **85.73%** |     42.93% -> 40.00% / 83.07% -> **87.20%** | 21.87% / 59.07% |         29.33% / 46.67% |
| Tier B3b multilingual places (`n = 750`, `55` countries)    | `<= 5 km` / `<= 25 km` |         94.27% -> 93.87% / 96.80% -> 96.40% |         94.40% -> 94.00% / 96.93% -> 96.53% | 50.13% / 56.67% |         60.40% / 72.40% |
| Tier C1 gauntlet (`n = 1,159`, `229` countries)             | Within row tolerance   |                            90.16% -> 89.82% |                            91.54% -> 91.11% |          72.56% |                  68.59% |
| Tier C2 Pelias acceptance (`n = 500`, OSM-derived)          | `<= 1 km` / `<= 5 km`  |         60.20% -> 59.40% / 78.00% -> 77.40% |         66.20% -> 65.80% / 82.00% -> 82.00% | 58.00% / 71.60% | **80.40%** / **88.40%** |
| Tier D1 abstention (`n = 400`, non-address)                 | Abstained              |                92.75% -> 90.50% (`362/400`) |                92.50% -> 90.25% (`361/400`) |          33.75% |                  37.25% |
| Tier D2 esoteric coordinates (`n = 150`)                    | Within tolerance       |                     **100.00%** (`150/150`) |                     **100.00%** (`150/150`) |           0.00% |                   0.00% |
| Tier D2 spatial abstain (`n = 50`)                          | Abstained              |                  94.00% -> 92.00% (`46/50`) |                  94.00% -> 92.00% (`46/50`) |          30.00% |                  64.00% |

## Notable country and perturbation movements (`v12.5.0` -> `v13.1.0`)

- **Gains:** Great Britain (`GB`) permissive mode rose `+12.50 pp` at `<= 1 km` (`79.00%` to `91.50%`) and `+13.75 pp` at `<= 100 m` (`64.75%` to `78.50%`). Pakistan (`PK`, `n = 200`) `+OSM` rose `+9.00 pp` (`66.50%` to `75.50%`, `<= 100 m` `62.50%` to `69.50%`). Czechia (`CZ`, `+2.40 pp` to `96.80%`), Denmark (`DK`, `+1.60 pp` to `99.20%`), Indonesia (`ID`, `+1.50 pp` to `92.50%`), Luxembourg (`LU`, `+1.33 pp` to `98.00%`), Germany (`DE`, `+1.25 pp` to `96.50%`, moving its Photon gap above `p_holm >= 0.05` at `p_holm = 0.688`), Norway (`NO`, `+1.20 pp` to `97.20%`), Poland (`PL`, `+1.00 pp` to `97.00%`), and Latvia (`LV`, `100.00%` / `150/150`) also rose. On Tier A2 perturbations (`+OSM`), `plus_unknown_venue` rose `96.33%` to `97.17%` (`-0.67 pp`, `[-1.33, 0.00]`), `plus_secondary_unit` rose `90.17%` to `90.92%`, and `no_commas_abbreviated` rose `95.83%` to `96.58%`.
- **Reported regressions:** Vietnam (`VN`, `n = 200`) `+OSM` fell `-8.00 pp` (`83.00%` to `75.00%`, `<= 100 m` `71.00%` to `52.00%`, while permissive rose `31.00%` to `32.00%`). Tier A2 `drop_house_number` (`n = 226`) `+OSM` fell `74.78%` to `69.47%` (permissive rose `59.29%` to `59.73%`). Tier B3a `<= 1 km` `+OSM` fell `42.93%` to `40.00%` while `<= 25 km` rose `83.07%` to `87.20%`. Tier D1 non-address abstention fell `2.25 pp` (`92.75%` to `90.50%` permissive, `92.50%` to `90.25%` `+OSM`).
- **Statistical summary across `31` Tier A1 countries:** Against `pelias-planet`, `mailwoman-plus-osm` leads `28/31` at `<= 1 km` (`p_holm < 0.05`, `0` losses) and `30/31` at `<= 100 m` (`0` losses); overall cluster-paired lead is `+25.17 pp` (`[+23.89, +26.42]`) at `<= 1 km` across `7,575` clusters. Against `photon-1.3.0` at `<= 1 km`, `mailwoman-plus-osm` leads `14/31`, ties within `p_holm >= 0.05` on `16/31`, and trails on `1/31` (`PK`, `-14.00 pp`, `p_holm = 2.87e-4`); overall cluster-paired lead is `+22.47 pp` (`[+21.27, +23.63]`).

## Companion India institutional benchmark (`n = 947`, National Health Portal Hospital Directory)

Evaluated separately on `947` coordinate-grounded Indian institutional hospital addresses drawn from India's choice-reserved National Health Portal Hospital Directory (`LicenseRef-GODL-India`, never trained on, bare `countryScope: "none"`), using `mailwoman@13.1.0` (`v9.5.0-bytestem-global-v095-s42`, `candidate-global-2026-12-18a.db`, `postalcode-in-indiapost.db`) against local full-planet `photon-1.3.0`:

| Engine                 |        `<= 1 km` |        `<= 5 km` |       `<= 25 km` | Empty | Median error |
| ---------------------- | ---------------: | ---------------: | ---------------: | ----: | -----------: |
| `mailwoman-plus-osm`   | **28.19%** (267) | **72.44%** (686) |     95.99% (909) | **0** |  **2.12 km** |
| `mailwoman-permissive` |     21.54% (204) |     69.17% (655) | **96.09%** (910) | **0** |      2.70 km |
| `photon-1.3.0`         |     25.77% (244) |     53.85% (510) |     65.68% (622) |   296 |      4.02 km |

## Throughput and operational receipts (`8` workers)

Both `mailwoman@13.1.0` modes ran locally on the lab host across `8` worker threads (`batchSize: 32`) with `0` errors across all `32,000` queries: `mailwoman-permissive` finished in `383.1 s` (`83.54 qps`) and `mailwoman-plus-osm` finished in `381.6 s` (`83.86 qps`). Single-process warm RAM and sequential latency remain anchored to the `v12.5.0` single-process receipt (`744.27 MiB` / `8.71 ms` p50 permissive; `794.54 MiB` / `8.32 ms` p50 `+OSM`) rather than extrapolated from `8`-worker throughput.
