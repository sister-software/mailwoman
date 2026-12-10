# Epistemic POI Spatial Aggregation Design

**Issue:** `#3851`
**Date:** `2026-12-10`

## Problem

`poi.db` clusters `32,729,464` Overture Places rows by `(h3_cell, category_id, neg_rank, rowid_key) WITHOUT ROWID` across `439,657` res-9 H3 cells and `2,109` category codes. That layout supports sub-10 ms local area searches (`mailwoman_poi_search`), yet it stores no WOF `locality` or `region` identifier and cannot serve interactive multi-city or multi-country rankings. An unindexed `GROUP BY` scan across nine European countries (`GB`, `DE`, `FR`, `IT`, `ES`, `NL`, `PL`, `SE`, `IE`) takes over 30 seconds on warm disk.

Every coverage cell in `poi.db` uses `basis = "source_present"`. Because `supportsExclusion` in `@mailwoman/evidence` returns `false` on presence-only coverage, a bare per-capita count table invites LLM clients to misread uneven Overture mapping recall as a uniform national census. Comparative queries (`"which cities in the UK have the most Chinese restaurants?"` and `"which European countries have the most Chinese restaurants, and how many are there per capita?"`) require both an indexed rollup artifact and explicit epistemic structure across deduction, induction, and abduction.

## Architecture

### 1. Shared Statement Classification (`@mailwoman/evidence`)

`StatementKind` (`fact`, `deduction`, `estimate`, `hypothesis`, `decision`) moves from `packages/dossier/lib/explanations.ts` into `packages/evidence/lib/statement.ts`, exported from `@mailwoman/evidence`. Both `@mailwoman/dossier` and the POI aggregation diagnostics consume `StatementKind` from `@mailwoman/evidence` without cross-package re-exports.

### 2. Sealed Rollup Sidecar (`poi-rollups.db`)

A separate sealed SQLite artifact lives beside `poi.db` at `$MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db`. A dedicated sidecar keeps `poi.db` untouched for existing point, brand, and bounding-box readers.

`poi-rollups.db` contains four data tables plus the standard `@mailwoman/core/layers` metadata tables (`layer_manifest` and `layer_coverage`):

- `poi_rollup_country`: primary key `(category_id, country)` with columns `poi_count`, `parent_category_id`, `parent_category_poi_count`, `all_poi_count`, `occupied_h3_r6_cells`, and `coverage_basis`.
- `poi_rollup_place`: primary key `(category_id, wof_id, placetype)` with columns `country`, `name`, `containment_basis` (`"polygon" | "bbox"`), `poi_count`, `parent_category_id`, `parent_category_poi_count`, `all_poi_count`, `occupied_h3_r6_cells`, and `coverage_basis`.
- `poi_rollup_country_totals`: primary key `(country)` with `all_poi_count`, `occupied_h3_r6_cells`, and `coverage_basis`. This table records mapped baseline volume even for countries with zero rows in a requested category.
- `poi_rollup_place_totals`: primary key `(wof_id, placetype)` with `country`, `name`, `containment_basis`, `all_poi_count`, `occupied_h3_r6_cells`, and `coverage_basis`.

Every rollup row stamps `coverage_basis = "source_present"` (derived from `poi.db`'s coverage basis). `layer_manifest` stamps `tier = "shipped"`, `freshness_policy = "sealed"`, `countries = null` (global), and records `poi_md5`, `admin_md5`, `polygons_md5`, `poi_source_vintage`, and `taxonomy_version` inside `transformations`. The builder copies `layer_coverage` from `poi.db` so `defaultLayerCoverageProvider.answer(rollupsDB, { kind: CoverageQuestionKind.POICategoryAggregation })` verifies coverage directly against the sidecar.

### 3. Build Algorithm and Disjoint Place Assignment

The builder (`packages/gazetteer/tools/pipeline/poi/build/rollups.ts`) scans `poi.db` sequentially in clustered `h3_cell` order and groups rows by res-9 H3 cell (`~439,657` distinct cells averaging ~74 POIs per cell):

1. **Country rollups:** each POI row already holds an uppercase ISO 3166-1 alpha-2 `country` code. Country totals and taxonomy-ancestor category counts accumulate directly with zero spatial queries.
2. **Cell-grouped disjoint admin assignment:** for each res-9 H3 cell, the builder computes the cell's bounding box and queries `WOFPolygonStore` (`packages/resolver-wof-sqlite/lib/polygon-store.ts`) once per target placetype (`locality`, `region`) to fetch candidate places overlapping the cell.
   - When a single candidate polygon encloses all four cell-bbox corners (the fast path for interior urban cells), every POI in the cell maps directly to that place with `containment_basis = "polygon"`.
   - When a cell straddles a boundary or overlaps multiple candidates, each POI tests `WOFPolygonStore.containsPoint(place.id, lat, lon)` against the candidates ordered by smallest bbox area first so enclaves resolve before their enclosing unit.
   - When no polygon contains a POI (for places lacking polygon rows in the sidecar), the builder falls back to the smallest admin `spr` bbox containing `(lat, lon)` for that country and placetype, stamping `containment_basis = "bbox"`.
   - Every POI assigns to at most one `locality` and at most one `region`, enforcing disjoint partitions per placetype without double counting.
3. **Taxonomy subtree rollups:** each POI's Overture category maps through `@mailwoman/poi-taxonomy` (`getAllCategories()`) to its canonical hierarchy ancestors. The builder increments every ancestor in a category's `hierarchy`, which guarantees `0 <= category_poi_count <= parent_category_poi_count <= all_poi_count`. For any category, `parent_category_id` selects the domain peer group (`hierarchy[1]` when `hierarchy.length >= 2`, such as `restaurant` for `chinese_restaurant`, or `hierarchy[0]` otherwise). Immediate parents (such as `asian_restaurant`) also exist as rollup rows so abductive taxonomy checks run in O(1) SQL lookups.

### 4. Three-Move Epistemic Aggregation Engine

The query engine lives in `packages/resolver-wof-sqlite/lib/poi/aggregate/` with pure helpers separated from database orchestration:

- `stats.ts`: deterministic pure statistics (median, first/third quartiles, IQR, percentile rank, rate per 100,000 residents, category share, and rank divergence).
- `abduction.ts`: deterministic competing-hypothesis builder emitting typed statements tagged with `StatementKind` (`fact`, `deduction`, `estimate`, `hypothesis`).
- `engine.ts`: SQLite reader and orchestration over `poi-rollups.db` and `admin-global-priority.db`.

#### Deduction

The engine resolves the requested category via `@mailwoman/poi-taxonomy` (accepting either a canonical category id such as `chinese_restaurant` or a natural phrase such as `"Chinese restaurant"`), resolves any requested `grouping` via `@mailwoman/registry/groupings` (retaining explicit `transcontinental` flags and `continents` provenance for transcontinental states such as `TR`, `RU`, `CY`, `KZ`, `GE`, `AZ`, with an opt-out `includeTranscontinental` filter), and verifies coverage through `defaultLayerCoverageProvider` (`CoverageQuestionKind.POICategoryAggregation`).

Each returned row distinguishes:

- `poiCount` (`epistemicStatus: "observed"`, `lowerBound: true`)
- `per100kResidents` (`epistemicStatus: "derived"`, `null` when population is absent, never coerced to zero)
- `population` (canonical denominator from `resolveCountryPopulations` or `resolvePlacePopulations`, preserving provenance source, vintage, and any disagreeing Overture conflict records)
- `containmentBasis` (`"polygon" | "bbox" | "country_partition"`) and `coverageBasis` (`"source_present"`)

A top-level `regionClaim` constructed via `buildRegionClaim` (`@mailwoman/evidence`) summarizes `unit: "places"`, total scope places, evaluated places, excluded places (`[]` under `source_present` because presence-only data doesn't license exclusion), `coverageFraction`, and counts of missing-population and bbox-fallback places.

#### Induction

Every row computes peer-normalized shares:

- `parentCategoryShare = poiCount / parentCategoryPOICount` (for example `chinese_restaurant / restaurant`)
- `allPOIShare = poiCount / allPOICount`

Across all peer places in the requested scope with positive mapped volume, `stats.ts` computes distribution summaries (`median`, `q1`, `q3`, `iqr`) for `per100kResidents`, `parentCategoryShare`, and `mappedParentPer100kResidents`, plus each row's `percentileRank` and `rankDivergence` (`|rank(per_capita) - rank(category_share)|`). No uncalibrated prevalence estimate is mixed into `observed` outputs.

#### Abduction

When `includeDiagnostics` is enabled (default `true`), `abduction.ts` attaches competing hypotheses whenever a row exhibits zero category hits, a low per-capita rate (below Q1 of peers), a high rank divergence between per-capita and category-share rankings (`>= 3` positions or `>= 25%` of peers), missing population, or bbox fallback. Each hypothesis uses `StatementKind` and reports `supporting`, `conflicting`, `missing`, and `discriminatingCheck` across four explanations:

1. `lower_local_density`: fewer physical venues exist per resident in this place.
2. `sparse_source_coverage`: Overture mapped fewer total venues here, measured against peer `mappedParentPer100kResidents` (mapped `restaurant` POIs per 100k residents) and `occupiedH3R6Cells`.
3. `taxonomy_granularity`: venues exist in Overture under a broader parent label (measured directly from the immediate parent category such as `asian_restaurant` and domain parent `restaurant`).
4. `boundary_or_denominator_mismatch`: admin polygon vs metro-area boundary mismatch, `bbox` fallback containment, or population-source conflict (`conflicts.length > 0` or missing population).

### 5. MCP and CLI Surface

- CLI build command: `mailwoman gazetteer build poi rollups` (`packages/mailwoman/cli/commands/gazetteer/build/poi/rollups.tsx`).
- MCP tool: `mailwoman_poi_aggregate` registered in `packages/mcp/lib/tools.ts` with flat snake_case OpenAI-compatible Zod schema, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.
- Auto-discovery: `resolveDefaultPOIRollupsDBPath` checks `--poi-rollups-db` then `$MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db`. Explicit bad paths fail loudly before query execution.
- `MCP_SERVER_INSTRUCTIONS` directs assistants to invoke `mailwoman_poi_aggregate` for cross-city or cross-country ranking, comparison, and per-capita questions and `mailwoman_poi_search` for listing individual venues.

## Verification

1. Unit and integration tests cover `StatementKind`, `poi-rollups.db` schema and builder (inline fixture verifying disjoint polygon assignment, `bbox` fallback, taxonomy subtree counts, and manifest md5 freshness), `stats.ts`, `abduction.ts`, `engine.ts`, and `mailwoman_poi_aggregate`.
2. Build `/mnt/mw/db/poi/poi-rollups.db` from `/mnt/mw/db/poi/poi.db`, `/mnt/mw/db/wof/admin-global-priority.db`, and `/mnt/mw/db/wof/wof-polygons-world-t0001-2026-11-25.db` and run live integration tests verifying London (`wof:101750367`), UK city rankings, and European country rankings with transcontinental provenance.
3. Update `MCP_EXPECTED_TOOLS` in `lib/release-kit/release/smoke/clean-install.ts`, `docs/articles/guides/use-mcp.mdx`, and `packages/mcp/README.md`.
4. Run live ChatGPT `codex` CLI (`codex exec --cd /tmp --skip-git-repo-check --ephemeral --json`) on both target queries against the compiled worktree MCP server and confirm turn-1 `mailwoman_poi_aggregate` invocation without web fallback.
