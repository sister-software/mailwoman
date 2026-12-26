---
title: Cross-script CONFIRM evaluation and ranker v7 dev receipt
role: record
audience: maintainer
owner: evaluation
---

# Cross-script `CONFIRM` evaluation and ranker v7 dev receipt

Status: **development-split evaluation completed on 2026-12-26. All `confirm.jsonl` splits (`v2`, `v2.1`, `v3`, `v3.1`,
and `v4-cross-script`) remain untouched and unspent. Default artifact discovery stays on `correction-ranker-v6.json`
(schema v4) and `DEFAULT_PROMOTED_CORRECTION_SCRIPTS` remains `["Latin"]` pending operator promotion review.**

This record reports development-split results for ranker schema v5 (`correction-ranker-v7.json`, `31` features) and the
disjoint zero-ODbL cross-script dataset `correction-splits-v4-cross-script@37c8ff7b49354c80` against baseline
`correction-ranker-v6.json` (schema v4, `26` features). Both ranker arms ran with parser `v13.1.0`,
`span-embed-v1.mwn1`, `span-embed-v1-by-country-v2/` (`253` countries, `1,337,177` zero-ODbL records), `topK = 8`,
`allowConfirmSuggestions = true`, and `DEFAULT_PROMOTED_CORRECTION_SCRIPTS = ["Latin"]`.

## 1. Schema v5 features and training summary

Schema v5 extends schema v4 (`26` features) with five script-aware columns (`31` total) while keeping schema v1–v4
artifact loading and `26`-column feature extraction unchanged:

- `isCrossScriptExonymMatch`: `1` when query and candidate scripts differ and either `matchedAlias` is true or
  `embedCosine >= 0.72`.
- `isOrthographicVariantFoldMatch`: `1` when query and candidate match after orthographic folding (`foldHanVariants`,
  `foldJapaneseVariants`, `foldArabicPersian`, `foldLatinNonNFKD`, NFKD diacritic fold) while differing before folding.
- `isCrossScriptTransliteration`: `1` when query and candidate scripts differ and `embedCosine > 0`.
- `scriptNormalizedEditRatio`: `1 - scriptAwareNormalizedEditDistance` in `[0, 1]` using NFD Jamo for Hangul, blended
  codepoint edit and character-bigram Dice similarity for Latin pairs, and folded codepoint edit similarity otherwise.
- `inputIsValidInGazetteer`: `1` for a non-exact candidate when another distinct in-scope candidate at the same admin
  level matches the unmodified query span.

`correction-ranker-v7.json` trained on combined zero-ODbL `v2/train.jsonl` + `v4-cross-script/train.jsonl`
(`47,569` rows kept after dropping `7,802` non-zero-ODbL rows from `v2`, yielding `32,564` eligible queries) and
calibrated on combined zero-ODbL `v2/calibration.jsonl` + `v4-cross-script/calibration.jsonl` (`17,927` rows kept after
dropping `2,826` non-zero-ODbL rows from `v2`, yielding `12,333` eligible queries split `6,166` fit and `6,167` select
across disjoint entity clusters). Calibration produced `ECE: 0.0652 -> 0.0375`, `Brier: 0.1038 -> 0.0991`,
`allowFix: true`, `fixThreshold: 0.8034` (`100.00%` precision across `64` support queries), and
`confirmThreshold: 0.45` (`85.07%` confirm-only precision). Compact JSON size is `89,097` bytes (`171,218` bytes
formatted).

## 2. Dataset `v4-cross-script` and artifact SHA-256 digests

`correction-splits-v4-cross-script@37c8ff7b49354c80` contains `3,791` zero-ODbL cases partitioned across `train`
(`1,327`), `calibration` (`569`), `dev` (`835`), and held-back unspent `confirm` (`1,060`). Every row passes
`checkZeroODbLRankerSplitRow`, internal overlap audit reports `0` collisions, and cross-version overlap audit against
`553,731` rows across `14` split files in `v2`, `v2.1`, `v3`, and `v3.1` reports `0` case-ID, `0` folded-text, `0`
address-key, and `0` entity-group collisions. Native hard-negative counts are `JP` (`123` in `dev`, `181` in `confirm`)
and `TW` (`150` in `dev`, `166` in `confirm`), verified against `/mnt/mw/db/addresses/jp/`, `/mnt/mw/db/addresses/tw/`,
`postcode-locality-jp.db`, and `postcode-locality-tw.db`.

| Artifact                                  | Path                                                                             | SHA-256                                                            |
| ----------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| GBDT ranker v6 (schema v4)                | `/mnt/mw/models/correction-ranker-v6.json`                                       | `18a30fe384073d635ddd28302ea7d351a553ac08f5c2cfbf15fe80efe295975a` |
| GBDT ranker v7 (schema v5)                | `/mnt/mw/models/correction-ranker-v7.json`                                       | `68fbd57a0ab9744c6b9925ae97fa5be846c5d5538847b9541c41db2464bceb10` |
| Ranker v7 train report                    | `/mnt/mw/models/ranker-v7-train-report.json`                                     | `fbbf8578b3e7a1957a876d66ee0eb1582e5a912b8235c8b6d6a1b61524b0189f` |
| Span embedder v1                          | `/mnt/mw/models/span-embed-v1.mwn1`                                              | `a9ed98653bf0a0fa6edbb5f2ef1a93f8dfd3fd7b96c991d0e49f4e66caceca59` |
| RBQ1 + RBM1 manifest                      | `/mnt/mw/models/span-embed-v1-by-country-v2/manifest.json`                       | `c486d90605eee946cfefe149abd56fd1d7348cffd815ad9e6c9f707f211b5b81` |
| `v3.1/dev.jsonl`                          | `/mnt/mw/eval/correction-splits/v3.1/dev.jsonl`                                  | `611fbd25fde429b59e8e03a28548ebe2eb546b1958d111dcaa9db472ef624d16` |
| Check A `v7` dev report                   | `/mnt/mw/eval/correction-splits/v3.1/checkpoint3-v7-v31-dev-report.json`         | `d713f5bbfe7926dbf3bcfd1ea6a5ec4a3560e59c9b5999b38e8e3dbf1fe15181` |
| `v4-cross-script/dev.jsonl`               | `/mnt/mw/eval/correction-splits/v4-cross-script/dev.jsonl`                       | `7057f82b0d8e6cac6b39c9b0925d9e508226b6c6761b9c271dc16fab16639be8` |
| `v4-cross-script/confirm.jsonl` (unspent) | `/mnt/mw/eval/correction-splits/v4-cross-script/confirm.jsonl`                   | `5ca9fea62a9fc83702f227c2bbf73996996414f4261fea33c7d462b70f19869e` |
| `v4-cross-script/MANIFEST.json`           | `/mnt/mw/eval/correction-splits/v4-cross-script/MANIFEST.json`                   | `477b8fcec3b39c109ea16420bc58959940f12985dd3e14c8ddb6239bd1176226` |
| `v4-cross-script/AUDIT_RECEIPT.json`      | `/mnt/mw/eval/correction-splits/v4-cross-script/AUDIT_RECEIPT.json`              | `764e1a7f3e09c9276bd886534264182c3a5b2355735a34d5d935ec2fc86207d0` |
| Check B paired dev report                 | `/mnt/mw/eval/correction-splits/v4-cross-script/paired-v6-vs-v7-dev-report.json` | `3030401bff35200f0ff54f780c0710b80e8a65b0de31e057a584b99f4187a8e4` |

## 3. Check A: Latin regression check on `v3.1/dev.jsonl` (`20,255` rows)

`correction-ranker-v7.json` matched `correction-ranker-v6.json` on every Latin `FIX`, hard-negative, clean-cluster, and
exact-path metric on `/mnt/mw/eval/correction-splits/v3.1/dev.jsonl`:

| Metric                                     | `v6` (`v3.1/dev.jsonl`)                     | `v7` (`v3.1/dev.jsonl`)                     |
| ------------------------------------------ | ------------------------------------------- | ------------------------------------------- |
| `promotedScripts` / `heldScripts`          | `["Latin"]` / `[]`                          | `["Latin"]` / `[]`                          |
| Latin `FIX` precision                      | `298 / 298` (`100.00%`)                     | `298 / 298` (`100.00%`)                     |
| Semantic / enrichment `FIX`                | `219 / 219` / `79 / 79`                     | `219 / 219` / `79 / 79`                     |
| Eligible positive recall (`isFixEligible`) | `211 / 244` (`86.48%`)                      | `211 / 244` (`86.48%`)                      |
| Hard-negative discrimination               | `901 / 901` (`100.00%`, `0` wrong `FIX`)    | `901 / 901` (`100.00%`, `0` wrong `FIX`)    |
| Clean Latin erroneous clusters             | `0 / 14,115` (`ub95 = 0.000212`)            | `0 / 14,115` (`ub95 = 0.000212`)            |
| Clean non-Latin erroneous clusters         | `0` across all 8 non-Latin scripts          | `0` across all 8 non-Latin scripts          |
| Exact-path learned calls                   | `0 / 10,422` (`zeroOverheadVerified: true`) | `0 / 10,424` (`zeroOverheadVerified: true`) |
| Warm latency (`n = 500`)                   | p50 `39.29 ms`, p95 `179.01 ms`             | p50 `17.63 ms`, p95 `93.26 ms`              |

## 4. Check B: Paired `v6` vs. `v7` cross-script `CONFIRM` evaluation on `v4-cross-script/dev.jsonl` (`835` rows)

On `v4-cross-script/dev.jsonl`, both `v6` and `v7` produced `0` non-Latin automatic `FIX` mutations, `0 / 124` clean
control wrong `FIX`es, `123 / 123` (`100.00%`) native `JP` hard-negative discrimination, `150 / 150` (`100.00%`) native
`TW` hard-negative discrimination, and `0 / 239` learned calls on deterministic exact matches.

Across the `272` non-exact suggestion-evaluated positive rows, `v6` scored every cross-script candidate below
`confirmThreshold` (`0 / 272 = 0.00%` calibrated top-1 `CONFIRM` hits with mean top-1 gold score `0.0031`). `v7`
raised calibrated top-1 `CONFIRM` hits to `33 / 272` (`12.13%`) and mean top-1 gold score from `0.0031` to `0.3433`
while holding top-5 suggestion recall at `160 / 272` (`58.82%`).

| Stratum (`v4-cross-script/dev.jsonl`)       | Sug. rows | `v6` Top-1 / Top-5  | `v7` Top-1 / Top-5  | `v6` Cal. Top-1 (`>= 0.45`) | `v7` Cal. Top-1 (`>= 0.45`) | Mean gold score (`v6` -> `v7`) |
| ------------------------------------------- | --------: | ------------------- | ------------------- | --------------------------- | --------------------------- | ------------------------------ |
| Overall (`272` sug. / `562` pos.)           |       272 | `50.37%` / `58.82%` | `49.63%` / `58.82%` | `0 / 272` (`0.00%`)         | `33 / 272` (`12.13%`)       | `0.003` -> `0.343`             |
| `US ja-Jpan` (`51` pos.)                    |        17 | `94.12%` / `94.12%` | `94.12%` / `94.12%` | `0 / 17` (`0.00%`)          | `8 / 17` (`47.06%`)         | `0.013` -> `0.522`             |
| `JP en-Latn` (`50` pos.)                    |        15 | `66.67%` / `80.00%` | `66.67%` / `80.00%` | `0 / 15` (`0.00%`)          | `0 / 15` (`0.00%`)          | `0.000` -> `0.253`             |
| `TW/CN` Han fold & romanization (`55` pos.) |        12 | `41.67%` / `83.33%` | `41.67%` / `83.33%` | `0 / 12` (`0.00%`)          | `0 / 12` (`0.00%`)          | `0.000` -> `0.149`             |
| `Arabic` cross-script (`49` pos.)           |        25 | `52.00%` / `52.00%` | `52.00%` / `52.00%` | `0 / 25` (`0.00%`)          | `0 / 25` (`0.00%`)          | `0.000` -> `0.288`             |
| `Cyrillic` cross-script (`47` pos.)         |        34 | `70.59%` / `82.35%` | `70.59%` / `85.29%` | `0 / 34` (`0.00%`)          | `5 / 34` (`14.71%`)         | `0.000` -> `0.374`             |
| `Hangul` cross-script (`53` pos.)           |        49 | `59.18%` / `67.35%` | `59.18%` / `67.35%` | `0 / 49` (`0.00%`)          | `1 / 49` (`2.04%`)          | `0.001` -> `0.209`             |
| `Devanagari` cross-script (`55` pos.)       |        53 | `45.28%` / `49.06%` | `45.28%` / `47.17%` | `0 / 53` (`0.00%`)          | `19 / 53` (`35.85%`)        | `0.000` -> `0.558`             |
| Multi-edit `Latin` (`63` pos.)              |        30 | `50.00%` / `66.67%` | `43.33%` / `66.67%` | `0 / 30` (`0.00%`)          | `0 / 30` (`0.00%`)          | `0.010` -> `0.183`             |

Concrete paired examples across all five visitor and mixed-script scenarios:

| Scenario                          | Input                              | Expected               | `v6` top suggestion                         | `v7` top suggestion                         |
| --------------------------------- | ---------------------------------- | ---------------------- | ------------------------------------------- | ------------------------------------------- |
| Chinese venue in Western          | `長城飯店, Sprneg Hill, Maury, US` | `Spring Hill`, `Maury` | `Spring Hill, US (0.000)` (`CONFIRM`)       | `Spring Hill, US (0.165)` (`CONFIRM`)       |
| English venue in JP/TW            | `Summit Innovation Center 恵庭`    | `恵庭`                 | none (`ABSTAIN`, `0` non-Latin `FIX`)       | none (`ABSTAIN`, `0` non-Latin `FIX`)       |
| `US ja-Jpan` katakana visitor     | `スーフォーズ, US`                 | `Sioux Falls`          | `Sioux Falls, US (0.000)` (`CONFIRM`)       | `Sioux Falls, US (0.637)` (`CONFIRM`)       |
| `JP en-Latn` stacked romanization | `Toyohasi-si, Toyohashi, Japan`    | `Toyohashi`            | `Toyohashi, JP (0.000)` (`CONFIRM`)         | `Toyohashi, JP (0.426)` (`CONFIRM`)         |
| `TW/CN` Han fold & romanization   | `Shuiyuantsun, Taiwan`             | `Shuiyuancun`          | `Shuiyuantou, TW (0.000)`, `#2 Shuiyuancun` | `Shuiyuantou, TW (0.005)`, `#3 Shuiyuancun` |

Observed limitations to address before promoting `v7` or expanding non-Latin calibration:

- `v7` calibrated scores remain below `0.45` on several valid multi-edit Latin (`mean 0.183`), stacked JP/TW
  romanization (`mean 0.253` / `0.149`), and Hangul (`mean 0.209`) queries because cross-script training rows
  represented only `1,327 / 47,569` (`2.8%`) of the combined training pool.
- Multi-edit Latin top-1 suggestion ordering moved from `15 / 30` (`50.00%`) to `13 / 30` (`43.33%`) while top-5 stayed
  tied at `20 / 30` (`66.67%`).
- Bare two-character JP/TW localities preceded by multi-word English venue prefixes (`Summit Innovation Center 恵庭`)
  currently abstain without a prefecture or postcode cue because the parser absorbs the bare locality into the venue
  span.

## 5. Deferred Milestone 2 prerequisites (non-Latin premise `FIX`)

Automatic non-Latin `FIX` remains disabled (`DEFAULT_PROMOTED_CORRECTION_SCRIPTS = ["Latin"]`) until all four
Milestone 2 prerequisites land and pass unseen single-use confirmation:

1. **Taiwan support target and gauntlet suite:** Add a `TW` gauntlet suite and explicit support-target depth entry in
   `packages/codex/lib/support/targets.json` before evaluating any `TW` premise-level `FIX`.
2. **Japan support-target depth past postcode:** Advance `JP ja-Jpan` in `packages/codex/lib/support/targets.json`
   beyond `depth: "postcode"` with passing street/block gauntlet coverage.
3. **Block-address standardized projection:** Extend `packages/mailwoman/lib/geocode/result/standardized.ts` to project
   block-address hierarchies (`prefecture`, `municipality`, `district`, `block`) without duplicating region-prefixed
   locality strings (observed on `HSR Hsinchu Station 302新竹縣竹北市高鐵七路6號` formatting as
   `新竹縣竹北市新竹縣竹北市`).
4. **Numeric-leading Japanese building-suffix guards:** Guard numeric-leading building labels (`109ビル`, `6F`) from
   merging into Japanese `banchi` tokens, and require every candidate `(tier, country, inputScript)` promotion to pass
   `>= 98.0%` `FIX` precision, `>= 50%` eligible recall, `100.0%` hard-negative discrimination, `< 0.2%` clean `ub95`,
   and `0` exact-path overhead on an unseen single-use confirmation split.
