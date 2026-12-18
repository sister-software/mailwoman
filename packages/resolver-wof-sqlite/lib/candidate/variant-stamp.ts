// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Pass 3d of the candidate build — stamps `name_script`, `name_kind` and `name_attestation`
 *   on `cand_stage` rows from the source `names` table when the source defines those columns.
 */

import type { NameMatch } from "@mailwoman/evidence"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"

import type { PlaceAttrs } from "#candidate/place-attrs"
import type { CandidateDatabase } from "#candidate/schema"
import { normalizeLocalityForKey } from "#labels/street/normalize"
import type { WOFDatabase } from "#schema"
import { parseStoredNameMatch, selectStrongerNameMatch } from "#schema/name-variant"
import { hasColumn } from "#sqlite-utils"

/**
 * Copies recorded `script`, `kind`, and `attestation` from `src.names` onto matching `cand_stage` rows.
 *
 * Returns `0` without modifying rows when the source predates those columns.
 * Legacy databases then never receive fabricated variant provenance.
 */
export function stampNameVariants(ctx: {
	src: DatabaseClient<WOFDatabase>
	out: DatabaseClient<CandidateDatabase>
	attrs: Map<number, PlaceAttrs>
	progress: (phase: string, message: string) => void
}): number {
	const { src, out, attrs, progress } = ctx

	if (!tableExists(src, "names") || !hasColumn(src, "names", "kind") || !hasColumn(src, "names", "attestation")) {
		return 0
	}

	const hasScript = hasColumn(src, "names", "script")

	// Scan grouped by `id` (indexed by `names_by_id`) so each place resolves its strongest
	// `(spr_id, name_key)` provenance in a tiny per-place map instead of holding all ~15M
	// pairs simultaneously in V8 heap (which approaches V8's 2^24 Map entry limit).
	const selectSQL = hasScript
		? "SELECT id, name, script, kind, attestation FROM names WHERE kind != '' AND attestation != '' ORDER BY id"
		: "SELECT id, name, '' AS script, kind, attestation FROM names WHERE kind != '' AND attestation != '' ORDER BY id"

	out.exec(
		"CREATE TEMP TABLE variant_meta (" +
			"spr_id INTEGER NOT NULL, name_key TEXT NOT NULL, " +
			"name_script TEXT, name_kind TEXT NOT NULL, name_attestation TEXT NOT NULL, " +
			"PRIMARY KEY (spr_id, name_key)) WITHOUT ROWID"
	)

	const insMeta = out.prepare("INSERT OR REPLACE INTO variant_meta VALUES (?, ?, ?, ?, ?)")
	const perPlaceBest = new Map<string, NameMatch>()
	let currentSprID: number | null = null
	let stagedPairs = 0

	const flushPlace = (): void => {
		if (currentSprID === null || !perPlaceBest.size) return

		for (const [key, match] of perPlaceBest) {
			insMeta.run(currentSprID, key, match.script, match.kind, match.attestation)

			stagedPairs++
		}

		perPlaceBest.clear()
	}

	out.exec("BEGIN")

	try {
		for (const row of src.prepare(selectSQL).iterate()) {
			const sprID = Number(row.id)

			if (!attrs.has(sprID)) continue

			if (currentSprID !== null && sprID !== currentSprID) {
				flushPlace()
			}

			currentSprID = sprID

			const key = normalizeLocalityForKey(String(row.name ?? ""))

			if (!key) continue

			const parsed = parseStoredNameMatch(row.kind, row.attestation, row.script)

			if (!parsed) continue

			const prev = perPlaceBest.get(key)
			const winner = selectStrongerNameMatch(prev, parsed)

			perPlaceBest.set(key, winner)
		}

		flushPlace()
		out.exec("COMMIT")
	} catch (error) {
		out.exec("ROLLBACK")
		out.exec("DROP TABLE IF EXISTS variant_meta")
		throw error
	}

	if (!stagedPairs) {
		out.exec("DROP TABLE variant_meta")

		return 0
	}

	const stamped = Number(
		out
			.prepare(
				`UPDATE cand_stage
				 SET name_script = COALESCE((SELECT vm.name_script FROM variant_meta vm WHERE vm.spr_id = cand_stage.spr_id AND vm.name_key = cand_stage.name_key), name_script),
				     name_kind = (SELECT vm.name_kind FROM variant_meta vm WHERE vm.spr_id = cand_stage.spr_id AND vm.name_key = cand_stage.name_key),
				     name_attestation = (SELECT vm.name_attestation FROM variant_meta vm WHERE vm.spr_id = cand_stage.spr_id AND vm.name_key = cand_stage.name_key)
				 WHERE EXISTS (
					SELECT 1 FROM variant_meta vm WHERE vm.spr_id = cand_stage.spr_id AND vm.name_key = cand_stage.name_key
				 )`
			)
			.run().changes
	)

	out.exec("DROP TABLE variant_meta")
	progress("variants", `${stamped.toLocaleString()} candidate rows stamped with name script, kind and attestation`)

	return stamped
}
