// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runner factories and cross-engine summary helpers for `mwdev_compare`.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { GauntletResult } from "mailwoman/tools/eval-harness/gauntlet/harness"
import { toGauntletResult } from "mailwoman/tools/eval-harness/gauntlet/harness"
import type { ExternalAnswer, ExternalArmIdentity } from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"
import type { PathBuilderLike } from "path-ts"

import type { ArmRunner, ExternalArm, OracleArm, RecordedArm } from "#dev-mcp/arms"
import { ExternalGeocoderClient } from "#dev-mcp/arms/external-arm"
import {
	answerFromOracle,
	createOracleClient,
	type OracleArmIdentity,
	type OracleGeocoderLike,
	type OracleMeter,
	ORACLE_GRADE_MODE,
	ORACLE_VERDICT_NOTE,
	OracleProviderName,
} from "#dev-mcp/arms/oracle-arm"
import type { GeoRow } from "#dev-mcp/compare/helpers"
import type { Engine } from "#dev-mcp/engine/registry"
import { DISTANCE_THRESHOLDS_KM, thresholdTable } from "#dev-mcp/grading/geo-grade"
import { bucketRows, inputSetProvenance, provenanceFor, type StratumKey } from "#dev-mcp/result/tool-kit"
import type { ResolvedInputSet } from "#dev-mcp/runs/input-sets"
import { getRun, replayIndex, RETENTION_DAYS, RETENTION_MAX_RUNS } from "#dev-mcp/runs/run-store"

/**
 * Meters per kilometer.
 */
export const METRES_PER_KM = 1000

/**
 * Factory overrides for external and oracle runner construction.
 */
export interface RunnerFactoryDeps {
	createExternalClient?: (arm: ExternalArm) => ExternalGeocoderClient
	createOracleClient?: (provider: OracleProviderName) => OracleGeocoderLike
}

/**
 * Convert a `GauntletResult` to `ExternalAnswer`.
 */
export function answerFromGauntletResult(result: GauntletResult): ExternalAnswer {
	const placeIDs = result.hierarchy.map((rung) => rung.placeID).filter((id): id is string => typeof id === "string")

	return {
		lat: result.lat,
		lon: result.lon,
		label: result.locality ?? result.region ?? null,
		resultType: result.tier,
		noResultReason: result.lat === null ? "the pipeline resolved no coordinate" : null,
		...(placeIDs.length ? { place_ids: placeIDs } : {}),
	}
}

/**
 * Project a mailwoman arm into the external-answer shape.
 */
export function mailwomanRunner(engine: Engine, set: ResolvedInputSet): ArmRunner {
	return {
		label: "mailwoman",
		provenance: { ...provenanceFor(engine, set) },
		warnings: [],
		answer: async (input) => answerFromGauntletResult(toGauntletResult((await engine.session.geocode(input)).result)),
	}
}

/**
 * Build an oracle runner after meter admission.
 *
 * @throws When the meter refuses.
 */
export function oracleRunner(
	spec: OracleArm,
	set: ResolvedInputSet,
	meter: OracleMeter,
	deps: RunnerFactoryDeps
): { runner: ArmRunner; identity: OracleArmIdentity; client: OracleGeocoderLike } {
	const admission = meter.admit(spec.provider, set.inputs.length)

	if (!admission.allowed) throw new Error(admission.reason)

	const client = deps.createOracleClient ? deps.createOracleClient(spec.provider) : createOracleClient(spec.provider)

	const identity: OracleArmIdentity = {
		arm: "oracle",
		provider: spec.provider,
		grade_mode: ORACLE_GRADE_MODE,
		calls_admitted: set.inputs.length,
		calls_remaining: admission.callsRemaining,
		admission_reason: admission.reason,
		warnings: [ORACLE_VERDICT_NOTE],
	}

	return {
		client,
		identity,
		runner: {
			label: `oracle:${spec.provider}`,
			provenance: { ...identity, input_set: inputSetProvenance(set) },
			warnings: identity.warnings,
			answer: async (input) => {
				const answer = await answerFromOracle(client, input)

				if (spec.provider === OracleProviderName.Google) {
					meter.recordGoogleCalls(1)
				}

				return answer
			},
		},
	}
}

/**
 * Replay a stored run by matching on row id first, falling back to input string.
 */
export async function recordedRunner(
	spec: RecordedArm,
	set: ResolvedInputSet,
	dir: PathBuilderLike
): Promise<ArmRunner> {
	const run = await getRun(spec.runID, dir)

	if (!run) {
		throw new Error(
			`Arm: no stored run ${stringifyJSON(spec.runID)}. It was pruned or never existed — the store keeps runs for ` +
				`${RETENTION_DAYS} days and at most ${RETENTION_MAX_RUNS} of them. Those two are indistinguishable after ` +
				"the fact, so re-measure. mwdev_runs lists what is still there."
		)
	}

	const byID = replayIndex(run, spec.arm)
	const byInput = new Map([...byID.values()].map((answer) => [answer.input, answer]))
	const missing = set.inputs.filter((item) => !byID.has(item.id) && !byInput.has(item.input)).length

	// Keep tree-fingerprint confound warning for replayed arms.
	const warnings = [
		`This arm is a replay of run ${run.run_id}, recorded at ${run.created_at} against tree ` +
			`${run.tree_fingerprint.slice(0, 12)}. Declare tree_fingerprint as a variable — everything that changed ` +
			"between the two trees is inside this comparison, not only what you changed on purpose.",
	]

	if (missing) {
		warnings.push(
			`${missing} of ${set.inputs.length} rows in this set are not in run ${run.run_id}, so this arm scores them as ` +
				"no-results. They are inside every rate below. Re-run both arms live if that share is material."
		)
	}

	return {
		label: `recorded:${spec.arm}`,
		provenance: {
			arm: "recorded",
			run_id: run.run_id,
			replayed_arm: spec.arm,
			recorded_at: run.created_at,
			recorded_tree_fingerprint: run.tree_fingerprint,
			recorded_engine_id: run.engine_id,
			recorded_input_set_id: run.input_set_id,
			rows_replayed: set.inputs.length - missing,
			rows_absent_from_run: missing,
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
					noResultReason: `run ${run.run_id} carries no answer for this input`,
				}
			}

			return {
				lat: hit.lat,
				lon: hit.lon,
				label: hit.label,
				resultType: hit.resultType,
				noResultReason: hit.noResultReason ?? (hit.lat === null ? "recorded run returned no coordinate" : null),
				...(hit.place_ids?.length ? { place_ids: hit.place_ids } : {}),
			}
		},
	}
}

/**
 * Build an external-geocoder runner after probing its identity.
 */
export async function externalRunner(
	spec: ExternalArm,
	set: ResolvedInputSet,
	deps: RunnerFactoryDeps
): Promise<{ runner: ArmRunner; identity: ExternalArmIdentity; client: ExternalGeocoderClient }> {
	const client = deps.createExternalClient
		? deps.createExternalClient(spec)
		: new ExternalGeocoderClient(spec.engine, spec.endpoint)

	const identity = await client.probeIdentity(spec.version)

	return {
		client,
		identity,
		runner: {
			label: spec.engine,
			provenance: { arm: "external", ...identity, input_set: inputSetProvenance(set) },
			warnings: identity.warnings,
			answer: (input) => client.search(input),
		},
	}
}

/**
 * Histogram of declared truth tolerances.
 */
export function truthPrecision(rows: GeoRow[]): Record<string, number> {
	const histogram: Record<string, number> = {}

	for (const row of rows) {
		const key = row.truth_tolerance_m === null ? "unstated" : String(row.truth_tolerance_m)

		histogram[key] = (histogram[key] ?? 0) + 1
	}

	return histogram
}

/**
 * Build warnings about truth precision and query failures.
 */
export function precisionWarnings(rows: GeoRow[], errored: { a: number; b: number }): string[] {
	const warnings: string[] = []
	const tightest = DISTANCE_THRESHOLDS_KM[0]
	const coarse = rows.filter((row) => (row.truth_tolerance_m ?? 0) / METRES_PER_KM > tightest).length

	if (coarse) {
		warnings.push(
			`${coarse} of ${rows.length} graded rows declare a truth tolerance coarser than ${tightest}km — their truth ` +
				`point is an area centroid, not the address. Read the ${tightest}km column for those rows as a property of ` +
				"the truth, not of the arm."
		)
	}

	if (errored.a || errored.b) {
		warnings.push(
			`${errored.a + errored.b} rows failed rather than answering (arm a ${errored.a}, arm b ${errored.b}). The ` +
				"pre-registered protocol counts a failure as a miss, so those rows are inside every rate above."
		)
	}

	return warnings
}

function geoStratumValue(row: GeoRow, by: StratumKey): string {
	if (by === "truth_type") return row.truth_type ?? "unstated"

	if (by === "truth_tolerance_m") return row.truth_tolerance_m === null ? "unstated" : `${row.truth_tolerance_m}m`

	if (by === "level") return row.level ?? "unstated"

	if (by === "country") return row.country ?? "unknown"

	if (by === "address_kind") return row.address_kind ?? "unknown"

	return row.status ?? "unknown"
}

/**
 * Per-stratum threshold summaries for cross-engine comparisons.
 */
export function stratifyGeo(rows: GeoRow[], by: StratumKey): Record<string, unknown> {
	const buckets = bucketRows(rows, (row) => geoStratumValue(row, by))
	const out: Record<string, unknown> = {}

	for (const [key, bucket] of [...buckets.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
		const graded = bucket.filter((row) => row.grade !== "ungradeable")

		out[key] = {
			n: bucket.length,
			n_graded: graded.length,
			differed: bucket.filter((row) => row.differed).length,
			improved: bucket.filter((row) => row.grade === "improved").length,
			regressed: bucket.filter((row) => row.grade === "regressed").length,
			ungradeable: bucket.filter((row) => row.grade === "ungradeable").length,
			thresholds: thresholdTable(
				graded.map((row) => ({ distanceKmA: row.distance_km_a, distanceKmB: row.distance_km_b }))
			),
		}
	}

	return out
}
