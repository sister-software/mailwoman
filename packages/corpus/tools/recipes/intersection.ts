// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `intersection` recipe, the real-pair intersection training source.
 *
 *   Street pairs are real.
 *   The extraction matches the eval builder (`scripts/eval/build-intersection-real.ts`).
 *
 *   A node where two road edges (mtfcc S1*) with distinct FULLNAMEs meet is a real crossing.
 *   Real pairs avoid teaching fake street-street co-occurrences.
 *
 *   Leakage policy (mirrors the affix recipe's VT discipline):
 *
 *   - train counties: Cook IL (grid city) + Morris NJ (suburb).
 *   - golden (`--golden`) county: Washington VT (rural) only, the corpus defaultHoldout state.
 *   - Every crossing in data/eval/external/intersection-real.jsonl is excluded from both modes,
 *     by node id and by order-insensitive name pair (the eval shares all three counties).
 *
 *   Junction-format variety includes padded and tight `&` and `/`, `and`, `at`, `@`,
 *   and the leading phrases `corner of` and `intersection of`, crossed with tails
 *   (bare / `, ST` / `, ST ZIP` / `, City, ST [ZIP]`) and case variants.
 *   ZIPs are the crossing's own tiger edge zipl (real).
 *
 *   The locality tail comes from the NAD ZIP→city majority tables for Cook and Morris counties.
 *
 *   Audit: every emitted row is label-checked on the RAW surface via the char-offset span triple.
 *   Any violation fails the build (throws).
 *   A JSON audit report lands next to the output.
 *
 *   External inputs (`--edges-dir` and opts.edgesDir, both already on disk. Do not re-download):
 *
 *   - <edges-dir>/tl_2023_{17031,34027,50023}_edges.shp (unzipped tiger 2023 edges. default
 *     `$MAILWOMAN_DATA_ROOT/census/tiger2023-edges`, where `mailwoman situs interpolation` puts them)
 *   - `$MAILWOMAN_DATA_ROOT/nad-skeletons/us__{il__cook,nj__morris}__zip-city.csv`
 *     (ZIP→city tails, written by `packages/mailwoman/tools/dev-tools/corpus/nad-skeletons.run.ts`)
 */

import type { DuckDBConnection } from "@duckdb/node-api"
import type { ComponentTag } from "@mailwoman/codex/component"
import { sample } from "@mailwoman/core/math/random"
import { mulberry32 as makeMulberry32 } from "@mailwoman/core/utils"
import { openDuckDB } from "@mailwoman/duckdb"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { defaultRecipeSource } from "@mailwoman/source-register/source-names"
import type { PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import { stableSourceID } from "#adapters/source-id"
import { readCSVRecords, type CorpusRecipe } from "#recipes/scaffold"
import { weightedPick } from "#synthesizers/utils"
import { NAD_ZIP_CITY_COUNTIES, nadZipCityPath } from "#tools/us/recipes/skeleton-sources"
import type { CanonicalRow, LabeledRow } from "#types"
import { alignRow } from "#utils"

interface County {
	fips: string
	state: string
	regime: string
}

const TRAIN_COUNTIES: readonly County[] = [
	{ fips: "17031", state: "IL", regime: "grid-city" },
	{ fips: "34027", state: "NJ", regime: "suburb" },
]

const GOLDEN_COUNTIES: readonly County[] = [{ fips: "50023", state: "VT", regime: "rural" }]

const EVAL_GOLD_PATH = repoRootPath("data", "eval", "external", "intersection-real.jsonl")
/**
 * Where `mailwoman situs interpolation` unpacks the per-county tiger edges shapefiles.
 *
 * A Census download, so it sits beside the other Census vintages under `census/`.
 *
 * `--edges-dir` overrides it.
 */
const DEFAULT_EDGES_DIR = dataRootPath("census", "tiger2023-edges")

/**
 * One real crossing extracted from a county's tiger edges shapefile.
 */
interface Crossing {
	a: string
	b: string
	zip: string | null
	node: number
	fips: string
	state: string
}

/**
 * Junction forms.
 *
 * Weights favor the common connectors.
 * The tight (unpadded) variants and leading phrases each account for at least 5% of the mass.
 */
interface Form {
	id: string
	w: number
	render: (a: string, b: string) => string
}

const FORMS: readonly Form[] = [
	{ id: "amp", w: 0.2, render: (a, b) => `${a} & ${b}` },
	{ id: "and", w: 0.2, render: (a, b) => `${a} and ${b}` },
	{ id: "at", w: 0.12, render: (a, b) => `${a} at ${b}` },
	{ id: "slash", w: 0.08, render: (a, b) => `${a} / ${b}` },
	{ id: "slash-tight", w: 0.06, render: (a, b) => `${a}/${b}` },
	{ id: "amp-tight", w: 0.05, render: (a, b) => `${a}&${b}` },
	{ id: "at-sign", w: 0.06, render: (a, b) => `${a} @ ${b}` },
	{ id: "corner-of", w: 0.115, render: (a, b) => `corner of ${a} and ${b}` },
	{ id: "intersection-of", w: 0.115, render: (a, b) => `intersection of ${a} and ${b}` },
]

/**
 * Tail forms.
 * About 55% bare.
 *
 * An always-present tail teaches the model to read post-intersection text as a locality,
 * so the bare form keeps a majority.
 * City tails require a ZIP→city hit (Cook only).
 *
 * ZIP tails require the edge to include a zipl.
 * Misses downgrade to the region tail.
 */
interface Tail {
	id: string
	w: number
}

const TAILS: readonly Tail[] = [
	{ id: "bare", w: 0.55 },
	{ id: "region", w: 0.16 },
	{ id: "region-zip", w: 0.09 },
	{ id: "city-region", w: 0.08 },
	{ id: "city-region-zip", w: 0.12 },
]

interface Casing {
	id: string
	w: number
	apply: (s: string) => string
}

const CASES: readonly Casing[] = [
	{ id: "as-is", w: 0.82, apply: (s) => s },
	{ id: "upper", w: 0.12, apply: (s) => s.toUpperCase() },
	{ id: "lower", w: 0.06, apply: (s) => s.toLowerCase() },
]

/**
 * Words a connector may contribute as O tokens.
 *
 * The audit rejects any O token outside this set.
 * An unlabeled street/locality token would surface here.
 */
const CONNECTOR_O_TOKENS = new Set(["and", "at", "of", "corner", "intersection"])

/**
 * Street names that would make the connector ambiguous or break verbatim alignment:
 * embedded connector punctuation, or a standalone "and"/"at" word.
 */
const BAD_NAME = /[,&@/]|\b(and|at)\b/i

/**
 * Punctuation a connector form may leave between spans (besides whitespace): `, & @ /`.
 */
const CONNECTOR_PUNCT_RE = /^[\s,&@/]*$/

/**
 * Order-insensitive crossing key, for eval-leakage exclusion + pair dedup.
 */
const pairKey = (a: string, b: string): string => [a.toLowerCase(), b.toLowerCase()].toSorted().join("\u001F")

/**
 * One row of the intersection eval gold.
 * The shape this recipe reads to exclude eval crossings.
 */
interface EvalGoldRow {
	node: number | string
	components: { intersection_a: string; intersection_b: string }
}

/**
 * Load the eval's crossings so neither train nor golden ever sees them.
 */
async function readEvalExclusions(): Promise<{ nodes: Set<number>; pairs: Set<string> }> {
	const nodes = new Set<number>()
	const pairs = new Set<string>()

	if (!(await pathExists(EVAL_GOLD_PATH))) {
		console.error(`  WARN: eval gold not found at ${EVAL_GOLD_PATH} — no eval-leakage exclusion applied`)

		return { nodes, pairs }
	}

	for await (const row of JSONSpliterator.fromAsync<EvalGoldRow>(EVAL_GOLD_PATH)) {
		nodes.add(Number(row.node))
		pairs.add(pairKey(row.components.intersection_a, row.components.intersection_b))
	}

	return { nodes, pairs }
}

/**
 * Extract real crossings from one county's tiger edges shapefile.
 *
 * Same query shape as the eval builder (2 incident distinct S1* FULLNAMEs at a node, both names >=6 chars),
 * plus the edge zipl so tails can include the crossing's own ZIP.
 * Hash-ordered for seed-stable determinism.
 */
async function extractCrossings(
	db: DuckDBConnection,
	edgesDir: PathBuilderLike,
	county: County,
	seed: number
): Promise<Crossing[]> {
	const shp = `${edgesDir}/tl_2023_${county.fips}_edges.shp`

	const result = await db.runAndReadAll(`
		WITH incidence AS (
			SELECT TNIDF AS node, FULLNAME AS name, ZIPL AS zip
			FROM ST_Read('${shp}') WHERE MTFCC LIKE 'S1%' AND FULLNAME IS NOT NULL
			UNION ALL
			SELECT TNIDT AS node, FULLNAME AS name, ZIPL AS zip
			FROM ST_Read('${shp}') WHERE MTFCC LIKE 'S1%' AND FULLNAME IS NOT NULL
		),
		nodes AS (
			SELECT node,
				list_sort(list_distinct(list(name))) AS names,
				max(zip) AS zip
			FROM incidence GROUP BY node
			HAVING len(list_distinct(list(name))) = 2
		)
		SELECT node, names[1] AS a, names[2] AS b, zip,
			hash(node::VARCHAR || '${seed}') AS h
		FROM nodes
		WHERE len(names[1]) >= 6 AND len(names[2]) >= 6
		ORDER BY h
	`)

	const out: Crossing[] = []

	for (const r of result.getRowObjects()) {
		out.push({
			a: String(r.a),
			b: String(r.b),
			zip: r.zip == null ? null : String(r.zip),
			node: Number(r.node),
			fips: county.fips,
			state: county.state,
		})
	}

	return out
}

/**
 * ZIP → majority city in the training counties, from the NAD ZIP-to-city tables (real ZIP/city pairings).
 *
 * A missing table throws: an empty map would silently downgrade every city tail to the region tail.
 */
async function buildZipCityMap(): Promise<Map<string, string>> {
	const map = new Map<string, string>()

	for (const county of NAD_ZIP_CITY_COUNTIES) {
		const path = nadZipCityPath(county)

		if (!(await pathExists(path))) {
			throw new Error(
				`${path} is missing; write it with packages/mailwoman/tools/dev-tools/corpus/nad-skeletons.run.ts`
			)
		}

		for await (const row of readCSVRecords(path)) {
			const city = row.city ?? ""
			const zip = row.zip ?? ""

			if (!city || !/^\d{5}$/.test(zip) || BAD_NAME.test(city)) continue
			map.set(zip, city)
		}
	}

	return map
}

/**
 * Render one crossing → { raw, components, formID, tailID, caseID }.
 *
 * Components are inserted in claim order (streets first) so alignment can't grab
 * a region/postcode lookalike inside a street.
 */
function renderRow(
	random: () => number,
	crossing: Crossing,
	zipCity: Map<string, string>
): { raw: string; components: Partial<Record<ComponentTag, string>>; formID: string; tailID: string; caseID: string } {
	const form = weightedPick(FORMS, random, (f) => f.w)
	const body = form.render(crossing.a, crossing.b)

	let tail = weightedPick(TAILS, random, (t) => t.w)
	const city = crossing.zip ? (zipCity.get(crossing.zip) ?? null) : null

	// Downgrade unsatisfiable tails (no ZIP on the edge / no city for the ZIP) to the region tail.
	if ((tail.id === "region-zip" || tail.id === "city-region-zip") && !crossing.zip) {
		tail = TAILS[1]!
	}

	if ((tail.id === "city-region" || tail.id === "city-region-zip") && !city) {
		tail = TAILS[1]!
	}

	const components: Partial<Record<ComponentTag, string>> = { intersection_a: crossing.a, intersection_b: crossing.b }
	let raw = body

	if (tail.id === "region") {
		raw = `${body}, ${crossing.state}`
		components.region = crossing.state
	} else if (tail.id === "region-zip") {
		raw = `${body}, ${crossing.state} ${crossing.zip}`
		components.region = crossing.state
		components.postcode = crossing.zip!
	} else if (tail.id === "city-region") {
		raw = `${body}, ${city}, ${crossing.state}`
		components.locality = city!
		components.region = crossing.state
	} else if (tail.id === "city-region-zip") {
		raw = `${body}, ${city}, ${crossing.state} ${crossing.zip}`
		components.locality = city!
		components.region = crossing.state
		components.postcode = crossing.zip!
	}

	const casing = weightedPick(CASES, random, (c) => c.w)
	raw = casing.apply(raw)

	// Components keep their original case. alignRow matches case-insensitively
	// and labels the tokens of the (cased) raw.
	// The parquet row contains tokens+labels only.
	return { raw, components, formID: form.id, tailID: tail.id, caseID: casing.id }
}

/**
 * Label-correctness audit for one aligned row, on the RAW surface via the char-offset span triple.
 *
 * @returns A list of violations (empty = clean).
 * Re-derives the span checks independent of `alignRow`'s own assertion,
 * so a builder bug can't vouch for itself.
 */
function auditRow(row: LabeledRow, components: Partial<Record<ComponentTag, string>>): string[] {
	const errors: string[] = []
	const { raw, tokens, labels, span_starts, span_ends, span_tags } = row

	if (tokens.length !== labels.length) {
		errors.push("tokens/labels length mismatch")
	}

	if (!span_starts || !span_ends || !span_tags) {
		errors.push("missing the char-offset span triple (#519)")

		return errors
	}

	if (span_starts.length !== span_ends.length || span_starts.length !== span_tags.length) {
		errors.push(`span triple not parallel: ${span_starts.length}/${span_ends.length}/${span_tags.length}`)

		return errors
	}

	for (let i = 0; i < span_starts.length; i++) {
		if (!(span_starts[i]! >= 0 && span_starts[i]! < span_ends[i]! && span_ends[i]! <= raw.length)) {
			errors.push(`span ${span_tags[i]}@[${span_starts[i]}, ${span_ends[i]}) out of bounds`)
		}

		if (i > 0 && span_starts[i]! < span_ends[i - 1]!) {
			errors.push(`spans unsorted/overlapping at index ${i}`)
		}
	}

	if (errors.length) return errors

	const compCount = Object.keys(components).length

	if (span_tags.length !== compCount) {
		errors.push(`span count ${span_tags.length} != components ${compCount}`)
	}

	for (const [tag, value] of Object.entries(components)) {
		if (!value) continue
		const indices = span_tags.map((t, i) => (t === tag ? i : -1)).filter((i) => i >= 0)

		if (indices.length !== 1) {
			errors.push(`${tag}: expected 1 span, got ${indices.length}`)

			continue
		}

		const idx = indices[0]!
		const got = raw.slice(span_starts[idx]!, span_ends[idx]!)

		if (got.toLowerCase() !== value.toLowerCase()) {
			errors.push(`${tag} span "${got}" != component "${value}"`)
		}
	}

	// Negative space: every char outside the spans must be connector material.
	let cursor = 0
	const uncovered: string[] = []

	for (let i = 0; i < span_starts.length; i++) {
		if (span_starts[i]! > cursor) {
			uncovered.push(raw.slice(cursor, span_starts[i]!))
		}

		cursor = span_ends[i]!
	}

	if (cursor < raw.length) {
		uncovered.push(raw.slice(cursor))
	}

	for (const segment of uncovered) {
		const words = segment.match(/[\p{L}\p{N}]+/gu) ?? []

		for (const word of words) {
			if (!CONNECTOR_O_TOKENS.has(word.toLowerCase())) {
				errors.push(`illegal uncovered word "${word}"`)
			}
		}

		const punctOnly = segment.replaceAll(/[\p{L}\p{N}]+/gu, "")

		if (!CONNECTOR_PUNCT_RE.test(punctOnly)) {
			errors.push(`illegal uncovered punctuation in "${segment}"`)
		}
	}

	return errors
}

/**
 * Recipe registered with the corpus builder.
 *
 * See the file header for the parse behavior it exercises.
 * See `description` below for the generated surface form.
 */
export const intersectionRecipe: CorpusRecipe = {
	name: "intersection",
	description: "Real-pair intersection rows (US): TIGER 2023 EDGES crossings → audited intersection_a/b labels",
	mode: "generate",
	options: [
		{
			flag: "--edges-dir <dir>",
			description: `Unzipped TIGER 2023 EDGES dir. Default ${DEFAULT_EDGES_DIR}`,
		},
	],
	async run(opts, write) {
		const random = makeMulberry32(opts.seed)
		const count = opts.count ?? 40_000
		const source = opts.sourceName ?? defaultRecipeSource("synth-intersection")
		const edgesDir = opts.edgesDir ?? DEFAULT_EDGES_DIR
		const counties = opts.golden ? GOLDEN_COUNTIES : TRAIN_COUNTIES
		const exclusions = await readEvalExclusions()

		console.error(`  eval exclusions: ${exclusions.nodes.size} nodes, ${exclusions.pairs.size} pairs`)

		using db = await openDuckDB()

		await db.run("INSTALL spatial; LOAD spatial;")

		// Pool real crossings: eval-excluded, connector-safe names, one crossing per distinct pair.
		const pool: Crossing[] = []
		const seenPairs = new Set<string>()
		const stats = { evalExcluded: 0, badName: 0, dupPair: 0 }

		for (const county of counties) {
			const crossings = await extractCrossings(db, edgesDir, county, opts.seed)
			let kept = 0

			for (const c of crossings) {
				const key = pairKey(c.a, c.b)

				if (exclusions.nodes.has(c.node) || exclusions.pairs.has(key)) {
					stats.evalExcluded++

					continue
				}

				if (BAD_NAME.test(c.a) || BAD_NAME.test(c.b) || c.a.includes(c.b) || c.b.includes(c.a)) {
					stats.badName++

					continue
				}

				if (seenPairs.has(key)) {
					stats.dupPair++

					continue
				}

				seenPairs.add(key)
				pool.push(c)

				kept++
			}

			console.error(`  ${county.fips} (${county.state}, ${county.regime}): ${crossings.length} crossings, ${kept} kept`)
		}

		if (!pool.length) {
			throw new Error(`No crossings found — are the TIGER EDGES shapefiles present in ${edgesDir}?`)
		}

		const zipCity = opts.golden ? new Map<string, string>() : await buildZipCityMap()

		if (!opts.golden) {
			console.error(`  zip→city map: ${zipCity.size} ZIPs (OA Cook)`)
		}

		let emitted = 0
		let skipped = 0
		let guard = 0
		const formCounts: Record<string, number> = {}
		const tailCounts: Record<string, number> = {}
		const caseCounts: Record<string, number> = {}
		const countyCounts: Record<string, number> = {}
		const usedCrossings = new Set<number>()
		const seenRaw = new Set<string>()
		const auditErrors: Array<{ raw: string; violations: string[] }> = []
		const samples: Array<{ form: string; raw: string; tokens: readonly string[]; labels: readonly string[] }> = []

		while (emitted < count && guard++ < count * 10) {
			const crossing = sample(pool, random)
			const { raw, components, formID, tailID, caseID } = renderRow(random, crossing, zipCity)

			if (seenRaw.has(raw)) {
				skipped++

				continue
			}

			if (opts.golden) {
				seenRaw.add(raw)
				write(stringifyJSON({ raw, components, country: "US", form: formID }))
				formCounts[formID] = (formCounts[formID] ?? 0) + 1
				tailCounts[tailID] = (tailCounts[tailID] ?? 0) + 1
				caseCounts[caseID] = (caseCounts[caseID] ?? 0) + 1
				countyCounts[crossing.fips] = (countyCounts[crossing.fips] ?? 0) + 1
				usedCrossings.add(crossing.node)

				emitted++

				continue
			}

			const canonical: CanonicalRow = {
				raw,
				components,
				country: "US",
				locale: "en-US",
				source,
				source_id: stableSourceID(source, components),
				license:
					"TIGER/Line 2023 EDGES (US Census, public domain) real street pairs; National Address Database (public domain) Cook IL and Morris NJ zip-to-city tails",
			}

			// Verbatim-only alignment: raw is built from the component values, so a fuzzy fallback
			// could only ever mislabel (e.g. Claim a lookalike window for a near-duplicate street).
			const aligned = alignRow(canonical, { maxEditDistance: 0 })

			if (aligned.kind !== "labeled" || !aligned.row) {
				skipped++

				continue
			}

			const violations = auditRow(aligned.row, components)

			if (violations.length) {
				auditErrors.push({ raw, violations })

				continue
			}

			seenRaw.add(raw)
			write(stringifyJSON({ ...aligned.row, synth_method: "intersection", synth_base_id: null }))
			formCounts[formID] = (formCounts[formID] ?? 0) + 1
			tailCounts[tailID] = (tailCounts[tailID] ?? 0) + 1
			caseCounts[caseID] = (caseCounts[caseID] ?? 0) + 1
			countyCounts[crossing.fips] = (countyCounts[crossing.fips] ?? 0) + 1
			usedCrossings.add(crossing.node)

			if (samples.length < FORMS.length && !samples.some((s) => s.form === formID)) {
				samples.push({ form: formID, raw, tokens: aligned.row.tokens, labels: aligned.row.labels })
			}

			emitted++
		}

		const report = {
			mode: opts.golden ? "golden" : "train",
			rows: emitted,
			skipped,
			pool: { crossings: pool.length, used: usedCrossings.size, ...stats },
			per_county: countyCounts,
			forms: formCounts,
			tails: tailCounts,
			cases: caseCounts,
			audit: { errors: auditErrors.length, examples: auditErrors.slice(0, 10) },
			seed: opts.seed,
			source: "TIGER2023 EDGES via DuckDB ST_Read; node = 2 distinct S1* FULLNAMEs; eval crossings excluded",
			samples,
		}

		await writeLocalJSONFile(report, opts.output.replace(/\.jsonl$/, ".report.json"))

		console.error(
			`Done: emitted ${emitted} rows (skipped ${skipped}) from ${usedCrossings.size}/${pool.length} real crossings. → ${opts.output}\n` +
				`  forms: ${stringifyJSON(formCounts)}\n` +
				`  tails: ${stringifyJSON(tailCounts)}\n` +
				`  cases: ${stringifyJSON(caseCounts)}\n` +
				`  audit: ${auditErrors.length} violation(s)`
		)

		if (auditErrors.length) {
			throw new Error(`AUDIT FAILED — first violation: ${stringifyJSON(auditErrors[0])}`)
		}

		return { emitted, skipped }
	},
}
