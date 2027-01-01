// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Synchronizes Mailwoman model releases to public Hugging Face Hub model repositories
 * and plans retention pruning for superseded staging directories in the Hugging Face bucket.
 */

import { readLocalJSONFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { copyFileTo } from "@mailwoman/platform-node/fs/writers"
import { repoRootPathBuilder } from "@mailwoman/platform-node/paths"
import { readReleaseConfig } from "@mailwoman/platform-node/repo/release-config"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { APIClient, isSuccessStatus } from "@mailwoman/transport"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import {
	formatLocaleBCP47,
	plannedDerivedSlimArtifactNames,
	type ReleaseUpload,
	stageSlimReleaseArtifacts,
} from "#tools/release-tools/publish/slim"

const DEFAULT_HF_MODEL_REPO_TEMPLATE = "sister-software/mailwoman-${locale}"
const DEFAULT_HF_BUCKET_ID = "sister-software/mailwoman"
const HF_HUB_BASE_URL = "https://huggingface.co"
const HF_BUCKET_RESOLVE_URL = "https://huggingface.co/buckets"

/**
 * Legacy top-level entries left over in `hf://buckets/sister-software/mailwoman` from
 * the May 2026 bucket layout before versioned `<locale>/v<version>/` directories.
 */
export const LEGACY_BUCKET_TOP_LEVEL_ENTRIES = [
	"fst",
	"fst-en-US.bin",
	"releases_v0.5.3_model.onnx",
	"releases_v0.5.3_tokenizer.model",
	"tokenizer",
	"wof",
	"wof-hot.db",
] as const

const LEGACY_ENTRY_SET = new Set<string>(LEGACY_BUCKET_TOP_LEVEL_ENTRIES)

/**
 * Inputs for planning or executing a Hugging Face Hub model-repository sync.
 */
export interface PublishHFModelRepoOptions {
	/**
	 * Release version string, such as `v12.0.0` or `v0.0.3`.
	 */
	version: string

	/**
	 * Locale or model family key, such as `en-us` or `cjk`.
	 */
	locale: string

	/**
	 * Explicit Hub repository ID, such as `sister-software/mailwoman-en-us`.
	 *
	 * Derived from `release.config.json#assets.hfModelRepo` when omitted.
	 */
	repoID?: string

	/**
	 * Path to the ONNX classifier binary (`model.onnx`).
	 */
	model: string

	/**
	 * Path to `model-card.json`.
	 */
	modelCard: string

	/**
	 * Path to the Hugging Face model card Markdown file (`README.md`).
	 */
	readme: string

	/**
	 * Path to the license text uploaded as `LICENSE` in the Hub repository.
	 *
	 * The file states the dual `AGPL-3.0-only OR LicenseRef-Commercial` terms beside the YAML tag.
	 */
	license?: string

	/**
	 * Path to `PROVENANCE.json` generated for the weights package.
	 */
	provenance?: string

	/**
	 * Path to SentencePiece `tokenizer.model`, for SentencePiece or legacy compatibility models.
	 */
	tokenizer?: string

	/**
	 * Path to `char-vocab.json`, for character-path models such as `cjk`.
	 */
	charVocab?: string

	/**
	 * Path to `crf-transitions.json`.
	 */
	crfTransitions?: string

	/**
	 * Path to `semi-crf-transitions.json`.
	 */
	semiCRFTransitions?: string

	/**
	 * Path to `grammar-families.json`.
	 */
	grammarFamilies?: string

	/**
	 * Path to `anchor-lexicon-v1.json`.
	 */
	gazetteerLexicon?: string

	/**
	 * Path to `country-surface-lexicon-v1.json`.
	 */
	countryLexicon?: string

	/**
	 * Path to the street-type lexicon JSON (for example, `street-type-lexicon-v4.json`).
	 */
	streetTypeLexicon?: string

	/**
	 * Path to `locality-surface-lexicon-v7.json`.
	 */
	localitySurfaceLexicon?: string

	/**
	 * Explicit path to pre-packed `model.mwn1` weights.
	 *
	 * When omitted on a `byte-stem` release, `model.mwn1` is packed automatically from `model`.
	 */
	packedModel?: string

	/**
	 * Optional full FST gazetteer binary (`fst-<bcp47>.bin`) used to derive
	 * `fst-<bcp47>-slim.bin` when `slimFST` is omitted.
	 */
	fst?: string

	/**
	 * Explicit path to a pre-built slim v7 decoder FST (`fst-<bcp47>-slim.bin`), uploaded by basename.
	 */
	slimFST?: string

	/**
	 * Path to `fst-street-morphology.bin`.
	 */
	streetMorphologyFST?: string

	/**
	 * Explicit path to a pre-built binary `GLX1` locality-surface lexicon.
	 *
	 * When omitted and `localitySurfaceLexicon` is JSON, the `.bin` sibling is derived automatically.
	 */
	localitySurfaceLexiconBin?: string

	/**
	 * Explicit path to a pre-built compact GB sector postcode binary (`postcode-gb-sectors.bin`).
	 *
	 * When omitted and `postcodes` includes `postcode-gb.bin`, the compact sibling is derived automatically.
	 */
	postcodeGBSectors?: string

	/**
	 * Path to `releases.json` describing the active release on this Hub repository for browser loaders.
	 */
	releasesManifest?: string

	/**
	 * Additional pre-staged files (for example, derived slim artifacts from `publishReleaseToHF`).
	 */
	extraFiles?: readonly ReleaseUpload[]

	/**
	 * Comma-separated PCB1 postcode binaries, uploaded by basename.
	 */
	postcodes?: string

	/**
	 * Comma-separated PFX1 postcode-prefix indexes, uploaded by basename.
	 */
	postcodePrefixes?: string

	/**
	 * Comma-separated PIX1 placetype-pair indexes, uploaded by basename.
	 */
	pairIndexes?: string

	/**
	 * Optional commit message for the Hub upload commit.
	 */
	commitMessage?: string

	/**
	 * Optional commit description for the Hub upload commit.
	 */
	commitDescription?: string

	/**
	 * Optional git tag to create on the Hub repository after upload (defaults to `version`).
	 * Pass `false` to skip tag creation.
	 */
	tag?: string | false

	/**
	 * Delete files from the Hub repository that are absent from the staged upload directory.
	 *
	 * @defaultValue `true`
	 */
	deleteMissing?: boolean

	/**
	 * Preview the planned Hub upload without calling `hf` or writing remote state.
	 */
	dryRun?: boolean
}

/**
 * Planned Hub model-repository upload before execution.
 */
export interface HFModelRepoPlan {
	repoID: string
	version: string
	locale: string
	encoderKind: string | null
	files: ReleaseUpload[]
	derivedRemoteNames: string[]
	commitMessage: string
	tag: string | null
	deletePattern: string | null
}

/**
 * Inputs for planning retention pruning in `hf://buckets/sister-software/mailwoman`.
 */
export interface HFBucketRetentionOptions {
	/**
	 * Versioned directories currently present in the bucket for a locale,
	 * such as `["en-us/v12.0.0", "en-us/v11.5.0", "en-us/v0.5.4"]`.
	 */
	versionedDirs: readonly string[]

	/**
	 * Top-level entries present in the bucket root, such as `["en-us", "cjk", "wof", "wof-hot.db"]`.
	 */
	topLevelEntries?: readonly string[]

	/**
	 * Versions that must remain in the bucket, keyed by locale prefix.
	 *
	 * Every version listed in `releases.json` or pinned by an active release belongs here.
	 */
	keepByLocale: Readonly<Record<string, Iterable<string>>>

	/**
	 * Whether to include May 2026 top-level legacy paths in the deletion list.
	 *
	 * @defaultValue `false`
	 */
	pruneLegacy?: boolean
}

/**
 * Result of {@linkcode planHFBucketRetention}: which bucket paths to keep and which to delete.
 */
export interface HFBucketRetentionPlan {
	keep: string[]
	deleteDirs: string[]
	deleteFiles: string[]
}

/**
 * Options for {@linkcode pruneHFBucket}.
 */
export interface PruneHFBucketOptions {
	/**
	 * Bucket identifier, defaults to `sister-software/mailwoman`.
	 */
	bucketID?: string

	/**
	 * Extra pinned versions to exclude from deletion, in `<locale>/<version>` format (e.g. `en-us/v12.0.0`).
	 */
	pin?: readonly string[]

	/**
	 * Also read R2 `en-us/releases.json` and exclude every version it lists from deletion.
	 *
	 * @defaultValue `true`
	 */
	includeR2Manifest?: boolean

	/**
	 * Also prune May 2026 top-level legacy directories and files from the bucket root.
	 *
	 * @defaultValue `false`
	 */
	pruneLegacy?: boolean

	/**
	 * Preview deletions without removing any remote bucket objects.
	 *
	 * @defaultValue `true`
	 */
	dryRun?: boolean
}

function fail(message: string): never {
	throw new CommandError(message)
}

function normalizeVersionTag(version: string): string {
	const trimmed = version.trim()

	return trimmed.startsWith("v") ? trimmed : `v${trimmed}`
}

/**
 * Resolves the Hugging Face model repository ID for `locale` from `template`.
 *
 * The default template matches `release.config.json#assets.hfModelRepo`.
 */
export function resolveHFModelRepoID(locale: string, template: string = DEFAULT_HF_MODEL_REPO_TEMPLATE): string {
	const cleanLocale = locale.trim().toLowerCase()

	if (!cleanLocale) {
		fail("locale is required to resolve a Hugging Face model repository ID")
	}

	return template.replaceAll("${locale}", cleanLocale)
}

/**
 * Builds the `hf upload` CLI argument vector for committing a staged directory to a Hub repository.
 */
export function buildHFUploadArgs(plan: HFModelRepoPlan, stagingDirectory: string): string[] {
	const args = ["upload", plan.repoID, stagingDirectory, ".", "--type", "model", "--commit-message", plan.commitMessage]

	if (plan.deletePattern) {
		args.push("--delete", plan.deletePattern)
	}

	return args
}

/**
 * Plans the exact file set, commit message, and tag for a Hugging Face Hub model-repository sync.
 *
 * Validates that every required and optional file path exists and is non-empty,
 * and rejects duplicate remote basenames pointing to different local files.
 */
export async function planHFModelRepoFiles(
	options: PublishHFModelRepoOptions,
	repoRoot: PathBuilderLike = repoRootPathBuilder()
): Promise<HFModelRepoPlan> {
	if (!options.version?.trim()) {
		fail("version is required to publish a Hugging Face model repository")
	}

	if (!options.locale?.trim()) {
		fail("locale is required to publish a Hugging Face model repository")
	}

	let repoID = options.repoID?.trim()

	if (!repoID) {
		const releaseConfig = await readReleaseConfig(repoRoot)

		const template =
			typeof releaseConfig.assets?.hfModelRepo === "string"
				? releaseConfig.assets.hfModelRepo
				: DEFAULT_HF_MODEL_REPO_TEMPLATE

		repoID = resolveHFModelRepoID(options.locale, template)
	}

	const entries: Array<{ remoteName: string; localPath: string; required: boolean }> = [
		{ remoteName: "model.onnx", localPath: options.model, required: true },
		{ remoteName: "model-card.json", localPath: options.modelCard, required: true },
		{ remoteName: "README.md", localPath: options.readme, required: true },
	]

	const readmeDirectory = dirname(resolvePath(options.readme))

	if (await pathExists(readmeDirectory)) {
		const localizedREADMEs = await sortedGlob(readmeDirectory, "README.*.md")

		for (const siblingPath of localizedREADMEs) {
			entries.push({ remoteName: basename(siblingPath), localPath: siblingPath, required: false })
		}
	}

	const optionalNamed: Array<[string, string | undefined]> = [
		["model.mwn1", options.packedModel],
		["LICENSE", options.license],
		["PROVENANCE.json", options.provenance],
		["tokenizer.model", options.tokenizer],
		["char-vocab.json", options.charVocab],
		["crf-transitions.json", options.crfTransitions],
		["semi-crf-transitions.json", options.semiCRFTransitions],
		["grammar-families.json", options.grammarFamilies],
		["anchor-lexicon-v1.json", options.gazetteerLexicon],
		["country-surface-lexicon-v1.json", options.countryLexicon],
		[
			options.streetTypeLexicon ? basename(options.streetTypeLexicon) : "street-type-lexicon.json",
			options.streetTypeLexicon,
		],
		[
			options.localitySurfaceLexicon ? basename(options.localitySurfaceLexicon) : "locality-surface-lexicon.json",
			options.localitySurfaceLexicon,
		],
		[
			options.localitySurfaceLexiconBin ? basename(options.localitySurfaceLexiconBin) : "locality-surface-lexicon.bin",
			options.localitySurfaceLexiconBin,
		],
		[
			options.slimFST ? basename(options.slimFST) : `fst-${formatLocaleBCP47(options.locale)}-slim.bin`,
			options.slimFST,
		],
		["fst-street-morphology.bin", options.streetMorphologyFST],
		["postcode-gb-sectors.bin", options.postcodeGBSectors],
		["releases.json", options.releasesManifest],
	]

	for (const [remoteName, localPath] of optionalNamed) {
		if (localPath) {
			entries.push({ remoteName, localPath, required: false })
		}
	}

	const postcodeBins = extractDelimited(options.postcodes ?? null)

	for (const spec of [options.postcodes, options.postcodePrefixes, options.pairIndexes]) {
		for (const localPath of extractDelimited(spec ?? null)) {
			entries.push({ remoteName: basename(localPath), localPath, required: false })
		}
	}

	for (const extra of options.extraFiles ?? []) {
		entries.push({ remoteName: extra.remoteName, localPath: extra.localPath, required: false })
	}

	const byRemoteName = new Map<string, ReleaseUpload>()

	for (const entry of entries) {
		const resolved = resolvePath(entry.localPath)

		if (!(await pathExists(resolved))) {
			fail(`${entry.remoteName}: file does not exist at ${entry.localPath}`)
		}

		const stats = await statPath(resolved)

		if (!stats.isFile() || !stats.size) {
			fail(`${entry.remoteName}: file is empty or not a regular file at ${entry.localPath}`)
		}

		const existing = byRemoteName.get(entry.remoteName)

		if (existing && existing.localPath !== resolved) {
			fail(`two distinct files map to Hub path ${entry.remoteName}: ${existing.localPath} and ${resolved}`)
		}

		byRemoteName.set(entry.remoteName, { remoteName: entry.remoteName, localPath: resolved })
	}

	if (options.fst) {
		const resolvedFST = resolvePath(options.fst)

		if (!(await pathExists(resolvedFST))) {
			fail(`fst: file does not exist at ${options.fst}`)
		}

		const fstStats = await statPath(resolvedFST)

		if (!fstStats.isFile() || !fstStats.size) {
			fail(`fst: file is empty or not a regular file at ${options.fst}`)
		}
	}

	const card = await readLocalJSONFile<{ encoder?: unknown }>(resolvePath(options.modelCard))
	const encoderKind = typeof card.encoder === "string" && card.encoder ? card.encoder : null
	const bcp47 = formatLocaleBCP47(options.locale)
	const existingRemoteNames = new Set(byRemoteName.keys())

	const derivedRemoteNames = plannedDerivedSlimArtifactNames({
		encoderKind,
		bcp47,
		hasModel: true,
		hasExplicitPackedModel: Boolean(options.packedModel) || existingRemoteNames.has("model.mwn1"),
		hasFullFST: Boolean(options.fst),
		hasExplicitSlimFST: Boolean(options.slimFST) || existingRemoteNames.has(`fst-${bcp47}-slim.bin`),
		localitySurfaceLexicon: options.localitySurfaceLexicon ?? null,
		hasExplicitLocalitySurfaceLexiconBin: Boolean(options.localitySurfaceLexiconBin),
		postcodeBins,
		hasExplicitPostcodeGBSectors:
			Boolean(options.postcodeGBSectors) || existingRemoteNames.has("postcode-gb-sectors.bin"),
		existingRemoteNames,
	})

	const version = normalizeVersionTag(options.version)
	const commitMessage = options.commitMessage?.trim() || `Release ${version} (${options.locale})`

	const tag = options.tag === false ? null : options.tag ? normalizeVersionTag(options.tag) : version

	return {
		repoID,
		version,
		locale: options.locale.trim().toLowerCase(),
		encoderKind,
		files: [...byRemoteName.values()],
		derivedRemoteNames,
		commitMessage,
		tag,
		deletePattern: options.deleteMissing === false ? null : "*",
	}
}

const hubClient = new APIClient({ displayName: "publish-hf-hub", retry: true })

async function runHF(args: string[]): Promise<void> {
	await runProcess("hf", args, { env: childEnv(), stdin: "inherit", stdout: "inherit", stderr: "inherit" })
}

async function runHFCapture(args: string[]): Promise<string> {
	const result = await runProcess("hf", args, { env: childEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" })

	return result.stdout
}

async function checkHubFileExists(url: string): Promise<boolean> {
	try {
		await hubClient.fetch({ url, method: "head" })

		return true
	} catch {
		return false
	}
}

/**
 * Publishes a model release to its public Hugging Face Hub model repository.
 *
 * Ensures the repository exists, copies the planned files, and derives any missing slim browser
 * runtime artifacts (`model.mwn1`, slim FST, binary locality lexicon, and compact sector postcodes)
 * into an isolated temporary directory.
 * Commits them in a single `hf upload` call, optionally creates a version tag,
 * and verifies that the required artifacts resolve over HTTPS.
 */
export async function publishModelToHFHub(
	options: PublishHFModelRepoOptions,
	repoRoot: PathBuilderLike = repoRootPathBuilder()
): Promise<HFModelRepoPlan> {
	const plan = await planHFModelRepoFiles(options, repoRoot)

	console.error(
		`Hugging Face model repo sync: ${plan.repoID} (${plan.version}, ${plan.files.length} files` +
			`${plan.derivedRemoteNames.length ? ` + ${plan.derivedRemoteNames.length} derived` : ""})`
	)

	for (const file of plan.files) {
		console.error(`  • ${file.remoteName} ← ${file.localPath}`)
	}

	for (const derivedName of plan.derivedRemoteNames) {
		console.error(`  • ${derivedName} ← (derived at upload time)`)
	}

	if (options.dryRun) {
		console.error(`  (dry-run: skipped remote upload and tag ${plan.tag ?? "none"})`)

		return plan
	}

	await runHF(["repos", "create", plan.repoID, "--type", "model", "--public", "--exist-ok"])

	await using staging = await temporaryDirectory("mw-hf-hub-")

	const stagedByRemote = new Map<string, string>()

	for (const file of plan.files) {
		await copyFileTo(file.localPath, staging.path(file.remoteName))
		stagedByRemote.set(file.remoteName, file.localPath)
	}

	if (plan.derivedRemoteNames.length) {
		const bcp47 = formatLocaleBCP47(plan.locale)
		const slimFSTRemoteName = `fst-${bcp47}-slim.bin`

		const explicitLexiconBin = [...stagedByRemote.entries()].find(([name]) =>
			/^locality-surface-lexicon-.*\.bin$/u.test(name)
		)?.[1]

		const uncompactedPostcodeBins = extractDelimited(options.postcodes ?? null).filter(
			(file) => !stagedByRemote.has(basename(file).replace(/\.bin$/u, "-sectors.bin"))
		)

		const derived = await stageSlimReleaseArtifacts(
			{
				encoderKind: plan.encoderKind,
				bcp47,
				model: options.model,
				packedModel: stagedByRemote.get("model.mwn1") ?? options.packedModel ?? null,
				fstPath: options.fst ?? null,
				slimFST: stagedByRemote.get(slimFSTRemoteName) ?? options.slimFST ?? null,
				localitySurfaceLexicon: options.localitySurfaceLexicon ?? null,
				localitySurfaceLexiconBin: explicitLexiconBin ?? options.localitySurfaceLexiconBin ?? null,
				postcodeBins: uncompactedPostcodeBins,
				postcodeGBSectors: stagedByRemote.get("postcode-gb-sectors.bin") ?? options.postcodeGBSectors ?? null,
			},
			staging.path
		)

		for (const artifact of derived) {
			stagedByRemote.set(artifact.remoteName, artifact.localPath)
		}
	}

	const uploadArgs = buildHFUploadArgs(plan, staging.path.toString())

	if (options.commitDescription) {
		uploadArgs.push("--commit-description", options.commitDescription)
	}

	await runHF(uploadArgs)

	if (plan.tag) {
		try {
			await runHF(["repos", "tag", "create", plan.repoID, plan.tag, "--type", "model", "--message", plan.commitMessage])
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)

			if (!message.includes("already exists") && !message.includes("409")) {
				throw error
			}

			console.error(`  • tag ${plan.tag} already exists on ${plan.repoID}; kept existing tag`)
		}
	}

	const requiredRemoteNames = ["README.md", "model.onnx", "model-card.json"]

	if (plan.encoderKind === "byte-stem" || stagedByRemote.has("model.mwn1")) {
		requiredRemoteNames.push("model.mwn1")
	}

	if (stagedByRemote.has("releases.json")) {
		requiredRemoteNames.push("releases.json")
	}

	for (const required of requiredRemoteNames) {
		const url = `${HF_HUB_BASE_URL}/${plan.repoID}/resolve/main/${required}`

		if (!(await checkHubFileExists(url))) {
			fail(`${required} unreachable at ${url} after upload`)
		}

		console.error(`  ✓ ${url}`)
	}

	return plan
}

/**
 * Computes which versioned directories and optional legacy top-level entries are safe to prune.
 *
 * Every version present in `keepByLocale` is excluded from deletion.
 * `releases.json` is never scheduled for deletion.
 */
export function planHFBucketRetention(options: HFBucketRetentionOptions): HFBucketRetentionPlan {
	const normalizedKeep = new Map<string, Set<string>>()

	for (const [locale, versions] of Object.entries(options.keepByLocale)) {
		const set = new Set<string>()

		for (const version of versions) {
			set.add(normalizeVersionTag(version))
		}

		normalizedKeep.set(locale.trim().toLowerCase(), set)
	}

	const keep: string[] = []
	const deleteDirs: string[] = []
	const deleteFiles: string[] = []

	for (const rawDir of options.versionedDirs) {
		const dir = rawDir.replace(/\/+$/u, "")
		const parts = dir.split("/")

		if (parts.length !== 2) {
			keep.push(dir)

			continue
		}

		const [locale, version] = parts as [string, string]
		const retainedVersions = normalizedKeep.get(locale.toLowerCase())

		if (!version.startsWith("v") || retainedVersions?.has(version)) {
			keep.push(dir)
		} else {
			deleteDirs.push(dir)
		}
	}

	if (options.pruneLegacy && options.topLevelEntries) {
		const LEGACY_DIR_ENTRIES = new Set(["fst", "tokenizer", "wof"])

		for (const rawEntry of options.topLevelEntries) {
			const trimmed = rawEntry.replace(/\/+$/u, "")

			if (!LEGACY_ENTRY_SET.has(trimmed)) continue

			if (LEGACY_DIR_ENTRIES.has(trimmed) || rawEntry.endsWith("/")) {
				deleteDirs.push(trimmed)
			} else {
				deleteFiles.push(trimmed)
			}
		}
	}

	keep.sort()
	deleteDirs.sort()
	deleteFiles.sort()

	return { keep, deleteDirs, deleteFiles }
}

interface ManifestLike {
	defaultVersion?: string
	releases?: Array<{ version?: string }>
}

async function readManifestVersions(url: string): Promise<string[]> {
	const response = await hubClient.fetch<ManifestLike>({ url, validateStatus: () => true })

	if (!isSuccessStatus(response.status)) {
		return []
	}

	const versions = new Set<string>()

	if (typeof response.data.defaultVersion === "string" && response.data.defaultVersion) {
		versions.add(normalizeVersionTag(response.data.defaultVersion))
	}

	for (const release of response.data.releases ?? []) {
		if (typeof release.version === "string" && release.version) {
			versions.add(normalizeVersionTag(release.version))
		}
	}

	return [...versions]
}

interface HFBucketListEntry {
	type?: string
	path?: string
}

async function listBucketEntries(bucketPath: string): Promise<HFBucketListEntry[]> {
	const raw = await runHFCapture(["buckets", "list", bucketPath, "--format", "json"])
	const parsed = parseJSONStrict<unknown>(raw)

	return Array.isArray(parsed) ? (parsed as HFBucketListEntry[]) : []
}

/**
 * Inspects `hf://buckets/sister-software/mailwoman` and removes superseded snapshots.
 *
 * Retains every version listed in `releases.json`, the active `model-card.json` files,
 * the R2 demo manifest, and any explicit `--pin` values.
 */
export async function pruneHFBucket(
	options: PruneHFBucketOptions = {},
	repoRoot: PathBuilderLike = repoRootPathBuilder()
): Promise<HFBucketRetentionPlan> {
	const bucketID = options.bucketID ?? DEFAULT_HF_BUCKET_ID
	const dryRun = options.dryRun !== false

	const keepByLocale: Record<string, Set<string>> = {
		"en-us": new Set<string>(),
		cjk: new Set<string>(),
	}

	const addKeep = (locale: string, version: string) => {
		const key = locale.trim().toLowerCase()
		const set = (keepByLocale[key] ??= new Set<string>())

		set.add(normalizeVersionTag(version))
	}

	// Retain active model-card versions in the checkout.
	for (const [locale, cardRel] of [
		["en-us", "packages/neural-weights-en-us/model-card.json"],
		["cjk", "packages/neural-weights-cjk/model-card.json"],
	] as const) {
		const cardPath = resolvePath(repoRoot, cardRel)

		if (await pathExists(cardPath)) {
			const card = await readLocalJSONFile<{ version?: string }>(cardPath)

			if (card.version) {
				addKeep(locale, card.version)
			}
		}
	}

	// Retain every version listed in the bucket's own releases.json.
	for (const locale of ["en-us", "cjk"] as const) {
		const url = `${HF_BUCKET_RESOLVE_URL}/${bucketID}/resolve/${locale}/releases.json`

		for (const version of await readManifestVersions(url)) {
			addKeep(locale, version)
		}
	}

	// Retain every version listed in the public R2 demo manifest.
	if (options.includeR2Manifest !== false) {
		for (const locale of ["en-us", "cjk"] as const) {
			const url = `https://public.mailwoman.post/mailwoman/${locale}/releases.json`

			for (const version of await readManifestVersions(url)) {
				addKeep(locale, version)
			}
		}
	}

	for (const pin of options.pin ?? []) {
		const [locale, version] = pin.split("/")

		if (locale && version) {
			addKeep(locale, version)
		}
	}

	const topEntries = await listBucketEntries(bucketID)
	const topLevelNames = topEntries.map((entry) => (entry.path ?? "").replace(/\/+$/u, "")).filter((name) => name !== "")

	const versionedDirs: string[] = []

	for (const locale of ["en-us", "cjk"] as const) {
		if (!topLevelNames.includes(locale)) continue

		const entries = await listBucketEntries(`${bucketID}/${locale}`)

		for (const entry of entries) {
			const entryPath = (entry.path ?? "").replace(/\/+$/u, "")

			if (entry.type === "directory" && entryPath) {
				versionedDirs.push(entryPath)
			}
		}
	}

	const plan = planHFBucketRetention({
		versionedDirs,
		topLevelEntries: topLevelNames,
		keepByLocale,
		pruneLegacy: options.pruneLegacy ?? false,
	})

	console.error(
		`Bucket ${bucketID} retention plan (${dryRun ? "dry-run" : "apply"}): ` +
			`keep ${plan.keep.length}, delete ${plan.deleteDirs.length} directories and ${plan.deleteFiles.length} files`
	)

	if (!dryRun) {
		for (const dir of plan.deleteDirs) {
			console.error(`  × removing directory ${bucketID}/${dir}/`)

			await runHF(["buckets", "remove", `${bucketID}/${dir}/`, "--recursive", "--yes"])
		}

		for (const file of plan.deleteFiles) {
			console.error(`  × removing file ${bucketID}/${file}`)

			await runHF(["buckets", "remove", `${bucketID}/${file}`, "--yes"])
		}
	}

	return plan
}
