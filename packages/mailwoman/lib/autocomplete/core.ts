// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-free FST autocomplete shared by CLI and library-facing adapters.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import type {
	AutocompleteRouterOptions,
	AutocompleteRouterResult,
	UnifiedAutocompleteSuggestion,
} from "@mailwoman/resolver/autocomplete"
import type { PathBuilderLike } from "path-ts"

import { NodeAutocompleteEngine, type NodeAutocompleteEngineOptions } from "#autocomplete/engine"
import { $public } from "#env"
import { selectedGazetteerFSTPath } from "#geocode/layers/fst"

/**
 * The locale whose gazetteer FST autocomplete reads.
 *
 * Autocomplete loads zero weights, so this is the one FST the builder writes for it
 * and is a separate declaration from the default weights locale.
 */
const AUTOCOMPLETE_LOCALE = "en-US"

/**
 * Resolves the FST artifact from an explicit flag, then the environment, then the `en-US`
 * gazetteer FST the active selection lists, then the application data directory.
 *
 * The filename is lowercase on both halves of the locale tag because that's what the
 * builder writes (`gazetteer-pipeline/fst.ts`'s artifact list).
 *
 * @throws {@link UnreadableArtifactError} when the selection or the selected FST cannot be read.
 */
export async function resolveFSTPath(
	explicitPath?: string,
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<PathBuilderLike> {
	const pinned = explicitPath ?? $public.MAILWOMAN_FST_BIN

	if (pinned) return pinned

	return (
		(await selectedGazetteerFSTPath(AUTOCOMPLETE_LOCALE, dataRoot)) ??
		wofDatabaseRoot(dataRoot)("fst-per-locale", "fst-en-us.bin")
	)
}

/**
 * One ranked FST completion.
 */
export interface AutocompleteEntry {
	name: string
	placetype: string
	wofID: number
	referential: number
	encyclopedic?: number
	completionTokens: string[]
}

/**
 * Load an FST artifact and return ranked prefix completions.
 */
export async function runAutocomplete(
	prefix: string,
	opts: { fstPath: PathBuilderLike; limit?: number }
): Promise<AutocompleteEntry[]> {
	if (!(await pathExists(opts.fstPath))) {
		throw new CommandError(
			`FST binary not found at ${opts.fstPath}.\n` +
				"Pass --fst <path>, set $MAILWOMAN_FST_BIN, or build it with `mailwoman gazetteer build fst`."
		)
	}

	let buffer: Buffer

	try {
		buffer = await readLocalBuffer(opts.fstPath)
	} catch (error) {
		throw new CommandError(`Failed to read FST binary at ${opts.fstPath}`, { cause: error })
	}

	const [{ deserializeFST }, { autocomplete }] = await Promise.all([
		import("@mailwoman/resolver-wof-sqlite/fst"),
		import("@mailwoman/resolver-wof-sqlite/fst"),
	])

	let matcher

	try {
		matcher = deserializeFST(buffer)
	} catch (error) {
		throw new CommandError(`Malformed FST binary at ${opts.fstPath}`, { cause: error })
	}

	return autocomplete(matcher, prefix, { maxSuggestions: opts.limit ?? 10 }).suggestions.map((suggestion) => ({
		name: suggestion.name,
		placetype: suggestion.placetype,
		wofID: suggestion.wofID,
		referential: suggestion.referential,
		...(suggestion.encyclopedic === null ? {} : { encyclopedic: suggestion.encyclopedic }),
		completionTokens: suggestion.completionTokens,
	}))
}

/**
 * Runs worldwide multi-layer autocomplete over local SQLite layers.
 *
 * It replaces the US-only `fst-en-us.bin` default with global multi-script completion.
 */
export async function runUnifiedAutocomplete(
	query: string,
	opts: NodeAutocompleteEngineOptions & AutocompleteRouterOptions = {}
): Promise<AutocompleteRouterResult> {
	using engine = await NodeAutocompleteEngine.open(opts)

	return await engine.suggest(query, opts)
}

/**
 * Render unified worldwide completions for a terminal.
 */
export function formatUnifiedAutocomplete(suggestions: readonly UnifiedAutocompleteSuggestion[]): string {
	if (!suggestions.length) return "(no completions)"

	return suggestions
		.map((entry, index) => {
			const detail = entry.subtitle ? `  (${entry.subtitle})` : entry.placetype ? `  (${entry.placetype})` : ""
			const coords = ` [${entry.lat.toFixed(4)}, ${entry.lon.toFixed(4)}]`
			const source = entry.source ? ` · ${entry.source}` : ""

			return `${String(index + 1).padStart(2)}. ${entry.label}${detail}${coords}${source}`
		})
		.join("\n")
}

/**
 * Render ranked completions for a terminal.
 */
export function formatAutocomplete(entries: readonly AutocompleteEntry[]): string {
	if (!entries.length) return "(no completions)"

	return entries
		.map((entry, index) => {
			const completion = entry.completionTokens.length ? ` [+${entry.completionTokens.join(" ")}]` : ""
			const encyclopedic = !entry.encyclopedic ? "" : `, enc:${entry.encyclopedic.toFixed(4)}`

			return `${String(index + 1).padStart(2)}. ${entry.name}${completion}  (${entry.placetype}, wof:${entry.wofID}, ref:${entry.referential.toFixed(4)}${encyclopedic})`
		})
		.join("\n")
}
