// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stages, verifies, and publishes learned correction artifacts to `mailwoman-public`.
 *
 * Covers three artifact groups:
 * - `mailwoman/span-embed/v1/span-embed-v1.mwn1` (immutable, gzip-encoded, SHA-256 verified),
 * - `mailwoman/span-embed/v1/by-country-v2/` (per-country `.rbq1` + `.meta.rbm1` gzip-encoded,
 *   with `manifest.json` uploaded last after every referenced binary succeeds),
 * - `mailwoman/<locale>/<version>/correction-ranker.json` (immutable compact JSON, SHA-256 verified).
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readFileRange, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { isDirectory, isFile, readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"
import type { CountryRBQ1DirectoryManifest } from "mailwoman/geocode/correction/learned-routing/scoped-index"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	executePublicBucketUploads,
	IMMUTABLE_CACHE_CONTROL,
	MUTABLE_CACHE_CONTROL,
	type PublicBucketEnvironment,
	type PublicBucketTransport,
	type PublicBucketUpload,
	type PublishToPublicBucketResult,
} from "#tools/publish/public-bucket"

/**
 * Default version segment under `mailwoman/span-embed/` for the packed span encoder.
 */
export const DEFAULT_SPAN_EMBED_VERSION = "v1"

/**
 * Default directory segment under `mailwoman/span-embed/<version>/` for per-country `RBQ1` + `RBM1` indexes.
 */
export const DEFAULT_BY_COUNTRY_VARIANT = "by-country-v2"

/**
 * Published object filename for a locale release's calibrated correction ranker.
 */
export const CORRECTION_RANKER_FILENAME = "correction-ranker.json"

const GZIP_MAGIC_0 = 0x1f
const GZIP_MAGIC_1 = 0x8b
const SHA256_HEX_RE = /^[0-9a-f]{64}$/u

/**
 * Category of one verified correction artifact in a publish plan.
 */
export type CorrectionArtifactKind =
	| "span-embed-model"
	| "rbq1-blob"
	| "rbm1-sidecar"
	| "by-country-manifest"
	| "correction-ranker"

/**
 * One verified correction artifact object scheduled for upload to `mailwoman-public`.
 */
export interface VerifiedCorrectionUpload extends PublicBucketUpload {
	/**
	 * Lowercase 64-character hex SHA-256 digest of the local uncompressed file.
	 */
	readonly sha256: string
	readonly kind: CorrectionArtifactKind
}

/**
 * Inputs for {@link planCorrectionArtifactUploads}.
 */
export interface PlanCorrectionArtifactsOptions {
	/**
	 * Local path to `span-embed-v1.mwn1` (uploaded as `mailwoman/span-embed/<version>/span-embed-<version>.mwn1`).
	 */
	readonly spanEmbedModelPath?: PathBuilderLike
	/**
	 * Optional expected SHA-256 hex digest for `spanEmbedModelPath`.
	 */
	readonly expectedSpanEmbedSHA256?: string
	/**
	 * Version directory under `span-embed/` (default `"v1"`).
	 */
	readonly spanEmbedVersion?: string
	/**
	 * Local directory holding `manifest.json`, `<cc>.rbq1`, and `<cc>.meta.rbm1`.
	 */
	readonly byCountryDir?: PathBuilderLike
	/**
	 * Variant directory under `span-embed/<version>/` (default `"by-country-v2"`).
	 */
	readonly byCountryVariant?: string
	/**
	 * Local path to `correction-ranker.json` (or `correction-ranker-v*.json`).
	 */
	readonly rankerPath?: PathBuilderLike
	/**
	 * Optional expected SHA-256 hex digest for `rankerPath`.
	 */
	readonly expectedRankerSHA256?: string
	/**
	 * Locale segment for `mailwoman/<locale>/<version>/correction-ranker.json`.
	 */
	readonly locale?: string
	/**
	 * Release version segment for `mailwoman/<locale>/<version>/correction-ranker.json`.
	 */
	readonly version?: string
	/**
	 * Bucket key prefix (default `"mailwoman"`).
	 */
	readonly prefix?: string
}

/**
 * Options for {@link publishCorrectionArtifacts}.
 */
export interface PublishCorrectionArtifactsOptions extends PlanCorrectionArtifactsOptions {
	readonly bucket?: string
	readonly dryRun?: boolean
	readonly env?: PublicBucketEnvironment
	readonly upload?: PublicBucketTransport
	readonly onObject?: (line: string) => void
	readonly skipUnchanged?: boolean
}

/**
 * Result returned by {@link publishCorrectionArtifacts}, including the ordered verified upload plan.
 */
export interface PublishCorrectionArtifactsResult extends PublishToPublicBucketResult {
	readonly uploads: readonly VerifiedCorrectionUpload[]
}

function normalizeExpectedSHA256(label: string, digest: string): string {
	const normalized = digest.trim().toLowerCase()

	if (!SHA256_HEX_RE.test(normalized)) {
		throw new CommandError(`invalid expected SHA-256 for ${label}: ${digest}`)
	}

	return normalized
}

async function assertNotPrecompressedGzip(file: PathBuilderLike, relativePath: string): Promise<void> {
	const head = await readFileRange(file, 0, 2)

	if (head[0] === GZIP_MAGIC_0 && head[1] === GZIP_MAGIC_1) {
		throw new CommandError(
			`refusing to publish ${relativePath}: the staged file is already gzip data. Stage the uncompressed file.`
		)
	}
}

async function verifyExpectedDigest(file: PathBuilderLike, label: string, expectedDigest?: string): Promise<string> {
	const actual = await sha256File(file)

	if (expectedDigest != null) {
		const expected = normalizeExpectedSHA256(label, expectedDigest)

		if (actual !== expected) {
			throw new CommandError(`SHA-256 mismatch for ${label}: expected ${expected}, got ${actual}`)
		}
	}

	return actual
}

/**
 * Validates and orders correction artifacts before any credentials are read or bytes are uploaded.
 *
 * Verifies every local file against its expected SHA-256 digest and manifest metadata, rejects
 * precompressed gzip binaries, and places `by-country-v2/manifest.json` last after every `<cc>.rbq1`
 * and `<cc>.meta.rbm1` object so readers never observe a manifest pointing at absent blobs.
 *
 * @throws {CommandError} When required inputs are missing, a file is absent or precompressed,
 * a ranker artifact fails schema validation, or any byte length or SHA-256 digest disagrees.
 */
export async function planCorrectionArtifactUploads(
	options: PlanCorrectionArtifactsOptions
): Promise<VerifiedCorrectionUpload[]> {
	if (!options.spanEmbedModelPath && !options.byCountryDir && !options.rankerPath) {
		throw new CommandError("at least one artifact path is required: spanEmbedModelPath, byCountryDir, or rankerPath")
	}

	const prefix = (options.prefix ?? "mailwoman").replace(/\/+$/u, "")
	const spanEmbedVersion = (options.spanEmbedVersion ?? DEFAULT_SPAN_EMBED_VERSION).trim()
	const byCountryVariant = (options.byCountryVariant ?? DEFAULT_BY_COUNTRY_VARIANT).trim()

	if (!spanEmbedVersion || spanEmbedVersion.includes("/")) {
		throw new CommandError(`invalid spanEmbedVersion: "${spanEmbedVersion}"`)
	}

	if (!byCountryVariant || byCountryVariant.includes("/")) {
		throw new CommandError(`invalid byCountryVariant: "${byCountryVariant}"`)
	}

	const uploads: VerifiedCorrectionUpload[] = []
	let spanEmbedSHA256: string | null = null

	if (options.spanEmbedModelPath) {
		const modelFile = options.spanEmbedModelPath.toString()

		if (!(await isFile(modelFile))) {
			throw new CommandError(`span-embed model file not found: ${modelFile}`)
		}

		const relativePath = `span-embed/${spanEmbedVersion}/span-embed-${spanEmbedVersion}.mwn1`

		await assertNotPrecompressedGzip(modelFile, relativePath)
		spanEmbedSHA256 = await verifyExpectedDigest(modelFile, relativePath, options.expectedSpanEmbedSHA256)

		uploads.push({
			file: modelFile,
			relativePath,
			key: `${prefix}/${relativePath}`,
			size: await readFileSize(modelFile),
			contentType: "application/octet-stream",
			cacheControl: IMMUTABLE_CACHE_CONTROL,
			contentEncoding: "gzip",
			sha256: spanEmbedSHA256,
			kind: "span-embed-model",
		})
	}

	if (options.rankerPath) {
		const rankerFile = options.rankerPath.toString()

		if (!(await isFile(rankerFile))) {
			throw new CommandError(`correction ranker file not found: ${rankerFile}`)
		}

		const locale = options.locale?.trim().toLowerCase() ?? ""
		const version = options.version?.trim() ?? ""

		if (!locale || locale.includes("/") || !version || version.includes("/")) {
			throw new CommandError("publishing a correction ranker requires non-empty locale and version segments")
		}

		const rawRanker = await readLocalJSONFile<unknown>(rankerFile)

		validateLearnedRankerArtifact(rawRanker)

		const relativePath = `${locale}/${version}/${CORRECTION_RANKER_FILENAME}`
		const sha256 = await verifyExpectedDigest(rankerFile, relativePath, options.expectedRankerSHA256)

		uploads.push({
			file: rankerFile,
			relativePath,
			key: `${prefix}/${relativePath}`,
			size: await readFileSize(rankerFile),
			contentType: "application/json",
			cacheControl: IMMUTABLE_CACHE_CONTROL,
			contentEncoding: null,
			sha256,
			kind: "correction-ranker",
		})
	}

	if (options.byCountryDir) {
		const dir = PathBuilder.from(options.byCountryDir.toString())

		if (!(await isDirectory(dir))) {
			throw new CommandError(`by-country index directory not found: ${dir.toString()}`)
		}

		const manifestPath = dir("manifest.json")

		if (!(await isFile(manifestPath))) {
			throw new CommandError(`by-country index manifest not found: ${manifestPath.toString()}`)
		}

		const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(manifestPath)

		if (manifest.schemaVersion < 2) {
			throw new CommandError(
				`refusing to publish by-country manifest with schemaVersion ${manifest.schemaVersion}: v2 with RBM1 sidecars is required`
			)
		}

		if (spanEmbedSHA256 != null && manifest.encoderSHA256 && spanEmbedSHA256 !== manifest.encoderSHA256) {
			throw new CommandError(
				`span-embed model SHA-256 (${spanEmbedSHA256}) disagrees with by-country manifest encoderSHA256 (${manifest.encoderSHA256})`
			)
		}

		const countries = Object.keys(manifest.entries).toSorted()

		if (!countries.length) {
			throw new CommandError(`by-country manifest at ${manifestPath.toString()} lists zero countries`)
		}

		const baseRel = `span-embed/${spanEmbedVersion}/${byCountryVariant}`

		for (const country of countries) {
			const entry = manifest.entries[country]!
			const blobPath = dir(entry.file)
			const blobRel = `${baseRel}/${entry.file}`

			if (!(await isFile(blobPath))) {
				throw new CommandError(`missing RBQ1 blob listed in manifest for ${country}: ${blobPath.toString()}`)
			}

			await assertNotPrecompressedGzip(blobPath, blobRel)

			const blobSize = await readFileSize(blobPath)

			if (blobSize !== entry.blobByteLength) {
				throw new CommandError(
					`RBQ1 byte length mismatch for ${country} (${blobRel}): expected ${entry.blobByteLength}, got ${blobSize}`
				)
			}

			const blobSHA256 = await verifyExpectedDigest(blobPath, blobRel, entry.blobSHA256)

			uploads.push({
				file: blobPath.toString(),
				relativePath: blobRel,
				key: `${prefix}/${blobRel}`,
				size: blobSize,
				contentType: "application/octet-stream",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
				contentEncoding: "gzip",
				sha256: blobSHA256,
				kind: "rbq1-blob",
			})

			if (!entry.sidecarFile || !entry.sidecarSHA256 || entry.sidecarByteLength == null) {
				throw new CommandError(
					`manifest entry for ${country} is missing required sidecarFile, sidecarSHA256, or sidecarByteLength`
				)
			}

			const sidecarPath = dir(entry.sidecarFile)
			const sidecarRel = `${baseRel}/${entry.sidecarFile}`

			if (!(await isFile(sidecarPath))) {
				throw new CommandError(`missing RBM1 sidecar listed in manifest for ${country}: ${sidecarPath.toString()}`)
			}

			await assertNotPrecompressedGzip(sidecarPath, sidecarRel)

			const sidecarSize = await readFileSize(sidecarPath)

			if (sidecarSize !== entry.sidecarByteLength) {
				throw new CommandError(
					`RBM1 byte length mismatch for ${country} (${sidecarRel}): expected ${entry.sidecarByteLength}, got ${sidecarSize}`
				)
			}

			const sidecarSHA256 = await verifyExpectedDigest(sidecarPath, sidecarRel, entry.sidecarSHA256)

			uploads.push({
				file: sidecarPath.toString(),
				relativePath: sidecarRel,
				key: `${prefix}/${sidecarRel}`,
				size: sidecarSize,
				contentType: "application/octet-stream",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
				contentEncoding: "gzip",
				sha256: sidecarSHA256,
				kind: "rbm1-sidecar",
			})
		}

		// Queue manifest.json last so every referenced .rbq1 and .meta.rbm1 blob is stored before it becomes visible.
		const manifestRel = `${baseRel}/manifest.json`
		const manifestSHA256 = await sha256File(manifestPath)

		uploads.push({
			file: manifestPath.toString(),
			relativePath: manifestRel,
			key: `${prefix}/${manifestRel}`,
			size: await readFileSize(manifestPath),
			contentType: "application/json",
			cacheControl: MUTABLE_CACHE_CONTROL,
			contentEncoding: null,
			sha256: manifestSHA256,
			kind: "by-country-manifest",
		})
	}

	return uploads
}

/**
 * Verifies and publishes correction artifacts to `mailwoman-public` in manifest-last order.
 *
 * When `dryRun` is true, reads no credentials and invokes no upload transport.
 */
export async function publishCorrectionArtifacts(
	options: PublishCorrectionArtifactsOptions
): Promise<PublishCorrectionArtifactsResult> {
	const prefix = (options.prefix ?? "mailwoman").replace(/\/+$/u, "")
	const uploads = await planCorrectionArtifactUploads({ ...options, prefix })

	const result = await executePublicBucketUploads(uploads, {
		prefix,
		...(options.bucket != null ? { bucket: options.bucket } : {}),
		...(options.dryRun != null ? { dryRun: options.dryRun } : {}),
		...(options.env != null ? { env: options.env } : {}),
		...(options.upload != null ? { upload: options.upload } : {}),
		...(options.onObject != null ? { onObject: options.onObject } : {}),
		...(options.skipUnchanged != null ? { skipUnchanged: options.skipUnchanged } : {}),
	})

	return {
		...result,
		uploads,
	}
}
