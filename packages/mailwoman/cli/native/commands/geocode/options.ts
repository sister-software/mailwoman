// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The options one `mailwoman geocode` run acts on.
 *
 *   The session's options merge three sources in order: the option schema's defaults,
 *   the config file, and the flags the user typed.
 *   The output options come from the command's own flags.
 */

import type { GeocodeProfile } from "@mailwoman/core/geocode"
import type { ScopeStrength } from "@mailwoman/core/resolver"
import type { OutcomeOptions } from "@mailwoman/core/resolver/outcome"
import { optionPropertyName } from "@mailwoman/platform-node/scripting/arguments"
import type { PathBuilderLike } from "path-ts"

import { booleanValue, numberValue, type ParsedCommand, stringValue } from "#cli/native/spec"
import { $public } from "#env"
import {
	createGeocodeSessionOptions,
	type GeocodeSessionOptions,
	type GeocodeSessionOptionsInput,
	GeocodeSessionOptionsSchema,
	SessionOptionSource,
} from "#geocode/options"
import { loadGeocodeConfigFile } from "#geocode/options/config-file"
import { resolveDefaultSourceOrder, type SourceOrder } from "#geocode/options/source-order"
import { GEOCODE_SWITCH_DEFAULTS } from "#geocode/options/switches"

/**
 * Output formats supported by `mailwoman geocode --format`.
 */
export const GEOCODE_OUTPUT_FORMATS = ["json", "text", "jsonld", "geojson", "geojsonseq"] as const

/**
 * One of the {@link GEOCODE_OUTPUT_FORMATS} values.
 */
export type GeocodeOutputFormat = (typeof GEOCODE_OUTPUT_FORMATS)[number]

/**
 * How the command reads its input and prints its answer.
 *
 * A session reads none of these, so a config file's `geocode` key doesn't hold them.
 */
export interface GeocodeOutputOptions {
	format: GeocodeOutputFormat
	json: boolean
	text: boolean
	jsonld: boolean
	debug: boolean
	debugSize: string
	debugMarkers: boolean
	stdin: boolean
	/**
	 * Worker threads a `--stdin` run geocodes on, each with its own sessions.
	 * 1 geocodes on the calling thread.
	 */
	workers: number
	timing: boolean
	tiles?: string
	/**
	 * Output path for the runtime mask profile JSON snapshot written when the run completes.
	 */
	maskProfile?: string
	/**
	 * Per-request fields from `--outcome-hint`, `--outcome-filter`, and `--profile`.
	 */
	request: OutcomeOptions & { profile?: GeocodeProfile }
}

export type GeocodeCommandOptions = GeocodeSessionOptions & GeocodeOutputOptions

/**
 * The session options the user typed as flags, keyed as the schema keys them.
 *
 * A flag's schema key is its property name, so `--country-scope` states `countryScope`.
 * A flag the user didn't type is absent, so a config file's value for its key stands.
 * A string flag typed empty states no value.
 */
function typedSessionOptions(parsed: ParsedCommand): Record<string, unknown> {
	const stated: Record<string, unknown> = {}

	for (const flag of parsed.typed) {
		const key = optionPropertyName(flag)
		const value = parsed.values[flag]

		if (key in GeocodeSessionOptionsSchema.shape && value !== "") {
			stated[key] = value
		}
	}

	return stated
}

/**
 * Resolves a parsed `mailwoman geocode` command to the options the run acts on.
 *
 * The config file is the one `--config` gives, else the `mailwoman.config.*` file in `directory`.
 * `--parent` and `--parent-scope` together state the `parentPlace` key: `--parent` replaces a
 * file's parent, and `--parent-scope` without `--parent` restates the strength of the file's.
 *
 * @throws {CommandError} When the config file is absent, can't be loaded or is refused by the schema.
 */
export async function resolveGeocodeCommandOptions(
	parsed: ParsedCommand,
	directory: PathBuilderLike = process.cwd()
): Promise<GeocodeCommandOptions> {
	const { values, typed } = parsed
	const file = await loadGeocodeConfigFile(directory, stringValue(values, "config"))

	const parent = numberValue(values, "parent")
	const strength = stringValue(values, "parent-scope") as ScopeStrength
	const fileParent = file?.options.parentPlace

	const parentPlace =
		parent != null
			? { id: parent, strength }
			: fileParent && typed.has("parent-scope")
				? { ...fileParent, strength }
				: fileParent

	const dataRoot = stringValue(values, "data-root")
	const tiles = stringValue(values, "tiles")
	const maskProfile = stringValue(values, "mask-profile")

	const flagOptions = typedSessionOptions(parsed)

	// The locale's source is read off the two objects the merge below spreads, in the merge's own order.
	const localeSource =
		"locale" in flagOptions
			? SessionOptionSource.Flag
			: file?.options.locale == null
				? SessionOptionSource.Default
				: SessionOptionSource.ConfigFile

	const sourceOrder = resolveDefaultSourceOrder({
		explicit: flagOptions["sourceOrder"] as SourceOrder | undefined,
		env: $public.MAILWOMAN_SOURCE_ORDER,
		config: file?.options.sourceOrder,
		fallback: GEOCODE_SWITCH_DEFAULTS.sourceOrder,
	})

	// The flags were checked by the command's spec and the file by its schema, so this parse only fills defaults.
	const session = createGeocodeSessionOptions({
		...file?.options,
		...flagOptions,
		sourceOrder,
		...(parentPlace ? { parentPlace } : {}),
		...(dataRoot ? { dataRoot } : {}),
		localeSource,
	} as GeocodeSessionOptionsInput)

	return {
		...session,
		format: stringValue(values, "format") as GeocodeOutputOptions["format"],
		json: booleanValue(values, "json"),
		text: booleanValue(values, "text"),
		jsonld: booleanValue(values, "jsonld"),
		debug: booleanValue(values, "debug"),
		debugSize: stringValue(values, "debug-size")!,
		debugMarkers: booleanValue(values, "debug-markers"),
		stdin: booleanValue(values, "stdin"),
		workers: numberValue(values, "workers") ?? 1,
		timing: booleanValue(values, "timing"),
		...(tiles ? { tiles } : {}),
		...(maskProfile ? { maskProfile } : {}),
		request: commandRequestOptions(
			stringValue(values, "outcome-hint"),
			stringValue(values, "outcome-filter"),
			stringValue(values, "profile") as GeocodeProfile | null
		),
	}
}

/**
 * Per-request fields from the command flags (`--outcome-hint`, `--outcome-filter`, `--profile`).
 *
 * The session checks each outcome id against the vocabulary and refuses an unknown one,
 * so this only splits the list and forwards any typed profile.
 */
function commandRequestOptions(
	hint: string | null,
	filter: string | null,
	profile: GeocodeProfile | null
): OutcomeOptions & { profile?: GeocodeProfile } {
	const kinds = (filter ?? "")
		.split(",")
		.map((kind) => kind.trim())
		.filter((kind) => kind !== "")

	return {
		...(hint ? { outcomeHint: hint } : {}),
		...(kinds.length ? { outcomeFilter: kinds } : {}),
		...(profile ? { profile } : {}),
	}
}
