# Mailwoman v13.1.0 Option 2 global cross-geocoder benchmark archive

This directory stores the `mailwoman@13.1.0` (`bd355dc29987`, model `13.1.0` / `v9.5.0-bytestem-global-v095-s42`, gazetteer `candidate-global-2026-12-18a.db`) answers, operational receipts, statistical summary, weakness diagnostics, and standalone offline scorer for the Option 2 global cross-geocoder benchmark (`32,000` main queries plus the preregistered `2,000`-query five-engine paired subsample across `249` countries and `19` scripts).

The frozen panels (`panels/*.jsonl.gz`) and frozen full-planet competitor answers (`pelias-planet`, `photon-1.3.0`, and `nominatim-osmf-planet`) remain shared from `docs/static/benchmarks/v12.5.0/` without duplication. All five full-planet engines answered identical bare, hintless top-1 queries (`countryScope: "none"`).

The full evaluation record lives at `docs/records/evals/competitive-parity/2026-12-19-v13-1-0-option2-global-benchmark.md`.

## Reproduce the scores offline

Run the standalone scorer from the repository root with Node.js and zero network access:

```sh
node docs/static/benchmarks/v13.1.0/score-benchmarks.mjs --require-all
```

Pass `--write` to regenerate `scores-summary.json` and `diagnostics-weaknesses.json` from the committed `.jsonl.gz` archives. Use `--out <dir>` to write regenerated JSON files to another directory without modifying the checkout.

## Evaluated engines and hardware scope

- `answers/mailwoman-permissive/`: `mailwoman@13.1.0` (`bd355dc29987`, model `13.1.0` / `v9.5.0-bytestem-global-v095-s42`, `candidate-global-2026-12-18a.db`) with zero OpenStreetMap layers (`8` worker threads, batch size `32`, `383.1 s` total wall time, `83.54 qps`, `0` errors across `32,000` queries on the lab host).
- `answers/mailwoman-plus-osm/`: the same `mailwoman@13.1.0` build with the `2026-10-26` OpenStreetMap SQLite overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`; `8` worker threads, batch size `32`, `381.6 s` total wall time, `83.86 qps`, `0` errors across `32,000` queries on the lab host).
- `../v12.5.0/answers/pelias-planet/`: frozen full-planet six-container Pelias stack (`763,714,835` Elasticsearch documents, AWS `r7i.4xlarge`, `75.33 GiB` warm RAM, `437 GiB` disk).
- `../v12.5.0/answers/photon-1.3.0/`: frozen local full-planet Photon `1.3.0` (`planet-1.0-2026-08-03`, `2.798 GB` RAM, `89 GB` disk).
- `../v12.5.0/answers/nominatim-osmf-planet/`: frozen planet-wide OSMF Nominatim `5.3.0` (`data_updated: 2026-12-08T05:33:49+00:00`, `2,000`-query paired subsample). Data © OpenStreetMap contributors, ODbL 1.0 (`https://www.openstreetmap.org/copyright`).

## SHA-256 checksums

| File                                                               | SHA-256                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `answers/mailwoman-permissive/tier-a1-rooftop.jsonl.gz`            | `08536c8b1f973d52c7ae31087ca6afdd98c51c737d04986db0d835e4efed77d4` |
| `answers/mailwoman-permissive/tier-a2-perturbations.jsonl.gz`      | `194cda7462c58ecf37955755454629b594a7f1cc062debab442f3bf75eb35feb` |
| `answers/mailwoman-permissive/tier-b-worldwide.jsonl.gz`           | `637cbb62c976bc367074fd491b27a9e5d56c81abdd0d95e9d57f190253b5dcc9` |
| `answers/mailwoman-permissive/tier-c-gauntlet-external.jsonl.gz`   | `f6dd04ba33dd30fee722b6e0b3805e2975b664edee04b21d6f1fb2402b9c8987` |
| `answers/mailwoman-permissive/tier-d-abstention-esoteric.jsonl.gz` | `900ff0fbe8c8ee570bc9ec4774f88b5128e728afbdc55bfbee6cb306ae93c926` |
| `answers/mailwoman-permissive/ops.json`                            | `10025beb3427d9471273463c856be0d77dc7a94488f6b91ac57464bbc2890111` |
| `answers/mailwoman-plus-osm/tier-a1-rooftop.jsonl.gz`              | `79c75a242ea125f3411010b4dcafd2e0b69a978c7d754fe1131b80c5813472b0` |
| `answers/mailwoman-plus-osm/tier-a2-perturbations.jsonl.gz`        | `bf206cb2d0f8c88ef2beb18cef2de051a4ce7f352b0213818668e30d2a754c8a` |
| `answers/mailwoman-plus-osm/tier-b-worldwide.jsonl.gz`             | `dbcd5ef0dcc24313592422f62e979f12cd59f5e51e044b99836695f22f69c20b` |
| `answers/mailwoman-plus-osm/tier-c-gauntlet-external.jsonl.gz`     | `e95e7ed344b5e76a029463c75fbe4c67339628f753cb03a1d87df79b5cc521c2` |
| `answers/mailwoman-plus-osm/tier-d-abstention-esoteric.jsonl.gz`   | `f5bdb7d83d594c58323f599e56de73c9a9a8ea2a51bf511b3e9437095ba92003` |
| `answers/mailwoman-plus-osm/ops.json`                              | `c19c520835fc95818ed3754febca7767a727d69f0db564dd1db8961cada7820e` |
| `scores-summary.json`                                              | `140b54ade7e0c3759ab4d4b6f1c38803f84cbb10d7f1ff9e654a4c30c17b9707` |
| `diagnostics-weaknesses.json`                                      | `10ff210db02eeace780c86c309c33a56169a748c5466d7185a509a1aaf493c7b` |

Shared panel and competitor SHA-256 checksums are recorded in `docs/static/benchmarks/v12.5.0/README.md`.
