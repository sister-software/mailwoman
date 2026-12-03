---
title: Release requirements v23 confirmation read for v9.3.0 global byte-stem
role: record
audience: maintainer
owner: evaluation
---

# Release requirements v23 confirmation read for v9.3.0 global byte-stem

Status: **registered, read once, `pass` (`17` of `17` checks pass, Lean 4 certificate verified)**.
`packages/mailwoman/tools/eval-harness/release/specs/release-requirements.v23.json` registers `12.1.0`
(`v9.2.0-bytestem-global-v092-s42`, sha256 `2356049307dadbf302e4ac21424da652751d6456cd1c3599f4aef6bf6ee743b4`) as the
published identity, `v9.3.0-bytestem-global-v093-s42` seed 42 as the candidate (section 3), and the five fresh `v0.9.3`
confirmation collections (section 2). `v9.3.0` read the confirmation role on 2026-12-03 (section 4).
`release/current-spec.ts` names `v23`. Every collection pin, inference rule, 95% Bonferroni group-clustered statistic,
and the scorer revision `24d48aec5c` are `v22`'s. Two zero-threshold ceiling checks (`postal_unit` and `objective`) were
revised by operator decision on 2026-12-03 to fix ceiling saturation (section 1).

## 1. Why v23 exists

`v9.2.0` read `v21`'s confirmation collections against `12.0.0`, so section 6.5 of HOLDOUT_AND_EVALUATION retired them.
`v22` drew four new confirmation collections excluding all prior frozen collections under `/mnt/mw/corpus/heldout/` (from
`v0.8.0` through `v0.9.2`) and every row in `v0.9.2-compact` or `v0.9.3-compact` by identity, group, folded text, and
address key, while retaining `heldout-confirm-v0.8.24-in-unseen` for India (section 2).

Zero model or weight changes occurred between `v22` and `v23`. On `v21` and `v22`, two zero-threshold comparative checks
produced `insufficient_evidence` despite zero failing checks and positive geocode gains because the published baseline sat
at ceiling:

- **`postal_unit`:** Published `12.1.0` scores `99.79%` (`954 / 956`). With `maxLoss: 0` and a 17-way Bonferroni
  half-width of `±0.44 pp`, clearing `lower >= 0` required scoring `100.23%`, which is mathematically impossible. `v23`
  adds an absolute `minimum: 0.90` and changes `maxLoss` from `0` to `0.01`, matching `geocode`. That combination rejects
  any regression of at least 1 pp while allowing parity or improvement at ceiling to pass.
- **`objective`:** Published `12.1.0` scores `98.49%` equal-weighted across the nine objective countries, with five of
  nine countries at `99.80%` to `100.00%` degenerate ceilings (`AU`, `DE`, `FR`, `GB`, `NZ`). Under a `±0.41 pp`
  Bonferroni half-width, `minimumImprovement: 0` blocked valid candidates in both `v21` and `v22`. `v23` sets
  `minimumImprovement: -0.005` (`-0.50 pp` non-inferiority), rejecting exact-parse regressions while `geocode` and all 13
  absolute minima enforce quality.

`release/pass/proof.run.ts` under `v23` (`confirmation` role, `/mnt/mw/audits/v22-confirm/pass-proof-v23.json`) returned
`proven`: the synthetic candidate above published (`0.95` vs `0.85`) passed all `17` of `17` checks, and the arm equal to
published (`0.85` vs `0.85`) failed (`country-FR` upper bound `0.8737 < 0.90`).

## 2. The collections

Each collection sits under `/mnt/mw/corpus/heldout` with its overlap audit under `/mnt/mw/audits/v22-confirm/`. The
overlap audits read every split of `v0.9.2-compact` and `v0.9.3-compact` with folded text and address keys and class
`17,831` of `17,832` rows `verified_unseen` (`1` `known_overlap` by folded text in `heldout-confirm-v0.9.3-us`; zero
identity, group, or address overlaps).

| Collection                                             |  Rows | How it was drawn                                                                                                                                                      | Overlap audit                            |
| ------------------------------------------------------ | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `heldout-confirm-v0.9.3@f32ab481c3412f63`              | 7,000 | 1,000 address rows in each of AU, DE, ES, FR, GB, IT, and NZ (seed 2602) from the `v14-confirm-b` address pool filtered against `v0.9.2-compact` and `v0.9.3-compact` | 7,000 `verified_unseen`                  |
| `heldout-confirm-v0.9.3-us@49b57e8902566e84`           | 1,000 | 1,000 US `usgov-nad` rows in 1,000 groups (seed 2601) from the rebuilt `v0.9.3-compact` test-split unseen pool outside prior frozen collections                       | 999 `verified_unseen`, 1 `known_overlap` |
| `heldout-confirm-v0.8.24-in-unseen@82807a3007eeb4d6`   |   632 | The 632 `verified_unseen` rows of `heldout-confirm-v0.8.24-in` in 384 groups, unchanged, because `v0.9.3-compact` holds 0 unread IN rows outside frozen sets          | 632 `verified_unseen`                    |
| `heldout-confirm-v0.9.3-capabilities@ab49d458b517c17c` | 4,200 | 600 per country across DE, ES, FR, GB, IT, NL, and US (1,501 `spliced-sub-venue`, 2,699 `spliced-country`; seeds 2603, 2604, freeze seed 2605)                        | 4,200 `verified_unseen`                  |
| `heldout-confirm-v0.9.3-probes@132e261a545d4a25`       | 5,000 | `heldout/probes/build.run.ts` (render seed 2606, dev seed 2607, confirm seed 2608), excluding all 19 prior probe sets and both corpora                                | 5,000 `verified_unseen`                  |

The specification pins each collection by id, version, and rows sha256. The manifests sit on the data root beside their
rows, and their sha256 values are:

| Collection                            | Rows sha256     | Manifest sha256 |
| ------------------------------------- | --------------- | --------------- |
| `heldout-confirm-v0.9.3`              | `17fb5452…c31c` | `bff3f374…114d` |
| `heldout-confirm-v0.9.3-us`           | `7a4b6617…2bfe` | `48453217…7606` |
| `heldout-confirm-v0.8.24-in-unseen`   | `c16ce59b…ba65` | `8873a1ee…57c4` |
| `heldout-confirm-v0.9.3-capabilities` | `9000d279…3da4` | `f80116f5…59b9` |
| `heldout-confirm-v0.9.3-probes`       | `116d880b…a237` | `0860438d…ad89` |

## 3. The candidate

`v23`'s candidate is `v9.3.0-bytestem-global-v093-s42` seed 42
(`packages/corpus/data/training-configs/v9.3.0-bytestem-global-v093-s42.yaml`, resolved config sha256 `8bcd5693…6da7`,
trained from scratch for 80,000 steps at batch 512 for 40,960,000 draws, run `mwrun_466cd8b5b531916388c4d76b`, provenance
`mwprov_0b2b6b2133d8dd22ac54596d`, commercial training grant `mtg_88553b5da439d4f8dc6c584a`). Corpus `v0.9.3-compact`
(manifest sha256 `fe97101c…0728`, `66,523,995` total rows across 395 files, with 169 admitted Tier 1 sources totaling `20,152,728`
base train rows and 23 admitted Tier 2 sources with `45,397,000` base train rows across 247 countries) rebuilds clean base
`usgov-nad` (`8,167,212` rows, removing pre-augmented thoroughfare `street_prefix` violations), rebuilds
`usgov-usgs-structures`, `geonames-features` (with dual-role filtering), `spliced-trailing-region-structured`,
`overture-jp` (with bare JP districts), `wof-admin` (with dual-role bare-region deletions), and ten country sources,
while adding a 2-channel route recognizer anchor (`data.route_features`, `model.use_route_anchor`),
`street-type-lexicon-v4.json`, and QRank soft-target outcome masks.

The staged int8 graph (`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/export/model-int8.onnx`, `22,989,408` bytes) has md5
`2eef55657e38234e7455e825d5cbc943` and sha256 `bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267`. The
fp32 export (`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/export/model.onnx`, `90,623,521` bytes) has md5
`a16ebc6825740b1b2ac8ab536d3e0ae7` and sha256 `838795c86c913962203819db76606cbd90fe89968fad887fef46a0fb9c54bf33`. The
staged candidate weights cache (`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/weights-cache`) ships
`street-type-lexicon-v4.json`, `requires.route`, and the postcode anchor binaries `postcode-de.bin` (md5 `d42ed028`),
`postcode-es.bin` (md5 `cbee7754`), and `postcode-it.bin` (md5 `ede7180f`) landed in PR `#3669` and PR `#3670`.

## 4. The confirmation read

`v9.3.0` read the five collections against `12.1.0` on 2026-12-03 on commit `b8390cd127` with `--geocode --no-parse-cache`
(`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/verdict-v23.json`, paired report at
`/mnt/mw/audits/v22-confirm/candidate-v9.3.0-anchored/report.json`). The Lean 4 certificate verifier accepted the verdict
(`certificate.verified: true`, `certificate.outcome: "pass"` via `mw-verify-verdict`). All **17 of 17 checks pass** with
zero failures and zero `insufficient_evidence` results.

| Check                  |  Rows | Groups | 12.1.0 |                     v9.3.0 |    Threshold | Outcome |
| ---------------------- | ----: | -----: | -----: | -------------------------: | -----------: | ------- |
| `objective`            | 8,631 |  8,383 | 0.9849 | +0.0011 [−0.0031, +0.0052] |    ≥ −0.0050 | `pass`  |
| `geocode`              | 8,631 |  8,383 | 0.9509 | +0.0080 [+0.0043, +0.0117] |    ≥ −0.0100 | `pass`  |
| `country-US`           |   999 |    999 | 0.9810 |                     0.9960 |       0.6000 | `pass`  |
| `country-FR`           | 1,000 |  1,000 | 0.9980 |                     0.9980 |       0.9000 | `pass`  |
| `country-GB`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-DE`           | 1,000 |  1,000 | 0.9990 |                     0.9990 |       0.8500 | `pass`  |
| `country-IN`           |   632 |    384 | 0.9304 |                     0.9241 |       0.5000 | `pass`  |
| `country-ES`           | 1,000 |  1,000 | 0.9640 |                     0.9630 |       0.8000 | `pass`  |
| `country-IT`           | 1,000 |  1,000 | 0.9920 |                     0.9940 |       0.8000 | `pass`  |
| `country-AU`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-NZ`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `po_box_cedex` minimum | 4,000 |  4,000 | 0.9983 |                     0.9980 |       0.8500 | `pass`  |
| `po_box_cedex` loss    | 4,000 |  4,000 | 0.9983 | −0.0003 [−0.0022, +0.0017] | loss ≥ −0.05 | `pass`  |
| `venue_unit`           | 1,501 |  1,501 | 0.9880 |                     0.9880 |       0.8500 | `pass`  |
| `country_token`        | 2,699 |  2,699 | 0.9959 |                     0.9956 |       0.8500 | `pass`  |
| `postal_unit` minimum  |   956 |    956 | 0.9979 |                     0.9979 |       0.9000 | `pass`  |
| `postal_unit` loss     |   956 |    956 | 0.9979 |  0.0000 [−0.0044, +0.0044] | loss ≥ −0.01 | `pass`  |

The equal-country exact-parse rate across the `8,631` comparative rows of the nine objective countries rises from `0.9849`
(`12.1.0`) to `0.9860` (`v9.3.0`), and the equal-country geocode rate rises from `0.9509` to `0.9589` (`+0.80 pp`, 95%
Bonferroni CI `[+0.43 pp, +1.17 pp]`). Across all `17,831` `verified_unseen` rows (address, capability, and probe rows
combined), exact parse moves from `99.17%` to `99.23%` (`38` rows fixed and `28` rows broken).

Measured gains and reported losses by source against `12.1.0`:

- **Gains:** `usgov-nad` US exact parse `98.10%` to `99.60%` (`+1.50 pp`, `15` fixed, `0` broken across `999` unseen rows)
  and US geocode `91.90%` to `98.90%` (`+7.00 pp`, `71` fixed, `1` broken across `1,000` rows, driven by numbered highway
  routes such as `16936 United States Highway 59 North, Garrison, TX 75946` staying intact as `street` rather than
  splitting into `street_prefix`); `rendered-it` IT exact parse `99.20%` to `99.40%` (`+0.20 pp`, `2` fixed, `0` broken)
  and IT geocode `99.00%` to `99.30%` (`+0.30 pp`, `3` fixed, `0` broken); `es-gipuzkoa` ES exact parse `93.40%` to
  `93.71%` (`+0.31 pp`, `2` fixed, `1` broken); `invented-po-box-cedex` US (`2` fixed, `0` broken); and
  `invented-postal-unit-guideline` NZ (`1` fixed, `0` broken).
- **Reported losses:** `gleif-lei` IN exact parse `92.45%` to `91.51%` (`-0.94 pp`, `2` fixed, `5` broken across `318`
  rows) and `osm-in` IN `92.96%` to `92.61%` (`-0.35 pp`, `4` fixed, `5` broken across `284` rows, while IN geocode remains flat
  at `83.70%` with `3` fixed and `3` broken). `es-navarra` ES moved `97.90%` to `97.60%` (`-0.30 pp`, `4` fixed, `5` broken across
  `334` rows) and `es-bizkaia` ES moved `97.70%` to `97.41%` (`-0.29 pp`, `2` fixed, `3` broken across `348` rows, while ES geocode
  reaches exact parity at `93.40%` with `9` fixed and `9` broken after `postcode-es.bin` anchoring recovered `15`
  Basque/Navarra rows, leaving `9` Basque `venue`-tag and postcode-free numeric splits). Smaller shifts occurred on
  `invented-postal-guideline` `99.93%` to `99.87%` (`-0.07 pp`, `1` fixed, `2` broken across `1,500` rows),
  `spliced-country` `99.59%` to `99.56%` (`-0.04 pp`, `1` fixed, `2` broken across `2,699` rows), `FR` geocode `97.40%`
  to `97.30%` (`-0.10 pp`, `0` fixed, `1` broken), and `invented-postal-unit-guideline` AU (`0` fixed, `1` broken,
  balanced by NZ `+1` for net `0.0000` on `postal_unit`).

## 5. Promotion battery, seven-board CJK parity, and paired suites

On the `v9.0.0-base` int8 promotion battery
(`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/eval-v900-base-int8/verdict.json`, run on commit `5e3c187fd1`, `EXIT=0`),
`v9.3.0` passes **18 of 18 floors**: `us.postcode` `97.9%` (floor `93.7%`), `us.country_homograph_f1` `96.2%` (`64.8%`),
`us.micro` `90.3%` (`82.9%`), `us.locality` `90.9%` (`79.6%`, up from `89.6%` in `12.1.0`), `us.region` `93.6%` (`89.4%`),
`us.street` `81.0%` (`67.7%`, up from `80.4%`), `us.street_prefix` `98.0%` (`57.0%`, up from `93.6%`), `us.street_suffix`
`100.0%` (`69.9%`), `us.unit_real` `100.0%` (`73.0%`), `fr.postcode` `99.8%` (`98.8%`), `fr.house_number` `99.6%`
(`96.6%`), `fr.region` `88.7%` (`36.7%`), `de.native_locality` `91.6%` (`89.5%`), `arena.perturb` `89.0%` (`59.9%`, up
from `88.0%`), `us.po_box_real` `100.0%` (`94.3%`), `fr.cedex_real` `100.0%` (`92.4%`), `us.intersection_real` `97.2%`
(`80.7%`), and `fr.bare_street_intact` `100.0%` (`75.0%`).

Direct byte-stem inference across the seven CJK boards (`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/eval-paired/`):

| Board                                 |   Rows | Key measured result                                                                                                                   |
| ------------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------- |
| JP (`v930-jp.json`)                   | 20,000 | 18,843 acceptable (`94.22%`, up from `94.09%`; +1,125 kana `gold_exact_unresolved`); prefecture / municipality / postcode `100.00%`   |
| JP registry (`v930-jp-registry.json`) |  3,193 | `100.00%` across all 7 tags (`prefecture`, `municipality`, `district`, `house_number`, `block`, `building_name`, `postcode`)          |
| KR (`v930-kr.json`)                   | 20,000 | 17,804 acceptable (`89.02%`, +2,196 `gold_exact_unresolved`); region / subregion / hn / postcode / country `100.00%`, street `99.32%` |
| KR registry (`v930-kr-registry.json`) |  3,522 | 3,228 acceptable (`91.65%`); region / subregion / hn `100.00%`, dep_loc `99.47%`, street `99.44%`, unit `97.80%`, venue `96.25%`      |
| TW (`v930-tw.json`)                   | 20,000 | 17,889 acceptable (`89.45%`, +2,110 `gold_exact_unresolved`); region / subregion / dep_loc / country `100.00%`, street `99.99%`       |
| TW registry (`v930-tw-registry.json`) |  8,164 | `100.00%` across all 6 tags (`region`, `subregion`, `street`, `house_number`, `dependent_locality`, `unit`)                           |
| CN (`v930-cn.json`)                   |     14 | `100.00%` across all 4 tags (`dependent_locality` 14/14, `locality_unit` 14/14, `region` 13/13, `country` 8/8)                        |

Paired suite results against `12.1.0` on the same code (`/mnt/mw/runs/v9.3.0-bytestem-global-v093-s42/eval-paired/`):

- **Famous places parse (`760` rows):** `v9.3.0` reaches `649 / 760` (`85.39%`) vs `585 / 760` (`76.97%`) for `12.1.0`
  (`+64` net: `86` fixed, `22` regressed).
- **Famous places answers (`760` rows):** `v9.3.0` reaches `741 / 760` (`97.50%`) within tolerance vs `738 / 760`
  (`97.11%`) for `12.1.0` (`+3` net).
- **Gauntlet (`1,428` rows):** `v9.3.0` and `12.1.0` both pass `1,091 / 1,428` total rows (`1,014 / 1,073` counted,
  `77 / 355` tracked newly passing; `23` fixed and `23` regressed).

## 6. The release decision

`v9.3.0-bytestem-global-v093-s42` attains a formally verified **`pass`** verdict under `release-requirements.v23.json`:
all **17 of 17 checks pass** (`objective` `+0.11 pp`, `geocode` `+0.80 pp` strictly positive, all 9 country minima, all 4
capability minima, `po_box_cedex` max loss, and `postal_unit` max loss), the Lean 4 certificate verifier accepts the
verdict (`certificate.verified: true`), all 18 of 18 `v9.0.0-base` promotion floors pass, all seven CJK boards hold or
improve parity on the unified byte-stem graph, and the reported losses (`gleif-lei` `-0.94 pp`, `osm-in` `-0.35 pp`,
`es-navarra` `-0.30 pp`, `es-bizkaia` `-0.29 pp`, `FR` geocode `-0.10 pp`) are recorded above.

Section 6.5 treats this read as the release decision for `v9.3.0`. The four newly drawn `v0.9.3` confirmation collections
and the IN subset are not read again for recipe selection.
