---
title: Seven-suite cross-geocoder benchmark for Mailwoman 12.3.0
role: record
audience: maintainer
owner: evaluation
---

# Seven-suite cross-geocoder benchmark for Mailwoman 12.3.0 (2026-12-06)

This record documents a live, reproducible seven-suite benchmark (3,484 queries) comparing five local geocoding stacks on the same host with identical bare, hintless inputs (`countryScope: "none"`, top-1 result). Every Podman competitor stack ran in isolation, with one stack running at a time and stopped before the next started.

All panels, frozen engine answers, operational receipts, machine-readable summaries, and the zero-network offline scorer live under `docs/static/benchmarks/v12.3.0/`. Run `node docs/static/benchmarks/v12.3.0/score-benchmarks.mjs` from the repository root to recompute every figure offline.

## Methodology, versions, and footprint scope

| Engine                        | Version and data vintage                                                                                                                                                                                   | Footprint scope                                                                                                                                                                          | Input mode                          |
| :---------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| `mailwoman-12.3.0-permissive` | `mailwoman@12.3.0` (model `12.2.0` / `v9.3.0-bytestem-global-v093-s42`, commit `442b70188b` matching `origin/main` `4aa62cee76`), `MAILWOMAN_REFUSE_OBLIGATIONS=share-alike`, zero OpenStreetMap databases | Global permissive registers (`candidate-global-2026-12-06a.db` plus national registers, Overture, BAN, NSUL, UPRN, and US NAD)                                                           | `countryScope: "none"`              |
| `mailwoman-12.3.0-plus-osm`   | Same `mailwoman@12.3.0` build plus the 2026-10-26 OpenStreetMap planet overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`)                                              | Global permissive registers plus 2026-10-26 OpenStreetMap layers                                                                                                                         | `countryScope: "none"`              |
| `pelias`                      | Local four-container Podman stack (`pelias_elasticsearch`, `pelias_libpostal`, `pelias_api`, and `pelias_interpolation` image SHA `12ed7d63e84d`)                                                          | **12 countries and 9 US states only** (`AU, AT, BE, CH, CZ, DE, DK, FR, GB, NL, NZ` and US `CA, DC, IA, IL, MI, MT, SD, TN, VT`)                                                         | `/v1/search?text=…&size=1`          |
| `photon-1.3.0`                | Local Podman container `mailwoman-photon-benchmark`, Photon `1.3.0` (`git_commit: 523a59b4`, `import_date: 2026-08-01T23:00:21Z`, planet `2026-08-03`)                                                     | Full planet (OpenStreetMap)                                                                                                                                                              | `/api?q=…&limit=1`                  |
| `nominatim-4.5-nz`            | Local Podman container `nominatim` (Nominatim `4.5`, PostgreSQL)                                                                                                                                           | **New Zealand (`NZ`) only** (verified live: `"Wellington"`, `"Auckland"`, and `"53 Vivian Street, Te Aro"` resolved in NZ, while `"Berlin, Germany"` and `"Seattle, WA"` returned empty) | `/search?q=…&format=jsonv2&limit=1` |

Strict footprint rules apply in every table below. Pelias is scored only inside its 12-country and 9-US-state index. Nominatim is scored only on New Zealand rows and abstention rows.

### Panels in the archive (3,484 queries)

All seven panels share one JSONL schema (`id`, `suite`, `stratum`, `country`, `state?`, `input`, `base_id`, `perturbation`, `truth_lat`, `truth_lon`, `tolerance_m`, `expect_abstain`, `source`, `license`, `in_pelias_footprint`, `in_nominatim_nz_footprint`):

1. `docs/static/benchmarks/v12.3.0/open-truth-297.panel.jsonl`: 297 canonical open-register rooftop rows (all 297 inside Pelias's index, 57 in NZ).
2. `docs/static/benchmarks/v12.3.0/perturbation-ablation.panel.jsonl`: 1,734 rows (300 held-out rooftop bases times up to 6 paired variants, all inside Pelias's index, including 286 NZ rows across 57 bases).
3. `docs/static/benchmarks/v12.3.0/pelias-acceptance.panel.jsonl`: 500 third-party MIT-licensed bare-text rows with expected coordinates (all 13 unique search cases from `pelias/acceptance-tests` plus 487 seeded cases from `geocoders/geocoder-tester`, with 416 inside Pelias's index, 84 outside, and 27 in NZ).
4. `docs/static/benchmarks/v12.3.0/abstention-precision.panel.jsonl`: 90 non-address queries (`expect_abstain: true` for all engines) across bare category or POI terms, ambiguous multilingual exit or transit terms, unanchored unit fragments, and gibberish.
5. `docs/static/benchmarks/v12.3.0/multilingual-scripts.panel.jsonl`: 314 rows across 9 strata and 10 script categories (54 inside Pelias's index).
6. `docs/static/benchmarks/v12.3.0/worldwide-coverage.panel.jsonl`: 429 rows across 108 countries and all 6 inhabited continents, combining GeoNames populated places, Wikidata landmarks, and held-out or gauntlet street and rooftop rows, with zero overlap against Suites 1 through 5.
7. `docs/static/benchmarks/v12.3.0/esoteric-spatial-inputs.panel.jsonl`: 120 rows across global Plus Codes, local Plus Codes, decimal coordinates, DMS coordinates, H3 cells, prefixed geohashes, and natural-language spatial queries (93 inside Pelias's index and 28 inside Nominatim's NZ scope).

## Suite 1: `open-truth-297` (297 canonical rooftop addresses)

Live December 2026 runs of Pelias and Photon `1.3.0` reproduce the published August 2026 frozen results in `docs/static/benchmarks/open-truth-results.jsonl` to the tenth of a percentage point across every distance threshold, confirming harness parity.

| Engine                                     |           `≤ 100 m` |            `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` | Empty | Median error | p90 error |
| :----------------------------------------- | ------------------: | ------------------: | ------------------: | ------------------: | ----: | -----------: | --------: |
| `mailwoman-12.3.0-permissive`              |     71.4% (212/297) |     82.2% (244/297) | **94.9%** (282/297) | **96.3%** (286/297) |  0.0% |          2 m |   2.90 km |
| `mailwoman-12.3.0-plus-osm`                |     80.1% (238/297) |     91.2% (271/297) | **94.9%** (282/297) |     96.0% (285/297) |  0.0% |          2 m |     806 m |
| `pelias` (live Dec 2026)                   | **91.6%** (272/297) | **91.9%** (273/297) |     92.6% (275/297) |     94.6% (281/297) |  0.0% |          0 m |      13 m |
| `photon-1.3.0` (live Dec 2026)             |     71.4% (212/297) |     85.9% (255/297) |     91.9% (273/297) |     92.9% (276/297) |  6.7% |          5 m |     668 m |
| `mailwoman` (Aug 2026 frozen, model 9.1.0) |     76.4% (227/297) |     86.9% (258/297) |     96.3% (286/297) |     99.3% (295/297) |  0.3% |          2 m |   1.28 km |
| `pelias` (Aug 2026 frozen)                 |     91.6% (272/297) |     91.9% (273/297) |     92.6% (275/297) |     94.6% (281/297) |  0.0% |          0 m |      13 m |
| `photon` (Aug 2026 frozen)                 |     71.4% (212/297) |     85.9% (255/297) |     91.9% (273/297) |     92.9% (276/297) |  6.7% |          5 m |     668 m |

### Per-country breakdown on `open-truth-297` (`≤ 100 m` / `≤ 1 km`)

| Country |   n | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` |          `pelias` |      `photon-1.3.0` |
| :------ | --: | ---------------------: | -------------------: | ----------------: | ------------------: |
| `AT`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |          88% / 100% |
| `AU`    |  56 |          91% / **98%** |    **95%** / **98%** |     **95%** / 96% |           54% / 84% |
| `BE`    |   7 |              71% / 86% |           71% / 100% |       100% / 100% |         100% / 100% |
| `CH`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |           75% / 88% |
| `CZ`    |   8 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |
| `DE`    |  49 |               0% / 31% |            51% / 88% |         92% / 92% |   **96%** / **98%** |
| `DK`    |   7 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |
| `FR`    |  45 |              64% / 87% |            64% / 84% | **93%** / **93%** |           38% / 56% |
| `NL`    |   7 |            100% / 100% |          100% / 100% |       100% / 100% |         100% / 100% |
| `NZ`    |  57 |              81% / 81% |            81% / 81% |         75% / 75% | **100%** / **100%** |
| `US`    |  45 |         96% / **100%** |            93% / 98% |     **98%** / 98% |           42% / 76% |

### `open-truth-297` New Zealand subset (n=57, including Nominatim 4.5 NZ)

| Engine                        |          `≤ 100 m` |           `≤ 1 km` |           `≤ 5 km` | Empty | Median error |
| :---------------------------- | -----------------: | -----------------: | -----------------: | ----: | -----------: |
| `mailwoman-12.3.0-permissive` |      80.7% (46/57) |      80.7% (46/57) |      80.7% (46/57) |  0.0% |          0 m |
| `mailwoman-12.3.0-plus-osm`   |      80.7% (46/57) |      80.7% (46/57) |      80.7% (46/57) |  0.0% |          0 m |
| `pelias`                      |      75.4% (43/57) |      75.4% (43/57) |      75.4% (43/57) |  0.0% |          0 m |
| `photon-1.3.0`                | **100.0%** (57/57) | **100.0%** (57/57) | **100.0%** (57/57) |  0.0% |          0 m |
| `nominatim-4.5-nz`            | **100.0%** (57/57) | **100.0%** (57/57) | **100.0%** (57/57) |  0.0% |          0 m |

Observed causes behind the Suite 1 gaps:

- **Germany (`DE`, n=49):** Permissive-only Mailwoman has no German rooftop address register and falls back to postcode centroids (0% at 100 m, 31% at 1 km). The `+OSM` configuration adds the 2026-10-26 OSM address layer for Germany and lifts Mailwoman to 51% at 100 m and 88% at 1 km (+57 pp at 1 km).
- **New Zealand (`NZ`, n=57, issue `#3765`):** All 11 Mailwoman misses (and 14 Pelias misses) are postcode-less, country-less suburb lines whose locality names collide with larger US or global cities under hintless `countryScope: "none"` (for example `"13 Worcester Street, Hampden"`, `"30 Mary McLean Place, Hillsborough"`, `"69 Miramar North Road, Miramar"`, and `"68 Maryhill Terrace, Maryhill"`). Nominatim scores 100.0% here in part because its database holds only New Zealand and cannot misroute to US cities.
- **US, AU, and EU open-register countries:** On `US` (100% at 1 km permissive, 98% `+OSM`), `AU` (98% both), and `AT/CH/CZ/DK/NL` (100% both), Mailwoman matches or exceeds Pelias and outperforms Photon by 14 to 24 percentage points at 1 km.

## Suite 2: `perturbation-ablation` (300 held-out bases, 1,734 queries)

All 300 base addresses lie strictly inside Pelias's 12-country and 9-US-state index (`US: 100`, `FR: 60`, `NZ: 57`, `CZ: 30`, `AU: 12`, `DE: 12`, `GB: 11`, `CH: 4`, `DK: 4`, `NL: 4`, `AT: 3`, `BE: 3`). Percentage-point drops and 95% confidence intervals use 1,000 paired bootstrap resamples over matched `base_id` rows (seed `20261206`).

### Paired perturbation retention at `≤ 1 km` (shared 12-country / 9-US-state footprint)

| Perturbation (matched pairs `n`) | `mw-12.3.0-permissive`                    | `mw-12.3.0-plus-osm`                      | `pelias`                                  | `photon-1.3.0`                             |
| :------------------------------- | :---------------------------------------- | :---------------------------------------- | :---------------------------------------- | :----------------------------------------- |
| `canonical` (n=300)              | 87.7% (+0.0 pp)                           | **92.3%** (+0.0 pp)                       | **92.3%** (+0.0 pp)                       | 85.0% (+0.0 pp)                            |
| `plus_unknown_venue` (n=300)     | 87.3% (**-0.3 pp**, [-1.0, 0.0])          | **92.0%** (**-0.3 pp**, [-1.0, 0.0])      | 84.3% (-8.0 pp, [-12.7, -3.3])            | 3.0% (-82.0 pp, [-86.0, -77.7])            |
| `plus_secondary_unit` (n=300)    | 87.0% (**-0.7 pp**, [-1.7, 0.0])          | **91.7%** (**-0.7 pp**, [-1.7, 0.0])      | 83.7% (-8.7 pp, [-12.3, -5.3])            | 43.0% (-42.0 pp, [-47.7, -36.0])           |
| `no_commas_abbreviated` (n=300)  | 87.0% (**-0.7 pp**, [-1.7, 0.0])          | **90.3%** (-2.0 pp, [-3.7, -0.7])         | 90.0% (-2.3 pp, [-4.0, -1.0])             | 81.3% (-3.7 pp, [-5.7, -1.7])              |
| `drop_postcode` (n=244)          | 75.4% (-13.9 pp, [-18.0, -9.8])           | **86.1%** (-9.0 pp, [-12.7, -5.7])        | 67.6% (-28.7 pp, [-34.4, -23.0])          | 81.1% (-0.4 pp, [-4.1, +3.3])              |
| `drop_house_number` (n=290)      | **80.0%** (-7.9 pp, [-11.7, -4.1])        | 75.9% (-16.6 pp, [-21.0, -12.4])          | 35.9% (-56.9 pp, [-62.8, -50.7])          | **80.0%** (-5.9 pp, [-10.0, -2.1])         |
| **All 1,734 rows combined**      | **84.2%** (`≤ 100 m`: 69.9%, empty: 0.7%) | **86.5%** (`≤ 100 m`: 72.5%, empty: 0.7%) | **76.1%** (`≤ 100 m`: 71.0%, empty: 0.6%) | **61.8%** (`≤ 100 m`: 45.6%, empty: 30.6%) |

### Paired perturbation retention at `≤ 100 m` (shared 12-country / 9-US-state footprint)

| Perturbation (n)              | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` |            `pelias` |       `photon-1.3.0` |
| :---------------------------- | ---------------------: | -------------------: | ------------------: | -------------------: |
| `canonical` (300)             |                  80.7% |                84.3% |           **92.0%** |                69.7% |
| `plus_unknown_venue` (300)    |        80.3% (-0.3 pp) |  **84.0%** (-0.3 pp) |    82.0% (-10.0 pp) |      3.0% (-66.7 pp) |
| `plus_secondary_unit` (300)   |        80.3% (-0.3 pp) |  **84.0%** (-0.3 pp) |    80.7% (-11.3 pp) |     37.7% (-32.0 pp) |
| `no_commas_abbreviated` (300) |        78.0% (-2.7 pp) |      80.7% (-3.7 pp) | **89.7%** (-2.3 pp) |      65.0% (-4.7 pp) |
| `drop_postcode` (244)         |       69.7% (-11.1 pp) |  **75.8%** (-9.4 pp) |    66.0% (-29.9 pp) |      63.1% (+0.4 pp) |
| `drop_house_number` (290)     |       36.2% (-45.2 pp) |     36.2% (-49.0 pp) |    14.5% (-77.9 pp) | **38.6%** (-32.4 pp) |

### Paired perturbation retention on the New Zealand subset (57 bases, 286 rows, `≤ 1 km`)

| Perturbation (n=57)     |        `mw-permissive` |          `mw-plus-osm` |             `pelias` |       `photon-1.3.0` |   `nominatim-4.5-nz` |
| :---------------------- | ---------------------: | ---------------------: | -------------------: | -------------------: | -------------------: |
| `canonical`             |        80.7% (+0.0 pp) |        80.7% (+0.0 pp) |      75.4% (+0.0 pp) | **100.0%** (+0.0 pp) | **100.0%** (+0.0 pp) |
| `plus_unknown_venue`    | **80.7%** (**0.0 pp**) | **80.7%** (**0.0 pp**) | **87.7%** (+12.3 pp) |      3.5% (-96.5 pp) | **0.0%** (-100.0 pp) |
| `plus_secondary_unit`   | **80.7%** (**0.0 pp**) | **80.7%** (**0.0 pp**) |     47.4% (-28.1 pp) |     40.4% (-59.6 pp) | **0.0%** (-100.0 pp) |
| `no_commas_abbreviated` |        78.9% (-1.8 pp) |        78.9% (-1.8 pp) |       75.4% (0.0 pp) |      94.7% (-5.3 pp) |  **100.0%** (0.0 pp) |
| `drop_house_number`     |        75.4% (-5.3 pp) |        73.7% (-7.0 pp) |     38.6% (-36.8 pp) | **84.2%** (-15.8 pp) |     80.7% (-19.3 pp) |

### Concrete Suite 2 failure examples

| Perturbation            | Input                                                                     | `mw-12.3.0-permissive` | `pelias`                                               | `photon-1.3.0` |
| :---------------------- | :------------------------------------------------------------------------ | :--------------------- | :----------------------------------------------------- | :------------- |
| `plus_unknown_venue`    | `Silverleaf Physical Therapy, 48 Stone Creek Drive, Lemont Twp, IL 60439` | **1 m** (rooftop)      | 190.2 km (`Illinois, USA`)                             | `EMPTY`        |
| `plus_secondary_unit`   | `Lhota, Apt 3B, 27301, U Splavu 212`                                      | **0 m** (rooftop)      | 7,799.6 km (`3 Hillview Apt Drive, McKenzie, TN, USA`) | `EMPTY`        |
| `no_commas_abbreviated` | `lhota 27301 u splavu 212`                                                | **0 m** (rooftop)      | `EMPTY`                                                | `EMPTY`        |

Mailwoman's neural sequence labeler isolates unindexed leading venues and secondary units (`Suite 402`, `Apt 3B`, `Unit 12`) as distinct spans before gazetteer and address-point lookup, losing under 0.7 percentage points at `≤ 1 km`. Photon collapses by -82.0 pp on unknown venues and -42.0 pp on secondary units. Nominatim collapses to 0.0% (-100.0 pp) on both variants on New Zealand.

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

### Suite 3 New Zealand subset (n=27: 2 `pelias/acceptance-tests` plus 25 NZ airports)

| Engine                        | `≤ 100 m` |          `≤ 1 km` |  `≤ 5 km` | Empty |
| :---------------------------- | --------: | ----------------: | --------: | ----: |
| `mailwoman-12.3.0-permissive` | **55.6%** |     70.4% (19/27) |     70.4% | 29.6% |
| `mailwoman-12.3.0-plus-osm`   | **55.6%** | **88.9%** (24/27) |     88.9% | 11.1% |
| `pelias`                      |      0.0% |     63.0% (17/27) |     70.4% |  0.0% |
| `photon-1.3.0`                |     18.5% | **88.9%** (24/27) | **92.6%** |  3.7% |
| `nominatim-4.5-nz`            |     14.8% |     85.2% (23/27) |     85.2% | 14.8% |

On the 416-row Pelias footprint, `mailwoman-12.3.0-plus-osm` leads Pelias by +14.9 percentage points (`62.7%` vs `47.8%` at 1 km). Photon leads Suite 3 overall (`81.7%` at 1 km on the 416-row subset) because `geocoder-tester` truth coordinates come largely from OpenStreetMap nodes: on `gt-us-city-pelias9`, Who's On First polygon centroids used by both Mailwoman and Pelias sit 4 to 5 km from OpenStreetMap downtown nodes, so both score `5.0%` at `≤ 1 km` even though Mailwoman reaches `100.0%` at `≤ 25 km`. Photon also leads on OpenStreetMap-sourced French tourist POIs (`gt-fr-poi`, 71.4% vs 16.3%) and small German villages (`gt-de-place`, 81.8% vs 55.5%).

## Suite 4: `abstention-precision` (90 non-address queries, `expect_abstain: true`)

Higher abstention accuracy means fewer hallucinated coordinates on non-address text.

| Engine                        |    Overall (n=90) | `bare-category-poi` (30) | `ambiguous-exit-transit` (20) | `unanchored-unit-fragment` (20) | `gibberish-noise` (20) |
| :---------------------------- | ----------------: | -----------------------: | ----------------------------: | ------------------------------: | ---------------------: |
| `mailwoman-12.3.0-permissive` | **67.8%** (61/90) |        **90.0%** (27/30) |             **65.0%** (13/20) |               **55.0%** (11/20) |          50.0% (10/20) |
| `mailwoman-12.3.0-plus-osm`   |     63.3% (57/90) |            86.7% (26/30) |                 60.0% (12/20) |                    45.0% (9/20) |          50.0% (10/20) |
| `nominatim-4.5-nz`            |     42.2% (38/90) |             10.0% (3/30) |                  40.0% (8/20) |                    45.0% (9/20) |      **90.0%** (18/20) |
| `pelias`                      |     13.3% (12/90) |              0.0% (0/30) |                   5.0% (1/20) |                     5.0% (1/20) |          50.0% (10/20) |
| `photon-1.3.0`                |       5.6% (5/90) |              0.0% (0/30) |                   0.0% (0/20) |                     0.0% (0/20) |           25.0% (5/20) |

Observed hallucinations include Pelias resolving `"coffee shop"` to `Coffee Shop, Scotland, United Kingdom` (78 of 90 hallucinated, 0 of 30 bare categories abstained), Photon resolving `"coffee shop"` to `Coffee Shop La Tienda de los Mecatos, Quindío, Colombia` (85 of 90 hallucinated, 0 of 30 bare categories abstained), and Nominatim NZ resolving `"coffee shop"` to `Kōhīya Coffee Shop, Auckland, NZ` (52 of 90 hallucinated). Mailwoman abstains on 27 of 30 bare categories in permissive mode. Its remaining misses come from homonymous settlements in Who's On First (such as `"pizza"` matching `Pizza, NG`), numeric tokens matching global postcodes (`"asdfghjkl 99999"` matching `99999` in Finland), and four additional venue hits when `poi-osm.db` is mounted.

## Suite 5: `multilingual-scripts` (314 rows across 9 strata and 10 script categories)

| Engine                        | Scope                     |           `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` |    Empty | Median error |    p90 error |  Latency (p50 / p95) |
| :---------------------------- | :------------------------ | -----------------: | ------------------: | ------------------: | -------: | -----------: | -----------: | -------------------: |
| `mailwoman-12.3.0-permissive` | Global (`n=314`)          | **30.9%** (97/314) | **74.5%** (234/314) | **91.1%** (286/314) | **1.0%** |  **1.95 km** | **15.00 km** | **7.2 ms / 23.6 ms** |
| `mailwoman-12.3.0-plus-osm`   | Global (`n=314`)          |     29.9% (94/314) |     71.3% (224/314) |     87.6% (275/314) | **1.0%** |      2.07 km |  1,017.38 km |     7.4 ms / 24.6 ms |
| `photon-1.3.0`                | Global (`n=314`)          |     30.3% (95/314) |     51.6% (162/314) |     60.5% (190/314) |     4.5% |      3.15 km |  8,011.60 km |   21.4 ms / 313.6 ms |
| `mailwoman-12.3.0-permissive` | Pelias footprint (`n=54`) |  **22.2%** (12/54) |   **66.7%** (36/54) |   **75.9%** (41/54) | **1.9%** |  **2.15 km** |            — |                    — |
| `mailwoman-12.3.0-plus-osm`   | Pelias footprint (`n=54`) |       16.7% (9/54) |       51.9% (28/54) |       61.1% (33/54) | **1.9%** |      3.67 km |            — |                    — |
| `photon-1.3.0`                | Pelias footprint (`n=54`) |        5.6% (3/54) |         9.3% (5/54) |         9.3% (5/54) |     7.4% |  7,638.76 km |            — |                    — |
| `pelias`                      | Pelias footprint (`n=54`) |        0.0% (0/54) |         0.0% (0/54) |         5.6% (3/54) |    85.2% |    234.90 km |            — |   10.4 ms / 101.6 ms |

Permissive Mailwoman leads full-planet Photon by +30.6 percentage points at `≤ 25 km` (`91.1%` vs `60.5%`) and +22.9 percentage points at `≤ 5 km` (`74.5%` vs `51.6%`), leading on 9 of 10 script categories (Photon leads only on Thai, `100.0%` vs `91.7%` at `≤ 25 km`).

The `mailwoman-12.3.0-plus-osm` arm regresses `cross-script-exonyms` by -14.8 percentage points (`74.3%` down to `59.5%` at `≤ 25 km`, 11 regressions and zero gains) when `poi-osm.db` is mounted, because exact-name OpenStreetMap venues in other countries outrank major Who's On First city exonyms (for example `"ミュンヘン"` resolving to `ミュンヘン, JP` at 9,270.6 km instead of Munich at 2.82 km, and `"ロンドン"` resolving to `ロンドン, JP` at 9,438.7 km instead of London at 2.11 km).

## Suite 6: `worldwide-coverage` (429 rows across 108 countries and 6 continents)

| Engine                        |            `≤ 1 km` |            `≤ 5 km` |           `≤ 25 km` |    Empty | Median error |   p90 error | Countries covered (`≤ 25 km`) |  Latency (p50 / p95) |
| :---------------------------- | ------------------: | ------------------: | ------------------: | -------: | -----------: | ----------: | ----------------------------: | -------------------: |
| `mailwoman-12.3.0-permissive` |     50.6% (217/429) | **86.9%** (373/429) | **97.2%** (417/429) | **0.0%** |    **939 m** | **6.60 km** |          **108 / 108** (100%) | **7.3 ms / 84.8 ms** |
| `mailwoman-12.3.0-plus-osm`   |     50.6% (217/429) | **86.9%** (373/429) | **97.2%** (417/429) | **0.0%** |    **939 m** | **6.60 km** |          **108 / 108** (100%) |    9.3 ms / 130.3 ms |
| `photon-1.3.0`                | **51.5%** (221/429) |     80.2% (344/429) |     89.5% (384/429) |     1.9% |        944 m |    20.85 km |          **108 / 108** (100%) |   72.0 ms / 421.0 ms |

Permissive Mailwoman leads full-planet Photon on every inhabited continent at `≤ 5 km` and `≤ 25 km`, with the widest margins in South America (`97.9%` vs `83.3%`, +14.6 pp) and Asia (`97.1%` vs `84.6%`, +12.5 pp). Both Mailwoman arms produce identical hit rates on Suite 6, showing that permissive databases drive its global coverage without OpenStreetMap.

## Suite 7: `esoteric-spatial-inputs` (120 rows across 7 strata)

Each cell reports `within_tolerance% (e: empty, w: wrong_hit)`.

| Stratum (tolerance, `n`)              | `mw-12.3.0-permissive` | `mw-12.3.0-plus-osm` | `@mailwoman/recognizer` (standalone) | `photon-1.3.0` | `pelias` (all / footprint)   | `nominatim-4.5-nz` (NZ `n=3`) |
| :------------------------------------ | :--------------------- | :------------------- | :----------------------------------- | :------------- | :--------------------------- | :---------------------------- |
| `plus_code_global` (100 m, `n=20`)    | **100%** (e:0, w:0)    | **100%** (e:0, w:0)  | **20/20** det, **100%** dec          | 0% (e:20, w:0) | 0% (e:20, w:0) / 0% (`n=13`) | 0% (e:3, w:0)                 |
| `plus_code_local` (200 m, `n=20`)     | **75%** (e:0, w:5)     | **75%** (e:0, w:5)   | **20/20** det (needs ref)            | 0% (e:8, w:12) | 0% (e:19, w:1) / 0% (`n=13`) | 0% (e:3, w:0)                 |
| `coordinates_decimal` (100 m, `n=15`) | 0% (e:9, w:6)          | 0% (e:9, w:6)        | **15/15** det, **100%** dec          | 0% (e:6, w:9)  | 0% (e:15, w:0) / 0% (`n=13`) | **100%** (e:0, w:0, 3/3 NZ)   |
| `coordinates_dms` (200 m, `n=15`)     | 0% (e:15, w:0)         | 0% (e:14, w:1)       | **15/15** det, **100%** dec          | 0% (e:5, w:10) | 0% (e:15, w:0) / 0% (`n=11`) | **100%** (e:0, w:0, 3/3 NZ)   |
| `h3_cell` (300 m, `n=15`)             | 0% (e:14, w:1)         | 0% (e:14, w:1)       | **15/15** det, **100%** dec          | 0% (e:15, w:0) | 0% (e:15, w:0) / 0% (`n=11`) | 0% (e:3, w:0)                 |
| `geohash_prefixed` (300 m, `n=15`)    | 0% (e:15, w:0)         | 0% (e:15, w:0)       | **15/15** det, **100%** dec          | 0% (e:15, w:0) | 0% (e:15, w:0) / 0% (`n=13`) | 0% (e:3, w:0)                 |

On the 20 natural-language `spatial_queries` (`expect_abstain: true`), both Mailwoman arms abstain on **100.0% (20/20)** with zero hallucinated coordinates, compared with 80.0% (8/10 NZ/unanchored) for Nominatim NZ, 30.0% (6/20) for Pelias, and 15.0% (3/20) for Photon. Standalone `@mailwoman/recognizer/intent` and `route` identify **90.0% (18/20)** of the structured intents (`venue_search` 13/13, `feasibility` 2/2, `activity` 1/1, `route_exit` 2/4).

Issue `#996` tracks wiring `@mailwoman/recognizer`'s coordinate, H3, and geohash decoders (60/60 standalone) into `mailwoman geocode`, which currently wires only Plus Codes and lets 4-to-5-digit substrings inside decimal coordinates and H3 cells trigger false postcode matches and fallback scans.

## Operational footprint (same host)

| Engine                        | Scope                                     |                                                                       Live RAM RSS |                                                                                                                                                         On-disk size | `open-truth-297` latency (p50 / p95) | `perturbation-ablation` latency (p50 / p95) | Overall latency (p50 / p95) | Single-stream QPS |
| :---------------------------- | :---------------------------------------- | ---------------------------------------------------------------------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------: | -----------------------------------: | ------------------------------------------: | --------------------------: | ----------------: |
| `mailwoman-12.3.0-permissive` | Global permissive                         |                                                    **580 MiB** peak (500 MiB init) | 4.65 GB (`candidate-global-2026-12-06a.db`) + 479 MB weights + 9.8 GB POI/landmarks/structures + 150 GB active national registers (39.4 GB for Pelias 12c/9s subset) |                **11.6 ms / 38.9 ms** |                       **8.5 ms** / 232.8 ms |       **8.9 ms** / 680.3 ms |              8.66 |
| `mailwoman-12.3.0-plus-osm`   | Global permissive + OSM 2026-10-26        |                                                    **579 MiB** peak (497 MiB init) |                                          Permissive + 37.5 GB OSM (`places-osm.db` 4.5 GB, `poi-osm.db` 11 GB, `streets.db` 11 GB, `address/{de,gb,id,pk,vn}` 11 GB) |                 **9.3 ms / 17.3 ms** |                        **8.4 ms / 97.8 ms** |       **8.6 ms** / 622.2 ms |              9.55 |
| `pelias`                      | 12 countries / 9 US states (4 containers) | **9.07 GB** (`es` 4.79 GB + `interp` 2.11 GB + `libpostal` 2.04 GB + `api` 119 MB) |                                                                                     **71 GB** (`elasticsearch` 55 GB + `whosonfirst` 12 GB + `interpolation` 3.6 GB) |                   31.9 ms / 179.9 ms |                           11.1 ms / 73.6 ms |           14.2 ms / 87.3 ms |             31.39 |
| `photon-1.3.0`                | Full planet (1 container)                 |                                                                        **2.79 GB** |                                                                                                                                  **89 GB** (`planet-1.0-2026-08-03`) |                  117.4 ms / 616.9 ms |                          57.9 ms / 305.7 ms |          64.3 ms / 398.5 ms |              8.27 |
| `nominatim-4.5-nz`            | NZ only (1 container)                     |                                                              **262 MiB** (NZ only) |                                                                                                                                                  **29 GB** (NZ only) |                    31.0 ms / 94.7 ms |                           15.0 ms / 49.4 ms |           15.8 ms / 57.7 ms |             44.45 |

## Measured limits and tracked issues

- **Fallback FTS tail latency (`#3764`):** Mailwoman's p50 stays under 9 ms across all suites (`8.6–8.9 ms`), while overall p95 climbs to `622–680 ms` on unresolvable POI, airport, and abstention inputs because fallback queries run full-table or FTS scans against `poi.db` and `poi-osm.db` (`pelias-acceptance` p95 `1,677–1,731 ms`, `abstention-precision` p95 `1,104–1,374 ms`).
- **Hintless NZ suburb defaults (`#3765`):** Eleven postcode-less, country-less New Zealand suburb lines collide with larger US or global namesakes under `countryScope: "none"`.
- **Unwired coordinate, H3, and geohash recognizers (`#996`):** `@mailwoman/recognizer` decodes 60/60 decimal, DMS, H3, and prefixed geohash inputs in under 0.1 ms, whereas `mailwoman geocode` wires only Plus Codes (`20/20` global, `15/20` local).
- **`+OSM` cross-script exonym venue overrides:** The `mailwoman-12.3.0-plus-osm` configuration regresses `cross-script-exonyms` from `74.3%` to `59.5%` at `≤ 25 km` when exact-name POIs in another country outrank major Who's On First city exonyms.
- **OpenStreetMap-node `geocoder-tester` lead for Photon:** On Suite 3 (`pelias-acceptance` plus `geocoder-tester`), Photon leads at 1 km (`81.7%` vs `62.7%` `+OSM` and `58.7%` permissive on the 416-row subset) where truth coordinates come directly from OpenStreetMap nodes.
