// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`.
 *
 * Writes either one `RBQ1` file or a per-country `<cc>.rbq1` directory (defaulting to `8`-bit `int8`).
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { makeDirectories, writeLocalFile, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import type { RaBitQBitDepth } from "@mailwoman/neural/rabitq/format"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { PathBuilder, resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	buildByCountryRaBitQIndexes,
	buildSpanEmbedRaBitQIndex,
	DEFAULT_MAX_RECORDS_PER_COUNTRY_INDEX,
	DEFAULT_SPAN_INDEX_BIT_DEPTH,
	DEFAULT_SPAN_INDEX_MAX_WOF,
	filterSpanIndexCandidates,
	loadByCountryWOFCandidates,
	loadScopedWOFCandidates,
	parseSpanIndexScope,
	type SpanIndexCandidate,
} from "#tools/training/span-embed/rabitq-index"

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
		})
	}

	const built = await buildByCountryRaBitQIndexes({
		mwn1Bytes,
		candidatesByCountry,
		bitDepth: rawBitDepth as RaBitQBitDepth,
		maxRecordsPerCountry: maxPerCountry,
		...(values["rotation-seed"] ? { rotationSeedPrefix: values["rotation-seed"] } : {}),
		...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
	})

	const outDir = PathBuilder.from(resolvePath(values.out).toString())

	await makeDirectories(outDir)

	for (const { entry, blob } of built.entries.values()) {
		await writeLocalFile(blob, outDir(entry.file))
	}

	const manifestPath = values.report ? resolvePath(values.report) : outDir("manifest.json")

	await writeLocalJSONFile(built.manifest, manifestPath)

	console.log(
		`wrote ${built.manifest.totalCountries} country RBQ1 files to ${outDir.toString()}: ` +
			`${built.manifest.totalRecords} records, maxBlobBytes=${built.manifest.maxBlobBytes}, ` +
			`${built.manifest.bitDepth}-bit, encoder=${built.manifest.encoderVersion}; manifest ${manifestPath.toString()}`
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

	const built = await buildSpanEmbedRaBitQIndex({
		mwn1Bytes,
		candidates,
		bitDepth: rawBitDepth as RaBitQBitDepth,
		k: integerArgument("k", values.k),
		scope: parsedScope?.label ?? (values.candidates ? null : "global-places"),
		...(values["rotation-seed"] ? { rotationSeed: values["rotation-seed"] } : {}),
		...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
	})

	await writeLocalFile(built.blob, resolvePath(values.out))

	const reportPath = values.report ? resolvePath(values.report) : resolvePath(`${values.out}.manifest.json`)

	await writeLocalJSONFile(built.manifest, reportPath)

	console.log(
		`wrote ${values.out}: ${built.blob.byteLength} bytes (${built.header.recordCount} records, dim=${built.header.dim}, ` +
			`${built.header.bitDepth}-bit, scope=${built.manifest.scope ?? "unscoped"}, encoder=${built.header.encoderVersion}); ` +
			`report ${reportPath}`
	)
}
