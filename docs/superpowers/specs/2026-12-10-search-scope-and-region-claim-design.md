# Search-scope reporting, RegionClaim, and negative-answer semantics

**Date:** 2026-12-10
**Status:** Design of record for [#1987](https://github.com/sister-software/mailwoman/issues/1987) (descriptive reporting and `RegionClaim` implemented in `@mailwoman/evidence` and `packages/mailwoman/lib/poi/executor.ts`)
**Related:** [#1680](https://github.com/sister-software/mailwoman/issues/1680), [#1571](https://github.com/sister-software/mailwoman/issues/1571), [#1682](https://github.com/sister-software/mailwoman/issues/1682), [#2600](https://github.com/sister-software/mailwoman/issues/2600), [#3851](https://github.com/sister-software/mailwoman/issues/3851)

Every POI answer, miss, and spatial aggregation must state the exact spatial domain over which its counts and exclusions were measured. Today an empty result hides whether the system refused an underspecified query, searched a bounded area and found zero rows, or excluded defended regions to narrow where a missing entity could still sit.

## 1. Three features kept strictly separate

1. **Search-scope reporting (descriptive, ships independently):** reports the exact spatial scope the POI executor examined. PR #3837 shipped the initial pagination and mode summary (`POISearchMetadata`: `scope`, `totalMatched`, `returned`, `offset`, `limit`, `truncated`). This design adds the executor-derived scope descriptor (`resolvePOISearchScope` in `packages/mailwoman/lib/poi/executor.ts`) without changing any search radius or ranking behavior.
2. **Context-dependent scope selection (behavioral, opt-in until graded):** selects a search radius or region from a declarative constraint set. Any default-on behavioral change requires a passing release verdict against the registered release requirements in `packages/mailwoman/tools/eval-harness/release/current-spec.ts` (replacing the retired D-rule) with moved board rows reported as findings.
3. **Plausible-region inference and `RegionClaim` (set-valued answer type):** represents a geographic set with provenance, evaluated coverage, defended exclusions, and remaining area in `@mailwoman/evidence`. Both single-region POI misses and multi-place analytical aggregations ([#3851](https://github.com/sister-software/mailwoman/issues/3851)) consume this single type.

## 2. Four distinct geometries

The system keeps four geometric concepts as separate types and never collapses retrieval mechanics into claims about physical reality:

| Geometry            | Meaning                                                | Example (`hospital` in Iceland)                                                  |
| :------------------ | :----------------------------------------------------- | :------------------------------------------------------------------------------- |
| `search_scope`      | Region the executor probed at query time               | H3 k-ring or bounding box around settlements                                     |
| `constraint_domain` | Full region against which inference is bounded         | All Icelandic landmass (`~103,000 km²`)                                          |
| `evaluated_domain`  | Subset of `constraint_domain` with sufficient evidence | Cells carrying `designated` or `surveyed` coverage                               |
| `plausible_region`  | `evaluated_domain` minus defended exclusions           | Evaluated cells not ruled out by water, uninhabited terrain, or surveyed absence |

## 3. Frozen denominator semantics and `RegionClaim`

No percentage may appear without its evaluable coverage denominator beside it. Given a `scopeArea` (positive finite measure of `constraint_domain`, in `km2` or discrete place count), `evaluatedArea` (`0 <= evaluatedArea <= scopeArea`), `excludedArea` (`0 <= excludedArea <= evaluatedArea`), and `remainingArea = evaluatedArea - excludedArea`:

```text
coverageFraction  = evaluatedArea / scopeArea
plausibleFraction = evaluatedArea > 0 ? remainingArea / evaluatedArea : null
```

When `evaluatedArea` is `0`, `plausibleFraction` is `null` rather than `0` or `1`, because zero evaluated area licenses no plausible-fraction claim. A weakly covered 100 km² domain with `42 km²` evaluated, `17 km²` excluded, and `25 km²` remaining reports `coverageFraction = 0.42` and `plausibleFraction = 25 / 42 ≈ 0.595`, preventing the caller from reading `25%` as a global figure.

### Package home and wire shape

`RegionClaim` lives in `@mailwoman/evidence` (`packages/evidence/lib/region-claim.ts`, exported from `@mailwoman/evidence`) so `@mailwoman/evidence` remains a zero-data leaf package usable by `packages/mailwoman`, `packages/resolver-wof-sqlite`, `packages/dossier`, and `packages/mcp`.

Each `RegionClaim` contains:

- `unit`: `"km2" | "places"` so single-region geometry claims and multi-place aggregation domains ([#3851](https://github.com/sister-software/mailwoman/issues/3851)) share one audited invariant check.
- `domain` and `domainBasis`: identifier and explanation of `constraint_domain`.
- `evaluated` and `evaluatedBasis`: identifier and `CoverageBasis` (`designated`, `surveyed`, or `source_present`) of `evaluated_domain`.
- `excluded`: readonly array of `{ region, reason, basis, area }`, where exclusions grounded in layer absence require `supportsExclusion({ basis }) === true` (`designated` or `surveyed`) and physical/structural exclusions name their source layer and rule.
- `remaining`: identifier of the residual admissible region.
- `scopeArea`, `evaluatedArea`, `excludedArea`, `remainingArea`, `coverageFraction`, and `plausibleFraction`, validated by `buildRegionClaim(...)` so out-of-range areas or inconsistent totals throw at construction time.

## 4. Declarative scope modifiers and permutation invariance

Modifiers (`near me`, `in <city>`, declared mobility, category) form a declarative `ScopeConstraintSet`:

```ts
interface ScopeConstraintSet {
	anchor: { latitude: number; longitude: number } | null
	containment: { wofID: number | null; name: string | null; bbox: LatLonBounds | null } | null
	mobility: "walking" | "cycling" | "driving" | "transit" | null
	categoryIDs: readonly string[]
}
```

The scope resolver evaluates the entire constraint set at once rather than mutating a radius sequentially. Equivalent modifier orderings (`pharmacy near me in London` and `pharmacy in London near me`) normalize to identical `ScopeConstraintSet` values, giving **scope-modifier permutation invariance** as a conformance law candidate.

## 5. Intent hierarchy boundary

No implicit walking or driving default exists in this design. City density or metro classification must never stand in for caller intent, and [#1682](https://github.com/sister-software/mailwoman/issues/1682) remains the sole owner of intent-conditioned ranking policy:

1. Explicit mobility intent -> mobility-conditioned scope.
2. Declared non-mobility context -> category/context-conditioned scope.
3. Insufficient conditioning -> conservative default (`DEFAULT_MAX_RINGS = 16` or explicit `in <place>` bounding box) or refusal.

## 6. Three distinct negative answer shapes

Every negative outcome classifies explicitly into one of three shapes (`NegativeOutcomeKind` in `@mailwoman/evidence`):

1. **`refusal`**: no legitimate search scope exists (for example, bare `hospital` with no anchor or bias point, yielding `anchor_required`).
2. **`searched_miss`**: the executor searched a defined `search_scope` and observed zero matching rows. Because `poi.db` cells currently record `basis = source_present`, zero hits report a searched miss with `coverageBasis: "source_present"` rather than confirmed absence.
3. **`inferential_miss`**: zero matching rows were found, defended exclusions narrowed the evaluated domain, and a `RegionClaim` quantifies the remaining plausible region alongside `coverageFraction`.

## 7. Reported scope matches executor scope by construction

PR #1976 (`packages/mailwoman/lib/observations/absence-route.ts`) established the pattern: `packages/mailwoman/lib/poi/scope.ts` exports `resolvePOISearchScope(intent)` as the one scope resolver for both execution and reporting. No downstream caller or MCP formatter may reconstruct search scope from query text independently.

## 8. Geometry ladder and behavioral context fixtures

Two complementary fixture sets validate this design:

- **Closed-region geometry and denominator ladder**: Vatican City (`~0.49 km²`), Luxembourg (`~2,586 km²`), Hawaii (`~28,300 km²`), and Iceland (`~103,000 km²`). All four regions are present in global `poi-2026-11-18-global.db` and exercise area arithmetic, partial coverage fractions, and exclusion totals across five orders of magnitude.
- **Same-category context fixtures**: `pharmacy` with explicit walking mobility in central London, `pharmacy` with explicit driving mobility in suburban Dallas, `pharmacy` with explicit city containment (`in London`), and bare `pharmacy` with no anchor (refusal).
