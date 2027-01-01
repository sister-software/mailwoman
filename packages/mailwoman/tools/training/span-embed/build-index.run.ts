// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`.
 *
 * Writes either one dense-ordinal `RBQ1` file + `RBM1` sidecar or a per-country directory
 * (`<cc>.rbq1`, `<cc>.meta.rbm1`, and `manifest.json` published last).
 */

import type { RaBitQBitDepth } from "@mailwoman/neural/rabitq/format"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import {
	makeDirectories,
	movePath,
	removePathIfPresent,
	writeLocalFile,
	writeLocalJSONFileAtomically,
} from "@mailwoman/platform-node/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { basename, PathBuilder, resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	buildByCountryRaBitQIndexes,
	buildSpanEmbedRaBitQIndex,
	DEFAULT_SPAN_INDEX_BIT_DEPTH,
	filterSpanIndexCandidates,
	parseSpanIndexScope,
	type SpanIndexCandidate,
} from "#tools/training/span-embed/rabitq-index"
import {
	DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX,
	DEFAULT_SPAN_INDEX_MAX_WOF,
	loadByCountryWOFCandidates,
	loadScopedWOFCandidates,
	type LoadedCandidateDBStats,
} from "#tools/training/span-embed/rabitq-index/provenance"

const { values } = parseArguments({
	options: {
		model: { type: "string" },
		candidates: { type: "string" },
		"candidate-db": { type: "string" },
		scope: { type: "string" },
		countries: { type: "string" },
		"max-wof": { type: "string", default: String(DEFAULT_SPAN_INDEX_MAX_WOF) },
		"max-per-country": { type: "string", default: String(DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX) },
		out: { type: "string" },
		report: { type: "string" },
		"bit-depth": { type: "string", default: String(DEFAULT_SPAN_INDEX_BIT_DEPTH) },
		k: { type: "string", default: "10" },
		"rotation-seed": { type: "string" },
		"encoder-version": { type: "string" },
	},
})

if (!values.model || !values.out) {
	throw new Error("missing required --model <span-embed.mwn1> and --out <index.rbq1 | output-dir>")
}

if (!values.candidates && !values["candidate-db"] && !values.scope) {
	throw new Error(
		"provide --candidates <jsonl>, --candidate-db <candidate.db>, or --scope <global-places|country:CC|by-country>"
	)
}

const SUPPORTED_RABITQ_BIT_DEPTHS = new Set<number>([1, 2, 4, 8])
const rawBitDepth = integerArgument("bit-depth", values["bit-depth"])

if (!SUPPORTED_RABITQ_BIT_DEPTHS.has(rawBitDepth)) {
	throw new Error(`--bit-depth must be 1, 2, 4, or 8; got ${rawBitDepth}`)
}

const parsedScope = values.scope ? parseSpanIndexScope(values.scope) : null
const mwn1Bytes = new Uint8Array(await readLocalBuffer(resolvePath(values.model)))

if (parsedScope?.kind === "by-country") {
	const maxPerCountry = integerArgument("max-per-country", values["max-per-country"])

	if (maxPerCountry <= 0) {
		throw new Error(`--max-per-country must be a positive integer; got ${maxPerCountry}`)
	}

	const countriesFilter = values.countries
		? values.countries
				.split(",")
				.map((cc) => cc.trim().toUpperCase())
				.filter((cc) => cc.length === 2)
		: null

	let candidatesByCountry: Map<string, SpanIndexCandidate[]>
	const statsBox: { stats?: LoadedCandidateDBStats } = {}

	if (values.candidates) {
		const loaded = await Array.fromAsync(
			JSONSpliterator.fromAsync<SpanIndexCandidate>(resolvePath(values.candidates).toString())
		)

		candidatesByCountry = new Map()
		const filterSet = countriesFilter?.length ? new Set(countriesFilter) : null

		for (const cand of loaded) {
			const cc = cand.country?.trim().toUpperCase() ?? null

			if (!cc || !/^[A-Z]{2}$/u.test(cc) || cc === "ZZ") continue

			if (filterSet && !filterSet.has(cc)) continue

			const bucket = candidatesByCountry.get(cc) ?? []

			if (bucket.length < maxPerCountry) {
				bucket.push(cand)
				candidatesByCountry.set(cc, bucket)
			}
		}
	} else {
		const candidateDBPath = values["candidate-db"]
			? resolvePath(values["candidate-db"])
			: wofDatabasePath("candidate.db")

		candidatesByCountry = await loadByCountryWOFCandidates({
			candidateDBPath,
			countries: countriesFilter,
			maxPerCountry,
			statsOut: statsBox,
		})
	}

	const built = await buildByCountryRaBitQIndexes({
		mwn1Bytes,
		candidatesByCountry,
		bitDepth: rawBitDepth as RaBitQBitDepth,
		maxRecordsPerCountry: maxPerCountry,
		candidateDBStats: statsBox.stats ?? null,
		quantizationK: integerArgument("k", values.k),
		...(values["rotation-seed"] ? { rotationSeedPrefix: values["rotation-seed"] } : {}),
		...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
	})

	const outDir = PathBuilder.from(resolvePath(values.out).toString())
	const stageDir = outDir(`.staging-${process.pid}-${Date.now()}`)

	await makeDirectories(outDir, stageDir)

	try {
		// Stage every blob and sidecar before moving them into place, then publish manifest.json last.
		for (const { entry, blob, sidecarBytes } of built.entries.values()) {
			await writeLocalFile(blob, stageDir(entry.file))

			if (entry.sidecarFile) {
				await writeLocalFile(sidecarBytes, stageDir(entry.sidecarFile))
			}
		}

		for (const { entry } of built.entries.values()) {
			await movePath(stageDir(entry.file), outDir(entry.file))

			if (entry.sidecarFile) {
				await movePath(stageDir(entry.sidecarFile), outDir(entry.sidecarFile))
			}
		}
	} finally {
		await removePathIfPresent(stageDir)
	}

	const manifestPath = outDir("manifest.json")

	await writeLocalJSONFileAtomically(built.manifest, manifestPath)

	if (values.report) {
		const reportPath = resolvePath(values.report)

		await writeLocalJSONFileAtomically(built.manifest, reportPath)
	}

	console.log(
		`wrote ${built.manifest.totalCountries} country RBQ1 + RBM1 files to ${outDir.toString()}: ` +
			`${built.manifest.totalRecords} records, maxBlobBytes=${built.manifest.maxBlobBytes}, ` +
			`maxSidecarBytes=${built.manifest.maxSidecarBytes ?? 0}, ${built.manifest.bitDepth}-bit, ` +
			`zeroODbLVerified=${built.manifest.zeroODbLVerified}, encoder=${built.manifest.encoderVersion}; ` +
			`manifest ${manifestPath.toString()}${values.report ? `; report ${resolvePath(values.report).toString()}` : ""}`
	)
} else {
	const maxWOF = integerArgument("max-wof", values["max-wof"])

	if (maxWOF <= 0) {
		throw new Error(`--max-wof must be a positive integer; got ${maxWOF}`)
	}

	let candidates: SpanIndexCandidate[]

	if (values.candidates) {
		const loaded = await Array.fromAsync(
			JSONSpliterator.fromAsync<SpanIndexCandidate>(resolvePath(values.candidates).toString())
		)

		candidates = filterSpanIndexCandidates(loaded, {
			scope: parsedScope,
			maxCandidates: maxWOF,
		})
	} else {
		const candidateDBPath = values["candidate-db"]
			? resolvePath(values["candidate-db"])
			: wofDatabasePath("candidate.db")

		candidates = await loadScopedWOFCandidates({
			candidateDBPath,
			scope: parsedScope ?? { kind: "global-places", label: "global-places" },
			maxWOF,
		})
	}

	const outFile = resolvePath(values.out)
	const sidecarFileName = `${basename(outFile.toString())}.meta.rbm1`
	const sidecarPath = resolvePath(`${outFile.toString()}.meta.rbm1`)
	const manifestPath = resolvePath(`${outFile.toString()}.manifest.json`)

	const built = await buildSpanEmbedRaBitQIndex({
		mwn1Bytes,
		candidates,
		bitDepth: rawBitDepth as RaBitQBitDepth,
		k: integerArgument("k", values.k),
		scope: parsedScope?.label ?? (values.candidates ? null : "global-places"),
		sidecarFile: sidecarFileName,
		...(values["rotation-seed"] ? { rotationSeed: values["rotation-seed"] } : {}),
		...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
	})

	// Write blob and RBM1 sidecar first, then publish the manifest atomically last.
	await writeLocalFile(built.blob, outFile)
	await writeLocalFile(built.sidecarBytes, sidecarPath)
	await writeLocalJSONFileAtomically(built.manifest, manifestPath)

	if (values.report) {
		const reportPath = resolvePath(values.report)

		if (reportPath.toString() !== manifestPath.toString()) {
			await writeLocalJSONFileAtomically(built.manifest, reportPath)
		}
	}

	console.log(
		`wrote ${outFile.toString()}: ${built.blob.byteLength} bytes + sidecar ${built.sidecarBytes.byteLength} bytes ` +
			`(${built.header.recordCount} records, dim=${built.header.dim}, ${built.header.bitDepth}-bit, ` +
			`scope=${built.manifest.scope ?? "unscoped"}, zeroODbLVerified=${built.manifest.zeroODbLVerified}, ` +
			`encoder=${built.header.encoderVersion}); manifest ${manifestPath.toString()}` +
			`${values.report ? `; report ${resolvePath(values.report).toString()}` : ""}`
	)
}
