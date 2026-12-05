// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Offline snapshot arm for `mwdev_compare`.
 *
 * Reads a recorded gauntlet snapshot directory under `$MAILWOMAN_DATA_ROOT` into
 * `RecordedAnswer` rows without making any network requests.
 * Paths outside `$MAILWOMAN_DATA_ROOT` are refused.
 */

import {
	assertSnapshotPathInsideDataRoot,
	readGauntletSnapshot,
	snapshotAnswerToExternalAnswer,
} from "mailwoman/tools/eval-harness/gauntlet/snapshot/io"
import type { ExternalArmIdentity } from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"
import type { PathBuilderLike } from "path-ts"

import type { ArmRunner, SnapshotArm } from "#dev-mcp/arms"
import { inputSetProvenance } from "#dev-mcp/result/tool-kit"
import type { ResolvedInputSet } from "#dev-mcp/runs/input-sets"
import type { RecordedAnswer } from "#dev-mcp/runs/run-store"

/**
 * Options for {@linkcode snapshotRunner}.
 */
export interface SnapshotRunnerOptions {
	/**
	 * Data-root boundary override for tests.
	 * Defaults to `$MAILWOMAN_DATA_ROOT`.
	 */
	dataRoot?: PathBuilderLike
}

/**
 * Builds an offline {@linkcode ArmRunner} backed by a recorded gauntlet snapshot directory.
 *
 * @throws When `spec.path` escapes the data root or when the snapshot fails manifest validation.
 */
export async function snapshotRunner(
	spec: SnapshotArm,
	set: ResolvedInputSet,
	options: SnapshotRunnerOptions = {}
): Promise<{ runner: ArmRunner; identity: ExternalArmIdentity }> {
	const validatedDir = assertSnapshotPathInsideDataRoot(spec.path, options.dataRoot)
	const snapshot = await readGauntletSnapshot(validatedDir)
	const { manifest, answers } = snapshot

	const recordedRows: RecordedAnswer[] = answers.map((row) => ({
		id: row.id,
		input: row.input,
		...snapshotAnswerToExternalAnswer(row),
	}))

	const byID = new Map(recordedRows.map((row) => [row.id, row]))
	const byInput = new Map(recordedRows.map((row) => [row.input, row]))
	const missing = set.inputs.filter((item) => !byID.has(item.id) && !byInput.has(item.input)).length

	const warnings = [
		...manifest.identity.warnings,
		`This arm replays a recorded ${manifest.identity.engine} snapshot from ${manifest.recorded_at} ` +
			`(version ${manifest.identity.version ?? "unknown"}, data vintage ${manifest.identity.data_vintage ?? "unknown"}, ` +
			`country_hint=${manifest.inputs.country_hint}).`,
	]

	if (manifest.counts.failed > 0) {
		warnings.push(
			`The snapshot recorded ${manifest.counts.failed} failed request(s) out of ${manifest.counts.total}; ` +
				`they remain marked as request failures rather than empty geocoder answers.`
		)
	}

	if (missing > 0) {
		warnings.push(
			`${missing} of ${set.inputs.length} rows in this set are absent from snapshot ${snapshot.dir}, so this arm ` +
				`scores them as uncovered no-results.`
		)
	}

	const label = spec.label ?? `snapshot:${manifest.identity.engine}`

	return {
		identity: manifest.identity,
		runner: {
			label,
			provenance: {
				arm: "snapshot",
				snapshot_dir: snapshot.dir,
				recorded_at: manifest.recorded_at,
				inputs: manifest.inputs,
				case_set: manifest.case_set,
				counts: manifest.counts,
				rows_replayed: set.inputs.length - missing,
				rows_absent_from_snapshot: missing,
				...manifest.identity,
				input_set: inputSetProvenance(set),
			},
			warnings,
			answer: async (input, item) => {
				const hit = (item ? byID.get(item.id) : undefined) ?? byInput.get(input)

				if (!hit) {
					return {
						lat: null,
						lon: null,
						label: null,
						resultType: null,
						noResultReason: `snapshot ${snapshot.dir} carries no answer for this input`,
					}
				}

				return {
					lat: hit.lat,
					lon: hit.lon,
					label: hit.label,
					resultType: hit.resultType,
					noResultReason: hit.noResultReason,
					...(hit.place_ids?.length ? { place_ids: hit.place_ids } : {}),
				}
			},
		},
	}
}
