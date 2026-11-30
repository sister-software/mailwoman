// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Converts two reviewed audit outputs into correction ledgers the apply tool reads.
 *
 *   The GeoNames gap review takes each GeoNames place whose id no WOF record holds.
 *   It states the WOF record for that place.
 *
 *   This tool turns such a row into an `add_concordance` entry for `gn:id`,
 *   and a row whose record lacks the GeoNames name into `add_name` entries.
 *
 *   The place-twin review states which Overture division is the same settlement as a WOF record.
 *   This tool turns such a pair into an `add_concordance` entry for `ovtr:id`.
 *
 *   A reviewing agent's row is a claim.
 *   Each entry is written only when the gazetteer and the GeoNames dump bear the claim out,
 *   and a row that fails a check is counted under its reason and left out.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/data/wof/corrections/from-audits.run.ts
 *   --gap /path/to/geonames-gap --pairs /path/to/pairs.jsonl --reviewed
 *   /path/to/review --out /path/to/corrections
 *
 *   `--gap` is the directory of the gap review's `chunk-*.jsonl` files, and `--reviewed`
 *   the directory of the weak-stratum review's `twins-reviewed-*.jsonl` files.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFile, writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { isOverturePartID, OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { parseArguments, requiredArgument } from "@mailwoman/core/scripting/arguments"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { PathBuilder, resolvePath } from "path-ts"
import { JSONSpliterator, TextSpliterator } from "spliterator"

/**
 * The farthest a WOF settlement's point may sit from the GeoNames point of
 * the place the review paired it with.
 *
 * The gap review was told to accept a record within about 15 km, and this is the same bound checked in code.
 */
const GEONAMES_PAIR_KM = 15

/**
 * The placetypes a GeoNames populated place may take a `gn:id` concordance on.
 */
const SETTLEMENT_PLACETYPES: ReadonlySet<string> = new Set(["locality", "localadmin", "borough"])

/**
 * The reasons and confidences of the model's pairings that an independent audit of 60 rows per stratum
 * found right in at least 59: spelling at high or medium confidence, and transliteration at high.
 */
const AUDITED_PAIRINGS: ReadonlySet<string> = new Set(["spelling:high", "spelling:medium", "transliteration:high"])

/**
 * Words that mark an Overture row as an administrative unit and no settlement,
 * whatever placetype the row holds.
 *
 * Every wrong pairing the audit found in the admitted strata was a unit paired with its seat village.
 */
const ADMINISTRATIVE_UNIT = /ауылдық округі|сельсовет|сельское поселение|район|دهستان|بخش|شهرستان/u

interface GapRow {
	geonames_id: number
	name: string
	country: string
	outcome: string
	wof_id: number | null
	names_to_add?: string[]
}

interface PairRow {
	added_id: number
	source: string
	source_id: string
	country: string
	names: string[]
	wof_id: number | null
	wof_names: string[] | null
	km: number | null
	reason: string
	confidence: string
}

interface ReviewedRow {
	added_id: number
	verdict: string
	wof_id: number | null
}

const { values } = parseArguments({
	options: {
		gap: { type: "string", description: "The directory of the GeoNames gap review's chunk files" },
		pairs: { type: "string", description: "The place-twin pairs file" },
		reviewed: { type: "string", description: "The directory of the weak-stratum review's twin files" },
		out: { type: "string", description: "The directory the ledgers and the summary are written to" },
	},
})

const out = PathBuilder.from(resolvePath(requiredArgument("from-audits", "out", values.out)))
const geonamesDirectory = dataRootPath("geonames")

function count(counts: Record<string, number>, key: string): void {
	counts[key] = (counts[key] ?? 0) + 1
}

function entry(fields: {
	wof_id: number
	country: string
	record_name: string
	placetype: string | null
	region_slug: string
	op: string
	value: Record<string, unknown>
	source: { kind: string; id: string | number; quote: string }
	check_note: string
}) {
	return { ...fields, queries: [], status: "ready", checked: "confirmed" }
}

using db = await openBuiltClient<WOFDatabase>(wofDatabasePath("admin-global-priority.db"))

const recordOf = db.prepare(
	`SELECT id, name, placetype, country, latitude, longitude, is_current FROM spr WHERE id = ?`
)

const namesOf = db.prepare(`SELECT name FROM names WHERE id = ?`)
const concordanceOf = db.prepare(`SELECT other_id FROM concordances WHERE id = ? AND other_source = ?`)

interface RecordRow {
	id: number
	name: string | null
	placetype: string | null
	country: string | null
	latitude: number
	longitude: number
	is_current: number
}

function nameKeysOf(record: RecordRow): Set<string> {
	const names = (namesOf.all(record.id) as Array<{ name: string }>).map((row) => row.name)

	return new Set(
		[record.name ?? "", ...names].map((name) => String(normalizeLocalityForKey(name))).filter((key) => key.length > 0)
	)
}

// ── GeoNames gap ────────────────────────────────────────────────────────────

const gapEntries: Array<ReturnType<typeof entry>> = []
const gapRefused: Record<string, number> = {}

if (values.gap) {
	const rows: GapRow[] = []

	for (const file of await sortedGlob(resolvePath(values.gap), "chunk-*.jsonl")) {
		rows.push(...(await JSONSpliterator.fromAsync<GapRow>(file).toArray()))
	}

	const wanted = rows.filter((row) => row.outcome === "wof_has_it" || row.outcome === "wof_name_missing")
	const idsByCountry = new Map<string, Set<number>>()

	for (const row of wanted) {
		const ids = idsByCountry.get(row.country) ?? new Set<number>()

		ids.add(row.geonames_id)
		idsByCountry.set(row.country, ids)
	}

	// The GeoNames row each claim is checked against: its names and its point, read from the dump.
	const geonames = new Map<number, { names: string[]; latitude: number; longitude: number }>()

	for (const [country, ids] of idsByCountry) {
		const file = geonamesDirectory(`${country}.txt`)

		if (!(await pathExists(file))) continue

		for await (const line of TextSpliterator.fromAsync(file)) {
			const tab = line.indexOf("\t")
			const id = Number(line.slice(0, tab))

			if (!ids.has(id)) continue

			const f = [...TextSpliterator.from(line, { delimiter: "\t", skipEmpty: false })]

			geonames.set(id, {
				names: [f[1] ?? "", f[2] ?? "", ...(f[3] ? [...TextSpliterator.from(f[3], { delimiter: "," })] : [])],
				latitude: Number(f[4]),
				longitude: Number(f[5]),
			})
		}
	}

	for (const row of wanted) {
		const place = geonames.get(row.geonames_id)
		const record = row.wof_id == null ? null : (recordOf.get(row.wof_id) as RecordRow | undefined)

		if (!place) {
			count(gapRefused, "geonames_row_not_in_dump")

			continue
		}

		if (!record || record.is_current !== 1 || isOverturePartID(record.id) || record.id >= OVERTURE_ID_BASE) {
			count(gapRefused, "wof_record_absent_or_added_row")

			continue
		}

		if (!SETTLEMENT_PLACETYPES.has(record.placetype ?? "")) {
			count(gapRefused, "wof_record_not_a_settlement")

			continue
		}

		const distance = haversine(place.latitude, place.longitude, record.latitude, record.longitude, "km")

		if (distance > GEONAMES_PAIR_KM) {
			count(gapRefused, "farther_than_15_km")

			continue
		}

		const keys = nameKeysOf(record)
		const shared = place.names.find((name) => keys.has(normalizeLocalityForKey(name) as string))

		if (row.outcome === "wof_has_it" && !shared) {
			count(gapRefused, "no_shared_name_key")

			continue
		}

		if (concordanceOf.get(record.id, "gn:id")) {
			count(gapRefused, "record_already_holds_a_gn_id")

			continue
		}

		const km = distance.toFixed(1)

		const common = {
			wof_id: record.id,
			country: row.country,
			record_name: record.name ?? "",
			placetype: record.placetype,
			region_slug: "geonames-gap",
		}

		gapEntries.push(
			entry({
				...common,
				op: "add_concordance",
				value: { other_source: "gn:id", other_id: row.geonames_id },
				source: { kind: "geonames", id: row.geonames_id, quote: place.names[0] ?? "" },
				check_note: shared
					? `GeoNames name "${shared}" has the name key of a name on the record, ${km} km apart`
					: `The review found the record under names GeoNames lacks, ${km} km apart`,
			})
		)

		for (const name of row.outcome === "wof_name_missing" ? (row.names_to_add ?? []) : []) {
			// A name the review proposed is written only when the GeoNames row itself states it.
			if (!place.names.includes(name)) {
				count(gapRefused, "proposed_name_not_in_geonames_row")
			} else if (keys.has(normalizeLocalityForKey(name) as string)) {
				count(gapRefused, "proposed_name_already_on_record")
			} else {
				gapEntries.push(
					entry({
						...common,
						op: "add_name",
						value: { name, language: "und", kind: "variant" },
						source: { kind: "geonames", id: row.geonames_id, quote: name },
						check_note: `GeoNames ${row.geonames_id} states the name "${name}"`,
					})
				)
			}
		}
	}
}

// ── Overture pairs ──────────────────────────────────────────────────────────

const pairEntries: Array<ReturnType<typeof entry>> = []
const pairRefused: Record<string, number> = {}
let pairsAdmitted = 0

if (values.pairs) {
	const reviewed = new Map<number, ReviewedRow>()

	const reviewFiles = values.reviewed ? await sortedGlob(resolvePath(values.reviewed), "twins-reviewed-*.jsonl") : []

	for (const file of reviewFiles) {
		for (const row of await JSONSpliterator.fromAsync<ReviewedRow>(file).toArray()) {
			reviewed.set(row.added_id, row)
		}
	}

	// One WOF record holds one `ovtr:id`, so of several divisions paired with a record the nearest is kept.
	const nearest = new Map<number, { pair: PairRow; km: number; basis: string }>()

	for await (const pair of JSONSpliterator.fromAsync<PairRow>(resolvePath(values.pairs))) {
		if (pair.source !== "overture") continue

		const review = reviewed.get(pair.added_id)
		let wofID: number | null = null
		let basis = ""

		if (review) {
			// The weak-stratum review replaces the model's label on every row it read.
			if (review.verdict === "same" && review.wof_id != null) {
				wofID = review.wof_id
				basis = "paired by the weak-stratum review"
			} else {
				count(pairRefused, `review_verdict_${review.verdict}`)
			}
		} else if (pair.wof_id != null && AUDITED_PAIRINGS.has(`${pair.reason}:${pair.confidence}`)) {
			wofID = pair.wof_id
			basis = `paired by model review as ${pair.reason} at ${pair.confidence} confidence`
		} else if (pair.wof_id != null) {
			count(pairRefused, "pairing_outside_the_audited_strata")
		}

		if (wofID == null) continue

		if (pair.names.some((name) => ADMINISTRATIVE_UNIT.test(name))) {
			count(pairRefused, "administrative_unit_name")

			continue
		}

		pairsAdmitted++

		const km = pair.wof_id === wofID && pair.km != null ? pair.km : Number.POSITIVE_INFINITY
		const held = nearest.get(wofID)

		if (!held || km < held.km) {
			nearest.set(wofID, { pair, km, basis })
		}
	}

	for (const [wofID, { pair, km, basis }] of nearest) {
		const record = recordOf.get(wofID) as RecordRow | undefined

		if (!record || record.is_current !== 1 || record.id >= OVERTURE_ID_BASE) {
			count(pairRefused, "wof_record_absent_or_added_row")
		} else if (concordanceOf.get(record.id, "ovtr:id")) {
			count(pairRefused, "record_already_holds_an_ovtr_id")
		} else {
			pairEntries.push(
				entry({
					wof_id: record.id,
					country: record.country ?? pair.country,
					record_name: record.name ?? "",
					placetype: record.placetype,
					region_slug: "overture-pairs",
					op: "add_concordance",
					value: { other_source: "ovtr:id", other_id: pair.source_id },
					source: { kind: "gazetteer_row", id: pair.added_id, quote: pair.source_id },
					check_note: `Overture division "${pair.names[0]}" ${basis}${Number.isFinite(km) ? `, ${km} km apart` : ""}`,
				})
			)
		}
	}

	pairRefused.second_division_for_a_record = pairsAdmitted - nearest.size
}

await writeLocalJSONLFile(gapEntries, out("geonames-gap.checked.jsonl"))
await writeLocalJSONLFile(pairEntries, out("overture-pairs.checked.jsonl"))

const summary = {
	geonamesGap: { entries: gapEntries.length, refused: gapRefused },
	overturePairs: { entries: pairEntries.length, admittedPairs: pairsAdmitted, refused: pairRefused },
}

await writeLocalJSONFile(summary, out("from-audits.summary.json"))

console.log(stringifyJSON(summary))
