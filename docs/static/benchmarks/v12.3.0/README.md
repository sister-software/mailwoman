# Mailwoman v12.3.0 seven-suite cross-geocoder benchmark archive

This directory stores the frozen panels, per-engine answers, operational receipts, and offline scorer for the 6 December 2026 seven-suite benchmark comparing five local geocoding configurations on the same host with identical bare, hintless inputs (`countryScope: "none"`, top-1 result).

The full evaluation report lives at `docs/records/evals/competitive-parity/2026-12-06-v12-3-0-seven-suite-benchmark.md`.

## Reproduce the scores offline

Run the standalone scorer from the repository root with Node.js and zero network access:

```sh
node docs/static/benchmarks/v12.3.0/score-benchmarks.mjs
```

Pass `--write` to regenerate `scores-summary.json` from the committed panels and frozen answer JSONL files.

## Included panels (3,484 queries)

- `open-truth-297.panel.jsonl` (297 rows): canonical open-register rooftop addresses across 11 countries and 9 US states (all 297 inside Pelias's index, 57 in New Zealand).
- `perturbation-ablation.panel.jsonl` (1,734 rows): 300 held-out rooftop bases inside Pelias's 12-country / 9-US-state index paired across up to 6 variants (`canonical`, `plus_unknown_venue`, `plus_secondary_unit`, `no_commas_abbreviated`, `drop_postcode`, `drop_house_number`, including 286 rows across 57 New Zealand bases).
- `pelias-acceptance.panel.jsonl` (500 rows): third-party MIT-licensed bare-text queries with expected coordinates from `pelias/acceptance-tests` (13 unique rows) and `geocoders/geocoder-tester` (487 seeded rows, with 416 inside Pelias's index, 84 outside, and 27 in New Zealand).
- `abstention-precision.panel.jsonl` (90 rows): non-address inputs (`expect_abstain: true`) across bare categories, ambiguous exit or transit terms, unanchored unit fragments, and gibberish.
- `multilingual-scripts.panel.jsonl` (314 rows): 9 strata across 10 script categories (Kanji and Kana, Romaji, Hangul, Romanized Korean, Simplified and Traditional Hanzi, Cyrillic, Arabic, Hebrew, Devanagari, Thai, Greek, and cross-script exonyms, including 54 inside Pelias's index).
- `worldwide-coverage.panel.jsonl` (429 rows): 108 countries across all 6 inhabited continents from GeoNames populated places, Wikidata landmarks, and held-out or gauntlet street and rooftop rows, with zero overlap against Suites 1 through 5.
- `esoteric-spatial-inputs.panel.jsonl` (120 rows): global Plus Codes, local Plus Codes, decimal coordinates, DMS coordinates, H3 cells, prefixed geohashes, and natural-language spatial queries (93 inside Pelias's index and 28 inside Nominatim's New Zealand scope).

## Evaluated engines and scope

- `answers/mailwoman-12.3.0-permissive/`: `mailwoman@12.3.0` (`model 12.2.0` / `v9.3.0-bytestem-global-v093-s42`) with `MAILWOMAN_REFUSE_OBLIGATIONS=share-alike` and zero OpenStreetMap databases.
- `answers/mailwoman-12.3.0-plus-osm/`: the same `mailwoman@12.3.0` build with the 2026-10-26 OpenStreetMap SQLite overlay (`places-osm.db`, `poi-osm.db`, `streets.db`, and `address/{de,gb,id,pk,vn}/`).
- `answers/pelias/`: local four-container Pelias stack scoped strictly to 12 countries (`AU, AT, BE, CH, CZ, DE, DK, FR, GB, NL, NZ`) and 9 US states (`CA, DC, IA, IL, MI, MT, SD, TN, VT`). Pelias scores are computed only inside that footprint.
- `answers/photon-1.3.0/`: local full-planet Photon `1.3.0` (`planet-1.0-2026-08-03`).
- `answers/nominatim-4.5-nz/`: local Nominatim `4.5` indexed with New Zealand (`NZ`) only. Nominatim scores are computed only on New Zealand rows and abstention rows.
- `answers/mailwoman-recognizer/`: standalone `@mailwoman/recognizer` and `@mailwoman/recognizer/intent` output on Suite 7, separating recognition capability from live `mailwoman geocode` wiring.

The historical August 2026 archive files in the parent directory (`docs/static/benchmarks/open-truth-panel.jsonl`, `docs/static/benchmarks/open-truth-results.jsonl`, and `docs/static/benchmarks/open-truth-three-arm.mjs`) remain unchanged.
