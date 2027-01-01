// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   What an OGR-readable source declares about itself, read before any feature is —
 *   the identity check every polygon-layer ingest opens with.
 *
 *   OGR is build tooling, never a serving dependency (scope invariant 6).
 *   The check refuses a source whose declared authority code isn't the one the ingest was written for,
 *   because reading one projection's coordinates as another's is silent — and it runs the
 *   datum-transformation guard even where no shift is needed, because skipping it on the reasoning
 *   that a source needs no shift makes the guard fire on the day a source arrives that does.
 */

import { runFile } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"

import { assertDatumTransformationAvailable } from "#projection/transform"

/**
 * A layer's EPSG code, feature count, name and attribute field names, read before any feature.
 */
export interface OGRLayerSchema {
	epsg: number
	featureCount: number
	layer: string
	/**
	 * The layer's own attribute field names — empty when the source reports none.
	 *
	 * ogr2ogr rejects a `select` that asks for a missing column, so query builders read this set.
	 */
	fields: ReadonlySet<string>
}

/**
 * What one layer declares about itself.
 */
export interface OGRLayerIdentity extends OGRLayerSchema {
	/**
	 * The layer's own declared extent, `[minLon, minLat, maxLon, maxLat]`, where the source declares one.
	 */
	extent: readonly [number, number, number, number] | null
}

export interface ReadOGRLayerIdentityOptions {
	/**
	 * The dataset `ogrinfo` opens — a geodatabase directory, a shapefile, a GeoJSON export.
	 */
	path: string
	/**
	 * Layer inside it, asserted against what the source answers.
	 *
	 * Omitted, the source's first layer answers and only its presence is checked.
	 */
	layer?: string
	/**
	 * The epsg code the source must declare.
	 *
	 * A source declaring anything else is a product change rather than a variation to absorb.
	 */
	expectEPSG: number
	/**
	 * Names the calling ingest in every refusal, e.g. `flood ingest`.
	 */
	context: string
	/**
	 * Forwarded to the datum-transformation guard.
	 */
	areaOfUse?: string | null
	/**
	 * Refuse a layer that declares no extent.
	 */
	requireExtent?: boolean
	/**
	 * Refuse a layer that reports no attribute fields.
	 */
	requireFields?: boolean
	/**
	 * A product's own message tails, where they diverge from the defaults.
	 */
	messages?: {
		/**
		 * After `declares no epsg authority code — `.
		 */
		noAuthorityCode?: string
		/**
		 * After `expected epsg:<code> — `.
		 */
		epsgMismatch?: string
		/**
		 * After `reports no attribute fields — `.
		 */
		emptyFields?: string
	}
}

/**
 * A summary is small.
 * The ceiling only guards against a pathological driver.
 */
const OGRINFO_MAX_BUFFER = 32 * 1024 * 1024

/**
 * Ordinates in a 2D extent: `minLon, minLat, maxLon, maxLat`.
 *
 * A shorter array is a 3D or degenerate extent this reader doesn't understand
 * rather than a 2D one with something missing.
 */
const EXTENT_ORDINATES = 4

/**
 * Read what the source declares about itself.
 * Refuse a projection the calling ingest was not written for.
 *
 * @throws {Error} When the layer is missing, declares no epsg authority code, declares one other than
 * `expectEPSG`, reports no feature count, or fails a `requireExtent`/`requireFields` condition.
 */
export async function readOGRLayerIdentity(options: ReadOGRLayerIdentityOptions): Promise<OGRLayerIdentity> {
	const { stdout } = await runFile(
		"ogrinfo",
		["-json", "-so", options.path, ...(options.layer ? [options.layer] : [])],
		{ maxBuffer: OGRINFO_MAX_BUFFER }
	)

	const info = parseJSONStrict<{
		layers?: Array<{
			name?: string
			featureCount?: number
			fields?: Array<{ name?: string }>
			geometryFields?: Array<{
				extent?: number[]
				coordinateSystem?: { projjson?: { id?: { code?: number } } }
			}>
		}>
	}>(stdout)

	const described = info.layers?.[0]

	if (!described?.name) {
		throw new Error(
			options.layer
				? `${options.context}: ${options.path} does not carry a layer named ${stringifyJSON(options.layer)}`
				: `${options.context}: ${options.path} carries no readable layer`
		)
	}

	if (options.layer && described.name !== options.layer) {
		throw new Error(`${options.context}: ${options.path} does not carry a layer named ${stringifyJSON(options.layer)}`)
	}

	// The subject a refusal names: the layer where one was asked for, the dataset itself
	// where the source's own first layer answered.
	const subject = options.layer ?? options.path

	const geometry = described.geometryFields?.[0]
	const code = geometry?.coordinateSystem?.projjson?.id?.code

	if (typeof code !== "number") {
		throw new TypeError(
			`${options.context}: ${subject} declares no EPSG authority code — ${
				options.messages?.noAuthorityCode ??
				"the projection cannot be checked, and reading its meters as degrees is silent"
			}`
		)
	}

	if (code !== options.expectEPSG) {
		throw new Error(
			`${options.context}: ${subject} declares EPSG:${code}, expected EPSG:${options.expectEPSG} — ${
				options.messages?.epsgMismatch ??
				"the source's projection changed, which is a product change rather than a variation to absorb"
			}`
		)
	}

	if (typeof described.featureCount !== "number") {
		throw new TypeError(`${options.context}: ${subject} reports no feature count`)
	}

	let extent: readonly [number, number, number, number] | null = null

	if (geometry?.extent && geometry.extent.length >= EXTENT_ORDINATES) {
		extent = [geometry.extent[0]!, geometry.extent[1]!, geometry.extent[2]!, geometry.extent[3]!]
	}

	if (options.requireExtent && !extent) {
		throw new TypeError(
			`${options.context}: ${subject} declares no extent, so a reprojected vertex could not be checked`
		)
	}

	await assertDatumTransformationAvailable(code, {
		context: options.context,
		areaOfUse: options.areaOfUse ?? null,
	})

	const fields = new Set(
		(described.fields ?? []).map((field) => field.name).filter((name): name is string => typeof name === "string")
	)

	if (options.requireFields && !fields.size) {
		throw new TypeError(
			`${options.context}: ${subject} reports no attribute fields — ${
				options.messages?.emptyFields ?? "an empty field list would make every optional column read as absent"
			}`
		)
	}

	return {
		epsg: code,
		featureCount: described.featureCount,
		layer: described.name,
		fields,
		extent,
	}
}
