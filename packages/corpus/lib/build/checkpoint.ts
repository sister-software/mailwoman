// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The align phase's resume point. It records aligned adapters and each output's length at that moment.
 *   It also records every accumulator used to compute the manifest.
 *
 *   The adapter phase recovers from its per-adapter `MANIFEST.json`. Align, split and parquet ran 6 h 35 min
 *   of the 8 h 27 min `v0.7.0-de-holdout` build with no recovery point, because the four labeled streams are
 *   truncated at open and every accumulator is a local. This file is what a resumed align phase reads
 *   instead of starting over.
 *
 *   The phase is replayable only when the same rows produce the same output, so the checkpoint records the
 *   settings that change alignment and refuses a resume under different ones. `align-determinism` in
 *   `build.test.ts` compares four output digests across two builds over one intermediate directory.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { isIdentical } from "@mailwoman/platform-node/values/identical"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"

/**
 * The four append-only outputs of the align phase, by the name in each file.
 */
export const ALIGN_OUTPUTS = ["train", "val", "test", "quarantine"] as const

export type AlignOutputName = (typeof ALIGN_OUTPUTS)[number]

/**
 * The settings that change what the align phase writes for a given input row.
 *
 * A resume under different settings would mix two policies inside one output file,
 * so the checkpoint records these and a mismatch refuses the resume rather than continuing.
 */
export interface AlignSettings {
	corpus_version: string
	synthesize: boolean
	license_policy: string
	exclude_licenses: readonly string[]
	profile: string
	holdout_digest: string
	/**
	 * Each capped source's `trainShare`, present only when one is capped.
	 */
	train_shares?: Record<string, number>
}

/**
 * The align phase's state at an adapter boundary.
 */
export interface AlignCheckpoint {
	settings: AlignSettings

	/**
	 * Adapter ids whose rows are already in the four outputs, in the order they were aligned.
	 *
	 * A resume requires this to be a prefix of the current run's adapter order.
	 * Alignment appends, so a different order would place a later adapter's rows
	 * before an earlier one's and change every split file's contents.
	 */
	completed_adapters: string[]

	/**
	 * Byte length of each output at the checkpoint, after its writes were flushed.
	 *
	 * A resumed build shortens each file to this length.
	 * The shortening discards whatever the interrupted adapter wrote past the boundary.
	 */
	offsets: Record<AlignOutputName, number>

	/**
	 * Byte length of each split's source-id list at the checkpoint.
	 * A resumed build shortens each list to this length.
	 *
	 * Absent from a checkpoint written before align recorded ids.
	 * A build resumed from one writes no list, and its split phase reads the ids
	 * from the labeled files instead.
	 */
	source_id_offsets?: Record<"train" | "val" | "test", number>

	counts: Record<"train" | "val" | "test", number>
	aligned: number
	quarantined: number
	license_counts: Record<string, number>
	refused_by_kind: Record<string, number>
	/**
	 * Rows the license policy refused, counted per `source`, so a resumed build keeps the tally
	 * rather than restarting it at zero and understating the refusal in its manifest.
	 */
	refused_by_source: Record<string, number>
	/**
	 * Training rows each source's `trainShare` left out.
	 * A checkpoint written before the share existed has none.
	 */
	train_rows_left_out_by_source?: Record<string, number>
	excluded_by_license: number
	admitted_unresolved_license_rows: number
	excluded_by_eligibility: number
	rows_by_source: Record<string, { rows: number; license: string }>
	/**
	 * Base rows failing each component rule, per source then rule.
	 *
	 * Absent from a checkpoint written before the counts existed.
	 * A resume refuses such a checkpoint.
	 */
	component_findings_by_source?: Record<string, Record<string, number>>
	/**
	 * The component rules the aligned adapters' rows weren't checked against.
	 */
	unchecked_component_rules?: string[]
	written_at: string
}

/**
 * Read the align checkpoint, or return `null` when the build hasn't reached one.
 *
 * @throws When the checkpoint describes different settings, or an adapter order
 * the current run doesn't begin with.
 * Both cases would append this run's rows to a file written under different rules.
 * The resulting corpus could report a row count that later readers accept.
 */
export async function readAlignCheckpoint(
	path: PathBuilderLike,
	expected: { settings: AlignSettings; adapterOrder: readonly string[] }
): Promise<AlignCheckpoint | null> {
	if (!(await pathExists(path))) return null

	const checkpoint = await readLocalJSONFile<AlignCheckpoint>(path)
	const found = stringifyJSON(checkpoint.settings)
	const wanted = stringifyJSON(expected.settings)

	if (found !== wanted) {
		throw new Error(
			`resume refused: ${path.toString()} was written under ${found} and this build runs under ${wanted}. ` +
				`Delete the intermediate directory's labeled and quarantine files together with this checkpoint to ` +
				`align from the start.`
		)
	}

	const prefix = expected.adapterOrder.slice(0, checkpoint.completed_adapters.length)

	if (!isIdentical(prefix, checkpoint.completed_adapters)) {
		throw new Error(
			`resume refused: ${path.toString()} recorded ${stringifyJSON(checkpoint.completed_adapters)} as aligned ` +
				`and this build's adapter order begins ${stringifyJSON(prefix)}. Alignment appends, so the rows would ` +
				`land in a different order than the recorded offsets describe.`
		)
	}

	return checkpoint
}

/**
 * Write the align checkpoint.
 *
 * The caller flushes the four outputs before calling this, so every byte the offsets count is on disk.
 */
export function writeAlignCheckpoint(path: PathBuilderLike, checkpoint: AlignCheckpoint): Promise<void> {
	return writeLocalJSONFile(checkpoint, path).then(() => undefined)
}
