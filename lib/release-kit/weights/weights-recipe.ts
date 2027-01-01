// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `release.config.json`'s `weights` + `softFeed` blocks, resolved to absolute paths —
 *   the one reader of the dev/release weights recipe.
 *
 *   Each key has its own base directory.
 *   The JSON doesn't record that choice.
 *
 *   The model and tokenizer resolve against the data root.
 *   Three of the four lexicons resolve against the repo.
 *
 *   They're generated and committed.
 *   `localitySurfaceLexicon` resolves against the data root because it is built.
 *
 *   The postcode databases resolve under the data root's `wof/`.
 *   A reader that guessed one rule would silently resolve four of the seven
 *   artifact classes to nonexistent paths.
 */

import {
	newestPostcodePrefixFiles,
	shippedPostcodePrefixName,
} from "@mailwoman/platform-node/asset/postcode-prefix-files"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import {
	readReleaseConfig,
	repoCommittedSoftFeedSources,
	type SoftFeedRecipe,
} from "@mailwoman/platform-node/repo/release-config"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { resolvePath, type PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * A file the recipe names that can be materialized by copying or linking it.
 *
 * `shippedName` is the filename the artifact must have in a weights directory rather than
 * its source basename: `resolveFromPackageDir` finds siblings by fixed name, so an artifact
 * placed under its source name resolves to no path and reports absence rather than failing.
 */
export interface LinkableArtifact {
	shippedName: string
	sourcePath: PathBuilderLike
}

/**
 * An artifact the recipe names that must be built rather than copied.
 *
 * This type stays separate from {@link LinkableArtifact}.
 * A consumer that treated it as linkable would place a database where the resolver expects a binary.
 *
 * The resolver would then report the database as missing instead of reporting its wrong type.
 */
export interface BuildableArtifact {
	shippedName: string
	/**
	 * The build's input, resolved, or `""` when the build takes several inputs
	 * and per-country tuning rather than one path.
	 *
	 * Empty means "this build is owed", never "the input is missing".
	 */
	inputPath: string
	/**
	 * The CLI verb that produces `shippedName` from `inputPath`, for a consumer
	 * that reports what it didn't build.
	 */
	buildCommand: string
}

export interface WeightsRecipe {
	locales: string[]
	model: string
	tokenizer: string | null
	lineage: string | null
	softFeed: SoftFeedRecipe
	/**
	 * Files this recipe names for a locale.
	 *
	 * Absent entries are omitted, so a release that ships without a channel is a
	 * supported lean install rather than an error.
	 */
	linkableFor: (locale: string) => LinkableArtifact[]
	/**
	 * Whether the locale's package declares `mailwoman.baseWeights`.
	 *
	 * `resolveWeights` takes the declared base's graph over a file in the overlay directory,
	 * so a `model.onnx` linked into such a weights overlay is never read and goes stale.
	 * The recipe lists no graph or tokenizer for it.
	 */
	inheritsBase: (locale: string) => boolean
	/**
	 * Artifacts this recipe names for a locale that a build step must produce, reported
	 * rather than silently skipped so a consumer can say which channels a directory will lack.
	 */
	buildableFor: (locale: string) => BuildableArtifact[]
}

/**
 * Whether `packages/neural-weights-<locale>/package.json` declares `mailwoman.baseWeights`.
 *
 * A locale without a package directory under `repoRoot` is read as declaring no base.
 */
async function declaresBaseWeights(repoRoot: PathBuilder, locale: string): Promise<boolean> {
	const manifest = repoRoot("packages", `neural-weights-${locale.toLowerCase()}`, "package.json")

	if (!(await pathExists(manifest))) return false

	const { mailwoman } = await readLocalJSONFile<{ mailwoman?: { baseWeights?: unknown } }>(manifest)

	return typeof mailwoman?.baseWeights === "string" && mailwoman.baseWeights.length > 0
}

/**
 * Read and resolve the recipe.
 *
 * `overrides` contains the publish-time environment escapes and their dev twins,
 * so a caller experimenting with a non-default model passes it here rather than each
 * consumer re-reading the environment and disagreeing about precedence.
 */
export async function readWeightsRecipe(
	repoRoot: PathBuilder,
	dataRoot: PathBuilder,
	overrides: { model?: string; tokenizer?: string } = {}
): Promise<WeightsRecipe> {
	const config = await readReleaseConfig(repoRoot)
	const softFeed = config.softFeed ?? {}

	const model = overrides.model ?? resolvePath(dataRoot, config.weights.model)

	const tokenizer =
		overrides.tokenizer ?? (config.weights.tokenizer ? resolvePath(dataRoot, config.weights.tokenizer) : null)

	// `copy-weights.ts` lets an absolute config entry pass through.
	// This match keeps the two readers from disagreeing about what a leading slash means.
	const underDataRoot = (rel: string, base: PathBuilder = dataRoot): string =>
		rel.startsWith("/") ? rel : resolvePath(base, rel)

	const inheriting = new Set<string>()

	for (const locale of config.locales) {
		if (await declaresBaseWeights(repoRoot, locale)) {
			inheriting.add(locale.toLowerCase())
		}
	}

	const inheritsBase = (locale: string): boolean => inheriting.has(locale.toLowerCase())

	// The newest dated index of each scope, read once so every locale's list resolves to the same file.
	const postcodePrefixFiles = await newestPostcodePrefixFiles(resolvePath(dataRoot, "postcode-prefix"))

	const linkableFor = (locale: string): LinkableArtifact[] => {
		const out: LinkableArtifact[] = inheritsBase(locale)
			? []
			: [
					{ shippedName: "model.onnx", sourcePath: model },
					...(tokenizer ? [{ shippedName: "tokenizer.model", sourcePath: tokenizer }] : []),
				]

		// Repo-relative: generated and committed, so they travel with the checkout.
		for (const [shippedName, sourcePath] of repoCommittedSoftFeedSources(repoRoot, softFeed)) {
			out.push({ shippedName, sourcePath })
		}

		// Data-root-relative: built and never in git, the asymmetry with the committed lexicons above.
		if (softFeed.localitySurfaceLexicon) {
			out.push({
				shippedName: "locality-surface-lexicon-v7.json",
				sourcePath: underDataRoot(softFeed.localitySurfaceLexicon),
			})
		}

		// The FSTs are DEV-only: `release.config.json` doesn't name them and `copy-weights.ts`
		// doesn't ship them, so their absence isn't a lean install.
		// It silently resolves the gazetteer and street-context priors off, a scoring change with no error.
		out.push(
			{
				shippedName: `fst-${locale}.bin`,
				sourcePath: wofDatabaseRoot(dataRoot)("fst-per-locale", `fst-${locale}.bin`),
			},
			{
				shippedName: "fst-street-morphology.bin",
				sourcePath: wofDatabaseRoot(dataRoot)("fst-street-morphology.bin"),
			}
		)

		// Shipped under the scope's name: the data root keeps dated builds, the package keeps one file.
		const country = locale.split("-")[1]?.toLowerCase() ?? ""

		for (const scope of softFeed.postcodePrefixByCountry?.[country] ?? []) {
			const file = postcodePrefixFiles.get(scope)

			if (file) {
				out.push({ shippedName: shippedPostcodePrefixName(scope), sourcePath: file.path })
			}
		}

		return out
	}

	const buildableFor = (locale: string): BuildableArtifact[] => {
		const country = locale.split("-")[1]?.toLowerCase() ?? ""

		if (!country) return []

		const out: BuildableArtifact[] = []
		const postcodeDB = softFeed.postcodeDBByCountry?.[country]

		if (postcodeDB) {
			out.push({
				shippedName: `postcode-${country}.bin`,
				inputPath: underDataRoot(postcodeDB, wofDatabaseRoot(dataRoot)),
				buildCommand: "mailwoman gazetteer postcode-binary",
			})
		}

		// Presence rather than a path: the pair-index entries are heterogeneous —
		// `gb` names a `source`, `us` only a `boroughDB`, and each country has its own tuning —
		// and the build that reads them lives in `buildPairIndexOverlay`.
		// Report that a build is owed and leave it where it lives.
		if (softFeed.pairIndexByCountry?.[country]) {
			out.push({
				shippedName: `pair-index-${country}.bin`,
				inputPath: "",
				buildCommand: `${locale}'s scripts/link-dev-weights.ts (buildPairIndexOverlay)`,
			})
		}

		return out
	}

	return {
		locales: config.locales,
		model,
		tokenizer,
		lineage: config.weights.lineage || null,
		softFeed,
		linkableFor,
		inheritsBase,
		buildableFor,
	}
}
