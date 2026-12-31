// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	assignSyntheticPostcodeIDs,
	GEONAMES_INTL_POSTAL_ID_BASE,
	isOverturePostalID,
	isSyntheticPostcodeID,
	isValidPostcodePlaceID,
	LEGACY_GEONAMES_INTL_ID_BASE,
	LEGACY_GEONAMES_INTL_ID_END,
	OVERTURE_POSTAL_ID_BASE,
	WOF_ID_CEILING,
	WOF_POSTAL_ID_FLOOR,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import type { PathBuilderLike } from "path-ts"

import { CANDIDATE_ANCESTOR_COLUMNS, CANDIDATE_ANCESTOR_TABLE } from "#candidate/ancestors/schema"
import type { PlaceAttrs, StageRow } from "#candidate/place-attrs"
import type { CandidateDatabase } from "#candidate/schema"
import { normalizeLocalityForKey } from "#labels/street/normalize"
import type { WOFDatabase } from "#schema"

interface ExtractSPRRow {
	id: number
	name: string
	country: string | null
	latitude: number
	longitude: number
	mnlat: number | null
	mnlon: number | null
	mxlat: number | null
	mxlon: number | null
	source: string | null
}

function sprHasSourceColumn(db: DatabaseClient<WOFDatabase>): boolean {
	const cols = db.prepare("PRAGMA table_info(spr)").all() as Array<{
		name: string
	}>

	return cols.some((col) => col.name === "source")
}

function isLegacyOverturePostcodeRow(row: ExtractSPRRow): boolean {
	return typeof row.source === "string" && row.source.startsWith("overture:") && !isOverturePostalID(row.id)
}

function isLegacyGeonamesIntlPostcodeRow(row: ExtractSPRRow): boolean {
	return row.id >= LEGACY_GEONAMES_INTL_ID_BASE && row.id < LEGACY_GEONAMES_INTL_ID_END
}

function isNonWOFSourceLabel(source: string | null): boolean {
	if (!source) return false

	const normalized = source.trim().toLowerCase()

	return normalized.length > 0 && !normalized.startsWith("wof") && !normalized.startsWith("whosonfirst")
}

/**
 * Computes deterministic synthetic postcode ids for legacy extracts whose rows predate
 * registered postcode ranges (`overture:*` rows starting at 1 and `postcode-intl` rows at 8e9).
 */
function buildLegacyPostcodeRemap(rows: readonly ExtractSPRRow[]): {
	remapped: Map<number, number>
	overtureCount: number
	geonamesIntlCount: number
} {
	const overtureByCountry = new Map<string, string[]>()
	const geonamesIntlByCountry = new Map<string, string[]>()

	for (const row of rows) {
		const cc = (row.country || "??").toUpperCase()

		if (isLegacyOverturePostcodeRow(row)) {
			let list = overtureByCountry.get(cc)

			if (!list) {
				list = []
				overtureByCountry.set(cc, list)
			}

			list.push(row.name)
		} else if (isLegacyGeonamesIntlPostcodeRow(row)) {
			let list = geonamesIntlByCountry.get(cc)

			if (!list) {
				list = []
				geonamesIntlByCountry.set(cc, list)
			}

			list.push(row.name)
		}
	}

	const remapped = new Map<number, number>()

	if (!overtureByCountry.size && !geonamesIntlByCountry.size) {
		return { remapped, overtureCount: 0, geonamesIntlCount: 0 }
	}

	const overtureMaps = new Map<string, Map<string, number>>()

	for (const [cc, names] of overtureByCountry) {
		overtureMaps.set(cc, assignSyntheticPostcodeIDs(cc, names, OVERTURE_POSTAL_ID_BASE))
	}

	const geonamesIntlMaps = new Map<string, Map<string, number>>()

	for (const [cc, names] of geonamesIntlByCountry) {
		geonamesIntlMaps.set(cc, assignSyntheticPostcodeIDs(cc, names, GEONAMES_INTL_POSTAL_ID_BASE))
	}

	let overtureCount = 0
	let geonamesIntlCount = 0

	for (const row of rows) {
		const cc = (row.country || "??").toUpperCase()

		if (isLegacyOverturePostcodeRow(row)) {
			remapped.set(row.id, overtureMaps.get(cc)!.get(row.name)!)

			overtureCount++
		} else if (isLegacyGeonamesIntlPostcodeRow(row)) {
			remapped.set(row.id, geonamesIntlMaps.get(cc)!.get(row.name)!)

			geonamesIntlCount++
		}
	}

	return { remapped, overtureCount, geonamesIntlCount }
}

/**
 * Refuses any postcode `spr_id` that falls outside the allowed WOF postal or declared
 * synthetic postcode ranges, records a non-WOF `source` label outside synthetic postcode
 * ranges, or collides with an admin place or another postcode extract.
 */
function assertValidPostcodeID(
	id: number,
	row: ExtractSPRRow,
	extractPath: PathBuilderLike,
	adminIDs: ReadonlyMap<number, PlaceAttrs> | undefined,
	seenPostcodeIDs: Map<number, string> | undefined
): void {
	const cc = (row.country || "??").toUpperCase()

	if (isNonWOFSourceLabel(row.source) && !isSyntheticPostcodeID(id)) {
		throw new Error(
			`stageExtractRows(${extractPath}): postcode "${row.name}" (${cc}) has non-WOF source "${row.source}" ` +
				`with spr_id ${id}, which lies outside every declared synthetic postcode range`
		)
	}

	if (!isValidPostcodePlaceID(id)) {
		throw new Error(
			`stageExtractRows(${extractPath}): postcode "${row.name}" (${cc}) has invalid spr_id ${id}; ` +
				`expected a WOF postal id in [${WOF_POSTAL_ID_FLOOR}, ${WOF_ID_CEILING}) or a declared synthetic postcode id`
		)
	}

	if (adminIDs?.has(id)) {
		const admin = adminIDs.get(id)!

		throw new Error(
			`stageExtractRows(${extractPath}): postcode "${row.name}" (${cc}) spr_id ${id} collides with admin place "${admin.name}"`
		)
	}

	const priorExtract = seenPostcodeIDs?.get(id)

	if (priorExtract != null) {
		throw new Error(
			`stageExtractRows(${extractPath}): postcode "${row.name}" (${cc}) spr_id ${id} collides with an earlier postcode row from ${priorExtract}`
		)
	}

	seenPostcodeIDs?.set(id, String(extractPath))
}

function extractRegionAncestry(pc: DatabaseClient<WOFDatabase>, attrs: Map<number, PlaceAttrs>): Map<number, number> {
	const regionOf = new Map<number, number>()

	if (!tableExists(pc, "ancestors")) {
		return regionOf
	}

	for (const r of pc
		.prepare(
			"SELECT id, MIN(ancestor_id) AS ancestor_id FROM ancestors WHERE ancestor_placetype = 'region' GROUP BY id"
		)
		.iterate()) {
		const rid = Number(r.ancestor_id)

		if (attrs.has(rid)) {
			regionOf.set(Number(r.id), rid)
		}
	}

	return regionOf
}

/**
 * Stages one postcode or locality extract's located `spr` rows and their `names`
 * aliases into the candidate table.
 *
 * When `attrs` is given and the extract's `ancestors` table places a row in a known region,
 * the row also gets that region's scope and the region's ancestor chain.
 * The stored ancestors then agree with the row's scope.
 *
 * For postcode extracts, legacy `overture:*` rows starting at 1 and legacy `8e9`-range
 * GeoNames-intl rows are deterministically assigned into their registered synthetic
 * postcode ranges, and every staged postcode `spr_id` is checked against `adminIDs`,
 * `seenPostcodeIDs`, and {@link isValidPostcodePlaceID}.
 */
export function stageExtractRows(ctx: {
	out: DatabaseClient<CandidateDatabase>
	extractPath: PathBuilderLike
	extractPlacetype: "postalcode" | "locality"
	ccID: (code: string | null) => number
	ptID: (pt: string | null) => number
	stageRow: StageRow

	attrs?: Map<number, PlaceAttrs>
	adminIDs?: ReadonlyMap<number, PlaceAttrs>
	seenPostcodeIDs?: Map<number, string>
	/**
	 * Normalized postcode keys already supplied by an earlier national extract,
	 * keyed by uppercase ISO-2 country code.
	 *
	 * The builder skips rows whose `(country, key)` appears here so a multi-country
	 * tail database (`postalcode-geonames-tail.db`) omits duplicates while keeping
	 * fallback rows for codes the national extract dropped.
	 */
	skipCodesByCountry?: ReadonlyMap<string, ReadonlySet<string>>
	progress: (phase: string, message: string) => void
}): {
	primaries: number
	aliases: number
	scoped: number
	ancestorRows: number
	stagedCodesByCountry: Map<string, Set<string>>
	skippedSuperseded: number
} {
	const { out, extractPath, extractPlacetype, ccID, ptID, stageRow, progress } = ctx

	progress(extractPlacetype === "postalcode" ? "postcodes" : "localities", `reading ${extractPath}`)

	using pc = new DatabaseClient<WOFDatabase>(extractPath, { readOnly: true })
	const pcPtid = ptID(extractPlacetype)

	const stagedByRawID = new Map<number, { id: number; attrs: PlaceAttrs }>()
	const regionOf = ctx.attrs ? extractRegionAncestry(pc, ctx.attrs) : new Map<number, number>()

	const insAncestor = out.prepare(
		`INSERT OR IGNORE INTO ${CANDIDATE_ANCESTOR_TABLE} VALUES (${CANDIDATE_ANCESTOR_COLUMNS.map(() => "?").join(", ")})`
	)

	const regionChain = out.prepare(
		`SELECT depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key, is_primary FROM ${CANDIDATE_ANCESTOR_TABLE} WHERE spr_id = ? ORDER BY depth`
	)

	const hasSource = extractPlacetype === "postalcode" && sprHasSourceColumn(pc)
	const sourceSelect = hasSource ? ", source" : ", NULL AS source"

	// A deprecated record is one its source withdrew as wrong, and it stays out whatever point it holds.
	// A record that only ceased (`is_current = 0`) stays in: a terminated postcode still
	// appears in written addresses, and the extract keeps its last point.
	const sprQuery = pc.prepare(
		`SELECT id, name, country, latitude, longitude,
			min_latitude AS mnlat, min_longitude AS mnlon, max_latitude AS mxlat, max_longitude AS mxlon${sourceSelect}
		 FROM spr WHERE placetype = ? AND latitude != 0 AND longitude != 0 AND is_deprecated = 0`
	)

	const rows: ExtractSPRRow[] = []

	for (const r of sprQuery.iterate(extractPlacetype)) {
		rows.push({
			id: Number(r.id),
			name: String(r.name ?? ""),
			country: (r.country as string | null) ?? null,
			latitude: r.latitude as number,
			longitude: r.longitude as number,
			mnlat: (r.mnlat as number | null) ?? null,
			mnlon: (r.mnlon as number | null) ?? null,
			mxlat: (r.mxlat as number | null) ?? null,
			mxlon: (r.mxlon as number | null) ?? null,
			source: typeof r.source === "string" ? r.source : null,
		})
	}

	const legacyRemap =
		extractPlacetype === "postalcode"
			? buildLegacyPostcodeRemap(rows)
			: {
					remapped: new Map<number, number>(),
					overtureCount: 0,
					geonamesIntlCount: 0,
				}

	if (legacyRemap.overtureCount > 0) {
		progress(
			"postcodes",
			`remapped ${legacyRemap.overtureCount.toLocaleString()} legacy Overture postcode ids from ${extractPath} into overture-postal`
		)
	}

	if (legacyRemap.geonamesIntlCount > 0) {
		progress(
			"postcodes",
			`remapped ${legacyRemap.geonamesIntlCount.toLocaleString()} legacy GeoNames-intl postcode ids from ${extractPath} into geonames-intl-postal`
		)
	}

	let primaries = 0
	let aliases = 0
	let scoped = 0
	let ancestorRows = 0
	let skippedSuperseded = 0
	const stagedCodesByCountry = new Map<string, Set<string>>()
	const skipCodesByCountry = ctx.skipCodesByCountry

	out.exec("BEGIN")

	try {
		for (const r of rows) {
			const ccUpper = (r.country ?? "").trim().toUpperCase()
			const key = normalizeLocalityForKey(r.name)

			if (!key) continue

			if (ccUpper && skipCodesByCountry?.get(ccUpper)?.has(key)) {
				skippedSuperseded++

				continue
			}

			const rawID = r.id
			const id = legacyRemap.remapped.get(rawID) ?? rawID

			if (extractPlacetype === "postalcode") {
				assertValidPostcodeID(id, r, extractPath, ctx.adminIDs, ctx.seenPostcodeIDs)
			}

			const lat = r.latitude
			const lon = r.longitude
			const rid = regionOf.get(rawID) ?? 0

			const a: PlaceAttrs = {
				cid: ccID(r.country),
				rid,
				ptid: pcPtid,
				name: r.name,
				lat,
				lon,
				mnLat: r.mnlat || lat,
				mnLon: r.mnlon || lon,
				mxLat: r.mxlat || lat,
				mxLon: r.mxlon || lon,
				pop: 0,
				neg: 0,
				pkey: key,

				imp: null,
			}

			stagedByRawID.set(rawID, { id, attrs: a })
			stageRow(key, a, id, 1)

			if (rid !== 0) {
				const region = ctx.attrs!.get(rid)!

				insAncestor.run(id, 1, rid, region.ptid, region.name, region.pkey, 1)

				scoped++

				ancestorRows++

				for (const link of regionChain.iterate(rid)) {
					insAncestor.run(
						id,
						Number(link.depth) + 1,
						Number(link.parent_spr_id),
						Number(link.parent_placetype_id),
						String(link.parent_name ?? ""),
						String(link.parent_name_key ?? ""),
						Number(link.is_primary ?? 1)
					)

					ancestorRows++
				}
			}

			if (ccUpper) {
				let codes = stagedCodesByCountry.get(ccUpper)

				if (!codes) {
					codes = new Set<string>()
					stagedCodesByCountry.set(ccUpper, codes)
				}

				codes.add(key)
			}

			primaries++
		}

		out.exec("COMMIT")
	} catch (error) {
		out.exec("ROLLBACK")
		throw error
	}

	if (skippedSuperseded > 0) {
		progress(
			extractPlacetype === "postalcode" ? "postcodes" : "localities",
			`skipped ${skippedSuperseded.toLocaleString()} superseded rows from ${extractPath} for [${[...(skipCodesByCountry?.keys() ?? [])].join(", ")}]`
		)
	}

	const hasNames = tableExists(pc, "names")

	if (hasNames) {
		out.exec("BEGIN")

		for (const r of pc.prepare("SELECT id, name FROM names").iterate()) {
			const staged = stagedByRawID.get(Number(r.id))

			if (!staged) continue

			const k = normalizeLocalityForKey(String(r.name ?? ""))

			if (!k || k === staged.attrs.pkey) continue

			stageRow(k, staged.attrs, staged.id, 0)

			aliases++
		}

		out.exec("COMMIT")
	} else {
		progress("postcode-aliases", `${extractPath} has no \`names\` table — no delivery-city aliases to add`)
	}

	return {
		primaries,
		aliases,
		scoped,
		ancestorRows,
		stagedCodesByCountry,
		skippedSuperseded,
	}
}
