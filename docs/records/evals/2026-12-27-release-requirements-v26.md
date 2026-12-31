---
title: Release requirements v26 confirmation read for v10.1.0 v14 global byte-stem
role: record
audience: maintainer
owner: evaluation
---

# Release requirements v26 confirmation read for v10.1.0 v14 global byte-stem

Status: **registered, read once, `pass` (`17` of `17` checks pass, Lean 4 certificate verified)**.
`packages/mailwoman/tools/eval-harness/release/specs/release-requirements.v26.json` registers `13.1.0`
(`v9.5.0-bytestem-global-v095-s42`, sha256 `003cf2429eed56047308085b3baf49484d4340e958afb9117a80e65bf7c86de3`) as the
published identity, `v10.1.0-bytestem-v14-global-v095-s42` seed 42 as the candidate (section 3), and five newly drawn
`v10.1.0` confirmation collections (section 2). `v10.1.0` read the confirmation role on 2026-12-27 on commit
`6c171c1251` (section 4). `release/current-spec.ts` names `v26`. All 17 checks, thresholds, the served-locale-package
inference rule, the 95% Bonferroni group-clustered statistics, and scorer revision `24d48aec5c` are `v25`'s unchanged.

## 1. Why v26 exists

`v9.5.0` read `v25`'s confirmation collections against `13.0.0` on 2026-12-19, so section 6.5 of HOLDOUT_AND_EVALUATION
retired those collections. `v26` draws five fresh confirmation collections excluding `v25` and all prior frozen
collections under `/mnt/mw/corpus/heldout/` (using `--exclude-datasets` in `heldout/fresh/build.run.ts` so the India
`in-nhp-hospital-directory` draw is strictly disjoint from `v25`). Every collection is audited against `v0.9.5-compact`
with `--match-text` and `--match-address`.

`release/pass/proof.run.ts` under `v26` (`confirmation` role, `/mnt/mw/audits/v26-confirm/pass-proof-v26.json`) returned
`proven`: the synthetic candidate above published (`0.95` vs `0.85`) passed all `17` of `17` checks, and the synthetic
candidate equal to published (`0.85` vs `0.85`) failed.

## 2. The collections

Each collection sits under `/mnt/mw/corpus/heldout` with its overlap audit beside it
(`heldout-confirm-v10.1.0*.provenance-v095.json`). The overlap audits read every split of `v0.9.5-compact` with folded
text and address keys and class `17,466` of `17,516` rows `verified_unseen` (`50` `known_overlap`: `2` group overlaps in
`NZ`, `47` text overlaps in `IN` NHP, and `1` text overlap in capabilities).

| Collection                                              |  Rows | How it was drawn                                                                                                           | Overlap audit                                     |
| ------------------------------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `heldout-confirm-v10.1.0@3b56edefa0b980c0`              | 7,000 | 1,000 address rows in each of AU, DE, ES, FR, GB, IT, and NZ excluding prior confirmation collections                      | 6,998 `verified_unseen`, 2 `known_overlap` (NZ)   |
| `heldout-confirm-v10.1.0-us@f9c7853de3bf3f75`           | 1,000 | 1,000 US `usgov-nppes` address rows in 1,000 groups excluding prior confirmation collections                               | 1,000 `verified_unseen`                           |
| `heldout-confirm-v10.1.0-in-nhp@aa783356a8eae5e6`       | 1,000 | 1,000 urban Indian hospital rows from choice-reserved `in-nhp-hospital-directory` (`--exclude-datasets` disjoint of `v25`) | 953 `verified_unseen`, 47 `known_overlap` (text)  |
| `heldout-confirm-v10.1.0-capabilities@b2d9c5d94a57ba5b` | 3,516 | `1,784` `spliced-sub-venue` and `1,732` `spliced-country` rows excluding prior confirmation collections                    | 3,515 `verified_unseen`, 1 `known_overlap` (text) |
| `heldout-confirm-v10.1.0-probes@6901b2cb9f51f3dc`       | 5,000 | `heldout/probes/build.run.ts` excluding all prior probe sets and `v0.9.5-compact`                                          | 5,000 `verified_unseen`                           |

The specification pins each collection by id, version, and rows sha256. The manifests sit on the data root beside their
rows, and their sha256 values are:

| Collection                             | Rows sha256     | Manifest sha256 |
| -------------------------------------- | --------------- | --------------- |
| `heldout-confirm-v10.1.0`              | `c4c58087…1d4f` | `84f3268a…535b` |
| `heldout-confirm-v10.1.0-us`           | `e16c37a3…34e5` | `bc8bff1b…0c4a` |
| `heldout-confirm-v10.1.0-in-nhp`       | `429ca598…2911` | `eb2042b2…b661` |
| `heldout-confirm-v10.1.0-capabilities` | `c74a044f…49a9` | `14fec1c7…1116` |
| `heldout-confirm-v10.1.0-probes`       | `4fe80cc8…9db5` | `6250e249…2447` |

## 3. The candidate

`v26`'s candidate is `v10.1.0-bytestem-v14-global-v095-s42` seed 42
(`packages/corpus/data/training-configs/v10.1.0-bytestem-v14-global-v095-s42.yaml`, resolved config sha256
`1faa7253…2fae`, trained from scratch for 84,500 steps at batch 512 for 43,264,000 draws on `A100-40GB` from commit
`e6b8d06f3b`, run `mwrun_d8105cd1460b0559f242eb1c`, signed int8 provenance `mwprov_af1f5b58e90a1d3e86a649e5`, parent
fp32 provenance `mwprov_3144ef544e8be22d532f5f33`, commercial training grant `mtg_88553b5da439d4f8dc6c584a`).

The model trains on corpus `v0.9.5-compact` (manifest sha256 `ee08cd2c…220c`, `67,449,807` rows across `205` sources)
paired with the rebuilt global `DMSB1` dark-matter sidecar (`/mnt/mw/models/dark-matter/v0.9.5-compact-v2.dmsb1`,
`2,071,297,760` bytes, `64,728,054` unique canonical pairs). Gold-span geographic centroid resolution alongside direct register joins (with South Korea `juso-kr` restricted to
`"admin-span-only-legal"` under Road Name Address Act Art. 25(10)) raised dark-matter join coverage from `41.28%` to
`96.74%` (`65,255,631 / 67,451,334` rows) and passed the fail-closed coverage check across all `205` sources and `24`
`SUPPORT_TARGETS` (`JP` `100.00%`, `BR` `100.00%`, `MX` `99.38%`, `IN` `98.81%`, `CA` `98.24%`, `US` `98.14%`, `FR`
`97.20%`, `DE` `93.70%`, `GB` `91.33%`, `AU` `90.49%`, `ES` `85.11%`).

Relative to `v9.5.0`, the v14 architecture adds `byte_window = 48`, `case_ids`, `boundary_ids`, Sphere2Vec
`anchor_features[36]`, and an 8-channel `environment_head` using a 4-way softmax simplex over channels `2..6`
(`[urban_core_p, suburban_p, rural_p, uninhabited_p]`) and sigmoid quantiles on channels `0, 1, 6, 7`. Training ran on
the fused CUDA CRF, efficient-attention SDPA, and 3-worker CPU prefetch trainer (`9.12 steps/s`, `0.0 ms/step` batch
wait, `94–97%` GPU utilization, `35,555 MiB` peak VRAM, `~2h 37m` wall time).

The staged int8 graph (`/mnt/mw/training/v10.1.0-bytestem-v14-global-v095-s42/export/model-int8.onnx`, `23,023,641`
bytes) has md5 `730fd5ea5b9dd716857afa5b39cdc112` and sha256
`3b23ef51c4a2135ef9631260dfd14c800ef2fa216337a2e0af4b6a10a9edfb88`. The fp32 export
(`/mnt/mw/training/v10.1.0-bytestem-v14-global-v095-s42/export/model.onnx`, `90,744,997` bytes) has md5
`84aa161aa6e7129b60ea4b24802110c7` and sha256 `a85e841b6f8bf1a448c2671efd62841afb224f6010f3a8e4bc510ec9f763ba22`.

## 4. The confirmation read

`v10.1.0` read the five collections against `13.1.0` (`v9.5.0`) on 2026-12-27 on commit `6c171c1251` with
`--geocode --no-parse-cache` (`/mnt/mw/audits/v26-confirm/verdict-v26-v10.1.0.json`, paired report at
`/mnt/mw/audits/v26-confirm/heldout-v1010-paired-geocode.json`). The compiled Lean 4 certificate verifier accepted the
verdict (`certificate.verified: true`, `certificate.outcome: "pass"` via `mw-verify-verdict`). All **17 of 17 checks
pass** with zero failures and zero `insufficient_evidence` results.

| Check                  |  Rows | Groups | 13.1.0 |                    v10.1.0 |    Threshold | Outcome |
| ---------------------- | ----: | -----: | -----: | -------------------------: | -----------: | ------- |
| `objective`            | 8,951 |  8,951 | 0.9868 | +0.0007 [−0.0018, +0.0033] |    ≥ −0.0050 | `pass`  |
| `geocode`              | 8,951 |  8,951 | 0.8494 | +0.0006 [−0.0017, +0.0029] |    ≥ −0.0100 | `pass`  |
| `country-US`           | 1,000 |  1,000 | 0.9590 |                     0.9590 |       0.6000 | `pass`  |
| `country-FR`           | 1,000 |  1,000 | 0.9950 |                     0.9950 |       0.9000 | `pass`  |
| `country-GB`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-DE`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8500 | `pass`  |
| `country-IN`           |   953 |    953 | 0.9790 |                     0.9874 |       0.5000 | `pass`  |
| `country-ES`           | 1,000 |  1,000 | 0.9600 |                     0.9570 |       0.8000 | `pass`  |
| `country-IT`           | 1,000 |  1,000 | 0.9890 |                     0.9890 |       0.8000 | `pass`  |
| `country-AU`           | 1,000 |  1,000 | 0.9990 |                     1.0000 |       0.8000 | `pass`  |
| `country-NZ`           |   998 |    998 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `po_box_cedex` minimum | 4,000 |  4,000 | 0.9975 |                     0.9988 |       0.8500 | `pass`  |
| `po_box_cedex` loss    | 4,000 |  4,000 | 0.9975 | +0.0013 [−0.0004, +0.0029] | loss ≥ −0.05 | `pass`  |
| `venue_unit`           | 1,784 |  1,784 | 0.9910 |                     0.9922 |       0.8500 | `pass`  |
| `country_token`        | 1,731 |  1,731 | 1.0000 |                     1.0000 |       0.8500 | `pass`  |
| `postal_unit` minimum  |   956 |    956 | 0.9990 |                     0.9990 |       0.9000 | `pass`  |
| `postal_unit` loss     |   956 |    956 | 0.9990 |  0.0000 [−0.0044, +0.0044] | loss ≥ −0.01 | `pass`  |

Across all `17,466` `verified_unseen` confirmation rows, overall exact parse rose from `99.17%` to `99.24%` (`+0.07 pp`,
`22` fixes and `9` breaks). Gains were led by `in-nhp-hospital-directory` (`+0.84 pp`, `97.90%` to `98.74%`, `8` fixes
and `0` breaks across `953` unseen groups; `IN` geocode `+0.84 pp` from `71.67%` to `72.51%` on unseen rows and
`72.30%` to `73.10%` across all `1,000` geocoded rows), `invented-po-box-cedex` (`+0.20 pp`, `99.64%` to `99.84%`, `5`
fixes and `0` breaks), `spliced-sub-venue` (`+0.11 pp`, `99.10%` to `99.22%`, `3` fixes and `1` break), `gnaf` (`+0.10
pp`, `99.90%` to `100.00%`, `AU` geocode `98.90%` to `99.00%`), and `FR` geocode (`94.40%` to `94.50%`).

### Reported losses inside registered thresholds

- **`country-ES` exact parse (`−0.30 pp`, `0.9600` to `0.9570`):** `4` fixes and `7` breaks across `1,000` rows
  (`es-bizkaia` `98.20%` to `97.90%`, `2` fixes and `3` breaks on `333` rows; `es-navarra` `95.99%` to `95.32%`, `2`
  fixes and `4` breaks on `299` rows; `es-gipuzkoa` flat at `94.02%`). `ES` geocode moved from `92.50%` to `92.40%`
  (`−0.10 pp`, `4` fixes and `5` breaks).
- **`IT` geocode (`−0.40 pp`, `98.90%` to `98.50%`):** `0` fixes and `4` breaks across `1,000` geocoded rows while
  `rendered-it` exact parse held at `98.90%` (`0` fixes and `0` breaks).

### Stratified reporting by grouping axis (`verified_unseen`, `at = 2026-12-27`)

Non-blocking reporting across `@mailwoman/registry/groupings` full members represented in the `v26` confirmation draw:

| Axis                       | Grouping                  | Countries present                  |   Rows | Exact parse (13.1.0 → v10.1.0) | Geocode (13.1.0 → v10.1.0) |
| -------------------------- | ------------------------- | ---------------------------------- | -----: | -----------------------------: | -------------------------: |
| `EconomicClassificationID` | `imf-advanced`            | AU, CA, DE, ES, FR, GB, IT, NZ, US | 15,997 |      99.22% → 99.25% (+0.03pp) |  86.52% → 86.48% (−0.04pp) |
| `EconomicClassificationID` | `wb-high-income`          | AU, CA, DE, ES, FR, GB, IT, NZ, US | 15,997 |      99.22% → 99.25% (+0.03pp) |  86.52% → 86.48% (−0.04pp) |
| `EconomicClassificationID` | `wb-upper-middle-income`  | GE, JO, MX, PE, TR                 |    431 |    100.00% → 100.00% (+0.00pp) |                        n/a |
| `EconomicClassificationID` | `wb-lower-middle-income`  | IN, LB                             |  1,038 |      98.07% → 98.84% (+0.77pp) |  71.67% → 72.51% (+0.84pp) |
| `TradeUnionID`             | `eu` / `eurozone` / `eea` | DE, ES, FR, IT                     |  7,699 |      99.03% → 99.06% (+0.04pp) |  95.53% → 95.42% (−0.10pp) |
| `TradeUnionID`             | `apec`                    | AU, CA, MX, NZ, PE, US             |  6,605 |      99.30% → 99.30% (+0.00pp) |  70.61% → 70.65% (+0.03pp) |
| `TradeUnionID`             | `wto`                     | 15 members (all except LB)         | 17,381 |      99.17% → 99.24% (+0.07pp) |  84.94% → 85.00% (+0.06pp) |
| `ContinentID`              | `europe`                  | DE, ES, FR, GB, GE, IT, TR         |  9,645 |      99.18% → 99.23% (+0.05pp) |  96.06% → 95.98% (−0.08pp) |
| `ContinentID`              | `asia`                    | ES, GE, IN, JO, LB, TR             |  2,962 |      97.84% → 98.04% (+0.20pp) |  82.33% → 82.69% (+0.36pp) |
| `ContinentID`              | `north-america`           | CA, MX, US                         |  2,648 |      98.30% → 98.30% (+0.00pp) |  15.80% → 15.80% (+0.00pp) |
| `ContinentID`              | `oceania`                 | AU, FR, NZ, US                     |  8,297 |      99.30% → 99.35% (+0.05pp) |  76.56% → 76.61% (+0.05pp) |

## 5. Cross-script `environmentProfile` coherence and `NativeNeuralRunner` parity

Across a 25-address cross-script localization matrix executed through `NativeNeuralRunner` (`native-avx512vnni`,
`readByteStemModelBytes.nativeCompatible: true`), the 4-way softmax simplex held on every address (`max |sum − 1.0| =
1.212e-7`) and non-Latin and Latin renderings agreed on settlement regime:

| Input                                                  | Script | Urban | Suburb | Rural | Uninh. |    Sum | Built Q |
| ------------------------------------------------------ | ------ | ----: | -----: | ----: | -----: | -----: | ------: |
| `東京都渋谷区道玄坂1-2-3`                              | Kanji  | 0.996 |  0.001 | 0.002 |  0.000 | 1.0000 |   0.873 |
| `1-chōme-2 Dōgenzaka, Shibuya, Tokyo 150-0043, Japan`  | Latin  | 0.995 |  0.003 | 0.002 |  0.000 | 1.0000 |   0.956 |
| `北海道稚内市宗谷岬`                                   | Kanji  | 0.105 |  0.180 | 0.714 |  0.001 | 1.0000 |   0.322 |
| `Soya-misaki, Wakkanai, Hokkaido 098-6758, Japan`      | Latin  | 0.113 |  0.430 | 0.456 |  0.000 | 1.0000 |   0.104 |
| `서울특별시 강남구 테헤란로 152`                       | Hangul | 1.000 |  0.000 | 0.000 |  0.000 | 1.0000 |   0.873 |
| `152 Teheran-ro, Gangnam-gu, Seoul 06236, South Korea` | Latin  | 0.589 |  0.191 | 0.218 |  0.001 | 1.0000 |   0.594 |
| `北京市朝阳区建国门外大街1号`                          | Hanzi  | 1.000 |  0.000 | 0.000 |  0.000 | 1.0000 |   0.632 |
| `1 Jianguomenwai Ave, Chaoyang, Beijing`               | Latin  | 0.841 |  0.124 | 0.035 |  0.000 | 1.0000 |   0.886 |
| `西藏自治区那曲市双湖县`                               | Hanzi  | 0.335 |  0.233 | 0.430 |  0.002 | 1.0000 |   0.541 |
| `Shuanghu County, Nagqu, Tibet, China`                 | Latin  | 0.010 |  0.022 | 0.967 |  0.001 | 1.0000 |   0.119 |
| `10 Downing Street, London SW1A 2AA, UK`               | Latin  | 1.000 |  0.000 | 0.000 |  0.000 | 1.0000 |   0.926 |
| `Portree, Isle of Skye IV51 9BZ, UK`                   | Latin  | 0.088 |  0.315 | 0.598 |  0.000 | 1.0000 |   0.205 |
| `1 Martin Place, Sydney NSW 2000, Australia`           | Latin  | 0.954 |  0.023 | 0.022 |  0.001 | 1.0000 |   0.715 |
| `Queen Elizabeth Dr, Bondi Beach NSW 2026, Australia`  | Latin  | 0.918 |  0.034 | 0.046 |  0.002 | 1.0000 |   0.680 |
| `Todd Mall, Alice Springs NT 0870, Australia`          | Latin  | 0.068 |  0.128 | 0.781 |  0.023 | 1.0000 |   0.193 |
| `Great Barrier Reef`                                   | Latin  | 0.049 |  0.049 | 0.325 |  0.577 | 1.0000 |   0.154 |

Pure runner-to-runner parity between `NativeNeuralRunner` (`native-avx512vnni`) and `ONNXRunner` across the 25 addresses
(`245` tokens) measured `244 / 245` (`99.59%`) argmax token parity, `max |Δlogit| = 9.741e-2`, `max |Δenv| = 1.021e-2`,
and `3.55x` higher 6-way concurrent throughput (`1.139 ms/parse` vs `4.043 ms/parse` over `250` parses).

## 6. Companion batteries

- **`v9.0.0-base.json` promotion battery (int8, `/mnt/mw/audits/v26-confirm/eval-v900-base-int8/verdict.json`):**
  `PASS` (`18` of `18` floors passed, exit `0`, zero `tokenizer.model` warnings; `us.street` `81.5%` vs `79.5%` on
  `v9.5.0`, `us.locality` `91.7%` vs `90.2%`, `us.region` `93.9%` vs `92.4%`, `us.micro` `90.5%` vs `89.7%`,
  `us.postcode` `98.2%`, `us.country_homograph_f1` `96.2%`, `fr.postcode` `99.9%`, `fr.house_number` `99.4%`,
  `fr.region` `84.6%`, `de.native_locality` `90.9%` vs `89.5%` floor, `arena.perturb` `87.0%` vs `59.9%` floor,
  `fr.bare_street_intact` `100.0%`).
- **Paired `gauntlet --layer regression` (`1,500` committed cases, `1,119` counted on `6c171c1251`,
  `/mnt/mw/audits/v26-confirm/regression-1500.db`):** `13.1.0` `1,056 / 1,119` counted (`98` tracked newly-pass, `283`
  tracked failing) to `v10.1.0` **`1,063 / 1,119` counted (`16` fixed, `9` broken, net `+7`; `110` tracked newly-pass,
  `14` gained and `2` lost, net `+12`)**. Broken counted cases: `es-street-name-paseo-de-la-castellana`, `gb-op2-derry`,
  `gb-op2-four-seasons-cjk`, `ie-op2-letter-west`, `mn-kaddress-legacy-khoroolol`,
  `no-oslo-karl-johans-kongens-crossing`, `sg-han-singapore`, `za-f5-johannesburg-2000`, and `zw-thin-system-01`.
  Fixed counted cases include `as-cs-pago-pago`, `bf-thin-system-04`, `bf-thin-system-06`, `ci-thin-system-14`,
  `cr-thin-system-10`, `cr-thin-system-13`, `es-street-name-carrer-de-balmes`, `es-street-name-carrer-de-ferran`,
  `gb-op2-st-margarets-hope`, `hk-street-name-des-voeux-road-central`, `ie-op2-k-four-barbers`,
  `it-street-name-strada-della-repubblica`, `us-bare-admin-center-barnstead-nh`,
  `us-street-name-constitution-avenue-northwest`, `zw-thin-system-03`, and `zw-thin-system-15`.
- **Six-cohort interaction baseline (read-only diagnostic, `30 / 48` passing on both `13.1.0` and `v10.1.0`):**
  `exonym_script` `5/7` (`5/6` counted, `0/1` tracked), `bare_city_namesake` `13/21` (`13/13` counted, `0/8` tracked),
  `renamed_city` `0/1` (`0/1` tracked), `cross_border_pair` `8/10` (`8/10` tracked), `caller_locale_namesake` `2/5`
  (`2/5` tracked), and `contested_toponym` `2/4` (`2/4` tracked).
- **`famous-places.v0.jsonl` (`n = 760`):** `742 / 760` (`97.63%`) within tolerance (`652 / 760` exact parse), down `1`
  from `743 / 760` on `v9.5.0`.
- **Spot checks (`#2897`, `#1946`, `#3510`, `#2766`, `#1754`) and `#2992` multi-line parity:** `v10.1.0` matches
  `13.1.0` span-for-span on `Mariana Trench`, `Mount Kilimanjaro`, `Great Barrier Reef`, `Neusser Str. 12 Nippes 50733
  Köln`, `30 Rockefeller Plaza, New York, NY 10112`, `PO Box 1234, Springfield, IL 62701`, and `3 Impasse des Lilas, Le
  Bourg, 24200 Sarlat-la-Canéda`. On six single-line vs multi-line pairs across US, FR, GB, DE, and JP, `v10.1.0` and
  `13.1.0` both produced `6 / 6` exact single-line/multi-line matches.
