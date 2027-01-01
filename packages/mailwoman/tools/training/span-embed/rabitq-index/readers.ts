// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Local file readers opening per-country and single-file dense-ordinal `RBQ1` + `RBM1` indexes.
 */

import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { openRaBitQIndex, type RaBitQSearchHit } from "@mailwoman/neural/rabitq/codec"
import { readRaBitQHeader, type RaBitQExpectedBinding, type RaBitQHeader } from "@mailwoman/neural/rabitq/format"
import { createRaBitQRotation } from "@mailwoman/neural/rabitq/rotation"
import {
	openRaBitQMetadataSidecar,
	RaBitQSidecarError,
	type RaBitQMetadataRecord,
	type RaBitQMetadataSidecar,
} from "@mailwoman/neural/rabitq/sidecar"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { dirname, PathBuilder, type PathBuilderLike } from "path-ts"

import type { LearnedSpanRetrievalCandidate, LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import {
	DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
	DEFAULT_MAX_COUNTRY_SIDECAR_BYTES,
	DEFAULT_MAX_LOADED_COUNTRIES,
	ScopedRBQ1IndexMap,
	type CountryRBQ1DirectoryManifest,
} from "#geocode/correction/learned-routing/scoped-index"

/**
 * Opens a per-country `RBQ1` directory (`manifest.json` + `<cc>.rbq1` + `<cc>.meta.rbm1`)
 * backed by `WebNeuralWASMRunner`.
 *
 * When `manifest.schemaVersion >= 2`, loads and verifies every country's `RBM1` sidecar
 * against its SHA-256 digest, record count, and snapshot hash before serving hits.
 */
export async function openCountryRBQ1Directory(opts: {
	readonly dirPath: PathBuilderLike
	readonly mwn1Bytes: Uint8Array
	readonly resolveHit?: (
		country: string,
		hit: RaBitQSearchHit,
		metadata?: RaBitQMetadataRecord | null
	) => LearnedSpanRetrievalCandidate | null
	readonly maxBlobBytes?: number
	readonly maxSidecarBytes?: number
	readonly maxLoadedCountries?: number
	readonly wasmBytes?: Uint8Array
}): Promise<{
	readonly retriever: ScopedRBQ1IndexMap
	readonly manifest: CountryRBQ1DirectoryManifest
	readonly release: () => Promise<void>
}> {
	const dir = PathBuilder.from(opts.dirPath.toString())
	const manifestPath = dir("manifest.json")
	const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(manifestPath)
	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow

	const runner = await WebNeuralWASMRunner.fromBytes(
		opts.mwn1Bytes,
		opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : undefined
	)

	const retriever = new ScopedRBQ1IndexMap({
		manifest,
		embedSpan: (text) => runner.embedByteStem(segmentByteUnits(text), byteWindow),
		loadCountryBlob: async (_country, entry) => {
			const blobPath = dir(entry.file)

			if (!(await pathExists(blobPath))) return null

			return new Uint8Array(await readLocalBuffer(blobPath))
		},
		loadCountrySidecar: async (_country, entry) => {
			if (!entry.sidecarFile) return null

			const sidecarPath = dir(entry.sidecarFile)

			if (!(await pathExists(sidecarPath))) return null

			return new Uint8Array(await readLocalBuffer(sidecarPath))
		},
		...(opts.resolveHit ? { resolveHit: opts.resolveHit } : {}),
		maxBlobBytes: opts.maxBlobBytes ?? DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
		maxSidecarBytes: opts.maxSidecarBytes ?? DEFAULT_MAX_COUNTRY_SIDECAR_BYTES,
		maxLoadedCountries: opts.maxLoadedCountries ?? DEFAULT_MAX_LOADED_COUNTRIES,
	})

	return {
		retriever,
		manifest,
		release: () => runner.release(),
	}
}

/**
 * Opens a single-file `RBQ1` blob and its paired `RBM1` dense-ordinal sidecar.
 */
export async function openSingleFileRBQ1Index(opts: {
	readonly filePath: PathBuilderLike
	readonly mwn1Bytes: Uint8Array
	readonly sidecarPath?: PathBuilderLike | null
	readonly manifestPath?: PathBuilderLike | null
	readonly resolveHit?: (
		hit: RaBitQSearchHit,
		metadata?: RaBitQMetadataRecord | null
	) => LearnedSpanRetrievalCandidate | null
	readonly rotationSeed?: string | number
	readonly wasmBytes?: Uint8Array
}): Promise<{
	readonly retriever: LearnedSpanRetriever
	readonly header: RaBitQHeader
	readonly sidecar: RaBitQMetadataSidecar | null
	readonly sidecarByteLength: number
	readonly release: () => Promise<void>
}> {
	const filePathText = opts.filePath.toString()
	const bytes = new Uint8Array(await readLocalBuffer(PathBuilder.from(filePathText)))
	const header = readRaBitQHeader(bytes)
	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const rotationSeed = opts.rotationSeed ?? `mailwoman-rabitq-${header.encoderVersion}`
	const rotation = await createRaBitQRotation(header.dim, rotationSeed)

	const expectedBinding: RaBitQExpectedBinding = {
		encoderVersion: header.encoderVersion,
		normalizerVersion: header.normalizerVersion,
		rotationSeedHash: header.rotationSeedHash,
		bitDepth: header.bitDepth,
		sourceSnapshotHash: header.sourceSnapshotHash,
		dim: header.dim,
	}

	// Verify header binding at open time before serving any retrieval queries.
	openRaBitQIndex(bytes, expectedBinding, rotation)

	const manifestCandidate =
		opts.manifestPath != null
			? PathBuilder.from(opts.manifestPath.toString())
			: PathBuilder.from(`${filePathText}.manifest.json`)

	let manifestSidecarSHA256: string | undefined
	let manifestSidecarPath: PathBuilder | null = null

	if (await pathExists(manifestCandidate)) {
		const manifestDoc = await readLocalJSONFile<{
			readonly sidecarFile?: string | null
			readonly sidecarSHA256?: string | null
		}>(manifestCandidate)

		if (manifestDoc.sidecarSHA256) {
			manifestSidecarSHA256 = manifestDoc.sidecarSHA256
		}

		if (manifestDoc.sidecarFile) {
			manifestSidecarPath = PathBuilder.from(dirname(filePathText))(manifestDoc.sidecarFile)
		}
	}

	const defaultSidecarPath = PathBuilder.from(`${filePathText}.meta.rbm1`)

	const resolvedSidecarPath =
		opts.sidecarPath != null
			? PathBuilder.from(opts.sidecarPath.toString())
			: manifestSidecarPath != null
				? manifestSidecarPath
				: defaultSidecarPath

	let sidecar: RaBitQMetadataSidecar | null = null
	let sidecarByteLength = 0
	let sidecarSHA256 = ""

	if (await pathExists(resolvedSidecarPath)) {
		const sidecarBytes = new Uint8Array(await readLocalBuffer(resolvedSidecarPath))

		sidecar = await openRaBitQMetadataSidecar(sidecarBytes, {
			recordCount: header.recordCount,
			sourceSnapshotHash: header.sourceSnapshotHash,
			...(manifestSidecarSHA256 ? { expectedSHA256: manifestSidecarSHA256 } : {}),
		})

		sidecarByteLength = sidecarBytes.byteLength
		sidecarSHA256 = sha256Hex(sidecarBytes)
	} else if (opts.sidecarPath != null || manifestSidecarSHA256 != null || !opts.resolveHit) {
		throw new RaBitQSidecarError(`Missing RBM1 metadata sidecar at ${resolvedSidecarPath.toString()}`)
	}

	const runner = await WebNeuralWASMRunner.fromBytes(
		opts.mwn1Bytes,
		opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : undefined
	)

	const resolveHitFn = (hit: RaBitQSearchHit): LearnedSpanRetrievalCandidate | null => {
		const record = sidecar?.getByOrdinal(hit.recordID) ?? null

		if (opts.resolveHit != null) {
			return opts.resolveHit(hit, record)
		}

		if (!record) return null

		return {
			recordID: hit.recordID,
			id: record.fullID,
			name: record.name,
			countryCode: record.country,
			parentID: record.parentID,
			placetype: record.placetype,
			lat: record.lat,
			lon: record.lon,
			population: record.population,
			source: record.sourceLineage,
			embedCosine: hit.score,
		}
	}

	const blobSHA256 = sha256Hex(bytes)

	const indexVersion = `${header.encoderVersion}:${header.bitDepth}:${blobSHA256}:${sidecarSHA256}:${header.sourceSnapshotHash}`

	const scopeBlob = {
		bytes,
		expectedBinding,
		rotation,
		resolveHit: resolveHitFn,
		fromCache: false,
	}

	let servedOnce = false

	const retriever: LearnedSpanRetriever = {
		indexVersion,
		scopeIndexVersion: () => indexVersion,
		embedSpan: (text) => runner.embedByteStem(segmentByteUnits(text), byteWindow),
		loadScopeBlob: async () => {
			if (servedOnce) {
				return { ...scopeBlob, fromCache: true }
			}

			servedOnce = true

			return scopeBlob
		},
	}

	return {
		retriever,
		header,
		sidecar,
		sidecarByteLength,
		release: () => runner.release(),
	}
}
