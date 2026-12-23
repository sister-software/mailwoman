// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL provenance verification and `candidate.db` loaders for dense-ordinal `RBQ1` indexes.
 */

import {
	formatPlaceID,
	GEONAMES_ID_BASE,
	isOverturePartID,
	isOverturePostalID,
	NI_OSM_ID_BASE,
	OVERTURE_ID_BASE,
	OVERTURE_POSTAL_ID_BASE,
	placeIDSource,
	type SyntheticIDRangeName,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import type { RaBitQMetadataRecord } from "@mailwoman/neural/rabitq/sidecar"
import { hasColumn, tableExists } from "@mailwoman/sqlite/introspection"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import type { PathBuilderLike } from "path-ts"

import { WOF_PERMISSIVE_LICENSE, type CandidateDBSchema } from "#tools/training/span-embed/pairs/extract"
import { checkZeroODbLSourceAdmission } from "#tools/training/span-embed/pairs/policy"
import type { SpanIndexCandidate, SpanIndexScope } from "#tools/training/span-embed/rabitq-index"

/**
 * Default maximum number of prominent places indexed when building a scoped index.
 */
export const DEFAULT_SPAN_INDEX_MAX_WOF = 200_000

/**
 * Default maximum places per country `RBQ1` file so each `int8` blob stays under 2 MiB.
 */
export const DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX = 12_000

const NI_OSM_ID_END = NI_OSM_ID_BASE + 50_000_000_000
const OVERTURE_POSTAL_ID_END = OVERTURE_POSTAL_ID_BASE + 1_000_000_000_000

const PROMINENT_WOF_PLACETYPES = new Set([
	"locality",
	"region",
	"country",
	"county",
	"neighbourhood",
	"borough",
	"macrocounty",
	"macroregion",
])

/**
 * Excluded ODbL and share-alike gazetteer source identifiers filtered from zero-ODbL indexes.
 */
export const EXCLUDED_ODBL_GAZETTEER_SOURCES: readonly string[] = [
	"openstreetmap",
	"overture-divisions",
	"overture-postal",
	"ni-osm",
]

/**
 * Source-lineage classification for one candidate record ID.
 */
export interface CandidateSourceLineageClassification {
	readonly sourceLineage: string
	readonly license: string | null
	readonly zeroODbLAdmissible: boolean
	readonly refusalReason: string | null
}

const SOURCE_LINEAGE_BY_ID_PREFIX: Readonly<
	Record<SyntheticIDRangeName | "wof", { readonly sourceLineage: string; readonly license: string }>
> = {
	wof: { sourceLineage: "whosonfirst", license: WOF_PERMISSIVE_LICENSE },
	overture: { sourceLineage: "overture-divisions", license: "ODbL-1.0" },
	geonames: { sourceLineage: "geonames", license: "CC-BY-4.0" },
	"geonames-postal": { sourceLineage: "geonames-postal", license: "CC-BY-4.0" },
	"nl-pc6": { sourceLineage: "nl-pc6", license: "CC0-1.0" },
	"nz-locality": { sourceLineage: "nz-locality", license: "CC-BY-4.0" },
	codepoint: { sourceLineage: "codepoint", license: "OGL-UK-3.0" },
	"ni-osm": { sourceLineage: "ni-osm", license: "ODbL-1.0" },
	"cz-district": { sourceLineage: "cz-district", license: "CC0-1.0" },
	"tw-district": { sourceLineage: "tw-district", license: "CC-BY-4.0" },
	"fr-ban-locality": { sourceLineage: "fr-ban-locality", license: "Etalab-2.0" },
	"overture-postal": { sourceLineage: "overture-postal", license: "ODbL-1.0" },
	"geonames-intl-postal": { sourceLineage: "geonames-intl-postal", license: "CC-BY-4.0" },
	"indiapost-postal": { sourceLineage: "indiapost-postal", license: "LicenseRef-GODL-India" },
}

const LICENSE_BY_LINEAGE_NAME: Readonly<Record<string, string>> = Object.fromEntries(
	Object.values(SOURCE_LINEAGE_BY_ID_PREFIX).map((entry) => [entry.sourceLineage, entry.license])
)

/**
 * Classifies the source lineage and zero-ODbL admissibility of one gazetteer `spr_id`.
 *
 * Uses the canonical synthetic ID registry in `@mailwoman/core/resolver/synthetic-id-ranges`
 * together with `checkZeroODbLSourceAdmission` so Overture Divisions, Overture postcodes,
 * Northern Ireland OSM postcodes, and unregistered IDs are never attested as zero-ODbL.
 */
export function classifyCandidateSourceLineage(recordID: number): CandidateSourceLineageClassification {
	const sourcePrefix = placeIDSource(recordID)

	if (!sourcePrefix) {
		return {
			sourceLineage: "unknown",
			license: null,
			zeroODbLAdmissible: false,
			refusalReason: `recordID ${recordID} falls outside every registered gazetteer ID range`,
		}
	}

	const entry = SOURCE_LINEAGE_BY_ID_PREFIX[sourcePrefix]

	const refusal = checkZeroODbLSourceAdmission({
		source: entry.sourceLineage,
		license: entry.license,
	})

	return {
		sourceLineage: entry.sourceLineage,
		license: entry.license,
		zeroODbLAdmissible: refusal == null,
		refusalReason: refusal,
	}
}

function resolveCandidateProvenance(candidate: SpanIndexCandidate): {
	readonly fullID: string
	readonly sourceLineage: string
	readonly zeroODbLAdmissible: boolean
	readonly refusalReason: string | null
} {
	const fullID = candidate.fullID?.trim() || formatPlaceID(candidate.recordID)
	const idDerived = classifyCandidateSourceLineage(candidate.recordID)

	if (
		isOverturePartID(candidate.recordID) ||
		isOverturePostalID(candidate.recordID) ||
		placeIDSource(candidate.recordID) === "ni-osm"
	) {
		return {
			fullID,
			sourceLineage: idDerived.sourceLineage,
			zeroODbLAdmissible: false,
			refusalReason:
				idDerived.refusalReason ?? `recordID ${candidate.recordID} belongs to ODbL source ${idDerived.sourceLineage}`,
		}
	}

	const declaredLineage = candidate.sourceLineage?.trim() || null

	if (declaredLineage != null) {
		const declaredLicense = LICENSE_BY_LINEAGE_NAME[declaredLineage] ?? null

		const refusal = checkZeroODbLSourceAdmission({
			source: declaredLineage,
			license: declaredLicense,
		})

		return {
			fullID,
			sourceLineage: declaredLineage,
			zeroODbLAdmissible: refusal == null,
			refusalReason: refusal,
		}
	}

	return {
		fullID,
		sourceLineage: idDerived.sourceLineage,
		zeroODbLAdmissible: idDerived.zeroODbLAdmissible,
		refusalReason: idDerived.refusalReason,
	}
}

/**
 * Builds dense `0..N-1` metadata records and verifies real zero-ODbL provenance per candidate.
 */
export function buildMetadataRecordsAndVerifyProvenance(
	candidates: readonly SpanIndexCandidate[],
	allowNonZeroODbL: boolean
): {
	readonly records: RaBitQMetadataRecord[]
	readonly zeroODbLVerified: boolean
	readonly includedSourceLineages: string[]
	readonly nonZeroODbLSourceLineages: string[]
} {
	const records: RaBitQMetadataRecord[] = new Array(candidates.length)
	const includedLineages = new Set<string>()
	const nonZeroLineages = new Set<string>()

	for (let i = 0; i < candidates.length; i++) {
		const candidate = candidates[i]!
		const provenance = resolveCandidateProvenance(candidate)

		if (!provenance.zeroODbLAdmissible) {
			if (!allowNonZeroODbL) {
				throw new Error(
					`zero-ODbL provenance check refused candidate "${provenance.fullID}" ("${candidate.text}"): ` +
						`${provenance.refusalReason ?? provenance.sourceLineage}`
				)
			}

			nonZeroLineages.add(provenance.sourceLineage)
		}

		includedLineages.add(provenance.sourceLineage)

		records[i] = {
			ordinal: i,
			fullID: provenance.fullID,
			name: candidate.text,
			country: candidate.country?.trim().toUpperCase() || null,
			parentID: candidate.parentID?.trim() || null,
			placetype: candidate.placetype?.trim() || null,
			lat: typeof candidate.lat === "number" && Number.isFinite(candidate.lat) ? candidate.lat : null,
			lon: typeof candidate.lon === "number" && Number.isFinite(candidate.lon) ? candidate.lon : null,
			population:
				typeof candidate.population === "number" && Number.isFinite(candidate.population) ? candidate.population : null,
			sourceLineage: provenance.sourceLineage,
		}
	}

	return {
		records,
		zeroODbLVerified: nonZeroLineages.size === 0 && records.length > 0,
		includedSourceLineages: [...includedLineages].toSorted(),
		nonZeroODbLSourceLineages: [...nonZeroLineages].toSorted(),
	}
}

interface ExtendedCandidateDBSchema extends CandidateDBSchema {
	candidate: CandidateDBSchema["candidate"] & {
		region_id: number | null
		latitude: number | null
		longitude: number | null
	}
	layer_manifest: {
		name: string
		version: string
		source: string | null
		license: string | null
	}
}

/**
 * Audited provenance statistics collected when loading candidates from `candidate.db`.
 */
export interface LoadedCandidateDBStats {
	readonly rejectedODbLRowCount: number
	readonly candidateDBManifestSource: string | null
	readonly candidateDBManifestLicense: string | null
}

async function verifyCandidateDBCollectiveProvenance(
	db: Awaited<ReturnType<typeof openBuiltClient<ExtendedCandidateDBSchema>>>
): Promise<{
	readonly manifestSource: string | null
	readonly manifestLicense: string | null
	readonly hasRegionID: boolean
	readonly hasLatitude: boolean
	readonly hasLongitude: boolean
}> {
	const hasOvertureMatch = tableExists(db, "overture_wof_match")

	if (!hasOvertureMatch) {
		const overtureRow = await db
			.selectFrom("candidate")
			.select("spr_id")
			.where("spr_id", ">=", OVERTURE_ID_BASE)
			.where("spr_id", "<", GEONAMES_ID_BASE)
			.limit(1)
			.executeTakeFirst()

		if (overtureRow != null) {
			throw new Error(
				"candidate.db contains Overture Divisions rows without an overture_wof_match table; " +
					"cannot extract zero-ODbL candidates from a non-collective ODbL derivative database"
			)
		}
	}

	let manifestSource: string | null = null
	let manifestLicense: string | null = null

	if (tableExists(db, "layer_manifest")) {
		const manifestRow = await db.selectFrom("layer_manifest").select(["source", "license"]).limit(1).executeTakeFirst()

		manifestSource = manifestRow?.source ?? null
		manifestLicense = manifestRow?.license ?? null
	}

	return {
		manifestSource,
		manifestLicense,
		hasRegionID: hasColumn(db, "candidate", "region_id"),
		hasLatitude: hasColumn(db, "candidate", "latitude"),
		hasLongitude: hasColumn(db, "candidate", "longitude"),
	}
}

/**
 * Loads prominent zero-ODbL places from `candidate.db` ordered by population for scoped `RBQ1` indexing.
 *
 * Preserves full 64-bit `spr_id` values without 32-bit truncation
 * and excludes Overture and NI OSM ODbL rows.
 */
export async function loadScopedWOFCandidates(opts: {
	readonly candidateDBPath: PathBuilderLike
	readonly scope: SpanIndexScope
	readonly maxWOF?: number
}): Promise<SpanIndexCandidate[]> {
	const maxWOF = opts.maxWOF ?? DEFAULT_SPAN_INDEX_MAX_WOF

	if (maxWOF <= 0) return []

	using db = await openBuiltClient<ExtendedCandidateDBSchema>(opts.candidateDBPath)
	const info = await verifyCandidateDBCollectiveProvenance(db)

	const [countries, placetypes] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const countryByID = new Map(countries.map((c) => [c.id, c.code.toUpperCase()]))
	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	const targetPlacetypeIDs = [...placetypeByID.entries()]
		.filter(([, pt]) => PROMINENT_WOF_PLACETYPES.has(pt))
		.map(([id]) => id)

	if (!targetPlacetypeIDs.length) return []

	let targetCountryID: number | null = null

	if (opts.scope.kind === "country") {
		const targetCountry = opts.scope.country
		const match = countries.find((c) => c.code.toUpperCase() === targetCountry)

		if (!match) return []

		targetCountryID = match.id
	}

	const selectCols: Array<keyof ExtendedCandidateDBSchema["candidate"]> = [
		"spr_id",
		"name",
		"country_id",
		"placetype_id",
		"is_primary",
		"population",
	]

	if (info.hasRegionID) {
		selectCols.push("region_id")
	}

	if (info.hasLatitude) {
		selectCols.push("latitude")
	}

	if (info.hasLongitude) {
		selectCols.push("longitude")
	}

	let query = db
		.selectFrom("candidate")
		.select(selectCols)
		.where("placetype_id", "in", targetPlacetypeIDs)
		.where("is_primary", "=", 1)
		.where("name", "is not", null)
		.where((eb) => eb.not(eb.and([eb("spr_id", ">=", OVERTURE_ID_BASE), eb("spr_id", "<", GEONAMES_ID_BASE)])))
		.where((eb) => eb.not(eb.and([eb("spr_id", ">=", NI_OSM_ID_BASE), eb("spr_id", "<", NI_OSM_ID_END)])))
		.where((eb) =>
			eb.not(eb.and([eb("spr_id", ">=", OVERTURE_POSTAL_ID_BASE), eb("spr_id", "<", OVERTURE_POSTAL_ID_END)]))
		)

	if (targetCountryID != null) {
		query = query.where("country_id", "=", targetCountryID)
	}

	const rows = await query
		.orderBy("population", "desc")
		.orderBy("spr_id", "asc")
		.limit(Math.ceil(maxWOF * 1.25))
		.execute()

	const seen = new Set<number>()
	const out: SpanIndexCandidate[] = []

	for (const row of rows) {
		if (out.length >= maxWOF) break

		const text = row.name?.trim()

		if (!text || seen.has(row.spr_id)) continue

		const lineage = classifyCandidateSourceLineage(row.spr_id)

		if (!lineage.zeroODbLAdmissible) continue

		seen.add(row.spr_id)

		const regionID = info.hasRegionID ? (row.region_id ?? null) : null
		const parentID = regionID != null && regionID > 0 ? formatPlaceID(regionID) : null

		out.push({
			recordID: row.spr_id,
			fullID: formatPlaceID(row.spr_id),
			text,
			country: countryByID.get(row.country_id) ?? null,
			parentID,
			placetype: placetypeByID.get(row.placetype_id) ?? null,
			lat: info.hasLatitude && typeof row.latitude === "number" && Number.isFinite(row.latitude) ? row.latitude : null,
			lon:
				info.hasLongitude && typeof row.longitude === "number" && Number.isFinite(row.longitude) ? row.longitude : null,
			population: row.population ?? null,
			sourceLineage: lineage.sourceLineage,
		})
	}

	return out
}

/**
 * Loads prominent zero-ODbL places from `candidate.db` grouped by ISO 3166-1 alpha-2 country code.
 *
 * Preserves full 64-bit `spr_id` values and excludes ODbL Overture and NI OSM rows.
 */
export async function loadByCountryWOFCandidates(opts: {
	readonly candidateDBPath: PathBuilderLike
	readonly countries?: readonly string[] | null
	readonly maxPerCountry?: number
	readonly statsOut?: { stats?: LoadedCandidateDBStats }
}): Promise<Map<string, SpanIndexCandidate[]>> {
	const maxPerCountry = opts.maxPerCountry ?? DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX
	const out = new Map<string, SpanIndexCandidate[]>()

	if (maxPerCountry <= 0) return out

	using db = await openBuiltClient<ExtendedCandidateDBSchema>(opts.candidateDBPath)
	const info = await verifyCandidateDBCollectiveProvenance(db)

	const [countries, placetypes] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	const targetPlacetypeIDs = [...placetypeByID.entries()]
		.filter(([, pt]) => PROMINENT_WOF_PLACETYPES.has(pt))
		.map(([id]) => id)

	if (!targetPlacetypeIDs.length) return out

	const selectCols: Array<keyof ExtendedCandidateDBSchema["candidate"]> = [
		"spr_id",
		"name",
		"country_id",
		"placetype_id",
		"is_primary",
		"population",
	]

	if (info.hasRegionID) {
		selectCols.push("region_id")
	}

	if (info.hasLatitude) {
		selectCols.push("latitude")
	}

	if (info.hasLongitude) {
		selectCols.push("longitude")
	}

	const filterSet = opts.countries?.length ? new Set(opts.countries.map((cc) => cc.trim().toUpperCase())) : null
	let rejectedODbLRowCount = 0

	for (const countryRow of countries) {
		const cc = countryRow.code.trim().toUpperCase()

		if (!/^[A-Z]{2}$/u.test(cc) || cc === "ZZ") continue

		if (filterSet && !filterSet.has(cc)) continue

		const excludedCountRow = await db
			.selectFrom("candidate")
			.select(({ fn }) => fn.count<number>("spr_id").as("n"))
			.where("placetype_id", "in", targetPlacetypeIDs)
			.where("is_primary", "=", 1)
			.where("country_id", "=", countryRow.id)
			.where("name", "is not", null)
			.where((eb) =>
				eb.or([
					eb.and([eb("spr_id", ">=", OVERTURE_ID_BASE), eb("spr_id", "<", GEONAMES_ID_BASE)]),
					eb.and([eb("spr_id", ">=", NI_OSM_ID_BASE), eb("spr_id", "<", NI_OSM_ID_END)]),
					eb.and([eb("spr_id", ">=", OVERTURE_POSTAL_ID_BASE), eb("spr_id", "<", OVERTURE_POSTAL_ID_END)]),
				])
			)
			.executeTakeFirst()

		rejectedODbLRowCount += Number(excludedCountRow?.n ?? 0)

		const rows = await db
			.selectFrom("candidate")
			.select(selectCols)
			.where("placetype_id", "in", targetPlacetypeIDs)
			.where("is_primary", "=", 1)
			.where("country_id", "=", countryRow.id)
			.where("name", "is not", null)
			.where((eb) => eb.not(eb.and([eb("spr_id", ">=", OVERTURE_ID_BASE), eb("spr_id", "<", GEONAMES_ID_BASE)])))
			.where((eb) => eb.not(eb.and([eb("spr_id", ">=", NI_OSM_ID_BASE), eb("spr_id", "<", NI_OSM_ID_END)])))
			.where((eb) =>
				eb.not(eb.and([eb("spr_id", ">=", OVERTURE_POSTAL_ID_BASE), eb("spr_id", "<", OVERTURE_POSTAL_ID_END)]))
			)
			.orderBy("population", "desc")
			.orderBy("spr_id", "asc")
			.limit(Math.ceil(maxPerCountry * 1.25))
			.execute()

		const seen = new Set<number>()
		const bucket: SpanIndexCandidate[] = []

		for (const row of rows) {
			if (bucket.length >= maxPerCountry) break

			const text = row.name?.trim()

			if (!text || seen.has(row.spr_id)) continue

			const lineage = classifyCandidateSourceLineage(row.spr_id)

			if (!lineage.zeroODbLAdmissible) {
				rejectedODbLRowCount += 1

				continue
			}

			seen.add(row.spr_id)

			const regionID = info.hasRegionID ? (row.region_id ?? null) : null
			const parentID = regionID != null && regionID > 0 ? formatPlaceID(regionID) : null

			bucket.push({
				recordID: row.spr_id,
				fullID: formatPlaceID(row.spr_id),
				text,
				country: cc,
				parentID,
				placetype: placetypeByID.get(row.placetype_id) ?? null,
				lat:
					info.hasLatitude && typeof row.latitude === "number" && Number.isFinite(row.latitude) ? row.latitude : null,
				lon:
					info.hasLongitude && typeof row.longitude === "number" && Number.isFinite(row.longitude)
						? row.longitude
						: null,
				population: row.population ?? null,
				sourceLineage: lineage.sourceLineage,
			})
		}

		if (bucket.length) {
			out.set(cc, bucket)
		}
	}

	if (opts.statsOut) {
		opts.statsOut.stats = {
			rejectedODbLRowCount,
			candidateDBManifestSource: info.manifestSource,
			candidateDBManifestLicense: info.manifestLicense,
		}
	}

	return out
}
