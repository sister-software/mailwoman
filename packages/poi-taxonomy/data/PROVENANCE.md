# `data/` provenance

## `overture-categories.csv` — the Overture Places category snapshot

- **Source:** <https://raw.githubusercontent.com/OvertureMaps/schema/main/docs/schema/concepts/by-theme/places/overture_categories.csv>
- **Overture schema release:** `v1.17.0` (latest release 2026-05-19)
- **CSV last-modified commit:** `ac891b7f22486a6c96c1f6232461e7193263b184`
- **Retrieved:** 2026-07-20
- **Rows:** 2117 category rows (2118 lines including the header)
- **Format:** semicolon-delimited, BOM-prefixed — `<category code>; [<hierarchy,path,leaf>]`. The path's last element is
  the category code, except for 4 rows (`aircraft_repair`, `ev_charging_station`, `custom_t_shirt_store`,
  `community_services_non_profits`) whose display-path leaf differs from the stored code. The generator appends the
  code as the true leaf for those.
- **License:** CDLA-Permissive-2.0 (the Overture schema/taxonomy).

The old Overture `categories` property on the Places feature is retired in Overture's September 2026 release. This
snapshot is the vocabulary of the NEW `taxonomy` property, pinned here as committed data so the runtime never reaches
the network.

## `curated-overlay.json` — mailwoman's hand-maintained overlay

The 30 curated category records (curated hierarchies, `osmTag`s, `overtureCategories` rollups, the 10
`mailwoman-infra` infrastructure and egress classes including `station_exit` and `motorway_junction`,
and `seaport`, which the Overture snapshot lacks and the structures layer files the World Port Index
under), the 76 synonym phrases, and the `ambiguousPhrases` table (currently bare `exit`, spanning
`station_exit` and `motorway_junction`). No other file defines the curated layer, and the generator
merges it over the Overture snapshot.

## `taxonomy.json` — the generated, committed merge

Produced by `tools/generate-taxonomy.ts` from the two inputs above. **Do not hand-edit.** Regenerate with:

```sh
node packages/poi-taxonomy/tools/generate-taxonomy.ts && npx oxfmt packages/poi-taxonomy/data/taxonomy.json
# add --fetch to refresh the CSV from the source URL first:
node packages/poi-taxonomy/tools/generate-taxonomy.ts --fetch && npx oxfmt packages/poi-taxonomy/data/taxonomy.json
```

The oxfmt pass is required because committed JSON must be oxfmt-clean (short arrays inline), which raw
`JSON.stringify` can't reproduce. The generator and oxfmt are both deterministic, so the committed artifact is
reproducible; `lookup.test.ts` asserts the committed table is content-identical to a fresh generate. Curated records win id collisions
with the snapshot, and Overture leaves already absorbed by a curated record's `overtureCategories` are not emitted as
standalone records (so a curated synonym like `coffee shop` → `cafe` is never shadowed by the `coffee_shop` snapshot
leaf). To edit the curated layer, change `curated-overlay.json` and regenerate.

## `brands.json` — the chain-brand table aggregated from `poi.db`

Produced by `mailwoman gazetteer build poi-brands`, whose aggregation lives in
`packages/gazetteer/tools/pipeline/poi/build/brands.ts`. **Do not hand-edit.** It reads a built
`poi.db` read-only and groups its `(brand_wikidata, name)` pairs into one record per Wikidata QID,
carrying the most frequently observed name plus the alias spellings that clear a noise floor.

The committed copy declares `version` `0.3.0` with `819` global brands (`min-rows=25`, `dominance=0.5`)
over source layer `poi` version `2026-11-18-global` at vintage `2026-11-18.0` under `CDLA-Permissive-2.0`,
with zero OpenStreetMap inputs. The builder also supports `brand.names.primary` (`brand_name`) extraction
when present on newer Overture Places builds and refuses any source layer declaring a `share_alike`
obligation.

A rebuild against the same `poi.db` is byte-identical. Every ordering decision is an explicit tie-break
rather than SQL row order or `Map` iteration order: brands by row count descending then QID ascending,
the modal name by count descending then name ascending, aliases alphabetical.

```sh
node packages/mailwoman/out/cli/main.js gazetteer build poi-brands
```

## `venue-heads.json`: venue head words per country and per language

Produced by `packages/gazetteer/tools/pipeline/poi/build/venue-heads.ts`. Do not edit it by
hand. The builder compares three populations of names per country:

- Venue names: the primary names of Overture places at confidence 0.85 or higher, release
  `2026-09-23.1`, CDLA-Permissive-2.0, fetched to
  `$MAILWOMAN_DATA_ROOT/overture/2026-09-23.1/place-names/names.parquet`.
- Place names: the Who's On First candidate database, `$MAILWOMAN_DATA_ROOT/db/wof/candidate.db`,
  with postal codes excluded.
- Street names: the street spans of the train split of corpus `0.7.2-address-systems`, excluding
  rows licensed under ODbL, rows whose license names OpenStreetMap, and rows with no recorded license.

The table records each population's size per country, so a country with no street spans is visible.
It holds words and rates only, and it contains no OpenStreetMap data.

A head is admitted when it is two or more characters long, when it isn't an administrative name of
the country, and when its venue rate exceeds its rate at any position in the country's place names
and street names. The administrative names come from the candidate database's admin rows, from the
admin database `$MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db` (every language's
name for each admin place in its `names` table and the abbreviations in `place_abbr`, so `Bayern`,
`Baviera`, `NSW` and `DC` are excluded in every country the database covers), and from the codex's
country display names in every ICU locale. A suffix is admitted when it ends at least `minSuffixStems` distinct
venue last words and, in a spaced script, is itself a venue last word with `minSupport` names, so a
city name cannot supply a suffix by itself. Regenerate with:

```sh
node packages/mailwoman/out/cli/main.js gazetteer build venue-heads && npx oxfmt packages/poi-taxonomy/data/venue-heads.json
```
