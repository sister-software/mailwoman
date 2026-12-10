// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { prettyJSON } from "@mailwoman/core/values/json"

import { resolveEngineStamp } from "#cli/kit/engine-stamp"
import {
	booleanValue,
	CLIUsageError,
	type CommandSpec,
	numberValue,
	runNativeCommand,
	stringValue,
} from "#cli/native/spec"

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180
const MAX_ZOOM = 24

function parseNearOption(raw: string | undefined): { lat: number; lon: number } | undefined {
	if (!raw) return undefined

	const parts = raw.split(",")

	if (parts.length !== 2) {
		throw new CLIUsageError("--near must be formatted as lat,lon (for example --near 40.86,-73.12).")
	}

	const lat = Number(parts[0])
	const lon = Number(parts[1])

	if (
		!Number.isFinite(lat) ||
		!Number.isFinite(lon) ||
		lat < MIN_LATITUDE ||
		lat > MAX_LATITUDE ||
		lon < MIN_LONGITUDE ||
		lon > MAX_LONGITUDE
	) {
		throw new CLIUsageError("--near coordinates must be valid WGS84 latitude and longitude.")
	}

	return { lat, lon }
}

/**
 * Native worldwide multi-layer autocomplete command interface.
 */
export const spec = {
	name: "autocomplete",
	description:
		"Return ranked worldwide completions across places, streets, intersections, addresses, postcodes, and landmarks.",
	positionals: [{ name: "prefix", description: "Prefix string to complete.", multiple: true }],
	options: {
		limit: {
			type: "number",
			default: 10,
			description: "Maximum number of completions.",
			validate: (value) => Number.isInteger(value) && value >= 1 && value <= 100,
			validationMessage: "--limit must be an integer between 1 and 100.",
		},
		near: {
			type: "string",
			hint: "lat,lon",
			description: "Optional viewport bias point (lat,lon) prioritizing closer places, streets, and postcodes.",
		},
		zoom: {
			type: "number",
			description: "Optional map zoom level (0–24) governing proximity decay tightness.",
			validate: (value) => Number.isFinite(value) && value >= 0 && value <= MAX_ZOOM,
			validationMessage: "--zoom must be a number between 0 and 24.",
		},
		country: {
			type: "string",
			hint: "cc",
			description: "Optional ISO 3166-1 alpha-2 country bias.",
		},
		"candidate-db": {
			type: "string",
			hint: "path",
			description: "Candidate gazetteer SQLite path. Defaults to $MAILWOMAN_DATA_ROOT/db/wof/candidate.db.",
		},
		fst: {
			type: "string",
			hint: "path",
			description:
				"Optional legacy FST binary override. When set, runs FST-only autocomplete instead of the unified engine.",
		},
		json: {
			type: "boolean",
			default: false,
			description: "Emit { engine, entries } (or { engine, shape, suggestions, usesOSM }) as JSON.",
		},
	},
} as const satisfies CommandSpec

/**
 * Run `mw autocomplete` without React, Ink, or Zod.
 */
export async function run(args: readonly string[]): Promise<number> {
	return runNativeCommand(spec, args, async (parsed) => {
		const prefix = parsed.positionals.join(" ").trim()

		if (!prefix) throw new CLIUsageError("autocomplete requires a prefix (for example mw autocomplete new yo).")

		const explicitFST = stringValue(parsed.values, "fst") ?? undefined
		const limit = numberValue(parsed.values, "limit")!
		const asJSON = booleanValue(parsed.values, "json")
		const { stamp } = await resolveEngineStamp()

		if (explicitFST) {
			const { formatAutocomplete, resolveFSTPath, runAutocomplete } = await import("#autocomplete/core")
			const fstPath = await resolveFSTPath(explicitFST)
			const entries = await runAutocomplete(prefix, { fstPath, limit })
			const output = asJSON ? prettyJSON({ engine: stamp, entries }) : formatAutocomplete(entries)

			process.stdout.write(`${output}\n`)

			return 0
		}

		const { formatUnifiedAutocomplete, runUnifiedAutocomplete } = await import("#autocomplete/core")
		const near = parseNearOption(stringValue(parsed.values, "near") ?? undefined)
		const zoom = numberValue(parsed.values, "zoom")
		const country = stringValue(parsed.values, "country") ?? undefined
		const candidateDB = stringValue(parsed.values, "candidate-db") ?? undefined

		const result = await runUnifiedAutocomplete(prefix, {
			limit,
			...(near ? { near } : {}),
			...(typeof zoom === "number" ? { zoom } : {}),
			...(country ? { country: country.trim().toUpperCase() } : {}),
			...(candidateDB ? { candidateDB } : {}),
		})

		const output = asJSON
			? prettyJSON({
					engine: stamp,
					shape: result.shape,
					usesOSM: result.usesOSM,
					suggestions: result.suggestions,
				})
			: formatUnifiedAutocomplete(result.suggestions)

		process.stdout.write(`${output}\n`)

		return 0
	})
}
