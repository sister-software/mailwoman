# Mailwoman v12.5.0 Option 2 global cross-geocoder benchmark archive

This directory stores the frozen panels, per-engine answers, operational receipts, statistical summary, and standalone offline scorer for the December 2026 Option 2 global cross-geocoder benchmark (`32,000` main queries plus a preregistered `2,000`-query five-engine paired subsample across `249` countries and `19` scripts). All five full-planet engines answered identical bare, hintless top-1 queries (`countryScope: "none"`).

The full evaluation record lives at `docs/records/evals/competitive-parity/2026-12-09-v12-5-0-option2-global-benchmark.md`.

## Reproduce the scores offline

Run the standalone scorer from the repository root with Node.js and zero network access:

```sh
node docs/static/benchmarks/v12.5.0/score-benchmarks.mjs --require-all
```

Pass `--write` to regenerate `scores-summary.json` and `diagnostics-weaknesses.json` from the committed `.jsonl.gz` panels and frozen answer archives. Use `--out <dir>` to write regenerated JSON files to another directory without modifying the checkout.

## Included panels (`32,000` main queries + `2,000` paired subsample)

All five main panels and the `2,000`-ID subsample manifest pass every invariant recorded in `panels/preflight-audit.json` (`0` duplicate queries within or across panels, `0` street-locality overlap between Tier A1 and Tier A2, `0` invalid coordinates, and `100%` of the subsample IDs drawn from the main panels):

- `panels/tier-a1-rooftop.jsonl.gz` (`10,465` rows, `31` countries): `9,065` queries across `26` `shared_national_register` countries (including `1,275` US rows with `25` per state across all `50` states plus DC) and `1,400` queries across `5` `independent_or_osm_only` countries (`DE`, `GB`, `ID`, `PK`, `VN`), spanning `9` address shapes.
- `panels/tier-a2-perturbations.jsonl.gz` (`6,000` rows, `1,200` strictly disjoint rooftop bases x `5` paired variants across `31` countries): `canonical` (`1,200`), `plus_unknown_venue` (`1,200`), `plus_secondary_unit` (`1,200`), `no_commas_abbreviated` (`1,200`), `drop_postcode` (`974`), and `drop_house_number` (`226`).
- `panels/tier-b-worldwide.jsonl.gz` (`13,276` rows, `248` countries): `B1_settlement` (`6,776` rows across `248` countries), `B2_civic_poi` (`5,000` rows across `222` countries), `B3a_multilingual_address` (`750` rows across `26` countries), and `B3b_multilingual_place` (`750` rows across `55` countries).
- `panels/tier-c-gauntlet-external.jsonl.gz` (`1,659` rows): `C1_gauntlet_pass` (`916`) and `C1_gauntlet_target` (`243`) covering `229` countries (after removing `20` exact or case-folded duplicates logged in `panels/tier-c-dedup-log.json`), plus `C2_pelias_acceptance` (`500` third-party rows).
- `panels/tier-d-abstention-esoteric.jsonl.gz` (`600` rows): `D1_abstention` (`400` non-address inputs across `8` strata), `D2_esoteric_coord` (`150` global and local Plus Codes, decimal and DMS coordinates, H3 cells, and prefixed geohashes), and `D2_esoteric_spatial_abstain` (`50` natural-language spatial queries).
- `panels/subsample-2000-ids.json` (`2,000` IDs): exact ID list selecting the preregistered five-engine paired subsample across every tier (`650` Tier A1, `400` Tier A2 across `80` complete five-variant bases, `750` Tier B, `120` Tier C, and `80` Tier D).

## Evaluated engines and hardware scope

- `answers/mailwoman-permissive/`: code-identical parent commit `47bf082173` of `mailwoman@12.5.0` (`068f96e447`, model `12.2.0` / `v9.3.0-bytestem-global-v093-s42`) with `MAILWOMAN_REFUSE_OBLIGATIONS=share-alike` and zero OpenStreetMap databases (`744.27 MiB` peak RSS, `15.50 qps`, `p50: 8.71 ms`, `p95: 378.85 ms`, `0` errors across `32,000` queries on the lab host).
- `answers/mailwoman-plus-osm/`: the same `47bf082173` / `v12.5.0` build with the `2026-10-26` OpenStreetMap SQLite overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`). It measured `794.54 MiB` peak RSS, `15.92 qps`, `p50: 8.32 ms`, `p95: 373.60 ms`, and `0` errors across `32,000` queries on the lab host. The `ops.json` files record `"package_version": "12.4.0"` because `47bf082173` preceded the `068f96e447` manifest version bump. Zero runtime code changed between `47bf082173` and `068f96e447`.
- `answers/pelias-planet/`: full-planet six-container Pelias stack (`763,714,835` Elasticsearch documents across Who's On First, GeoNames, Valhalla polylines, global OpenAddresses, global OpenStreetMap, Placeholder, and Interpolation) run over loopback on an AWS `r7i.4xlarge` (`75.33 GiB` warm container RAM, `437 GiB` disk; `49.66 qps` / `13.04 ms` p50 on the warm `500`-query sequential sample and `95.73 qps` / `42.01 ms` p50 at `8`-way concurrency across `32,000` queries, `0` errors).
- `answers/photon-1.3.0/`: local full-planet Photon `1.3.0` (`planet-1.0-2026-08-03`, `2.798 GB` container RAM, `89 GB` disk; `2.68 qps` / `289.68 ms` p50 sequential and `8.41 qps` / `292.84 ms` p50 at `4`-way concurrency across `32,000` queries, `0` errors).
- `answers/nominatim-osmf-planet/`: planet-wide OSMF Nominatim `5.3.0` (`https://nominatim.openstreetmap.org/search`, `data_updated: 2026-12-08T05:33:49+00:00`, single-threaded under the OSMF usage policy across the `2,000`-query subsample, `0` errors). Data © OpenStreetMap contributors, ODbL 1.0 (`https://www.openstreetmap.org/copyright`). Its HTTP latency (`209.95 ms` p50, `751.46 ms` p95) includes remote WAN RTT and isn't comparable to local latency.

## SHA-256 checksums

| File                                                               | SHA-256                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `panels/tier-a1-rooftop.jsonl.gz`                                  | `beae4ceba825e0728f205965851bb17a257af221d3dc1b99bbbbe1dceb2b557c` |
| `panels/tier-a2-perturbations.jsonl.gz`                            | `54aa00ffdb432fa2004df9396400f8176b35f091f19786353a19d2c11894aba8` |
| `panels/tier-b-worldwide.jsonl.gz`                                 | `205b10044bd9391b7eddd4de9c933aafa7cddf626fb15f258cbeaf451a7c25f7` |
| `panels/tier-c-gauntlet-external.jsonl.gz`                         | `30cfb360a4221bd4db6a5ba6baf30303e940ae16514cee37699cb064cada1109` |
| `panels/tier-d-abstention-esoteric.jsonl.gz`                       | `6f2f3c974e82cff27860f869bf66484010ff659dd7080808c3403327355a8c62` |
| `panels/subsample-2000-ids.json`                                   | `6e8f7c7870a398bda8e5393b0f623134f46e203c7477d93e40e165931a84ad24` |
| `panels/preflight-audit.json`                                      | `ba1f952d148a9fd8a27af4631837c55d8c1e0e7ca7ddcf960acd7adcc86c43e2` |
| `panels/tier-c-dedup-log.json`                                     | `4f2ab4d106d6f933ca87225f066ad7a9459e242981bfd1ee748af881ba6cd5dc` |
| `answers/mailwoman-permissive/tier-a1-rooftop.jsonl.gz`            | `5f66050783dd5630bb9dcf1b8d9daa833c866caa4210abde2ac4c533c5e778f0` |
| `answers/mailwoman-permissive/tier-a2-perturbations.jsonl.gz`      | `4d3cbf218a572eb7903d6dbfa6c91dccda654a2a055c4c8e217ee2c7b4cd97b7` |
| `answers/mailwoman-permissive/tier-b-worldwide.jsonl.gz`           | `41ba0600b880ce0b15566959167788edc18d7344e4d14bc400b9349562491059` |
| `answers/mailwoman-permissive/tier-c-gauntlet-external.jsonl.gz`   | `cc742a153c8797dc36877daf365a6a182e726bf34f1de31964577aee8adf64ac` |
| `answers/mailwoman-permissive/tier-d-abstention-esoteric.jsonl.gz` | `e38481ab27f21e9d7363744607c50a9d0d66fdfc8daf0956dcbf8170e20a4701` |
| `answers/mailwoman-permissive/ops.json`                            | `24e4c5a9988a289d87a7aa615afb0044229b1f1456c940734a51f1ff35a1e625` |
| `answers/mailwoman-plus-osm/tier-a1-rooftop.jsonl.gz`              | `0f4e762710a6d07af2bf7ed668eb937195a0d1b45124dc0a2f60c619c13a9920` |
| `answers/mailwoman-plus-osm/tier-a2-perturbations.jsonl.gz`        | `edfcdcc9b7e02e8b93ee0639767dbea0b753263bd56f535e9da52391c91ddd67` |
| `answers/mailwoman-plus-osm/tier-b-worldwide.jsonl.gz`             | `f1ae9be3742910589a9c280f0a19cc04851dcc4377e3dbdd163e1ac3b67a8e52` |
| `answers/mailwoman-plus-osm/tier-c-gauntlet-external.jsonl.gz`     | `4d70857b32f2b3a5768196a7d8c809eb4622757d498da9bf6f42810484f9f043` |
| `answers/mailwoman-plus-osm/tier-d-abstention-esoteric.jsonl.gz`   | `3070532950c9c712a3b382958c9f135bee2b877ae9c011a5c386ce0990d287ca` |
| `answers/mailwoman-plus-osm/ops.json`                              | `031d6c6e54c3196559d88fc4b8f0fbbcf5f9fd4194642319b1139ae13cf243b8` |
| `answers/pelias-planet/tier-a1-rooftop.jsonl.gz`                   | `79ab0f634553f6d459d4aa08c7a0c46cd69bed2e891556c352c8276833e3889d` |
| `answers/pelias-planet/tier-a2-perturbations.jsonl.gz`             | `3e9e1b6ce917ff398990efeb375ac9cb9f22da1ba5969964b41b2cab76a7a807` |
| `answers/pelias-planet/tier-b-worldwide.jsonl.gz`                  | `c15f4542eac5ccd71a11e0b1a86c5f180b1c523936187e4d085fbb2d5e59a5a9` |
| `answers/pelias-planet/tier-c-gauntlet-external.jsonl.gz`          | `d623375a1fec636e04d0ed2117c321d869aefea7d7f1ea958e6a29ff73955fbd` |
| `answers/pelias-planet/tier-d-abstention-esoteric.jsonl.gz`        | `bec6eb3ef02ed31bd5967dbf746d7428a5105b95fb21c713b42c9d40b27d1a1a` |
| `answers/pelias-planet/ops.json`                                   | `73aa3799473dd1b19d9b2a4590aae0d5f84400dba52b272eb94c2ea47f5596bd` |
| `answers/photon-1.3.0/tier-a1-rooftop.jsonl.gz`                    | `5b8ec20a7bf02515a35c643386c523dbfd48f10c0c863f2ed4ecb749aec5a517` |
| `answers/photon-1.3.0/tier-a2-perturbations.jsonl.gz`              | `9420c147b4a8ae3060722535b5c4a35cc46843fa5ae86a7b523392b3f642c0fa` |
| `answers/photon-1.3.0/tier-b-worldwide.jsonl.gz`                   | `b301f89297cfa82d188123134601ece472c452d26ae444a7896fea74f014d318` |
| `answers/photon-1.3.0/tier-c-gauntlet-external.jsonl.gz`           | `cd01aa0a99628edf9b882769e83adb58205cacb34d9637271a7f24c5effdae51` |
| `answers/photon-1.3.0/tier-d-abstention-esoteric.jsonl.gz`         | `e89e8b21f7a0574a2a1ebe38527feaee06fb587b1fe5262801c617d5f8ced431` |
| `answers/photon-1.3.0/ops.json`                                    | `f5571a71f59207c840fe2d669d64d86ccf416334d37ad88f3f90204b7230013e` |
| `answers/nominatim-osmf-planet/nominatim-subsample-2000.jsonl.gz`  | `2a5eef260b2c05b46683768d4631a5b29d6c68519eed3e0b2d2b97024876516c` |
| `answers/nominatim-osmf-planet/ops.json`                           | `dda7b61a4e5570d498f12acf1914884079eb5813cbbbc8cf1388b8c02c341e79` |

The historical `v12.4.0` archive (`docs/static/benchmarks/v12.4.0/`), `v12.3.0` archive (`docs/static/benchmarks/v12.3.0/`), and August 2026 three-arm archive (`docs/static/benchmarks/open-truth-three-arm.mjs`) remain preserved unchanged.
