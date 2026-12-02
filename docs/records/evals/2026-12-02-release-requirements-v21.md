---
title: Release requirements v21 confirmation read for v9.2.0 global byte-stem
role: record
audience: maintainer
owner: evaluation
---

# Release requirements v21 confirmation read for v9.2.0 global byte-stem

Status: **read once, `insufficient_evidence`; v9.2.0 ships as 12.1.0 by operator authorization**.
`/mnt/mw/runs/v9.2.0-bytestem-global-v092-s42/release-requirements.v21-v920.json` is v20 with a new confirmation role,
12.0.0 (`v9.0.0-bytestem-v090-s42`, sha256 `9a0a31d87754f4a792248fc03b37aef94cd581d174c768215c47fd20be40f21a`) as the
published identity, and `v9.2.0-bytestem-global-v092-s42` seed 42 as the candidate (section 3). `v9.2.0` read the role
on 2026-12-02 (section 4). `release/current-spec.ts` still names v17, because no verdict passed v19 or v21. Every
requirement, threshold, inference rule, statistic and the scorer revision `24d48aec5c` are v20's.

## 1. Why v21 exists

v9.1.0 read v20's confirmation collections against 12.0.0, so section 6.5 of HOLDOUT_AND_EVALUATION retires them. v21
draws four new confirmation collections excluding all 55 prior frozen collections under `/mnt/mw/corpus/heldout/` (from
v0.8.0 through v0.9.1) and every row in `v0.9.0-compact` or `v0.9.2-compact` by identity, group, folded text and address
key, and retains `heldout-confirm-v0.8.24-in-unseen` for India (section 2).

## 2. The collections

Each collection sits under `/mnt/mw/corpus/heldout` with its overlap audit under `/mnt/mw/audits/v21-confirm/`. The
overlap audits read every split of `v0.9.0-compact` and `v0.9.2-compact` with folded text and address keys and class all
17,832 rows `verified_unseen` (zero overlaps).

| Collection                                             |  Rows | How it was drawn                                                                                                                                      | Overlap audit           |
| ------------------------------------------------------ | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `heldout-confirm-v0.9.2@6682e450a6ade944`              | 7,000 | 1,000 address rows in each of AU, DE, ES, FR, GB, IT and NZ (seed 2501) from the v14-confirm-b address pool filtered against v0.9.0 and v0.9.2        | 7,000 `verified_unseen` |
| `heldout-confirm-v0.9.2-us@29b8fcf1a1752ff6`           | 1,000 | 1,000 US rows in 391 groups (seed 2502) from the 608 `usgov-nad` test-split files shared by v0.9.0-compact and v0.9.2-compact                         | 1,000 `verified_unseen` |
| `heldout-confirm-v0.8.24-in-unseen@82807a3007eeb4d6`   |   632 | The 632 `verified_unseen` rows of `heldout-confirm-v0.8.24-in` in 384 groups, unchanged, because `v0.9.2-compact` holds 0 unread IN rows outside sets | 632 `verified_unseen`   |
| `heldout-confirm-v0.9.2-capabilities@382d72e10c377d1b` | 4,200 | 600 per country across DE, ES, FR, GB, IT, NL and US (1,494 `spliced-sub-venue`, 2,706 `spliced-country`; seeds 2503, 2504, freeze seed 2505)         | 4,200 `verified_unseen` |
| `heldout-confirm-v0.9.2-probes@5788b08962e6c3a6`       | 5,000 | `heldout/probes/build.run.ts` (render seed 2506, dev seed 2507, confirm seed 2508), excluding all 17 prior probe sets and both corpora                | 5,000 `verified_unseen` |

The specification pins each collection by id, version and rows sha256. The manifests sit on the data root beside their
rows, and their sha256 values are:

| Collection                            | Rows sha256     | Manifest sha256 |
| ------------------------------------- | --------------- | --------------- |
| `heldout-confirm-v0.9.2`              | `3a0f6740…216e` | `464f3ae7…c552` |
| `heldout-confirm-v0.9.2-us`           | `bd0ef390…983e` | `b57d1969…d0dd` |
| `heldout-confirm-v0.8.24-in-unseen`   | `c16ce59b…ba65` | `8873a1ee…57c4` |
| `heldout-confirm-v0.9.2-capabilities` | `9deae36e…4de0` | `104fe294…54ea` |
| `heldout-confirm-v0.9.2-probes`       | `b9ff1be8…fed0` | `061caaed…f6c3` |

## 3. The candidate

v21's candidate is `v9.2.0-bytestem-global-v092-s42` seed 42 (`packages/corpus/data/training-configs/v9.2.0-bytestem-global-v092-s42.yaml`,
resolved config sha256 `5592a4b1…a53e`, from scratch, 80,000 steps at batch 512, run `mwrun_9b35c62400d805c9e7a47c9f`,
provenance `mwprov_bdbf965ab61ed46bbb7eedf4`, commercial training grant `mtg_88553b5da439d4f8dc6c584a`). Corpus `v0.9.2-compact` (manifest sha256 `113944d2…b416`, 82,774,490 rows across 201 sources, with 192 sources and 40,960,000 draws
across 247 admitted countries in epoch 0) adds all seven CJK corpora (`overture-jp`, `houjin-jp`, `juso-kr`,
`localdata-kr`, `overture-tw`, `gcis-tw`, `coarse-placer-cn-units`), uncapped European `overture` with Spanish spaced
portal suffixes joined into `house_number` (#3623), GeoNames transit features, FR postcode-first and separator shapes,
four-digit non-US postcodes (#1821), safe trailing alpha-2 country codes (#3519), and AU/NZ PO boxes plus US
APO/FPO/DPO (#517). The staged int8 graph (`/mnt/mw/models/quantized/model-v920-bytestem-global-v092-s42-step-080000-int8.onnx`,
22,982,182 bytes) has md5 `8f7156992e442448cecb89bfdd462106` and sha256
`2356049307dadbf302e4ac21424da652751d6456cd1c3599f4aef6bf6ee743b4`. The fp32 export (90,614,341 bytes) has md5
`530463de27a3e0314b92f34b9812715b` and sha256 `14bdcb844d7335bfb02becbe3fd89582789b4e28635f4083a141cf3fcc9d730a`.

## 4. The confirmation read

`v9.2.0` read the five collections against 12.0.0 on 2026-12-02
(`/mnt/mw/runs/v9.2.0-bytestem-global-v092-s42/verdict-v21.json`, report `v21-report.json` beside it). The Lean 4
certificate verified (`certificate.verified: true`, `certificate.outcome: "insufficient_evidence"`). Fourteen of 16
checks pass, including every country minimum, every capability minimum, `po_box_cedex` max loss, and `geocode`. Two
comparative intervals cross 0 (`objective` and `postal_unit`). Zero checks fail.

| Check                  |  Rows | 12.0.0 |                     v9.2.0 |    Threshold | Outcome                 |
| ---------------------- | ----: | -----: | -------------------------: | -----------: | ----------------------- |
| objective              | 8,632 |  0.981 | +0.0021 [−0.0026, +0.0068] |          > 0 | `insufficient_evidence` |
| geocode                | 8,632 |  0.952 | +0.0025 [−0.0012, +0.0063] |      ≥ −0.01 | `pass`                  |
| country-US             | 1,000 |  0.977 |                      0.971 |          0.6 | `pass`                  |
| country-FR             | 1,000 |  0.995 |                      0.995 |          0.9 | `pass`                  |
| country-GB             | 1,000 |  1.000 |                      1.000 |          0.8 | `pass`                  |
| country-DE             | 1,000 |  0.999 |                      0.999 |         0.85 | `pass`                  |
| country-IN             |   632 |  0.910 |                      0.930 |          0.5 | `pass`                  |
| country-ES             | 1,000 |  0.962 |                      0.969 |          0.8 | `pass`                  |
| country-IT             | 1,000 |  0.987 |                      0.984 |          0.8 | `pass`                  |
| country-AU             | 1,000 |  1.000 |                      1.000 |          0.8 | `pass`                  |
| country-NZ             | 1,000 |  1.000 |                      1.000 |          0.8 | `pass`                  |
| `po_box_cedex` minimum | 4,000 |  0.991 |                      1.000 |         0.85 | `pass`                  |
| `po_box_cedex` loss    | 4,000 |  0.991 | +0.0090 [+0.0045, +0.0135] | loss ≥ −0.05 | `pass`                  |
| `venue_unit`           | 1,494 |  0.989 |                      0.993 |         0.85 | `pass`                  |
| `country_token`        | 2,706 |  0.998 |                      0.997 |         0.85 | `pass`                  |
| `postal_unit`          |   956 |  0.999 |  0.0000 [−0.0044, +0.0044] |     loss ≥ 0 | `insufficient_evidence` |

The equal-country exact rate on the 8,632 comparative rows of the nine objective countries moves from 0.9811 (12.0.0) to
0.9832 (v9.2.0). Over all 17,832 address rows, capability and probe rows included, exact parse moves from 98.88%
(17,633 / 17,832) to 99.18% (17,685 / 17,832): 79 rows fixed and 27 rows broken.

Measured gains and reported losses by source against 12.0.0:

- Gains: `invented-po-box-cedex` NZ 95.80% to 99.80% (20 fixed, 0 broken), `invented-po-box-cedex` AU 96.60% to 100.00%
  (17 fixed, 0 broken), `gleif-lei` IN 89.62% to 92.45% (11 fixed, 2 broken), `es-navarra` ES 96.01% to 97.85% (7 fixed,
  1 broken), `spliced-sub-venue` GB 98.50% to 99.50% (6 fixed, 0 broken), and `osm-in` IN 91.55% to 92.96% (9 fixed, 5
  broken).
- Reported losses: `usgov-nad` US 97.70% to 97.10% (1 fixed, 7 broken across 1,000 rows), `rendered-it` IT 98.70% to
  98.40% (1 fixed, 4 broken across 1,000 rows), `spliced-country` US 100.00% to 99.83% (0 fixed, 1 broken across 572
  rows), `invented-po-box-cedex` US 100.00% to 99.80% (0 fixed, 1 broken across 500 rows), and
  `invented-postal-unit-guideline` NZ 100.00% to 99.50% (0 fixed, 1 broken across 200 rows, balanced by AU +1 for net
  0.0000 on `postal_unit`).

## 5. Promotion battery and seven-board CJK parity

On the `v9.0.0-base` int8 promotion battery (`/mnt/mw/runs/v9.2.0-bytestem-global-v092-s42/eval-v900-base-int8/verdict.json`),
`v9.2.0` passes **18 of 18 floors** with zero operator exceptions, including `fr.postcode` at 99.9% against the 98.8%
floor (retiring 12.0.0's accepted loss at 98.5%), `us.micro` 90.3%, `us.postcode` 98.5%, `us.locality` 89.6%,
`us.region` 93.8%, `us.street` 80.4%, `arena.perturb` 88.0%, `fr.bare_street_intact` 100.0%, and
`famous-places-answers` 676 of 760 (88.9%, up from 668 of 760 in 12.0.0).

Direct byte-stem inference across the seven CJK boards (`/mnt/mw/audits/v920-cjk-boards/`), without loading
`@mailwoman/neural-weights-cjk`:

| Board                            |   Rows | Key measured result                                                                                                                  |
| -------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------ |
| JP (`v920-jp.json`)              | 20,000 | 18,818 acceptable (94.09%, +1,125 kana `gold_exact_unresolved`); prefecture 100.00%, municipality 99.87%, district 99.19%, hn 99.11% |
| JP registry (`v920-jp-registry`) |  3,193 | prefecture / house_number / block / building_name / postcode 100.00%, municipality / district 99.97%                                 |
| KR (`v920-kr.json`)              | 20,000 | 17,804 acceptable (89.02%, +2,196 `gold_exact_unresolved`); region / subregion / hn / postcode / country 100.00%, street 99.32%      |
| KR registry (`v920-kr-registry`) |  3,522 | 3,228 acceptable (91.65%); region / subregion / hn 100.00%, dependent_locality 99.47%, street 99.11%, unit 97.72%, venue 95.87%      |
| TW (`v920-tw.json`)              | 20,000 | 17,889 acceptable (89.45%, +2,110 `gold_exact_unresolved`); region / subregion / dep_loc / country 100.00%, street 99.84%, hn 99.83% |
| TW registry (`v920-tw-registry`) |  8,164 | 100.00% across all 6 tags (region, subregion, street, house_number, dependent_locality, unit)                                        |
| CN (`v920-cn.json`)              |     14 | dependent_locality 13/14 (92.86%), locality_unit 13/14 (92.86%), region 13/13 (100.00%), country 8/8 (100.00%)                       |

## 6. The release decision

The formal v21 verdict is `insufficient_evidence` because the `objective` (+0.0021 [−0.0026, +0.0068]) and `postal_unit`
(0.0000 [−0.0044, +0.0044]) Bonferroni-adjusted 95% intervals cross 0 at high baseline accuracy (0.9811 and 0.9990). On
2026-12-02 the operator authorized promotion of `v9.2.0-bytestem-global-v092-s42` as `12.1.0` with unified CJK routing
enabled on `byte-stem`: 14 of 16 checks pass with 0 failures, `geocode` passes (+0.0025), all 18 of 18 `v9.0.0-base`
floors pass, all seven CJK boards reach parity on the unified byte-stem graph, and the reported losses (`usgov-nad`
−0.60 pp and `rendered-it` −0.30 pp) are recorded above and in the model card.

Section 6.5 treats this read as the release decision for `v9.2.0`. The four newly drawn confirmation collections and the
IN subset are not read again for recipe selection.
