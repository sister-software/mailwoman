// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build the BAN rooftop address-point database from département CSV files.
 *
 *   The command writes a separate sealed database and leaves the OSM extract unchanged.
 *   It uses the same normalizer for street keys as the lookup side.
 *
 *   Examples:
 *     node packages/ban/tools/build/address-point-database.ts \
 *       --csv-dir $MAILWOMAN_CACHE_ROOT/sources/ban --release 2026-05-18
 *     # Build a few départements as a quick check.
 *     node packages/ban/tools/build/address-point-database.ts --depts 48,2A,05 --out /tmp/ban-sample.db
 *     # Run the script from an installed package.
 *     node node_modules/@mailwoman/ban/out/scripts/build/address-point-database.js --help
 */

import { md5File } from "@mailwoman/core/crypto/hash"
import { currentSourcePath } from "@mailwoman/core/data-root"
import { pathExists, statPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile, removePathIfPresent, makeDirectories } from "@mailwoman/core/fs/writers"
import { extractDelimited, parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import {
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	createAddressPointIndexes,
	createAddressPointTable,
	createStreetScopeIndex,
} from "@mailwoman/resolver-wof-sqlite/address"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	stripArrondissement,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { dirname, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { banDatabasePath } from "#paths"
import { extractBANAddrPoints } from "#sdk/extract"
import { BAN_ATTRIBUTION, BAN_LICENSE } from "#sdk/fetch"
import { BAN_CSV_BASE, BAN_SOURCE_NAME } from "#source"
import { streetLocaleForBANCountry } from "#street-locale"

interface BuildArgs {
	country: string
	csvDir: string
	release: string
	output: string
	depts: string[] | null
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
	const output = resolvePath(values.out ?? banDatabasePath(`address-points-${country}.db`))

	const depts = values.depts ? extractDelimited(values.depts) : null

	return { country, csvDir, release, output, depts }
}

/**
 * Return département CSV paths keyed by département code.
 *
 * The reader skips aggregate files.
 * When both forms exist, it uses the uncompressed CSV.
 */
async function departementFiles(csvDir: string, depts: string[] | null): Promise<Map<string, string>> {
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

async function main(): Promise<void> {
	const args = await parse()
	const locale = streetLocaleForBANCountry(args.country)
	const source = `${BAN_SOURCE_NAME}:${args.country}`
	const files = await departementFiles(args.csvDir, args.depts)

	if (!files.size) throw new Error(`no BAN département dumps found in ${args.csvDir}`)
	const tmp = `${args.output}.building-${process.pid}.db`

	await makeDirectories(dirname(args.output))

	for (const sfx of ["", "-wal", "-shm"]) {
		await removePathIfPresent(tmp + sfx)
	}

	const deptList = [...files.keys()].toSorted()
	let noStreet = 0
	let total = 0
	let written = 0

	{
		using kdb = new DatabaseClient<AddressPointDatabase>(tmp)
		kdb.exec("PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-2000000;")
		await createAddressPointTable(kdb)

		const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

		const BATCH = 50_000

		console.error(`[ban] building ${args.country} rooftop extract from ${files.size} départements in ${args.csvDir}`)

		kdb.exec("BEGIN")

		for (const dept of deptList) {
			const path = files.get(dept)!

			for await (const rec of extractBANAddrPoints(path)) {
				total++
				const streetNorm = normalizeStreetForKeyLocale(rec.street, locale)
				const numTrim = rec.numero.trim().toLowerCase()

				if (!streetNorm || !numTrim) {
					noStreet++

					continue
				}

				// Append the repetition suffix so the key matches parsed numbers such as "8 bis".
				const number = rec.rep ? `${numTrim} ${rec.rep}` : numTrim

				// Values follow ADDRESS_POINT_COLUMNS order.
				insert.run(
					streetNorm,
					canonicalizeRouteKey(streetNorm),
					number,
					null,
					rec.postcode,
					// Arrondissement names reduce to their base city.
					rec.city ? stripArrondissement(normalizeLocalityForKey(rec.city)) : null,
					rec.street,
					rec.lat,
					rec.lon,
					source,
					args.release,
					rec.codeInsee,
					rec.certified
				)

				written++

				if (written % BATCH === 0) {
					kdb.exec("COMMIT")
					kdb.exec("BEGIN")

					if (written % 2_000_000 === 0) {
						console.error(`[ban]   ${written.toLocaleString()} written…`)
					}
				}
			}

			console.error(`[ban]   dept ${dept}: ${written.toLocaleString()} cumulative`)
		}

		kdb.exec("COMMIT")

		console.error(`[ban] indexing…`)

		await createAddressPointIndexes(kdb)
		await createStreetScopeIndex(kdb, locale, { country: args.country })
		kdb.exec("ANALYZE")
	}

	await swapDatabaseIntoPlace(tmp, args.output)
	await sealDatabase(args.output)

	const md5 = await md5File(args.output)
	const bytes = (await statPath(args.output)).size

	// A full build writes the attribution record.
	// A `--depts` build is a throwaway check.
	if (!args.depts) {
		const attributionPath = banDatabasePath("ATTRIBUTION.json")

		await writeLocalTextFile(
			prettyJSON({
				artifact: `address-points-${args.country}.db`,
				source,
				sourceURL: BAN_CSV_BASE,
				license: BAN_LICENSE,
				attribution: BAN_ATTRIBUTION,
				release: args.release,
				departements: deptList.length,
				totalPoints: written,
				bytes,
				md5,
				builtAt: new Date().toISOString(),
			}),
			attributionPath
		)

		console.error(`[ban] wrote ${attributionPath}`)
	}

	console.error(
		`[ban] DONE ${args.output}\n` +
			`      départements                     : ${deptList.length}\n` +
			`      total source rows                : ${total.toLocaleString()}\n` +
			`      written points                   : ${written.toLocaleString()}\n` +
			`      skipped (no street/number)       : ${noStreet.toLocaleString()}\n` +
			`      bytes                            : ${bytes.toLocaleString()}\n` +
			`      md5                              : ${md5}\n` +
			`      source                           : ${source}  release=${args.release}  license=${BAN_LICENSE}`
	)
}

await main()
