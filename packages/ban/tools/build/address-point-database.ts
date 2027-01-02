// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build the keyed BAN address layer (`lookup.db` + `detail.db`) from département CSV files.
 *
 *   Preserves BAN's `certification_commune` flag on every `detail.db` record and writes
 *   commune-certified `designated` vs `source_present` H3 coverage cells into `lookup.db`.
 *
 *   Examples:
 *     node packages/ban/tools/build/address-point-database.ts \
 *       --csv-dir $MAILWOMAN_CACHE_ROOT/sources/ban --release 2026-05-18
 *     # Build a few départements as a quick check.
 *     node packages/ban/tools/build/address-point-database.ts --depts 48,2A,05 --out /tmp/ban-sample
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { assertTierMatchesLicense, LayerTier } from "@mailwoman/license/publication"
import { md5File } from "@mailwoman/platform-node/crypto/hash"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { scriptBuildCommand } from "@mailwoman/platform-node/module/build-command"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { gitHead } from "@mailwoman/platform-node/repo/git"
import { runIfScript } from "@mailwoman/platform-node/scripting"
import { extractDelimited, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import {
	type AddressLayerBuildSummary,
	type AddressSourceTerms,
	buildAddressLayer,
} from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	stripArrondissement,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { banDatabasePath } from "#paths"
import { extractBANAddrPoints } from "#sdk/extract"
import { BAN_ATTRIBUTION, BAN_LICENSE } from "#sdk/fetch"
import { BAN_CSV_BASE, BAN_SOURCE_NAME } from "#source"
import { streetLocaleForBANCountry } from "#street-locale"

const BAN_SPDX_LICENSE = "etalab-2.0"

interface BuildArgs {
	country: string
	csvDir: string
	release: string
	output: string
	depts: string[] | null
}

/**
 * Options for {@linkcode buildBANAddressLayer}.
 *
 * @public
 */
export interface BuildBANAddressLayerOptions {
	country?: string
	csvDir: PathBuilderLike
	release: string
	/**
	 * Output directory (writing `<output>/lookup.db` and `<output>/detail.db`) or direct `lookup.db` path.
	 */
	output: PathBuilderLike
	depts?: readonly string[] | null
	buildSHA?: string
	buildCmd?: string
	createdAt?: string
	sortThreads?: number
	log?: (line: string) => void
}

/**
 * Result summary returned by {@linkcode buildBANAddressLayer}.
 *
 * @public
 */
export interface BuildBANAddressLayerResult {
	lookupPath: string
	detailPath: string
	departements: number
	total: number
	written: number
	noStreet: number
	lookupBytes: number
	detailBytes: number
	lookupMD5: string
	summary: AddressLayerBuildSummary
}

async function parse(): Promise<BuildArgs> {
	const { values } = parseArguments({
		options: {
			country: { type: "string" },
			"csv-dir": { type: "string" },
			release: { type: "string" },
			out: { type: "string" },
			depts: { type: "string" },
		},
	})

	const country = (values.country ?? "fr").toLowerCase()
	// Reject unsupported countries before selecting a normalizer for another locale.
	streetLocaleForBANCountry(country)
	const csvDir = resolvePath(values["csv-dir"] ?? currentSourcePath("ban"))

	if (!(await pathExists(csvDir))) throw new Error(`BAN CSV dir not found: ${csvDir}`)

	const release = values.release ?? "2026-05-18"
	const output = resolvePath(values.out ?? banDatabasePath(`address-points-${country}`))
	const depts = values.depts ? extractDelimited(values.depts) : null

	return { country, csvDir, release, output, depts }
}

/**
 * Return département CSV paths keyed by département code.
 *
 * The reader skips aggregate files.
 * When both forms exist, it uses the uncompressed CSV.
 */
async function departementFiles(csvDir: string, depts: readonly string[] | null): Promise<Map<string, string>> {
	const byDept = new Map<string, string>()
	const wanted = depts ? new Set(depts.map((d) => d.toLowerCase())) : null

	for (const name of await Globerator.from("*", { cwd: csvDir, absolute: false }).toSorted()) {
		const m = /^adresses-(.+?)\.csv(\.gz)?$/.exec(name)

		if (!m) continue

		const dept = m[1]!

		// Aggregate files repeat the département rows, so the reader skips them.
		if (dept === "merged" || dept === "france") continue

		if (wanted && !wanted.has(dept.toLowerCase())) continue

		const path = `${csvDir}/${name}`
		const existing = byDept.get(dept)

		if (!existing || (existing.endsWith(".gz") && !name.endsWith(".gz"))) {
			byDept.set(dept, path)
		}
	}

	return byDept
}

function resolveBANOutputPaths(output: PathBuilderLike): { lookupPath: string; detailPath: string } {
	const resolved = resolvePath(output)

	if (basename(resolved) === "lookup.db") {
		return { lookupPath: resolved, detailPath: resolvePath(dirname(resolved), "detail.db") }
	}

	return {
		lookupPath: resolvePath(resolved, "lookup.db"),
		detailPath: resolvePath(resolved, "detail.db"),
	}
}

/**
 * Builds a keyed BAN address layer (`lookup.db` and `detail.db`) from département CSV dumps.
 *
 * Preserves `certified` on every `detail.db` row.
 * Marks `layer_coverage` cells `designated` when every point belongs to a fully certified commune.
 *
 * @public
 */
export async function buildBANAddressLayer(options: BuildBANAddressLayerOptions): Promise<BuildBANAddressLayerResult> {
	const country = (options.country ?? "fr").toLowerCase()
	const countryUpper = country.toUpperCase()
	const locale = streetLocaleForBANCountry(country)
	const source = `${BAN_SOURCE_NAME}:${country}`
	const csvDir = resolvePath(options.csvDir)
	const files = await departementFiles(csvDir, options.depts ?? null)
	const log = options.log ?? (() => {})

	if (!files.size) throw new Error(`no BAN département dumps found in ${csvDir}`)

	const { lookupPath, detailPath } = resolveBANOutputPaths(options.output)
	const deptList = [...files.keys()].toSorted()
	let noStreet = 0
	let total = 0
	let written = 0

	const distribution = { tier: LayerTier.Shipped, license: BAN_SPDX_LICENSE }

	assertTierMatchesLicense(distribution, "ban address-layer build")

	log(`[ban] building keyed ${country} rooftop layer from ${files.size} départements in ${csvDir}`)

	async function* streamBANRecords(): AsyncGenerator<AddressRecord> {
		for (const dept of deptList) {
			const path = files.get(dept)!

			for await (const rec of extractBANAddrPoints(path)) {
				total++
				const streetKey = normalizeStreetForKeyLocale(rec.street, locale)
				const numTrim = rec.numero.trim().toLowerCase()

				if (!streetKey || !numTrim) {
					noStreet++

					continue
				}

				// Append the repetition suffix so the key matches parsed numbers such as "8 bis".
				const number = rec.rep ? `${numTrim} ${rec.rep}` : numTrim
				const names = collectAddressNames()

				if (rec.city) {
					const bareCity = stripArrondissement(normalizeLocalityForKey(rec.city))

					names.add("locality", AddressNameForm.Bare, bareCity)
					names.add("locality", AddressNameForm.Written, rec.city)
				}

				if (rec.postalCity) {
					names.add("locality", AddressNameForm.Postal, rec.postalCity)
				}

				if (rec.formerCommune) {
					names.add("locality", AddressNameForm.Bare, rec.formerCommune)
				}

				if (rec.lieuDit) {
					names.add("dependent_locality", AddressNameForm.Written, rec.lieuDit)
				}

				written++

				yield {
					source,
					sourceRecordID: rec.id ?? `${dept}:${total}`,
					country: countryUpper,
					subdivision: null,
					number,
					unit: null,
					streetRaw: rec.street,
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: rec.postcode,
					names: names.names,
					adminCode: rec.codeInsee,
					lat: rec.lat,
					lon: rec.lon,
					placement: rec.positionType,
					authority: "IGN / BAN",
					certified: rec.certified,
					...(rec.alias
						? {
								streetAliases: [
									{
										name: rec.alias,
										status: AddressLifecycleStatus.Historical,
										supersededBy: rec.street,
									},
								],
							}
						: {}),
				}
			}

			log(`[ban]   dept ${dept}: ${written.toLocaleString()} cumulative`)
		}
	}

	const sources = new Map<string, AddressSourceTerms>([[source, { license: BAN_SPDX_LICENSE, authority: "IGN / BAN" }]])

	const summary = await buildAddressLayer({
		records: streamBANRecords(),
		sources,
		manifest: {
			name: `address-points-${country}`,
			version: options.release,
			...distribution,
			attribution: BAN_ATTRIBUTION,
			source,
			sourceVintage: options.release,
			buildCmd: options.buildCmd ?? scriptBuildCommand(import.meta.url),
			buildSHA: options.buildSHA ?? (await gitHead(repoRootPath(), { short: true })),
			freshnessPolicy: LayerFreshnessPolicy.VersionedRefresh,
			createdAt: options.createdAt ?? isoSeconds(),
			sourceURL: BAN_CSV_BASE,
		},
		lookupPath,
		detailPath,
		certifiedCoverage: true,
		...(options.sortThreads != null ? { sortThreads: options.sortThreads } : {}),
	})

	const [lookupMD5, lookupStat, detailStat] = await Promise.all([
		md5File(lookupPath),
		statPath(lookupPath),
		statPath(detailPath),
	])

	return {
		lookupPath,
		detailPath,
		departements: deptList.length,
		total,
		written,
		noStreet,
		lookupBytes: lookupStat.size,
		detailBytes: detailStat.size,
		lookupMD5,
		summary,
	}
}

async function main(): Promise<void> {
	const args = await parse()
	const source = `${BAN_SOURCE_NAME}:${args.country}`

	const result = await buildBANAddressLayer({
		country: args.country,
		csvDir: args.csvDir,
		release: args.release,
		output: args.output,
		depts: args.depts,
		log: (line) => console.error(line),
	})

	// A full build writes the attribution record.
	// A `--depts` build is a throwaway check.
	if (!args.depts) {
		const attributionPath = banDatabasePath("ATTRIBUTION.json")

		await writeLocalTextFile(
			prettyJSON({
				artifact: `address-points-${args.country}/lookup.db`,
				source,
				sourceURL: BAN_CSV_BASE,
				license: BAN_LICENSE,
				attribution: BAN_ATTRIBUTION,
				release: args.release,
				departements: result.departements,
				totalPoints: result.summary.records,
				bytes: result.lookupBytes,
				detailBytes: result.detailBytes,
				md5: result.lookupMD5,
				builtAt: new Date().toISOString(),
			}),
			attributionPath
		)

		console.error(`[ban] wrote ${attributionPath}`)
	}

	console.error(
		`[ban] DONE ${result.lookupPath}\n` +
			`      départements                     : ${result.departements}\n` +
			`      total source rows                : ${result.total.toLocaleString()}\n` +
			`      written points                   : ${result.summary.records.toLocaleString()}\n` +
			`      skipped (no street/number)       : ${result.noStreet.toLocaleString()}\n` +
			`      lookup bytes                     : ${result.lookupBytes.toLocaleString()}\n` +
			`      detail bytes                     : ${result.detailBytes.toLocaleString()}\n` +
			`      lookup md5                       : ${result.lookupMD5}\n` +
			`      source                           : ${source}  release=${args.release}  license=${BAN_LICENSE}`
	)
}

runIfScript(import.meta, main)
