---
title: Release requirements v25 confirmation read for v9.5.0 global byte-stem
role: record
audience: maintainer
owner: evaluation
---

# Release requirements v25 confirmation read for v9.5.0 global byte-stem

Status: **registered, read once, `pass` (`17` of `17` checks pass, Lean 4 certificate verified)**.
`packages/mailwoman/tools/eval-harness/release/specs/release-requirements.v25.json` registers `13.0.0`
(`v9.4.0-bytestem-global-v094-s42`, sha256 `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`) as the
published identity, `v9.5.0-bytestem-global-v095-s42` seed 42 as the candidate (section 3), and five newly drawn
`v0.9.5` confirmation collections (section 2). `v9.5.0` read the confirmation role on 2026-12-19 on commit `0a4227dff3`
(section 4). `release/current-spec.ts` names `v25`. All 17 checks, thresholds, the served-locale-package inference rule,
the 95% Bonferroni group-clustered statistics, and scorer revision `24d48aec5c` are `v24`'s unchanged.

## 1. Why v25 exists

`v9.4.0` read `v24`'s confirmation collections against `12.2.0` on 2026-12-10, so section 6.5 of HOLDOUT_AND_EVALUATION
retired those collections. `v25` draws five fresh confirmation collections excluding all prior frozen collections under
`/mnt/mw/corpus/heldout/` and replaces the legacy `heldout-confirm-v0.8.24-in-unseen` (`632` rows across `384` groups)
with `heldout-confirm-v0.9.5-in-nhp` (`1,000` rows across `24` Indian states drawn from the choice-reserved National
Health Portal Hospital Directory, `in-health-1` / `in-nhp-hospital-directory`, under GODL-India). Every collection is
audited against both `v0.9.4-compact` and `v0.9.5-compact` with `--match-text` and `--match-address`.

`release/pass/proof.run.ts` under `v25` (`confirmation` role, `/mnt/mw/audits/v25-confirm/pass-proof-v25.json`) returned
`proven`: the synthetic candidate above published (`0.95` vs `0.85`) passed all `17` of `17` checks, and the synthetic
candidate equal to published (`0.85` vs `0.85`) failed.

## 2. The collections

Each collection sits under `/mnt/mw/corpus/heldout` with its overlap audit beside it
(`heldout-confirm-v0.9.5*.provenance-v095.json`). The overlap audits read every split of `v0.9.4-compact` and
`v0.9.5-compact` with folded text and address keys and class `20,574` of `20,600` rows `verified_unseen` (`26`
`known_overlap`: `3` group overlaps in `NZ`, `22` text overlaps in `IN` NHP against `v0.9.4-compact`, and `1` text
overlap in capabilities).

| Collection                                             |  Rows | How it was drawn                                                                                                                                   | Overlap audit                                           |
| ------------------------------------------------------ | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `heldout-confirm-v0.9.5@806bc48ab4810eb2`              | 7,000 | 1,000 address rows in each of AU, DE, ES, FR, GB, IT, and NZ (seed 2802) from `v14-confirm-b` with `rendered-nz` filtered against `v0.9.0-compact` | 6,997 `verified_unseen`, 3 `known_overlap` (NZ group)   |
| `heldout-confirm-v0.9.5-us@e51161a15c851d4a`           | 1,000 | 1,000 US `usgov-nppes` address rows in 1,000 groups (seed 2801) from `v14-confirm-b`                                                               | 1,000 `verified_unseen`                                 |
| `heldout-confirm-v0.9.5-in-nhp@98692663e7541816`       | 1,000 | 1,000 urban Indian hospital rows across 24 states from choice-reserved `in-nhp-hospital-directory` (`in-health-1`, GODL-India)                     | 978 `verified_unseen`, 22 `known_overlap` (v0.9.4 text) |
| `heldout-confirm-v0.9.5-capabilities@31bd9fb5cb20e33f` | 6,600 | Up to 600 rows per country across `spliced-sub-venue` and `spliced-country` from `v14-confirm-b`                                                   | 6,599 `verified_unseen`, 1 `known_overlap` (text)       |
| `heldout-confirm-v0.9.5-probes@303f99bfdffe65ae`       | 5,000 | `heldout/probes/build.run.ts` excluding all prior probe sets and both corpora                                                                      | 5,000 `verified_unseen`                                 |

The specification pins each collection by id, version, and rows sha256. The manifests sit on the data root beside their
rows, and their sha256 values are:

| Collection                            | Rows sha256     | Manifest sha256 |
| ------------------------------------- | --------------- | --------------- |
| `heldout-confirm-v0.9.5`              | `390f6eee…d278` | `9765f1b7…7579` |
| `heldout-confirm-v0.9.5-us`           | `470e39d5…86c3` | `97622dc8…f062` |
| `heldout-confirm-v0.9.5-in-nhp`       | `5ccf3d35…8549` | `3dc7a755…2e3a` |
| `heldout-confirm-v0.9.5-capabilities` | `feb009ab…24d0` | `4d3ff9a7…4318` |
| `heldout-confirm-v0.9.5-probes`       | `7efe4d40…4c50` | `cd786d8c…ff6e` |

## 3. The candidate

`v25`'s candidate is `v9.5.0-bytestem-global-v095-s42` seed 42
(`packages/corpus/data/training-configs/v9.5.0-bytestem-global-v095-s42.yaml`, resolved config sha256 `92265edc…d5d3`,
trained from scratch for 84,500 steps at batch 512 for 43,264,000 draws, run `mwrun_b4ee0eae73ac154482cb6acc`, signed
int8 provenance `mwprov_cc0e9d6f80915ae6731602fe`, parent fp32 provenance `mwprov_2bb95f4d85165420cc5c4702`, commercial
training grant `mtg_88553b5da439d4f8dc6c584a`). Corpus `v0.9.5-compact` (manifest sha256 `ee08cd2c…220c`, `67,449,807`
rows across `205` sources, `196` active sources and `247` admitted countries drawn in epoch 0, `66,810,545` train /
`262,688` val / `376,574` test rows) extends `v0.9.4-compact` by adding `overture-places-in` (`815,497` rows,
CDLA-Permissive-2.0 / Apache-2.0 / CC0), adding `rendered-in-register` (`23,612` rows, ODbL-1.0), and rebuilding
`osm-in` (`57,169` rows, ODbL-1.0) with Indian state-in-locality promotion, lifting India epoch draws `16.1x` from
`63,072` to `1,012,851` with `876` held-out folded-text overlaps removed before splitting.

The staged int8 graph (`/mnt/mw/training/v9.5.0-bytestem-global-v095-s42/export/model-int8.onnx`, `22,989,408` bytes)
has md5 `b57ed04a6ad1ad2e3c5d240a986e01a7` and sha256
`003cf2429eed56047308085b3baf49484d4340e958afb9117a80e65bf7c86de3`. The fp32 export
(`/mnt/mw/training/v9.5.0-bytestem-global-v095-s42/export/model.onnx`, `90,623,521` bytes) has md5
`d804a66e687f29dd9d781246866352f5` and sha256 `a4269e0440feb88ec77745e6a813571e97d1558c8c8381cca801f7932ddb42ec`.

## 4. The confirmation read

`v9.5.0` read the five collections against `13.0.0` (`v9.4.0`) on 2026-12-19 on commit `0a4227dff3` with
`--geocode --no-parse-cache` (`/mnt/mw/audits/v25-confirm/verdict-v25-v9.5.0.json`, paired report at
`/mnt/mw/audits/v25-confirm/heldout-v095-paired-geocode.json`). The compiled Lean 4 certificate verifier accepted the
verdict (`certificate.verified: true`, `certificate.outcome: "pass"` via `mw-verify-verdict`). All **17 of 17 checks
pass** with zero failures and zero `insufficient_evidence` results.

| Check                  |  Rows | Groups | 13.0.0 |                     v9.5.0 |    Threshold | Outcome |
| ---------------------- | ----: | -----: | -----: | -------------------------: | -----------: | ------- |
| `objective`            | 8,975 |  8,975 | 0.8970 | +0.0891 [+0.0844, +0.0938] |    ≥ −0.0050 | `pass`  |
| `geocode`              | 8,975 |  8,975 | 0.7939 | +0.0549 [+0.0484, +0.0613] |    ≥ −0.0100 | `pass`  |
| `country-US`           | 1,000 |  1,000 | 0.9680 |                     0.9670 |       0.6000 | `pass`  |
| `country-FR`           | 1,000 |  1,000 | 0.9970 |                     0.9970 |       0.9000 | `pass`  |
| `country-GB`           | 1,000 |  1,000 | 0.9990 |                     0.9990 |       0.8000 | `pass`  |
| `country-DE`           | 1,000 |  1,000 | 0.9980 |                     0.9980 |       0.8500 | `pass`  |
| `country-IN`           |   978 |    978 | 0.1656 |                     0.9703 |       0.5000 | `pass`  |
| `country-ES`           | 1,000 |  1,000 | 0.9590 |                     0.9590 |       0.8000 | `pass`  |
| `country-IT`           | 1,000 |  1,000 | 0.9860 |                     0.9840 |       0.8000 | `pass`  |
| `country-AU`           | 1,000 |  1,000 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `country-NZ`           |   997 |    997 | 1.0000 |                     1.0000 |       0.8000 | `pass`  |
| `po_box_cedex` minimum | 4,000 |  4,000 | 0.9985 |                     0.9980 |       0.8500 | `pass`  |
| `po_box_cedex` loss    | 4,000 |  4,000 | 0.9985 | −0.0005 [−0.0026, +0.0016] | loss ≥ −0.05 | `pass`  |
| `venue_unit`           | 1,749 |  1,749 | 0.9949 |                     0.9931 |       0.8500 | `pass`  |
| `country_token`        | 4,850 |  4,850 | 0.9994 |                     0.9998 |       0.8500 | `pass`  |
| `postal_unit` minimum  |   956 |    956 | 0.9990 |                     0.9990 |       0.9000 | `pass`  |
| `postal_unit` loss     |   956 |    956 | 0.9990 |  0.0000 [−0.0080, +0.0080] | loss ≥ −0.01 | `pass`  |

Across all `20,574` `verified_unseen` confirmation rows, overall exact parse rose from `95.49%` to `99.29%` (`+3.80 pp`,
`800` fixes and `19` breaks), driven by `in-nhp-hospital-directory` rising `+80.47 pp` (`16.56%` to `97.03%`, `787`
fixes and `0` breaks across `978` independent groups). On geocoded confirmation rows (`n = 9,000`), `IN` geocode
outcome rose `+49.90 pp` (`20.00%` to `69.90%`), `ES` rose `+0.60 pp` (`93.20%` to `93.80%`), and `AU` rose `+0.10 pp`
(`98.50%` to `98.60%`).

### Reported losses inside registered thresholds

- **`country-IT` exact parse (`−0.20 pp`, `0.9860` to `0.9840`):** `0` fixes and `2` breaks across `1,000` rows. `IT`
  geocode moved from `98.50%` to `98.40%` (`−0.10 pp`).
- **`venue_unit` (`−0.17 pp`, `0.9949` to `0.9931`):** `1` fix and `4` breaks across `1,749` `spliced-sub-venue` rows.
- **`country-US` exact parse (`−0.10 pp`, `0.9680` to `0.9670`):** `0` fixes and `1` break across `1,000` `usgov-nppes`
  rows. `US` geocode moved from `17.90%` to `17.80%` (`−0.10 pp`).
- **`po_box_cedex` (`−0.05 pp`, `0.9985` to `0.9980`, CI `[−0.0026, +0.0016]`):** `3` fixes and `5` breaks across
  `2,500` `invented-po-box-cedex` rows (`invented-postal-guideline` held at `100.00%` across `1,500` rows).
- **`FR` geocode (`−0.10 pp`, `95.30%` to `95.20%`):** `FR` exact parse held at `99.70%` (`1` fix and `1` break across
  `1,000` `ban` rows).
- **`es-bizkaia` sub-source (`−0.88 pp`, `97.94%` to `97.05%`, `2` fixes and `5` breaks across `339` rows):** offset by
  `es-navarra` (`+0.95 pp`, `95.27%` to `96.21%`, `4` fixes and `1` break across `317` rows), leaving `country-ES` flat
  at `0.9590` and raising `ES` geocode `+0.60 pp` (`93.20%` to `93.80%`).

## 5. Companion batteries

- **`v9.0.0-base.json` promotion battery (int8, `/mnt/mw/runs/v9.5.0-bytestem-global-v095-s42/eval-v900-base-int8/verdict.json`):**
  `PASS` (`18` of `18` floors passed, exit `0`; `fr.postcode` `99.9%` vs `98.8%` floor, `us.postcode` `98.2%`,
  `us.micro` `89.7%`, `us.locality` `90.2%`, `us.region` `92.4%`, `us.street` `79.5%`, `de.native_locality` `91.6%`,
  `arena.perturb` `88.0%`, `fr.bare_street_intact` `100.0%`).
- **Paired `gauntlet --layer regression` (`1,107` counted cases on `0a4227dff3` with `candidate-global-2026-12-18a.db`):**
  `13.0.0` `1,045 / 1,107` counted (`97` tracked newly-pass) to `v9.5.0` **`1,046 / 1,107` counted (`13` fixed
  including `in-contrast-sector-street`, `12` broken, net `+1`; `88` tracked newly-pass, `3` gained and `12` lost)**.
  Broken counted cases include four `zw-thin-system-*` Zimbabwe rows (`01`, `03`, `10`, `15`), `am-thin-system-07`,
  `bf-thin-system-04`, `cr-thin-system-13`, `es-street-name-carrer-de-balmes`, `ie-op2-k-four-barbers`,
  `it-street-name-strada-della-repubblica`, `us-bare-admin-center-barnstead-nh`, and
  `us-street-name-constitution-avenue-northwest`. Zero India cases regressed.
- **`famous-places.v0.jsonl` (`n = 760`):** `743 / 760` (`97.76%`) exact parity across every category (`0`
  regressions).
- **India open-data competitive benchmark (`n = 947` coordinate-grounded NHP hospitals across `14` states, bare
  `countryScope: "none"`):** On `candidate-global-2026-12-18a.db` (`2026-12-18` gazetteer), `mailwoman-plus-osm` rose from `26.61%` (`252/947`) at
  `<= 1 km` and `67.48%` (`639/947`) at `<= 5 km` on `13.0.0` (`median 2.41 km`) to **`28.19%` (`267/947`) at `<= 1 km`,
  `72.44%` (`686/947`) at `<= 5 km`, and `95.99%` (`909/947`) at `<= 25 km` (`0` empty, `median 2.12 km`)** on
  `v9.5.0`, ahead of full-planet `photon-1.3.0` (`25.77%` at `<= 1 km`, `53.85%` at `<= 5 km`, `65.68%` at `<= 25 km`,
  `296` empty). `mailwoman-permissive` (zero OSM) rose from `19.22%` (`182/947`) at `<= 1 km` and `62.30%` (`590/947`)
  at `<= 5 km` on `13.0.0` (`median 3.04 km`) to **`21.54%` (`204/947`) at `<= 1 km`, `69.17%` (`655/947`) at `<= 5 km`,
  and `96.09%` (`910/947`) at `<= 25 km` (`0` empty, `median 2.70 km`)** on `v9.5.0`.
