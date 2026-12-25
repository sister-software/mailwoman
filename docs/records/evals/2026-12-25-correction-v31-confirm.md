---
title: Latin correction promotion confirmation read on correction-splits-v3.1
role: record
audience: maintainer
owner: evaluation
---

# Latin correction promotion confirmation read on `correction-splits-v3.1`

Status: **single-use confirmation read completed on 2026-12-25. Latin promoted (`promotedScripts: ["Latin"]`,
`heldScripts: []`). Top-level verdict `insufficient_evidence` solely from five tail-script clean counts and zero
non-Latin `FIX` emissions.**

This record documents the Checkpoint 3 confirmation evaluation of `correction-ranker-v6.json`, `span-embed-v1.mwn1`, and
`span-embed-v1-by-country-v2/` on the unseen single-use confirmation split
`/mnt/mw/eval/correction-splits/v3.1/confirm.jsonl` (`60,765` rows across `60,567` independent clusters) executed on
commit `e8b28e1d9e` (`e8b28e1d9e20ba49c3af18c1d94beb988d0a0b47`). After this confirmation read, the operator
authorized enabling `learnedRanker`, `neuralSpanRetrieval`, and `autoDiscoverCorrectionArtifacts` by default for Latin
correction while keeping `corruptionHeadRouting: false` (Decision 3A) and keeping non-Latin automatic `FIX`
unpromoted.

## 1. Dataset and isolation audit

`correction-splits-v3.1@0f92802ce83822bd` (`createdAt: 2026-12-25T08:44:53.641Z`, seed
`correction-splits-v3-unseen-2026-12-25`, split ratio `0.25` dev / `0.75` confirm) derives from
`correction-splits-v3@1e47040825794c31` by uniformly applying PR P's Mailwoman-free `utf8_mojibake` register triage
(`packages/mailwoman/tools/eval-harness/correction/adjudicate/register/triage.ts` on commit `e8b28e1d9e`) to clean rows
across both `dev.jsonl` and `confirm.jsonl` without inspecting any confirmation row text. The triage quarantined `54`
Italian Latin clean rows containing double-encoded UTF-8 mojibake (`7` from `dev.jsonl`, reducing `20,262` rows to
`20,255`; `47` from `confirm.jsonl`, reducing `60,812` rows to `60,765`). Every non-clean row and every non-mojibake
clean row remains byte-identical to `correction-splits-v3`.

`/mnt/mw/eval/correction-splits/v3.1/AUDIT_RECEIPT.json` confirms zero overlap across every split boundary and zero
ODbL-1.0 leakage (`zeroODbLVerified: true`):

- `v3.1/dev` vs. `v3.1/confirm`: `0` group, `0` folded-text, and `0` address-key collisions.
- `v3.1/confirm` vs. `v2/*` and `v2.1/*`: `0` case-ID, `0` folded-text, `0` address-key, and `0` entity-group
  collisions.
- `v3.1/dev` vs. `v2/*` and `v2.1/*`: `0` case-ID, `0` folded-text, `0` address-key, and `0` entity-group collisions.
- Clean script power audit (`maxErrorRate = 0.002`, `confidence = 0.95`, required `n >= 1,497` independent clean
  clusters): `8` scripts sufficient (`Latin`, `Arabic`, `Han`, `Numeric`, `Cyrillic`, `Japanese`, `Devanagari`,
  `Hangul`) and `5` tail scripts below threshold (`Hebrew` `n = 3`, `Greek` `n = 1`, `Telugu` `n = 1`, `Malayalam`
  `n = 0`, `Thai` `n = 0`).
- Hard-negative audit (`minConfirmHardNegatives = 500`): `2,270` independent `absent_from_register` clusters plus `434`
  `ambiguous` queries (`2,704` total hard negatives in `confirm.jsonl`; `901` in `dev.jsonl`).

## 2. Evaluated artifact tuple and SHA-256 digests

Every evaluation run used parser `v13.1.0`, routing policy `stage6b-opt-in-v2`, `retrievalTopK = 8`,
`neuralSpanRetrievalExecuted = true`, and `corruptionHeadVersion = null` (`corruptionHeadRouting = false`).
`correction-ranker-v6.json` uses feature schema v4 (`26` features), `fixThreshold = 0.9488`, `confirmThreshold = 0.45`,
and `minDistinguishabilityMargin = 0.15`.

| Artifact                         | Path                                                                         | SHA-256                                                            |
| -------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| GBDT ranker v6                   | `/mnt/mw/models/correction-ranker-v6.json`                                   | `18a30fe384073d635ddd28302ea7d351a553ac08f5c2cfbf15fe80efe295975a` |
| Span embedder v1                 | `/mnt/mw/models/span-embed-v1.mwn1`                                          | `a9ed98653bf0a0fa6edbb5f2ef1a93f8dfd3fd7b96c991d0e49f4e66caceca59` |
| Per-country RBQ1 + RBM1 manifest | `/mnt/mw/models/span-embed-v1-by-country-v2/manifest.json`                   | `c486d90605eee946cfefe149abd56fd1d7348cffd815ad9e6c9f707f211b5b81` |
| Split `v3.1/dev.jsonl`           | `/mnt/mw/eval/correction-splits/v3.1/dev.jsonl`                              | `611fbd25fde429b59e8e03a28548ebe2eb546b1958d111dcaa9db472ef624d16` |
| Split `v3.1/confirm.jsonl`       | `/mnt/mw/eval/correction-splits/v3.1/confirm.jsonl`                          | `311c2bc257afb31a0d746ed176093fcb1d8e5945fa16fb02d9b169ae501b49f2` |
| Audit receipt                    | `/mnt/mw/eval/correction-splits/v3.1/AUDIT_RECEIPT.json`                     | `f5eed765a38d1f71ce567292cb006b8a26acf0f2bec203a39f2c77c1435a5151` |
| Dev Checkpoint 3 report          | `/mnt/mw/eval/correction-splits/v3.1/checkpoint3-v6-v31-dev-report.json`     | `a6612b7627336c59a3f9262c8da25eaedbc931476d2dd89b73db3c89cbd0c162` |
| Confirm Checkpoint 3 report      | `/mnt/mw/eval/correction-splits/v3.1/checkpoint3-v6-v31-confirm-report.json` | `419d767911da2b4d5ed4c38ac92ed08114628af5b30dcfe7b0ce8325419a1f2d` |

## 3. Dev versus single-use confirmation comparison

| Metric                                                | `v3.1/dev.jsonl` (`20,255` rows)            | `v3.1/confirm.jsonl` (`60,765` rows)         | Promotion requirement                       |
| ----------------------------------------------------- | ------------------------------------------- | -------------------------------------------- | ------------------------------------------- |
| `promotedScripts`                                     | `["Latin"]`                                 | `["Latin"]`                                  | `["Latin"]`                                 |
| `heldScripts`                                         | `[]`                                        | `[]`                                         | `[]`                                        |
| Total & Latin `FIX` precision                         | `298 / 298` (`100.00%`)                     | `855 / 858` (`99.65%`)                       | `>= 98.00%`                                 |
| Semantic `FIX` precision                              | `219 / 219` (`100.00%`)                     | `655 / 658` (`99.54%`)                       | Reported beside total                       |
| Enrichment `FIX` precision                            | `79 / 79` (`100.00%`)                       | `200 / 200` (`100.00%`)                      | Reported beside total                       |
| Eligible positive recall (`isFixEligible`)            | `211 / 244` (`86.48%`)                      | `644 / 746` (`86.33%`)                       | No blanket refusal                          |
| Hard-negative discrimination                          | `901 / 901` (`100.00%`, `0` wrong `FIX`)    | `2,704 / 2,704` (`100.00%`, `0` wrong `FIX`) | Pass (`0` wrong `FIX`es)                    |
| Clean Latin clusters erroneous                        | `0 / 14,115` (`ub95 = 0.000212`)            | `2 / 42,317` (`ub95 = 0.000149`)             | `ub95 < 0.002`                              |
| Exact-path learned calls (6 counters)                 | `0 / 10,422` (`zeroOverheadVerified: true`) | `0 / 31,183` (`zeroOverheadVerified: true`)  | `0` calls on exact path                     |
| Ranker-vetoed queries (`rankerVetoSummary`)           | `0`                                         | `0`                                          | Reported explicitly                         |
| Work-budget truncations (det / learned)               | `618` / `759`                               | `1,917` / `2,305`                            | Bounded (`<= 64` queries, `<= 8` fallbacks) |
| Warm latency (`n = 500` single-process timing sample) | p50 `39.29 ms`, p95 `179.01 ms`             | p50 `24.18 ms`, p95 `119.17 ms`              | Recorded in receipt                         |
| Cold latency (`n = 16` initial timing rows)           | p50 `77.47 ms`, p95 `664.81 ms`             | p50 `38.75 ms`, p95 `1,153.00 ms`            | Recorded in receipt                         |

On `v3.1/confirm.jsonl`, `ScopedRBQ1IndexMap` held at most `16` resident countries (`35,021,298` bytes loaded:
`22,859,264` bytes `RBQ1` + `12,162,034` bytes `RBM1`), recorded `155` cache hits, `29` misses, `13` evictions, and
`44.90%` fallback frequency across the `253`-country (`1,337,177`-record) manifest. All six exact-path counters
(`gbdtRankerCalls`, `spanEmbedCalls`, `rabitqBlobReads`, `detailDBReads`, `constrainedDecodeCalls`, `rankerVetoCalls`)
measured `0` across all `31,183` deterministic exact-match queries.

## 4. Per-script clean-cluster and promotion table (`v3.1/confirm.jsonl`)

Every high-power script (`n >= 1,497` independent clean clusters) passed its clean erroneous-edit upper bound
(`ub95 < 0.002`) with zero errors across all seven non-Latin high-power scripts.

| Script       | Clean queries | Independent clusters | Erroneous clusters | Clean `ub95` | Clean bound             | `FIX` (`correct/total`) | Hard negatives (`pass/total`) | Script verdict          |
| ------------ | ------------: | -------------------: | -----------------: | -----------: | ----------------------- | ----------------------: | ----------------------------: | ----------------------- |
| `Latin`      |        42,508 |               42,317 |                  2 |     0.000149 | `pass`                  |  `855 / 858` (`99.65%`) |               `2,164 / 2,164` | `pass` (promoted)       |
| `Arabic`     |         2,106 |                2,106 |                  0 |     0.001421 | `pass`                  |                 `0 / 0` |                   `135 / 135` | `insufficient_evidence` |
| `Han`        |         2,104 |                2,104 |                  0 |     0.001423 | `pass`                  |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Numeric`    |         2,103 |                2,103 |                  0 |     0.001423 | `pass`                  |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Cyrillic`   |         2,102 |                2,101 |                  0 |     0.001425 | `pass`                  |                 `0 / 0` |                   `135 / 135` | `insufficient_evidence` |
| `Japanese`   |         2,101 |                2,101 |                  0 |     0.001425 | `pass`                  |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Devanagari` |         2,100 |                2,100 |                  0 |     0.001426 | `pass`                  |                 `0 / 0` |                   `135 / 135` | `insufficient_evidence` |
| `Hangul`     |         2,100 |                2,100 |                  0 |     0.001426 | `pass`                  |                 `0 / 0` |                   `135 / 135` | `insufficient_evidence` |
| `Hebrew`     |             3 |                    3 |                  0 |     0.631597 | `insufficient_evidence` |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Greek`      |             1 |                    1 |                  0 |     0.950000 | `insufficient_evidence` |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Telugu`     |             1 |                    1 |                  0 |     0.950000 | `insufficient_evidence` |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Malayalam`  |             0 |                    0 |                  0 |          n/a | `insufficient_evidence` |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |
| `Thai`       |             0 |                    0 |                  0 |          n/a | `insufficient_evidence` |                 `0 / 0` |                       `0 / 0` | `insufficient_evidence` |

Top-level `verdict` is `insufficient_evidence` for two non-failure reasons:

1. Five tail-script clean rows (`Hebrew` `n = 3`, `Greek` `n = 1`, `Telugu` `n = 1`, plus `0` clean rows in `Malayalam`
   and `Thai`) fall below the `n >= 1,497` cluster requirement needed to bound a zero-error rate under `0.002` at 95%
   confidence.
2. Zero automatic `FIX` decisions were emitted on any non-Latin script, so per-script `FIX` precision cannot be
   established for non-Latin scripts.

Zero scripts failed (`heldScripts: []`), and `Latin` passed every promotion requirement (`promotedScripts: ["Latin"]`).

## 5. All three `v3.1/confirm.jsonl` `FIX` false positives

Every `FIX` false positive on `v3.1/confirm.jsonl` (`3 / 858`, all `Latin` `address_point` semantic `FIX`es) came from
both deterministic and learned arms identically (`/mnt/mw/eval/correction-splits/v3.1/confirm-v6-fp-diagnostics.jsonl`):

| Country & Case ID                                                                        | Input                                                                        | Expected components                                                                                                                   | Observed edit                                                                                                    | Reason & clean-semantic flag                                              |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `AU` `heldout-confirm-v0.8.20:au-acnc-register:au-acnc-register-363d144657b9+case-lower` | `20 a wilson st, maroubra nsw 2035`                                          | `house_number: "20"`, `street: "a wilson st"`, `locality: "maroubra"`, `region: "nsw"`, `postcode: "2035"`                            | `house_number`: `"20 A"` -> `"20a"` (`house_number_respelled`)                                                   | `address_point_house_number_mismatch:20a!=20` (`cleanSemanticFix: false`) |
| `ES` `heldout-confirm-v0.9.1:es-navarra:es-navarra-AD.Address.168449`                    | `PLAZA RAFAEL ALBERTI / RAFAEL ALBERTI PLAZA, 12, 31010 Barañáin / Barañain` | `street: "PLAZA RAFAEL ALBERTI / RAFAEL ALBERTI PLAZA"`, `house_number: "12"`, `postcode: "31010"`, `locality: "Barañáin / Barañain"` | `street`: `"PLAZA RAFAEL ALBERTI / RAFAEL ALBERTI PLAZA"` -> `"PLAZA RAFAEL ALBERTI"` (`street_canonical_alias`) | `clean_semantic_fix_street` (`cleanSemanticFix: true`)                    |
| `IT` `heldout-confirm-v0.9.3:rendered-it:rendered-it-3ed0b0ee2136#5931d1560ca3`          | `Via Nicolo' Macchiavelli 12, 95029 TRECASTAGNI`                             | `street: "Via Nicolo' Macchiavelli"`, `house_number: "12"`, `postcode: "95029"`, `locality: "TRECASTAGNI"`                            | `street`: `"Via Nicolo' Macchiavelli"` -> `"VIA NICCOLO' MACHIAVELLI"` (`street_fuzzy_edit1`)                    | `clean_semantic_fix_street` (`cleanSemanticFix: true`)                    |

## 6. Ranker-veto observation (`0` vs. `24`)

On `v3.1/confirm.jsonl`, `rankerVetoSummary.totalVetoedQueries` measured `0` (`0` clean, `0` needs-correction, `0`
hard-negative, `0` hard-invariant blocks), so the deterministic and learned arms reported the same `855 / 858` `FIX`
counts. On the earlier spent split `v2.1/confirm.jsonl`
(`/mnt/mw/eval/correction-splits/v2.1/checkpoint3-v6-v21-confirm-report.json`), the same `correction-ranker-v6.json`
artifact vetoed `24` queries (`21` clean, `3` needs-correction; `21` `no_match_won`, `2` `below_confirm_threshold`, `1`
`below_fix_threshold`; `22` Latin, `2` Greek), lowering `FIX` count from `1,120` deterministic (`973` correct, `86.88%`)
to `1,096` learned (`971` correct, `88.59%`). The drop from `24` vetoes to `0` reflects PR O and PR P register-based
clean-row triage removing conflicted and corrupted clean rows plus prior deterministic standardization guards, leaving
only three `address_point` `FIX` false positives whose candidate space sits outside the WOF admin ranker candidate list.

## 7. Scope of default-on promotion

PR Q (`feat/promote-latin-correction-default-on`) enables the promoted Latin correction defaults in `packages/mailwoman`:

- `GEOCODE_SWITCH_DEFAULTS`: `learnedRanker: true`, `neuralSpanRetrieval: true`, `corruptionHeadRouting: false`
  (Decision 3A).
- `GEOCODE_SESSION_DEFAULTS`: `autoDiscoverCorrectionArtifacts: true`, `learnedRanker: true`,
  `neuralSpanRetrieval: true`, `corruptionHeadRouting: false`.
- Default script scope (`DEFAULT_PROMOTED_CORRECTION_SCRIPTS = ["Latin"]`): non-Latin automatic `FIX` isn't promoted
  and non-Latin queries stay deterministic by default unless explicitly opted in via `allowedScripts` or a future
  promoted artifact's `allowedScripts` allowlist.
- Graceful degradation: when `$MAILWOMAN_DATA_ROOT/models/` is absent or lacks local correction artifacts, session
  creation and geocoding degrade to deterministic resolution without throwing, logging warnings, capturing
  unnecessary Viterbi state, or consuming fallback work-budget passes.
- Worker runtime (`packages/engine-worker`): `neuralSpanRetrieval` stays opt-in (`false`) because `engine-worker`
  doesn't yet bundle `span-embed-v1.mwn1` or `correction-ranker-v6.json`.
