// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { POSTCODE_PREFIX_FILE_GLOB, postcodePrefixScopeOf } from "@mailwoman/core/asset/postcode-prefix-files"
import { cacheRootPathBuilder, databaseRootPath, dataRootPath, weightsOverlayPath } from "@mailwoman/core/data-root"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/core/module/resolve-from"
import { tryResolvePackageDirectory } from "@mailwoman/core/module/resolvers"
import { basename, dirname, PathBuilder, type PathBuilderLike, resolvePath, resolvePathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { scriptFamilyBase } from "#input/char-encoder"
import type { EncoderDescriptor } from "#input/char-encoder"
import { PlacetypeCensusLookup } from "#placetype/census"
import { packageHasBinaries, readEncoderFromModelCard, resolveCharVocab } from "#weights/channels"
import { DEFAULT_WEIGHTS_LOCALE } from "#weights/families"
import { resolveEvidenceLexicon } from "#weights/lexicon"

/**
 * The user-level cache root that `mailwoman parse --download-weights` installs into.
 */
export const weightsCacheDir = cacheRootPathBuilder("weights")

/**
 * Returns the overlay directory for one locale.
 */
export function weightsOverlayDir(locale: Intl.UnicodeBCP47LocaleIdentifier): PathBuilder {
	return weightsOverlayPath(locale)
}

/**
 * Returns the weights package name for a locale tag, lowercased to match the package naming convention.
 */
export function weightsPackageName(locale?: Intl.UnicodeBCP47LocaleIdentifier): string {
	return `@mailwoman/neural-weights-${(locale ?? DEFAULT_WEIGHTS_LOCALE).toLowerCase()}`
}

/**
 * Returns the npm `--prefix` install directory of a locale's weights package under `cacheRoot`.
 *
 * It doesn't check that the directory exists.
 */
export function weightsCachePackageDir(cacheRoot: PathBuilderLike, locale?: string): PathBuilder {
	const normalized = PathBuilder.from(cacheRoot)

	return normalized("node_modules", weightsPackageName(locale))
}

/**
 * Options for {@link resolveWeights}.
 *
 * The `cacheRoot` option confines resolution to that cache.
 * A supplied `modelPath` with a tokenizer or character vocabulary skips package lookup.
 */
export interface ResolveWeightsOpts {
	/**
	 * The locale tag that selects the weights package.
	 *
	 * @defaultValue `en-us`
	 */
	locale?: string

	/**
	 * An explicit `model.onnx` path.
	 */
	modelPath?: PathBuilderLike

	/**
	 * An explicit `tokenizer.model` path.
	 */
	tokenizerPath?: PathBuilderLike

	/**
	 * An explicit `char-vocab.json` path for character-input models.
	 */
	charVocabPath?: PathBuilderLike

	/**
	 * An explicit `model-card.json` path used with explicit model paths.
	 *
	 * @defaultValue a card beside `modelPath`.
	 */
	modelCardPath?: PathBuilderLike

	/**
	 * An unused option. {@link resolveWeights} finds the base card through the
	 * package's `mailwoman.baseWeights` declaration.
	 */
	baseModelCardPath?: string

	/**
	 * The serving tier.
	 *
	 * The `pocket` tier omits every lexicon and keeps only the postcode anchor.
	 *
	 * @defaultValue `server`
	 */
	tier?: "server" | "pocket"

	/**
	 * A weights cache root.
	 *
	 * When set, resolution uses only that cache and throws if the locale's package isn't installed there.
	 */
	cacheRoot?: PathBuilderLike | null

	/**
	 * The data-root overlay directory to probe instead of the default one.
	 */
	overlayRoot?: PathBuilderLike

	/**
	 * The directory to probe for the installed-package rung instead of module resolution.
	 *
	 * It uses the npm `--prefix` layout, so the rung
	 * reads `<root>/node_modules/@mailwoman/neural-weights-<locale>`.
	 * A root without that directory resolves as though no package were installed.
	 *
	 * The ladder admits an artifact by existence, and the installed package sits
	 * ahead of the overlay and the cache.
	 * Whether the workspace package holds binaries depends on whether
	 * `mwops release copy-weights` ran on the machine.
	 *
	 * A test or a diagnostic that asserts which rung answered sets this option,
	 * so its result depends on its own fixture.
	 * A serving path leaves it unset.
	 */
	installedPackageRoot?: PathBuilderLike
}

/**
 * The kind of directory a resolved weights artifact came from, as reported in {@link WeightsArtifactReport}.
 */
export const WeightsOrigin = {
	Explicit: "explicit",

	Package: "package",

	Base: "base",

	Overlay: "overlay",

	Cache: "cache",
} as const

/**
 * One {@link WeightsOrigin} value.
 */
export type WeightsOrigin = (typeof WeightsOrigin)[keyof typeof WeightsOrigin]

/**
 * The resolved path and origin of one artifact.
 */
export interface WeightsArtifactReport {
	name: string
	path: PathBuilderLike | null
	origin: WeightsOrigin | null
}

/**
 * The weights files that {@link resolveWeights} located.
 */
export interface ResolvedWeights {
	modelPath: string

	/**
	 * The SentencePiece model path.
	 * A character-input model uses `charVocabPath` instead.
	 */
	tokenizerPath: string
	encoder: EncoderDescriptor
	charVocabPath?: string

	/**
	 * The resolved `model-card.json`, which may come from the base package when the locale package has none.
	 */
	modelCardPath?: string | null

	/**
	 * The base package's `model-card.json`, present only when it exists and differs from `modelCardPath`.
	 */
	baseModelCardPath?: string

	/**
	 * The `crf-transitions.json` beside the model, or `null` for a bundle trained without a CRF.
	 */
	crfTransitionsPath?: string | null

	/**
	 * The `semi-crf-transitions.json` beside the model, when present.
	 */
	semiCRFTransitionsPath?: string

	/**
	 * The postcode anchor source.
	 *
	 * `binary` is true for a `postcode-<cc>.bin` and false for an `anchor-lookup.json`.
	 */
	anchorLookupPath?: { path: string; binary: boolean }

	/**
	 * The gazetteer lexicon, present when it exists and the tier isn't `pocket`.
	 */
	gazetteerLexiconPath?: string

	/**
	 * The country-surface lexicon, present when it exists and the tier isn't `pocket`.
	 */
	countryLexiconPath?: string

	/**
	 * The street-type evidence lexicon, present when it exists and the tier isn't `pocket`.
	 */
	streetTypeLexiconPath?: string

	/**
	 * The locality-surface evidence lexicon, present when it exists and the tier isn't `pocket`.
	 */
	localitySurfaceLexiconPath?: string

	/**
	 * The per-locale gazetteer FST, when present.
	 */
	fstPath?: string

	/**
	 * The street-morphology FST from the package or, failing that, from the base package.
	 */
	streetMorphologyPath?: string

	/**
	 * The placetype-pair index for the locale's country, when present.
	 */
	pairIndexPath?: string

	/**
	 * The PFX1 postcode-prefix indexes the package ships, `postcode-prefix-<scope>.bin`, when present.
	 *
	 * The anchor-region prior reads them.
	 */
	postcodePrefixPaths?: string[]

	/**
	 * The location that supplied the weights, such as `package:…`, `overlay:…`, `cache:…` or `explicit`.
	 *
	 * The suffix `+base` means the base package supplied some files.
	 */
	source: string

	/**
	 * The package directory that sibling artifacts were resolved against.
	 * It is absent for explicit paths.
	 */
	packageDir?: PathBuilder

	/**
	 * Every probed artifact with its resolved path and origin, including those not found.
	 */
	artifacts: WeightsArtifactReport[]
}

function originOf(
	path: PathBuilderLike | null,
	dirs: Partial<Record<WeightsOrigin, PathBuilderLike | undefined | null>>
): WeightsOrigin | null {
	if (!path) return null

	const parent: string = resolvePath(dirname(path))

	for (const [origin, dir] of Object.entries(dirs)) {
		const candidate: string = resolvePath(dir ?? "")

		if (dir && candidate === parent) {
			return origin as WeightsOrigin
		}
	}

	return null
}

function buildArtifactReport(
	entries: ReadonlyArray<readonly [name: string, path: PathBuilderLike | null | undefined]>,
	dirs: Partial<Record<WeightsOrigin, PathBuilderLike | null | undefined>>
): WeightsArtifactReport[] {
	return entries.map(([name, path]) => ({ name, path: path ?? null, origin: originOf(path ?? null, dirs) }))
}

type ExplicitPathOpts = Omit<ResolveWeightsOpts, "modelPath" | "tokenizerPath" | "charVocabPath" | "modelCardPath"> & {
	modelPath?: string
	tokenizerPath?: string
	charVocabPath?: string
	modelCardPath?: string
}

/**
 * Locates the model, tokenizer and companion artifacts for a locale.
 *
 * It tries explicit paths, the installed package, the data-root overlay, the download cache
 * and the locale's script-family base, in that order.
 * When none has the model binaries, it throws and lists the probed locations.
 */
export async function resolveWeights(input: ResolveWeightsOpts): Promise<ResolvedWeights> {
	const opts: ExplicitPathOpts = {
		...input,
		modelPath: input.modelPath?.toString(),
		tokenizerPath: input.tokenizerPath?.toString(),
		charVocabPath: input.charVocabPath?.toString(),
		modelCardPath: input.modelCardPath?.toString(),
	}

	const tried: PathBuilder[] = []

	if (opts.modelPath) {
		const coLocatedCard = resolvePath(dirname(opts.modelPath), "model-card.json")
		const modelCardPath = opts.modelCardPath ?? ((await pathExists(coLocatedCard)) ? coLocatedCard : null)
		const encoder = await readEncoderFromModelCard(modelCardPath ?? null)

		if (opts.tokenizerPath || opts.charVocabPath || encoder.kind === "byte-stem") {
			if (!(await pathExists(opts.modelPath))) {
				throw new Error(`Explicit modelPath does not exist: ${opts.modelPath}`)
			}

			if (opts.tokenizerPath && !(await pathExists(opts.tokenizerPath))) {
				throw new Error(`Explicit tokenizerPath does not exist: ${opts.tokenizerPath}`)
			}

			if (opts.charVocabPath && !(await pathExists(opts.charVocabPath))) {
				throw new Error(`Explicit charVocabPath does not exist: ${opts.charVocabPath}`)
			}

			if (encoder.kind === "char" && !opts.charVocabPath) {
				throw new Error(
					`The card at ${modelCardPath ?? "(none)"} declares a char encoder; pass charVocabPath beside modelPath`
				)
			}

			if (encoder.kind === "sentencepiece" && !opts.tokenizerPath) {
				throw new Error(
					`The card at ${modelCardPath ?? "(none)"} declares no char encoder; pass tokenizerPath beside modelPath`
				)
			}

			const vocabArtifact: [string, string | undefined] | null =
				encoder.kind === "char"
					? ["char-vocab.json", opts.charVocabPath]
					: encoder.kind === "sentencepiece"
						? ["tokenizer.model", opts.tokenizerPath]
						: null

			const modelDir = dirname(opts.modelPath)
			const explicitCRF = resolvePath(modelDir, "crf-transitions.json")
			const crfTransitionsPath = (await pathExists(explicitCRF)) ? explicitCRF : null
			const explicitSemiCRF = resolvePath(modelDir, "semi-crf-transitions.json")
			const semiCRFTransitionsPath = (await pathExists(explicitSemiCRF)) ? explicitSemiCRF : null

			return {
				modelPath: opts.modelPath,
				tokenizerPath: opts.tokenizerPath ?? resolvePath(modelDir, "tokenizer.model"),
				encoder,
				...(opts.charVocabPath ? { charVocabPath: opts.charVocabPath } : {}),
				modelCardPath,
				crfTransitionsPath,
				...(semiCRFTransitionsPath ? { semiCRFTransitionsPath } : {}),
				source: "explicit",
				artifacts: buildArtifactReport(
					[
						["model.onnx", opts.modelPath],
						...(vocabArtifact ? [vocabArtifact] : []),
						["model-card.json", modelCardPath],
						["crf-transitions.json", crfTransitionsPath],
						["semi-crf-transitions.json", semiCRFTransitionsPath],
					],
					{
						[WeightsOrigin.Explicit]: modelDir,
						...(modelCardPath ? { [WeightsOrigin.Package]: dirname(modelCardPath) } : {}),
					}
				),
			}
		}
	}

	const locale = (opts.locale ?? DEFAULT_WEIGHTS_LOCALE).toLowerCase()
	const packageName = weightsPackageName(locale)

	const cacheDir = weightsCachePackageDir(opts.cacheRoot ?? weightsCacheDir(), locale)

	const cacheHasBinaries = async () => packageHasBinaries(cacheDir)

	if (opts.cacheRoot) {
		if (!(await pathExists(cacheDir))) {
			tried.push(cacheDir)

			throw new Error(
				`Could not resolve ${packageName} from the explicit weights cache.\n` +
					`The cache carries no ${packageName} install at ${cacheDir}, and an explicit cache is an ` +
					`isolation boundary — resolution never falls back to installed or workspace packages.\n` +
					`Install into the cache (npm --prefix layout, e.g. \`mailwoman parse --download-weights\`), ` +
					`or drop the explicit cache root.`
			)
		}

		return resolveFromPackageDir(cacheDir, locale, opts, `cache:${packageName}`, tried)
	}

	let emptyPackageDir: PathBuilder | null = null

	const installedDir = opts.installedPackageRoot
		? weightsCachePackageDir(opts.installedPackageRoot, locale)
		: tryResolvePackageDirectory(packageName)

	if (installedDir && (await pathExists(installedDir))) {
		try {
			return await resolveFromPackageDir(installedDir, locale, opts, `package:${packageName}`, tried)
		} catch (error) {
			if (error instanceof Error && error.message.includes("missing model files")) {
				emptyPackageDir = installedDir
			}
		}
	}

	const overlayDir = opts.overlayRoot ? resolvePathBuilder(opts.overlayRoot, locale) : weightsOverlayDir(locale)

	if (await pathExists(overlayDir)) {
		try {
			return await resolveFromPackageDir(overlayDir, locale, opts, `overlay:${locale}`, tried)
		} catch (error) {
			if (!(error instanceof Error) || !error.message.includes("missing model files")) throw error
		}
	}

	if (await cacheHasBinaries()) {
		return resolveFromPackageDir(cacheDir, locale, opts, `cache:${packageName}`, tried)
	}

	const familyBase = scriptFamilyBase(locale)

	if (familyBase && familyBase !== locale) {
		const resolved = await resolveWeights({ ...opts, locale: familyBase })

		return { ...resolved, source: `${resolved.source} (script-family base for ${locale})` }
	}

	throw new Error(
		`Could not resolve ${packageName}.\n` +
			(emptyPackageDir
				? `The package IS installed at ${emptyPackageDir} but ships no model.onnx/tokenizer.model — the ` +
					"ordinary state of a dev checkout, where the binaries are not in git.\n"
				: `Install it via: npm install ${packageName}\n`) +
			`Also probed the data-root overlay: ${overlayDir}\n` +
			`Also probed the weights cache: ${cacheDir}\n` +
			`Or run \`mailwoman parse --download-weights\`, or pass --model + --tokenizer with explicit paths.`
	)
}

async function resolveFromPackageDir(
	packageDir: PathBuilder,
	locale: Intl.UnicodeBCP47LocaleIdentifier,
	opts: ExplicitPathOpts,
	source: string,
	tried: PathBuilderLike[]
): Promise<ResolvedWeights> {
	let modelPath = opts.modelPath ?? resolvePath(packageDir, "model.onnx")
	let tokenizerPath = opts.tokenizerPath ?? resolvePath(packageDir, "tokenizer.model")

	const baseDir = await resolveBaseWeightsDir(packageDir, locale, opts.cacheRoot != null)
	let inheritsGraph = false

	if (!opts.modelPath) {
		const baseModel = baseDir ? resolvePath(baseDir, "model.onnx") : null

		if (baseDir && baseModel && (await pathExists(baseModel))) {
			modelPath = baseModel
			inheritsGraph = true

			if (!opts.tokenizerPath) {
				tokenizerPath = resolvePath(baseDir, "tokenizer.model")
			}

			source = `${source}+base`
		}
	}

	const modelCardCandidate = resolvePath(packageDir, "model-card.json")
	const baseModelCardCandidate = baseDir ? resolvePath(baseDir, "model-card.json") : null

	// The encoder describes the graph, so an inherited graph's encoder is the one its base card declares.
	const encoder = await readEncoderFromModelCard(
		!inheritsGraph && (await pathExists(modelCardCandidate)) ? modelCardCandidate : (baseModelCardCandidate ?? null)
	)

	const charVocabPath = encoder.kind === "char" ? await resolveCharVocab(packageDir, baseDir, encoder.charVocab) : null

	if (encoder.kind === "byte-stem") {
		tried.push(modelPath)
	} else {
		tried.push(modelPath, charVocabPath ?? tokenizerPath)
	}

	const missingVocab = encoder.kind !== "byte-stem" && !(await pathExists(charVocabPath ?? tokenizerPath))

	if (!(await pathExists(modelPath)) || missingVocab) {
		throw new Error(
			`Weights package resolved at ${packageDir} but is missing model files.\n` +
				`Tried:\n  ${tried.join("\n  ")}\n` +
				`Run the package's own \`link-dev-weights.ts\` to symlink dev weights, ` +
				`or pass --model + --tokenizer (or --char-vocab) with explicit paths.`
		)
	}

	const modelCardPath = (await pathExists(modelCardCandidate))
		? modelCardCandidate
		: baseModelCardCandidate && (await pathExists(baseModelCardCandidate))
			? baseModelCardCandidate
			: null

	if (!(await pathExists(modelCardCandidate)) && modelCardPath && !source.endsWith("+base")) {
		source = `${source}+base`
	}

	const resolvedBaseModelCardPath =
		baseModelCardCandidate && (await pathExists(baseModelCardCandidate)) && baseModelCardCandidate !== modelCardPath
			? baseModelCardCandidate
			: null

	const crfCandidate = resolvePath(packageDir, "crf-transitions.json")
	const baseCRFCandidate = baseDir ? resolvePath(baseDir, "crf-transitions.json") : null

	const crfTransitionsPath = (await pathExists(crfCandidate))
		? crfCandidate
		: baseCRFCandidate && (await pathExists(baseCRFCandidate))
			? baseCRFCandidate
			: null

	const semiCRFCandidate = resolvePath(packageDir, "semi-crf-transitions.json")
	const baseSemiCRFCandidate = baseDir ? resolvePath(baseDir, "semi-crf-transitions.json") : null

	const semiCRFTransitionsPath = (await pathExists(semiCRFCandidate))
		? semiCRFCandidate
		: baseSemiCRFCandidate && (await pathExists(baseSemiCRFCandidate))
			? baseSemiCRFCandidate
			: null

	const country = locale.split("-")[1] ?? ""
	const anchorLookupPath = await resolveAnchorLookupSibling(packageDir, country)

	const gazetteerBinaryCandidate = resolvePath(packageDir, "anchor-lexicon-v1.bin")
	const gazetteerCandidate = resolvePath(packageDir, "anchor-lexicon-v1.json")

	const gazetteerLexiconPath =
		opts.tier === "pocket"
			? undefined
			: (await pathExists(gazetteerBinaryCandidate))
				? gazetteerBinaryCandidate
				: (await pathExists(gazetteerCandidate))
					? gazetteerCandidate
					: null

	const countryBinaryCandidate = resolvePath(packageDir, "country-surface-lexicon-v1.bin")
	const countryCandidate = resolvePath(packageDir, "country-surface-lexicon-v1.json")

	const countryLexiconPath =
		opts.tier === "pocket"
			? undefined
			: (await pathExists(countryBinaryCandidate))
				? countryBinaryCandidate
				: (await pathExists(countryCandidate))
					? countryCandidate
					: null

	const streetTypeLexiconPath =
		opts.tier === "pocket" ? undefined : await resolveEvidenceLexicon("street_type", packageDir, modelCardPath ?? null)

	const localitySurfaceLexiconPath =
		opts.tier === "pocket"
			? undefined
			: await resolveEvidenceLexicon("locality_surface", packageDir, modelCardPath ?? null)

	const pairIndexPath = await resolvePairIndexSibling(packageDir, country)
	const postcodePrefixPaths = await resolvePostcodePrefixSiblings(packageDir)

	const fstCandidate = resolvePath(packageDir, `fst-${locale}.bin`)
	const fstPath = (await pathExists(fstCandidate)) ? fstCandidate : null

	const morphologyCandidate = resolvePath(packageDir, "fst-street-morphology.bin")
	const baseMorphologyCandidate = baseDir ? resolvePath(baseDir, "fst-street-morphology.bin") : null

	const streetMorphologyPath = (await pathExists(morphologyCandidate))
		? morphologyCandidate
		: baseMorphologyCandidate && (await pathExists(baseMorphologyCandidate))
			? baseMorphologyCandidate
			: null

	const rungOrigin: WeightsOrigin = source.startsWith("overlay")
		? WeightsOrigin.Overlay
		: source.startsWith("cache")
			? WeightsOrigin.Cache
			: WeightsOrigin.Package

	const artifacts = buildArtifactReport(
		[
			["model.onnx", modelPath],
			...(encoder.kind === "char"
				? ([["char-vocab.json", charVocabPath]] as const)
				: encoder.kind === "sentencepiece"
					? ([["tokenizer.model", tokenizerPath]] as const)
					: ([] as const)),
			["model-card.json", modelCardPath],
			["crf-transitions.json", crfTransitionsPath],
			["semi-crf-transitions.json", semiCRFTransitionsPath],
			[anchorLookupPath ? basename(anchorLookupPath.path) : `postcode-${country}.bin`, anchorLookupPath?.path],
			["anchor-lexicon-v1.json", gazetteerLexiconPath],
			["country-surface-lexicon-v1.json", countryLexiconPath],
			[streetTypeLexiconPath ? basename(streetTypeLexiconPath) : "street-type-lexicon.json", streetTypeLexiconPath],
			[
				localitySurfaceLexiconPath ? basename(localitySurfaceLexiconPath) : "locality-surface-lexicon.json",
				localitySurfaceLexiconPath,
			],
			[`pair-index-${country}.bin`, pairIndexPath],
			...postcodePrefixPaths.map((path): [string, string] => [basename(path), path]),
			[`fst-${locale}.bin`, fstPath],
			["fst-street-morphology.bin", streetMorphologyPath],
		],
		{ [rungOrigin]: packageDir, [WeightsOrigin.Base]: baseDir }
	)

	return {
		modelPath,
		tokenizerPath,
		encoder,
		...(charVocabPath ? { charVocabPath } : {}),
		modelCardPath,
		packageDir,
		artifacts,
		...(resolvedBaseModelCardPath ? { baseModelCardPath: resolvedBaseModelCardPath } : {}),
		crfTransitionsPath,
		...(semiCRFTransitionsPath ? { semiCRFTransitionsPath } : {}),
		...(anchorLookupPath ? { anchorLookupPath } : {}),
		...(gazetteerLexiconPath ? { gazetteerLexiconPath } : {}),
		...(countryLexiconPath ? { countryLexiconPath } : {}),
		...(pairIndexPath ? { pairIndexPath } : {}),
		...(postcodePrefixPaths.length ? { postcodePrefixPaths } : {}),
		...(fstPath ? { fstPath } : {}),
		...(streetMorphologyPath ? { streetMorphologyPath } : {}),
		...(streetTypeLexiconPath ? { streetTypeLexiconPath } : {}),
		...(localitySurfaceLexiconPath ? { localitySurfaceLexiconPath } : {}),
		source,
	}
}

async function resolveAnchorLookupSibling(
	packageDir: PathBuilderLike,
	country: string
): Promise<{ path: string; binary: boolean } | null> {
	if (country) {
		const binary = resolvePath(packageDir, `postcode-${country}.bin`)

		if (await pathExists(binary)) return { path: binary, binary: true }
	}

	const json = resolvePath(packageDir, "anchor-lookup.json")

	if (await pathExists(json)) return { path: json, binary: false }

	return null
}

/**
 * Returns the `postcode-prefix-<scope>.bin` files in a package directory, sorted by name.
 */
async function resolvePostcodePrefixSiblings(packageDir: PathBuilder): Promise<string[]> {
	const names = await Globerator.from(POSTCODE_PREFIX_FILE_GLOB, { cwd: packageDir.toString() }).toArray()

	return names
		.filter((name) => postcodePrefixScopeOf(name) !== null)
		.toSorted()
		.map((name) => resolvePath(packageDir, name))
}

async function resolvePairIndexSibling(packageDir: PathBuilder, country: string): Promise<string | null> {
	if (!country) return null

	const candidate = resolvePath(packageDir, `pair-index-${country}.bin`)

	return (await pathExists(candidate)) ? candidate : null
}

/**
 * Returns the build-local `placetype-census-<cc>.bin` path under the data root
 * for `country`, or `null` when it is absent.
 */
export async function resolvePlacetypeCensusPath(country: string): Promise<PathBuilder | null> {
	if (!country) return null

	const candidate = databaseRootPath(dataRootPath())("wof", `placetype-census-${country.toLowerCase()}.bin`)

	return (await pathExists(candidate)) ? candidate : null
}

/**
 * Loads the placetype census for `country`.
 *
 * It returns `null` when the file is absent, unreadable or built for another country.
 */
export async function loadPlacetypeCensus(
	country: string,
	explicitPath?: PathBuilderLike
): Promise<PlacetypeCensusLookup | null> {
	const path = explicitPath ?? (await resolvePlacetypeCensusPath(country))

	if (!path) return null

	try {
		const census = new PlacetypeCensusLookup(new Uint8Array(await readLocalBuffer(path)))

		if (census.country === country) return census

		console.warn(
			`[mailwoman/neural] placetype-census country "${census.country}" (${path}) does not match the resolved ` +
				`locale's country "${country}" — skipping the census observability probe.`
		)
	} catch (error) {
		console.error(`[mailwoman/neural] failed to parse ${path}: ${(error as Error).message}`)
	}

	return null
}

async function resolveBaseWeightsDir(
	packageDir: PathBuilderLike,
	locale?: Intl.UnicodeBCP47LocaleIdentifier,
	cacheRootIsExplicit = false
): Promise<PathBuilder | null> {
	try {
		const declarationDir = (await pathExists(resolvePath(packageDir, "package.json")))
			? packageDir
			: locale
				? tryResolvePackageDirectory(weightsPackageName(locale))
				: null

		if (!declarationDir) return null

		const { mailwoman } = await readPackageJSON(resolvePath(declarationDir, "package.json"))
		const base = mailwoman?.baseWeights

		if (typeof base !== "string" || !base) return null

		const siblingBaseDir = resolvePathBuilder(dirname(packageDir), base.split("/").at(-1)!)

		if (await pathExists(resolvePath(siblingBaseDir, "package.json"))) return siblingBaseDir

		if (cacheRootIsExplicit) return null

		const basePackageDir = tryResolvePackageDirectory(base)

		const baseLocale = base.replace("@mailwoman/neural-weights-", "")
		const baseOverlay = weightsOverlayDir(baseLocale)

		if (packageDir !== declarationDir && (await pathExists(resolvePath(baseOverlay, "model.onnx")))) return baseOverlay

		return basePackageDir
	} catch {
		return null
	}
}
