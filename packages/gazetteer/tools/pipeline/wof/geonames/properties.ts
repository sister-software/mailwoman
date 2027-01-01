// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Writes the `gn:` property block on the fork records the `mailwoman` tools added from
 *   GeoNames.
 *
 *   A Who's On First record drawn from GeoNames states its GeoNames row in `gn:` properties: the
 *   feature class and code, the division codes, the elevation, the timezone and the row's
 *   modification date. The records these tools wrote stated the GeoNames id and the population
 *   only. The feature code is what tells a populated place from a section of one.
 *
 *   A record in the mailwoman id range that holds a GeoNames id and no `gn:geonameid` takes the
 *   block. Every other property keeps its bytes, and a second run changes zero files.
 */

import { isMailwomanWOFID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { readUnquotedTSV } from "@mailwoman/platform-node/fs/delimited"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { patchWOFRecordText, type WOFRecordFeature } from "#tools/pipeline/wof/record"
import { concordancesOf, streamForkRecords, type LoadedRecord } from "#tools/pipeline/wof/region-reform"
import { wofRepoName } from "#whosonfirst/extract-repo"

/**
 * One row of a GeoNames country file, with the columns the `gn:` block states.
 */
export interface GeoNamesRow {
	id: number
	name: string
	asciiName: string
	latitude: number
	longitude: number
	featureClass: string
	featureCode: string
	countryCode: string
	admin1Code: string
	admin2Code: string
	population: number
	/**
	 * Meters above sea level as the row states it, or `null` when the column is empty.
	 */
	elevation: number | null
	/**
	 * Meters above sea level from the digital elevation model, or `null` when the column is empty.
	 */
	dem: number | null
	timezone: string
	/**
	 * The date the row last changed, `yyyy-mm-dd`.
	 */
	modified: string
}

/**
 * The rows of a GeoNames country file whose id is in `wanted`, by id.
 */
export async function readGeoNamesRows(
	file: PathBuilderLike,
	wanted: ReadonlySet<number>
): Promise<Map<number, GeoNamesRow>> {
	const rows = new Map<number, GeoNamesRow>()
	const number = (field: string | undefined): number | null => (field && field.trim() ? Number(field) : null)

	for await (const fields of readUnquotedTSV(file)) {
		const id = Number(fields[0])

		if (!wanted.has(id)) continue

		rows.set(id, {
			id,
			name: (fields[1] ?? "").trim(),
			asciiName: (fields[2] ?? "").trim(),
			latitude: Number(fields[4]),
			longitude: Number(fields[5]),
			featureClass: (fields[6] ?? "").trim(),
			featureCode: (fields[7] ?? "").trim(),
			countryCode: (fields[8] ?? "").trim(),
			admin1Code: (fields[10] ?? "").trim(),
			admin2Code: (fields[11] ?? "").trim(),
			population: Number(fields[14] ?? 0),
			elevation: number(fields[15]),
			dem: number(fields[16]),
			timezone: (fields[17] ?? "").trim(),
			modified: (fields[18] ?? "").trim(),
		})
	}

	return rows
}

/**
 * The `gn:` properties a record states for its GeoNames row.
 *
 * A column the row leaves empty is left out, and a division code is the code as GeoNames states it.
 */
export function geonamesPropertyBlock(row: GeoNamesRow): Record<string, string | number> {
	return {
		...(row.admin1Code ? { "gn:admin1_code": row.admin1Code } : {}),
		...(row.admin2Code ? { "gn:admin2_code": row.admin2Code } : {}),
		"gn:asciiname": row.asciiName,
		"gn:country_code": row.countryCode,
		...(row.dem === null ? {} : { "gn:dem": row.dem }),
		...(row.elevation === null ? {} : { "gn:elevation": row.elevation }),
		"gn:feature_class": row.featureClass,
		"gn:feature_code": row.featureCode,
		"gn:geonameid": row.id,
		"gn:latitude": row.latitude,
		"gn:longitude": row.longitude,
		...(row.modified ? { "gn:modification_date": row.modified } : {}),
		"gn:name": row.name,
		...(row.timezone ? { "gn:timezone": row.timezone } : {}),
	}
}

/**
 * The `mailwoman:sources` entry that cites a record's `gn:` block.
 */
function geonamesBlockSource(geonamesID: number): { property: string; citation: string; url: string } {
	return {
		property: "gn:geonameid",
		citation: `GeoNames row ${geonamesID}: its feature class and code, division codes, elevation, timezone and modification date, as the gn: properties state them.`,
		url: `https://www.geonames.org/${geonamesID}`,
	}
}

/**
 * Adds the `gn:` block and its source entry to each new record, from the GeoNames
 * country file the records were read from.
 *
 * A record is matched to its row by the `gn:id` concordance.
 *
 * @throws When a record holds no GeoNames id, or the file has no row for it.
 */
export async function stateGeoNamesRows(records: readonly WOFRecordFeature[], file: PathBuilderLike): Promise<void> {
	if (!records.length) return

	const idOf = (record: WOFRecordFeature): number =>
		Number((record.properties["wof:concordances"] as Record<string, unknown> | undefined)?.["gn:id"])

	const rows = await readGeoNamesRows(file, new Set(records.map(idOf)))

	for (const record of records) {
		const geonamesID = idOf(record)
		const row = rows.get(geonamesID)

		if (!row) throw new Error(`${file.toString()} has no GeoNames row ${geonamesID} for record ${record.id}`)

		const sources = record.properties["mailwoman:sources"]

		Object.assign(record.properties, geonamesPropertyBlock(row), {
			"mailwoman:sources": [...(Array.isArray(sources) ? sources : []), geonamesBlockSource(geonamesID)],
		})
	}
}

/**
 * Options for {@link backfillGeoNamesProperties}.
 */
export interface GeoNamesPropertyOptions {
	/**
	 * The ISO 3166-1 alpha-2 code of the fork.
	 */
	country: string
	/**
	 * The code of the GeoNames country file the fork's places are in, when it differs from
	 * `country`: GeoNames files Somaliland's places under `SO`, and the fork is `XS`.
	 */
	geonamesCountry?: string | null
	reposRoot: PathBuilderLike
	geonamesDir: PathBuilderLike
	dryRun?: boolean
	lastModified: number
}

/**
 * What {@link backfillGeoNamesProperties} did, or would do under `dryRun`.
 */
export interface GeoNamesPropertyResult {
	repoDir: string
	/**
	 * Records that took the block, with the feature code each now states.
	 */
	patched: number
	featureCodes: Record<string, number>
	/**
	 * Records that already state `gn:geonameid`.
	 */
	alreadyHeld: number
	/**
	 * GeoNames ids a record holds that the country file has no row for.
	 */
	unknown: number[]
}

/**
 * Writes the `gn:` block on each record of the mailwoman id range in
 * `options.country`'s fork that holds a GeoNames id.
 */
export async function backfillGeoNamesProperties(options: GeoNamesPropertyOptions): Promise<GeoNamesPropertyResult> {
	const country = options.country.toUpperCase()
	const repoDir = PathBuilder.from(options.reposRoot)(wofRepoName("admin", country))
	const pending = new Map<number, LoadedRecord>()

	const result: GeoNamesPropertyResult = {
		repoDir: repoDir.toString(),
		patched: 0,
		featureCodes: {},
		alreadyHeld: 0,
		unknown: [],
	}

	for await (const record of streamForkRecords(repoDir)) {
		if (!isMailwomanWOFID(record.feature.id)) continue

		const geonamesID = Number(concordancesOf(record)["gn:id"])

		if (!Number.isInteger(geonamesID) || geonamesID <= 0) continue

		if (typeof record.feature.properties["gn:geonameid"] === "number") {
			result.alreadyHeld++
		} else {
			pending.set(geonamesID, record)
		}
	}

	const file = PathBuilder.from(options.geonamesDir)(`${(options.geonamesCountry ?? country).toUpperCase()}.txt`)
	const rows = pending.size ? await readGeoNamesRows(file, new Set(pending.keys())) : new Map<number, GeoNamesRow>()
	const writes = new Map<string, string>()

	for (const [geonamesID, record] of pending) {
		const row = rows.get(geonamesID)

		if (!row) {
			result.unknown.push(geonamesID)

			continue
		}

		const sources = record.feature.properties["mailwoman:sources"]

		writes.set(
			record.path,
			patchWOFRecordText(record.text, {
				...geonamesPropertyBlock(row),
				"mailwoman:sources": [...(Array.isArray(sources) ? sources : []), geonamesBlockSource(geonamesID)],
				"wof:lastmodified": options.lastModified,
			})
		)

		result.patched++
		result.featureCodes[row.featureCode] = (result.featureCodes[row.featureCode] ?? 0) + 1
	}

	if (!options.dryRun) {
		for (const [path, text] of writes) {
			await writeLocalTextFile(text, path)
		}
	}

	return result
}
