// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build the postcode → containing-locality candidate table offline: for every
 *   postcode, point-in-polygon its centroid against the WOF locality polygons
 *   and record the containing locality plus a few of the closest others for the
 *   abutting-postcode candidate set, with WOF alt-name aliases.
 *
 *   The resolver consumes this at resolve time: postcode → candidate localities →
 *   soft-score by postcode proximity and name match → pick.
 *   It supplies the coordinate candidate that a name match by itself cannot generate
 *   when a small town isn't well indexed.
 *
 *   Locality polygons come from the whosonfirst-data-admin-<cc> GeoJSON repos
 *   and postcode centroids from our own custom-built postalcode-intl.db.
 *
 *   Usage: node scripts/build-postcode-locality.ts --country DE\
 *   --admin-repo $MAILWOMAN_CACHE_ROOT/sources/wof-repos/whosonfirst-data-admin-de\
 *   --postcode-db $MAILWOMAN_DATA_ROOT/db/wof/postalcode-intl.db\
 *   --output $MAILWOMAN_DATA_ROOT/db/wof/postcode-locality-de.db\
 *   --radius-km 10 --max-candidates 4
 *
 *   Point-in-polygon reuses the canonical even-odd ray cast `geometryContains` from
 *   `@mailwoman/spatial`, byte-identical to the Python `in_geom`/`ray_in_ring`.
 *   Haversine is ported inline (asin form) to match the Python exactly.
 *
 *   The output is written directly to `--output` because this builder is accumulative:
 *   `create table if not exists` plus `delete from … where country=?` lets one shared DB be filled DE,
 *   FR, … in successive `--country` runs, where a temp-build would wipe prior countries' rows.
 */

import { pyRound } from "@mailwoman/core/math/numeric"
import { LayerTier } from "@mailwoman/license/publication"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { tryParsingJSON, stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoDate, isoSecondsUTC } from "@mailwoman/sdk/values/time"
import type { ParsedGeometry } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { geometryContains } from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import {
	createPostcodeLocalityIndex,
	createPostcodeLocalityMetaTable,
	createPostcodeLocalityTable,
	POSTCODE_LOCALITY_INSERT_SQL,
	type PostcodeLocalityDatabase,
} from "#locality-postcode-schema"
import { finalizeSealedBuild } from "#tools/pipeline/database/database-lifecycle"
import { buildSHA, contributingLayerManifest, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import { writeMetaRows } from "#tools/pipeline/postcode/geonames/tail"

/**
 * The grant the finalized table records in its `license` meta row.
 */
const POSTCODE_LOCALITY_LICENSE = "CC-BY 4.0 (Who's On First) — attribution required on redistribution"

/**
 * The only unprefixed alias key.
 *
 * `aliasesFor` reads the `name:` and `label:` prefixes separately.
 */
const ALT_NAME_KEYS = new Set(["wof:label"])

/**
 * WOF alt-name aliases minus the canonical name.
 */
function aliasesFor(props: Record<string, unknown>, canonical: string): string[] {
	const out = new Set<string>()

	for (const [k, v] of Object.entries(props)) {
		const isNameLabel = k.startsWith("name:") || k.startsWith("label:")

		if ((isNameLabel || ALT_NAME_KEYS.has(k)) && typeof v === "string") {
			out.add(v)
		} else if (isNameLabel && Array.isArray(v)) {
			for (const x of v)
				if (typeof x === "string") {
					out.add(x)
				}
		}
	}

	out.delete(canonical)

	return [...out].toSorted()
}

/**
 * Python `defaultdict(list)` semantics.
 */
function pushTo<V>(m: Map<string, V[]>, k: string, v: V): void {
	const a = m.get(k)

	if (a) {
		a.push(v)
	} else {
		m.set(k, [v])
	}
}

/**
 * A fixed-cell proximity grid buckets entries by cell.
 *
 * It gathers neighbors from the 3×3 block around a query coordinate.
 * It filters by great-circle radius, then orders results by a caller-owned tie-break.
 *
 * The cell keying is part of each builder's output interface.
 * One builder uses `pyRound` at 0.1°.
 *
 * The other uses `Math.round` at 0.5°.
 * Each builder passes its keying function to the constructor.
 * A builder's keying must not be aligned with a sibling's.
 */
export class ProximityGrid<Entry> {
	readonly #cells = new Map<string, Entry[]>()
	readonly #cellOf: (longitude: number, latitude: number) => readonly [number, number]
	readonly #positionOf: (entry: Entry) => readonly [number, number]
	readonly #compare: (left: Entry, right: Entry) => number

	constructor(options: {
		cellOf: (longitude: number, latitude: number) => readonly [number, number]
		/**
		 * `[latitude, longitude]` of one entry.
		 */
		positionOf: (entry: Entry) => readonly [number, number]
		/**
		 * Tie-break beyond ascending distance.
		 */
		compare: (left: Entry, right: Entry) => number
	}) {
		this.#cellOf = options.cellOf
		this.#positionOf = options.positionOf
		this.#compare = options.compare
	}

	add(entry: Entry): void {
		const [latitude, longitude] = this.#positionOf(entry)
		const [cx, cy] = this.#cellOf(longitude, latitude)
		pushTo(this.#cells, `${cx}|${cy}`, entry)
	}

	/**
	 * Entries within `radiusKM` of the coordinate, nearest-first.
	 */
	nearby(latitude: number, longitude: number, radiusKM: number): Array<{ d: number; entry: Entry }> {
		const [cx, cy] = this.#cellOf(longitude, latitude)
		const out: Array<{ d: number; entry: Entry }> = []

		for (const dx of [-1, 0, 1]) {
			for (const dy of [-1, 0, 1]) {
				for (const entry of this.#cells.get(`${cx + dx}|${cy + dy}`) ?? []) {
					const [entryLat, entryLon] = this.#positionOf(entry)
					const d = haversine(latitude, longitude, entryLat, entryLon)

					if (d <= radiusKM) {
						out.push({ d, entry })
					}
				}
			}
		}

		out.sort((a, b) => a.d - b.d || this.#compare(a.entry, b.entry))

		return out
	}
}

interface Locality {
	id: number
	name: string
	aliases: string[]
	clat: number
	clon: number
	bbox: [number, number, number, number]
	geom: ParsedGeometry
}

export interface PostcodeLocalityBaseOptions {
	country?: string
	adminRepo?: string
	postcodeDB?: string
	output: string
	radiusKM: number
	maxCandidates: number
	finalize: boolean
}

/**
 * Freeze the accumulated table into a self-contained, read-only, distributable sqlite
 * asset (the same shape as our other WOF tables) with a provenance/license `meta` table,
 * query-planner stats plus an integrity check.
 *
 * It uses rollback (non-WAL) journal mode to avoid a sidecar.
 * The final step vacuums the database to compact it.
 */
export async function finalizePostcodeLocality(output: string): Promise<void> {
	const now = new Date()

	// Ordered by country for stable meta output.
	const summary = new Map<string, { rows: number; containing: number }>()

	let countriesJson: string

	{
		using db = new DatabaseClient<PostcodeLocalityDatabase>(output)

		const counts = db
			.prepare(
				"SELECT country AS country, COUNT(*) AS n, SUM(is_containing) AS con FROM postcode_locality GROUP BY country ORDER BY country"
			)
			.all() as Array<{ country: string; n: number; con: number | null }>

		for (const c of counts) {
			summary.set(c.country, { rows: Number(c.n), containing: Number(c.con || 0) })
		}

		// `countries` meta value: Python `json.dumps(summary, sort_keys=True)` → sorted keys,
		// inner keys alphabetical (containing < rows), separators ", " / ": ".
		countriesJson =
			"{" +
			[...summary.keys()]
				.toSorted()
				.map((c) => {
					const s = summary.get(c)!

					return `${stringifyJSON(c)}: {"containing": ${s.containing}, "rows": ${s.rows}}`
				})
				.join(", ") +
			"}"

		await createPostcodeLocalityMetaTable(db, { ifNotExists: true })

		const meta: Array<[string, string]> = [
			["name", "mailwoman-postcode-locality"],
			["description", "postcode → containing + nearby WOF locality candidates (coordinate-first resolution)"],
			["schema_version", "1"],
			["built_at", isoSecondsUTC(now)],
			[
				"source",
				"Who's On First (whosonfirst.org) — admin locality polygons + postalcode centroids; built from source GeoJSON, not a prebuilt dump",
			],
			["license", POSTCODE_LOCALITY_LICENSE],
			["attribution", "Contains data from Who's On First, © Who's On First contributors, CC-BY 4.0"],
			[
				"method",
				"point-in-polygon of each postcode centroid against WOF locality polygons (+ a ~10km nearby candidate set with alt-name aliases)",
			],
			["countries", countriesJson],
		]

		writeMetaRows(db, meta)

		// The table accumulates across country runs, so a later finalize replaces the manifest
		// an earlier one stamped rather than failing on the table it left behind.
		db.exec("DROP TABLE IF EXISTS layer_manifest")
	}

	// The layer interface's manifest, beside the `meta` record and stating the same terms.
	await stampLayerManifest(
		output,
		contributingLayerManifest({
			name: "postcode-locality",
			version: isoDate(now),
			// The recorded grant requires attribution and has no share-alike term, so the artifact is published.
			tier: LayerTier.Shipped,
			license: POSTCODE_LOCALITY_LICENSE,
			attribution: "Contains data from Who's On First, © Who's On First contributors, CC-BY 4.0",
			source: "Who's On First admin locality polygons and postalcode centroids",
			sourceVintage: countriesJson,
			buildCmd: "mailwoman gazetteer build postcode locality --recipe base --finalize",
			buildSHA: buildSHA(repoRootPath()),
			createdAt: now.toISOString(),
			spineKeys: { wofID: "locality_id" },
		})
	)

	{
		using db = new DatabaseClient<PostcodeLocalityDatabase>(output)

		finalizeSealedBuild(db, output)
	}

	// Python prints the dict repr (insertion order rows→containing, single quotes).
	const summaryRepr =
		"{" +
		[...summary.entries()].map(([c, s]) => `'${c}': {'rows': ${s.rows}, 'containing': ${s.containing}}`).join(", ") +
		"}"

	console.log(`finalized ${output}: integrity=ok, countries=${summaryRepr}`)
}

/**
 * Python's recursive `glob` over `data`.
 */
async function geojsonFiles(dir: PathBuilderLike): Promise<string[]> {
	if (!(await pathExists(dir))) {
		throw new Error(`buildPostcodeLocalityBase: the admin repository has no data directory at ${dir}`)
	}

	return Globerator.files("geojson", { cwd: dir, absolute: true }).toArray()
}

export async function buildPostcodeLocalityBase(args: PostcodeLocalityBaseOptions): Promise<void> {
	const { country, adminRepo, postcodeDB, output, radiusKM, maxCandidates } = args

	console.log(`loading ${country} locality polygons from source GeoJSON…`)

	const locs: Locality[] = []
	let unreadable = 0

	for (const fp of await geojsonFiles(PathBuilder.from(adminRepo!)("data"))) {
		try {
			const g = tryParsingJSON<{ properties?: Record<string, unknown>; geometry?: ParsedGeometry }>(
				await readLocalTextFile(fp)
			)

			if (!g) continue
			const p: Record<string, unknown> = g.properties ?? {}

			if (p["wof:placetype"] !== "locality" || (p["mz:is_current"] ?? 1) === 0) continue
			const geom = g.geometry

			if (!geom || (geom.type !== "Polygon" && geom.type !== "MultiPolygon")) continue
			const xs: number[] = []
			const ys: number[] = []

			const walk = (c: unknown): void => {
				if (typeof (c as unknown[])[0] === "number") {
					const pos = c as number[]
					xs.push(pos[0]!)
					ys.push(pos[1]!)
				} else {
					for (const cc of c as unknown[]) {
						walk(cc)
					}
				}
			}

			walk((geom as { coordinates: unknown }).coordinates)
			const name = (p["wof:name"] as string) ?? ""
			const lblLat = p["lbl:latitude"]
			const lblLon = p["lbl:longitude"]
			const clat = typeof lblLat === "number" ? lblLat : (Math.min(...ys) + Math.max(...ys)) / 2
			const clon = typeof lblLon === "number" ? lblLon : (Math.min(...xs) + Math.max(...xs)) / 2

			locs.push({
				id: Number(p["wof:id"]),
				name,
				aliases: aliasesFor(p, name),
				clat,
				clon,
				bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
				geom,
			})
		} catch {
			unreadable++
		}
	}

	console.log(`  ${locs.length} localities; ${unreadable} unreadable files skipped`)

	// Two 0.1°-cell (~11km) grid indexes.
	// `grid` keys by centroid and drives the radius candidate set.
	// `bgrid` registers a locality in every cell its bounding box overlaps and drives the
	// containing-PIP check, so that check reads only the localities whose bbox could cover the point.
	const grid = new ProximityGrid<number>({
		cellOf: (lon, lat) => [pyRound(lon * 10), pyRound(lat * 10)],
		positionOf: (idx) => [locs[idx]!.clat, locs[idx]!.clon],
		compare: (a, b) => a - b,
	})

	const bgrid = new Map<string, number[]>()

	for (let idx = 0; idx < locs.length; idx++) {
		const l = locs[idx]!
		grid.add(idx)
		const [minx, miny, maxx, maxy] = l.bbox

		for (let cx = Math.floor(minx * 10); cx <= Math.floor(maxx * 10); cx++) {
			for (let cy = Math.floor(miny * 10); cy <= Math.floor(maxy * 10); cy++) {
				pushTo(bgrid, `${cx}|${cy}`, idx)
			}
		}
	}

	using con = new DatabaseClient<PostcodeLocalityDatabase>(postcodeDB!)

	const postcodes = con
		.prepare("SELECT name, latitude, longitude FROM spr WHERE country=? AND placetype='postalcode' AND is_current!=0")
		.all(country!) as Array<{ name: string; latitude: number | null; longitude: number | null }>

	console.log(`  ${postcodes.length} ${country} postcode centroids`)

	let nContained = 0
	let rows = 0

	{
		using db = new DatabaseClient<PostcodeLocalityDatabase>(output)
		// Accumulate per country into one shared DB (the resolver attaches a single
		// postcode_locality database and country-filters at query time).
		// Create-if-not-exists + delete-this-country makes each --country run idempotent,
		// so `--output postcode-locality-intl.db` can be filled DE, FR, … in turn.

		await createPostcodeLocalityTable(db, { ifNotExists: true })

		db.prepare("DELETE FROM postcode_locality WHERE country = ?").run(country!)

		const insert = db.prepare(POSTCODE_LOCALITY_INSERT_SQL)
		db.exec("BEGIN")

		for (const pcRow of postcodes) {
			const pc = pcRow.name
			const plat = pcRow.latitude
			const plon = pcRow.longitude

			if (plat == null || plon == null) continue

			let containingIdx: number | null = null

			for (const idx of bgrid.get(`${Math.floor(plon * 10)}|${Math.floor(plat * 10)}`) ?? []) {
				const l = locs[idx]!
				const [minx, miny, maxx, maxy] = l.bbox

				if (
					minx <= plon &&
					plon <= maxx &&
					miny <= plat &&
					plat <= maxy &&
					geometryContains(l.geom, plon, plat) === true
				) {
					containingIdx = idx

					break
				}
			}

			const cand = grid.nearby(plat, plon, radiusKM).map(({ d, entry }) => ({ d, idx: entry }))

			const chosen: Array<{ d: number; idx: number; isc: number }> = []

			if (containingIdx !== null) {
				chosen.push({ d: 0, idx: containingIdx, isc: 1 })

				nContained++
			}

			for (const { d, idx } of cand) {
				if (idx === containingIdx) continue

				if (chosen.filter((c) => c.isc === 0).length >= maxCandidates) break
				chosen.push({ d, idx, isc: 0 })
			}

			for (const { d, idx, isc } of chosen) {
				const l = locs[idx]!
				insert.run(pc, country!, l.id, l.name, l.aliases.join("|"), pyRound(d, 3), isc)

				rows++
			}
		}

		db.exec("COMMIT")

		await createPostcodeLocalityIndex(db, { ifNotExists: true })
	}

	console.log(
		`  wrote ${rows} rows (${nContained}/${postcodes.length} postcodes have a containing locality) → ${output}`
	)

	// The sealed-artifact invariant: a built DB is a read-only asset from the moment it exists.
	await sealDatabase(output)
}
