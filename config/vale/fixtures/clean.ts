/**
 * @file Clean fixture for `config/vale/.vale-code.ini` + `AmbiguousShorthandCode.yml`. Zero alerts, of any severity.
 *   Every name below is in the rule's exceptions list because it is a real artifact — a package, a command, or a
 *   tracked filename — and prose that means one of them spells it in full. That's the "name the artifact by its
 *   filename" rule. This documents an artifact name. promotion-eval.ts refuses a candidate carrying a known regression
 *   and prints the ledger command on a pass. @mailwoman/locale-hint derives the hint the pipeline reads. v1-parse-eval,
 *   boundary-stress-eval and fr-admin-split-eval each grade a different board. mwdev_promotion_eval answers from the
 *   warm engine. The prose examples read naturally: the promotion eval refuses a regression, the parser is restricted
 *   to one locale, a release is published, a branch comes from origin/main, and the boundary between two packages is
 *   the PlaceLookup interface. Acronyms beside each other stay capitalized: the WOF FTS5 index, a BIO label, the ONNX
 *   graph, a USPS suffix. So do a SQL run such as NOT NULL, and a country list such as BE, NL, LU. A SQL fragment
 *   quoted in a comment stays quiet even though Vale reads the comment as plain text: SELECT id FROM t WHERE x = ? AND
 *   y = ?, spr.id IN (SELECT id FROM ancestors), a.pre <= d.pre AND d.post <= a.post, valid_from <= asOf AND (valid_to
 *   IS NULL OR valid_to > asOf), placetype='postalcode' AND country_id = ?. A code sense of a two-letter word stays
 *   quiet too: Portland, OR 97215, Whitby ON (128,377), Berlin (BE) and Saxony (SN), a weight of 1.0 with BE: on the
 *   next line.
 * Anything after this point has a stable shape.
 * Everything here uses the same framing.
 * String values preserve their original spelling.
 * Sibling nodes share the parent identifier.
 * Meaning depends on the surrounding record.
 * During a retry, the client reuses its request id.
 * Versioning follows the package release.
 * Hugging Face publishes the model artifacts.
 * Training ran for 60,000 steps.
 * Retraining used the same seed.
 * Birling Gap is a place name.
 * Wyoming is a state name.
 * Nursing is a source category.
 * East Gate is a street, and an airport gate or a boarding gate is a sub-venue designator.
 * The board groups airport gates, boarding gates, gb-street-gate and gate-house-venue rows.
 * Fort Worth is a city in Texas.
 * The NPPES record lists 4004 WORTH ST, DALLAS, TX.
 * The mailwoman corpus recipe command and corpus align-recipe write train files.
 * The push URL holds the x-access-token user.
 */

/**
 * Anchors the fixture as a module.
 *
 * The assertion is that the comments above produce no alerts.
 */
export const clean = 1

// The provenance grade of a zoning row is either `authoritative` or `inferred`.
// The loader validates each row, and it records the result.
// The distance, the policy, and the defence belong to each feature, so the answer is a polygon.
// Each row has exactly one provenance grade.
// The grades never merge.
// Each artifact contains rows of one provenance grade only.
// The parser reads the manifest before it validates each row.
// The client retries the request after following a redirect.
// A loader must not treat a missing file as an empty table.
// Crossing the threshold starts the ease from 0 toward 1.
// Hovering inside the hysteresis band keeps the active state.
// Dropping below the lower bound starts the reverse ease.
// Omitting this field keeps unconditional routing.
