// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * US Census TIGER/Line `EDGES` road-network adapter, in the US government public domain.
 *
 * Streams county `.shp` and `.dbf` files directly without spawning external GIS binaries.
 * Keeps road edges carrying a `FULLNAME` (`ROADFLG = 'Y'`) and joins optional `FEATNAMES` alternates.
 */

import { readLocalBuffer, sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import { LayerTier, type LayerManifest } from "@mailwoman/core/layers"
import { STAGING_COVERAGE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { AdminLevel1CodeToAbbreviation, isAdminLevel1FIPSCode } from "@mailwoman/tiger/state"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetNetworkEdge } from "#tools/pipeline/streets"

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
const SHP_FILE_CODE = 9994
const SHP_HEADER_BYTES = 100
/**
 * Fixed byte prefix of an ESRI PolyLine record: shapeType (4), bbox (32), numParts (4), numPoints (4).
 */
const SHP_POLYLINE_HEADER_BYTES = 44
const DBF_HEADER_BYTES = 32
const DBF_FIELD_BYTES = 32
const DBF_DELETED_FLAG = 0x2a
const DBF_HEADER_TERMINATOR = 0x0d

const POLYLINE_SHAPE_TYPES = new Set([3, 13, 23])

const LATIN1_DECODER = new TextDecoder("windows-1252")
const UTF8_DECODER = new TextDecoder("utf-8")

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

interface DBFField {
	name: string
	offset: number
	length: number
}

interface ParsedDBF {
	numRecords: number
	headerLength: number
	recordLength: number
	fields: ReadonlyMap<string, DBFField>
	decoder: TextDecoder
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

function parseDBFHeader(buffer: Buffer, decoder: TextDecoder): ParsedDBF {
	if (buffer.byteLength < DBF_HEADER_BYTES) {
		throw new Error(`TIGER DBF header too short (${buffer.byteLength} bytes)`)
	}

	const numRecords = buffer.readUInt32LE(4)
	const headerLength = buffer.readUInt16LE(8)
	const recordLength = buffer.readUInt16LE(10)

	if (headerLength < DBF_HEADER_BYTES || recordLength < 1) {
		throw new Error(`Invalid TIGER DBF header (headerLength=${headerLength}, recordLength=${recordLength})`)
	}

	const fields = new Map<string, DBFField>()
	let offset = DBF_HEADER_BYTES
	let fieldOffset = 1

	while (offset + DBF_FIELD_BYTES <= headerLength && buffer[offset] !== DBF_HEADER_TERMINATOR) {
		const rawName = buffer.subarray(offset, offset + 11).toString("ascii")
		const nul = rawName.indexOf("\0")
		const name = (nul === -1 ? rawName : rawName.slice(0, nul)).trim().toUpperCase()
		const length = buffer[offset + 16]!

		if (name) {
			fields.set(name, { name, offset: fieldOffset, length })
		}

		fieldOffset += length
		offset += DBF_FIELD_BYTES
	}

	return { numRecords, headerLength, recordLength, fields, decoder }
}

function readDBFField(buffer: Buffer, recordStart: number, field: DBFField | undefined, decoder: TextDecoder): string {
	if (!field) return ""

	const slice = buffer.subarray(recordStart + field.offset, recordStart + field.offset + field.length)

	return decoder.decode(slice).trim()
}

async function resolveDBFDecoder(dbfPath: string): Promise<TextDecoder> {
	const cpgPath = dbfPath.replace(/\.dbf$/iu, ".cpg")

	if (await pathExists(cpgPath)) {
		const encoding = (await readLocalBuffer(cpgPath)).toString("ascii").trim().toLowerCase()

		if (encoding.replaceAll("-", "") === "utf8") {
			return UTF8_DECODER
		}
	}

	return LATIN1_DECODER
}

async function readFEATNAMESMap(shpPath: string, featnamesDir?: PathBuilderLike): Promise<Map<string, string[]>> {
	const fileName = basename(shpPath)
	const featnamesName = fileName.replace(/_edges\.shp$/iu, "_featnames.dbf")

	if (featnamesName === fileName) return new Map()

	const baseDir = featnamesDir ? resolvePath(featnamesDir) : dirname(shpPath)
	const featnamesPath = resolvePath(baseDir, featnamesName)

	if (!(await pathExists(featnamesPath))) return new Map()

	const [buffer, decoder] = await Promise.all([readLocalBuffer(featnamesPath), resolveDBFDecoder(featnamesPath)])
	const dbf = parseDBFHeader(buffer, decoder)
	const tlidField = dbf.fields.get("TLID")
	const fullNameField = dbf.fields.get("FULLNAME")

	if (!tlidField || !fullNameField) return new Map()

	const byTLID = new Map<string, string[]>()

	for (let index = 0; index < dbf.numRecords; index++) {
		const recordStart = dbf.headerLength + index * dbf.recordLength

		if (recordStart + dbf.recordLength > buffer.byteLength) break

		if (buffer[recordStart] === DBF_DELETED_FLAG) continue

		const tlid = readDBFField(buffer, recordStart, tlidField, dbf.decoder)
		const fullName = readDBFField(buffer, recordStart, fullNameField, dbf.decoder)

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

function readPolylineGeometry(
	shpBuffer: Buffer,
	recordStart: number,
	contentBytes: number
): {
	start: { lat: number; lon: number }
	middle: { lat: number; lon: number }
	end: { lat: number; lon: number }
	meters: number
} | null {
	if (contentBytes < SHP_POLYLINE_HEADER_BYTES || recordStart + contentBytes > shpBuffer.byteLength) return null

	const shapeType = shpBuffer.readInt32LE(recordStart)

	if (!POLYLINE_SHAPE_TYPES.has(shapeType)) return null

	const numParts = shpBuffer.readInt32LE(recordStart + 36)
	const numPoints = shpBuffer.readInt32LE(recordStart + 40)

	if (numParts < 1 || numPoints < 2) return null

	const partsOffset = recordStart + 44
	const pointsOffset = partsOffset + numParts * 4

	if (pointsOffset + numPoints * 16 > recordStart + contentBytes) return null

	const pointAt = (index: number): { lat: number; lon: number } => {
		const offset = pointsOffset + index * 16

		return {
			lon: shpBuffer.readDoubleLE(offset),
			lat: shpBuffer.readDoubleLE(offset + 8),
		}
	}

	let meters = 0

	for (let part = 0; part < numParts; part++) {
		const startIndex = shpBuffer.readInt32LE(partsOffset + part * 4)
		const endIndex = part + 1 < numParts ? shpBuffer.readInt32LE(partsOffset + (part + 1) * 4) : numPoints

		for (let pointIndex = startIndex + 1; pointIndex < endIndex; pointIndex++) {
			const previous = pointAt(pointIndex - 1)
			const current = pointAt(pointIndex)

			if (
				!Number.isFinite(previous.lat) ||
				!Number.isFinite(previous.lon) ||
				!Number.isFinite(current.lat) ||
				!Number.isFinite(current.lon)
			) {
				return null
			}

			meters += haversine(previous.lat, previous.lon, current.lat, current.lon, "meters")
		}
	}

	const start = pointAt(0)
	const middle = pointAt(Math.floor(numPoints / 2))
	const end = pointAt(numPoints - 1)

	if (
		!Number.isFinite(start.lat) ||
		!Number.isFinite(start.lon) ||
		!Number.isFinite(middle.lat) ||
		!Number.isFinite(middle.lon) ||
		!Number.isFinite(end.lat) ||
		!Number.isFinite(end.lon)
	) {
		return null
	}

	return { start, middle, end, meters }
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

		const [shpBuffer, dbfBuffer, decoder, featnames] = await Promise.all([
			readLocalBuffer(shpPath),
			readLocalBuffer(dbfPath),
			resolveDBFDecoder(dbfPath),
			readFEATNAMESMap(shpPath, options.featnamesDir),
		])

		if (shpBuffer.byteLength < SHP_HEADER_BYTES || shpBuffer.readInt32BE(0) !== SHP_FILE_CODE) {
			throw new Error(`Invalid TIGER EDGES shapefile header at ${shpPath}`)
		}

		const dbf = parseDBFHeader(dbfBuffer, decoder)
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

			const roadFlag = readDBFField(dbfBuffer, dbfRecordStart, roadFlagField, dbf.decoder)

			if (roadFlag !== "Y") {
				if (stats) {
					stats.skippedNonRoad++
				}

				continue
			}

			const tlid = readDBFField(dbfBuffer, dbfRecordStart, tlidField, dbf.decoder)
			const edgeName = readDBFField(dbfBuffer, dbfRecordStart, fullNameField, dbf.decoder)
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

			const geometry = readPolylineGeometry(shpBuffer, shapeStart, contentBytes)

			if (!geometry) {
				if (stats) {
					stats.skippedGeometry++
				}

				continue
			}

			const startNode = readDBFField(dbfBuffer, dbfRecordStart, tnidfField, dbf.decoder)
			const endNode = readDBFField(dbfBuffer, dbfRecordStart, tnidtField, dbf.decoder)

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
