# Changelog

All notable changes are recorded here at a high level. For the full,
authoritative mapping of **which npm version shipped which model and which
capabilities**, see [`docs/engineering/releases.mdx`](./docs/engineering/releases.mdx).
That matrix is a maintainer record rather than a page on the site: `docusaurus.config.ts` serves `articles/`
and `research/`, and the August reorg left `records/` unpublished, so read it in the repository.
Per-release detail lives in the [GitHub releases](https://github.com/sister-software/mailwoman/releases)
and the per-step eval reports under `docs/records/evals/`.

## Versioning

All publishable workspaces release **in lockstep** — `mailwoman@4.15.0` pairs
with `@mailwoman/neural-weights-en-us@4.15.0` and every other `@mailwoman/*`
package at the same version. Since `4.0.0`, the npm version is the one that
matters to consumers. The format follows [Keep a Changelog](https://keepachangelog.com)
loosely and [Semantic Versioning](https://semver.org). The public API is still
settling, so treat `4.x` as pre-stable.

## Unreleased

### Changed (breaking) — unified HTTP and OGC API on port `9895` without `/v1` prefix

- **Removed `/v1` route prefix:** `@mailwoman/api`, `mailwoman serve`, `docker/server.ts`, OpenAPI specs, and generated clients now serve `/parse`, `/geocode`, `/batch`, `/format`, `/reverse`, `/health`, `/metrics`, and `/openapi.json` directly at the root instead of under `/v1/*`.
- **Changed default server port from `3000` to `9895`:** `mailwoman serve`, `Dockerfile`, `docker-compose.yml`, and `create-mailwoman` templates now default to port `9895`.
- **Retired `@mailwoman/ogc`:** OGC API Common, Features, Search, and DGGS routes are folded into `@mailwoman/api` and enabled by default in `mailwoman serve` without a separate package or opt-in flag. Consumers of `@mailwoman/ogc` should migrate to `@mailwoman/api`.

### Changed (breaking) — `@mailwoman/logger` replaces `@mailwoman/core/logging`

- **Removed `@mailwoman/core/logging`:** Logging moved to its own published package, `@mailwoman/logger`, with conditional `node` (Pino + stderr console fallback), `browser`/`workerd` (zero Node/Pino runtime imports), and `@mailwoman/logger/ink` (Ink-compatible log sink and logger) exports. Repoint imports from `@mailwoman/core/logging` to `@mailwoman/logger`.

### Changed — canonical data bundle `places`, live R2 catalog, and CLI polish

- **Renamed `candidate` bundle to `places`:** The worldwide place-resolution bundle now uses the `places` key across `BUNDLES`, CLI output, `data pull`, `data status`, `data sources`, and docs. CLI commands and installation plans still accept `candidate` as a backwards-compatible alias.
- **Live R2 catalog manifest and interactive picker:** `mailwoman data pull` fetches `catalog/v1.json` from the public bucket (or `--host`) with explicit fallback to the bundled snapshot when offline or absent (`404`), and opens an interactive terminal bundle picker when invoked with no bundle arguments on a TTY.
- **CLI and `serve` output polish:** `mailwoman serve` auto-sizes default workers from CPU count and host memory (capped at 8), communicates worker readiness over structured IPC without per-worker stderr noise, and routes lifecycle events through `@mailwoman/logger/ink` on TTYs. Root help and `man mailwoman` include command summaries and a dedicated `data pull` section, and the AGPL notice is omitted on `--help`, usage errors, and cancelled pulls.

### Changed (breaking) — `@mailwoman/recognizer` names its types for the package

The exported types take the package's name. PR #3219 had already renamed the crates, the wasm file and the format
identifiers. Repoint imports and `instanceof` checks:

| Before                         | After                           |
| ------------------------------ | ------------------------------- |
| `RecognizeError`               | `RecognizerError`               |
| `RecognizeInitializationError` | `RecognizerInitializationError` |
| `RecognizeRuntimeError`        | `RecognizerRuntimeError`        |
| `RecognizeCompositionError`    | `RecognizerCompositionError`    |
| `RecognizeArtifactError`       | `RecognizerArtifactError`       |
| `RecognizeResult`              | `RecognizerResult`              |
| `TracedRecognizeResult`        | `TracedRecognizerResult`        |
| `RecognizeOptions`             | `RecognizerOptions`             |

Each error's `name` property changes with its class, so a caller that matched `error.name === "RecognizeError"`
must match the new string. The old names have no aliases. The `recognize()` method keeps its name.

### Changed — H3 indexing moves from `h3-js` to `@sister.software/h3`

Every workspace that indexed with `h3-js` 4.5.0 now depends on `@sister.software/h3` 1.0.0, a Rust port of
the H3 C library compiled to WebAssembly with the same function names, argument order and cell strings. The
import lines are the only change: initialization is implicit, so every call stays synchronous.

h3-js allocated a 32 MiB heap when its module was first evaluated. That heap was the largest single part of a
Worker isolate's 128 MB. The new package instantiates a module of about 174 KB on the first H3 call
instead.

Both libraries recomputed the stored res-9 `h3_cell` columns of two shipped layers:

- `uprn.db`: all 41,629,393 rows match.
- `poi.db`: 1,490 of 14,664,001 rows (0.010%) get the neighboring cell.

Every one of those 1,490 points lies within about 3e-16 rad of a cell edge, closer than the two libraries'
floating-point math agree. Most share one Overture confidence score. That shared score points to a single upstream source that places POIs on
res-9 edges. Lookups
search a ring of cells, so such a place is still found. A rebuild of the layer realigns the column with the
runtime library.

Error behavior differs on invalid input. An out-of-range resolution or a non-finite coordinate now
throws `RangeError`, and `polygonToCells([], res)` throws rather than returning `[]`. The package's
`docs/api-decisions.md` lists every difference. `@deck.gl/geo-layers` still brings in `h3-js` as its own
dependency.

## 10.0.0 — 2026-09-12

### Removed — `@mailwoman/formatter`, folded into `@mailwoman/codex`

The package is gone from npm. Its three modules moved into `@mailwoman/codex`, beside the layout table they
evaluate, and are reached as `@mailwoman/codex/address-format`, `/address-key` and `/address-render`. Repoint
imports. The names are unchanged.

A fold of an evaluator into a reference-data package raised a question, and the answer is that the modules stay
separate rather than merging. A consumer that wants only the table imports the layouts and loads no renderer.
A separate package used to promise exactly that. What made it possible is that the formatter reached
`@mailwoman/core` exactly once, through a type-only import feeding `formatFromClassificationMap` — a function with
no caller in the tree, only its own test. The deletion removes the edge, so codex keeps its zero-runtime-dependency
posture, and `type-fest` is its only dependency.

### Removed — `@fragaria/address-formatter`

mailwoman owns its address layouts now. The third-party dependency is gone rather than wrapped. The layouts are
data in codex and the renderer evaluates them. The fold above preserves that division.

### Changed (breaking) — `ComponentTag` and the placetype map move to `@mailwoman/codex`

The address vocabulary is reference data about address shape, and codex is the per-address-system reference
package. With the union in `@mailwoman/core`, the formatter, the resolver and the layout work read it
through the package that owns tokenization and the decoder. `placetype-map.ts` travels with it — the
tag-to-WOF-placetype mapping, its equivalence groups and its per-country overrides are the same kind of claim, and
its only import was the union. Import `ComponentTag` from `@mailwoman/codex`.

### Changed (breaking) — `spliterator` 7.0.0 changes three CSV reader defaults

A CSV reader needs no options object now, and two of the three changes are visible to anyone who was passing one:
`mode` derives from `header` (`"array"` when `header: false`, otherwise `"object"`), quote handling defaults ON,
and column keys are lower case (`LON` becomes `lon`). A reader that indexed all-caps keys reads `undefined` on
every row rather than failing — the Form 499 defect recorded below is exactly that, found by the reader's own
header assertion. Of 55 call sites in this tree, 28 already said `header: false` and were untouched.

### Fixed — a half-materialized char-weights package parsed as a Latin model

`packageHasBinaries` answered `false` for a weights directory holding `model.onnx` and `char-vocab.json` with no
card, because the card is what declares the char encoder. The family then loaded as Latin and
`富山県中新川郡上市町大岩148-7` came back as one locality with a postcode of `7` — a well-formed wrong answer with no
signal anywhere. The vocabulary and the card ship together, so the pairing is the whole claim that this is a
character-path family, and a directory carrying one without the other is now refused by name.

### Fixed — the Form 499 reader keyed a column on the normalizer's old casing

`normalizeColumnNames` returns every key lower case. The reader spelled the FRN column `CORESID` and read
`undefined` on every row. Its own header assertion caught it. A survey of all 166 spliterator readers found this to
be the only affected one — the five state and federal adapters that key human-readable headers all pass
`normalizeKeys: false`, and `form499-workbook.ts` is the only file in the repository that calls
`normalizeColumnNames` directly.

### Changed — a command's name is what it declares rather than where its file sits

`listCommandNames` in the native CLI router read a command's name off its filename, so the layout was a user-facing
interface: moving `gazetteer/build/postcode-codepoint.tsx` into `build/postcode/` renamed the command, silently, and
`mailwoman gazetteer build postcode-codepoint` — a name written into built databases as their `builder` provenance —
stopped existing. The router now resolves a typed name against the literal path first and then against its
prefix-directory readings, and the docs generator's tree takes each command's declared `spec.name`. A PREFIX
DIRECTORY is transparent to the command path. A namespace like `gazetteer/inspect/` isn't, and only the declared
names tell them apart. Group help reads the compiled file's text rather than importing it. That read keeps group help side-effect free.

### Changed — the prefix-directory rule covers the whole tree, files and directories alike

`recipe-prefix-directories` is now `prefix-directories`: three or more siblings sharing a hyphen-delimited prefix, in
any directory, counting a subdirectory as a sibling beside a `.ts` file. Measured over the tracked tree: 163 groups
at a threshold of two, 43 at three. Two kinds of name are excluded because they're interfaces rather than layout, and
both are derived rather than listed. A workspace directory is an npm package name. A directory holding no
tracked TypeScript belongs to whoever it mirrors (`hf-publish/mailwoman-cjk/` is a Hugging Face repository,
`fixtures/…/whosonfirst-data-admin-fr/` an upstream one). The fix renamed 186 files: 43 groups in the first
reading, plus three the moves created — shortening `build-outlier-oa.ts` to `build/outlier-oa.ts` leaves `outlier-`
repeated — which is why the fix re-takes its plan until the check is quiet.

### Added — `mwops health fix`, a module move that proves every specifier it rewrites

`@mailwoman/repo-health` gains a second, much shorter registry beside the checks: a fix, for a check whose repair is
a mechanical consequence of its diagnostic. `recipe-prefix-directories` is the first, moving each repeated-prefix
corpus recipe into its prefix directory. The move operation under it re-derives a replacement specifier from the
owning package's own `imports`/`exports` patterns and writes it only once it RESOLVES to the moved file, so a
replacement stays in the family the author wrote and a specifier that no resolution proves refuses the whole plan.

TypeScript's own `getEditsForFileRename` was measured first and isn't the mechanism. Asked to move a corpus recipe,
it rewrote a test file's `@mailwoman/corpus/recipes/fr/fragment` to `#lib/recipes/fr-fragment` — a public export
subpath turned into a package-private import, naming `packages/corpus/lib/lib/recipes/…`, a path no checkout has.

### Fixed — three imports that resolved to no file while `tsc` reported success

The move of the corpus recipes into prefix directories left `bare/postcode.ts` and `sub/venue.ts` importing their siblings
at the old flat paths, plus seven test-file imports and one in `@mailwoman/neural`'s eval harness.
`tsc -p packages/corpus/tsconfig.json` exited 0 on all of it: every subpath map lists `types` first, so the stale
`out/recipes/bare-postcode-eval.d.ts` answered for a source file that had already moved, while Node took the `node`
condition and raised `ERR_MODULE_NOT_FOUND`. Three path-keyed registers had gone stale with them — the
duplicate-export allowlist, the banned-vocabulary exemption, and both Vale code configs' sub-venue globs, none of
which is a module specifier and none of which the new move operation can see.

### Fixed — an overlay corpus resolved one parquet file of 706, silently

The 2026-09-01 vocabulary rename changed the manifest key the trainer's loader reads without migrating the
manifests. The manifests are immutable build artifacts. Measured on 2026-09-09: `v0.28.0-reviewed-postcode-tail`
declares 706 train parquet files, and the loader resolved one — the overlay's own file — because the new key read
empty and the glob fallback saw only the overlay directory. A run would have trained on 22 rows and reported
success. The `val` split raised `FileNotFoundError`, and that error is the only reason it surfaced. The loader and the
overlay assembler now accept either spelling and write only the current one, so the strict partial-resolution
guard sees the declared files and reports the true count. The assembler also takes a SET of parquets: eight chained
single-file overlays would leave seven dead directories and an eight-deep base chain for one version.

`mailwoman corpus slice --variants 0` was silently one, because the command read `Number(options.variants) || 1`
and zero is falsy. It doubled a recipe output built to emit only its self-contained rows: the po-box military
output came out at 10,558 rows against the 5,279 asked for. The count now goes through `countOption`, which also
refuses a blank value, since `Number("")` is zero and would switch a recipe off from the other direction. The
`po-box` and `trailing-region` recipes honor `--source-name`, so one output can take its own reps per row apart
from the rows that share its label
rather than drawing whatever they draw.

### Added — the v5.4.0 target-family corpus and config, each family specified by its reps per row

`v0.29.0-target-families` is a pure overlay add of eight parquets, 390,903 rows, onto v0.28.0's 711 files.
It contains the Singapore registers (142,083 rows, F6 and the SG board), the Pakistan and Bangladesh register
lines (84,632) and the OpenStreetMap PK/BD/VN base formats (153,965) for F8, the corrected Spanish
trailing-region surfaces (4,944) for F2, and the military po_box line (5,279) for F9. The config lists each
family in `source_doses` — reps per row, with the weight derived at launch — rather than guessing a weight:
the six sources take 5.43% of the run, and the 2k probe holds the same 5.43% by dividing its reps by the step
ratio. The launch log prints each derivation to three decimals, since a probe's exposures are legitimately
below one and one decimal printed every one of them as zero. The OpenStreetMap sources are ODbL, so a
proprietary build drops them from the mixture. The config header states this.

### Added — board rows for the four target families that had none, graded before they were written

`Camden, London`, `Barcelona 6001, Venezuela`, `St Mary's, Oxford` and `GPO Box 1234, Sydney NSW 2001` each stood for a
failure class on an issue and had no board row to hold it. Sixty-seven rows now do, under `gauntlet/cases/<cc>/family-*.jsonl`,
written by `packages/mailwoman/tools/dev-tools/family/board.run.ts` over a curated list: every point is a gazetteer
record the builder resolves by name and refuses when absent or tied, and every status is what the shipped pipeline did
when the file was written. The read moves two of the four issues. District plus city (#1914) parses on 20 of 21 rows,
with the district as `dependent_locality`, and fails only on the coordinate, 2.7–8.7 km off at the parent city's
point: the stage that must change is the resolver rather than the parse. Commonwealth and military po_box (#517) passes 14 of 16, `GPO Box`,
`Locked Bag`, `Private Bag`, `PSC … Box` and `CMR … Box` all among them. The class is now the two `Unit … Box` rows.
The locality-postcode family (#1821) reads 10 of 17, with every Venezuelan row failing as measured. The possessive qualifier
(#1754) reads 4 of 13. The grading and the case-file writer are one module, `grade-seed-cases.ts`, which the Singapore
register board builder now shares.

### Fixed — the trailing-region tuples name a Spanish region as its addresses do, and a source states its reps per row

The Spanish trailing-region tuples taught the region in English: 3,289 rows on disk contained `Balearic Islands` (113),
`Corunna` (214) and the accent-stripped `Leon` (143), and zero contained `Illes Balears`, the surface of the board row
`…, 07691 Portopetro, Illes Balears, Spain` (#1673). The extraction read the gazetteer's English-preferred `spr.name`.
It now reads the region's preferred names in the languages the region's addresses are written in, the country's
official languages plus the province's co-official ones, and keeps the English exonym as one surface beside them. The
locality takes its accented official form. The languages come from the codex rather than from the names table's own list,
because Who's On First's preferred name in a language not spoken in a province can be the parent community's
(`Zamora` → `Castella i Lleó`). `@mailwoman/codex/es` lists the sixteen provinces the statutes give a co-official
language, and `@mailwoman/codex/country`'s `regionLanguagesAlpha3` answers per region. `mailwoman corpus tuples` is the
command that rebuilds them. Rebuilt, the Spanish tuples are 5,279 rows over 79 surfaces: `Islas Baleares`, `Illes
Balears` and `Balearic Islands` at 101 each, `La Coruña`, `A Coruña` and `Corunna` at 163 each, `León` beside `Leon`.

A training config may now name a source's exposure instead of its weight (#1677): `source_doses` gives reps per row,
and the trainer and the epoch audit derive the weight from the source's row count and the run's samples at launch,
printing the derivation. The 277-row source that took 165 passes per row at weight 1.0 takes weight 0.030 for 5.
(That key is `source_reps` now. This entry keeps the spelling the release shipped under.)

### Added — OpenStreetMap corpus rows for Pakistan, Bangladesh and Vietnam, behind `--exclude-share-alike`

`House 4, Street 25, F-7/2, Islamabad` parses `House` as the street and `F-7/2` as the house number;
`01 Đường Trần Hưng Đạo, Buôn Ma Thuột` tags the street as a locality. The corpus held zero rows for the three
countries: Overture's addresses theme has none (the three parquets are 532-byte headers), and the only open source is
OpenStreetMap, licensed ODbL. The `osm` corpus adapter (#733) now reads a per-country JSONL that `@mailwoman/osm`'s
`emit-corpus-jsonl` script writes from a Geofabrik extract, and stamps every row `ODbL-1.0`, which the share-alike
pattern matches. Therefore, a proprietary-weights build passing `--exclude-share-alike` drops them at ingest, and only the open
weights learn from them. Over the three extracts: Pakistan 100,790 register rows → 77,636 corpus rows, Vietnam
70,069 → 62,899, Bangladesh 21,847 → 5,753. Two register recipes render the forms the country templates do not,
`pk-register` (`House 4, Street 25, F-7/2, Islamabad`, the sector drawn from the capital's grid, 80,081 rows) and
`bd-register` (`58 Kalabagan 1st Ln, Dhaka 1205`, the trailing postcode without the template's dash, 4,551 rows). The
extract now projects `addr:unit`, `addr:place`, `addr:subdistrict`, `addr:district` and `addr:province` beside the five
tags the rooftop builder reads. The formatter strips a connector a template left standing when a slot was empty:
Bangladesh's rows rendered `24 Road 104, Dhaka -` with no postcode.

### Added — the Singapore typed registers in the corpus, and a board that grades them

`Blk 533A Upper Cross St #27-40 Singapore 051533` parses with the street span running through the unit and `Blk`
read as a locality; `17 Tanglin Rise S(247998)` yields no postcode and resolves to a namesake 11,300 km away. The
Latin model had never seen either form: the Overture-SG source rows contain only the register's own shape. The
`sg-register` corpus recipe now renders the 142,210 Overture-SG rows in the four forms a person in Singapore types —
the HDB block line with a synthesized `#NN-NN` unit, the bracketed `S(NNNNNN)` postcode, the building-led line (the
register's `unit` field holds a building or estate name on 91,818 rows), and the official line — 142,083 aligned rows,
none quarantined, `Blk` and `S(` `)` untagged. The Overture corpus adapter no longer emits that field as a `unit`
unless it contains a digit or is one word: `NIL` (47,407 rows) and `SERANGOON GARDEN ESTATE` were being taught as
secondary-unit designators. `gauntlet/cases/sg/register.jsonl` is a 240-row board, 60 per form, drawn from the same
register with the rooftop as the truth, graded through the gauntlet's grader by
`packages/mailwoman/tools/dev-tools/sg-register-board.run.ts` before it was written: block 0/60, bracket_postcode 0/60,
building_led 12/60, official 38/60 on the shipped model. The 50 passes are pinned. The regression-database builder and
the board builder share one seed-to-row mapping, `seedCaseToTableRow`.

### Fixed — one naming convention for postcode formats, and one pin for the Overture addresses theme

An inventory of every hardcoded locale, country, script and Overture-release constant that steers training or the
pipeline (#2219) found three copies of "which known-format names are postcodes" — `@mailwoman/query-shape`'s table,
`@mailwoman/kind-classifier`'s copy of its twelve names, and `@mailwoman/core`'s copy of SEVEN. Core's docstring claimed that it
mirrored the second. A Dutch, Czech, Slovak, Swedish or Greek postcode token passed the first two checks and missed
core's short-circuit. `isPostcodeFormat` now lives in query-shape and reads the naming convention its table follows
(`us_zip`, `us_zip4`, `<cc>_postcode`). Kind-classifier imports it. Core cannot depend on query-shape, so it
implements the same convention, and a query-shape test pins every table entry to it. Five addresses-theme tools each
had their own Overture release literal at two different vintages. One of those literals pointed at a directory that holds no
addresses parquet. `@mailwoman/core/overture-pins` now holds the one addresses-theme pin and every one of them
defaults to it. Two docstrings stated things that were no longer true: the locale hint's `ja-JP` for every CJK-script
input ("only CJK locale we ship today", against the `ja-jp` and `zh-cn` overlays that ship over one family), and the
invariance suite's country table ("mirrors the gauntlet's", against a two-entry overlap).

### Added — Singapore postcodes answer at the building

A six-digit Singapore postcode identifies one building, so `postalcode-sg-overture.db` — the per-postcode centroid of the
Overture-SG register (123,883 codes, OneMap / Singapore Land Authority under the Singapore Open Data Licence 1.0,
through Overture's CDLA-Permissive-2.0), built with `mailwoman eval es-postcode-centroids --country SG --pc-len 0` —
joins the default postcode databases, and `SG` joins the codex table of address systems whose postcode outranks
their locality. On a 300-row seeded draw of the register, each row geocoded as `<number> <street> Singapore
<postcode>` and graded on its own point, the postcode point answers 300 of 300 within 1 km (p99 0.16 km) where
locality-first answered 185 and sent the rest to the "Singapore" locality centroid (p90 11.43 km). The `#NN-NN` unit
and `S(NNNNNN)` register forms still wait on the Latin model (#2204 §4). The centroid builder's `source` stamp now
records the Overture release the parquet came from. It had written the pinned default's release on every row.

### Fixed — one registry of synthetic place-id ranges, and a region's variant name that's another region's official name is refused

Two builders claimed the same synthetic id base each, and each kept its own docstring of the ranges it believed taken:
the NZ locality database and Code-Point Open both minted from 9.7e12, the Prague districts and the Northern Ireland OSM
postcodes both from 9.8e12. The candidate table's ancestry sidecars and a result's `placeID` are keyed by `spr_id`
and no other field, so 3,033 ids in the served table identified both a GB postcode and a New Zealand suburb (`9700000000000` was
`AB101AB` and Abbey Caves). `@mailwoman/core/resolver/synthetic-id-ranges` now holds every base, with a test that
keeps them distinct, ascending and at least 5e10 apart. The NZ localities move to 9.65e12 and the Prague districts to
9.85e12, the postcode ranges stay, and every builder imports its constant from the registry. The NZ builder had also
called the database swap without awaiting it, so a rebuild sealed an empty file. It awaits now.

In the admin artifact exactly three regions hold, as a variant name, another same-country region's official name:
Hsinchu County holds `新竹市` (Hsinchu City's), Chiayi County holds `嘉義市`, and Sejong holds `충청남도`. Each let the
more populous carrier outrank the place the name officially is, so the region node `新竹市` resolved the county and the
city's three districts contradicted it. The candidate build's alias pass now refuses a region's alias when another
region of the same country holds it as its official name, and counts what it refused. A source without a `names`
table refuses no alias.

## 9.4.0 — 2026-09-08

### Added — the Taiwan rooftop tier: a national address-point database from the civil-affairs registers

`台北市中正區重慶南路一段122號` parsed correctly and resolved to Taipei City's point, 5 km from the address, because no
register below the admin ladder existed for Taiwan. `mailwoman situs address-points --country TW` now builds
`address-points/address-points-tw.db` from the Overture-TW parquet (9,712,173 points across 173,642 streets, the
fifteen civil-affairs bureaus in the provenance), and `OvertureNationalDatabaseProvider` serves it in the geocode
session below BAN and above OSM. The register scopes a point by 縣市 + 鄉鎮市區 and has no postcode, so the
address-point query sends the parse's `region` and `subregion`, and a `zh` reader composes its scope from the pair
(or matches the stored pair by its 鄉鎮市區 tail when the line identifies no 縣市). The `zh` street locale is the Han fold:
NFKC, 臺 → 台, whitespace removed, the 號 dropped from the number, and the sub-number forms `30之19號` / `30號之19` /
`30附40號` falling to the base number. On a 2,000-row draw of the Taiwan board, 1,998 rows answer at the
address-point tier and 1,958 within 100 m of the row's own point. The same probe address answers 25.0399658,
121.5124584 at 1 m. `OGDL-Taiwan-1.0` joins the obligations table, and the situs manifest records an SPDX expression:
the string it stamped before was refused by the manifest check, so the US per-state build had been failing at its last
step. The pre-commit hook read its CLI-freshness reference after the formatter had touched every staged source, so a
commit staging a command file failed with an instruction `yarn compile` couldn't satisfy. The comparison now runs
first.

### Added — Taiwan's 鄉鎮市區 as register-derived localities, scoped to their 縣市

`新北市林口區` resolved 54.5 km away, because the only candidate row keyed `林口區` is a WOF record with no parent and a
centroid in the hills (WOF 102026697), while the correctly parented Linkou (WOF 890467835) has only its Latin
name. Across the 289 held-out 鄉鎮市區, 102 had no Han-keyed Taiwan row at all, 15 had one only on a namesake in
another 縣市, and 10 only on a parentless row. `mailwoman gazetteer build tw-districts` now derives one locality row
per (縣市, 鄉鎮市區) from the Overture-TW address register (290 rows, the median address point as the centroid, the
p5–p95 envelope as the bbox, the 臺/台 twin as an alias) and writes each row's 縣市 as an `ancestors` row against the WOF
region, matched by the official `zho` name, then any Han name naming exactly one region, then the name minus its 縣/市
suffix (`桃園市` reaches the region WOF still names `桃園`). The candidate fold honors an extract's region ancestry: the
row takes the region's scope and inherits the region's own closure chain, so a 縣市 that resolves to its macroregion
record still confirms the lineage. `localities-tw-districts.db` joins the default locality databases. Two unmeasured
same-country rows that tie on rank now order the row whose name is X ahead of the row also-known-as X, where the tie had fallen
to the B-tree's id order: six townships lost to an in-county village holding the township's name as an alias (`溪州鄉`
to the village 溪洲, 30.8 km). On the 289 held-out 鄉鎮市區 as bare lines, 286 resolve the district within 15 km, from 154. The three under `新竹市` remain, because Hsinchu County holds `新竹市` as a variant name and outranks Hsinchu City
by population. The Latin regression board reads 438 of 438 and a 300-row Taiwan rooftop draw is unchanged
(300 at the address-point tier, 294 within 100 m). The Bash write guard admits `oxlint --fix` on the same ground as
the formatter: what it writes it derives.

### Changed — a widened-scope admin pick whose lineage names another region is refused, and Taiwan's 鄉鎮市區 read as localities

When a child lookup scoped to its resolved parent misses, two widenings exist so an incomplete hierarchy still
resolves: the resolver's retry without the parent, and the candidate backend's interior region-scope fallback. Both
also admitted a namesake under another region — `臺南市北區` resolved Tainan City, found no 北區 under it, and answered
Hsinchu's 北區 214 km away with the coherence report reading `region: contradicted` while the point stood. The resolver
now stamps a widened pick (`parent_fallback`) and `applyParentFallbackContradiction` un-resolves it when its stamped
ancestors name a region other than the resolved parent, so the admin ladder answers the parent's own point. A chain
that identifies no region is kept. `placetypeMapForCountry` gives Taiwan's `subregion` tag the `locality` band (WOF types
164 of the 178 held-out 鄉鎮市區 the candidate table stores as `locality` or `localadmin`, 14 as `county`), on both
resolve passes. On the 289 held-out 鄉鎮市區 as bare lines: 154 resolve the district within 15 km (at most 14 could
under the `county` band), the fourteen namesakes at 21.6–238 km are refused, and the rest answer the 縣市.

### Changed — the CJK base is `v8-cjk-regs` (card 0.0.3): Korean re-sourced, Taiwan added, three registries

`@mailwoman/neural-weights-cjk` 0.0.3 ships the `v8-cjk-regs` graph (#2204). Korean is rebuilt from the ministry's
own 주소DB (a direct download with no application step) in seven registers, including the lot-number form
(`서울특별시 종로구 청운동 52-1`) and the building name. Taiwan is a served locale of the family for the first time, from
Overture-TW in five registers (縣市 → `region`, 鄉鎮市區 → `subregion`, 村里 → `dependent_locality`, 之/樓 → `unit`).
The model also trained on 1,666,000 typed business addresses from three government registries (Korean permits, Taiwanese companies,
Japanese corporate numbers), each string aligned exactly against those registers. Against the
0.0.2 base on the same scorer, the JP native register reads 0.9954 from 0.9921. KR `subregion` reads 0.9980 from 0.9699 and
`street` 0.9993 from 0.9179 on the 2026 board. TW `region` / `subregion` / `street` / `house_number` read 1.0000 / 0.9999 /
0.9992 / 0.9994 from a model that had never seen Taiwan. On typed registry rows, JP `building_name` reads 0.9880 from 0 and
KR `dependent_locality` 0.9987 from 0.2893. The card lists the fifteen Taiwanese civil-affairs bureaus the Open
Government Data License requires. Record: `docs/records/evals/2026-09-08-v8-cjk-regs.md`. The five registers are
`mailwoman corpus fetch` sources (`juso-kr`, `localdata-kr`, `gcis-tw`, `houjin-jp`, `acra-sg`), each fetch writing a
collection manifest with the license label and attribution.

### Added — the CJK overlays join the lockstep release

`@mailwoman/neural-weights-ja-jp` and `@mailwoman/neural-weights-zh-cn` are in the release list. Each is a data-only
overlay over `@mailwoman/neural-weights-cjk`: its locale FST plus a card, with the graph reached through
`mailwoman.baseWeights`. Both names were blessed at 9.3.0. The next release bumps them with every sibling.

### Removed — `@mailwoman/neural-web`

The workspace is deleted and the package won't publish again. 9.3.0 is its last version on npm. Since 9.0.0 it
was a re-export shim over `@mailwoman/neural/web-loader` and `@mailwoman/neural/web-onnx-runner`, the two subpaths
the browser runtime moved to, and re-exporting another package's names is what `mailwoman/no-cross-package-reexport`
refuses everywhere else. A consumer on the shim imports the same names from those two subpaths.

### Fixed — every stamped response body is an OpenAPI component with a name

`stampedResponseSchema` now takes the component name as a required second argument and registers it. Unnamed, the
intersection it returns was inlined at all eleven call sites, and a generated client had no name to give the type: the
Rust crate's `PhotonResponse` arms became `Variant0`/`Variant1` (positional), and each `/v1` operation grew a flattened
clone of an outcome schema that already had a name. Photon's `/api` + `/reverse` union arm is now
`StampedPhotonFeatureCollection`, Nominatim's three unions share `StampedNominatimResult` and
`StampedNominatimFeatureCollection`, and the five `/v1` bodies are `Stamped{Parse,Geocode}Outcome`,
`Stamped{Batch,Resolve,Format}Response`. The wire bodies are unchanged. The emitted documents add those components,
and the generated clients name their types after them. The missing names turned the `clients` job red on the v9.3.0 release
run — `cargo check --examples` against the drifted `examples/basic.rs`.

## 9.3.0 — 2026-09-06

### Changed — each package declares the environment variables it reads

`@mailwoman/core/env`'s `$public` now declares only what core reads (the four data roots, `MAILWOMAN_COARSE_PLACER_DIR`,
the license key and URLs) and its `$private` is empty. Every other variable moved to the package that reads it, each a
`liveEnv` view extending core's so a key is declared once beside its reader: the WOF database paths and the development
weights overlay in `@mailwoman/resolver-wof-sqlite/env`; the CLI's runtime and evaluation settings and its rclone
credentials in `mailwoman/env` (which extends the resolver's view); the ONNX thread cap and the PIX1 delta in
`@mailwoman/neural/env`; the corpus, BDC, filer, geocode-oracle and release-kit credentials in each package's `./env`.
`liveEnv` validates one field at a time and caches each until its raw value changes, so an invalid unrelated variable
no longer blocks a valid read. Removed, having no reader: `NODE_ENV`, `CI`, `MAILWOMAN_LOG_ROOT`, `MAILWOMAN_DEMO_URL`,
`HF_TOKEN`, `HF_BUCKET_URI`, `HF_ORG_NAME`, `HF_BUCKET_NAME`, `CF_AUTH_TOKEN`, `GEOCODE_EARTH_API_KEY`, `UK_EPC_TOKEN`,
`USAC_API_KEY_ID`, `USAC_API_SECRET_KEY`, and the twenty training-script and lab-container variables. A consumer that read a
moved key from `@mailwoman/core/env` imports the owning package's `./env` instead.

### Added — the shop as data, and `mwops shop`

The Stripe objects the license worker depends on are defined once, in `packages/license-worker/lib/shop/catalog.ts`:
the Product, the two Prices (by lookup key), the Payment Links' shape (the licensee field, the agreement-version
metadata, the success URL, consent collection), the Customer Portal's features and the webhook's events.
`mwops shop status --mode test|live` reads a Stripe account against it; `mwops shop provision --mode … --apply` creates
what's missing, idempotently, and writes the Price ids into `wrangler.toml` and, live, the Payment Links into
`docs/src/license/shop.ts`. The webhook signing secret is answered once and written nowhere. `mwops` is now a view over
three registries. New env: `MAILWOMAN_STRIPE_LIVE_SECRET_KEY`, so a live write is a deliberate act with its own key.
`mwops shop rehearse` and `mwops shop rehearse-renewal` run the renewal path against a deployed worker in test mode: a
customer on a Stripe test clock, a Checkout Session carrying the same collection as the Payment Link
(`checkoutCollection`, one function for both), the clock advanced past the period end, and both tokens' dates reported
with whether the renewed expiry is the new period end plus the grace.

### Added — self-service license: the site and the CLI

`/license` gains a Purchase section (the two Payment Links and the billing portal, rendered once the operator fills them in
`docs/src/license/shop.ts`), a section on keeping the key current, and the reason a refunded license keeps verifying
offline until its date. `/license/issued` is the page Stripe returns a buyer to: it polls the worker's claim route and
shows the key, the one-time refresh secret, the `.env` fragment and the two commands to run. `mailwoman license adopt
<token> --secret <s>` writes the key to `$MAILWOMAN_CONFIG_ROOT/license/key` and the credentials to `refresh.json`
(mode 0600). `mailwoman license refresh` fetches the current key after a renewal. Neither writes a token this build doesn't
trust. `verifyConfiguredLicenseKey` reads the key file when `MAILWOMAN_LICENSE_KEY` is unset. `license verify
--online` and `mailwoman doctor` report the per-license status as a fifth word beside the key-id publication: `active`,
`lapsed`, `revoked`, `unknown`, or `unreachable`. New in core: `@mailwoman/core/license/status` (the worker client),
`decodeLicenseKeyPayload`, and the env var `MAILWOMAN_LICENSE_URL`. `mailwoman --version` loads 136 modules, from 132.
The key-id publication gains a word: `unpublished`, when mailwoman.post answers and has no register at the well-known
path (a 4xx, or a body that's not a register), kept apart from `unreachable`, which stays a network answer. Neither
changes the branch. The doctor reports which one it saw.

### Added — `@mailwoman/license-worker` (private)

A Cloudflare Worker that turns a paid Stripe invoice into a signed license token: webhook verification on SubtleCrypto,
fulfillment that re-reads the invoice, subscription and Checkout Session from Stripe by id, a D1 ledger written under
unique constraints so replayed and reordered events mint one token per invoice, an email per token under the invoice
id, and the claim, refresh and status routes the site and `mailwoman license refresh` call. A six-hourly reconciliation
mints what the webhook missed, re-sends what failed, and corrects a license's state against Stripe, including a dispute
ruled in the customer's favor. Sandbox and production are separate Wrangler environments. Issuance is off until
`ISSUANCE_ENABLED` is flipped, and refuses whenever the signing key isn't an active entry of the shipped register.
Deploys by manual dispatch only (`.github/workflows/license-worker.yml`), which refuses a bundle that imports a Node
builtin. `GET /health` reports `email: ok | failing`, the latter when a token's email has stayed `failed` for over an
hour, so one external check covers the ledger alert and the email alert. The reconciliation's drift sweep reads the
charge behind each active license's current token and revokes on a full refund, the rule the `charge.refunded` handler
applies. A subscription stays `active` through a refund, so a license minted from a missed invoice, or one whose refund
event never arrived, was standing.

### Changed — the license key signs and verifies on WebCrypto

`encodeLicenseKey`, `verifyLicenseKey`, `licenseKeyID`, `generateLicenseSigningKeyPair` and `verifyConfiguredLicenseKey`
answer promises. Ed25519 and the key-id digest run on `crypto.subtle`, so the same module serves Node, a Cloudflare
Worker and a browser. Tokens are unchanged: a key signed by the previous implementation verifies, and the same key and
payload sign to the same bytes. The payload gains two optional fields a self-service issuer sets, `lid` and
`agreement`. The register gains a second active key, `v9-e3d8105a`, the production license worker's. A purchased key verifies only on a release that includes it. `TRUSTED_LICENSE_SIGNING_KEYS` is replaced by the typed register in `@mailwoman/core/license/register`
(`LICENSE_SIGNING_KEYS`, `trustedLicenseSigningKeys()`, `publishedLicenseKeys()`), which also produces the well-known
file; `mailwoman license register --write` regenerates it and the `license-register` health check refuses drift. The
`./license/key` and `./license/register` subpaths are the Worker-safe imports, held by a bundle test under the
`workerd,worker,browser` conditions. The four Ed25519 helpers leave `@mailwoman/core/hash`.

### Changed — the JSON helpers move to `@mailwoman/core/json`

`parseJSONStrict`, `JSONParseError`, `parseJSONArray`, `tryParsingJSON` and `prettyJSON` are exported from
`@mailwoman/core/json`, no longer from `@mailwoman/core/objects`, whose runtime import of `spliterator` reaches `fs` and
`node:path`. The old path forwards no name.

### Added — the engine stamp and the license notice

Every JSON record the CLI emits (`geocode --json`, `reverse --json`, `autocomplete --json`), every `/v1` body, each
Nominatim result, and the Photon FeatureCollection include an `engine` object: `name`, `version`, the license branch that
applies (`AGPL-3.0-only` or `LicenseRef-Commercial`), `license_url`, and, under the open-source branch, a one-sentence
`notice`. Every HTTP response from the four servers sends `Server: mailwoman/<version> (<license>)` and
`Link: <https://mailwoman.post/license>; rel="license"`. Every CLI invocation ends with the same notice on stderr, and each
server prints it once at listen. A valid `MAILWOMAN_LICENSE_KEY` silences the notice, and no other setting does. The stamp never
includes the licensee or the key id. These changes leave runtime behavior unchanged. The page the stamp links to is new:
`https://mailwoman.post/license`.

### Changed — `mailwoman autocomplete --json` wraps its array

The command emitted a bare JSON array. It now emits `{ "engine": …, "entries": […] }`, so the record includes the
same `engine` stamp as `geocode --json` and `reverse --json`. Read `entries` where you read the array before.

### Added — `nsul.db`, the GB UPRN → unit-postcode register

`mailwoman gazetteer build nsul` builds a sealed, `build-local` layer database from the ONS National Statistics
UPRN Lookup (OGL-UK-3.0) joined to OS Open UPRN's coordinates: one row per GB UPRN whose postcode is in
Code-Point Open and that Open UPRN publishes a point for, carrying the postcode both as NSUL writes it (`RG40 4HR`)
and compacted (`RG404HR`, Code-Point's `spr.name` form). The reader is `NSULLookup` in the new
`@mailwoman/resolver-wof-sqlite/nsul` subpath (`postcodeForUPRN`, `uprnsForPostcode`); the schema and the shared
`compactPostcode` derivation live beside it. No code on the parse or resolve path reads it yet. It is the GB
artifact of the physical-constraint design record (#1975), and its runtime surface is a separate proposal.

### Removed (breaking) — `@mailwoman/spatial` drops its `./sdk` subpaths

`@mailwoman/spatial/sdk`, `@mailwoman/spatial/sdk/ogr` and `@mailwoman/spatial/sdk/well-known-text` are **removed**,
with no deprecated re-export. Replacements:

| Removed                                  | Use                                  |
| ---------------------------------------- | ------------------------------------ |
| `@mailwoman/spatial/sdk/well-known-text` | `@mailwoman/spatial/well-known-text` |
| `@mailwoman/spatial/sdk/ogr`             | `@mailwoman/spatial/tools/ogr`       |
| `@mailwoman/spatial/sdk` (barrel)        | import the module you want, by name  |

`sdk/` in this repository means **data acquisition** (`AGENTS.md`), and neither module acquires anything: one is a
pure WKT/WKB codec, the other shells out to `ogrinfo` to read what a source declares about itself. The barrel isn't
replaced by a combined entry on purpose — `@mailwoman/spatial` is imported by browser-facing packages, the root
barrel deliberately excludes both modules, and a combined subpath would put a `node:child_process` reach one
`export *` away from a browser graph.

### Changed (breaking) — a retired word is gone from every name in the tree

One word used to stand for four unrelated things: a corpus recipe's output, a per-country postcode database, a
WOF SQLite extract, and the per-region databases the geocode cascade routes between. It is removed everywhere,
with no replacement synonym — each site now takes the noun for the thing it refers to. No shims remain.

The new names, by concept:

| Concept                                    | Name now                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the geocode cascade's per-region databases | `mailwoman/geocode-regions`, `RegionDatabaseProvider`, `RegionDatabases`, `RegionDatabaseResolver`, `RegionDatabaseFactory`, `RegionDatabaseCacheEntry` |
| the same, per source register              | `@mailwoman/ban`/`@mailwoman/osm` `sdk/region-database-provider`, `BANRegionDatabaseProvider`, `OSMRegionDatabaseProvider`                              |
| WOF SQLite extracts                        | `@mailwoman/resolver-wof-sqlite/extracts`, `ExtractConfig`, `ResolvedExtract`, `resolveExtracts`, `pickExtractForPlacetype`, `wofExtractPaths`          |
| a corpus recipe and its output             | `@mailwoman/corpus/recipes/*`, `CorpusRecipe`, and a corpus **recipe output**                                                                           |
| per-country postcode databases             | `@mailwoman/core/resources/whosonfirst/extract-repo`, and `database` throughout the gazetteer pipeline                                                  |

**Migration:** search your own source for the retired word. Every import that contained it has a same-shaped
replacement in the table above, and only the spelling changed. `repo-health`'s `bannedVocabulary` counter
holds the tree at zero so it cannot return.

### Changed (breaking) — `@mailwoman/filer` moves three domain modules out of `./sdk/`

`@mailwoman/filer/sdk/frn`, `@mailwoman/filer/sdk/family-rollup` and `@mailwoman/filer/sdk/filer-lookup` become
`@mailwoman/filer/frn`, `@mailwoman/filer/family-rollup` and `@mailwoman/filer/filer-lookup`. No shims. All three
are also re-exported from the package root, so `@mailwoman/filer` itself keeps resolving them.

They're identity and corporate-family readers rather than acquisition — and they were exactly the symbols a request path
needed: `@mailwoman/mcp`'s CLI imported `familyRollup`, `filerLookup`, `toFRN` and `FRN` from the `./sdk` barrel.
That barrel `export *`s seventeen modules. Therefore, an MCP request path loaded the SEC and CORES HTTP clients and the EDGAR
ingest to reach three functions. That import now points at the three modules, and `dependency-cruiser`'s
`no-serve-package-to-build-tooling` counts `mcp` as a serve package so the edge cannot come back.

The rest of `filer/lib/sdk/` and all of `bdc/lib/sdk/` are unchanged: no serve path reaches them, and renaming them
would spend published subpaths on a naming preference rather than a measured violation.

## Notable releases

### 10.0.0 — two packages retired, the address vocabulary lands in codex

The first major since the 9.x line. `@mailwoman/formatter` and `@fragaria/address-formatter` are both gone:
mailwoman owns its address layouts now, as data in `@mailwoman/codex` with a renderer that evaluates them.
`ComponentTag` and the placetype map move to codex with them, so the address vocabulary no longer reaches consumers
through the package that owns tokenization and the decoder. `spliterator` 7.0.0 changes three CSV reader defaults
under all of it.

The shipped model is unchanged at 9.1.0 — this is a code release.

### 4.15.0 — postcode-anchor fix (`v1.9.3a3-anchor-absorption`)

A leading 5-digit token that's a US house number shaped
like a ZIP (`12345 Main St`) is now labeled `house_number` with the
postcode anchor on (the `SLICE-H` case: 20 → 100), at zero coordinate cost
(#220/#723). Trades a coordinate-invisible −2 us.postcode label-F1 on the rare
leading-postcode (VT E911) case.

### 4.14.0 — Australian word-order (`v1.9.2-multilocale-au`)

G-NAF-driven AU support. AU @25 km resolve rate 65 → 87.

### 4.11.0 — French admin split (`v1.8.0-fr-admin-split`)

First model to beat `v1.5.0` on the **shipped assembled coordinate** (not
label-F1) by teaching the locality↔adjacent-admin-token split on non-US
formats. FR coord p50 42 → 2.2 km, US flat.

### 4.4.0 — boundary consolidation

Closed the parity campaign's last empty tags — `po_box` 0 → 89, `cedex` 0 → 96,
intersections 0 → 100 (real-OOD) — and conditional the perturbation arena floor.

### 4.2.0 — gazetteer-anchored consolidation

Locality / region lifts and `country` 0 → 89.8 via the gazetteer soft anchor.
The late-emergent affix tags first appeared.

### 4.1.0 — unit designators

`unit` 0 → 92.3 on real-OOD designators — the first parity-campaign headline.

### 4.0.0 — first neural release

The retrieval-augmented neural sequence labeler ships as the default parser,
replacing the v0 rule engine on noisy/degraded input.

---

_Earlier `2.x`/`3.x` releases predate the neural rewrite. See the GitHub
releases for that history._
