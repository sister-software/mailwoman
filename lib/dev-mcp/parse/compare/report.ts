// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mwdev_parse_compare`'s measurement: one input set through mailwoman's parser
 *   and one libpostal `/parse` endpoint (or cached capture), diffed span by span
 *   and optionally graded against component truth when the input set provides it.
 *
 *   Two refusals remain from `external-arm.ts`: no external service is ever started,
 *   so an uncached endpoint that isn't up is a refusal with the reason rather than a run
 *   where every row records libpostal as silent.
 *   And an arm's identity is never inferred from a port, because `@mailwoman/libpostal`
 *   answers this exact path with this exact shape, so pointing at the wrong port
 *   compares mailwoman against mailwoman and produces near-total agreement.
 */

import { countProgress, type ReportProgress } from "@mailwoman/mcp/progress/notifier"
import { parseForGeocode } from "mailwoman/geocode"
import { overlayLocale } from "mailwoman/tools/eval-harness/gauntlet/routing"
import type { PathBuilderLike } from "path-ts"

import type { EngineConfig, EngineRegistryLike } from "#dev-mcp/engine/registry"
import {
	diffSpans,
	libpostalClient,
	libpostalSpans,
	mailwomanSpans,
	projectExpectedSpans,
	readLibpostalCache,
	SpanVerdict,
	spansMatchExpected,
	writeLibpostalCache,
	type LabelledSpan,
	type ParseComparisonRow,
} from "#dev-mcp/parse/compare"
import { describeObservedRate } from "#dev-mcp/result/power"
import { inputSetProvenance, WITHOUT_PROGRESS } from "#dev-mcp/result/tool-kit"
import { resolveInputSet, type InputSetRef, type ResolvedInput } from "#dev-mcp/runs/input-sets"

type ParseCompareStage = "parse" | "resolved"

type ParseCompareExecutionPath = "country-routed" | "single-config"

interface ParseCompareTruthGrade {
	n_graded: number
	mailwoman_exact: number
	libpostal_exact: number
	both_exact: number
	mailwoman_only_exact: number
	libpostal_only_exact: number
	neither_exact: number
}

export interface RunParseCompareDeps {
	progress?: ReportProgress
	cacheRoot?: PathBuilderLike
	fetchLibpostal?: (input: string) => Promise<LabelledSpan[]>
}

function expectedFor(item: ResolvedInput): Record<string, string | readonly string[]> | null {
	const raw = item.seed?.expectComponents ?? item.expectComponents

	if (!raw || typeof raw !== "object") return null

	return raw as Record<string, string | readonly string[]>
}

export async function runParseCompare(
	registry: EngineRegistryLike,
	args: Record<string, unknown>,
	deps: RunParseCompareDeps = {}
): Promise<unknown> {
	const endpoint = (args["endpoint"] as string | undefined) ?? undefined
	const version = args["version"] as string | undefined

	if (!version) {
		throw new Error(
			"mwdev_parse_compare needs `version` — your claim about what is running at that endpoint (and the key " +
				"used to cache its responses). `@mailwoman/libpostal` serves the identical /parse interface, so a URL " +
				"and a port are not evidence of which parser answers there."
		)
	}

	const stage = ((args["stage"] as ParseCompareStage | undefined) ?? "parse") satisfies ParseCompareStage
	const config = (args["config"] as EngineConfig | null) ?? {}

	const executionPath: ParseCompareExecutionPath =
		(args["execution_path"] as ParseCompareExecutionPath | undefined) ??
		(config.locale ? "single-config" : "country-routed")

	const useCache = args["use_cache"] !== false
	const progress = deps.progress ?? WITHOUT_PROGRESS.progress

	const set = await resolveInputSet((args["inputs"] as InputSetRef | null) ?? { kind: "board" })
	const limit = args["limit"] as number | undefined
	const selected = limit ? set.inputs.slice(0, limit) : set.inputs

	const cache = useCache ? await readLibpostalCache(version, deps.cacheRoot) : new Map<string, LabelledSpan[]>()
	const uncachedInputs = selected.filter((item) => !cache.has(item.input))

	if (uncachedInputs.length && !endpoint && !deps.fetchLibpostal) {
		throw new Error(
			`mwdev_parse_compare has ${uncachedInputs.length} of ${selected.length} rows absent from the libpostal ` +
				`cache for declared version "${version}", and no \`endpoint\` was given. Pass \`endpoint\` (for example ` +
				'`http://127.0.0.1:4400` after `mwdev_rig` with engine `"libpostal"`, action `"start"`).'
		)
	}

	const client = endpoint && !deps.fetchLibpostal ? libpostalClient(endpoint) : null

	const fetchOne =
		deps.fetchLibpostal ??
		(client
			? (input: string) => libpostalSpans(client, input)
			: async () => {
					throw new Error("No libpostal endpoint configured.")
				})

	// Group rows by effective locale so `country-routed` reuses each warm engine
	// sequentially without LRU eviction thrash.
	const groups = new Map<string, Array<{ index: number; item: ResolvedInput }>>()

	for (const [index, item] of selected.entries()) {
		const locale =
			executionPath === "country-routed"
				? overlayLocale(item.routeCountry ?? item.country)
				: (config.locale ?? overlayLocale(null))

		const bucket = groups.get(locale)

		if (bucket) {
			bucket.push({ index, item })
		} else {
			groups.set(locale, [{ index, item }])
		}
	}

	const rows = new Array<ParseComparisonRow>(selected.length)
	const engineIDs: Record<string, string> = {}
	let treeFingerprint: string | null = null
	let cacheHits = 0
	let cacheWrites = 0
	const ticked = countProgress(progress, `Comparing parses (${stage}, ${executionPath})`, selected.length)

	for (const [locale, bucket] of groups) {
		const localeConfig: EngineConfig = executionPath === "country-routed" ? { ...config, locale } : config
		using engine = await registry.acquire(localeConfig)

		engineIDs[locale] = engine.engineID
		treeFingerprint ??= engine.fingerprint.digest

		for (const { index, item } of bucket) {
			const tree =
				stage === "resolved"
					? (await engine.session.geocode(item.input)).tree
					: await parseForGeocode(item.input, engine.session.parseDeps)

			const ours = mailwomanSpans(tree)

			let theirs: LabelledSpan[] | null = null
			let libpostalError: string | null = null

			const cached = useCache ? cache.get(item.input) : undefined

			if (cached) {
				theirs = cached

				cacheHits++
			} else {
				try {
					theirs = await fetchOne(item.input)

					if (useCache) {
						cache.set(item.input, theirs)

						cacheWrites++
					}
				} catch (error) {
					libpostalError = (error as Error).message
				}
			}

			const diff = theirs ? diffSpans(ours, theirs) : []
			const rawExpected = expectedFor(item)
			const expected = rawExpected ? projectExpectedSpans(rawExpected) : null
			const mwMatchesTruth = expected ? spansMatchExpected(ours, expected) : null
			const lpMatchesTruth = expected && theirs ? spansMatchExpected(theirs, expected) : null

			rows[index] = {
				id: item.id,
				input: item.input,
				locale,
				mailwoman: ours,
				libpostal: theirs,
				libpostal_error: libpostalError,
				diff,
				// A row libpostal couldn't answer doesn't count as an agreement.
				// An empty diff containing no disagreement would otherwise make it.
				agrees: theirs !== null && diff.every((entry) => entry.verdict === SpanVerdict.Agree),
				...(expected
					? {
							expected,
							mailwoman_matches_truth: mwMatchesTruth,
							libpostal_matches_truth: lpMatchesTruth,
						}
					: {}),
			}

			ticked()
		}
	}

	if (useCache && cacheWrites > 0) {
		await writeLibpostalCache(version, cache, deps.cacheRoot)
	}

	const answered = rows.filter((row) => row.libpostal !== null)
	const differing = answered.filter((row) => !row.agrees)
	const truthGrade = computeTruthGrade(answered)

	const reading = describeObservedRate({
		events: differing.length,
		n: answered.length,
		selection: limit && limit < set.inputs.length ? "subset" : set.selection,
		eventLabel: "row read differently",
	})

	const engineList = Object.values(engineIDs)

	return {
		provenance: {
			engine_id: engineList.length === 1 ? engineList[0] : null,
			engines_by_locale: engineIDs,
			stage,
			execution_path: executionPath,
			tree_fingerprint: treeFingerprint,
			input_set: inputSetProvenance(set),
			libpostal: {
				endpoint: endpoint ?? null,
				version,
				version_source: "caller-declared",
				cache_hits: cacheHits,
				cache_misses: answered.length - cacheHits,
			},
		},
		n_requested: selected.length,
		n_evaluated: answered.length,
		n_errored: rows.length - answered.length,
		rows_agreeing: answered.length - differing.length,
		...(truthGrade ? { truth_grade: truthGrade } : {}),
		by_label: tallyByLabel(rows),
		rows: differing,
		notes: [
			"Both sides are in libpostal's label vocabulary via `@mailwoman/libpostal`'s own converter. The mapping is " +
				"MANY-TO-ONE (neighborhood + dependent_locality → suburb, macroregion + subregion → state_district, " +
				"venue + house → house, intersection_a + intersection_b → road), so agreement on a label is not " +
				"agreement on a tag; `collapsed_from` marks the labels where that applies and the mailwoman side keeps " +
				"its original `tag`.",
			"Values compare case-folded: libpostal lowercases its output and mailwoman preserves the input's case.",
			stage === "parse"
				? 'Mailwoman ran `parseForGeocode` (parse stage only, without SQLite resolution). Pass `stage: "resolved"` to include post-resolution tree rewrites.'
				: "Mailwoman ran full `geocode` (including post-resolution tree rewrites).",
			"Only DIFFERING rows are returned; the agreeing ones are in the counts.",
		],
		summary:
			`${differing.length} of ${answered.length} rows read differently by mailwoman (${stage}, ${executionPath}) ` +
			`and libpostal (declared ${version}${endpoint ? ` at ${endpoint}` : ", cached"}). ` +
			(truthGrade
				? `Graded on ${truthGrade.n_graded} rows with component truth: mailwoman exact ${truthGrade.mailwoman_exact}/${truthGrade.n_graded}, ` +
					`libpostal exact ${truthGrade.libpostal_exact}/${truthGrade.n_graded} ` +
					`(mailwoman-only ${truthGrade.mailwoman_only_exact}, libpostal-only ${truthGrade.libpostal_only_exact}). `
				: "") +
			reading.sentence,
	}
}

function computeTruthGrade(rows: readonly ParseComparisonRow[]): ParseCompareTruthGrade | null {
	let nGraded = 0
	let mwExact = 0
	let lpExact = 0
	let bothExact = 0
	let mwOnly = 0
	let lpOnly = 0
	let neither = 0

	for (const row of rows) {
		if (typeof row.mailwoman_matches_truth !== "boolean" || typeof row.libpostal_matches_truth !== "boolean") {
			continue
		}

		nGraded++

		if (row.mailwoman_matches_truth) {
			mwExact++
		}

		if (row.libpostal_matches_truth) {
			lpExact++
		}

		if (row.mailwoman_matches_truth && row.libpostal_matches_truth) {
			bothExact++
		} else if (row.mailwoman_matches_truth) {
			mwOnly++
		} else if (row.libpostal_matches_truth) {
			lpOnly++
		} else {
			neither++
		}
	}

	if (nGraded === 0) return null

	return {
		n_graded: nGraded,
		mailwoman_exact: mwExact,
		libpostal_exact: lpExact,
		both_exact: bothExact,
		mailwoman_only_exact: mwOnly,
		libpostal_only_exact: lpOnly,
		neither_exact: neither,
	}
}

/**
 * Which labels the two parsers disagree on, highest disagreement count first —
 * the question a per-row list cannot answer at board scale.
 */
function tallyByLabel(rows: readonly ParseComparisonRow[]): Array<{ label: string; verdicts: Record<string, number> }> {
	const tally = new Map<string, Record<string, number>>()

	for (const row of rows) {
		for (const entry of row.diff) {
			const verdicts = tally.get(entry.label) ?? {}

			verdicts[entry.verdict] = (verdicts[entry.verdict] ?? 0) + 1

			tally.set(entry.label, verdicts)
		}
	}

	return [...tally.entries()]
		.map(([label, verdicts]) => ({ label, verdicts }))
		.toSorted((a, b) => disagreements(b.verdicts) - disagreements(a.verdicts) || a.label.localeCompare(b.label))
}

function disagreements(verdicts: Record<string, number>): number {
	return Object.entries(verdicts)
		.filter(([verdict]) => verdict !== SpanVerdict.Agree)
		.reduce((total, [, count]) => total + count, 0)
}
