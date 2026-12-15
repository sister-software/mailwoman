// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Formats {@link GeocodeResult} records as RFC 7946 GeoJSON `Feature` objects
 * and RFC 8142 GeoJSON Text Sequences (`application/geo+json-seq`).
 *
 * Also streams formatted records to a writable sink without buffering the input sequence.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { prettyJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { isValidLatitude, isValidLongitude } from "@mailwoman/spatial/coordinate/bounds"
import { createFeature, type GeoFeature } from "@mailwoman/spatial/feature"
import type { PointLiteral } from "@mailwoman/spatial/geometries/point/coordinates"

/**
 * ASCII Record Separator (`RS`, `0x1E`) preceding every text in an RFC 8142 sequence.
 */
const GEOJSON_SEQ_RECORD_SEPARATOR = "\u001E"

/**
 * Flat scalar properties attached to a geocoded GeoJSON `Point` feature.
 *
 * Every property is a scalar (string, number, or null), so Tippecanoe and vector-tile
 * encoders store attributes natively instead of stringifying nested JSON.
 */
interface GeocodeGeoJSONProperties {
	input: string
	resolution_tier: GeocodeResult["resolution_tier"]
	epistemic_status: GeocodeResult["epistemic_status"]
	uncertainty_m: number | null
	house_number: string | null
	street: string | null
	unit: string | null
	venue: string | null
	dependent_locality: string | null
	locality: string | null
	region: string | null
	postcode: string | null
	countryCode: string | null
	coordinate_source: string | null
	coordinate_source_release: string | null
	kind?: GeocodeResult["kind"]
	placement?: GeocodeResult["placement"]
	altitude_m?: number
}

/**
 * Minimal writable-stream surface needed to stream formatted geocode records with backpressure.
 */
interface GeocodeWritableStream {
	write(chunk: string): boolean
	once(event: "drain" | "close", listener: () => void): unknown
	once(event: "error", listener: (error: Error) => void): unknown
	off(event: "drain" | "close", listener: () => void): unknown
	off(event: "error", listener: (error: Error) => void): unknown
}

/**
 * Projects a resolved {@link GeocodeResult} to an RFC 7946 GeoJSON `Point` feature.
 *
 * Returns `null` when `lat` or `lon` is absent or outside WGS-84 bounds.
 * This matches Mailwoman's Point-feature GeoJSON export convention and avoids
 * null-geometry records in Tippecanoe.
 *
 * Includes a third elevation coordinate when `altitude_m` is finite (RFC 7946 §3.1.1).
 */
function toGeocodeGeoJSONFeature(result: GeocodeResult): GeoFeature<PointLiteral, GeocodeGeoJSONProperties> | null {
	if (result.lat == null || result.lon == null) return null

	if (!isValidLatitude(result.lat) || !isValidLongitude(result.lon)) return null

	const hasAltitude = typeof result.altitude_m === "number" && Number.isFinite(result.altitude_m)

	const coordinates: PointLiteral["coordinates"] = hasAltitude
		? [result.lon, result.lat, result.altitude_m!]
		: [result.lon, result.lat]

	const properties: GeocodeGeoJSONProperties = {
		input: result.input,
		resolution_tier: result.resolution_tier,
		epistemic_status: result.epistemic_status,
		uncertainty_m: result.uncertainty_m,
		house_number: result.house_number,
		street: result.street,
		unit: result.unit,
		venue: result.venue,
		dependent_locality: result.dependent_locality,
		locality: result.locality,
		region: result.region,
		postcode: result.postcode,
		countryCode: result.countryCode,
		coordinate_source: result.coordinate_source?.source ?? null,
		coordinate_source_release: result.coordinate_source?.release ?? null,
		...(result.kind != null ? { kind: result.kind } : {}),
		...(result.placement != null ? { placement: result.placement } : {}),
		...(hasAltitude ? { altitude_m: result.altitude_m! } : {}),
	}

	return createFeature<PointLiteral, GeocodeGeoJSONProperties>({ type: "Point", coordinates }, properties)
}

/**
 * Formats one {@link GeocodeResult} as an RFC 7946 GeoJSON `Feature` ending in `\n`.
 *
 * Returns `null` when the result has no valid coordinate so callers write zero bytes for unresolved rows.
 */
export function formatGeocodeGeoJSON(result: GeocodeResult, compact: boolean): string | null {
	const feature = toGeocodeGeoJSONFeature(result)

	if (!feature) return null

	return compact ? `${stringifyJSON(feature)}\n` : `${prettyJSON(feature, false, 2)}\n`
}

/**
 * Formats one {@link GeocodeResult} as one RFC 8142 GeoJSON Text Sequence record.
 *
 * Each resolved record starts with ASCII Record Separator (`0x1E`), contains one
 * compact single-line RFC 7946 GeoJSON `Feature`, and ends with `\n`.
 * Returns `null` when the result has no valid coordinate, matching {@linkcode formatGeocodeGeoJSON}.
 */
export function formatGeocodeGeoJSONSeq(result: GeocodeResult): string | null {
	const feature = toGeocodeGeoJSONFeature(result)

	if (!feature) return null

	return `${GEOJSON_SEQ_RECORD_SEPARATOR}${stringifyJSON(feature)}\n`
}

/**
 * Writes one chunk to `writable` and awaits `drain` when the stream signals backpressure.
 */
async function writeWithBackpressure(writable: GeocodeWritableStream, chunk: string): Promise<void> {
	if (writable.write(chunk)) return

	await new Promise<void>((resolve, reject) => {
		const cleanup = (): void => {
			writable.off("drain", onDrain)
			writable.off("close", onClose)
			writable.off("error", onError)
		}

		const onDrain = (): void => {
			cleanup()
			resolve()
		}

		const onClose = (): void => {
			cleanup()
			resolve()
		}

		const onError = (error: Error): void => {
			cleanup()
			reject(error)
		}

		writable.once("drain", onDrain)
		writable.once("close", onClose)
		writable.once("error", onError)
	})
}

/**
 * Streams records from `records` through `format` into `writable` one item at a time.
 *
 * Skips any item for which `format` returns `null` and honors writable-stream backpressure
 * so large streaming runs keep bounded memory.
 * Returns the number of emitted records.
 */
export async function writeGeocodeStream<T>(
	records: AsyncIterable<T>,
	format: (record: T) => string | null | Promise<string | null>,
	writable: GeocodeWritableStream
): Promise<number> {
	let emitted = 0

	for await (const record of records) {
		const chunk = await format(record)

		if (chunk == null) continue

		await writeWithBackpressure(writable, chunk)

		emitted++
	}

	return emitted
}
