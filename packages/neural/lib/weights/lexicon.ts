// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Resolves the evidence lexicon files of a weights package against the lexicon
 *   versions its model card declares.
 */

import { pathExists, readLink, tryStatLink } from "@mailwoman/platform-node/fs/readers/stat"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilder, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { binaryLexiconPathFor } from "#channels/gazetteer-inference"
import { readRequiredChannels } from "#weights/channels"

/**
 * The evidence lexicon families, with each family's filename prefix and legacy filename.
 *
 * A model card declares its lexicon in `requires.<channel>.lexicon`,
 * and {@linkcode resolveEvidenceLexicon} resolves that file.
 * The legacy filename applies only to cards that declare no lexicon.
 * Its use logs one warning.
 */
export const EVIDENCE_LEXICON_FAMILIES = {
	street_type: { prefix: "street-type-lexicon-v", legacy: "street-type-lexicon-v3.json" },
	locality_surface: { prefix: "locality-surface-lexicon-v", legacy: "locality-surface-lexicon-v6.json" },
} as const

/**
 * A channel key of {@link EVIDENCE_LEXICON_FAMILIES}.
 */
export type EvidenceLexiconChannel = keyof typeof EVIDENCE_LEXICON_FAMILIES

/**
 * Thrown when the model card declares one lexicon version and the weights package ships a different one.
 *
 * A different lexicon version from the one used to train the model degrades parses
 * without any other error, so {@linkcode resolveWeights} fails the load instead.
 */
export class LexiconVersionMismatchError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "LexiconVersionMismatchError"
	}
}

/**
 * Thrown when a weights directory holds a symlink whose target is gone,
 * such as a dev overlay link into a removed checkout.
 *
 * The message states the link's path and its target, because the repair is to relink
 * rather than to change the card or the lexicon.
 */
export class DanglingWeightsLinkError extends Error {
	readonly linkPath: string
	readonly target: string

	constructor(linkPath: string, target: string) {
		super(
			`[resolveWeights] ${linkPath} is a symlink to ${target}, which does not exist. ` +
				`Re-run the package's \`link-dev-weights.ts\` to relink the overlay.`
		)

		this.name = "DanglingWeightsLinkError"
		this.linkPath = linkPath
		this.target = target
	}
}

/**
 * The `channel:card` keys already warned about for an undeclared lexicon.
 *
 * The card key makes each distinct bundle warn once.
 */
const warnedUndeclaredLexicon = new Set<string>()

/**
 * Returns every version of a lexicon family in a directory, such as `["locality-surface-lexicon-v6.json"]`.
 *
 * The mismatch error lists these files.
 */
async function shippedLexiconGenerations(dir: PathBuilder, prefix: string): Promise<string[]> {
	try {
		const [jsonFiles, binFiles] = await Promise.all([
			Globerator.files("json", { cwd: dir, absolute: false, recursive: false }).toArray(),
			Globerator.files("bin", { cwd: dir, absolute: false, recursive: false }).toArray(),
		])

		return [...jsonFiles, ...binFiles].filter((name) => name.startsWith(prefix)).toSorted()
	} catch {
		return []
	}
}

/**
 * Resolves one evidence lexicon for a weights package from the model card's declaration.
 *
 * 1. When the card declares a file and the package has it, the function returns its path.
 * 2. When the card declares a file and the package has no file of that family, it returns `undefined`.
 * 3. When the card declares a file and the package has a different version,
 *    it throws {@link LexiconVersionMismatchError}.
 * 4. When the card declares no file, it returns the legacy filename if present and warns once.
 *
 * Only the package directory is searched.
 * A fallback to the base package would turn the evidence channels on for every
 * data-only overlay, on locales that were never evaluated with them.
 * An overlay that wants a lexicon must ship its own copy.
 */
export async function resolveEvidenceLexicon(
	channel: EvidenceLexiconChannel,
	packageDir: PathBuilder,
	modelCardPath: string | null
): Promise<string | null> {
	const { prefix, legacy } = EVIDENCE_LEXICON_FAMILIES[channel]
	const declared = (await readRequiredChannels(modelCardPath))?.[channel]?.lexicon

	if (!declared) {
		const legacyBinary = binaryLexiconPathFor(legacy)
		const binaryCandidate = legacyBinary ? resolvePath(packageDir, legacyBinary) : null
		const jsonCandidate = resolvePath(packageDir, legacy)

		const found =
			binaryCandidate && (await pathExists(binaryCandidate))
				? binaryCandidate
				: (await pathExists(jsonCandidate))
					? jsonCandidate
					: null

		const warnKey = `${channel}:${modelCardPath ?? "(no card)"}`

		if (found && !warnedUndeclaredLexicon.has(warnKey)) {
			warnedUndeclaredLexicon.add(warnKey)

			console.error(
				`[resolveWeights] the model-card${modelCardPath ? ` at ${modelCardPath}` : ""} does not name its ` +
					`\`requires.${channel}.lexicon\`, so the ${channel} channel falls back to the legacy filename ` +
					`${legacy}. That is a GUESS about which lexicon generation the model trained against — add the ` +
					`field to the card (#1510).`
			)
		}

		return found
	}

	const declaredBinary = binaryLexiconPathFor(declared)

	if (declaredBinary) {
		const binaryPath = resolvePath(packageDir, declaredBinary)

		if (await pathExists(binaryPath)) {
			return binaryPath
		}
	}

	const declaredPath = resolvePath(packageDir, declared)

	if (await pathExists(declaredPath)) {
		return declaredPath
	}

	if ((await tryStatLink(declaredPath))?.isSymbolicLink()) {
		throw new DanglingWeightsLinkError(declaredPath, await readLink(declaredPath))
	}

	const shipped = await shippedLexiconGenerations(packageDir, prefix)

	// A package with no file of this family lacks the channel.
	if (!shipped.length) return null

	throw new LexiconVersionMismatchError(
		`[resolveWeights] ${channel} lexicon MISMATCH between the model-card and the weights package. The card ` +
			`at ${modelCardPath} declares \`requires.${channel}.lexicon\` = ${stringifyJSON(declared)} — the ` +
			`generation the model TRAINED against — but the package at ${packageDir} ships ` +
			`${shipped.map((name) => stringifyJSON(name)).join(", ")}. Serving a different lexicon generation than ` +
			`training painted is a silent train/serve incongruence (#1510), so this refuses rather than downgrading. ` +
			`Stage ${stringifyJSON(declared)} into the package, or correct the card to name what it actually ships.`
	)
}
