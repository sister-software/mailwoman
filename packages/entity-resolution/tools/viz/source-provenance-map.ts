// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Sample `address_point.source` rows from a state database and render them by source in MapLibre.
 *
 *   The output requires an http origin because the tile server doesn't serve `file:` origins.
 */

import { isPresent } from "@mailwoman/core/values/objects"
import { dataRootPath, tempRootPath } from "@mailwoman/platform-node/data-root"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { readLatestAddressLayerManifest } from "@mailwoman/resolver-wof-sqlite/address/keys/layout"
import type { AddressDetailDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import type { GeoFeature, GeoFeatureCollection, PointLiteral } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { basename, dirname, resolvePath } from "path-ts"

import { type MapFeatureData, toMapHTML } from "#index"

/**
 * Options for {@linkcode sourceProvenanceMap}.
 */
export interface SourceProvenanceMapOptions {
	/**
	 * State (lowercase postal).
	 *
	 * @defaultValue `"ny"`
	 */
	state?: string
	/**
	 * Address-point DB path.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT/db/address-points/address-points-us-<state>.db`
	 */
	db?: string
	/**
	 * Output html path.
	 *
	 * @defaultValue `/tmp/source-provenance.html`
	 */
	outHTML?: string
	/**
	 * Keep ~1/N of NAD points.
	 *
	 * @defaultValue `700`
	 */
	nadMod?: number
	/**
	 * Keep ~1/N of OpenAddresses points.
	 *
	 * @defaultValue `120`
	 */
	oaMod?: number
	/**
	 * Per-source marker cap.
	 *
	 * @defaultValue `7000`
	 */
	cap?: number
}

// Collapse the raw `source` string into a human, mappable category.
// The address-point DB stores e.g. "overture:NAD" or "overture:OpenAddresses/NY/NYC Open Data".
// The suffix gives the real upstream publisher.
// Color features by that value (the "overture:" prefix names only the theme it arrived in).
function categorize(source: string): { bucket: string; publisher: string } {
	if (source === "overture:NAD") return { bucket: "National Address Database", publisher: "NAD (federal)" }

	if (source.startsWith("overture:OpenAddresses")) {
		const publisher = source.split("/").at(-1) || "OpenAddresses"

		return { bucket: "OpenAddresses", publisher: `OpenAddresses · ${publisher}` }
	}

	return { bucket: source, publisher: source }
}

// Must stay a type alias. Rows come back from the driver as `Record<string, SQLOutputValue>[]` and
// are asserted to `Row[]`; an object type alias includes an implicit index signature that makes that
// assertion legal, an interface doesn't.
// oxlint-disable-next-line typescript/consistent-type-definitions -- needs the implicit index signature
type Row = { lat: number; lon: number; source: string; number: string | null; street_raw: string | null }

/**
 * Render the per-state address-point provenance map — see the module doc.
 */
export async function sourceProvenanceMap(
	options: SourceProvenanceMapOptions = {},
	report?: (line: string) => void
): Promise<{ outHTML: string; points: number }> {
	const STATE = (options.state || "ny").toLowerCase()
	const layerRoot = dataRootPath("db")
	let detailPath = options.db ? resolvePath(options.db) : null

	if (!detailPath) {
		const manifest = await readLatestAddressLayerManifest(layerRoot, "US")
		const region = manifest?.regions.find((entry) => entry.subdivision === `US-${STATE.toUpperCase()}`)

		if (!region) {
			throw new Error(`No keyed US-${STATE.toUpperCase()} address layer found under ${layerRoot}`)
		}

		detailPath = resolvePath(layerRoot, region.detail.path)
	} else if (basename(detailPath) === "lookup.db") {
		detailPath = resolvePath(dirname(detailPath), "detail.db")
	}

	const lookupPath = resolvePath(dirname(detailPath), "lookup.db")
	const OUT = options.outHTML || tempRootPath("source-provenance.html")
	const NAD_MOD = options.nadMod ?? 700 // keep ~1/700 of NAD points
	const OA_MOD = options.oaMod ?? 120 // keep ~1/120 of OpenAddresses points
	const CAP = options.cap ?? 7000 // per-source marker cap

	using db = new DatabaseClient<AddressDetailDatabase>(detailPath, { readOnly: true })

	db.exec(`ATTACH DATABASE '${lookupPath.replaceAll("'", "''")}' AS lookup_db`)

	// Two stratified samples so the smaller source (OpenAddresses, ~1/6 of NY) stays visible
	// next to NAD. abs(random()) % mod == 0 keeps a spatially-uniform ~1/mod fraction.
	// Limit caps the marker count.
	const sample = (where: string, mod: number): Row[] =>
		db
			.prepare(
				`SELECT a.lat, a.lon, s.name AS source, a.number, a.street_raw
			 FROM address a
			 JOIN lookup_db.source s ON s.source_id = a.source_id
			 WHERE ${where} AND a.lat IS NOT NULL AND a.lon IS NOT NULL AND abs(random()) % ${mod} = 0
			 LIMIT ${CAP}`
			)
			.all() as Row[]

	const rows = [
		...sample("s.name IN ('usgov-nad', 'overture:NAD')", NAD_MOD),
		...sample("s.name LIKE 'openaddresses:%' OR s.name LIKE 'overture:OpenAddresses%'", OA_MOD),
	]

	const counts = new Map<string, number>()

	const features: GeoFeature<PointLiteral, MapFeatureData>[] = rows.map((r) => {
		const { bucket, publisher } = categorize(r.source)
		counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
		const addr = [r.number, r.street_raw].filter(isPresent).join(" ").trim()

		return {
			type: "Feature",
			geometry: { type: "Point", coordinates: [r.lon, r.lat] },
			properties: {
				bucket,
				sources: [bucket],
				recordCount: 1,
				geocodeTier: "address_point",
				organization: publisher,
				address: addr || null,
			},
		}
	})

	const geojson: GeoFeatureCollection<PointLiteral, MapFeatureData> = { type: "FeatureCollection", features }

	const html = toMapHTML(geojson, {
		title: `Address-point provenance — ${STATE.toUpperCase()}, every point colored by its open-data source`,
		flavor: "light",
		colorBy: "bucket",
	})

	await writeLocalFile(html, OUT)
	report?.(`[written] ${OUT}  (${features.length} points)`)

	for (const [bucket, n] of [...counts.entries()].toSorted((a, b) => b[1] - a[1])) {
		report?.(`  ${n.toString().padStart(5)}  ${bucket}`)
	}

	return { outHTML: OUT, points: features.length }
}
