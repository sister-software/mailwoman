// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Records an external geocoder snapshot over every gauntlet case that pins a truth coordinate.
 *
 * Local endpoints run without a cooldown restriction.
 * Public shared hosts (`photon.komoot.io` and `nominatim.openstreetmap.org`) require an explicit
 * opt-in flag, enforce at most one request per second on a single thread, and refuse to run
 * when an existing snapshot for that engine is younger than the configured minimum age.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { isoDate } from "@mailwoman/core/utils"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { type PathBuilderLike, resolvePathBuilder } from "path-ts"

import type { SeedCase } from "#tools/eval-harness/gauntlet/cases/seed-case"
import { assertCorpusStampFresh, readCorpusStamp } from "#tools/eval-harness/gauntlet/corpus-stamp"
import type { GauntletCaseTable, GauntletDatabase } from "#tools/eval-harness/gauntlet/schema"
import { ExternalSnapshotClient } from "#tools/eval-harness/gauntlet/snapshot/client"
import {
	assertSnapshotCooldownElapsed,
	summarizeSnapshotCounts,
	writeGauntletSnapshot,
} from "#tools/eval-harness/gauntlet/snapshot/io"
import {
	type ExternalArmIdentity,
	type ExternalEngine,
	isRefusedPublicEndpoint,
} from "#tools/eval-harness/gauntlet/snapshot/protocol"
import {
	GAUNTLET_SNAPSHOT_FORMAT,
	type GauntletSnapshotAnswer,
	type GauntletSnapshotManifest,
	gauntletSnapshotsRoot,
	SnapshotCountryHint,
} from "#tools/eval-harness/gauntlet/snapshot/schema"

/**
 * Default minimum age in days before another snapshot may be recorded against a shared public host.
 */
export const DEFAULT_PUBLIC_SNAPSHOT_MIN_AGE_DAYS = 30

/**
 * Options for {@linkcode recordGauntletSnapshot}.
 */
export interface RecordGauntletSnapshotOptions {
	engine: ExternalEngine
	endpoint: string
	/**
	 * Caller-declared version used only when the endpoint reports no version of its own.
	 */
	version?: string
	/**
	 * Output snapshot directory.
	 *
	 * Defaults to `$MAILWOMAN_DATA_ROOT/gauntlet/snapshots/<engine>-<date>/`.
	 */
	outDir?: PathBuilderLike
	/**
	 * Parent snapshots directory checked by the public-host cooldown guard.
	 */
	snapshotsRoot?: PathBuilderLike
	/**
	 * Regression database path.
	 * Defaults to `$MAILWOMAN_DATA_ROOT/gauntlet/regression.db`.
	 */
	databasePath?: PathBuilderLike
	/**
	 * Explicit opt-in required before querying a refused public host.
	 */
	allowPublicHost?: boolean
	/**
	 * Minimum age in days for existing snapshots of the same engine on a public host.
	 */
	minAgeDays?: number
	/**
	 * Optional cap on truth-point cases queried, used for smoke tests.
	 */
	limit?: number
	/**
	 * Optional progress callback invoked after each case is queried.
	 */
	onProgress?: (completed: number, total: number, current: GauntletCaseTable) => void
	/**
	 * Optional prebuilt client injected by unit tests.
	 */
	client?: Pick<ExternalSnapshotClient, "probeIdentity" | "queryRaw" | "endpoint"> & AsyncDisposable
	/**
	 * Optional corpus rows injected by tests for {@linkcode assertCorpusStampFresh}.
	 */
	liveRows?: readonly SeedCase[]
	/**
	 * Optional clock override for deterministic tests.
	 */
	now?: () => Date
}

/**
 * Result returned by {@linkcode recordGauntletSnapshot}.
 */
export interface RecordGauntletSnapshotResult {
	outDir: string
	manifest: GauntletSnapshotManifest
	answers: GauntletSnapshotAnswer[]
}

/**
 * Queries every truth-point case in the gauntlet regression database through one external
 * geocoder and writes the validated snapshot directory (`manifest.json` and `answers.jsonl`).
 */
export async function recordGauntletSnapshot(
	options: RecordGauntletSnapshotOptions
): Promise<RecordGauntletSnapshotResult> {
	const now = options.now ?? (() => new Date())
	const startedAt = now()
	const isPublic = isRefusedPublicEndpoint(options.endpoint)
	const snapshotsRoot = options.snapshotsRoot ?? gauntletSnapshotsRoot()

	if (isPublic) {
		if (!options.allowPublicHost) {
			throw new Error(
				`${options.endpoint} is a shared public host. Live scoring refuses it, and recording a one-shot snapshot ` +
					`requires --allow-public-host after operator approval.`
			)
		}

		await assertSnapshotCooldownElapsed(
			snapshotsRoot,
			options.engine,
			options.minAgeDays ?? DEFAULT_PUBLIC_SNAPSHOT_MIN_AGE_DAYS,
			startedAt
		)
	}

	const databasePath = options.databasePath ?? dataRootPath("gauntlet", "regression.db")
	let cases: GauntletCaseTable[]
	let stamp: { corpus_hash: string; case_count: number; built_at: string }

	{
		using kdb = new DatabaseClient<GauntletDatabase>(databasePath, { readOnly: true })
		await assertCorpusStampFresh(kdb, options.liveRows)
		const readStamp = await readCorpusStamp(kdb)

		if (!readStamp) {
			throw new Error(`Gauntlet database ${databasePath.toString()} carries no corpus stamp.`)
		}

		stamp = readStamp

		const allTruthCases = await kdb
			.selectFrom("gauntlet_case")
			.selectAll()
			.where("expect_lat", "is not", null)
			.where("expect_lon", "is not", null)
			.orderBy("id", "asc")
			.execute()

		cases = options.limit != null ? allTruthCases.slice(0, options.limit) : allTruthCases
	}

	const ownedClient = !options.client

	const client =
		options.client ??
		new ExternalSnapshotClient(options.engine, options.endpoint, {
			allowPublicHost: Boolean(options.allowPublicHost),
			now,
		})

	let identity: ExternalArmIdentity
	const answers: GauntletSnapshotAnswer[] = []

	try {
		identity = await client.probeIdentity(options.version)

		for (const [index, row] of cases.entries()) {
			const outcome = await client.queryRaw(row.input)

			answers.push({
				id: row.id,
				input: row.input,
				status: outcome.status,
				lat: outcome.answer.lat,
				lon: outcome.answer.lon,
				label: outcome.answer.label,
				resultType: outcome.answer.resultType,
				noResultReason: outcome.answer.noResultReason,
				http_status: outcome.httpStatus,
				error: outcome.error,
				requested_at: outcome.requestedAt,
				raw: outcome.raw,
			})

			options.onProgress?.(index + 1, cases.length, row)
		}
	} finally {
		if (ownedClient) {
			await client[Symbol.asyncDispose]()
		}
	}

	const outDir = resolvePathBuilder(
		options.outDir ?? resolvePathBuilder(snapshotsRoot, `${options.engine}-${isoDate(startedAt)}`)
	)

	const manifest: GauntletSnapshotManifest = {
		format: GAUNTLET_SNAPSHOT_FORMAT,
		identity,
		recorded_at: now().toISOString(),
		inputs: {
			country_hint: SnapshotCountryHint.None,
			language: null,
			limit: 1,
		},
		case_set: {
			corpus_hash: stamp.corpus_hash,
			case_count: stamp.case_count,
			truth_case_count: cases.length,
			built_at: stamp.built_at,
		},
		counts: summarizeSnapshotCounts(answers),
	}

	await writeGauntletSnapshot(outDir, manifest, answers)

	return {
		outDir: outDir.toString(),
		manifest,
		answers,
	}
}
