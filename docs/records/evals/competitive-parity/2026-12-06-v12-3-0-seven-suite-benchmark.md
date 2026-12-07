---
title: Seven-suite cross-geocoder benchmark for Mailwoman 12.3.0
role: record
audience: maintainer
owner: evaluation
---

# Seven-suite cross-geocoder benchmark for Mailwoman 12.3.0 (2026-12-07 update)

This record documents a reproducible seven-suite benchmark (3,484 queries) comparing four local geocoding configurations run sequentially on one host plus planet-wide OSMF Nominatim `5.3.0`, all evaluated with identical bare, hintless top-1 inputs (`countryScope: "none"`). Every local Podman competitor stack ran in isolation, with one stack active at a time and zero containers running during the Mailwoman latency runs.

All panels, frozen engine answers, operational receipts, machine-readable summaries, and the zero-network offline scorer live under `docs/static/benchmarks/v12.3.0/`. Run `node docs/static/benchmarks/v12.3.0/score-benchmarks.mjs` from the repository root to recompute every figure offline.

## Methodology, versions, and footprint scope

| Engine                        | Version and data vintage                                                                                                                                                                                                            | Footprint scope                                                                                                                  | Input mode                          |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| `mailwoman-12.3.0-permissive` | Post-`12.3.0` `main` (`ce2e3f5380`, model `12.2.0` / `v9.3.0-bytestem-global-v093-s42`, includes `#3770`, `#3771`, `#3772`, `#3773`), `MAILWOMAN_REFUSE_OBLIGATIONS=share-alike`, zero OpenStreetMap databases                      | Global permissive registers (`candidate-global-2026-12-06a.db` plus national registers, Overture, BAN, NSUL, UPRN, and US NAD)   | `countryScope: "none"`              |
| `mailwoman-12.3.0-plus-osm`   | Same `ce2e3f5380` build plus the 2026-10-26 OpenStreetMap planet overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`)                                                                             | Global permissive registers plus 2026-10-26 OpenStreetMap layers                                                                 | `countryScope: "none"`              |
| `pelias`                      | Local four-container Podman stack (`pelias_elasticsearch`, `pelias_libpostal`, `pelias_api`, and `pelias_interpolation` image SHA `12ed7d63e84d`)                                                                                   | **12 countries and 9 US states only** (`AU, AT, BE, CH, CZ, DE, DK, FR, GB, NL, NZ` and US `CA, DC, IA, IL, MI, MT, SD, TN, VT`) | `/v1/search?text=…&size=1`          |
| `photon-1.3.0`                | Local Podman container `mailwoman-photon-benchmark`, Photon `1.3.0` (`git_commit: 523a59b4`, `import_date: 2026-08-01T23:00:21Z`, planet `2026-08-03`)                                                                              | Full planet (OpenStreetMap)                                                                                                      | `/api?q=…&limit=1`                  |
| `nominatim-osmf-planet`       | Public planet-wide OSMF Nominatim `5.3.0` (`database_version: 5.3.99-5`, `data_updated: 2026-12-07T02:01:19+00:00`), queried single-threaded with `≥ 1.2 s` spacing under OSMF policy (Data © OpenStreetMap contributors, ODbL 1.0) | Full planet (OpenStreetMap) across 6 suites (`1,833` rows, including a stratified 100-base / 583-row perturbation sample)        | `/search?q=…&format=jsonv2&limit=1` |

Strict footprint rules apply in every table below. Pelias is scored only inside its 12-country and 9-US-state index. Nominatim `5.3.0` ran over the full planet on Suites 1, 4, 5, 6, 7, and a stratified 100-base (583-row) sample of Suite 2. Every 5-way Suite 2 comparison pairs all five engines on those identical 100 bases. Because `nominatim-osmf-planet` is a remote public service, its HTTP latency includes WAN RTT and isn't comparable to local same-host latency.

### Panels in the archive (3,484 queries)

All seven panels share one JSONL schema (`id`, `suite`, `stratum`, `country`, `state?`, `input`, `base_id`, `perturbation`, `truth_lat`, `truth_lon`, `tolerance_m`, `expect_abstain`, `source`, `license`, `in_pelias_footprint`):

1. `docs/static/benchmarks/v12.3.0/open-truth-297.panel.jsonl`: 297 canonical open-register rooftop rows (all 297 inside Pelias's index).
2. `docs/static/benchmarks/v12.3.0/perturbation-ablation.panel.jsonl`: 1,734 rows (300 held-out rooftop bases times up to 6 paired variants, all inside Pelias's index, with 100 bases and 583 rows sampled for planet-wide Nominatim `5.3.0`).
3. `docs/static/benchmarks/v12.3.0/pelias-acceptance.panel.jsonl`: 500 third-party MIT-licensed bare-text rows with expected coordinates (all 13 unique search cases from `pelias/acceptance-tests` plus 487 seeded cases from `geocoders/geocoder-tester`, with 416 inside Pelias's index and 84 outside).
4. `docs/static/benchmarks/v12.3.0/abstention-precision.panel.jsonl`: 90 non-address queries (`expect_abstain: true` for all engines) across bare category or POI terms, ambiguous multilingual exit or transit terms, unanchored unit fragments, and gibberish.
5. `docs/static/benchmarks/v12.3.0/multilingual-scripts.panel.jsonl`: 314 rows across 9 strata and 10 script categories (54 inside Pelias's index).
6. `docs/static/benchmarks/v12.3.0/worldwide-coverage.panel.jsonl`: 429 rows across 108 countries and all 6 inhabited continents, combining GeoNames populated places, Wikidata landmarks, and held-out or gauntlet street and rooftop rows, with zero overlap against Suites 1 through 5.
7. `docs/static/benchmarks/v12.3.0/esoteric-spatial-inputs.panel.jsonl`: 120 rows across global Plus Codes, local Plus Codes, decimal coordinates, DMS coordinates, H3 cells, prefixed geohashes, and natural-language spatial queries (93 inside Pelias's index).

## Suite 1: `open-truth-297` (297 canonical rooftop addresses)

Live December 2026 runs of Pelias and Photon `1.3.0` reproduce the published August 2026 frozen results in `docs/static/benchmarks/open-truth-results.jsonl` to the tenth of a percentage point across every distance threshold, confirming harness parity.

| Engine                                     |           `≤ 100 m` |            `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` | Empty | Median error | p90 error |
| :----------------------------------------- | ------------------: | ------------------: | ------------------: | ------------------: | ----: | -----------: | --------: |
| `mailwoman-12.3.0-permissive`              |     71.4% (212/297) |     82.2% (244/297) | **94.9%** (282/297) | **96.3%** (286/297) |  0.0% |          2 m |   2.90 km |
| `mailwoman-12.3.0-plus-osm`                |     80.1% (238/297) |     91.2% (271/297) | **94.9%** (282/297) |     96.0% (285/297) |  0.0% |          2 m |     806 m |
| `pelias` (12c/9s, live Dec 2026)           | **91.6%** (272/297) | **91.9%** (273/297) |     92.6% (275/297) |     94.6% (281/297) |  0.0% |          0 m |      13 m |
| `photon-1.3.0` (planet, live Dec 2026)     |     71.4% (212/297) |     85.9% (255/297) |     91.9% (273/297) |     92.9% (276/297) |  6.7% |          5 m |     668 m |
| `nominatim-osmf-planet` (5.3.0, planet)    |     71.7% (213/297) |     82.2% (244/297) |     84.8% (252/297) |     85.5% (254/297) | 14.1% |          4 m |     209 m |
| `mailwoman` (Aug 2026 frozen, model 9.1.0) |     76.4% (227/297) |     86.9% (258/297) |     96.3% (286/297) |     99.3% (295/297) |  0.3% |          2 m |   1.28 km |
| `pelias` (Aug 2026 frozen)                 |     91.6% (272/297) |     91.9% (273/297) |     92.6% (275/297) |     94.6% (281/297) |  0.0% |          0 m |      13 m |
| `photon` (Aug 2026 frozen)                 |     71.4% (212/297) |     85.9% (255/297) |     91.9% (273/297) |     92.9% (276/297) |  6.7% |          5 m |     668 m |

### Per-country breakdown on `open-truth-297` (`≤ 100 m` / `≤ 1 km`)

| Country |   n | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` |          `pelias` |      `photon-1.3.0` | `nominatim-osmf-planet` |
| :------ | --: | ---------------------: | -------------------: | ----------------: | ------------------: | ----------------------: |
| `AT`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |          88% / 100% |              88% / 100% |
| `AU`    |  56 |          91% / **98%** |    **95%** / **98%** |     **95%** / 96% |           54% / 84% |               57% / 91% |
| `BE`    |   7 |              71% / 86% |           71% / 100% |       100% / 100% |         100% / 100% |              86% / 100% |
| `CH`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |           75% / 88% |              88% / 100% |
| `CZ`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |             100% / 100% |
| `DE`    |  49 |               0% / 31% |            51% / 88% |         92% / 92% |   **96%** / **98%** |               73% / 73% |
| `DK`    |   7 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |               86% / 86% |
| `FR`    |  45 |              64% / 87% |            64% / 84% | **93%** / **93%** |           38% / 56% |               42% / 53% |
| `NL`    |   7 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |             100% / 100% |
| `NZ`    |  57 |              81% / 81% |            81% / 81% |         75% / 75% | **100%** / **100%** |     **100%** / **100%** |
| `US`    |  45 |         96% / **100%** |            93% / 98% |     **98%** / 98% |           42% / 76% |               62% / 71% |

Observed causes behind the Suite 1 differences:

- **Germany (`DE`, n=49):** Permissive-only Mailwoman has no German rooftop address register and falls back to postcode centroids (0% at 100 m, 31% at 1 km). The `+OSM` configuration adds the 2026-10-26 OSM address layer for Germany and lifts Mailwoman to 51% at 100 m and 88% at 1 km (+57 pp at 1 km), outperforming planet Nominatim `5.3.0` (`73%` at 1 km).
- **New Zealand (`NZ`, n=57, issue `#3765`):** All 11 Mailwoman misses (and 14 Pelias misses) are postcode-less, country-less suburb lines whose locality names collide with larger US or global cities under hintless `countryScope: "none"` (for example `"13 Worcester Street, Hampden"`, `"30 Mary McLean Place, Hillsborough"`, `"69 Miramar North Road, Miramar"`, and `"68 Maryhill Terrace, Maryhill"`). Both Photon `1.3.0` and planet Nominatim `5.3.0` score `100%` (57/57) on New Zealand.
- **US, FR, AU, and EU open-register countries:** On `US` (100% at 1 km permissive, 98% `+OSM` vs 71% Nominatim and 76% Photon), `FR` (87% permissive / 84% `+OSM` vs 53% Nominatim and 56% Photon), and `AU` (98% both vs 91% Nominatim and 84% Photon), national open registers give Mailwoman a 7 to 34 percentage-point advantage at 1 km over OSM-only geocoders. Planet Nominatim `5.3.0` returns empty on 14.1% (42/297) of open-register addresses that lack matching OSM house numbers or streets.

## Suite 2: `perturbation-ablation` (300 held-out bases, 1,734 queries)

All 300 base addresses lie strictly inside Pelias's 12-country and 9-US-state index (`US: 100`, `FR: 60`, `NZ: 57`, `CZ: 30`, `AU: 12`, `DE: 12`, `GB: 11`, `CH: 4`, `DK: 4`, `NL: 4`, `AT: 3`, `BE: 3`). Percentage-point drops and 95% confidence intervals use 1,000 paired bootstrap resamples over matched `base_id` rows (seed `20261206`).

### Paired perturbation retention at `≤ 1 km` (all 300 bases, 1,734 rows)

| Perturbation (matched pairs `n`) | `mw-12.3.0-permissive`                    | `mw-12.3.0-plus-osm`                      | `pelias` (12c/9s)                         | `photon-1.3.0` (planet)                    |
| :------------------------------- | :---------------------------------------- | :---------------------------------------- | :---------------------------------------- | :----------------------------------------- |
| `canonical` (n=300)              | 87.7% (+0.0 pp)                           | **92.3%** (+0.0 pp)                       | **92.3%** (+0.0 pp)                       | 85.0% (+0.0 pp)                            |
| `plus_unknown_venue` (n=300)     | 87.3% (**-0.3 pp**, [-1.0, 0.0])          | **92.0%** (**-0.3 pp**, [-1.0, 0.0])      | 84.3% (-8.0 pp, [-12.7, -3.3])            | 3.0% (-82.0 pp, [-86.0, -77.7])            |
| `plus_secondary_unit` (n=300)    | 87.0% (**-0.7 pp**, [-1.7, 0.0])          | **91.7%** (**-0.7 pp**, [-1.7, 0.0])      | 83.7% (-8.7 pp, [-12.3, -5.3])            | 43.0% (-42.0 pp, [-47.7, -36.0])           |
| `no_commas_abbreviated` (n=300)  | 87.0% (**-0.7 pp**, [-1.7, 0.0])          | **90.3%** (-2.0 pp, [-3.7, -0.7])         | 90.0% (-2.3 pp, [-4.0, -1.0])             | 81.3% (-3.7 pp, [-5.7, -1.7])              |
| `drop_postcode` (n=244)          | 75.4% (-13.9 pp, [-18.0, -9.8])           | **86.1%** (-9.0 pp, [-12.7, -5.7])        | 67.6% (-28.7 pp, [-34.4, -23.0])          | 81.1% (-0.4 pp, [-4.1, +3.3])              |
| `drop_house_number` (n=290)      | **80.0%** (-7.9 pp, [-11.7, -4.1])        | 75.9% (-16.6 pp, [-21.0, -12.4])          | 35.9% (-56.9 pp, [-62.8, -50.7])          | **80.0%** (-5.9 pp, [-10.0, -2.1])         |
| **All 1,734 rows combined**      | **84.4%** (`≤ 100 m`: 71.1%, empty: 0.7%) | **88.2%** (`≤ 100 m`: 74.3%, empty: 0.7%) | **76.1%** (`≤ 100 m`: 71.3%, empty: 0.6%) | **61.5%** (`≤ 100 m`: 45.7%, empty: 30.6%) |

### Paired perturbation retention at `≤ 100 m` (all 300 bases, 1,734 rows)

| Perturbation (n)              | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` |            `pelias` |       `photon-1.3.0` |
| :---------------------------- | ---------------------: | -------------------: | ------------------: | -------------------: |
| `canonical` (300)             |                  80.7% |                84.3% |           **92.0%** |                69.7% |
| `plus_unknown_venue` (300)    |        80.3% (-0.3 pp) |  **84.0%** (-0.3 pp) |    82.0% (-10.0 pp) |      3.0% (-66.7 pp) |
| `plus_secondary_unit` (300)   |        80.3% (-0.3 pp) |  **84.0%** (-0.3 pp) |    80.7% (-11.3 pp) |     37.7% (-32.0 pp) |
| `no_commas_abbreviated` (300) |        78.0% (-2.7 pp) |      80.7% (-3.7 pp) | **89.7%** (-2.3 pp) |      65.0% (-4.7 pp) |
| `drop_postcode` (244)         |       69.7% (-11.1 pp) |  **75.8%** (-9.4 pp) |    66.0% (-29.9 pp) |      63.1% (+0.4 pp) |
| `drop_house_number` (290)     |       36.2% (-45.2 pp) |     36.2% (-49.0 pp) |    14.5% (-77.9 pp) | **38.6%** (-32.4 pp) |

### Five-way paired perturbation retention on the 100-base sample (583 rows, `≤ 1 km`, including planet-wide Nominatim `5.3.0`)

Every column below scores the exact same 100 sampled bases (583 rows) evaluated against planet-wide OSMF Nominatim `5.3.0`.

| Perturbation (matched pairs `n`) | `mw-12.3.0-permissive` |   `mw-12.3.0-plus-osm` |   `pelias` (12c/9s) |      `photon-1.3.0` | `nominatim-osmf-planet` (5.3.0) |
| :------------------------------- | ---------------------: | ---------------------: | ------------------: | ------------------: | ------------------------------: |
| `canonical` (n=100)              |        81.0% (+0.0 pp) |        92.0% (+0.0 pp) | **93.0%** (+0.0 pp) |     89.0% (+0.0 pp) |                 84.0% (+0.0 pp) |
| `plus_unknown_venue` (n=100)     |        80.0% (-1.0 pp) |    **91.0%** (-1.0 pp) |    74.0% (-19.0 pp) |     7.0% (-82.0 pp) | **0.0%** (-84.0 pp, 100% empty) |
| `plus_secondary_unit` (n=100)    |        80.0% (-1.0 pp) |    **91.0%** (-1.0 pp) |    83.0% (-10.0 pp) |    54.0% (-35.0 pp) | **0.0%** (-84.0 pp, 100% empty) |
| `no_commas_abbreviated` (n=100)  |        80.0% (-1.0 pp) |        87.0% (-5.0 pp) | **88.0%** (-5.0 pp) |     84.0% (-5.0 pp) |                 81.0% (-3.0 pp) |
| `drop_postcode` (n=88)           |       56.8% (-26.1 pp) |       81.8% (-13.6 pp) |    68.2% (-25.0 pp) | **89.8%** (+2.3 pp) |                  81.8% (0.0 pp) |
| `drop_house_number` (n=95)       |        75.8% (-6.3 pp) |       77.9% (-14.7 pp) |    43.2% (-51.6 pp) | **87.4%** (-4.2 pp) |                 81.1% (-4.2 pp) |
| **All 583 rows combined**        | **76.0%** (1.0% empty) | **87.0%** (1.0% empty) |  75.3% (1.4% empty) | 67.9% (26.8% empty) |             53.9% (44.4% empty) |

### Concrete Suite 2 failure examples

| Perturbation            | Input                                                                     | `mw-12.3.0-permissive` | `pelias`                                               | `photon-1.3.0` | `nominatim-osmf-planet` |
| :---------------------- | :------------------------------------------------------------------------ | :--------------------- | :----------------------------------------------------- | :------------- | :---------------------- |
| `plus_unknown_venue`    | `Silverleaf Physical Therapy, 48 Stone Creek Drive, Lemont Twp, IL 60439` | **1 m** (rooftop)      | 190.2 km (`Illinois, USA`)                             | `EMPTY`        | Not in 100-base sample  |
| `plus_secondary_unit`   | `Lhota, Apt 3B, 27301, U Splavu 212`                                      | **0 m** (rooftop)      | 7,799.6 km (`3 Hillview Apt Drive, McKenzie, TN, USA`) | `EMPTY`        | `EMPTY`                 |
| `no_commas_abbreviated` | `lhota 27301 u splavu 212`                                                | **0 m** (rooftop)      | `EMPTY`                                                | `EMPTY`        | **0 m** (rooftop)       |

Mailwoman's neural sequence labeler isolates unindexed leading venues and secondary units (`Suite 402`, `Apt 3B`, `Unit 12`) as distinct spans before gazetteer and address-point lookup, losing under 0.7 percentage points at `≤ 1 km` across all 300 bases (and -1.0 pp on the 100-base Nominatim sample). On that identical 100-base sample, planet-wide Nominatim `5.3.0` drops from `84.0%` to `0.0%` (`-84.0 pp`, 95% CI `[-91.0, -76.0]`, 100% empty) on both unknown venues and secondary units, while Photon drops `-82.0 pp` and `-35.0 pp` (`-82.0 pp` and `-42.0 pp` across all 300 bases).

## Suite 3: Third-party suite (`pelias-acceptance` and `geocoder-tester`, 500 rows)

### Shared Pelias footprint subset (`in_pelias_footprint: true`, n=416)

| Engine                        | `≤ 100 m` |            `≤ 1 km` |  `≤ 5 km` | `≤ 25 km` | Empty | Median error |
| :---------------------------- | --------: | ------------------: | --------: | --------: | ----: | -----------: |
| `mailwoman-12.3.0-permissive` |     36.5% |     58.7% (244/416) |     75.0% |     81.5% | 13.2% |        238 m |
| `mailwoman-12.3.0-plus-osm`   |     39.2% |     62.7% (261/416) |     76.2% |     83.4% | 11.3% |        179 m |
| `pelias`                      |     27.4% |     47.8% (199/416) |     59.4% |     66.6% |  2.2% |      1.14 km |
| `photon-1.3.0`                | **60.6%** | **81.7%** (340/416) | **88.2%** | **89.9%** |  5.8% |         50 m |

### Suite 3 global (n=500) and outside-Pelias subset (n=84)

| Engine                        | All 500 (`≤ 1 km` / `≤ 5 km` / `≤ 25 km`) | Outside Pelias 84 (`≤ 1 km` / `≤ 5 km` / `≤ 25 km`) |
| :---------------------------- | ----------------------------------------: | --------------------------------------------------: |
| `mailwoman-12.3.0-permissive` |                     57.2% / 75.2% / 82.4% |                               50.0% / 76.2% / 86.9% |
| `mailwoman-12.3.0-plus-osm`   |                     60.8% / 76.4% / 84.2% |                               51.2% / 77.4% / 88.1% |
| `photon-1.3.0`                |         **80.4%** / **88.4%** / **90.2%** |                   **73.8%** / **89.3%** / **91.7%** |

On the 416-row Pelias footprint, `mailwoman-12.3.0-plus-osm` leads Pelias by +14.9 percentage points (`62.7%` vs `47.8%` at 1 km). Photon leads Suite 3 overall (`81.7%` at 1 km on the 416-row subset) because `geocoder-tester` truth coordinates come largely from OpenStreetMap nodes: on `gt-us-city-pelias9`, Who's On First polygon centroids used by both Mailwoman and Pelias sit 4 to 5 km from OpenStreetMap downtown nodes, so both score `5.0%` at `≤ 1 km` even though Mailwoman reaches `100.0%` at `≤ 25 km`. Photon also leads on OpenStreetMap-sourced French tourist POIs (`gt-fr-poi`, 71.4% vs 16.3%) and small German villages (`gt-de-place`, 81.8% vs 55.5%). Planet-wide Nominatim `5.3.0` wasn't run on Suite 3 to keep public OSMF traffic within policy bounds.

## Suite 4: `abstention-precision` (90 non-address queries, `expect_abstain: true`)

Higher abstention accuracy means fewer hallucinated coordinates on non-address text.

| Engine                        |    Overall (n=90) | `bare-category-poi` (30) | `ambiguous-exit-transit` (20) | `unanchored-unit-fragment` (20) | `gibberish-noise` (20) |
| :---------------------------- | ----------------: | -----------------------: | ----------------------------: | ------------------------------: | ---------------------: |
| `mailwoman-12.3.0-permissive` | **67.8%** (61/90) |        **90.0%** (27/30) |             **65.0%** (13/20) |               **55.0%** (11/20) |          50.0% (10/20) |
| `mailwoman-12.3.0-plus-osm`   |     63.3% (57/90) |            86.7% (26/30) |                 60.0% (12/20) |                    45.0% (9/20) |          50.0% (10/20) |
| `nominatim-osmf-planet`       |     15.6% (14/90) |              3.3% (1/30) |                   0.0% (0/20) |                    10.0% (2/20) |      **55.0%** (11/20) |
| `pelias`                      |     13.3% (12/90) |              0.0% (0/30) |                   5.0% (1/20) |                     5.0% (1/20) |          50.0% (10/20) |
| `photon-1.3.0`                |       5.6% (5/90) |              0.0% (0/30) |                   0.0% (0/20) |                     0.0% (0/20) |           25.0% (5/20) |

Observed hallucinations include planet Nominatim `5.3.0` resolving `"coffee shop"` to `Coffee shop, Rue Richer, Paris, France` and `"hospital"` to `Hospital, Lugo, Spain` (76 of 90 hallucinated, only 1 of 30 bare categories abstained), Pelias resolving `"coffee shop"` to `Coffee Shop, Scotland, United Kingdom` (78 of 90 hallucinated, 0 of 30 bare categories abstained), and Photon resolving `"coffee shop"` to `Coffee Shop La Tienda de los Mecatos, Quindío, Colombia` (85 of 90 hallucinated, 0 of 30 bare categories abstained). Mailwoman abstains on 27 of 30 bare categories in permissive mode (`90.0%`).

## Suite 5: `multilingual-scripts` (314 rows across 9 strata and 10 script categories)

| Engine                        | Scope                     |            `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` |    Empty | Median error |   p90 error |  Latency (p50 / p95) |
| :---------------------------- | :------------------------ | ------------------: | ------------------: | ------------------: | -------: | -----------: | ----------: | -------------------: |
| `mailwoman-12.3.0-permissive` | Global (`n=314`)          |      31.5% (99/314) |     76.4% (240/314) | **93.0%** (292/314) | **1.0%** |      1.90 km |    14.16 km | **6.4 ms / 10.9 ms** |
| `mailwoman-12.3.0-plus-osm`   | Global (`n=314`)          |      31.5% (99/314) |     76.4% (240/314) | **93.0%** (292/314) | **1.0%** |      1.90 km |    14.16 km |     6.7 ms / 16.0 ms |
| `nominatim-osmf-planet`       | Global (`n=314`, remote)  | **46.5%** (146/314) | **83.1%** (261/314) |     91.7% (288/314) |     1.9% |  **1.10 km** | **9.00 km** |       Remote WAN RTT |
| `photon-1.3.0`                | Global (`n=314`)          |      30.3% (95/314) |     51.6% (162/314) |     60.5% (190/314) |     4.5% |      3.15 km | 8,011.60 km |   21.4 ms / 313.6 ms |
| `mailwoman-12.3.0-permissive` | Pelias footprint (`n=54`) |       25.9% (14/54) |       75.9% (41/54) |       85.2% (46/54) |     1.9% |      2.07 km |           — |                    — |
| `mailwoman-12.3.0-plus-osm`   | Pelias footprint (`n=54`) |       25.9% (14/54) |       75.9% (41/54) |       85.2% (46/54) |     1.9% |      2.07 km |           — |                    — |
| `nominatim-osmf-planet`       | Pelias footprint (`n=54`) |   **66.7%** (36/54) |  **100.0%** (54/54) |  **100.0%** (54/54) | **0.0%** |    **239 m** |           — |                    — |
| `photon-1.3.0`                | Pelias footprint (`n=54`) |         5.6% (3/54) |         9.3% (5/54) |         9.3% (5/54) |     7.4% |  7,638.76 km |           — |                    — |
| `pelias`                      | Pelias footprint (`n=54`) |         0.0% (0/54) |         0.0% (0/54) |         5.6% (3/54) |    85.2% |    234.90 km |           — |   10.4 ms / 101.6 ms |

After `#3772` stopped unanchored POI matches from overriding prominent cross-script city exonyms, both Mailwoman configurations score an identical **93.0% (292/314)** at `≤ 25 km` (`76.4%` at `≤ 5 km`) with zero `+OSM` regression. Mailwoman leads full-planet Photon by +32.5 percentage points (`93.0%` vs `60.5%`) and leads planet-wide Nominatim `5.3.0` overall at `≤ 25 km` (`93.0%` vs `91.7%`), beating or tying Nominatim across 8 of 10 script categories (Arabic `93.8%` vs `87.5%`, Cyrillic `91.4%` vs `82.9%`, Devanagari `100.0%` tie, Greek `100.0%` vs `75.0%`, Hangul `95.0%` vs `90.0%`, Hanzi/Kanji `98.3%` vs `88.1%`, Hebrew `90.0%` vs `80.0%`, Latin with diacritics `100.0%` vs `95.8%`). Planet Nominatim `5.3.0` leads on cross-script exonyms (`100.0%` vs `82.4%`), Thai (`100.0%` vs `91.7%`), and tighter `≤ 5 km` accuracy (`83.1%` vs `76.4%`).

## Suite 6: `worldwide-coverage` (429 rows across 108 countries and 6 continents)

| Engine                        |            `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` |    Empty | Median error |   p90 error | Countries covered (`≤ 25 km`) |  Latency (p50 / p95) |
| :---------------------------- | ------------------: | ------------------: | ------------------: | -------: | -----------: | ----------: | ----------------------------: | -------------------: |
| `mailwoman-12.3.0-permissive` |     50.3% (216/429) | **86.7%** (372/429) | **97.2%** (417/429) | **0.0%** |        957 m | **6.60 km** |          **108 / 108** (100%) | **6.9 ms / 12.5 ms** |
| `mailwoman-12.3.0-plus-osm`   |     50.3% (216/429) | **86.7%** (372/429) | **97.2%** (417/429) | **0.0%** |        957 m | **6.60 km** |          **108 / 108** (100%) |     8.2 ms / 37.3 ms |
| `nominatim-osmf-planet`       | **54.1%** (232/429) |     85.5% (367/429) |     92.8% (398/429) |     4.0% |    **789 m** |    11.59 km |          **108 / 108** (100%) |       Remote WAN RTT |
| `photon-1.3.0`                |     51.5% (221/429) |     80.2% (344/429) |     89.5% (384/429) |     1.9% |        944 m |    20.85 km |          **108 / 108** (100%) |   72.0 ms / 421.0 ms |

Mailwoman leads both planet-wide Nominatim `5.3.0` (`+4.4 pp`) and full-planet Photon `1.3.0` (`+7.7 pp`) at `≤ 25 km` with `0.0%` empty responses, leading or tying on all six inhabited continents at `≤ 25 km` (Africa `96.6%` vs `93.2%` Nominatim / `90.9%` Photon, Asia `97.1%` vs `90.4%` / `84.6%`, Europe `99.0%` vs `96.2%` / `96.2%`, North America `98.2%` vs `89.3%` / `91.1%`, South America `97.9%` vs `95.8%` / `83.3%`, Oceania `89.7%` tied with Nominatim vs `86.2%` Photon). Both Mailwoman arms produce identical scores, confirming that permissive databases drive its global coverage without OpenStreetMap.

## Suite 7: `esoteric-spatial-inputs` (120 rows across 7 strata)

Each cell reports `within_tolerance% (e: empty, w: wrong_hit)`.

| Stratum (tolerance, `n`)              | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` | `@mailwoman/recognizer` (standalone)  | `nominatim-osmf-planet` (5.3.0) | `photon-1.3.0` | `pelias` (all / footprint)   |
| :------------------------------------ | :--------------------- | :------------------- | :------------------------------------ | :------------------------------ | :------------- | :--------------------------- |
| `plus_code_global` (100 m, `n=20`)    | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **20/20** det, **100%** dec           | 0% (e:20, w:0)                  | 0% (e:20, w:0) | 0% (e:20, w:0) / 0% (`n=13`) |
| `plus_code_local` (200 m, `n=20`)     | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **20/20** det (needs ref)             | 0% (e:20, w:0)                  | 0% (e:8, w:12) | 0% (e:19, w:1) / 0% (`n=13`) |
| `coordinates_decimal` (100 m, `n=15`) | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **15/15** det, **100%** dec           | 93% (e:0, w:1)                  | 0% (e:6, w:9)  | 0% (e:15, w:0) / 0% (`n=13`) |
| `coordinates_dms` (200 m, `n=15`)     | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **15/15** det, **100%** dec           | **100%** (e:0, w:0)             | 0% (e:5, w:10) | 0% (e:15, w:0) / 0% (`n=11`) |
| `h3_cell` (300 m, `n=15`)             | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **15/15** det, **100%** dec           | 0% (e:15, w:0)                  | 0% (e:15, w:0) | 0% (e:15, w:0) / 0% (`n=11`) |
| `geohash_prefixed` (300 m, `n=15`)    | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **15/15** det, **100%** dec           | 0% (e:15, w:0)                  | 0% (e:15, w:0) | 0% (e:15, w:0) / 0% (`n=13`) |
| **All 100 spatial coordinate/grid**   | **100.0%** (100/100)   | **100.0%** (100/100) | **80/100** standalone (+20 local det) | 29.0% (29/100)                  | 0.0% (0/100)   | 0.0% (0/100) / 0.0% (`n=73`) |

After `#3770` wired deterministic coordinate, H3, and geohash decoding into `mailwoman geocode` and `#3771` recovered merged local Plus Codes and compound transit/terminal egress, both Mailwoman configurations resolve **100 of 100 (100.0%)** spatial coordinate and grid inputs with zero empty or wrong responses. On the 20 natural-language `spatial_queries` (`expect_abstain: true`), both Mailwoman arms abstain on **100.0% (20/20)** with zero hallucinated coordinates, compared with 75.0% (15/20) for planet-wide Nominatim `5.3.0`, 30.0% (6/20) for Pelias, and 15.0% (3/20) for Photon. Standalone `@mailwoman/recognizer/intent` and `route` identify **100.0% (20/20)** of the structured intents.

## Operational footprint (same-host local engines and remote Nominatim disclosure)

After `#3773` removed fuzzy FTS from exact-only probes and deduplicated POI fallback scans, Mailwoman was re-timed sequentially on an idle host (zero running Podman containers).

| Engine                        | Scope                                     |                                                                       Live RAM RSS |                                                                                                                                                         On-disk size | `open-truth-297` latency (p50 / p95) | `perturbation-ablation` latency (p50 / p95) | Suites 1–4 latency (p50 / p95) | Single-stream QPS (Suites 1–4) |
| :---------------------------- | :---------------------------------------- | ---------------------------------------------------------------------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------: | -----------------------------------: | ------------------------------------------: | -----------------------------: | -----------------------------: |
| `mailwoman-12.3.0-permissive` | Global permissive (`ce2e3f5380`)          |                                                    **592 MiB** peak (492 MiB init) | 4.65 GB (`candidate-global-2026-12-06a.db`) + 479 MB weights + 9.8 GB POI/landmarks/structures + 150 GB active national registers (39.4 GB for Pelias 12c/9s subset) |                **11.5 ms / 33.5 ms** |                        **8.4 ms / 24.1 ms** |           **8.7 ms / 57.6 ms** |                      **58.40** |
| `mailwoman-12.3.0-plus-osm`   | Global permissive + OSM 2026-10-26        |                                                    **598 MiB** peak (494 MiB init) |                                          Permissive + 37.5 GB OSM (`places-osm.db` 4.5 GB, `poi-osm.db` 11 GB, `streets.db` 11 GB, `address/{de,gb,id,pk,vn}` 11 GB) |                **10.1 ms / 17.2 ms** |                        **8.1 ms / 23.5 ms** |           **8.3 ms / 51.0 ms** |                      **61.76** |
| `pelias`                      | 12 countries / 9 US states (4 containers) | **9.07 GB** (`es` 4.79 GB + `interp` 2.11 GB + `libpostal` 2.04 GB + `api` 119 MB) |                                                                                     **71 GB** (`elasticsearch` 55 GB + `whosonfirst` 12 GB + `interpolation` 3.6 GB) |                   31.9 ms / 179.9 ms |                           11.1 ms / 73.6 ms |              14.2 ms / 87.3 ms |                          31.39 |
| `photon-1.3.0`                | Full planet (1 container)                 |                                                                        **2.79 GB** |                                                                                                                                  **89 GB** (`planet-1.0-2026-08-03`) |                  117.4 ms / 616.9 ms |                          57.9 ms / 305.7 ms |             64.3 ms / 398.5 ms |                           8.27 |
| `nominatim-osmf-planet`       | Full planet (remote public OSMF `5.3.0`)  |                                     128 GB+ RAM recommended for self-hosted planet |                                                                                                                 1 TB+ disk recommended for self-hosted planet import |                       Remote WAN RTT |                              Remote WAN RTT |                 Remote WAN RTT |        Policy-capped (1 req/s) |

Across all 3,484 queries combined (Suites 1–7), Mailwoman measured `8.0 ms` p50 / `34.1 ms` p95 permissive (`52.40 QPS` on Suites 5–7) and `8.1 ms` p50 / `43.4 ms` p95 `+OSM` (`48.53 QPS` on Suites 5–7), compared with `13.8 ms` p50 / `91.7 ms` p95 for Pelias (2,795 queries) and `61.3 ms` p50 / `412.0 ms` p95 for Photon `1.3.0` (3,484 queries).

## Measured limits and open issues

- **Hintless NZ suburb defaults (`#3765`):** Eleven postcode-less, country-less New Zealand suburb lines collide with larger US or global namesakes under `countryScope: "none"`.
- **Rooftop precision on clean German and French open registers:** Pelias leads `open-truth-297` at `≤ 100 m` (`91.6%` vs `80.1%` `+OSM` and `71.4%` permissive, where permissive Mailwoman has no German rooftop register).
- **OpenStreetMap-node `geocoder-tester` lead for Photon:** On Suite 3 (`pelias-acceptance` plus `geocoder-tester`), Photon leads at 1 km (`81.7%` vs `62.7%` `+OSM` and `58.7%` permissive on the 416-row subset) where truth coordinates come directly from OpenStreetMap nodes.
- **Cross-script exonym lead for planet Nominatim:** On Suite 5's 74-row `cross-script-exonyms` stratum, planet Nominatim `5.3.0` scores `100.0%` at `≤ 25 km` versus `82.4%` for Mailwoman (up from `59.5%` `+OSM` / `74.3%` permissive prior to `#3772`).
