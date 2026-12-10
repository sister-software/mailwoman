// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isCompactablePostcodeCountry } from "@mailwoman/codex/labels/postcode/compact"
import { APIClient, isSuccessStatus } from "@mailwoman/core/api"
import { sha256File } from "@mailwoman/core/crypto/hash"
import { tempRootPath } from "@mailwoman/core/data-root"
import { ByteFormatter } from "@mailwoman/core/fs/formatters"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists, statPath } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { repoRootPathBuilder } from "@mailwoman/core/paths"
import { extractDelimited } from "@mailwoman/core/scripting/arguments"
import { CommandError } from "@mailwoman/core/scripting/command"
import { runProcess } from "@mailwoman/core/scripting/process"
import { childEnv } from "@mailwoman/core/scripting/utils"
import { attributionEntries, licenseNamedIn } from "@mailwoman/license/record"
import {
	binaryLexiconPathFor,
	parseGazetteerLexicon,
	serializeGazetteerLexiconBinary,
} from "@mailwoman/neural/channels/gazetteer-inference"
import { convertONNXToMWN1 } from "@mailwoman/neural/tools/mwn1/convert"
import {
	aggregateCompactPostcodeEntries,
	type PostcodeBinaryEntry,
	PostcodeBinaryLookup,
	serializePostcodeBinary,
} from "@mailwoman/postcode/binary-resolver"
import { deserializeFST, readFSTProvenance, serializeFST } from "@mailwoman/resolver-wof-sqlite/fst/serialize"
import { basename, type PathBuilderLike, resolvePath } from "path-ts"

import { DEFAULT_LOCALE, GLOBAL_RELEASE_LOCALE } from "#browser-runtime/classify"
import type { ArtifactIntegrityTable } from "#browser-runtime/integrity"
import { publishModelToHFHub } from "#tools/release-tools/publish/hub"

type RequiredFileOption = "model" | "tokenizer" | "char-vocab" | "model-card"

const OPTION_TO_FIELD = {
	model: "model",
	tokenizer: "tokenizer",
	"char-vocab": "charVocab",
	"model-card": "modelCard",
} as const satisfies Record<RequiredFileOption, keyof PublishHFOptions>

interface RequiredFile {
	option: RequiredFileOption
	remoteName: string
	description: string
}

const REQUIRED_FILES: RequiredFile[] = [
	{ option: "model", remoteName: "model.onnx", description: "ONNX classifier" },
	{ option: "tokenizer", remoteName: "tokenizer.model", description: "SentencePiece tokenizer" },
	{ option: "model-card", remoteName: "model-card.json", description: "Model card JSON" },
]

const REQUIRED_CHAR_FILES: RequiredFile[] = [
	{ option: "model", remoteName: "model.onnx", description: "ONNX classifier (char_ids graph)" },
	{ option: "char-vocab", remoteName: "char-vocab.json", description: "sealed character vocabulary" },
	{ option: "model-card", remoteName: "model-card.json", description: "Model card JSON" },
]

const REQUIRED_BYTE_STEM_FILES: RequiredFile[] = [
	{ option: "model", remoteName: "model.onnx", description: "ONNX classifier (byte-stem graph)" },
	{ option: "model-card", remoteName: "model-card.json", description: "Model card JSON" },
]

function requiredFilesFor(args: PublishHFOptions, encoderKind: string | null = null): RequiredFile[] {
	if (args.charVocab || encoderKind === "char") return REQUIRED_CHAR_FILES

	if (encoderKind === "byte-stem") return REQUIRED_BYTE_STEM_FILES

	return REQUIRED_FILES
}

/**
 * The files `split-embeddings` writes, each uploaded under its own name.
 */
export const SPLIT_EMBEDDING_FILES = ["encoder.onnx", "embeddings-hot.bin", "embeddings.rows"] as const

const BUCKET_PATH = "hf://buckets/sister-software/mailwoman"

async function servedOnDemoPath(_name: string, _locale: string, _version: string): Promise<boolean> {
	return false
}

const BUCKET_RESOLVE = "https://huggingface.co/buckets/sister-software/mailwoman/resolve"

/**
 * Options for {@linkcode publishReleaseToHF}: the release identity
 * and the local paths of the artifacts to upload.
 */
export interface PublishHFOptions {
	version?: string
	locale?: string
	label?: string
	description?: string
	model?: string
	tokenizer?: string

	/**
	 * The sealed character vocabulary of a character-path model.
	 *
	 * When it is set, the tokenizer isn't required and the release gets no `releases.json` entry.
	 */
	charVocab?: string
	modelCard?: string
	fst?: string
	modelSize?: string
	steps?: number
	postcodes?: string
	/**
	 * The PFX1 postcode-prefix indexes to upload beside the postcode binaries, delimited like `postcodes`.
	 */
	postcodePrefixes?: string
	/**
	 * PCB1 postcode binaries the browser's postcode-only fallback reads and the
	 * classifier's anchor channel never does, delimited like `postcodes`.
	 *
	 * They're listed under `postcodeCentroids` in the release entry.
	 */
	postcodeCentroids?: string
	pairIndexes?: string
	fsts?: string
	gazetteerLexicon?: string
	countryLexicon?: string
	streetTypeLexicon?: string
	localitySurfaceLexicon?: string
	/**
	 * Explicit path to pre-packed `model.mwn1` weights.
	 *
	 * When omitted on a `byte-stem` release, `model.mwn1` is packed automatically from `model`.
	 */
	packedModel?: string
	/**
	 * Explicit path to a pre-built slim v7 decoder FST (`fst-<bcp47>-slim.bin`).
	 *
	 * When omitted and `fst` is supplied, the slim FST is derived automatically from `fst`.
	 */
	slimFST?: string
	/**
	 * Explicit path to a pre-built binary locality-surface lexicon
	 * (`GLX1`, e.g. `locality-surface-lexicon-v7.bin`).
	 *
	 * When omitted and `localitySurfaceLexicon` is a `.json` file, the `.bin`
	 * sibling is encoded automatically.
	 */
	localitySurfaceLexiconBin?: string
	/**
	 * Explicit path to a pre-built GB sector postcode table (`postcode-gb-sectors.bin`).
	 *
	 * When omitted and `postcodes` includes `postcode-gb.bin`, `postcode-gb-sectors.bin`
	 * is aggregated automatically.
	 */
	postcodeGBSectors?: string
	crfTransitions?: string
	semiCRFTransitions?: string
	grammarFamilies?: string
	polygons?: string
	fisher?: string

	/**
	 * The `split-embeddings` output directory for this model.
	 *
	 * Its {@linkcode SPLIT_EMBEDDING_FILES} are uploaded beside `model.onnx`.
	 * The release entry then records `splitEmbeddings: true`.
	 *
	 * A runtime that reads the split loads the encoder and row files.
	 */
	splitEmbeddings?: string
	setDefault?: boolean

	/**
	 * Also synchronize staged model artifacts to the public Hugging Face Hub model repository.
	 */
	syncHub?: boolean

	/**
	 * Override the target Hugging Face Hub repository ID when {@linkcode syncHub} is set.
	 */
	hubRepo?: string

	/**
	 * Path to the Hugging Face model card Markdown (`README.md`) when {@linkcode syncHub} is set.
	 *
	 * Defaults to `hf-publish/mailwoman-<locale>/README.md`.
	 */
	hubReadme?: string

	/**
	 * Path to the license text uploaded as `LICENSE` to the Hub repository.
	 *
	 * Defaults to `packages/neural-weights-<locale>/LICENSE.md` when present.
	 */
	hubLicense?: string

	/**
	 * Path to `PROVENANCE.json` uploaded to the Hub repository.
	 *
	 * Defaults to `packages/neural-weights-<locale>/PROVENANCE.json` when present.
	 */
	hubProvenance?: string

	/**
	 * Optional git tag for the Hub repository upload (defaults to `version`).
	 */
	hubTag?: string

	/**
	 * A retired option.
	 *
	 * This option remains accepted for existing invocations.
	 * The command ignores it.
	 */
	wofHot?: string
}

function fail(msg: string): never {
	throw new CommandError(msg)
}

async function run(cmd: string, args: string[]): Promise<void> {
	await runProcess(cmd, args, { env: childEnv(), stdin: "inherit", stdout: "inherit", stderr: "inherit" })
}

const hfClient = new APIClient({ displayName: "publish-hf", retry: true })

async function checkRemoteFileExists(url: string) {
	try {
		await hfClient.fetch({ url, method: "head" })

		return true
	} catch {
		return false
	}
}

interface ReleaseManifest {
	locale?: string
	releases: Array<Record<string, unknown>>
	defaultVersion?: string
}

/**
 * The capability a browser runtime must have to load a character-encoder release.
 */
const CHAR_ENCODER_CAPABILITY = "char_encoder"

/**
 * The capabilities a browser runtime must have to load a byte-stem release.
 */
const BYTE_STEM_CAPABILITIES = ["locale_hint", "byte_stem"] as const

/**
 * The status the bucket answers for a locale that has no `releases.json` yet.
 */
const HTTP_NOT_FOUND = 404

/**
 * The number of code points a sealed character vocabulary indexes, the character
 * family's counterpart of a tokenizer's vocabulary size.
 */
async function readCharVocabularySize(vocabularyPath: PathBuilderLike): Promise<number> {
	const vocabulary = await readLocalJSONFile<Record<string, unknown>>(vocabularyPath)
	const size = Object.keys(vocabulary).length

	if (size === 0) {
		fail(`${vocabularyPath} indexes no code points`)
	}

	return size
}

async function stageBinaryList(spec: string | null, label: string): Promise<string[]> {
	const paths = extractDelimited(spec)

	for (const localPath of paths) {
		if (!(await pathExists(localPath)) || !(await statPath(localPath)).size) {
			fail(`${label} ${localPath} missing/empty`)
		}
	}

	return paths
}

async function stageOptionalBinary(spec: string | null, label: string): Promise<string | null> {
	const localPath = spec || null

	if (localPath && (!(await pathExists(localPath)) || !(await statPath(localPath)).size)) {
		fail(`${label} ${localPath} missing/empty`)
	}

	return localPath
}

async function uploadFlatByBasename(paths: string[], remoteBase: string): Promise<void> {
	for (const localPath of paths) {
		const remoteName = localPath.split("/").pop()
		const dst = `${BUCKET_PATH}/${remoteBase}/${remoteName}`

		console.error(`  → ${dst}`)

		await run("hf", ["buckets", "cp", localPath, dst])
	}
}

async function verifyFlatByBasename(paths: string[], remoteBase: string): Promise<void> {
	for (const localPath of paths) {
		const remoteName = localPath.split("/").pop()
		const url = `${BUCKET_RESOLVE}/${remoteBase}/${remoteName}`
		const ok = await checkRemoteFileExists(url)

		if (!ok) {
			fail(`${remoteName} unreachable at ${url}`)
		}

		console.error(`  ✓ ${url}`)
	}
}

/**
 * One file the publisher uploads into a release directory: the name it is served under
 * and the local file it was copied from.
 */
export interface ReleaseUpload {
	remoteName: string
	localPath: string
}

/**
 * The `artifacts` field of a release entry: the byte length and SHA-256 digest
 * of each uploaded file, keyed by its served name.
 *
 * The browser loader checks each download against these values.
 * Each value is measured from the exact local file that was uploaded.
 *
 * @throws When two uploads with different contents share a served name.
 * The later upload replaces the earlier one, so a single record cannot describe both.
 */
export async function releaseArtifactIntegrity(uploads: readonly ReleaseUpload[]): Promise<ArtifactIntegrityTable> {
	const table: ArtifactIntegrityTable = {}

	for (const { remoteName, localPath } of uploads) {
		const measured = { bytes: (await statPath(localPath)).size, sha256: await sha256File(localPath) }
		const earlier = table[remoteName]

		if (earlier && earlier.sha256 !== measured.sha256) {
			throw new Error(`two uploads with different contents are served as ${remoteName}, the last from ${localPath}`)
		}

		table[remoteName] = measured
	}

	return table
}

function uploadsByBasename(paths: readonly string[]): ReleaseUpload[] {
	return paths.map((localPath) => ({ remoteName: localPath.split("/").pop()!, localPath }))
}

/**
 * Inputs for deriving or staging the four slim runtime artifacts beside a
 * release's standard files: `model.mwn1`, `fst-<bcp47>-slim.bin`, binary `GLX1`
 * locality-surface lexicon, and `postcode-gb-sectors.bin`.
 */
export interface SlimReleaseArtifactsInput {
	encoderKind: string | null
	bcp47: string
	model?: string
	packedModel?: string | null
	fstPath?: string | null
	slimFST?: string | null
	localitySurfaceLexicon?: string | null
	localitySurfaceLexiconBin?: string | null
	postcodeBins: readonly string[]
	postcodeGBSectors?: string | null
	/**
	 * Optional `MWN1` packer override for tests.
	 * Defaults to {@linkcode convertONNXToMWN1}.
	 */
	packModel?: (onnxBytes: Uint8Array) => Uint8Array
}

/**
 * Stages explicit or automatically derived slim runtime sibling artifacts into `stagingDir`.
 *
 * Each derived artifact is written to `stagingDir` and returned as a {@linkcode ReleaseUpload}
 * so the publisher uploads it and records its byte length and SHA-256 in `releases.json`.
 */
export async function stageSlimReleaseArtifacts(
	input: SlimReleaseArtifactsInput,
	stagingDir: PathBuilderLike
): Promise<ReleaseUpload[]> {
	const staged: ReleaseUpload[] = []
	const packModel = input.packModel ?? convertONNXToMWN1

	// 1. Packed int8 `model.mwn1` for `WebNeuralWASMRunner`.
	const explicitPacked = await stageOptionalBinary(input.packedModel ?? null, "packed MWN1 model")

	if (explicitPacked) {
		staged.push({ remoteName: "model.mwn1", localPath: explicitPacked })
	} else if (input.encoderKind === "byte-stem" && input.model) {
		const onnxBytes = new Uint8Array(await readLocalBuffer(input.model))
		const packed = packModel(onnxBytes)
		const outPath = resolvePath(stagingDir, "model.mwn1")
		await writeLocalFile(packed, outPath)

		console.error(`  ✓ derived model.mwn1 (${ByteFormatter.formatIEC(packed.byteLength)})`)

		staged.push({ remoteName: "model.mwn1", localPath: outPath })
	}

	// 2. Slim v7 decoder FST (`fst-<bcp47>-slim.bin`).
	const slimFSTRemoteName = `fst-${input.bcp47}-slim.bin`
	const explicitSlimFST = await stageOptionalBinary(input.slimFST ?? null, "slim FST gazetteer")

	if (explicitSlimFST) {
		staged.push({ remoteName: slimFSTRemoteName, localPath: explicitSlimFST })
	} else if (input.fstPath) {
		const fullBuf = await readLocalBuffer(input.fstPath)
		const matcher = deserializeFST(fullBuf)
		const provenance = readFSTProvenance(fullBuf)
		const slimBuf = serializeFST(matcher, provenance ?? undefined, { slim: true })
		const outPath = resolvePath(stagingDir, slimFSTRemoteName)
		await writeLocalFile(slimBuf, outPath)

		console.error(`  ✓ derived ${slimFSTRemoteName} (${ByteFormatter.formatIEC(slimBuf.byteLength)})`)

		staged.push({ remoteName: slimFSTRemoteName, localPath: outPath })
	}

	// 3. Binary `GLX1` locality-surface lexicon (`locality-surface-lexicon-v7.bin`).
	const explicitLexiconBin = await stageOptionalBinary(
		input.localitySurfaceLexiconBin ?? null,
		"binary locality-surface lexicon"
	)

	if (explicitLexiconBin) {
		staged.push({ remoteName: basename(explicitLexiconBin), localPath: explicitLexiconBin })
	} else if (input.localitySurfaceLexicon && input.localitySurfaceLexicon.toLowerCase().endsWith(".json")) {
		const remoteName = binaryLexiconPathFor(basename(input.localitySurfaceLexicon))

		if (remoteName) {
			const raw = await readLocalJSONFile<Parameters<typeof parseGazetteerLexicon>[0]>(input.localitySurfaceLexicon)
			const binary = serializeGazetteerLexiconBinary(parseGazetteerLexicon(raw))
			const outPath = resolvePath(stagingDir, remoteName)
			await writeLocalFile(binary, outPath)

			console.error(`  ✓ derived ${remoteName} (${ByteFormatter.formatIEC(binary.byteLength)})`)

			staged.push({ remoteName, localPath: outPath })
		}
	}

	// 4. Compact postcode binaries for unit-grade postal systems (`GB`, `NL`, `CA`, `IE`, `SG`).
	const explicitGBSectors = await stageOptionalBinary(input.postcodeGBSectors ?? null, "GB sector postcodes")
	const stagedCompactNames = new Set(input.postcodeBins.map((file) => basename(file)))

	if (explicitGBSectors) {
		staged.push({ remoteName: "postcode-gb-sectors.bin", localPath: explicitGBSectors })
		stagedCompactNames.add("postcode-gb-sectors.bin")
	}

	for (const fullPath of input.postcodeBins) {
		const match = /^postcode-([a-z]{2})\.bin$/u.exec(basename(fullPath))

		if (!match?.[1] || !isCompactablePostcodeCountry(match[1])) continue

		const compactName = `postcode-${match[1]}-sectors.bin`

		if (stagedCompactNames.has(compactName)) continue

		const lookup = new PostcodeBinaryLookup(new Uint8Array(await readLocalBuffer(fullPath)))
		const entries: PostcodeBinaryEntry[] = []

		for (const group of lookup.groups()) {
			for (const place of group.places) {
				entries.push({ postcode: group.postcode, country: place.country, lat: place.lat, lon: place.lon })
			}
		}

		const compactBytes = serializePostcodeBinary(aggregateCompactPostcodeEntries(entries))
		const outPath = resolvePath(stagingDir, compactName)
		await writeLocalFile(compactBytes, outPath)

		console.error(`  ✓ derived ${compactName} (${ByteFormatter.formatIEC(compactBytes.byteLength)})`)

		staged.push({ remoteName: compactName, localPath: outPath })
		stagedCompactNames.add(compactName)
	}

	return staged
}

async function readDeclaredEncoder(cardPath: PathBuilderLike | undefined): Promise<string | null> {
	if (!cardPath || !(await pathExists(cardPath))) return null

	const card = await readLocalJSONFile<{ encoder?: unknown }>(cardPath)

	return typeof card.encoder === "string" && card.encoder ? card.encoder : null
}

async function verifyRequiredFiles(args: PublishHFOptions, encoderKind: string | null): Promise<void> {
	for (const f of requiredFilesFor(args, encoderKind)) {
		const localPath = args[OPTION_TO_FIELD[f.option]]

		if (!localPath) {
			fail(`--${f.option} (${f.description}) is required`)
		}

		if (!(await pathExists(localPath))) {
			fail(`${localPath} does not exist`)
		}

		const size = (await statPath(localPath)).size

		if (size === 0) {
			fail(`${localPath} is empty`)
		}

		console.error(`  ✓ ${f.remoteName}: ${localPath} (${ByteFormatter.formatIEC(size)})`)
	}
}

/**
 * Reads the tokenizer vocabulary size the model card records at `architecture.vocab_size`.
 * A card without a positive integer there fails the publish.
 */
export async function readTokenizerVocab(cardPath: PathBuilderLike): Promise<number> {
	const card = await readLocalJSONFile<{ architecture?: { vocab_size?: unknown } }>(cardPath)
	const size = card.architecture?.vocab_size

	if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) {
		fail(`${cardPath} records no positive integer at architecture.vocab_size (read: ${String(size)})`)
	}

	return size
}

/**
 * Fails when the model card has no training attribution.
 * Warns about each source without a license.
 *
 * Only a missing attribution list is fatal.
 */
export async function verifyTrainingProvenance(cardPath: PathBuilderLike): Promise<void> {
	const card = await readLocalJSONFile<{ attribution?: unknown; training?: { data_attribution?: unknown } }>(cardPath)
	const entries = attributionEntries(card.training?.data_attribution, card.attribution)

	if (!entries.length) {
		fail(
			`${cardPath} records attribution at neither training.data_attribution nor attribution, so this upload would publish a model whose sources are unstated. ` +
				"Record the sources the run trained on in the card before publishing. " +
				"See docs/engineering/reference/artifact-rights-inventory.mdx."
		)
	}

	console.error(`  ✓ recorded training sources: ${entries.length} entries`)

	for (const entry of entries) {
		if (licenseNamedIn(entry)) continue

		console.error(`  ! states no license: ${entry}`)
	}
}

async function uploadNamedArtifacts(
	entries: ReadonlyArray<readonly [string, string | null]>,
	remoteBase: string
): Promise<void> {
	for (const [remoteName, localPath] of entries) {
		if (!localPath) continue

		const dst = `${BUCKET_PATH}/${remoteBase}/${remoteName}`

		console.error(`  → ${dst}`)

		await run("hf", ["buckets", "cp", localPath, dst])
	}
}

async function verifyNamedArtifacts(
	entries: ReadonlyArray<readonly [string, string | null]>,
	remoteBase: string
): Promise<void> {
	for (const [remoteName, localPath] of entries) {
		if (!localPath) continue

		const url = `${BUCKET_RESOLVE}/${remoteBase}/${remoteName}`

		if (!(await checkRemoteFileExists(url))) {
			fail(`${remoteName} unreachable at ${url}`)
		}

		console.error(`  ✓ ${url}`)
	}
}

async function syncPublishedReleaseToHub(
	args: PublishHFOptions,
	resolved: {
		crfTransitions: string | null
		semiCRFTransitions: string | null
		grammarFamilies: string | null
		gazetteerLexicon: string | null
		countryLexicon: string | null
		streetTypeLexicon: string | null
		localitySurfaceLexicon: string | null
	}
): Promise<void> {
	const repoRoot = repoRootPathBuilder()
	const locale = args.locale!.toLowerCase()
	const defaultReadme = resolvePath(repoRoot, "hf-publish", `mailwoman-${locale}`, "README.md")
	const defaultLicense = resolvePath(repoRoot, "packages", `neural-weights-${locale}`, "LICENSE.md")
	const defaultProvenance = resolvePath(repoRoot, "packages", `neural-weights-${locale}`, "PROVENANCE.json")

	const readme = args.hubReadme ?? defaultReadme
	const license = args.hubLicense ?? ((await pathExists(defaultLicense)) ? defaultLicense : undefined)
	const provenance = args.hubProvenance ?? ((await pathExists(defaultProvenance)) ? defaultProvenance : undefined)

	await publishModelToHFHub({
		version: args.version!,
		locale: args.locale!,
		repoID: args.hubRepo,
		model: args.model!,
		modelCard: args.modelCard!,
		readme,
		license,
		provenance,
		tokenizer: args.tokenizer,
		charVocab: args.charVocab,
		crfTransitions: resolved.crfTransitions ?? undefined,
		semiCRFTransitions: resolved.semiCRFTransitions ?? undefined,
		grammarFamilies: resolved.grammarFamilies ?? undefined,
		gazetteerLexicon: resolved.gazetteerLexicon ?? undefined,
		countryLexicon: resolved.countryLexicon ?? undefined,
		streetTypeLexicon: resolved.streetTypeLexicon ?? undefined,
		localitySurfaceLexicon: resolved.localitySurfaceLexicon ?? undefined,
		postcodes: args.postcodes,
		postcodePrefixes: args.postcodePrefixes,
		pairIndexes: args.pairIndexes,
		commitMessage: args.label,
		commitDescription: args.description,
		tag: args.hubTag,
	})
}

/**
 * Uploads a model release and its optional artifacts to the Hugging Face bucket.
 *
 * The function checks that each required file is reachable, then adds the
 * release to the locale's `releases.json`.
 * A release with `charVocab` is uploaded and left out of `releases.json`.
 */
export async function publishReleaseToHF(args: PublishHFOptions): Promise<void> {
	if (!args.version) {
		fail("version argument required (e.g. mailwoman release hf v5.9.0 …)")
	}

	if (!args.locale) {
		fail("--locale required (e.g. en-us)")
	}

	if (!args.label) {
		fail("--label required")
	}

	if (!args.description) {
		fail("--description required")
	}

	const bcp47 = args.locale
		.split("-")
		.map((part: string, i: number) => (i === 0 ? part.toLowerCase() : part.toUpperCase()))
		.join("-")

	const fstRemoteName = `fst-${bcp47}.bin`
	const fstPath = await stageOptionalBinary(args.fst ?? null, "FST gazetteer")

	console.error(`Publishing ${args.version} (${args.locale}) to HF Bucket...`)

	const encoderKind = await readDeclaredEncoder(args.modelCard)

	await verifyRequiredFiles(args, encoderKind)

	await verifyTrainingProvenance(args.modelCard!)

	const optionalTokenizer =
		encoderKind === "byte-stem" ? await stageOptionalBinary(args.tokenizer ?? null, "SentencePiece tokenizer") : null

	const postcodeBins = await stageBinaryList(args.postcodes ?? null, "postcode binary")
	const postcodePrefixBins = await stageBinaryList(args.postcodePrefixes ?? null, "postcode-prefix index")
	const postcodeCentroidBins = await stageBinaryList(args.postcodeCentroids ?? null, "postcode centroid binary")
	const pairIndexBins = await stageBinaryList(args.pairIndexes ?? null, "pair-index binary")
	const fstBins = await stageBinaryList(args.fsts ?? null, "FST binary")
	const gazetteerLexicon = await stageOptionalBinary(args.gazetteerLexicon ?? null, "gazetteer lexicon")
	const countryLexicon = await stageOptionalBinary(args.countryLexicon ?? null, "country lexicon")
	const streetTypeLexicon = await stageOptionalBinary(args.streetTypeLexicon ?? null, "street-type lexicon")

	const localitySurfaceLexicon = await stageOptionalBinary(
		args.localitySurfaceLexicon ?? null,
		"locality-surface lexicon"
	)

	const crfTransitions = await stageOptionalBinary(args.crfTransitions ?? null, "CRF transitions")
	const semiCRFTransitions = await stageOptionalBinary(args.semiCRFTransitions ?? null, "semi-CRF transitions")
	const grammarFamilies = await stageOptionalBinary(args.grammarFamilies ?? null, "grammar families")
	const polygonsDB = await stageOptionalBinary(args.polygons ?? null, "polygon DB")
	const fisherArtifacts = await stageBinaryList(args.fisher ?? null, "Fisher artifact")

	const splitEmbeddingFiles = args.splitEmbeddings
		? await Promise.all(
				SPLIT_EMBEDDING_FILES.map(async (name) => {
					const path = await stageOptionalBinary(`${args.splitEmbeddings}/${name}`, `split embedding ${name}`)

					return path ?? fail(`--split-embeddings ${args.splitEmbeddings} holds no ${name}`)
				})
			)
		: []

	await using slimDir = await temporaryDirectory("mw-release-slim-")

	const slimUploads = await stageSlimReleaseArtifacts(
		{
			encoderKind,
			bcp47,
			model: args.model,
			packedModel: args.packedModel,
			fstPath,
			slimFST: args.slimFST,
			localitySurfaceLexicon,
			localitySurfaceLexiconBin: args.localitySurfaceLexiconBin,
			postcodeBins,
			postcodeGBSectors: args.postcodeGBSectors,
		},
		slimDir.path
	)

	const slimNamedEntries: ReadonlyArray<readonly [string, string]> = slimUploads.map(
		({ remoteName, localPath }) => [remoteName, localPath] as const
	)

	const remoteBase = `${args.locale}/${args.version}`
	const required = requiredFilesFor(args, encoderKind)

	// Every optional single-file artifact uploaded into the release directory, in upload order.
	const optionalUploads: Array<[string, string | null]> = [
		["tokenizer.model", optionalTokenizer],
		[fstRemoteName, fstPath],
		["anchor-lexicon-v1.json", gazetteerLexicon],
		["country-surface-lexicon-v1.json", countryLexicon],
		[streetTypeLexicon ? basename(streetTypeLexicon) : "", streetTypeLexicon],
		[localitySurfaceLexicon ? basename(localitySurfaceLexicon) : "", localitySurfaceLexicon],
		["crf-transitions.json", crfTransitions],
		["semi-crf-transitions.json", semiCRFTransitions],
		["grammar-families.json", grammarFamilies],
		["wof-polygons.db", polygonsDB],
	]

	await uploadNamedArtifacts(
		required.map((f) => [f.remoteName, args[OPTION_TO_FIELD[f.option]]!] as const),
		remoteBase
	)

	await uploadFlatByBasename(
		[...postcodeBins, ...postcodePrefixBins, ...postcodeCentroidBins, ...pairIndexBins, ...fstBins],
		remoteBase
	)

	await uploadNamedArtifacts(optionalUploads, remoteBase)
	await uploadNamedArtifacts(slimNamedEntries, remoteBase)
	await uploadFlatByBasename([...fisherArtifacts, ...splitEmbeddingFiles], remoteBase)

	console.error(`Verifying ${required.length} artifacts via HTTPS...`)

	await verifyNamedArtifacts(
		[
			...required.map((f) => [f.remoteName, args[OPTION_TO_FIELD[f.option]]!] as const),
			["crf-transitions.json", crfTransitions] as const,
			["semi-crf-transitions.json", semiCRFTransitions] as const,
			["grammar-families.json", grammarFamilies] as const,
			[fstRemoteName, fstPath] as const,
			...slimNamedEntries,
		],
		remoteBase
	)

	await verifyFlatByBasename(
		[...fstBins, ...postcodePrefixBins, ...postcodeCentroidBins, ...fisherArtifacts, ...splitEmbeddingFiles],
		remoteBase
	)

	const uploads: ReleaseUpload[] = [
		...required.map((f) => ({
			remoteName: f.remoteName,
			localPath: args[OPTION_TO_FIELD[f.option]]!,
		})),
		...uploadsByBasename([
			...postcodeBins,
			...postcodePrefixBins,
			...postcodeCentroidBins,
			...pairIndexBins,
			...fstBins,
		]),
		...optionalUploads.flatMap(([remoteName, localPath]) => (localPath ? [{ remoteName, localPath }] : [])),
		...slimUploads,
		...uploadsByBasename([...fisherArtifacts, ...splitEmbeddingFiles]),
	]

	const releasesURL = `${BUCKET_RESOLVE}/${args.locale}/releases.json`
	const res = await hfClient.fetch<ReleaseManifest>({ url: releasesURL, validateStatus: () => true })

	// A family's first release starts its manifest.
	// Any other failure stops the publish so an unread manifest is never overwritten.
	const releases: ReleaseManifest = isSuccessStatus(res.status)
		? res.data
		: res.status === HTTP_NOT_FOUND
			? { locale: args.locale, defaultVersion: args.version, releases: [] }
			: fail(`failed to fetch ${releasesURL} (HTTP ${res.status})`)

	// A character-encoder release reads code points through its sealed vocabulary, so the browser runtime
	// must have the character load path, and the vocabulary size stands where a tokenizer's would.
	// A byte-stem release reads UTF-8 code-unit windows directly without a SentencePiece vocabulary.
	const encoderEntry: Record<string, unknown> = args.charVocab
		? {
				tokenizerVocab: await readCharVocabularySize(args.charVocab),
				encoder: "char",
				// The publisher uploads no calibration table for a character family, so the entry declares none.
				hasCalibration: false,
				requiresRuntime: [CHAR_ENCODER_CAPABILITY],
			}
		: encoderKind === "byte-stem"
			? { tokenizerVocab: 0, encoder: "byte-stem", requiresRuntime: [...BYTE_STEM_CAPABILITIES] }
			: { tokenizerVocab: await readTokenizerVocab(args.modelCard!) }

	const compactAnchors: Record<string, string> = {}

	for (const upload of uploads) {
		const match = /^(postcode-[a-z]{2})-(?:sectors|compact)\.bin$/u.exec(upload.remoteName)

		if (match?.[1]) {
			compactAnchors[`${match[1]}.bin`] = upload.remoteName
		}
	}

	const fstFileName = uploads.find((u) =>
		/^fst-(?!street-morphology)(?!.*-slim).*\.bin$/u.test(u.remoteName)
	)?.remoteName

	const fstSlimFileName = uploads.find((u) => /^fst-(?!street-morphology).*-slim\.bin$/u.test(u.remoteName))?.remoteName

	const newEntry: Record<string, unknown> = {
		version: args.version,
		label: args.label,
		description: args.description,
		modelSize: args.modelSize ?? ByteFormatter.formatIEC((await statPath(args.model!)).size),
		...encoderEntry,
		steps: args.steps ?? 100_000,
		hasFST: !!fstPath,
		...(fstFileName ? { fstFile: fstFileName } : {}),
		...(fstSlimFileName ? { fstSlimFile: fstSlimFileName } : {}),
		hasWOFDB: true,

		hasAnchor: postcodeBins.length > 0,
		postcodeAnchors: postcodeBins.map((localPath) => localPath.split("/").pop()!),
		...(Object.keys(compactAnchors).length ? { postcodeAnchorsCompact: compactAnchors } : {}),
		postcodePrefixes: postcodePrefixBins.map((localPath) => localPath.split("/").pop()!),
		postcodeCentroids: postcodeCentroidBins.map((localPath) => localPath.split("/").pop()!),
		hasPolygons: !!polygonsDB || (await servedOnDemoPath("wof-polygons.db", args.locale, args.version)),
		splitEmbeddings: splitEmbeddingFiles.length > 0,
		artifacts: await releaseArtifactIntegrity(uploads),
	}

	for (const flag of ["hasAnchor", "hasPolygons"]) {
		if (!newEntry[flag]) {
			console.warn(
				`⚠ ${flag}=false for ${args.version} — if the artifact will be staged to R2 later, releases.json must be re-patched or the demo silently degrades (rectangles / anchor-off).`
			)
		}
	}

	releases.releases = [newEntry, ...releases.releases.filter((r) => r.version !== args.version)]

	if (args.setDefault) {
		releases.defaultVersion = args.version
	}

	const tmpReleases = tempRootPath(`releases-${args.locale}-${Date.now()}.json`)
	await writeLocalJSONFile(releases, tmpReleases)
	await run("hf", ["buckets", "cp", tmpReleases, `${BUCKET_PATH}/${args.locale}/releases.json`])

	// Publish a neutral `global` release manifest alias beside the legacy default locale for the global byte-stem model.
	if (encoderKind === "byte-stem" && args.locale === DEFAULT_LOCALE) {
		const globalAlias = { ...releases, locale: DEFAULT_LOCALE }
		const tmpGlobalReleases = tempRootPath(`releases-${GLOBAL_RELEASE_LOCALE}-${Date.now()}.json`)
		await writeLocalJSONFile(globalAlias, tmpGlobalReleases)
		await run("hf", ["buckets", "cp", tmpGlobalReleases, `${BUCKET_PATH}/${GLOBAL_RELEASE_LOCALE}/releases.json`])

		console.error(`  ✓ ${GLOBAL_RELEASE_LOCALE}/releases.json alias updated, defaultVersion=${releases.defaultVersion}`)
	}

	console.error(`  ✓ releases.json updated, defaultVersion=${releases.defaultVersion}`)

	if (args.syncHub) {
		await syncPublishedReleaseToHub(args, {
			crfTransitions,
			semiCRFTransitions,
			grammarFamilies,
			gazetteerLexicon,
			countryLexicon,
			streetTypeLexicon,
			localitySurfaceLexicon,
		})
	}

	console.error(`\n✓ ${args.version} (${args.locale}) published successfully.`)
	console.error(`  Demo: https://mailwoman.post/demo/`)
}
