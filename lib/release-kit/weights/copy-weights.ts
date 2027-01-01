// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	newestPostcodePrefixFiles,
	shippedPostcodePrefixName,
} from "@mailwoman/platform-node/asset/postcode-prefix-files"
import { currentSourcePath, dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { pathExists, tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import {
	makeDirectories,
	movePath,
	removePathIfPresent,
	replaceFileAtomically,
	stagingSiblingPath,
} from "@mailwoman/platform-node/fs/writers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import {
	type PairIndexInputs,
	type ReleaseConfig,
	readReleaseConfig,
	repoCommittedSoftFeedSources,
	type SoftFeedRecipe,
} from "@mailwoman/platform-node/repo/release-config"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { PostcodePrefixIndexLookup } from "@mailwoman/postcode/prefix"
import { readWOFSourceIdentity } from "@mailwoman/resolver-wof-sqlite/fst/freshness"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { inspectPairIndexHeader } from "@mailwoman/resolver-wof-sqlite/weights/overlay-linker"
import { resolvePath } from "path-ts"

import { $public } from "#release-kit/env"
import {
	derivedStoreServeViolation,
	derivedWeightsDir,
	derivedWeightsKey,
} from "#release-kit/weights/derived-weights-key"

/**
 * Options for {@linkcode copyWeights}.
 */
export interface CopyWeightsOptions {
	/**
	 * The checkout whose `release.config.json` and committed files supply the sources.
	 * Data-root sources come from the configured data root.
	 */
	repoRoot: string

	/**
	 * The directory that receives the weights workspaces, such as a preflight staging tree.
	 *
	 * @defaultValue `repoRoot`. The option changes only the destinations.
	 */
	destRoot?: string
	log: (line: string) => void
}

/**
 * The weights workspaces that {@linkcode copyWeights} materialized.
 *
 * `skipped` is true when `MAILWOMAN_SKIP_WEIGHTS_COPY` is set.
 */
export interface CopyWeightsReport {
	skipped: boolean
	workspaces: string[]
}

interface MaterializationContext {
	repoRoot: string
	dataRoot: string

	derivedStore: string
	softFeed: SoftFeedRecipe

	repoCommittedSources: Map<string, string>
	sourceLocalitySurface: string | null

	pairIndexByCountry: Record<string, PairIndexInputs>
	log: (line: string) => void
}

async function serveFromDerivedStore(context: MaterializationContext, dir: string, filename: string): Promise<boolean> {
	const cached = resolvePath(context.derivedStore, filename)

	if (!(await pathExists(cached))) return false

	const violation = await derivedStoreServeViolation(filename, cached)

	if (violation) {
		context.log(`derived store POISONED entry evicted → ${filename}: ${violation}`)
		await removePathIfPresent(cached)

		return false
	}

	await replaceFileAtomically(cached, resolvePath(dir, filename))
	context.log(`derived store HIT → ${filename}`)

	return true
}

async function stashDerived(context: MaterializationContext, dir: string, filename: string): Promise<void> {
	const violation = await derivedStoreServeViolation(filename, resolvePath(dir, filename))

	if (violation) {
		context.log(`derived store stash REFUSED for ${filename}: ${violation}`)

		return
	}

	try {
		await makeDirectories(context.derivedStore)
		await replaceFileAtomically(resolvePath(dir, filename), resolvePath(context.derivedStore, filename))
		context.log(`derived store WRITE → ${filename}`)
	} catch (error) {
		context.log(`derived store write skipped for ${filename}: ${String(error)}`)
	}
}

/**
 * Runs a builder that writes `filename` into a staging directory beside `dir`,
 * then renames the result over `dir/filename`.
 *
 * A reader of the destination during the build sees the previous file, never an absent one.
 */
async function buildIntoPlace(dir: string, filename: string, build: (outDir: string) => void): Promise<void> {
	const dest = resolvePath(dir, filename)
	const staging = stagingSiblingPath(dest)

	await makeDirectories(staging)

	try {
		build(staging)

		const built = resolvePath(staging, filename)

		if (!(await pathExists(built))) throw new Error(`the ${filename} builder ran but ${built} was not produced`)

		await movePath(built, dest)
	} finally {
		await removePathIfPresent(staging)
	}
}

/**
 * The weights workspaces {@linkcode copyWeights} writes, in the order it writes them:
 * one per release locale, then each char-path family followed by its overlays.
 */
export function copyWeightsTargets(config: Pick<ReleaseConfig, "locales" | "charWeights">): string[] {
	return [
		...config.locales.map((locale: string) => `packages/neural-weights-${locale}`),
		...Object.entries(config.charWeights ?? {}).flatMap(([family, recipe]) => [
			`packages/neural-weights-${family}`,
			...(recipe.overlays ?? []).map((overlay) => `packages/neural-weights-${overlay}`),
		]),
	]
}

/**
 * Copies or builds the binaries and evidence artifacts of every weights workspace under `destRoot`.
 */
export async function copyWeights({
	repoRoot,
	destRoot = repoRoot,
	log,
}: CopyWeightsOptions): Promise<CopyWeightsReport> {
	if ($public.MAILWOMAN_SKIP_WEIGHTS_COPY) {
		log("copy-weights: MAILWOMAN_SKIP_WEIGHTS_COPY set — skipping.")

		return { skipped: true, workspaces: [] }
	}

	const config = await readReleaseConfig(repoRoot)
	const dataRoot = dataRootPath().toString()
	const softFeed: SoftFeedRecipe = config.softFeed ?? {}

	const context: MaterializationContext = {
		repoRoot,
		dataRoot,
		derivedStore: derivedWeightsDir(await derivedWeightsKey()),
		softFeed,
		repoCommittedSources: repoCommittedSoftFeedSources(repoRoot, softFeed),
		sourceLocalitySurface: softFeed.localitySurfaceLexicon
			? resolvePath(dataRoot, softFeed.localitySurfaceLexicon)
			: null,
		pairIndexByCountry: softFeed.pairIndexByCountry ?? {},
		log,
	}

	const sourceModel = $public.MAILWOMAN_PUBLISH_MODEL ?? resolvePath(dataRoot, config.weights.model)

	const sourceTokenizer =
		$public.MAILWOMAN_PUBLISH_TOKENIZER ??
		(config.weights.tokenizer ? resolvePath(dataRoot, config.weights.tokenizer) : null)

	if (!(await tryStat(sourceModel))) {
		throw new Error(`Missing source model: ${sourceModel}\nSet MAILWOMAN_PUBLISH_MODEL to override.`)
	}

	if (sourceTokenizer && !(await tryStat(sourceTokenizer))) {
		throw new Error(`Missing source tokenizer: ${sourceTokenizer}\nSet MAILWOMAN_PUBLISH_TOKENIZER to override.`)
	}

	const targets: string[] = []

	for (const locale of config.locales) {
		const workspace = `packages/neural-weights-${locale}`

		targets.push(workspace)
		const dir = resolvePath(destRoot, workspace)
		await makeDirectories(dir)
		const modelDest = resolvePath(dir, "model.onnx")

		await replaceFileAtomically(sourceModel, modelDest)

		if (sourceTokenizer) {
			const tokenizerDest = resolvePath(dir, "tokenizer.model")
			await replaceFileAtomically(sourceTokenizer, tokenizerDest)
			log(`copied weights → ${workspace}/{model.onnx,tokenizer.model}`)
		} else {
			log(`copied weights → ${workspace}/model.onnx`)
		}

		await materializeSoftFeed(context, workspace, dir)
		await materializeFST(context, workspace, dir)
		await materializeStreetMorphology(context, workspace, dir)
		await materializePairIndex(context, workspace, dir)
		await materializePostcodePrefix(context, workspace, dir)
	}

	for (const [family, recipe] of Object.entries(config.charWeights ?? {})) {
		const workspace = `packages/neural-weights-${family}`
		const dir = resolvePath(destRoot, workspace)

		await makeDirectories(dir)

		for (const [name, source] of [
			["model.onnx", resolvePath(dataRoot, recipe.model)],
			["char-vocab.json", resolvePath(dataRoot, recipe.charVocab)],
		] as const) {
			if (!(await tryStat(source))) {
				throw new Error(`Missing char-path source for ${family}: ${source}`)
			}

			await replaceFileAtomically(source, resolvePath(dir, name))
		}

		log(`copied char weights → ${workspace}/{model.onnx,char-vocab.json}`)
		targets.push(workspace)

		for (const overlay of recipe.overlays ?? []) {
			const overlayWorkspace = `packages/neural-weights-${overlay}`
			const overlayDir = resolvePath(destRoot, overlayWorkspace)

			await makeDirectories(overlayDir)
			await materializeFST(context, overlayWorkspace, overlayDir)
			targets.push(overlayWorkspace)
		}
	}

	return { skipped: false, workspaces: targets }
}

/**
 * Whether a weights workspace's published `files` array identifies an artifact.
 *
 * The array is the publish contract, so it decides whether a missing source is an
 * absence the workspace states or a materialization that failed.
 * `en-nz` names no per-locale FST, so a skip is correct there and an error is
 * correct for a workspace that identifies one.
 */
async function declaresArtifact(context: MaterializationContext, workspace: string, name: string): Promise<boolean> {
	const manifest = await readPackageJSON(resolvePath(context.repoRoot, workspace, "package.json"))
	const files = manifest.files

	return Array.isArray(files) && files.includes(name)
}

async function materializeFST(context: MaterializationContext, workspace: string, dir: string) {
	const locale = workspace.replace(/^packages\/neural-weights-/, "")
	const name = `fst-${locale}.bin`

	if (!(await declaresArtifact(context, workspace, name))) {
		// An earlier run, or a run against a different declaration, can have left a copy here.
		// The resolution ladder admits a workspace artifact by existence, so one left in
		// place feeds a dev arm a channel no published install includes.
		await removePathIfPresent(resolvePath(dir, name))
		context.log(`copy-weights: ${workspace}/package.json names no ${name} — skipping it`)

		return
	}

	const src = wofDatabaseRoot(context.dataRoot)("fst-per-locale", name)

	if (!(await pathExists(src))) {
		throw new Error(
			`Missing FST for ${locale}: ${src}\n` +
				`${workspace}/package.json names ${name} in its files array, so the published package carries it and ` +
				`a tarball built without it ships a locale whose gazetteer prior has no signal source. ` +
				`Build it with \`mailwoman gazetteer build fst\`, or set MAILWOMAN_DATA_ROOT to a root that has it.`
		)
	}

	await replaceFileAtomically(src, resolvePath(dir, `fst-${locale}.bin`))
	context.log(`copied FST → ${workspace}/fst-${locale}.bin`)
}

async function materializeStreetMorphology(context: MaterializationContext, workspace: string, dir: string) {
	if (!(await declaresArtifact(context, workspace, "fst-street-morphology.bin"))) {
		await removePathIfPresent(resolvePath(dir, "fst-street-morphology.bin"))
		context.log(`copy-weights: ${workspace}/package.json names no fst-street-morphology.bin — skipping it`)

		return
	}

	const src = wofDatabaseRoot(context.dataRoot)("fst-street-morphology.bin")

	if (!(await pathExists(src))) {
		throw new Error(
			`Missing street-morphology FST: ${src}\n` +
				`${workspace}/package.json names fst-street-morphology.bin in its files array, so the published ` +
				`package carries it and the #1315 street-context check has no signal source without it. ` +
				`Build it with \`mailwoman gazetteer build street-morphology\`, or set MAILWOMAN_DATA_ROOT to a ` +
				`root that has it.`
		)
	}

	await replaceFileAtomically(src, resolvePath(dir, "fst-street-morphology.bin"))
	context.log(`copied street-morphology FST → ${workspace}/fst-street-morphology.bin`)
}

async function materializeSoftFeed(context: MaterializationContext, workspace: string, dir: string) {
	for (const [basename, source] of context.repoCommittedSources) {
		if (!(await tryStat(source))) {
			throw new Error(
				`Missing soft-feed lexicon ${basename}: ${source}\nSet the matching softFeed entry in release.config.json.`
			)
		}

		await replaceFileAtomically(source, resolvePath(dir, basename))
		context.log(`copied soft-feed → ${workspace}/${basename}`)
	}

	if (context.sourceLocalitySurface) {
		if (!(await tryStat(context.sourceLocalitySurface))) {
			throw new Error(
				`Missing evidence lexicon: ${context.sourceLocalitySurface}\nSet softFeed.localitySurfaceLexicon in release.config.json.`
			)
		}

		await replaceFileAtomically(context.sourceLocalitySurface, resolvePath(dir, "locality-surface-lexicon-v7.json"))
		context.log(`copied soft-feed → ${workspace}/locality-surface-lexicon-v7.json`)
	}

	const country = workspace.replace(/^packages\/neural-weights-[a-z]+-/, "")
	const dbRel = context.softFeed.postcodeDBByCountry?.[country]

	if (!dbRel) {
		context.log(
			`soft-feed: no postcodeDBByCountry entry for "${country}" — skipping ${workspace}/postcode-${country}.bin`
		)

		return
	}

	const db = dbRel.startsWith("/") ? dbRel : wofDatabaseRoot(context.dataRoot)(dbRel)

	if (!(await pathExists(db))) {
		throw new Error(
			`Missing postcode extract for ${country}: ${db}\nSet MAILWOMAN_DATA_ROOT or softFeed.postcodeDBByCountry.`
		)
	}

	if (await serveFromDerivedStore(context, dir, `postcode-${country}.bin`)) return

	const cli = resolvePath(context.repoRoot, "packages/mailwoman/out/cli/main.js")

	await buildIntoPlace(dir, `postcode-${country}.bin`, (outDir) => {
		const r = spawnProcessSync(
			process.execPath,
			[cli, "gazetteer", "postcode-binary", "--out", outDir, "--locale", `${country.toUpperCase()}:${db}`],
			{ stdio: "inherit" }
		)

		if (r.status !== 0) throw new Error(`gazetteer postcode-binary failed for ${country} (exit ${r.status})`)
	})

	await stashDerived(context, dir, `postcode-${country}.bin`)
	context.log(`built soft-feed → ${workspace}/postcode-${country}.bin`)
}

/**
 * Copies the newest PFX1 postcode-prefix index of each scope the country ships into the workspace.
 *
 * The data root holds dated builds under `postcode-prefix/`, and the copy takes the
 * newest of each scope by modification time under the scope's shipped name.
 * An index whose header records tier `build-local` is refused rather than skipped, because a package
 * whose `files` array lists the file would otherwise publish bytes its license doesn't allow.
 */
async function materializePostcodePrefix(context: MaterializationContext, workspace: string, dir: string) {
	const country = workspace.replace(/^packages\/neural-weights-[a-z]+-/, "")
	const scopes = context.softFeed.postcodePrefixByCountry?.[country]

	if (!scopes?.length) return

	const newest = await newestPostcodePrefixFiles(resolvePath(context.dataRoot, "postcode-prefix"))

	for (const scope of scopes) {
		const shippedName = shippedPostcodePrefixName(scope)
		const source = newest.get(scope)

		if (!source) {
			throw new Error(
				`Missing postcode-prefix index for scope "${scope}" under ${context.dataRoot}/postcode-prefix\n` +
					`Set MAILWOMAN_DATA_ROOT or softFeed.postcodePrefixByCountry.${country}.`
			)
		}

		const header = new PostcodePrefixIndexLookup(new Uint8Array(await readLocalBuffer(source.path))).header

		if (header.tier !== "shipped") {
			throw new Error(
				`postcode-prefix index ${source.path} records tier "${header.tier}" (${header.source}) and cannot ship in ${workspace}`
			)
		}

		await replaceFileAtomically(source.path, resolvePath(dir, shippedName))
		context.log(`copied postcode-prefix → ${workspace}/${shippedName} (built ${header.buildDate})`)
	}
}

/**
 * Remove the store's pair index when its header records a borough database other than `boroughDB`.
 *
 * The store key hashes only the generating code and the committed inputs.
 * An admin database replacement leaves the key unchanged, so a lookup would still
 * return the pair index built from the previous database.
 *
 * The PIX1 header records the md5 of every source the build read, including the admin database.
 */
async function evictPairIndexOfAnotherDatabase(
	context: MaterializationContext,
	filename: string,
	boroughDB: string
): Promise<void> {
	const cached = resolvePath(context.derivedStore, filename)

	if (!(await pathExists(cached))) return

	const { md5 } = await readWOFSourceIdentity(boroughDB)
	const { sourceMD5s } = await inspectPairIndexHeader(cached)

	if (sourceMD5s.includes(md5)) return

	context.log(
		`derived store entry evicted → ${filename}: built from [${sourceMD5s.join(", ")}], ${boroughDB} is ${md5}`
	)

	await removePathIfPresent(cached)
}

async function materializePairIndex(context: MaterializationContext, workspace: string, dir: string) {
	const country = workspace.replace(/^packages\/neural-weights-[a-z]+-/, "")
	const entry = context.pairIndexByCountry[country]

	if (!entry) {
		return
	}

	const source = entry.source ? currentSourcePath(entry.source).toString() : null

	const boroughDB = entry.boroughDB ? resolvePath(wofDatabaseRoot(context.dataRoot), entry.boroughDB) : null

	const pairsJsonl = entry.pairsJsonl
		?.split(",")
		.map((path) => resolvePath(context.repoRoot, path.trim()))
		.join(",")

	const banDir = entry.banDir ? currentSourcePath(entry.banDir).toString() : null

	for (const path of pairsJsonl ? pairsJsonl.split(",") : []) {
		if (!(await pathExists(path))) {
			throw new Error(`Missing pair-index pairs JSONL for ${country}: ${path}`)
		}
	}

	for (const [label, path] of [
		["source CSV", source],
		["borough DB", boroughDB],

		["BAN dir", banDir],
	] as const) {
		if (path && !(await pathExists(path))) {
			throw new Error(
				`Missing pair-index ${label} for ${country}: ${path}\nSet MAILWOMAN_DATA_ROOT or softFeed.pairIndexByCountry.${country}.`
			)
		}
	}

	if (boroughDB) {
		await evictPairIndexOfAnotherDatabase(context, `pair-index-${country}.bin`, boroughDB)
	}

	if (await serveFromDerivedStore(context, dir, `pair-index-${country}.bin`)) return

	const cli = resolvePath(context.repoRoot, "packages/mailwoman/out/cli/main.js")

	await buildIntoPlace(dir, `pair-index-${country}.bin`, (outDir) => {
		const r = spawnProcessSync(
			process.execPath,
			[
				cli,
				"gazetteer",
				"pair-index",
				"--out",
				outDir,
				"--country",
				country,
				"--delta",
				String(entry.delta),
				...(source ? ["--source", source] : []),
				...(entry.transitionBeta ? ["--transition-beta", String(entry.transitionBeta)] : []),
				...(entry.parentDelta ? ["--parent-delta", String(entry.parentDelta)] : []),
				...(boroughDB ? ["--borough-db", boroughDB] : []),
				...(pairsJsonl ? ["--pairs-jsonl", pairsJsonl] : []),
				...(banDir ? ["--ban-dir", banDir] : []),
			],
			{ stdio: "inherit" }
		)

		if (r.status !== 0) throw new Error(`gazetteer pair-index failed for ${country} (exit ${r.status})`)
	})

	await stashDerived(context, dir, `pair-index-${country}.bin`)
	context.log(`built soft-feed → ${workspace}/pair-index-${country}.bin (delta=${entry.delta})`)
}
