// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Gives fork records a boundary from a publisher's boundary file, for records that hold a
 *   point because their first source published no boundary.
 *
 *   The specification states the publisher, its license and the file, and pairs each record with
 *   one feature of the file. A fork record may take data only from a public-domain, CC0 or CC BY
 *   source, so the specification states the license as the publisher's own catalog states it.
 *
 *   A record takes the feature's geometry and the publisher as `src:geom`. Its name, parent and
 *   hierarchy stay as they are, and no other record changes: a place inside the new boundary keeps
 *   the hierarchy it states.
 *
 *   A record that already has a boundary is skipped, so a second run changes zero files.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { patchWOFRecordText, type WOFRecordFeature } from "#tools/pipeline/wof/record"
import { streamForkRecords, unionGeometries, type LoadedRecord } from "#tools/pipeline/wof/region-reform"
import { wofGeometryHash } from "#tools/pipeline/wof/slim"
import { wofRepoName } from "#whosonfirst/extract-repo"

/**
 * The boundaries of one country's records from one publisher.
 */
export interface BoundaryImportSpec {
	country: string
	source: {
		/**
		 * The `src:geom` value, a source name of `whosonfirst-sources`.
		 */
		name: string
		/**
		 * The publisher and the dataset, in words.
		 */
		citation: string
		/**
		 * The license the publisher's catalog states, with where it was read.
		 */
		license: string
		url: string
	}
	/**
	 * The feature property that identifies a feature, `shapeID` in a geoBoundaries file.
	 */
	featureKey: string
	units: ReadonlyArray<{
		/**
		 * The WOF id of the record.
		 */
		id: number
		/**
		 * The value of {@link BoundaryImportSpec.featureKey} on the record's feature.
		 */
		feature: string
	}>
}

/**
 * Options for {@link importBoundaries}.
 */
export interface BoundaryImportOptions {
	spec: BoundaryImportSpec
	/**
	 * The publisher's boundaries as a GeoJSON feature collection.
	 */
	boundaries: PathBuilderLike
	reposRoot: PathBuilderLike
	dryRun?: boolean
	lastModified: number
}

/**
 * What {@link importBoundaries} did, or would do under `dryRun`.
 */
export interface BoundaryImportResult {
	repoDir: string
	drawn: Array<{ id: number; name: string; feature: string; geometry: string }>
	/**
	 * Records that already had a boundary.
	 */
	alreadyDrawn: number
}

interface BoundaryCollection {
	features: Array<{ properties: Record<string, unknown>; geometry: WOFRecordFeature["geometry"] }>
}

/**
 * Gives each record of `options.spec` the geometry of its feature.
 *
 * @throws When a record or a feature is absent, or a record's own point lies
 * outside the feature's bounding box.
 */
export async function importBoundaries(options: BoundaryImportOptions): Promise<BoundaryImportResult> {
	const { spec } = options
	const repoDir = PathBuilder.from(options.reposRoot)(wofRepoName("admin", spec.country))
	const wanted = new Map(spec.units.map((unit) => [unit.id, unit.feature] as const))
	const collection = await readLocalJSONFile<BoundaryCollection>(options.boundaries)

	const features = new Map(
		collection.features.map((feature) => [String(feature.properties[spec.featureKey]), feature] as const)
	)

	const records = new Map<number, LoadedRecord>()

	for await (const record of streamForkRecords(repoDir)) {
		if (wanted.has(record.feature.id)) {
			records.set(record.feature.id, record)
		}
	}

	const result: BoundaryImportResult = { repoDir: repoDir.toString(), drawn: [], alreadyDrawn: 0 }
	const pending = new Map<string, LoadedRecord[]>()

	for (const [id, featureID] of wanted) {
		const record = records.get(id)
		const feature = features.get(featureID)

		if (!record) throw new Error(`boundary import ${spec.country}: the fork holds no record ${id}`)

		if (!feature) throw new Error(`boundary import ${spec.country}: the file holds no feature ${featureID}`)

		if (record.feature.geometry.type !== "Point") {
			result.alreadyDrawn++

			continue
		}

		// The union helper validates the geometry, rounds its coordinates and measures it.
		pending.set(String(id), [{ path: "", text: "", feature: { ...record.feature, geometry: feature.geometry } }])
	}

	const shapes = await unionGeometries(pending)
	const writes = new Map<string, string>()

	for (const [key, shape] of shapes) {
		const record = records.get(Number(key))!
		const [longitude, latitude] = record.feature.geometry.coordinates as [number, number]
		const [minX, minY, maxX, maxY] = shape.bbox

		if (longitude < minX || longitude > maxX || latitude < minY || latitude > maxY) {
			throw new Error(`boundary import ${spec.country}: record ${key}'s point lies outside its feature's bounding box`)
		}

		const sources = record.feature.properties["mailwoman:sources"]

		writes.set(
			record.path,
			patchWOFRecordText(
				record.text,
				{
					"geom:area": shape.area,
					"geom:area_square_m": shape.areaSquareMeters,
					"geom:bbox": shape.bbox.join(","),
					"geom:latitude": shape.centroid[1],
					"geom:longitude": shape.centroid[0],
					"mailwoman:sources": [
						...(Array.isArray(sources) ? sources : []).filter(
							(source: { property?: string }) => source.property !== "geometry"
						),
						{
							property: "geometry",
							citation: `${spec.source.citation} Feature ${wanted.get(Number(key))}. License: ${spec.source.license}`,
							url: spec.source.url,
						},
					],
					"src:geom": spec.source.name,
					"wof:geomhash": wofGeometryHash(shape.geometry),
					"wof:lastmodified": options.lastModified,
				},
				shape
			)
		)

		result.drawn.push({
			id: Number(key),
			name: String(record.feature.properties["wof:name"]),
			feature: wanted.get(Number(key))!,
			geometry: shape.geometry.type,
		})
	}

	if (!options.dryRun) {
		for (const [path, text] of writes) {
			await writeLocalTextFile(text, path)
		}
	}

	return result
}
