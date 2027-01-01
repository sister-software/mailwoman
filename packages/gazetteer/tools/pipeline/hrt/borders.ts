// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `borders.json` for `hrt`'s `CountryCoder` from Who's On First admin clones.
 *
 *   Each feature holds an active country or dependency polygon in `CountryISO2`.
 *   Sentinel codes such as `XX`, `XN`, `XS`, and `UN` are excluded.
 *
 *   Features sort by ascending spherical polygon area.
 *   Enclaves and microstates therefore precede their enclosing neighbors.
 */

import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import {
	createFeature,
	createFeatureCollection,
	type GeoFeature,
	type GeoFeatureCollection,
} from "@mailwoman/spatial/feature"
import { polygonAreaM2 } from "@mailwoman/spatial/geometries/ring-blob"
import { asAreaGeometry, fitAreaGeometry, type AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { parallelMap } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import { repositoryPatterns } from "#tools/pipeline/admin/polygons"
import {
	isActiveWOFRecord,
	VALID_COUNTRY_ISO2_CODES,
	WOF_COUNTRY_LEVEL_PLACETYPES,
	wofOwnCountryCode,
	wofRepoName,
	type WOFFeature,
} from "#whosonfirst"
import { openWOFRecordStoreReader, wofRecordStorePathFor } from "#whosonfirst/record-store"

/**
 * Default Douglas-Peucker simplification tolerance in degrees (about 220 m at the equator).
 */
export const DEFAULT_BORDER_TOLERANCE_DEGREES = 0.002

/**
 * Default per-feature serialized geometry ceiling before doubling the simplification tolerance.
 */
export const DEFAULT_MAX_BORDER_BYTES = 120_000

/**
 * Coarsest simplification tolerance applied to a large archipelago geometry.
 */
const MAX_BORDER_TOLERANCE_DEGREES = 0.05

/**
 * Properties stored on each `borders.json` GeoJSON feature, matching `CountryCoder::from_geojson`.
 */
export interface HRTBorderProperties {
	iso1A2: string
	country: string
	nameEn: string
	wofID: number
}

/**
 * One GeoJSON feature in the generated `borders.json`.
 */
export type HRTBorderFeature = GeoFeature<AreaGeometry, HRTBorderProperties>

/**
 * GeoJSON FeatureCollection written to `borders.json`.
 */
export type HRTBordersGeoJSON = GeoFeatureCollection<AreaGeometry, HRTBorderProperties>

/**
 * Options for {@link buildHRTBorders}.
 */
export interface BuildHRTBordersOptions {
	/**
	 * Output path for the generated `borders.json` GeoJSON file.
	 */
	out: PathBuilderLike
	/**
	 * Directory holding `whosonfirst-data-admin-*` clones.
	 *
	 * @defaultValue `wofReposPath()`
	 */
	reposDir?: PathBuilderLike
	/**
	 * Optional path to a WOF record store SQLite database indexing `reposDir`.
	 *
	 * Uses `wofRecordStorePathFor(reposDir)` when present on disk.
	 * Falls back to globbing `whosonfirst-data-admin-*` directly when absent.
	 * Pass `false` to bypass any cached record store.
	 */
	recordStore?: PathBuilderLike | false
	/**
	 * Optional lowercase country codes restricting which admin repositories are read.
	 */
	countries?: readonly string[]
	/**
	 * Douglas-Peucker simplification tolerance in degrees.
	 *
	 * @defaultValue {@linkcode DEFAULT_BORDER_TOLERANCE_DEGREES}
	 */
	tolerance?: number
	/**
	 * Maximum serialized geometry bytes per country before doubling tolerance.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_BORDER_BYTES}
	 */
	maxFeatureBytes?: number
	/**
	 * Concurrent GeoJSON file reads.
	 *
	 * @defaultValue `64`
	 */
	concurrency?: number
	onProgress?: (detail: string) => void
}

/**
 * Counts and coverage diagnostics returned by {@link buildHRTBorders}.
 */
export interface BuildHRTBordersResult {
	out: string
	features: number
	isoCodes: string[]
	/**
	 * ISO 3166-1 alpha-2 codes from `CountryISO2` that had no active polygon in the read WOF clones.
	 */
	missingISOCodes: string[]
	coarsened: number
	skippedInactive: number
	skippedInvalidCode: number
	skippedPointOnly: number
	unreadable: number
	geometryBytes: number
}

interface BorderCandidate {
	iso1A2: string
	nameEn: string
	wofID: number
	placetype: "country" | "dependency"
	areaM2: number
	geometry: AreaGeometry
	coarsened: boolean
	bytes: number
}

/**
 * Lists candidate country and dependency GeoJSON paths under `reposDir`.
 *
 * When a cached WOF record store is present, queries only `country` and `dependency` rows
 * so the build reads a few hundred files instead of walking millions of sub-country GeoJSONs.
 */
async function collectBorderGeoJSONPaths(
	reposDir: PathBuilder,
	options: Pick<BuildHRTBordersOptions, "recordStore" | "countries" | "onProgress">
): Promise<string[]> {
	const storePath =
		options.recordStore === false
			? null
			: options.recordStore
				? PathBuilder.from(options.recordStore).toString()
				: wofRecordStorePathFor(reposDir)

	if (storePath && (await pathExists(storePath))) {
		options.onProgress?.(`reading country and dependency index from ${storePath}`)

		using db = openWOFRecordStoreReader(storePath)

		const repoSet = options.countries?.length ? new Set(options.countries.map((cc) => wofRepoName("admin", cc))) : null

		const rows = db
			.prepare("SELECT repo, path FROM wof_record WHERE placetype IN ('country', 'dependency') ORDER BY id")
			.iterate() as Iterable<{ repo: string; path: string }>

		const paths: string[] = []

		for (const row of rows) {
			if (repoSet && !repoSet.has(row.repo)) continue

			if (!row.repo.startsWith("whosonfirst-data-admin-")) continue

			paths.push(reposDir(row.repo, row.path).toString())
		}

		return paths
	}

	options.onProgress?.(`scanning admin clones under ${reposDir}`)

	return Globerator.from(repositoryPatterns({ countries: options.countries, postcodes: false }), {
		cwd: reposDir,
		absolute: true,
		exclude: ["**/*-alt-*"],
		followSymlinks: true,
	}).toArray()
}

/**
 * Picks the preferred record when two active WOF files resolve to one ISO code.
 *
 * A `country` record outranks a `dependency`, and larger spherical polygon area breaks ties.
 */
function preferredCandidate(existing: BorderCandidate | undefined, incoming: BorderCandidate): BorderCandidate {
	if (!existing) return incoming

	if (existing.placetype !== incoming.placetype) {
		return incoming.placetype === "country" ? incoming : existing
	}

	if (incoming.areaM2 !== existing.areaM2) {
		return incoming.areaM2 > existing.areaM2 ? incoming : existing
	}

	return incoming.wofID < existing.wofID ? incoming : existing
}

/**
 * Generates `borders.json` for `hrt` from Who's On First country and dependency polygons.
 */
export async function buildHRTBorders(options: BuildHRTBordersOptions): Promise<BuildHRTBordersResult> {
	const reposDir = PathBuilder.from(options.reposDir ?? wofReposPath())
	const out = PathBuilder.from(options.out).toString()
	const tolerance = options.tolerance ?? DEFAULT_BORDER_TOLERANCE_DEGREES
	const maxFeatureBytes = options.maxFeatureBytes ?? DEFAULT_MAX_BORDER_BYTES
	const concurrency = options.concurrency ?? 64

	const candidatePaths = await collectBorderGeoJSONPaths(reposDir, options)
	options.onProgress?.(`loading ${candidatePaths.length} candidate WOF GeoJSON files`)

	const byISO = new Map<string, BorderCandidate>()
	let skippedInactive = 0
	let skippedInvalidCode = 0
	let skippedPointOnly = 0
	let unreadable = 0

	const reads = parallelMap(
		candidatePaths,
		async (filePath) => {
			try {
				return { filePath, text: await readLocalTextFile(filePath) }
			} catch {
				return { filePath, text: null }
			}
		},
		{ concurrency }
	)

	for await (const { text } of reads) {
		if (text === null) {
			unreadable++

			continue
		}

		let feature: WOFFeature

		try {
			feature = parseJSONStrict<WOFFeature>(text)
		} catch {
			unreadable++

			continue
		}

		const properties = feature.properties

		if (!properties) {
			unreadable++

			continue
		}

		const placetype = String(properties["wof:placetype"] ?? "")

		if (!WOF_COUNTRY_LEVEL_PLACETYPES.has(placetype)) continue

		if (!isActiveWOFRecord(properties)) {
			skippedInactive++

			continue
		}

		const typedPlacetype = placetype as "country" | "dependency"
		const iso1A2 = wofOwnCountryCode(properties, { placetype: typedPlacetype, validISO2Only: true })

		if (!iso1A2) {
			skippedInvalidCode++

			continue
		}

		const rawArea = asAreaGeometry(feature.geometry)

		if (!rawArea) {
			skippedPointOnly++

			continue
		}

		const areaM2 = polygonAreaM2(rawArea)

		const fitted = fitAreaGeometry(rawArea, {
			tolerance,
			maxTolerance: MAX_BORDER_TOLERANCE_DEGREES,
			maxBytes: maxFeatureBytes,
		})

		const wofID = Number(properties["wof:id"] ?? feature.id)
		const nameEn = String(properties["wof:name"] ?? iso1A2)

		const candidate: BorderCandidate = {
			iso1A2,
			nameEn,
			wofID,
			placetype: typedPlacetype,
			areaM2,
			geometry: fitted.geometry,
			coarsened: fitted.coarsened,
			bytes: fitted.bytes,
		}

		byISO.set(iso1A2, preferredCandidate(byISO.get(iso1A2), candidate))
	}

	const ordered = [...byISO.values()].toSorted((a, b) => a.areaM2 - b.areaM2 || a.iso1A2.localeCompare(b.iso1A2))

	const collection: HRTBordersGeoJSON = createFeatureCollection(
		ordered.map((entry) =>
			createFeature(entry.geometry, {
				iso1A2: entry.iso1A2,
				country: entry.iso1A2,
				nameEn: entry.nameEn,
				wofID: entry.wofID,
			})
		)
	)

	await writeLocalJSONFileAtomically(collection, out)

	const isoCodes = ordered.map((entry) => entry.iso1A2).toSorted()
	const emittedSet = new Set(isoCodes)

	const targetISO = options.countries?.length
		? options.countries.map((cc) => cc.toUpperCase()).filter((cc) => VALID_COUNTRY_ISO2_CODES.has(cc))
		: [...VALID_COUNTRY_ISO2_CODES]

	const missingISOCodes = targetISO.filter((code) => !emittedSet.has(code)).toSorted()
	const coarsened = ordered.filter((entry) => entry.coarsened).length
	const geometryBytes = ordered.reduce((sum, entry) => sum + entry.bytes, 0)

	return {
		out,
		features: ordered.length,
		isoCodes,
		missingISOCodes,
		coarsened,
		skippedInactive,
		skippedInvalidCode,
		skippedPointOnly,
		unreadable,
		geometryBytes,
	}
}
