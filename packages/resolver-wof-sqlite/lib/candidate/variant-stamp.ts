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

	const selectSQL = hasScript
		? "SELECT id, name, script, kind, attestation FROM names WHERE kind != '' AND attestation != ''"
		: "SELECT id, name, '' AS script, kind, attestation FROM names WHERE kind != '' AND attestation != ''"

	const bestByPair = new Map<string, { sprID: number; key: string; match: NameMatch }>()

	for (const row of src.prepare(selectSQL).iterate()) {
		const sprID = Number(row.id)

		if (!attrs.has(sprID)) continue

		const key = normalizeLocalityForKey(String(row.name ?? ""))

		if (!key) continue

		const parsed = parseStoredNameMatch(row.kind, row.attestation, row.script)

		if (!parsed) continue

		const pairKey = `${sprID}\0${key}`
		const prev = bestByPair.get(pairKey)
		const winner = selectStrongerNameMatch(prev?.match, parsed)

		bestByPair.set(pairKey, { sprID, key, match: winner })
	}

	if (!bestByPair.size) return 0

	out.exec(
		"CREATE TEMP TABLE variant_meta (" +
			"spr_id INTEGER NOT NULL, name_key TEXT NOT NULL, " +
			"name_script TEXT, name_kind TEXT NOT NULL, name_attestation TEXT NOT NULL, " +
			"PRIMARY KEY (spr_id, name_key)) WITHOUT ROWID"
	)

	const insMeta = out.prepare("INSERT OR REPLACE INTO variant_meta VALUES (?, ?, ?, ?, ?)")

	out.exec("BEGIN")

	for (const entry of bestByPair.values()) {
		insMeta.run(entry.sprID, entry.key, entry.match.script, entry.match.kind, entry.match.attestation)
	}

	out.exec("COMMIT")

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
