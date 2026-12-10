// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { prettyJSON, stringifyJSON } from "@mailwoman/core/values/json"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import type { LatLonBounds } from "@mailwoman/spatial/bbox"
import { isValidLatitude, isValidLongitude } from "@mailwoman/spatial/coordinate/bounds"

import { resolveEngineStamp } from "#cli/kit/engine-stamp"
import {
	CLIError,
	CLIUsageError,
	type CommandSpec,
	type ParsedCommand,
	runNativeCommand,
	stringValue,
} from "#cli/native/spec"

/**
 * Native bounding-box place-intersection command interface.
 */
export const spec = {
	name: "places",
	description: "List Who's On First administrative places intersecting a WGS-84 bounding box.",
	positionals: [],
	options: {
		bbox: {
			type: "string",
			hint: "minLon,minLat,maxLon,maxLat",
			description: "WGS-84 bounding box as four comma-separated numbers (minLon,minLat,maxLon,maxLat).",
		},
		depth: {
			type: "string",
			default: "locality",
			description: "Finest admin placetype depth to include (country through microhood).",
		},
		placetypes: {
			type: "string",
			hint: "a,b",
			description: "Optional comma-separated allow-list of placetypes (overrides --depth).",
		},
		limit: {
			type: "string",
			default: "50",
			description: "Maximum places to return (default 50).",
		},
		"admin-db": {
			type: "string",
			hint: "path",
			description: "Admin gazetteer SQLite DB carrying the place_bbox R*Tree.",
		},
		"polygons-db": {
			type: "string",
			hint: "path",
			description: "Optional polygon sidecar DB. Without it, containment is bbox.",
		},
		format: {
			type: "string",
			default: "json",
			choices: ["json", "text"],
			description: "Machine-readable JSON or a human-readable table.",
		},
	},
} as const satisfies CommandSpec

/**
 * Number of comma-separated coordinates in a 2D WGS-84 bounding box (`minLon,minLat,maxLon,maxLat`).
 */
const BBOX_COORDINATE_COUNT = 4

/**
 * Parses `minLon,minLat,maxLon,maxLat` into a validated WGS-84 {@link LatLonBounds}.
 */
function parseBoundsArgument(raw: string): LatLonBounds {
	const parts = raw.split(",").map((segment) => Number(segment.trim()))

	if (parts.length !== BBOX_COORDINATE_COUNT || parts.some((value) => !Number.isFinite(value))) {
		throw new CLIUsageError(
			`Invalid --bbox ${stringifyJSON(raw)} — expected four comma-separated numbers: minLon,minLat,maxLon,maxLat.`
		)
	}

	const [minLon, minLat, maxLon, maxLat] = parts as [number, number, number, number]

	if (!isValidLongitude(minLon) || !isValidLongitude(maxLon) || !isValidLatitude(minLat) || !isValidLatitude(maxLat)) {
		throw new CLIUsageError(`Invalid --bbox ${stringifyJSON(raw)} — coordinates must lie inside WGS-84 bounds.`)
	}

	if (minLat > maxLat) {
		throw new CLIUsageError(`Invalid --bbox ${stringifyJSON(raw)} — minLat (${minLat}) exceeds maxLat (${maxLat}).`)
	}

	return { minLon, minLat, maxLon, maxLat }
}

/**
 * Runs `mailwoman places --bbox ...` without loading React, Ink, or Zod.
 */
export async function run(args: readonly string[]): Promise<number> {
	return runNativeCommand(spec, args, (parsed) => placesCommand(parsed))
}

async function placesCommand(parsed: ParsedCommand): Promise<number> {
	const rawBBox = stringValue(parsed.values, "bbox")

	if (!rawBBox) {
		throw new CLIUsageError("places requires --bbox minLon,minLat,maxLon,maxLat.")
	}

	const bounds = parseBoundsArgument(rawBBox)
	const limitRaw = Number(stringValue(parsed.values, "limit") ?? "50")

	if (!Number.isInteger(limitRaw) || limitRaw < 1) {
		throw new CLIUsageError(`Invalid --limit ${stringifyJSON(parsed.values.limit)} — must be a positive integer.`)
	}

	const depth = stringValue(parsed.values, "depth") ?? "locality"
	const rawPlacetypes = stringValue(parsed.values, "placetypes")

	const placetypes = rawPlacetypes
		? rawPlacetypes
				.split(",")
				.map((item) => item.trim())
				.filter((item) => item.length > 0)
		: undefined

	const { $public } = await import("#env")
	const adminDBPath = stringValue(parsed.values, "admin-db") ?? $public.MAILWOMAN_WOF_ADMIN_DB
	const polygonDBPath = stringValue(parsed.values, "polygons-db") ?? $public.MAILWOMAN_WOF_POLYGONS_DB

	if (!adminDBPath) {
		throw new CLIError(
			"places needs an admin DB path. Set $MAILWOMAN_WOF_ADMIN_DB or pass --admin-db <path>. " +
				"Build one with `mailwoman gazetteer build admin` followed by `mailwoman gazetteer build fts`."
		)
	}

	const [{ DatabaseClient }, resolverMod] = await Promise.all([
		import("@mailwoman/sqlite/client"),
		import("@mailwoman/resolver-wof-sqlite"),
	])

	using adminDB = new DatabaseClient<WOFDatabase>(adminDBPath, { readOnly: true })
	using polygonStore = polygonDBPath ? new resolverMod.WOFPolygonStore({ path: polygonDBPath }) : null

	const places = resolverMod.placesIntersecting(adminDB, bounds, {
		depth: depth as import("@mailwoman/resolver-wof-sqlite").WOFPlacetype,
		...(placetypes?.length
			? { placetypes: placetypes as import("@mailwoman/resolver-wof-sqlite").WOFPlacetype[] }
			: {}),
		limit: limitRaw,
		polygonStore,
	})

	const { stamp } = await resolveEngineStamp()

	if (parsed.values.format === "text") {
		const lines = [
			`bbox: [${bounds.minLon}, ${bounds.minLat}, ${bounds.maxLon}, ${bounds.maxLat}] (${places.length} places)`,
		]

		for (const place of places) {
			lines.push(
				`  ${place.placetype.padEnd(14)} ${place.name} [wof:${place.id}] ` +
					`(${place.relation}, box=${(place.boxCoverageShare * 100).toFixed(1)}%, ` +
					`place=${(place.placeShareInBox * 100).toFixed(1)}%, ${place.containment})`
			)
		}

		process.stdout.write(`${lines.join("\n")}\n`)
	} else {
		process.stdout.write(
			prettyJSON({
				bbox: [bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat],
				count: places.length,
				places,
				engine: stamp,
			})
		)
	}

	return 0
}
