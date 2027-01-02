// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `wof-polygons.db` from the Who's On First clones: one simplified
 *   boundary for each place `candidate.db` holds.
 *
 *   Walks the clones the way the admin ingest does, and drops a superseded
 *   or deprecated record the same way.
 */

import {
	createLayerManifestTable,
	LayerFreshnessPolicy,
	readLayerManifest,
	writeLayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { md5File } from "@mailwoman/platform-node/crypto/hash"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { createPolygonsTable, type PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { isoDate } from "@mailwoman/sdk/values/time"
import { asAreaGeometry, fitAreaGeometry, type AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { parallelMap } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import { WOF_COUNTRY_LEVEL_PLACETYPES, wofOwnCountryCode, type WOFFeature } from "#whosonfirst"
import { isEDTFDate } from "#whosonfirst/edtf"

export interface BuildPolygonsOptions {
	/**
	 * The directory that holds the `whosonfirst-data-*` clones.
	 *
	 * @defaultValue `$MAILWOMAN_CACHE_ROOT/sources/wof-repos`
	 */
	reposDir?: PathBuilderLike
	/**
	 * The gazetteer whose ids decide which records are kept.
	 *
	 * @defaultValue `<data-root>/db/wof/candidate.db`
	 */
	candidatePath?: PathBuilderLike
	/**
	 * The admin database whose concordances link a merged place to its Wikidata id.
	 *
	 * @defaultValue `<data-root>/db/wof/admin-global-priority.db`
	 */
	adminPath?: PathBuilderLike
	out?: PathBuilderLike
	/**
	 * Lower-case country codes to read, or every country when absent.
	 */
	countries?: readonly string[]
	/**
	 * The Douglas-Peucker tolerance in degrees.
	 */
	tolerance?: number
	/**
	 * Reads each country's postcode repository as well as its admin repository.
	 */
	postcodes?: boolean
	concurrency?: number
	onProgress?: (counts: PolygonBuildCounts) => void
}

/**
 * What a build read, with each refused record counted under its reason.
 */
export interface PolygonBuildCounts {
	read: number
	kept: number
	/**
	 * Rows written for a merged place through the Wikidata id it shares with a record.
	 */
	linkedByWikidata: number
	/**
	 * Rows written for a merged country through its country code, for the merged
	 * rows that hold no Wikidata id.
	 */
	linkedByCountryCode: number
	/**
	 * Boundaries simplified past the build's tolerance to fit {@linkcode MAX_GEOMETRY_BYTES}.
	 */
	coarsened: number
	superseded: number
	deprecated: number
	notInGazetteer: number
	pointOnly: number
	unreadable: number
	geometryBytes: number
	inputGeometryBytes: number
	/**
	 * Written polygon counts grouped by WOF placetype.
	 */
	perPlacetype: Record<string, number>
}

type PolygonLayerDatabase = PolygonDatabase & layerschemadatabase

/**
 * Advisory freshness check result for a `wof-polygons.db` sidecar against an admin DB.
 */
export interface PolygonSidecarFreshness {
	artifact: string
	present: boolean
	manifestPresent: boolean
	builtAt: string | null
	staleReason: string | null
	rebuildCommand: string
}

/**
 * The Douglas-Peucker tolerance a boundary is simplified to, in degrees: about 110 m of latitude.
 */
export const DEFAULT_TOLERANCE_DEGREES = 0.001

/**
 * The largest boundary a browser reads and draws for one place.
 */
const MAX_GEOMETRY_BYTES = 200_000

/**
 * The coarsest tolerance a boundary reaches, so an archipelago whose rings
 * cannot shrink further stops the search.
 */
const MAX_TOLERANCE_DEGREES = 0.5

/**
 * Serializes a boundary at the build's tolerance, doubling the tolerance
 * while the result exceeds the size limit.
 */
export function fitGeometry(area: AreaGeometry, tolerance: number): { geom: string; coarsened: boolean } {
	const fitted = fitAreaGeometry(area, {
		tolerance,
		maxTolerance: MAX_TOLERANCE_DEGREES,
		maxBytes: MAX_GEOMETRY_BYTES,
	})

	return { geom: fitted.json, coarsened: fitted.coarsened }
}

/**
 * Reads the ids a gazetteer holds, so a record no search can return costs no row.
 */
function readGazetteerIDs(candidatePath: PathBuilderLike): Set<number> {
	using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })
	const ids = new Set<number>()

	for (const row of db.prepare("SELECT DISTINCT spr_id FROM candidate").iterate() as Iterable<{ spr_id: number }>) {
		ids.add(Number(row.spr_id))
	}

	return ids
}

/**
 * Reads the gazetteer places each Wikidata id reaches.
 *
 * Half the gazetteer's places come from the Overture and GeoNames merges under ids no
 * Who's On First record holds, and their spellings differ from a record's.
 * The Wikidata id joins them to a record's boundary.
 */
function readWikidataLinks(adminPath: PathBuilderLike, gazetteerIDs: ReadonlySet<number>): Map<string, number[]> {
	using db = new DatabaseClient<WOFDatabase>(adminPath, { readOnly: true })
	const links = new Map<string, number[]>()
	const rows = db.prepare("SELECT id, other_id FROM concordances WHERE other_source = 'wd:id'").iterate()

	for (const { id, other_id: wikidata } of rows as Iterable<{ id: number; other_id: string }>) {
		if (!gazetteerIDs.has(Number(id))) continue

		const places = links.get(String(wikidata))

		if (places) {
			places.push(Number(id))
		} else {
			links.set(String(wikidata), [Number(id)])
		}
	}

	return links
}

/**
 * Reads the gazetteer's country places under each upper-case country code.
 *
 * A merged country row can hold no concordance at all, and a country code identifies one country.
 */
function readCountryPlaces(candidatePath: PathBuilderLike): Map<string, number[]> {
	using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })
	const places = new Map<string, number[]>()

	const rows = db
		.prepare(
			`SELECT DISTINCT c.spr_id AS id, k.code AS code FROM candidate c
			 JOIN placetype_codes t ON t.id = c.placetype_id
			 JOIN country_codes k ON k.id = c.country_id
			 WHERE t.placetype = 'country'`
		)
		.iterate()

	for (const { id, code } of rows as Iterable<{ id: number; code: string }>) {
		const held = places.get(code)

		if (held) {
			held.push(Number(id))
		} else {
			places.set(code, [Number(id)])
		}
	}

	return places
}

/**
 * Lists the clones to read as glob patterns under the repositories directory.
 */
export function repositoryPatterns({
	countries,
	postcodes,
}: Pick<BuildPolygonsOptions, "countries" | "postcodes">): string[] {
	const themes = postcodes ? ["admin", "postalcode"] : ["admin"]

	return themes.flatMap((theme) =>
		(countries ?? ["*"]).map((country) => `whosonfirst-data-${theme}-${country}/data/**/*.geojson`)
	)
}

/**
 * Builds the sealed polygon database and reports what it read.
 */
export async function buildPolygonsDatabase(
	options: BuildPolygonsOptions = {}
): Promise<{ out: string; counts: PolygonBuildCounts }> {
	const out = String(PathBuilder.from(options.out ?? wofDatabasePath("wof-polygons.db")))
	const reposDir = options.reposDir ?? wofReposPath
	const tolerance = options.tolerance ?? DEFAULT_TOLERANCE_DEGREES
	const candidatePath = options.candidatePath ?? wofDatabasePath("candidate.db")
	const adminPath = options.adminPath ?? wofDatabasePath("admin-global-priority.db")
	const gazetteerIDs = readGazetteerIDs(candidatePath)
	const countryPlaces = readCountryPlaces(candidatePath)
	const wikidataLinks = readWikidataLinks(adminPath, gazetteerIDs)
	const [adminMD5, candidateMD5] = await Promise.all([md5File(adminPath), md5File(candidatePath)])

	const counts: PolygonBuildCounts = {
		read: 0,
		kept: 0,
		linkedByWikidata: 0,
		linkedByCountryCode: 0,
		coarsened: 0,
		superseded: 0,
		deprecated: 0,
		notInGazetteer: 0,
		pointOnly: 0,
		unreadable: 0,
		geometryBytes: 0,
		inputGeometryBytes: 0,
		perPlacetype: {},
	}

	const paths = Globerator.from(repositoryPatterns(options), {
		cwd: reposDir,
		absolute: true,
		exclude: ["**/*-alt-*"],
		// A clone can be a symbolic link into the repositories directory, as the US admin clone is.
		// A place reached twice replaces its own row.
		followSymlinks: true,
	})

	return buildSealedArtifact<PolygonLayerDatabase, PolygonBuildCounts, { out: string; counts: PolygonBuildCounts }>({
		out,
		createTables: async (db) => {
			await createPolygonsTable(db)
			await createLayerManifestTable(db)
		},
		ingest: async (db) => {
			const insert = db.prepare("INSERT OR REPLACE INTO polygons (id, geom) VALUES (?, ?)")
			// A place's own record outranks a boundary reached through a shared Wikidata id.
			const insertLinked = db.prepare("INSERT OR IGNORE INTO polygons (id, geom) VALUES (?, ?)")
			const reads = parallelMap(paths, (path) => readLocalTextFile(path), { concurrency: options.concurrency ?? 64 })

			db.exec("BEGIN")

			for await (const text of reads) {
				counts.read++

				if (counts.read % 100_000 === 0) {
					db.exec("COMMIT")
					db.exec("BEGIN")
					options.onProgress?.(counts)
				}

				let feature: WOFFeature

				try {
					feature = parseJSONStrict<WOFFeature>(text)
				} catch {
					counts.unreadable++

					continue
				}

				const properties = feature.properties
				const id = Number(properties?.["wof:id"] ?? feature.id)
				const wikidata = properties?.["wof:concordances"]?.["wd:id"]
				const linked = (wikidata ? wikidataLinks.get(String(wikidata)) : null)?.filter((place) => place !== id) ?? []

				// A dependency states its parent in `wof:country` and its own code in
				// `iso:country`: Puerto Rico holds US and PR.
				const placetype = String(properties?.["wof:placetype"] ?? "")
				const ownCode = wofOwnCountryCode(properties, { placetype })

				const sameCountry =
					WOF_COUNTRY_LEVEL_PLACETYPES.has(placetype) && ownCode
						? (countryPlaces.get(ownCode)?.filter((place) => place !== id) ?? [])
						: []

				const held = gazetteerIDs.has(id)

				if (properties?.["wof:superseded_by"]?.length) {
					counts.superseded++
				} else if (isEDTFDate(properties?.["edtf:deprecated"])) {
					counts.deprecated++
				} else if (!held && !linked.length && !sameCountry.length) {
					counts.notInGazetteer++
				} else {
					const area = asAreaGeometry(feature.geometry)

					if (!area) {
						counts.pointOnly++

						continue
					}

					const { geom, coarsened } = fitGeometry(area, tolerance)

					counts.coarsened += Number(coarsened)

					let written = 0

					if (held) {
						insert.run(id, geom)

						counts.kept++

						written++
					}

					for (const place of linked) {
						const added = Number(insertLinked.run(place, geom).changes)

						counts.linkedByWikidata += added
						written += added
					}

					for (const place of sameCountry) {
						const added = Number(insertLinked.run(place, geom).changes)

						counts.linkedByCountryCode += added
						written += added
					}

					if (written > 0 && placetype) {
						counts.perPlacetype[placetype] = (counts.perPlacetype[placetype] ?? 0) + written
					}

					counts.geometryBytes += geom.length
					counts.inputGeometryBytes += text.length
				}
			}

			db.exec("COMMIT")

			return counts
		},
		finish: async (db, streamed) => {
			const today = isoDate(new Date())

			await writeLayerManifest(db, {
				name: "wof-polygons",
				version: today,
				schemaVersion: 1,
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: "Who's On First contributors",
				source: "whosonfirst-data-admin",
				sourceVintage: today,
				buildCmd: `mailwoman gazetteer build polygons --tolerance ${tolerance}`,
				buildSHA: adminMD5,
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				spineKeys: { wofID: "polygons.id" },
				createdAt: new Date().toISOString(),
				sourceRecords: streamed.perPlacetype,
				transformations: [`admin_md5:${adminMD5}`, `candidate_md5:${candidateMD5}`, `tolerance_deg:${tolerance}`],
			})

			return { out, counts: streamed }
		},
	})
}

/**
 * Checks whether a `wof-polygons.db` sidecar matches `adminDBPath` by comparing its
 * stamped `admin_md5` in `layer_manifest` against the live admin database MD5.
 *
 * @public
 */
export async function checkPolygonSidecarFreshness(
	adminDBPath: PathBuilderLike,
	polygonDBPath: PathBuilderLike = wofDatabasePath("wof-polygons.db")
): Promise<PolygonSidecarFreshness> {
	const artifact = String(PathBuilder.from(polygonDBPath))
	const rebuildCommand = "mailwoman gazetteer build polygons"

	if (!(await pathExists(polygonDBPath))) {
		return {
			artifact,
			present: false,
			manifestPresent: false,
			builtAt: null,
			staleReason: null,
			rebuildCommand,
		}
	}

	using db = new DatabaseClient<layerschemadatabase>(polygonDBPath, { readOnly: true })

	if (!tableExists(db, "layer_manifest")) {
		return {
			artifact,
			present: true,
			manifestPresent: false,
			builtAt: null,
			staleReason: "missing layer_manifest (legacy polygon sidecar predates provenance stamping)",
			rebuildCommand,
		}
	}

	const manifest = await readLayerManifest(db)

	const stampedEntry = manifest?.transformations?.find((item) => item.startsWith("admin_md5:")) ?? null
	const stampedAdminMD5 = stampedEntry ? stampedEntry.slice("admin_md5:".length) : (manifest?.buildSHA ?? null)
	const liveAdminMD5 = await md5File(adminDBPath)

	if (!manifest || !stampedAdminMD5) {
		return {
			artifact,
			present: true,
			manifestPresent: Boolean(manifest),
			builtAt: manifest?.createdAt ?? null,
			staleReason: "layer_manifest omits admin_md5",
			rebuildCommand,
		}
	}

	return {
		artifact,
		present: true,
		manifestPresent: true,
		builtAt: manifest.createdAt,
		staleReason:
			stampedAdminMD5 === liveAdminMD5
				? null
				: `adminMD5 ${stampedAdminMD5.slice(0, 12)} differs from live admin ${liveAdminMD5.slice(0, 12)}`,
		rebuildCommand,
	}
}
