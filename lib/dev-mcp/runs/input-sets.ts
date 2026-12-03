// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Resolves measurement input sets and reports each set's selection, size,
 *   truth coverage and content hash.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { mulberry32 } from "@mailwoman/core/math/random"
import { repoRootPath } from "@mailwoman/core/paths"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { isPresent } from "@mailwoman/core/values/objects"
import { ladderRungs } from "mailwoman/tools/eval-harness/evaluation/autocomplete-ladder"
import { loadRegressionCases, regressionCorpusHash } from "mailwoman/tools/eval-harness/gauntlet/cases/load"
import type { SeedCase } from "mailwoman/tools/eval-harness/gauntlet/cases/seed-case"
import { clarityVariants } from "mailwoman/tools/eval-harness/gauntlet/clarity"
import { drawHoldoutSample, holdoutSources } from "mailwoman/tools/eval-harness/gauntlet/holdout"
import { routeCountry } from "mailwoman/tools/eval-harness/gauntlet/routing"
import type { PathBuilderLike } from "path-ts"

import type { Selection } from "#dev-mcp/result/power"

const PARITY_FIXTURES_RELATIVE_PATH = "packages/mailwoman/tools/eval-harness/fixtures/parity-corpus.triaged.jsonl"
const OPEN_TRUTH_PANEL_RELATIVE_PATH = "docs/static/benchmarks/open-truth-panel.jsonl"

const OPEN_TRUTH_LANE_LOCALES: Readonly<Record<string, string>> = {
	"en-us": "en-US",
	"fr-fr": "fr-FR",
	"de-de": "de-DE",
	"en-au": "en-AU",
	"en-nz": "en-NZ",
	"eu-mixed": "en-US",
}

/**
 * A reference to one input set, discriminated by `kind`.
 *
 * A `literal` set must include `why`, the rationale for the hand-picked inputs.
 */
export type InputSetRef =
	| { kind: "board"; country?: string; address_kind?: string; status?: string }
	| { kind: "panel"; version?: PanelVersion; country?: string; truth_type?: string }
	| { kind: "open-truth"; lane?: string; country?: string }
	| { kind: "golden"; version?: string; split?: GoldenSplit }
	| { kind: "parity"; country?: string }
	| { kind: "holdout"; source?: HoldoutSource; n?: number; seed?: number }
	| { kind: "ladder"; country?: string; address_kind?: string; status?: string }
	| { kind: "clarity"; country?: string; address_kind?: string; status?: string; levels?: string[]; limit?: number }
	| {
			kind: "literal"
			inputs: Array<string | LiteralInputWithTruth>
			why: string
	  }

/**
 * The held-out sources: BAN for France and FDIC for the United States.
 */
export const HOLDOUT_SOURCES = ["fr", "us"] as const

type HoldoutSource = (typeof HOLDOUT_SOURCES)[number]

/**
 * The default number of rows in a holdout draw.
 */
export const HOLDOUT_DEFAULT_N = 300

const PANEL_VERSIONS = ["v1", "v2", "v2.1", "v3", "v3.1"] as const

type PanelVersion = (typeof PANEL_VERSIONS)[number]

/**
 * The golden splits.
 *
 * `dev` is the tuning split.
 * `full` includes the held-back rows.
 */
const GOLDEN_SPLITS = ["dev", "full"] as const

type GoldenSplit = (typeof GOLDEN_SPLITS)[number]

/**
 * A hand-picked input with a caller-supplied truth coordinate.
 */
interface LiteralInputWithTruth {
	input: string
	lat: number
	lon: number
	tolerance_m?: number
	truth_type?: string
	/**
	 * The ISO alpha-2 country the truth lies in, as a board row states it.
	 */
	country?: string
	/**
	 * The expected components, tag to value, as a board row would state them.
	 */
	components?: Record<string, string>
}

/**
 * One input row with its routing hints and truth.
 */
export interface ResolvedInput {
	/**
	 * The source case ID, or the index of a literal input.
	 */
	id: string
	input: string
	country: string | null
	/**
	 * Runtime routing uses this country overlay.
	 */
	routeCountry: string | null
	/**
	 * The locale region that scopes the fuzzy resolver tier on board rows.
	 */
	fuzzyCountryScope: string | null
	/**
	 * The board row's own resolver country.
	 */
	defaultCountry: string | null
	addressKind: string | null
	status: string | null
	/**
	 * The board case with its expectations.
	 * Literal inputs have none.
	 */
	seed: SeedCase | null
	/**
	 * The truth coordinate for distance grading.
	 */
	truthLat: number | null
	truthLon: number | null
	/**
	 * The provenance type of the truth point, used for stratification.
	 */
	truthType: string | null
	/**
	 * The row's distance tolerance in meters.
	 */
	toleranceM: number | null
	/**
	 * The expected components of a golden or parity row, or of a literal input that states them.
	 */
	expectComponents: Record<string, string> | null
	/**
	 * Optional stripping level for clarity or ladder rows (for example `no_postcode` or `street_locality`).
	 */
	level?: string | null
}

/**
 * Builds a {@linkcode ResolvedInput}, with every field the caller leaves out set to `null`.
 */
export function resolvedInput(row: Pick<ResolvedInput, "id" | "input"> & Partial<ResolvedInput>): ResolvedInput {
	return {
		country: null,
		routeCountry: null,
		fuzzyCountryScope: null,
		defaultCountry: null,
		addressKind: null,
		status: null,
		seed: null,
		truthLat: null,
		truthLon: null,
		truthType: null,
		toleranceM: null,
		expectComponents: null,
		level: null,
		...row,
	}
}

/**
 * A resolved input set with its provenance and truth coverage.
 */
export interface ResolvedInputSet {
	setID: string
	inputs: ResolvedInput[]
	n: number
	sha256: string
	selection: Selection
	/**
	 * The size of the population a subset was drawn from.
	 */
	populationN: number | null
	/**
	 * The rationale for a hand-picked set, repeated in results.
	 */
	why: string | null
	/**
	 * The population strata this set excludes.
	 */
	notCovered: string[]
	/**
	 * Row counts by truth type.
	 *
	 * The type counts may overlap.
	 * The `any` and `none` counts partition the rows.
	 */
	hasTruth: { components: number; coordinates: number; tier: number; any: number; none: number }
	/**
	 * The regression corpus hash of a board-derived set.
	 */
	corpusHash: string | null
	notes: string[]
}

function countStrata(cases: SeedCase[], pick: (c: SeedCase) => string | null): Map<string, number> {
	const counts = new Map<string, number>()

	for (const row of cases) {
		const key = pick(row)

		if (!key) continue

		counts.set(key, (counts.get(key) ?? 0) + 1)
	}

	return counts
}

function truthCounts(cases: SeedCase[]): ResolvedInputSet["hasTruth"] {
	let components = 0
	let coordinates = 0
	let tier = 0
	let any = 0
	let none = 0

	for (const row of cases) {
		const hasComponents = Boolean(row.expectComponents || row.expectComponentRenderings)
		const hasCoordinates = typeof row.expectLat === "number" && typeof row.expectLon === "number"
		const hasTier = Boolean(row.expectTier)

		if (hasComponents) {
			components++
		}

		if (hasCoordinates) {
			coordinates++
		}

		if (hasTier) {
			tier++
		}

		if (hasComponents || hasCoordinates || hasTier) {
			any++
		} else {
			none++
		}
	}

	return { components, coordinates, tier, any, none }
}

/**
 * Resolves a reference to its rows, excluded strata and notes.
 */
export async function resolveInputSet(ref: InputSetRef): Promise<ResolvedInputSet> {
	switch (ref.kind) {
		case "literal":
			return resolveLiteral(ref)
		case "board":
			return resolveBoard(ref)
		case "panel":
			return resolvePanel(ref)
		case "open-truth":
			return resolveOpenTruth(ref)
		case "golden":
			return resolveGolden(ref)
		case "parity":
			return resolveParity(ref)
		case "holdout":
			return resolveHoldout(ref)
		case "ladder":
			return resolveLadder(ref)
		case "clarity":
			return resolveClarity(ref)
	}
}

/**
 * Expands each board row that has a truth coordinate into autocomplete prefixes.
 *
 * Each prefix keeps its row's coordinate truth, tolerance, and country hints, while
 * stripping full-address component and tier assertions that prefix rungs cannot satisfy.
 */
async function resolveLadder(ref: Extract<InputSetRef, { kind: "ladder" }>): Promise<ResolvedInputSet> {
	const board = await resolveBoard({
		kind: "board",
		country: ref.country,
		address_kind: ref.address_kind,
		status: ref.status,
	})

	const withTruth = board.inputs.filter((row) => typeof row.truthLat === "number" && typeof row.truthLon === "number")
	const rungs: ResolvedInput[] = []

	for (const row of withTruth) {
		for (const rung of ladderRungs(row.input)) {
			rungs.push({
				...row,
				id: `${row.id}@${rung.length}`,
				input: rung,
				seed: null,
				expectComponents: null,
				routeCountry: row.routeCountry ?? row.country,
				fuzzyCountryScope: row.fuzzyCountryScope ?? row.country,
				defaultCountry: row.defaultCountry ?? row.country,
				level: rung === row.input ? "full" : `prefix:${rung.length}`,
			})
		}
	}

	const slug = board.setID.replace(/^board/, "ladder")

	return {
		setID: slug,
		inputs: rungs,
		n: rungs.length,
		sha256: sha256Hex(rungs.map((r) => `${r.id}\t${r.input}`)),
		selection: "subset",
		populationN: board.populationN ?? board.n,
		notCovered: [
			...board.notCovered,
			...(withTruth.length !== board.inputs.length
				? [`${board.inputs.length - withTruth.length} board rows carry no coordinate truth and have no ladder`]
				: []),
		],
		why: null,
		hasTruth: coordinateTruthCounts(rungs),
		corpusHash: board.corpusHash,
		notes: [
			`${withTruth.length} board rows expanded into ${rungs.length} prefix rungs; a row's id becomes <id>@<rung length>.`,
			"Every rung is graded at its row's coordinate truth and tolerance (without full-address component or tier pins) and carries the row's country as route, fuzzy scope, and default country.",
			'Use execution_path: "board-routed" to preserve per-rung country hints.',
		],
	}
}

/**
 * Expands each truth-coordinate board row into progressive-stripping clarity renderings
 * (`full` plus every level in `CLARITY_LEVELS` supported by the row's asserted components).
 */
async function resolveClarity(ref: Extract<InputSetRef, { kind: "clarity" }>): Promise<ResolvedInputSet> {
	const board = await resolveBoard({
		kind: "board",
		country: ref.country,
		address_kind: ref.address_kind,
		status: ref.status,
	})

	const withTruth = board.inputs.filter((row) => typeof row.truthLat === "number" && typeof row.truthLon === "number")
	const selected = ref.limit ? withTruth.slice(0, ref.limit) : withTruth
	const allowedLevels = ref.levels?.length ? new Set(ref.levels) : null
	const renderings: ResolvedInput[] = []

	for (const row of selected) {
		const variants = [
			{ level: "full", input: row.input },
			...clarityVariants({
				id: row.id,
				input: row.input,
				country: row.country ?? "",
				components: row.seed?.expectComponents ?? row.expectComponents ?? {},
			}),
		]

		for (const variant of variants) {
			if (allowedLevels && !allowedLevels.has(variant.level)) continue

			renderings.push({
				...row,
				id: `${row.id}#${variant.level}`,
				input: variant.input,
				seed: null,
				expectComponents: null,
				routeCountry: row.routeCountry ?? row.country,
				// Clarity measures progressive stripping without a default-country bias.
				fuzzyCountryScope: null,
				defaultCountry: null,
				level: variant.level,
			})
		}
	}

	const slug = board.setID.replace(/^board/, "clarity")

	return {
		setID: slug,
		inputs: renderings,
		n: renderings.length,
		sha256: sha256Hex(renderings.map((r) => `${r.id}\t${r.input}`)),
		selection: "subset",
		populationN: board.populationN ?? board.n,
		notCovered: [
			...board.notCovered,
			...(withTruth.length !== board.inputs.length
				? [`${board.inputs.length - withTruth.length} board rows carry no coordinate truth and have no clarity ladder`]
				: []),
		],
		why: null,
		hasTruth: coordinateTruthCounts(renderings),
		corpusHash: board.corpusHash,
		notes: [
			`${selected.length} board rows expanded into ${renderings.length} clarity renderings; a row's id becomes <id>#<level>.`,
			"Stratify by `level` in `mwdev_compare` to compare graceful degradation across arms.",
		],
	}
}

/**
 * Draws a sample from a held-out source.
 *
 * The draw is unseeded by default.
 * A seed reproduces the same sample.
 */
async function resolveHoldout(ref: Extract<InputSetRef, { kind: "holdout" }>): Promise<ResolvedInputSet> {
	const source = ref.source ?? "fr"
	const n = ref.n ?? HOLDOUT_DEFAULT_N
	const definition = holdoutSources()[source]

	if (!definition) {
		throw new Error(`input set: unknown holdout source ${stringifyJSON(source)}. Known: ${HOLDOUT_SOURCES.join(", ")}.`)
	}

	if (!(await pathExists(definition.file))) {
		throw new Error(
			`input set: the ${definition.label} staging file is not at ${definition.file}. Refusing rather than resolving ` +
				"to an empty set — a run over zero rows reports zero differences, which reads as no effect."
		)
	}

	const { sample, drawnFrom } = await drawHoldoutSample(definition, n, !ref.seed ? undefined : mulberry32(ref.seed))

	if (!sample.length) {
		throw new Error(`input set: the ${definition.label} draw produced no rows from ${definition.file}.`)
	}

	const inputs: ResolvedInput[] = sample.map((row, index) =>
		resolvedInput({
			id: `${source}-${index}`,
			input: row.query,
			country: source.toUpperCase(),
			truthLat: row.lat,
			truthLon: row.lon,
			// Both sources are national house-number address points.
			truthType: "rooftop",
		})
	)

	return {
		setID: `holdout:${source}/${n}${!ref.seed ? "" : `/seed-${ref.seed}`}`,
		inputs,
		n: inputs.length,
		sha256: sha256Hex(inputs.map((row) => `${row.id}\t${row.input}`)),
		selection: "random-draw",
		populationN: drawnFrom,
		why: null,
		notCovered: [
			"Everything the source itself excludes: both parsers keep only rows with a house number, a street and a " +
				"locality, and drop the postcode to leave the bare form.",
		],
		hasTruth: coordinateTruthCounts(inputs),
		corpusHash: null,
		notes: [
			`${definition.label}, ${inputs.length} rows drawn from ${drawnFrom.toLocaleString("en-US")} parseable rows.`,
			!ref.seed
				? "UNSEEDED — a genuinely fresh draw. Re-running this reference produces different rows, which is what makes " +
					"it the one set the model cannot have memorized. Two arms inside a single call still see the same rows."
				: `Seeded with ${ref.seed}, so this exact set is reproducible. That also means it can be iterated against, ` +
					"which is how a held-out set stops being held out — use a seed to re-run a comparison, not to tune.",
		],
	}
}

/**
 * Resolves a caller-selected list of inputs.
 */
async function resolveLiteral(ref: Extract<InputSetRef, { kind: "literal" }>): Promise<ResolvedInputSet> {
	if (!ref.inputs.length) throw new Error("input set: a literal set needs at least one input")

	if (!ref.why?.trim()) {
		throw new Error(
			"input set: a literal set requires `why`. A hand-picked panel is a claim about what is worth measuring, " +
				"and the claim is recorded next to every number the set produces."
		)
	}

	// Coordinates let the grader check the location.
	// If the literal input supplies components, the grader checks those too.
	// A bare string can only be observed.
	const rows: ResolvedInput[] = ref.inputs.map((entry, index) =>
		typeof entry === "string"
			? resolvedInput({ id: String(index), input: entry })
			: resolvedInput({
					id: String(index),
					input: entry.input,
					truthLat: entry.lat,
					truthLon: entry.lon,
					toleranceM: entry.tolerance_m ?? null,
					truthType: entry.truth_type ?? null,
					country: entry.country?.toUpperCase() ?? null,
					expectComponents: entry.components ?? null,
				})
	)

	const graded = rows.filter((row) => row.truthLat !== null).length
	const withComponents = rows.filter((row) => row.expectComponents !== null).length

	// The digest includes the truth coordinates and components, so sets graded differently get different IDs.
	const digest = rows.map(
		(row) =>
			`${row.input}\u0000${row.truthLat ?? ""}\u0000${row.truthLon ?? ""}\u0000` +
			(row.expectComponents ? stringifyJSON(row.expectComponents) : "")
	)

	return {
		setID: `literal:${sha256Hex(digest).slice(0, 12)}`,
		inputs: rows,
		n: rows.length,
		sha256: sha256Hex(digest),
		selection: "hand-picked",
		populationN: null,
		why: ref.why,
		notCovered: [],
		hasTruth: {
			components: withComponents,
			coordinates: graded,
			tier: 0,
			any: graded,
			none: rows.length - graded,
		},
		corpusHash: null,
		notes: [
			graded === 0
				? "Hand-picked inputs carry no expectations, so this set can be observed but not graded."
				: graded === rows.length
					? `All ${graded} rows carry a truth COORDINATE, so this set grades on distance. ` +
						(withComponents === rows.length
							? "Every row also states expected components, so a row that lands within tolerance but parsed the wrong " +
								"thing fails on them."
							: `${withComponents} of them state expected components; the rest carry no component or tier truth — a ` +
								"row can be right to the meter and still have parsed the wrong thing.")
					: `${graded} of ${rows.length} rows carry a truth coordinate; the rest are observed only. Read the graded ` +
						"fraction against its own denominator, never against n.",
			"Results from this set report their confidence bound in the summary sentence — see power.ts.",
		],
	}
}

/**
 * Resolves the full regression board or a filtered subset.
 */
async function resolveBoard(ref: Extract<InputSetRef, { kind: "board" }>): Promise<ResolvedInputSet> {
	const all = await loadRegressionCases()

	const corpusHash = regressionCorpusHash(all)

	const filtered = all.filter((row) => {
		if (ref.country && row.country.toLowerCase() !== ref.country.toLowerCase()) return false

		if (ref.address_kind && row.addressKind !== ref.address_kind) return false

		if (ref.status && row.status !== ref.status) return false

		return true
	})

	const isSubset = filtered.length !== all.length
	const notCovered: string[] = []

	if (isSubset) {
		const keptCountries = new Set(filtered.map((r) => r.country))
		const droppedCountries = [...new Set(all.map((r) => r.country))].filter((c) => !keptCountries.has(c))
		const keptKinds = new Set(filtered.map((r) => r.addressKind))
		const droppedKinds = [...countStrata(all, (r) => r.addressKind).keys()].filter((k) => !keptKinds.has(k))

		if (droppedCountries.length) {
			notCovered.push(`countries excluded: ${droppedCountries.toSorted().join(", ")}`)
		}

		if (droppedKinds.length) {
			notCovered.push(`address kinds excluded: ${droppedKinds.toSorted().join(", ")}`)
		}
	}

	const slugParts = [ref.country, ref.address_kind, ref.status].filter(isPresent)

	return {
		setID: slugParts.length ? `board:${slugParts.join("/")}` : "board",
		inputs: filtered.map((seed) => {
			const hasTruth = typeof seed.expectLat === "number" && typeof seed.expectLon === "number"

			return resolvedInput({
				id: seed.id,
				input: seed.input,
				country: seed.country,
				routeCountry: routeCountry(seed),
				fuzzyCountryScope: seed.locale?.split("-")[1] || null,
				defaultCountry: seed.defaultCountry || null,
				addressKind: seed.addressKind,
				status: seed.status,
				seed,
				truthLat: hasTruth ? seed.expectLat! : null,
				truthLon: hasTruth ? seed.expectLon! : null,
				toleranceM: seed.expectToleranceM ?? null,
			})
		}),
		n: filtered.length,
		sha256: sha256Hex(filtered.map((r) => `${r.id}\t${r.input}`)),
		selection: isSubset ? "subset" : "full",
		populationN: isSubset ? all.length : null,
		why: null,
		notCovered,
		hasTruth: truthCounts(filtered),
		corpusHash,
		notes: isSubset
			? [`Declared subset of the ${all.length}-row board.`]
			: [`The full regression board, ${all.length} rows, corpus ${corpusHash.slice(0, 12)}.`],
	}
}

/**
 * One row of a JSONL corpus.
 *
 * Every field is optional because the files come from outside this package.
 */
interface CorpusRow {
	id?: string
	input?: string
	raw?: string
	country?: string
	locale?: string
	truth_lat?: number
	truth_lon?: number
	truth_type?: string
	tolerance_m?: number | null
	expect?: Record<string, string[] | string>
	components?: Record<string, string>
}

/**
 * Reads a JSONL corpus.
 *
 * @throws When the file is missing.
 * An empty set would report zero differences and look like no effect.
 */
async function readCorpus(path: PathBuilderLike, what: string): Promise<CorpusRow[]> {
	if (!(await pathExists(path))) {
		throw new Error(
			`${what} not found at ${path}. Refusing rather than resolving to an empty set — a run over zero rows reports ` +
				"zero differences, which reads as no effect."
		)
	}

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- a fixed operator artifact of a few hundred rows, read once
	return (await readLocalTextFile(path))
		.split("\n")
		.filter(isPresent)
		.map((line) => parseJSONStrict<CorpusRow>(line))
}

/**
 * Counts truth for rows whose only possible expectations are coordinates and components.
 */
function coordinateTruthCounts(rows: ResolvedInput[]): ResolvedInputSet["hasTruth"] {
	let coordinates = 0
	let components = 0
	let any = 0
	let none = 0

	for (const row of rows) {
		const hasCoordinates = typeof row.truthLat === "number" && typeof row.truthLon === "number"
		const hasComponents = Boolean(row.seed?.expectComponents ?? row.expectComponents)

		if (hasCoordinates) {
			coordinates++
		}

		if (hasComponents) {
			components++
		}

		if (hasCoordinates || hasComponents) {
			any++
		} else {
			none++
		}
	}

	return { components, coordinates, tier: 0, any, none }
}

/**
 * Resolves a benchmark panel and keeps each row's truth type.
 */
async function resolvePanel(ref: Extract<InputSetRef, { kind: "panel" }>): Promise<ResolvedInputSet> {
	const version = ref.version ?? "v2"
	const path = dataRootPath("pelias-rig", "panel", `panel-${version}.jsonl`)
	const all = await readCorpus(path, `panel ${version}`)

	const filtered = all.filter((row) => {
		if (ref.country && (row.country ?? "").toUpperCase() !== ref.country.toUpperCase()) return false

		if (ref.truth_type && row.truth_type !== ref.truth_type) return false

		return true
	})

	const inputs: ResolvedInput[] = filtered.map((row, index) => {
		const hasTruth = typeof row.truth_lat === "number" && typeof row.truth_lon === "number"

		return resolvedInput({
			id: row.id ?? String(index),
			input: row.input ?? row.raw ?? "",
			country: row.country || null,
			truthLat: hasTruth ? row.truth_lat! : null,
			truthLon: hasTruth ? row.truth_lon! : null,
			truthType: row.truth_type || null,
			toleranceM: typeof row.tolerance_m === "number" ? row.tolerance_m : null,
		})
	})

	const isSubset = filtered.length !== all.length
	const notCovered: string[] = []

	if (isSubset) {
		const keptTypes = new Set(filtered.map((row) => row.truth_type))
		const dropped = [...new Set(all.map((row) => row.truth_type))].filter((t) => t && !keptTypes.has(t))

		if (dropped.length) {
			notCovered.push(`truth types excluded: ${dropped.join(", ")}`)
		}
	}

	const slug = [version, ref.country, ref.truth_type].filter(isPresent).join("/")

	return {
		setID: `panel:${slug}`,
		inputs,
		n: inputs.length,
		sha256: sha256Hex(inputs.map((row) => `${row.id}\t${row.input}`)),
		selection: isSubset ? "subset" : "full",
		populationN: isSubset ? all.length : null,
		why: null,
		notCovered,
		hasTruth: coordinateTruthCounts(inputs),
		corpusHash: null,
		notes: [
			`Benchmark panel ${version}, ${all.length} rows${isSubset ? ` filtered to ${inputs.length}` : ""}.`,
			"Carries truth_type — report stratified by it rather than blended.",
		],
	}
}

/**
 * Resolves the published 297-row open-truth rooftop panel committed under `docs/static/benchmarks/`.
 */
async function resolveOpenTruth(ref: Extract<InputSetRef, { kind: "open-truth" }>): Promise<ResolvedInputSet> {
	const path = repoRootPath(OPEN_TRUTH_PANEL_RELATIVE_PATH)
	const all = await readCorpus(path, "open-truth panel")

	const filtered = all.filter((row) => {
		if (ref.lane && (row.locale ?? "").toLowerCase() !== ref.lane.toLowerCase()) return false

		if (ref.country && (row.country ?? "").toUpperCase() !== ref.country.toUpperCase()) return false

		return true
	})

	const inputs: ResolvedInput[] = filtered.map((row, index) => {
		const hasTruth = typeof row.truth_lat === "number" && typeof row.truth_lon === "number"
		const laneLocale = row.locale ? OPEN_TRUTH_LANE_LOCALES[row.locale.toLowerCase()] : undefined

		return resolvedInput({
			id: row.id ?? String(index),
			input: row.input ?? row.raw ?? "",
			country: row.country || null,
			routeCountry: routeCountry({ locale: laneLocale, country: row.country }),
			truthLat: hasTruth ? row.truth_lat! : null,
			truthLon: hasTruth ? row.truth_lon! : null,
			truthType: row.truth_type || null,
			toleranceM: typeof row.tolerance_m === "number" ? row.tolerance_m : null,
		})
	})

	const isSubset = filtered.length !== all.length
	const notCovered: string[] = []

	if (isSubset && ref.lane) {
		const excludedLanes = [...new Set(all.map((row) => row.locale))].filter(
			(lane): lane is string =>
				typeof lane === "string" && lane.length > 0 && lane.toLowerCase() !== ref.lane!.toLowerCase()
		)

		if (excludedLanes.length) {
			notCovered.push(`lanes excluded: ${excludedLanes.join(", ")}`)
		}
	}

	if (isSubset && ref.country) {
		const excludedCountries = [...new Set(all.map((row) => row.country))].filter(
			(country): country is string =>
				typeof country === "string" && country.length > 0 && country.toUpperCase() !== ref.country!.toUpperCase()
		)

		if (excludedCountries.length) {
			notCovered.push(`countries excluded: ${excludedCountries.join(", ")}`)
		}
	}

	const slug = [ref.lane, ref.country].filter(isPresent).join("/")

	return {
		setID: slug ? `open-truth:${slug}` : "open-truth",
		inputs,
		n: inputs.length,
		sha256: sha256Hex(inputs.map((row) => `${row.id}\t${row.input}`)),
		selection: isSubset ? "subset" : "full",
		populationN: isSubset ? all.length : null,
		why: null,
		notCovered,
		hasTruth: coordinateTruthCounts(inputs),
		corpusHash: null,
		notes: [
			`Published open-truth rooftop panel, ${all.length} rows${isSubset ? ` filtered to ${inputs.length}` : ""}.`,
			"Recorded Pelias and Photon distances sit beside the panel in docs/static/benchmarks/open-truth-results.jsonl.",
		],
	}
}

/**
 * Resolves the `dev` or `full` golden split.
 */
async function resolveGolden(ref: Extract<InputSetRef, { kind: "golden" }>): Promise<ResolvedInputSet> {
	const version = ref.version ?? "v0.1.3"
	const split = ref.split ?? "dev"
	const base = dataRootPath("eval", "golden", version)
	const dir = split === "dev" ? `${base}/dev` : base

	const inputs: ResolvedInput[] = []

	for (const locale of ["us", "fr", "adversarial"]) {
		const path = `${dir}/${locale}.jsonl`

		if (!(await pathExists(path))) continue

		for (const [index, row] of (await readCorpus(path, `golden ${version}/${split}/${locale}`)).entries()) {
			inputs.push(
				resolvedInput({
					id: row.id ?? `${locale}-${index}`,
					input: row.raw ?? row.input ?? "",
					country: locale === "adversarial" ? null : locale.toUpperCase(),
					expectComponents: row.components ?? null,
				})
			)
		}
	}

	if (!inputs.length) {
		throw new Error(
			`golden ${version}/${split} resolved no rows under ${dir}. Refusing rather than measuring an empty set.`
		)
	}

	return {
		setID: `golden:${version}/${split}`,
		inputs,
		n: inputs.length,
		sha256: sha256Hex(inputs.map((row) => `${row.id}\t${row.input}`)),
		selection: "full",
		populationN: null,
		why: null,
		notCovered: split === "dev" ? ['the held-back split — `split: "full"` reaches it, deliberately separately'] : [],
		hasTruth: coordinateTruthCounts(inputs),
		corpusHash: null,
		notes: [
			`Golden ${version}, ${split} split, ${inputs.length} rows.`,
			split === "dev"
				? "The TUNING half. Iterating against it is fine; quoting it as held-out evidence is not."
				: "The HELD-BACK half. Reading it repeatedly while iterating is how a held-out set stops being one.",
		],
	}
}

function normalizeExpectedComponents(raw: unknown): Record<string, string> | null {
	if (!raw || typeof raw !== "object") return null

	const out: Record<string, string> = {}

	for (const [tag, value] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof value === "string") {
			out[tag] = value
		} else if (Array.isArray(value)) {
			const parts = value
				.filter((entry): entry is string => typeof entry === "string")
				.map((entry) => entry.trim())
				.filter((entry) => entry.length > 0)

			if (parts.length) {
				out[tag] = parts.join(" ")
			}
		}
	}

	return Object.keys(out).length ? out : null
}

/**
 * Resolves the parse-parity fixtures.
 * They contain component expectations only.
 */
async function resolveParity(ref: Extract<InputSetRef, { kind: "parity" }>): Promise<ResolvedInputSet> {
	const path = repoRootPath(PARITY_FIXTURES_RELATIVE_PATH)
	const raw = await readCorpus(path, "parity corpus")

	// This matches the filter in `eval-harness/parity/corpus.ts`.
	// Dropped rows and rows without `expect` cannot pass, so counting them would inflate the denominator.
	const all = raw.filter((row) => !(row as { dropped?: boolean }).dropped && row.expect)
	const tombstones = raw.length - all.length

	const filtered = ref.country
		? all.filter((row) => (row.country ?? "").toUpperCase() === ref.country!.toUpperCase())
		: all

	const inputs: ResolvedInput[] = filtered.map((row, index) =>
		resolvedInput({
			id: row.id ?? String(index),
			input: row.input ?? row.raw ?? "",
			country: row.country || null,
			expectComponents: normalizeExpectedComponents(row.expect),
		})
	)

	const isSubset = filtered.length !== all.length

	return {
		setID: ref.country ? `parity:${ref.country}` : "parity",
		inputs,
		n: inputs.length,
		sha256: sha256Hex(inputs.map((row) => `${row.id}\t${row.input}`)),
		selection: isSubset ? "subset" : "full",
		populationN: isSubset ? all.length : null,
		why: null,
		notCovered: isSubset
			? [`countries excluded: ${[...new Set(all.map((r) => r.country))].filter((c) => c !== ref.country).join(", ")}`]
			: [],
		hasTruth: { components: inputs.length, coordinates: 0, tier: 0, any: inputs.length, none: 0 },
		corpusHash: null,
		notes: [
			`Parity corpus, ${all.length} live fixtures (${tombstones} tombstones skipped)${isSubset ? `, filtered to ${inputs.length}` : ""}.`,
			"Component expectations only — NO coordinates, so a cross-engine distance comparison cannot be graded on it.",
		],
	}
}
