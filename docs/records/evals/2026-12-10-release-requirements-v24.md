---
title: Release requirements v24 confirmation read for v9.4.0 global byte-stem
role: record
audience: maintainer
owner: evaluation
---

# Release requirements v24 confirmation read for v9.4.0 global byte-stem

Status: **registered, read once, `pass` (`17` of `17` checks pass, Lean 4 certificate verified)**.
`packages/mailwoman/tools/eval-harness/release/specs/release-requirements.v24.json` registers `12.2.0`
(`v9.3.0-bytestem-global-v093-s42`, sha256 `bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267`) as the
published identity, `v9.4.0-bytestem-global-v094-s42` seed 42 as the candidate (section 3), and the five fresh `v0.9.4`
confirmation collections (section 2). `v9.4.0` read the confirmation role on 2026-12-10 on commit `b3f11bf43e`
(section 4). `release/current-spec.ts` names `v24`. All 17 checks, thresholds, the served-locale-package inference rule,
the 95% Bonferroni group-clustered statistics, and scorer revision `24d48aec5c` are `v23`'s unchanged.

## 1. Why v24 exists

`v9.3.0` read `v23`'s confirmation collections against `12.1.0` on 2026-12-03, so section 6.5 of HOLDOUT_AND_EVALUATION
retired those collections. `v24` draws four new confirmation collections excluding all `62` prior frozen collections
under `/mnt/mw/corpus/heldout/` (from `v0.8.0` through `v0.9.3`) and audits every collection against both `v0.9.3-compact`
and `v0.9.4-compact` with `--match-text` and `--match-address`, while retaining `heldout-confirm-v0.8.24-in-unseen` for
India (section 2).

`release/pass/proof.run.ts` under `v24` (`confirmation` role, `/mnt/mw/audits/v24-confirm/pass-proof-v24.json`) returned
`proven`: the synthetic candidate above published (`0.95` vs `0.85`) passed all `17` of `17` checks, and the synthetic
candidate equal to published (`0.85` vs `0.85`) failed (`country-FR` upper bound `0.8746 < 0.90`, `postal_unit` upper
bound `0.8773 < 0.90`).

## 2. The collections

Each collection sits under `/mnt/mw/corpus/heldout` with its overlap audit beside it (`heldout-confirm-v0.9.4*.provenance.json`
and `heldout-confirm-v0.8.24-in-unseen.provenance-v094.json`). The overlap audits read every split of `v0.9.3-compact`
and `v0.9.4-compact` with folded text and address keys and class `20,464` of `20,474` rows `verified_unseen` (`10`
`known_overlap`: `9` group overlaps in `NZ`, `1` text overlap in `FR` capabilities, and zero identity or address overlaps).

| Collection                                             |  Rows | How it was drawn                                                                                                                                                 | Overlap audit                                         |
| ------------------------------------------------------ | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `heldout-confirm-v0.9.4@49ad9add477383c7`              | 7,000 | 1,000 address rows in each of AU, DE, ES, FR, GB, IT, and NZ (seed 2702) from `v14-confirm-b` with `rendered-nz` filtered against `v0.9.0-compact` `rendered-nz` | 6,991 `verified_unseen`, 9 `known_overlap` (NZ group) |
| `heldout-confirm-v0.9.4-us@005c212a40c9e0fd`           | 1,000 | 1,000 US `usgov-nppes` address rows in 1,000 groups (seed 2701) from `v14-confirm-b`                                                                             | 1,000 `verified_unseen`                               |
| `heldout-confirm-v0.8.24-in-unseen@82807a3007eeb4d6`   |   632 | The 632 `verified_unseen` rows of `heldout-confirm-v0.8.24-in` in 384 groups, unchanged                                                                          | 632 `verified_unseen`                                 |
| `heldout-confirm-v0.9.4-capabilities@a5c668835c63de6e` | 6,842 | Up to 600 rows per country across `spliced-sub-venue` and `spliced-country` (seed 2705) from `v14-confirm-b`                                                     | 6,841 `verified_unseen`, 1 `known_overlap` (FR text)  |
| `heldout-confirm-v0.9.4-probes@bab8b859a8662e39`       | 5,000 | `heldout/probes/build.run.ts` (render seed 2706, dev seed 2707, confirm seed 2708), excluding all 21 prior probe sets and both corpora                           | 5,000 `verified_unseen`                               |

The specification pins each collection by id, version, and rows sha256. The manifests sit on the data root beside their
rows, and their sha256 values are:

| Collection                            | Rows sha256     | Manifest sha256 |
| ------------------------------------- | --------------- | --------------- |
| `heldout-confirm-v0.9.4`              | `8e205a0e…f63b` | `404c2d0c…7a28` |
| `heldout-confirm-v0.9.4-us`           | `d56fc9a7…2792` | `9b687d85…5d92` |
| `heldout-confirm-v0.8.24-in-unseen`   | `c16ce59b…ba65` | `8873a1ee…57c4` |
| `heldout-confirm-v0.9.4-capabilities` | `ca830749…d8cd` | `2dca9c2a…6d11` |
| `heldout-confirm-v0.9.4-probes`       | `3d347ce3…8e9`  | `53db94b4…dd6e` |

## 3. The candidate

`v24`'s candidate is `v9.4.0-bytestem-global-v094-s42` seed 42
(`packages/corpus/data/training-configs/v9.4.0-bytestem-global-v094-s42.yaml`, resolved config sha256 `f445f3c5…152c`,
trained from scratch for 80,000 steps at batch 512 for 40,960,000 draws, run `mwrun_88596073f409adcce86edc52`, signed
int8 provenance `mwprov_f8578f98f7556153f456a6ee`, parent fp32 provenance `mwprov_570fabbfa37f2bfec8148f63`, commercial
training grant `mtg_88553b5da439d4f8dc6c584a`). Corpus `v0.9.4-compact` (manifest sha256 `b95204da…0cbc`, `65,971,614`
train / `262,727` val / `376,792` test rows) extends `v0.9.3-compact` by rebuilding `rendered-pk-register` (`82,989`
train rows, `#1744`) and `rendered-bd-register` (`4,507` train rows, `#1744`), adding `rendered-vn-register` (`32,031`
train rows), and adding `fragment-street-locality` (`52,239` train rows across `35` countries targeting `S8_street_no_hn`
and `#1750`), with `228` folded-text overlaps against historical held-out sets removed before splitting.

The staged int8 graph (`/mnt/mw/training/v9.4.0-bytestem-global-v094-s42/export/model-int8.onnx`, `22,989,408` bytes) has
md5 `6ee0bf2f1be5ced46854522a35051d41` and sha256 `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`.
The fp32 export (`/mnt/mw/training/v9.4.0-bytestem-global-v094-s42/export/model.onnx`, `90,623,521` bytes) has sha256
`547b124972472241f9cf6fdf02a11a4994e2c3811ddafeb0ce87c904156f7c86`.

## 4. The confirmation read

`v9.4.0` read the five collections against `12.2.0` (`v9.3.0`) on 2026-12-10 on commit `b3f11bf43e` with
`--geocode --no-parse-cache` (`/mnt/mw/audits/v24-confirm/verdict-v24-v9.4.0.json`, paired report at
`/mnt/mw/audits/v24-confirm/heldout-v094-paired-geocode.json`). The compiled Lean 4 certificate verifier accepted the
verdict (`certificate.verified: true`, `certificate.outcome: "pass"` via `mw-verify-verdict`). All **17 of 17 checks
pass** with zero failures and zero `insufficient_evidence` results.

| Check                  |  Rows | Groups | 12.2.0 |                     v9.4.0 |    Threshold | Outcome |
| ---------------------- | ----: | -----: | -----: | -------------------------: | -----------: | ------- |
| `objective`            | 8,623 |  8,375 | 0.9807 | −0.0000 [−0.0039, +0.0039] |    ≥ −0.0050 | `pass`  |
| `geocode`              | 8,623 |  8,375 | 0.8606 | −0.0011 [−0.0042, +0.0019] |    ≥ −0.0100 | `pass`  |
| `country-US`           | 1,000 |  1,000 | 0.9650 |                     0.9650 |       0.6000 | `pass`  |
| `country-FR`           | 1,000 |  1,000 | 0.9990 |                     0.9990 |       0.9000 | `pass`  |
| `country-GB`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-DE`           | 1,000 |  1,000 | 0.9990 |                     0.9990 |       0.8500 | `pass`  |
| `country-IN`           |   632 |    384 | 0.9241 |                     0.9320 |       0.5000 | `pass`  |
| `country-ES`           | 1,000 |  1,000 | 0.9560 |                     0.9470 |       0.8000 | `pass`  |
| `country-IT`           | 1,000 |  1,000 | 0.9850 |                     0.9860 |       0.8000 | `pass`  |
| `country-AU`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-NZ`           |   991 |    991 | 0.9980 |                     0.9980 |       0.8000 | `pass`  |
| `po_box_cedex` minimum | 4,000 |  4,000 | 0.9990 |                     0.9990 |       0.8500 | `pass`  |
| `po_box_cedex` loss    | 4,000 |  4,000 | 0.9990 |  0.0000 [−0.0015, +0.0015] | loss ≥ −0.05 | `pass`  |
| `venue_unit`           | 1,762 |  1,762 | 0.9960 |                     0.9949 |       0.8500 | `pass`  |
| `country_token`        | 5,079 |  5,079 | 0.9996 |                     0.9994 |       0.8500 | `pass`  |
| `postal_unit` minimum  |   956 |    956 | 0.9990 |                     1.0000 |       0.9000 | `pass`  |
| `postal_unit` loss     |   956 |    956 | 0.9990 | +0.0010 [−0.0021, +0.0042] | loss ≥ −0.01 | `pass`  |

### Reported losses inside registered thresholds

- **`country-ES` exact parse (`−0.90 pp`, `0.9560` -> `0.9470`):** `es-navarra` accounted for `9` breaks and `0` fixes (`96.88%` -> `94.06%`), `es-bizkaia` had `1` fix and `2` breaks (`96.76%` -> `96.47%`), and `es-gipuzkoa` gained `1` fix and `0` breaks (`93.24%` -> `93.53%`). `ES` geocode rose from `92.60%` to `92.70%` (`+0.10 pp`).
- **`IN` unhinted geocode (`−1.42 pp`, `80.54%` -> `79.11%`):** Hinted `IN` exact parse rose `+0.79 pp` (`0.9241` -> `0.9320`, `gleif-lei` `+5` fixes / `0` breaks), while unhinted geocode shifted `9` South Asian neighborhood and colony spans between `street`/`locality` and `dependent_locality`.
- **`venue_unit` (`−0.11 pp`, `0.9960` -> `0.9949`, `3` fixes / `5` breaks across `1,762` rows)** and **`country_token` (`−0.02 pp`, `0.9996` -> `0.9994`, `0` fixes / `1` break across `5,079` rows)**.
- **`geocode` overall (`−0.11 pp`, `0.8606` -> `0.8595`, CI `[−0.42 pp, +0.19 pp]`):** `AU`, `DE`, `FR`, `GB`, and `IT` held flat, `ES` (`+0.10 pp`), `NZ` (`+0.20 pp`), and `US` (`+0.10 pp` on `usgov-nppes`) improved, and `IN` (`−1.42 pp`) produced the small negative mean inside the `−1.00 pp` bound.

## 5. Companion batteries

- **`v9.0.0-base.json` promotion battery (int8, `/mnt/mw/runs/v9.4.0-bytestem-global-v094-s42/eval-v900-base-int8/verdict.json`):** `PASS` (`18` of `18` floors passed, `EXIT=0`).
- **Paired `gauntlet --layer regression` (`1,341` cases on `b3f11bf43e` after `#3861`):** `12.2.0` `1,022 / 1,085` counted and `89` tracked (`1,111 / 1,341`) -> `v9.4.0` **`1,023 / 1,085` counted and `94` tracked (`1,117 / 1,341`, net `+6`)**.
- **`famous-places.v0.jsonl` (`n = 760`):** place answers within tolerance rose from `741 / 760` (`97.50%`) to `743 / 760` (`97.76%`, `+2` fixes on `Eldgjá` and `Астана`, `0` regressions).
- **Paired Option 2 target panels (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`):** `<=100 m` rose `53.06% -> 55.06%` (`+70 / -31`), `<=1 km` rose `74.16% -> 77.17%` (`+98 / -39`, led by `PK` Tier A1 `+5.50 pp` and `S8_street_no_hn` Tier A1 `+4.29 pp`), and `<=5 km` rose `82.38% -> 84.32%`.
