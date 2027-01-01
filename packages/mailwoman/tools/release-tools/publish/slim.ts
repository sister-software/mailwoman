// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Derives and stages the slim browser and Worker runtime sibling artifacts
 * (`model.mwn1`, `fst-<bcp47>-slim.bin`, binary `GLX1` locality-surface lexicon, and
 * compact sector postcode tables) shared by Hugging Face bucket and Hub model publishes.
 */

import { isCompactablePostcodeCountry } from "@mailwoman/codex/labels/postcode/compact"
import {
	binaryLexiconPathFor,
	parseGazetteerLexicon,
	serializeGazetteerLexiconBinary,
} from "@mailwoman/neural/channels/gazetteer-inference"
import { convertONNXToMWN1 } from "@mailwoman/neural/mwn1/convert"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import {
	aggregateCompactPostcodeEntries,
	type PostcodeBinaryEntry,
	PostcodeBinaryLookup,
	serializePostcodeBinary,
} from "@mailwoman/postcode/binary-resolver"
import { deserializeFST, readFSTProvenance, serializeFST } from "@mailwoman/resolver-wof-sqlite/fst/serialize"
import { basename, type PathBuilderLike, resolvePath } from "path-ts"

/**
 * One file the publisher stages or uploads into a release target: the served filename
 * and the local path it is read from.
 */
export interface ReleaseUpload {
	remoteName: string
	localPath: string
}

/**
 * Inputs for deriving or staging the four slim runtime artifacts beside a release's files.
 *
 * Covers `model.mwn1`, `fst-<bcp47>-slim.bin`, `GLX1` locality lexicons, and sector postcodes.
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
 * Formats a release locale slug such as `en-us` into BCP 47 region casing (`en-US`).
 */
export function formatLocaleBCP47(locale: string): string {
	return locale
		.trim()
		.split("-")
		.map((part, index) => (index === 0 ? part.toLowerCase() : part.toUpperCase()))
		.join("-")
}

/**
 * Validates that an optional binary path exists and is non-empty, returning `null` when omitted.
 */
export async function stageOptionalBinary(spec: string | null, label: string): Promise<string | null> {
	const localPath = spec || null

	if (localPath && (!(await pathExists(localPath)) || !(await statPath(localPath)).size)) {
		throw new CommandError(`${label} ${localPath} missing/empty`)
	}

	return localPath
}

/**
 * Returns the remote filenames that {@linkcode stageSlimReleaseArtifacts} will derive
 * into a staging directory from `input` without reading binary payloads.
 */
export function plannedDerivedSlimArtifactNames(input: {
	encoderKind: string | null
	bcp47: string
	hasModel: boolean
	hasExplicitPackedModel: boolean
	hasFullFST: boolean
	hasExplicitSlimFST: boolean
	localitySurfaceLexicon?: string | null
	hasExplicitLocalitySurfaceLexiconBin: boolean
	postcodeBins: readonly string[]
	hasExplicitPostcodeGBSectors: boolean
	existingRemoteNames?: ReadonlySet<string>
}): string[] {
	const derived: string[] = []
	const existing = input.existingRemoteNames ?? new Set<string>()

	if (
		!input.hasExplicitPackedModel &&
		!existing.has("model.mwn1") &&
		input.encoderKind === "byte-stem" &&
		input.hasModel
	) {
		derived.push("model.mwn1")
	}

	const slimFSTRemoteName = `fst-${input.bcp47}-slim.bin`

	if (!input.hasExplicitSlimFST && !existing.has(slimFSTRemoteName) && input.hasFullFST) {
		derived.push(slimFSTRemoteName)
	}

	if (
		!input.hasExplicitLocalitySurfaceLexiconBin &&
		input.localitySurfaceLexicon &&
		input.localitySurfaceLexicon.toLowerCase().endsWith(".json")
	) {
		const remoteName = binaryLexiconPathFor(basename(input.localitySurfaceLexicon))

		if (remoteName && !existing.has(remoteName)) {
			derived.push(remoteName)
		}
	}

	const seenCompact = new Set<string>([...existing, ...input.postcodeBins.map((file) => basename(file))])

	if (input.hasExplicitPostcodeGBSectors) {
		seenCompact.add("postcode-gb-sectors.bin")
	}

	for (const fullPath of input.postcodeBins) {
		const match = /^postcode-([a-z]{2})\.bin$/u.exec(basename(fullPath))

		if (!match?.[1] || !isCompactablePostcodeCountry(match[1])) continue

		const compactName = `postcode-${match[1]}-sectors.bin`

		if (seenCompact.has(compactName)) continue

		derived.push(compactName)
		seenCompact.add(compactName)
	}

	return derived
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
