// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentTag } from "@mailwoman/codex/component"
import { allKeyed } from "@mailwoman/core/async/promises"
import type { PairIndexHeaderInput } from "@mailwoman/neural/pair"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openReadStream } from "@mailwoman/platform-node/fs/streams"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { basename, PathBuilder, type PathBuilderLike } from "path-ts"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
} from "#cli-kit"

/**
 * The expected distinct-pair count for a US build.
 *
 * Every US pair comes from WOF, so a snapshot refresh can legitimately change this number.
 * Update it after inspecting the difference rather than relaxing the check.
 */
const EXPECTED_US_PAIR_COUNT = 55_857

/**
 * Known (child, parent) pairs probed after write, keyed by country code.
 *
 * Each country needs its own list because names from another country verify none of its names.
 * The command throws when a country has no entry.
 */
const PROBE_PAIRS_BY_COUNTRY: Readonly<Record<string, ReadonlyArray<readonly [city: string, district: string]>>> = {
	gb: [
		["Shoreditch", "London"],
		["Didsbury", "Manchester"],
		["Henbury", "Bristol"],
	],
	nz: [
		["Plimmerton", "Porirua"],
		// NZ addresses can repeat the town as its own suburb, so the index holds identity pairs.
		["Mangawhai", "Mangawhai"],
	],
	us: [
		["Astoria", "Queens"],
		["Park Slope", "Brooklyn"],
		["Manhattan", "New York"],
	],
	in: [
		["Indiranagar", "Bangalore"],
		["Mulund East", "Mumbai"],
	],
	es: [
		["Aravaca", "Madrid"],
		["Triana", "Sevilla"],
	],
	it: [
		["Barona", "Milano"],
		["Trastevere", "Roma"],
	],
	de: [
		["Nippes", "Köln"],
		["Schwabing", "München"],
	],
	fr: [
		["Pinsonnac", "Montpeyroux"],
		["Line", "Salignac-Eyvigues"],
	],
}

/**
 * The parent tag for each source that doesn't report one itself: the `--source` CSV's
 * `district` column is the town above the suburb in NZ, while `--borough-db` and `--ban-dir`
 * supply a tag per pair and a `--pairs-jsonl` line may override its default with `parentTag`.
 */
const SOURCE_PARENT_TAGS = {
	registerDistrict: "locality",
	secondaryPairsJSONL: "locality",
} as const satisfies Record<string, ComponentTag>

/**
 * The secondary sources stay separate files so the header records an MD5 for each one.
 */
function splitPathList(value: string | null | undefined): string[] {
	return extractDelimited(value)
}

/**
 * The `--delta` flag has no default.
 *
 * Its value comes from calibration.
 * An absent optional `--parent-delta` leaves the parent bias off.
 */
export const spec = {
	name: "pair-index",
	description: "Build a placetype-pair index",
	options: {
		out: { type: "string", default: "docs/static/mailwoman", description: "Output directory" },
		country: { type: "string", default: "gb", description: "ISO country code" },
		source: { type: "string", description: "Source tuples CSV" },
		delta: { type: "number", required: true, description: "Soft-prior bias magnitude" },
		"transition-beta": { type: "number", description: "Transition-entry bonus" },
		"parent-delta": { type: "number", description: "Parent-window bias" },
		"holdout-fraction": {
			type: "number",
			default: 0,
			validate: (value: number) => value >= 0 && value <= 1,
			description: "Deterministic holdout fraction",
		},
		"pairs-jsonl": { type: "string", description: "Secondary pairs JSONL" },
		"borough-db": { type: "string", description: "WOF admin DB" },
		"ban-dir": { type: "string", description: "BAN source directory" },
		"holdout-seed": { type: "number", default: 42, description: "Holdout seed" },
		"drop-postal-children": {
			type: "boolean",
			default: false,
			description: "Leave out a pair whose child is the GeoNames postcode place name at its own WOF location (#3165)",
		},
		"postal-locations-db": {
			type: "string",
			description: "WOF admin DB that locates each child for --drop-postal-children (default: --borough-db)",
		},
		"geonames-postal-dir": {
			type: "string",
			description: "GeoNames postal exports for --drop-postal-children (default: $MAILWOMAN_DATA_ROOT/geonames-postal)",
		},
	},
} as const satisfies CommandSpec

/**
 * The postal-child test for one country: its GeoNames postcode points
 * and the WOF records that locate each child.
 *
 * @throws When no WOF admin DB is given, since the test needs each child's own location.
 */
async function postalChildrenFor(country: string, wofDB: string | undefined, postalDirectory: string | undefined) {
	if (!wofDB) {
		throw new Error(
			"pair-index: --drop-postal-children locates each child in a WOF admin DB; pass --postal-locations-db or --borough-db"
		)
	}

	const [{ dataRootPath }, { partitionPostalChildren, readChildLocations, readPostalPoints }] = await Promise.all([
		import("@mailwoman/platform-node/data-root"),
		import("@mailwoman/gazetteer/tools/pipeline/pair/postal-children"),
	])

	const points = await readPostalPoints(postalDirectory ?? dataRootPath("geonames-postal"), country)
	const locations = readChildLocations(wofDB, country)

	return {
		artifact: points.artifact,
		wofDB,
		partition: <Entry extends { child: string; parent: string }>(entries: readonly Entry[]) =>
			partitionPostalChildren(entries, points, locations),
	}
}

const GazetteerPairIndex: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			hash: { md5File, md5Hex },
			fstPrior: { normalizeFSTToken },
			pair: { PairIndexLookup, serializePairIndex },
			pair2: { PairIndexBuilder, applyPairIndexHoldout },
			spliterator: { CSVSpliterator, JSONSpliterator },
			boroughPairs: { extractBoroughPairs },
			lieuditPairs: { extractLieuDitPairs },
		} = await allKeyed({
			hash: import("@mailwoman/platform-node/crypto/hash"),
			fstPrior: import("@mailwoman/neural/prior/fst"),
			pair: import("@mailwoman/neural/pair"),
			pair2: import("@mailwoman/gazetteer/tools/pipeline/pair"),
			spliterator: import("spliterator"),
			boroughPairs: import("@mailwoman/gazetteer/tools/pipeline/pair/borough-pairs"),
			lieuditPairs: import("@mailwoman/gazetteer/tools/pipeline/fr/lieudit-pairs"),
		})

		const country = options.country.toLowerCase()

		// country-branch: the only Great Britain tuple CSV this command has read is HM Land
		// Registry Price Paid Data. packages/corpus/data/license-decisions.json refuses its
		// address fields (`unchecked-access-free-gb-gb-property-building-1`).
		// Great Britain builds from the secondary sources only.
		// A per-source license check would replace this branch.
		if (options.source && country === "gb") {
			throw new Error(
				`pair-index: a Great Britain build reads no tuple CSV (--source ${options.source}). ` +
					`The register refuses Price Paid Data's address fields; pass --borough-db and --pairs-jsonl instead.`
			)
		}

		const sourcePath = options.source

		if (sourcePath && !(await pathExists(sourcePath))) {
			throw new Error(`pair-index: source CSV not found: ${sourcePath}`)
		}

		if (!sourcePath && !options.boroughDB && !options.pairsJSONL && !options.banDir) {
			throw new Error(
				`pair-index: country "${country}" has no source — pass --source, --borough-db, --pairs-jsonl or --ban-dir, ` +
					`or the build would write an empty index.`
			)
		}

		const builder = new PairIndexBuilder()
		let header: string[] | null = null
		let cityIx = -1
		let districtIx = -1

		// The parser doesn't consume the header row, so the first row supplies the column indexes.
		if (sourcePath) {
			for await (const cells of CSVSpliterator.fromAsync<string[]>(openReadStream(sourcePath), {
				mode: "array",
				header: false,
				enableQuoteHandling: true,
			})) {
				if (!header) {
					header = cells.map((h) => h.trim().toUpperCase())
					cityIx = header.indexOf("CITY")
					districtIx = header.indexOf("DISTRICT")

					if (cityIx < 0 || districtIx < 0) {
						throw new Error(`pair-index: source header is missing CITY/DISTRICT: ${header.join(",")}`)
					}

					continue
				}

				builder.addRow(cells[cityIx] ?? "", cells[districtIx] ?? "", SOURCE_PARENT_TAGS.registerDistrict)
			}
		}

		let banFiles: readonly PathBuilderLike[] = []

		if (options.boroughDB) {
			const before = builder.distinctCount

			for (const pair of extractBoroughPairs(options.boroughDB, country.toUpperCase())) {
				builder.addRow(pair.child, pair.parent, pair.parentTag)
			}

			console.error(`pair-index: +${builder.distinctCount - before} distinct borough pairs (WOF admin DB)`)
		}

		if (options.banDir) {
			const before = builder.distinctCount
			const { pairs, rowsWithLieuDit, filesRead, files } = await extractLieuDitPairs(options.banDir)

			banFiles = files

			for (const pair of pairs) {
				builder.addRow(pair.child, pair.parent, pair.parentTag)
			}

			console.error(
				`pair-index: +${builder.distinctCount - before} distinct lieu-dit pairs ` +
					`(${filesRead} départements, ${rowsWithLieuDit.toLocaleString()} rows with a clean lieu-dit)`
			)
		}

		if (options.pairsJSONL) {
			for (const path of splitPathList(options.pairsJSONL)) {
				const before = builder.distinctCount

				for await (const pair of JSONSpliterator.fromAsync<{
					child: string
					parent: string
					parentTag?: ComponentTag
				}>(path)) {
					builder.addRow(pair.child, pair.parent, pair.parentTag ?? SOURCE_PARENT_TAGS.secondaryPairsJSONL)
				}

				console.error(
					`pair-index: +${builder.distinctCount - before} distinct secondary pairs (${path.split("/").pop()})`
				)
			}
		}

		const built = builder.finish()
		const { rowsKept, rowsSkipped, distribution } = built

		const postal = options.dropPostalChildren
			? await postalChildrenFor(country, options.postalLocationsDB ?? options.boroughDB, options.geonamesPostalDir)
			: null

		const buildEntries = postal ? postal.partition(built.entries) : { kept: built.entries, dropped: [] }

		if (postal) {
			console.error(
				`pair-index: left out ${buildEntries.dropped.length} postal-child pairs of ${built.entries.length} (${postal.artifact})`
			)
		}

		// The holdout deterministically withholds a fraction of pairs so an evaluation can test unseen pairs.
		const { kept: entries, heldOut } = applyPairIndexHoldout(
			buildEntries.kept,
			options.holdoutFraction,
			options.holdoutSeed
		)

		// The header records the BAN directory as one MD5 over each département file's name and MD5.
		const banFileDigests: string[] = []

		for (const file of banFiles) {
			banFileDigests.push(`${basename(file)} ${await md5File(file)}`)
		}

		const sourceMD5s = [
			...(sourcePath ? [await md5File(sourcePath)] : []),
			...(options.boroughDB ? [await md5File(options.boroughDB)] : []),
			...(await Promise.all(splitPathList(options.pairsJSONL).map((path) => md5File(path)))),
			...(banFileDigests.length ? [md5Hex(banFileDigests.join("\n"))] : []),
			...(postal ? [await md5File(postal.artifact), await md5File(postal.wofDB)] : []),
		]

		// An omitted flag writes no header key.
		// The reader treats an absent key as disabled.
		// That behavior differs from an explicit zero.
		const pairIndexHeader: PairIndexHeaderInput = {
			country,
			delta: options.delta,
			foldVersion: 1,
			sourceMD5s,
			buildDate: new Date().toISOString(),
			...(options.transitionBeta ? { transitionBeta: options.transitionBeta } : {}),
			...(options.parentDelta ? { parentDelta: options.parentDelta } : {}),
		}

		const bytes = serializePairIndex(pairIndexHeader, entries)
		const outPath = PathBuilder.from(options.out)(`pair-index-${country}.bin`)

		await writeLocalFile(bytes, outPath)

		// The probes read the serialized bytes so they also verify serialization.
		const resolver = new PairIndexLookup(bytes)
		const countryProbePairs = PROBE_PAIRS_BY_COUNTRY[country]

		if (!countryProbePairs) {
			throw new Error(
				`pair-index: no self-check probe pairs registered for country "${country}" — add an entry to ` +
					`PROBE_PAIRS_BY_COUNTRY (probing another country's names verifies nothing).`
			)
		}

		const probeLines = countryProbePairs.map(([city, district]) => {
			const child = normalizeFSTToken(city)
			const parent = normalizeFSTToken(district)
			const edge = resolver.probe(child, parent)

			return edge
				? `PROBE OK: fold("${city}")/fold("${district}") → "${child}"/"${parent}" → ${edge.tag} under ${edge.parentTag}`
				: `PROBE MISS: fold("${city}")/fold("${district}") → "${child}"/"${parent}" → (no entry)`
		})

		const distLines = [
			`CITY word-length distribution (raw, pre-fold; n=${distribution.totalRows.toLocaleString()}): ` +
				`p50=${distribution.p50} p90=${distribution.p90} p99=${distribution.p99} max=${distribution.max}`,
			...distribution.counts.map(
				(b) => `  ${b.words} word${b.words === 1 ? "" : "s"}: ${b.rows.toLocaleString()} rows`
			),
		]

		const preHoldoutCount = built.entries.length

		// country-branch: `EXPECTED_US_PAIR_COUNT` is the one registered pair count,
		// so the cross-check runs for a US build and for no other.
		// An expected count recorded for each country's source would replace the branch.
		const checkLine =
			country === "us"
				? options.holdoutFraction > 0
					? `(cross-check skipped under --holdout-fraction; ${preHoldoutCount.toLocaleString()} distinct pairs before holdout, expects ${EXPECTED_US_PAIR_COUNT.toLocaleString()})`
					: preHoldoutCount === EXPECTED_US_PAIR_COUNT
						? `CROSS-CHECK PASS: ${preHoldoutCount.toLocaleString()} distinct pairs (all WOF-sourced; no postal register)`
						: `CROSS-CHECK BLOCKED: ${preHoldoutCount.toLocaleString()} distinct pairs != ${EXPECTED_US_PAIR_COUNT.toLocaleString()} — a WOF snapshot refresh moves this number, so re-anchor the constant DELIBERATELY (with the diff inspected) rather than trusting the artifact`
				: `(cross-check only registered for us; ${preHoldoutCount.toLocaleString()} distinct pairs)`

		const holdoutLine =
			options.holdoutFraction > 0
				? `HOLDOUT: withheld ${heldOut.length.toLocaleString()}/${preHoldoutCount.toLocaleString()} pairs ` +
					`(fraction=${options.holdoutFraction}, seed=${options.holdoutSeed}) — ${entries.length.toLocaleString()} pairs written`
				: null

		return [
			`pair-index-${country}.bin → ${outPath} (${bytes.length.toLocaleString()} bytes)`,
			`header: delta=${options.delta}` +
				(options.transitionBeta ? ` transitionBeta=${options.transitionBeta}` : " (no transitionBeta)") +
				(options.parentDelta ? ` parentDelta=${options.parentDelta}` : " (no parentDelta)"),
			`rows kept ${rowsKept.toLocaleString()} / skipped ${rowsSkipped.toLocaleString()} (empty CITY)`,
			`distinct pairs: ${entries.length.toLocaleString()}`,
			...(postal
				? [
						`POSTAL CHILDREN: left out ${buildEntries.dropped.length.toLocaleString()} of ${built.entries.length.toLocaleString()} pairs` +
							(buildEntries.dropped.length
								? `, first ${buildEntries.dropped
										.slice(0, 5)
										.map((entry) => `${entry.child} / ${entry.parent}`)
										.join(", ")}`
								: ""),
					]
				: []),
			...(holdoutLine ? [holdoutLine] : []),
			checkLine,
			...distLines,
			...probeLines,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return <CommandSummaryLines lines={state.result} />
	}

	return null
}

export default GazetteerPairIndex
