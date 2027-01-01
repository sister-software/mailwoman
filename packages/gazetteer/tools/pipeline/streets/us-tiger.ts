// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * US Census TIGER/Line `EDGES` road-network adapter, in the US government public domain.
 *
 * Streams county `.shp` and `.dbf` files directly without spawning external GIS binaries.
 * Keeps road edges carrying a `FULLNAME` (`ROADFLG = 'Y'`) and joins optional `FEATNAMES` alternates.
 */

import type { LayerManifest } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { STAGING_COVERAGE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { readLocalBuffer, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { AdminLevel1CodeToAbbreviation, isAdminLevel1FIPSCode } from "@mailwoman/tiger/state"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetNetworkEdge } from "#tools/pipeline/streets"
import {
	DBF_DELETED_FLAG,
	parseDBFHeader,
	readDBFField,
	readShapefilePolyline,
	resolveDBFDecoder,
	SHP_FILE_CODE,
	SHP_HEADER_BYTES,
} from "#tools/pipeline/streets/shapefile"

/**
 * Provenance source identifier stamped into US TIGER/Line street manifests.
 */
export const TIGER_STREET_SOURCE = "tiger:us"

/**
 * License expression for US Census Bureau TIGER/Line public-domain works.
 */
export const TIGER_STREET_LICENSE = "LicenseRef-USGov-Public-Domain"

/**
 * Publisher attribution recorded in US TIGER/Line street manifests.
 */
export const TIGER_STREET_ATTRIBUTION = "U.S. Census Bureau TIGER/Line"

/**
 * Default TIGER/Line release vintage when `--release` is omitted.
 */
export const TIGER_STREET_DEFAULT_RELEASE = "TIGER2023"

/**
 * US Census Bureau TIGER/Line product landing page recorded in `layer_manifest.source_url`.
 */
export const TIGER_STREET_SOURCE_URL =
	"https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html"

const EDGES_FILENAME_PATTERN = /^tl_(\d{4})_(\d{2})(\d{3})_edges\.shp$/iu

/**
 * Build provenance inputs for {@link tigerStreetLayerManifest}.
 */
export interface TIGERStreetManifestInput {
	/**
	 * TIGER/Line release tag stored in `version` and `source_vintage` (for example `"TIGER2023"`).
	 */
	release: string
	/**
	 * Optional lowercase region slug included in `layer_manifest.name` (for example `"us-ny"`).
	 */
	region?: string
	/**
	 * Command recorded in `layer_manifest.build_cmd`.
	 */
	buildCmd: string
	/**
	 * Git SHA recorded in `layer_manifest.build_sha`.
	 */
	buildSHA: string
	/**
	 * ISO-8601 build timestamp recorded in `layer_manifest.created_at`.
	 */
	createdAt: string
}

/**
 * One US state or territory partition discovered from TIGER/Line county `EDGES` shapefiles.
 */
export interface TIGERStatePartition {
	stateFIPS: string
	stateAbbreviation: string
	/**
	 * Lowercase region slug (`us-ny`).
	 */
	region: string
	/**
	 * ISO 3166-2 subdivision code (`US-NY`).
	 */
	subdivision: string
	/**
	 * Sorted county `.shp` paths belonging to this state partition.
	 */
	counties: readonly string[]
}

/**
 * Counters accumulated while streaming TIGER/Line `EDGES` shapefiles.
 */
export interface TIGERReadStats {
	counties: number
	records: number
	keptEdges: number
	skippedNonRoad: number
	skippedUnnamed: number
	skippedGeometry: number
	alternateNames: number
}

/**
 * Options for {@link readTIGEREdges}.
 */
export interface ReadTIGEREdgesOptions {
	/**
	 * Optional directory containing `tl_<year>_<fips>_featnames.dbf` companion tables.
	 * Defaults to each county shapefile's own directory.
	 */
	featnamesDir?: PathBuilderLike
	/**
	 * Optional mutable stats object updated as records are streamed.
	 */
	stats?: TIGERReadStats
}

/**
 * Composes the validated `layer_manifest` row for a US TIGER/Line street table.
 *
 * Stamps `LicenseRef-USGov-Public-Domain`, tier `shipped`, and source `tiger:us`.
 * Registers res-6 H3 coverage spine keys alongside `name_key` and `place_id`.
 */
export function tigerStreetLayerManifest(input: TIGERStreetManifestInput): LayerManifest {
	const name = input.region ? `streets-${input.region}-tiger` : "streets-us-tiger"

	return {
		...contributingLayerManifest({
			name,
			version: input.release,
			tier: LayerTier.Shipped,
			license: TIGER_STREET_LICENSE,
			attribution: TIGER_STREET_ATTRIBUTION,
			source: TIGER_STREET_SOURCE,
			sourceVintage: input.release,
			buildCmd: input.buildCmd,
			buildSHA: input.buildSHA,
			createdAt: input.createdAt,
			spineKeys: {
				street: { column: "name_key" },
				wofID: "place_id",
				h3: { column: "h3_cell", resolution: STAGING_COVERAGE_H3_RESOLUTION },
			},
		}),
		sourceURL: TIGER_STREET_SOURCE_URL,
	}
}

async function readFEATNAMESMap(shpPath: string, featnamesDir?: PathBuilderLike): Promise<Map<string, string[]>> {
	const fileName = basename(shpPath)
	const featnamesName = fileName.replace(/_edges\.shp$/iu, "_featnames.dbf")

	if (featnamesName === fileName) return new Map()

	const baseDir = featnamesDir ? resolvePath(featnamesDir) : dirname(shpPath)
	const featnamesPath = resolvePath(baseDir, featnamesName)

	if (!(await pathExists(featnamesPath))) return new Map()

	const buffer = await readLocalBuffer(featnamesPath)
	const decode = await resolveDBFDecoder(featnamesPath, { dbfBuffer: buffer })
	const dbf = parseDBFHeader(buffer, decode)
	const tlidField = dbf.fields.get("TLID")
	const fullNameField = dbf.fields.get("FULLNAME")

	if (!tlidField || !fullNameField) return new Map()

	const byTLID = new Map<string, string[]>()

	for (let index = 0; index < dbf.numRecords; index++) {
		const recordStart = dbf.headerLength + index * dbf.recordLength

		if (recordStart + dbf.recordLength > buffer.byteLength) break

		if (buffer[recordStart] === DBF_DELETED_FLAG) continue

		const tlid = readDBFField(buffer, recordStart, tlidField, dbf.decode)
		const fullName = readDBFField(buffer, recordStart, fullNameField, dbf.decode)

		if (!tlid || !fullName) continue

		const held = byTLID.get(tlid)

		if (held) {
			if (!held.includes(fullName)) {
				held.push(fullName)
			}
		} else {
			byTLID.set(tlid, [fullName])
		}
	}

	return byTLID
}

/**
 * Discovers TIGER/Line county `EDGES` shapefiles under `input` grouped by US state FIPS (`01`..`78`).
 *
 * When `options.subdivision` is supplied (`"US-NY"`, `"us-ny"`, `"NY"`, or `"36"`),
 * returns only the matching state partition.
 */
export async function discoverTIGERStatePartitions(
	input: PathBuilderLike,
	options: { subdivision?: string } = {}
): Promise<TIGERStatePartition[]> {
	const resolved = resolvePath(input)

	const shapefiles = (await isDirectory(resolved)) ? await sortedGlob(resolved, "**/tl_*_*_edges.shp") : [resolved]

	const byState = new Map<string, { abbreviation: string; counties: string[] }>()

	for (const file of shapefiles) {
		const match = EDGES_FILENAME_PATTERN.exec(basename(file))

		if (!match) continue

		const stateFIPS = match[2]!

		if (!isAdminLevel1FIPSCode(stateFIPS)) continue

		const abbreviation = AdminLevel1CodeToAbbreviation[stateFIPS]
		const held = byState.get(stateFIPS)

		if (held) {
			held.counties.push(file)
		} else {
			byState.set(stateFIPS, { abbreviation, counties: [file] })
		}
	}

	const filter = options.subdivision?.trim().toUpperCase() || null
	const partitions: TIGERStatePartition[] = []

	for (const [stateFIPS, { abbreviation, counties }] of byState) {
		const subdivision = `US-${abbreviation}`
		const region = subdivision.toLowerCase()

		if (filter && filter !== subdivision && filter !== abbreviation && filter !== stateFIPS) {
			continue
		}

		partitions.push({
			stateFIPS,
			stateAbbreviation: abbreviation,
			region,
			subdivision,
			counties: counties.toSorted(),
		})
	}

	return partitions.toSorted((left, right) => left.region.localeCompare(right.region))
}

async function resolveShapefileList(input: PathBuilderLike | readonly PathBuilderLike[]): Promise<string[]> {
	if (Array.isArray(input)) {
		return input.map((item) => resolvePath(item)).toSorted()
	}

	const resolved = resolvePath(input as PathBuilderLike)

	if (await isDirectory(resolved)) {
		return sortedGlob(resolved, "**/tl_*_*_edges.shp")
	}

	return [resolved]
}

/**
 * Streams road edges carrying a `FULLNAME` from one or more US Census TIGER/Line `EDGES` shapefiles.
 *
 * Joins optional `FEATNAMES` alternates when present beside each county file or in `options.featnamesDir`.
 */
export async function* readTIGEREdges(
	input: PathBuilderLike | readonly PathBuilderLike[],
	options: ReadTIGEREdgesOptions = {}
): AsyncGenerator<StreetNetworkEdge> {
	const shapefiles = await resolveShapefileList(input)
	const stats = options.stats

	for (const shpPath of shapefiles) {
		const dbfPath = shpPath.replace(/\.shp$/iu, ".dbf")

		if (!(await pathExists(dbfPath))) {
			throw new Error(`Missing TIGER EDGES attribute table beside ${shpPath}: ${dbfPath}`)
		}

		const [shpBuffer, dbfBuffer, featnames] = await Promise.all([
			readLocalBuffer(shpPath),
			readLocalBuffer(dbfPath),
			readFEATNAMESMap(shpPath, options.featnamesDir),
		])

		const decode = await resolveDBFDecoder(dbfPath, { dbfBuffer })

		if (shpBuffer.byteLength < SHP_HEADER_BYTES || shpBuffer.readInt32BE(0) !== SHP_FILE_CODE) {
			throw new Error(`Invalid TIGER EDGES shapefile header at ${shpPath}`)
		}

		const dbf = parseDBFHeader(dbfBuffer, decode)
		const roadFlagField = dbf.fields.get("ROADFLG")
		const fullNameField = dbf.fields.get("FULLNAME")
		const tnidfField = dbf.fields.get("TNIDF")
		const tnidtField = dbf.fields.get("TNIDT")
		const tlidField = dbf.fields.get("TLID")

		if (!roadFlagField || !fullNameField || !tnidfField || !tnidtField) {
			throw new Error(`TIGER EDGES DBF ${dbfPath} is missing required columns (ROADFLG, FULLNAME, TNIDF, TNIDT)`)
		}

		if (stats) {
			stats.counties++
		}

		let shpOffset = SHP_HEADER_BYTES

		for (let recordIndex = 0; recordIndex < dbf.numRecords; recordIndex++) {
			if (shpOffset + 8 > shpBuffer.byteLength) break

			const contentBytes = shpBuffer.readInt32BE(shpOffset + 4) * 2
			const shapeStart = shpOffset + 8

			shpOffset = shapeStart + contentBytes

			const dbfRecordStart = dbf.headerLength + recordIndex * dbf.recordLength

			if (dbfRecordStart + dbf.recordLength > dbfBuffer.byteLength) break

			if (dbfBuffer[dbfRecordStart] === DBF_DELETED_FLAG) continue

			if (stats) {
				stats.records++
			}

			const roadFlag = readDBFField(dbfBuffer, dbfRecordStart, roadFlagField, dbf.decode)

			if (roadFlag !== "Y") {
				if (stats) {
					stats.skippedNonRoad++
				}

				continue
			}

			const tlid = readDBFField(dbfBuffer, dbfRecordStart, tlidField, dbf.decode)
			const edgeName = readDBFField(dbfBuffer, dbfRecordStart, fullNameField, dbf.decode)
			const altCandidates = tlid ? (featnames.get(tlid) ?? []) : []
			const name = edgeName || altCandidates[0] || ""

			if (!name) {
				if (stats) {
					stats.skippedUnnamed++
				}

				continue
			}

			const lowerPrimary = name.toLowerCase()
			const alternateName = altCandidates.find((candidate) => candidate.toLowerCase() !== lowerPrimary) ?? null

			const geometry = readShapefilePolyline(shpBuffer, shapeStart, contentBytes)

			if (!geometry) {
				if (stats) {
					stats.skippedGeometry++
				}

				continue
			}

			const startNode = readDBFField(dbfBuffer, dbfRecordStart, tnidfField, dbf.decode)
			const endNode = readDBFField(dbfBuffer, dbfRecordStart, tnidtField, dbf.decode)

			if (stats) {
				stats.keptEdges++

				if (alternateName) {
					stats.alternateNames++
				}
			}

			yield {
				name,
				...(alternateName ? { alternateName } : {}),
				startNode,
				endNode,
				start: geometry.start,
				middle: geometry.middle,
				end: geometry.end,
				meters: geometry.meters,
			}
		}
	}
}
