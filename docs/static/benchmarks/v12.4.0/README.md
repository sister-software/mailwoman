# Mailwoman v12.4.0 full-planet seven-suite cross-geocoder benchmark archive

This directory stores the frozen panels, per-engine answers, operational receipts, and offline scorer for the December 2026 seven-suite full-planet benchmark comparing five planet-scale geocoder configurations, all evaluated with identical bare, hintless top-1 inputs (`countryScope: "none"`).

The full evaluation report lives at `docs/records/evals/competitive-parity/2026-12-07-v12-4-0-planet-benchmark.md`.

## Reproduce the scores offline

Run the standalone scorer from the repository root with Node.js and zero network access:

```sh
node docs/static/benchmarks/v12.4.0/score-benchmarks.mjs
```

Pass `--write` to regenerate `scores-summary.json` from the committed panels and frozen answer JSONL files.

## Included panels (3,484 queries, 100% full-planet scope)

Every engine covers the full planet across all seven suites, with zero partial-country Pelias footprint exclusions:

- `open-truth-297.panel.jsonl` (297 rows): canonical open-register rooftop addresses across 11 countries and 9 US states.
- `perturbation-ablation.panel.jsonl` (1,734 rows): 300 held-out rooftop bases paired across up to 6 variants (`canonical`, `plus_unknown_venue`, `plus_secondary_unit`, `no_commas_abbreviated`, `drop_postcode`, `drop_house_number`). Planet-wide Nominatim `5.3.0` ran on a stratified 100-base sample (583 rows), and the scorer pairs all five engines on those exact 100 bases alongside the full 300-base four-engine comparison.
- `pelias-acceptance.panel.jsonl` (500 rows): third-party MIT-licensed bare-text queries with expected coordinates from `pelias/acceptance-tests` (13 unique rows) and `geocoders/geocoder-tester` (487 seeded rows). All 500 rows are scored globally across every engine.
- `abstention-precision.panel.jsonl` (90 rows): non-address inputs (`expect_abstain: true`) across bare categories, ambiguous exit or transit terms, unanchored unit fragments, and gibberish.
- `multilingual-scripts.panel.jsonl` (314 rows): 9 strata across 10 script categories (Kanji and Kana, Romaji, Hangul, Romanized Korean, Simplified and Traditional Hanzi, Cyrillic, Arabic, Hebrew, Devanagari, Thai, Greek, and cross-script exonyms). All 314 rows are scored globally across all five engines.
- `worldwide-coverage.panel.jsonl` (429 rows): 108 countries across all 6 inhabited continents from GeoNames populated places, Wikidata landmarks, and held-out or gauntlet street and rooftop rows, with zero overlap against Suites 1 through 5. All five engines reach 108/108 countries at `<= 25 km`.
- `esoteric-spatial-inputs.panel.jsonl` (120 rows): global Plus Codes, local Plus Codes, decimal coordinates, DMS coordinates, H3 cells, prefixed geohashes (100 coordinate rows), and natural-language spatial queries (20 abstention rows).

## Evaluated engines and scope

- `answers/mailwoman-12.4.0-permissive/`: `mailwoman@12.4.0` (`c90f88d790`, model `12.2.0` / `v9.3.0-bytestem-global-v093-s42`) with `MAILWOMAN_REFUSE_OBLIGATIONS=share-alike` and zero OpenStreetMap databases (`631 MiB` peak RSS, `42.35 qps`, `p50: 11.8 ms`).
- `answers/mailwoman-12.4.0-plus-osm/`: the same `mailwoman@12.4.0` build with the 2026-10-26 OpenStreetMap SQLite overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`, `588.9 MiB` peak RSS, `38.45 qps`, `p50: 14.4 ms`).
- `answers/pelias-planet/`: full-planet six-container Pelias stack (`763,714,835` Elasticsearch documents across Who's On First, GeoNames, Valhalla polylines, global OpenAddresses, global OpenStreetMap `planet-261026.osm.pbf`, Placeholder, and Interpolation) run over loopback on an AWS `r7i.8xlarge` (`68.1 GiB` warm container RAM, `437 GiB` disk, `29.61 qps`, `p50: 18.0 ms`). See `docs/engineering/reference/pelias-aws-benchmark-host.mdx` for build receipts and start/stop commands.
- `answers/photon-1.3.0/`: local full-planet Photon `1.3.0` (`planet-1.0-2026-08-03`, `8.27 qps`, `p50: 61.3 ms`).
- `answers/nominatim-osmf-planet/`: planet-wide OSMF Nominatim `5.3.0` (`https://nominatim.openstreetmap.org/search`, `data_updated: 2026-12-07T02:01:19+00:00`, single-threaded under the OSMF usage policy across 6 suites / 1,833 rows). Data © OpenStreetMap contributors, ODbL 1.0 (`https://www.openstreetmap.org/copyright`). Its HTTP timings include remote WAN RTT and aren't comparable to local latency.
- `answers/mailwoman-recognizer/`: standalone `@mailwoman/recognizer` and `@mailwoman/recognizer/intent` output on Suite 7.

The historical August 2026 archive (`docs/static/benchmarks/open-truth-panel.jsonl`, `open-truth-results.jsonl`, `open-truth-three-arm.mjs`) and the `v12.3.0` archive (`docs/static/benchmarks/v12.3.0/`) remain preserved unchanged.
