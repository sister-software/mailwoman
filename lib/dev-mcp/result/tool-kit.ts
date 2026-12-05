// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ChannelPinsSchema, type QueryIntentMarker } from "@mailwoman/core/pipeline"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { ignoreProgress, type ReportProgress } from "@mailwoman/mcp/progress/notifier"
import {
	appliedRow,
	channelsRow,
	decodeRow,
	explanationRows,
	localeHeadRow,
	rewriteRows,
	rooftopRows,
	systemRow,
	tokensRow,
} from "mailwoman/cli/debug-view/trace-rows"
import type { GeocodeRun } from "mailwoman/geocode"
import { DECODE_TRACE_FAULT } from "mailwoman/geocode/stages"
import { SwitchPinSchema } from "mailwoman/tools/eval-harness/rig/switch-pin"
import { z } from "zod"

import type { OracleMeter } from "#dev-mcp/arms/oracle-arm"
import type { Engine, EngineConfig, EngineRegistryLike } from "#dev-mcp/engine/registry"
import type { RowGrade } from "#dev-mcp/grading/grade"
import type { JobRegistry } from "#dev-mcp/process/jobs"
import type { EvalReport } from "#dev-mcp/runs/eval-report"
import { summarizeEvalReport } from "#dev-mcp/runs/eval-report"
import { summarizeGauntletReport, type GauntletReport } from "#dev-mcp/runs/gauntlet-report"
import { HOLDOUT_DEFAULT_N, HOLDOUT_SOURCES, type ResolvedInputSet } from "#dev-mcp/runs/input-sets"

/**
 * The provenance attached to each measurement result.
 */
export interface Provenance {
	engine_id: string
	tree_fingerprint: string
	git_head: string
	dirty: boolean
	dirty_files: string[]
	config_effective: Record<string, unknown>
	/**
	 * The lexicon or lookup file behind each fed channel of the engine's primary classifier, with its md5.
	 *
	 * An engine with no loaded lexicon lists none.
	 * A bundle swapped under an unchanged model shows here.
	 */
	lexicons: Array<{ channel: string; path: string; md5: string }>
	engine_build_ms: number
	engine_was_warm: boolean
	input_set: {
		set_id: string
		n: number
		sha256: string
		selection: string
		population_n: number | null
		why: string | null
		not_covered: string[]
		has_truth: ResolvedInputSet["hasTruth"]
		corpus_hash: string | null
		notes: string[]
	}
}

/**
 * Converts input-set metadata to the provenance shape.
 */
export function inputSetProvenance(set: ResolvedInputSet): Provenance["input_set"] {
	return {
		set_id: set.setID,
		n: set.n,
		sha256: set.sha256,
		selection: set.selection,
		population_n: set.populationN,
		why: set.why,
		not_covered: set.notCovered,
		has_truth: set.hasTruth,
		corpus_hash: set.corpusHash,
		notes: set.notes,
	}
}

/**
 * Builds the provenance record for a result from the engine that produced it and the input set it measured.
 */
export function provenanceFor(
	engine: {
		engineID: string
		effective: Record<string, unknown>
		fingerprint: { digest: string; gitHead: string; dirtyFiles: string[] }
		buildMs: number
		uses: number
		lexicons?: Array<{ channel: string; path: string; md5: string }>
	},
	set: ResolvedInputSet
): Provenance {
	return {
		engine_id: engine.engineID,
		tree_fingerprint: engine.fingerprint.digest,
		git_head: engine.fingerprint.gitHead,
		dirty: engine.fingerprint.dirtyFiles.length > 0,
		dirty_files: engine.fingerprint.dirtyFiles,
		config_effective: engine.effective,
		lexicons: engine.lexicons ?? [],
		engine_build_ms: engine.buildMs,
		engine_was_warm: engine.uses > 1,
		input_set: inputSetProvenance(set),
	}
}

const LITERAL_INPUT_WITH_TRUTH_SCHEMA = z.object({
	input: z.string().min(1),
	lat: z.number().describe("Truth latitude. Say where it came from in `why` — an invented pin grades nothing."),
	lon: z.number(),
	tolerance_m: z
		.number()
		.positive()
		.optional()
		.describe("Per-row distance tolerance. Omit to let the caller's threshold apply."),
	truth_type: z
		.string()
		.optional()
		.describe(
			"How the point was established — `rooftop`, `parcel`, `interpolated`, `centroid`. Stratifiable, because a " +
				"headline at 1 km lives or dies on it."
		),
	country: z
		.string()
		.length(2)
		.optional()
		.describe(
			"The ISO alpha-2 country the truth lies in, as a board row states it. `mwdev_diagnose` reads the expected " +
				"components' reachability against this country's rows; without it that reading is UNPROBED."
		),
	components: z
		.record(z.string(), z.string())
		.optional()
		.describe(
			"The expected components, tag to value, as a board row would state them. They are graded like a golden " +
				"row's, and `mwdev_diagnose` reads each admin component's reachability in the candidate table, so a row " +
				"can be checked for a band miss before it is written to a case file."
		),
})

const LITERAL_INPUT_SCHEMA = z.union([z.string(), LITERAL_INPUT_WITH_TRUTH_SCHEMA])

const LITERAL_INPUTS_DESCRIPTION =
	"Bare strings are observed without a truth point, so they are not graded. An object carrying `lat`/`lon` is GRADED against that point, " +
	"which is what makes this the authoring loop for a new board row: measure the candidates before writing the case " +
	"file, rather than writing rows and discovering the score afterwards."

/**
 * Validates the input-set selection that measurement tools accept.
 */
export const INPUT_SET_SCHEMA = z
	.union([
		z.object({
			kind: z.literal("board"),
			country: z.string().optional(),
			address_kind: z.string().optional(),
			status: z.string().optional(),
		}),
		z.object({
			kind: z.literal("panel"),
			version: z.enum(["v1", "v2", "v2.1", "v3", "v3.1"]).optional(),
			country: z.string().optional(),
			truth_type: z.string().optional(),
		}),
		z.object({
			kind: z.literal("open-truth"),
			lane: z.string().optional().describe("Optional lane filter, e.g. `en-us`, `fr-fr`, `de-de`, `eu-mixed`."),
			country: z.string().optional(),
		}),
		z.object({
			kind: z.literal("golden"),
			version: z.string().optional(),
			split: z.enum(["dev", "full"]).optional(),
		}),
		z.object({
			kind: z.literal("parity"),
			country: z.string().optional(),
		}),
		z.object({
			kind: z.literal("holdout"),
			source: z.enum(HOLDOUT_SOURCES).optional().describe("fr = BAN, us = FDIC. Default fr."),
			n: z.number().int().positive().optional().describe(`Draw size. Default ${HOLDOUT_DEFAULT_N}.`),
			seed: z
				.number()
				.int()
				.optional()
				.describe(
					"Omit for a genuinely fresh draw — the property that makes this the one set the model cannot have " +
						"memorized. Pass a seed only to REPRODUCE a draw (re-running one arm later, or a recorded-arm " +
						"comparison); a seeded set can be iterated against, which is how a held-out set stops being one."
				),
		}),
		z
			.object({
				kind: z.literal("ladder"),
				country: z.string().optional(),
				address_kind: z.string().optional(),
				status: z.string().optional(),
			})
			.describe(
				"The autocomplete ladder over a board filter: every truth-coordinate row expanded into its prefix rungs, each graded at the row's coordinate truth and tolerance with the row's country as the locale hint. Rows read as <id>@<rung length>."
			),
		z
			.object({
				kind: z.literal("clarity"),
				country: z.string().optional(),
				address_kind: z.string().optional(),
				status: z.string().optional(),
				levels: z.array(z.string()).optional(),
				limit: z.number().int().positive().optional(),
			})
			.describe(
				"Progressive-stripping clarity renderings (`full` down through street, venue, postcode, and locality rungs) over truth-coordinate board rows. Rows read as <id>#<level> and can be stratified by `level`."
			),
		z.object({
			kind: z.literal("literal"),
			inputs: z.array(LITERAL_INPUT_SCHEMA).min(1).describe(LITERAL_INPUTS_DESCRIPTION),
			why: z
				.string()
				.min(1)
				.describe("Why these inputs and not the board. Echoed into every result derived from this set."),
		}),
	])
	.describe('Which inputs to measure. `{"kind":"board"}` is the full regression board and is the default.')

/**
 * Validates engine configuration pins, using the CLI's key names.
 *
 * A switch takes `"production"`, `"on"` or `"off"`, and an unset switch is `"production"`.
 */
export const ENGINE_CONFIG_SCHEMA = z
	.object({
		locale: z.string().optional(),
		country_scope: z.enum(["auto", "locale", "none"]).optional(),
		default_country: z.string().optional(),
		bias: z.string().optional(),
		candidate_db: z.string().optional(),
		resolve_db: z.string().optional(),
		data_root: z.string().optional(),
		weights_cache: z
			.string()
			.optional()
			.describe(
				"Grade a CANDIDATE model instead of the installed one: a package-shaped directory " +
					"(`<root>/node_modules/@mailwoman/neural-weights-<locale>/`), as `mwdev_promotion_eval` takes. This is what makes " +
					"shipped-vs-candidate an ordinary two-arm comparison rather than a script. A root that is not staged is " +
					"REFUSED, not silently replaced by the shipped weights — the resolution ladder falls through, so an " +
					"unchecked typo would grade the default model under the candidate's name."
			),
		gazetteer_prior: SwitchPinSchema.optional(),
		place_country: SwitchPinSchema.optional(),
		place_country_threshold: z.number().optional(),
		fork_entity: SwitchPinSchema.optional(),
		county_designator_fallback: SwitchPinSchema.optional(),
		former_divisions: SwitchPinSchema.optional(),
		scope_country_retrieval: SwitchPinSchema.optional(),
		extent_admin_winner: SwitchPinSchema.optional(),
		pair_prior_word_pieces: SwitchPinSchema.optional(),
		pair_prior_child_postcode_strip: SwitchPinSchema.optional(),
		channels: ChannelPinsSchema.optional().describe(
			"Per-channel feed pins over the classifier's five soft-feature channels (anchor, gazetteer, country, " +
				'street_type, locality_surface). A channel pinned "off" is fed zeros in place of its built features, ' +
				"the absence state the training curriculum paints on a share of rows, so the result reads a TRAINED " +
				"input state rather than an untrained one. The trace records the pins beside the channels as fed. " +
				"This is the one-call form of the lexicon-ablation arms: it changes what the model is fed and no " +
				"loaded artifact."
		),
	})
	.strict()
	.describe(
		'Every pin, in the CLI\'s vocabulary. A switch takes "production", "on" or "off"; unset means "production".'
	)

/**
 * The shared services that each dev MCP tool factory receives.
 */
export interface DevToolDeps {
	registry: EngineRegistryLike
	jobs: JobRegistry
	startedAt: number
	/**
	 * Optional shared oracle budget meter so Google billing caps persist across calls.
	 */
	oracleMeter?: OracleMeter
}

/**
 * What a tool call receives beside its arguments.
 */
export interface DevToolContext {
	/**
	 * Reports the call's progress.
	 * It drops every step when the client sent no progress token.
	 */
	progress: ReportProgress
}

/**
 * The context of a call that drops every progress step, such as a test calling a handler directly.
 *
 * A handler that reports progress defaults its context to
 * this: `async (args, { progress } = WITHOUT_PROGRESS)`.
 */
export const WITHOUT_PROGRESS: DevToolContext = { progress: ignoreProgress }

/**
 * One dev MCP tool as registered with the server.
 *
 * The server always passes `context`.
 * It's optional so a test can call a handler with only its arguments.
 */
export interface DevTool {
	name: string
	description: string
	inputSchema: z.ZodObject<z.ZodRawShape>
	handler: (args: Record<string, unknown>, context?: DevToolContext) => Promise<unknown>
}

/**
 * The maximum number of diffs rendered as text.
 * Beyond it, results include only the structured list.
 */
export const RENDERED_DIFF_LIMIT = 40

/**
 * Two acquired engines, or the error that prevented the comparison.
 *
 * Take it with `using`.
 * Its disposal releases both engines' leases.
 */
export type TwoArms = Disposable &
	(
		| { base: Engine; candidate: Engine; error?: null }
		| { base?: null; candidate?: null; error: Record<string, unknown> }
	)

/**
 * Acquires a baseline engine and a candidate engine.
 *
 * It returns an error when `weightsCache` yields the baseline's engine,
 * because the candidate weights were then not applied.
 * It releases both leases before it returns that error.
 */
export async function acquireTwoArms(
	registry: EngineRegistryLike,
	options: {
		locale?: string | undefined
		weightsCache?: string | undefined
		armA?: EngineConfig | undefined
		armB?: EngineConfig | undefined
	}
): Promise<TwoArms> {
	const { locale, weightsCache, armA, armB } = options
	using leases = new DisposableStack()

	const configA: EngineConfig = {
		...(locale ? { locale } : {}),
		...armA,
	}

	const configB: EngineConfig = {
		...(locale ? { locale } : {}),
		...armB,
		...(weightsCache ? { weights_cache: weightsCache } : {}),
	}

	const base = leases.use(await registry.acquire(configA))
	const candidate = leases.use(await registry.acquire(configB))

	if (weightsCache && base.engineID === candidate.engineID) {
		return {
			[Symbol.dispose]: () => {},
			error: {
				error: "weights_cache did not take",
				requested: weightsCache,
				engine_id: candidate.engineID,
				summary:
					"Both arms resolved to the SAME engine, so the candidate weights were not applied and any " +
					"zero-difference result here would be meaningless. Check the path is a package-shaped directory " +
					"(<root>/node_modules/@mailwoman/neural-weights-<locale>/) and that it exists.",
			},
		}
	}

	const held = leases.move()

	return { base, candidate, [Symbol.dispose]: () => held.dispose() }
}

/**
 * Returns the flat component map of a geocode run's result as string values.
 */
export function componentsOf(run: GeocodeRun): Record<string, string> {
	return run.result.components as Record<string, string>
}

/**
 * Returns the parse trace without its large numeric matrices, keeping only each channel's confidence.
 */
export function slimParseTrace(parse: NonNullable<GeocodeRun["trace"]>["parse"]): Record<string, unknown> {
	const { logits, emissions, anchor, gazetteer, country, streetType, localitySurface, explanation, ...rest } = parse

	void logits
	void emissions

	const channel = (c: { confidence?: unknown } | null): unknown =>
		c && typeof c === "object" ? { confidence: c.confidence } : c

	return {
		...rest,
		anchor: channel(anchor ?? null),
		gazetteer: channel(gazetteer ?? null),
		country: channel(country ?? null),
		streetType: channel(streetType ?? null),
		localitySurface: channel(localitySurface ?? null),
		// Each ledger entry's per-cell deltas form a matrix, so the slim trace keeps their count.
		explanation: explanation
			? {
					...explanation,
					ledger: explanation.ledger.map(({ cells, ...entry }) => ({ ...entry, cellCount: cells.length })),
				}
			: null,
		matrices_omitted:
			"logits, emissions, per-channel feature matrices and the ledger's per-cell prior deltas omitted " +
			"(thousands of floats) — pass full_parse_trace: true for the raw numbers.",
	}
}

function droppedRow(run: GeocodeRun): string[] {
	const dropped = (run.result as { dropped_components?: Array<{ tag: string; value: string; kept: string }> })
		.dropped_components

	if (!dropped?.length) return []

	return [
		"projection: " +
			dropped.map((d) => `${d.tag} "${d.value}" DELETED — "${d.kept}" held the slot`).join("; ") +
			" — the flat map holds one value per tag, so these spans were parsed and then discarded (#1755). " +
			"A null component below may be this, not an absence in the input.",
	]
}

/**
 * Renders the query-intent advisories a run attached.
 *
 * A `QueryIntentMarker` leaves the selected answer unchanged.
 * Its declaration in `@mailwoman/core/pipeline` states this behavior.
 *
 * A marker therefore reports something about the answer rather than replacing or withholding it,
 * and `declared_coarser_answer` sits beside a coordinate the run returned.
 *
 * The row lists each marker and its evidence.
 * The rows around this one show whether the parse or the resolver walk left a component empty.
 *
 * An earlier version of this row called every marker a refusal and attributed
 * every empty component to the #1649 tier check.
 * That sentence appeared on rows whose components were populated and on markers with
 * no connection to that check, such as `poi_category` and `authority_designation`,
 * and a reader acting on it attributed a parse failure to a stage that hadn't run.
 */
function intentAdvisoryRow(run: GeocodeRun): string[] {
	const markers = (run.result as { intent_markers?: QueryIntentMarker[] }).intent_markers

	if (!markers?.length) return []

	const named = markers
		.map((marker) => {
			const evidence = marker.evidence ? ` ${stringifyJSON(marker.evidence)}` : ""

			return `${marker.code} via ${marker.mechanism}${evidence}`
		})
		.join(", ")

	return [`intent advisories (the answer below is unchanged by these): ${named}`]
}

/**
 * Renders a geocode run's trace as text rows, or explains in `absent_reason` why no trace exists.
 *
 * The first row states the locale and country scope the run answered under.
 * A run without a trace has that record too, so the row is present either way.
 */
export function renderTrace(run: GeocodeRun): { rendered: string[]; absent_reason?: string } {
	if (!run.trace) {
		const failed = run.faults.find((fault) => fault.stage === DECODE_TRACE_FAULT)

		return {
			rendered: [appliedRow(run.applied)],
			absent_reason: failed
				? `The decode's trace could not be built (${failed.name}: ${failed.message}). The answer is the one an untraced run gives.`
				: "No trace was recorded. Either the session was opened without `trace`, or the loaded bundle's classifier " +
					"cannot produce one — a property of the bundle, not a zero.",
		}
	}

	return {
		rendered: [
			appliedRow(run.applied),
			systemRow(run.trace),
			tokensRow(run.trace),
			channelsRow(run.trace),
			localeHeadRow(run.trace),
			decodeRow(run.trace),
			...rewriteRows(run.trace.stages).map((row) => `rewrite ${row.pass}: ${row.change}`),
			...rooftopRows(run.trace.stages).map((row) => `address points: ${row}`),
			...explanationRows(run.trace),
			...intentAdvisoryRow(run),
			...droppedRow(run),
			...resolverRows(run.trace),
		],
	}
}

function resolverRows(trace: NonNullable<GeocodeRun["trace"]>): string[] {
	const records = trace.resolver

	if (!records) {
		return ["resolver: (absent — this trace predates the resolver-interior records)"]
	}

	if (!records.length) {
		return ["resolver: no lookups performed (no resolvable node reached the walk)"]
	}

	return records.map((record) => {
		const query = [
			record.placetype,
			record.query.country ? `country=${record.query.country}` : null,
			record.query.parentID != null ? `parent=${record.query.parentID}` : null,
			record.query.regionQualifier ? `qualifier=${stringifyJSON(record.query.regionQualifier)}` : null,
			`limit=${record.query.limit}`,
		]
			.filter((part) => part !== null)
			.join(" ")

		const reach = record.reachableIn
			? record.reachableIn.length
				? `\n    UNREACHABLE, not absent — the key lives in ${record.reachableIn
						.map((b) => `${b.placetype}×${b.n}`)
						.join(", ")}. The band was chosen by the parse tag, so this is a mislabel, not missing data.`
				: "\n    absent — every admin band was probed and none holds this key. COVERAGE, not reachability."
			: ""

		const rows = record.candidates.map((c) => {
			const ranks = Object.entries(c.ranks)
				.map(([stage, rank]) => `${stage}:${rank}`)
				.join("→")

			const picked = record.picked && record.picked.id === c.id ? " ◀ PICKED" : ""

			// An unmeasured score prints as null with its reason, beside the key it ranked at.
			const score = c.scoreUnmeasured ? `null (${c.scoreUnmeasured}, ranked as ${c.score})` : String(c.score)

			return `    ${c.name} (${c.country} ${c.placetype} id=${c.id}) score=${score}${
				c.prominence != null && !c.scoreUnmeasured ? ` prom=${c.prominence.toFixed(2)}` : ""
			}${c.importance != null ? ` imp=${c.importance.toFixed(2)}` : ""}${
				c.population != null ? ` pop=${c.population}` : ""
			}${c.containedByQualifier != null ? ` contained=${c.containedByQualifier}` : ""} [${ranks}]${picked}`
		})

		const head =
			`resolver ${stringifyJSON(record.value)} → ${query}` +
			(record.checks.length ? ` checks=[${record.checks.join(",")}]` : "") +
			(record.picked
				? record.picked.source === "ranked"
					? ""
					: ` picked-via=${record.picked.source}`
				: " → NOTHING (picked: null)") +
			(record.candidatesTruncated ? ` (+${record.candidatesTruncated} rows past the cap)` : "") +
			reach

		return [head, ...rows].join("\n")
	})
}

/**
 * Counts, for each arm, the rows on which each opt-in mechanism fired, whether or not the result changed.
 */
export function firingSignals(rows: ComparedRow[]): Record<string, { a: number; b: number }> {
	const scoped = (row: ComparedRow, arm: "a" | "b"): boolean =>
		Boolean((row[arm] as { postcode_country_scope?: string | null }).postcode_country_scope)

	const promoted = (row: ComparedRow, arm: "a" | "b"): boolean =>
		Boolean((row[arm] as { capital_promotion?: string }).capital_promotion)

	const exempted = (row: ComparedRow, arm: "a" | "b"): boolean =>
		(row[arm] as { variant_alias_exemption?: string }).variant_alias_exemption === "applied"

	return {
		postcode_country_scope: {
			a: rows.filter((row) => scoped(row, "a")).length,
			b: rows.filter((row) => scoped(row, "b")).length,
		},
		capital_promotion: {
			a: rows.filter((row) => promoted(row, "a")).length,
			b: rows.filter((row) => promoted(row, "b")).length,
		},
		variant_alias_exemption: {
			a: rows.filter((row) => exempted(row, "a")).length,
			b: rows.filter((row) => exempted(row, "b")).length,
		},
	}
}

/**
 * One input measured under both comparison arms.
 *
 * `differed` and `grade` are independent, because the output can change without changing the grade.
 */
export interface ComparedRow {
	id: string
	input: string
	country: string | null
	address_kind: string | null
	status: string | null
	differed: boolean
	grade: RowGrade
	a: unknown
	b: unknown
	issues_a: string[]
	issues_b: string[]

	/**
	 * True when the place ID chains differ.
	 * It is `null` unless both arms report `place_ids`.
	 */
	identity_differed: boolean | null

	/**
	 * True when the result tiers differ.
	 * It is `null` unless both arms report a tier.
	 */
	tier_differed: boolean | null

	truth_tolerance_m?: number | null
	truth_type?: string | null
	level?: string | null
}

/**
 * A field that comparison results can be stratified by.
 *
 * `truth_tolerance_m` applies only to rows graded against a coordinate.
 */
export type StratumKey = "country" | "address_kind" | "status" | "truth_tolerance_m" | "truth_type" | "level"

const STRATUM_KEYS: readonly StratumKey[] = [
	"country",
	"address_kind",
	"status",
	"truth_tolerance_m",
	"truth_type",
	"level",
]

/**
 * Asserts that `by` is a known {@linkcode StratumKey}.
 *
 * @throws If `by` isn't a known stratum.
 */
export function assertStratumKey(by: string): asserts by is StratumKey {
	if (!STRATUM_KEYS.includes(by as StratumKey)) {
		throw new Error(
			`stratify_by ${stringifyJSON(by)} is not a stratum. Known: ${STRATUM_KEYS.join(", ")}. Bucketing an ` +
				"unrecognized key would report one `unknown` bucket, which reads as a stratified result and is not one."
		)
	}
}

/**
 * Groups rows by the key that `key` returns.
 * Every stratifier uses this function.
 */
export function bucketRows<Row>(rows: Row[], key: (row: Row) => string): Map<string, Row[]> {
	const buckets = new Map<string, Row[]>()

	for (const row of rows) {
		const bucket = buckets.get(key(row))

		if (bucket) {
			bucket.push(row)
		} else {
			buckets.set(key(row), [row])
		}
	}

	return buckets
}

function stratumValue(row: ComparedRow, by: StratumKey): string {
	switch (by) {
		case "country":
			return row.country ?? "unknown"
		case "address_kind":
			return row.address_kind ?? "unknown"
		case "status":
			return row.status ?? "unknown"
		case "truth_tolerance_m":
			return row.truth_tolerance_m != null ? `${row.truth_tolerance_m}m` : "unspecified"
		case "truth_type":
			return row.truth_type ?? "unspecified"
		case "level":
			return row.level ?? "unspecified"
	}
}

/**
 * Returns the difference and grade counts for each stratum.
 */
export function stratify(rows: ComparedRow[], by: StratumKey): Record<string, unknown> {
	const buckets = bucketRows(rows, (row) => stratumValue(row, by))

	const out: Record<string, unknown> = {}

	for (const [key, bucket] of [...buckets.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
		out[key] = {
			n: bucket.length,
			differed: bucket.filter((row) => row.differed).length,
			improved: bucket.filter((row) => row.grade === "improved").length,
			regressed: bucket.filter((row) => row.grade === "regressed").length,
			ungradeable: bucket.filter((row) => row.grade === "ungradeable").length,
		}
	}

	return out
}

/**
 * Summarizes a background job's report for display.
 *
 * A running check has no summary yet, because it writes `verdict.json` only when it finishes.
 */
export function summarizeJob(
	state: string,
	elapsedSeconds: number,
	report: GauntletReport | EvalReport,
	isCheck: boolean
): string {
	if (state === "running") {
		return isCheck
			? `Still running (${elapsedSeconds}s). A check writes verdict.json only at the end, so there is nothing to read yet.`
			: `Still running (${elapsedSeconds}s). Parsed from the log SO FAR: ${summarizeGauntletReport(report as GauntletReport)}`
	}

	return isCheck ? summarizeEvalReport(report as EvalReport) : summarizeGauntletReport(report as GauntletReport)
}
