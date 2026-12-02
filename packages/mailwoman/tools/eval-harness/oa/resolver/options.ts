// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The flag interface for the OpenAddresses real-point resolver eval.
 */

import type { CaseNormalization } from "@mailwoman/core/pipeline"
import type { PathBuilderLike } from "path-ts"

/**
 * Options for {@linkcode oaResolverEval}.
 *
 * Keys mirror the command's kebab flags (`--out-md` → `outMd`).
 * Booleans default off.
 */
export interface OAResolverEvalOptions {
	/**
	 * Ablate to anchor-only (gazetteer + conventions off).
	 */
	ablateToAnchor?: boolean
	/**
	 * Street-level exact-point database (single-state).
	 */
	addressPoints?: string
	/**
	 * Minimum anchor confidence to trust the anchor coordinate.
	 *
	 * @defaultValue `0.5`
	 */
	anchorMinConf?: number
	/**
	 * Declared ablation of the model's postcode-anchor input channel.
	 */
	anchorOff?: boolean
	/**
	 * Feed the anchor's country posterior into the locality re-rank.
	 */
	anchorRerank?: boolean
	/**
	 * Per-locale FST gazetteer (`fst-<locale>.bin`) for the assembled arms only,
	 * since the FST is a decode-time prior applied by `createRuntimePipeline`
	 * while the bare `neural` arm calls `classifier.parse` directly.
	 *
	 * Omit this option to use the byte-stable no-FST default.
	 * This is the tree's only FST-sensitive eval.
	 */
	adminFST?: string
	/**
	 * Add the assembled (pipeline) arms.
	 */
	assembled?: boolean
	/**
	 * Swap the FTS backend for the byte-range candidate-table lookup (demo parity).
	 */
	candidateDB?: string
	/**
	 * Grade the production coordinate cascade (per-state databases).
	 */
	cascade?: boolean
	/**
	 * Database root for `cascade`.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT`
	 */
	dataRoot?: string
	/**
	 * Hard country filter for admin lookups (`none` disables).
	 *
	 * @defaultValue `US`
	 */
	defaultCountry?: string
	/**
	 * Write per-row failure dump here.
	 */
	errorsJSON?: string
	/**
	 * Eval jsonl.
	 *
	 * @defaultValue `data/eval/external/openaddresses-us-sample.jsonl`
	 */
	eval?: string
	/**
	 * House-number interpolation database (single-state).
	 */
	interpolation?: string
	/**
	 * Row cap (0/omitted = all rows).
	 */
	limit?: number
	/**
	 * Candidate ONNX.
	 */
	model?: string
	/**
	 * Pin the anchor lookup source.
	 */
	modelAnchorLookup?: PathBuilderLike
	/**
	 * Candidate model-card.
	 */
	modelCard?: string
	/**
	 * How far the postcode-consistency pass may move a coordinate onto the postcode point.
	 * Unset is the library default.
	 */
	postcodeConsistencyMaxMoveKm?: number
	/**
	 * Pins the classifier's `caseNormalization`.
	 *
	 * Unset leaves the library default.
	 */
	caseNormalization?: CaseNormalization
	/**
	 * Write the aggregate JSON dump here.
	 */
	outJSON?: string
	/**
	 * Also write the markdown report here (self-reporting safeguard).
	 */
	outMd?: string
	/**
	 * Per-row resolved-locality dump for the PIP-containment metric.
	 */
	outResolved?: string
	/**
	 * Per-row neural-vs-v0 result dump (every row).
	 */
	outRows?: string
	/**
	 * Production-representative placer (soft country prior).
	 */
	placeCountry?: boolean
	/**
	 * Promote a confident placer guess to a hard country filter (safelist-conditional).
	 */
	placeCountryHard?: boolean
	/**
	 * Unrestricted hard-filter measurement (full in-map safelist).
	 */
	placeCountryHardAll?: boolean
	/**
	 * Opt-in postal-city alias scorer on the FTS path.
	 */
	postalCityAliasDB?: string
	/**
	 * Add the `neural+anchor` row (coordinate from the postcode anchor centroid).
	 */
	postcodeAnchor?: boolean
	/**
	 * Postcode databases for the anchor rows (comma-separated).
	 */
	postcodeDatabases?: string
	/**
	 * Answer a repeated `findPlace` query from a per-run memo.
	 *
	 * The databases a run reads are sealed and read-only, so a query is a pure function
	 * of its arguments and the memo cannot go stale, though it does share the hit objects
	 * between callers (the array itself is fresh each time so an in-place sort stays local).
	 */
	lookupMemo?: boolean
	/**
	 * Write a wall-time attribution JSON here: rig setup and the per-row
	 * `neural.parse` / `resolver.resolveTree` split.
	 *
	 * The promotion comparator reads every file under the output directory byte-for-byte,
	 * so this path must name somewhere outside it.
	 * Omitted, the harness writes no file and costs two `performance.now()` calls per row.
	 */
	profileJSON?: string
	/**
	 * Candidate tokenizer.
	 */
	tokenizer?: PathBuilderLike
	/**
	 * WOF database list (comma-separated).
	 *
	 * @defaultValue admin + postcode-locality-intl.
	 */
	wof?: string
}
