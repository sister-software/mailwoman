// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure-TypeScript GeoJSON and NDJSON / GeoJSONSeq road-feature streaming reader.
 *
 * Extracts `LineString` and `MultiLineString` polyline summaries without external GIS tools.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath, type PathBuilderLike } from "path-ts"
import { TextSpliterator } from "spliterator"

import {
	summarizePolylineParts,
	type CoordinateTransform,
	type PolylineSummary,
	type VectorFeatureRecord,
} from "#tools/pipeline/streets/geometry"

const NDJSON_EXTENSION_PATTERN = /\.(?:ndjson|geojsonl|geojsonseq)(?:\.(?:gz|zst))?$/iu

interface RawGeoJSONGeometry {
	type?: unknown
	coordinates?: unknown
}

interface RawGeoJSONFeature {
	type?: unknown
	properties?: unknown
	geometry?: unknown
}

function parseCoordinatePairs(raw: unknown): Array<readonly [number, number]> | null {
	if (!Array.isArray(raw) || raw.length < 2) return null

	const points: Array<readonly [number, number]> = []

	for (const vertex of raw) {
		if (!Array.isArray(vertex) || vertex.length < 2) return null

		const x = vertex[0]
		const y = vertex[1]

		if (typeof x !== "number" || typeof y !== "number") return null

		points.push([x, y])
	}

	return points
}

/**
 * Summarizes a GeoJSON `LineString` or `MultiLineString` geometry into endpoints, midpoint, and meters.
 *
 * Returns `null` for other geometry types or invalid coordinates.
 */
export function summarizeGeoJSONGeometry(geometry: unknown, transform?: CoordinateTransform): PolylineSummary | null {
	if (!geometry || typeof geometry !== "object") return null

	const { type, coordinates } = geometry as RawGeoJSONGeometry

	if (type === "LineString") {
		const part = parseCoordinatePairs(coordinates)

		return part ? summarizePolylineParts([part], transform) : null
	}

	if (type === "MultiLineString") {
		if (!Array.isArray(coordinates) || !coordinates.length) return null

		const parts: Array<Array<readonly [number, number]>> = []

		for (const rawPart of coordinates) {
			const part = parseCoordinatePairs(rawPart)

			if (part) {
				parts.push(part)
			}
		}

		return parts.length ? summarizePolylineParts(parts, transform) : null
	}

	return null
}

function toVectorFeature(raw: unknown, transform?: CoordinateTransform): VectorFeatureRecord | null {
	if (!raw || typeof raw !== "object") return null

	const feature = raw as RawGeoJSONFeature

	if (feature.type !== "Feature") return null

	const properties =
		feature.properties && typeof feature.properties === "object" && !Array.isArray(feature.properties)
			? (feature.properties as Readonly<Record<string, unknown>>)
			: {}

	return {
		properties,
		geometry: summarizeGeoJSONGeometry(feature.geometry, transform),
	}
}

const RFC8142_RECORD_SEPARATOR = 0x1e

function stripRecordSeparators(line: string): string {
	let start = 0

	while (start < line.length && line.charCodeAt(start) === RFC8142_RECORD_SEPARATOR) {
		start++
	}

	return line.slice(start).trim()
}

/**
 * Streams `Feature` records from a `.geojson`, `.json`, `.ndjson`, `.geojsonl`, or `.geojsonseq` file.
 *
 * Supports RFC 8142 record-separator prefixes (`0x1E`), `FeatureCollection` documents,
 * single `Feature` documents, and arrays of `Feature` objects.
 */
export async function* streamGeoJSONFeatures(
	filePath: PathBuilderLike,
	options: { transform?: CoordinateTransform } = {}
): AsyncGenerator<VectorFeatureRecord> {
	const resolved = resolvePath(filePath)

	if (NDJSON_EXTENSION_PATTERN.test(resolved)) {
		for await (const rawLine of TextSpliterator.fromAsync(resolved)) {
			const cleaned = stripRecordSeparators(rawLine)

			if (!cleaned) continue

			const parsed = parseJSONStrict<unknown>(cleaned)
			const feature = toVectorFeature(parsed, options.transform)

			if (feature) {
				yield feature
			}
		}

		return
	}

	const document = await readLocalJSONFile<unknown>(resolved)

	if (Array.isArray(document)) {
		for (const item of document) {
			const feature = toVectorFeature(item, options.transform)

			if (feature) {
				yield feature
			}
		}

		return
	}

	if (document && typeof document === "object") {
		const root = document as { type?: unknown; features?: unknown }

		if (root.type === "FeatureCollection" && Array.isArray(root.features)) {
			for (const item of root.features) {
				const feature = toVectorFeature(item, options.transform)

				if (feature) {
					yield feature
				}
			}

			return
		}

		if (root.type === "Feature") {
			const feature = toVectorFeature(root, options.transform)

			if (feature) {
				yield feature
			}

			return
		}
	}

	throw new Error(`Unsupported GeoJSON root structure at ${resolved}`)
}
