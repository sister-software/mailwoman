// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Merges the OpenAddresses source runs a plan file lists into their state address-point databases.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/us/address-coverage/openaddresses.run.ts \
 *   --plan <plan.json> --release <date> [--states nh,nv] [--out-dir <dir>] [--no-exclude-unread-sources]
 *
 *   The plan is a JSON array of `{ member, license }`, such
 *   as `{ "member": "us/nh/statewide", "license": null }`.
 *   A run is merged only when the register admits `openaddresses:<member>`,
 *   the admission the US address layer applies: a refused run is always left out,
 *   and an unread or unmapped one unless `--no-exclude-unread-sources` is passed.
 *
 *   A rerun deletes the rows of every run it merged before, so a run the register
 *   now excludes leaves the database.
 *   Each state builds beside its database and swaps into place once sealed,
 *   or is written to `--out-dir` with the live database left unchanged.
 *
 *   A database already in `--out-dir` is the base it merges into, so a staged
 *   `situs address-points` build gains its runs there.
 */

import { createSourceAdmitter } from "@mailwoman/license/admission"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openWriteStream, pipeline, Readable } from "@mailwoman/platform-node/fs/streams"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, movePath, removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { extractZipEntry } from "@mailwoman/platform-node/fs/zip"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { ADDRESS_POINT_H3_RESOLUTION } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { addressPointDatabasePath, interpolationDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { EXCLUDE_UNREAD_SOURCES, readUSAddressSourceAdmission } from "@mailwoman/source-register/us/rights"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { latLngToCell } from "@sister.software/h3"
import { dirname, resolvePath } from "path-ts"
import { CSVSpliterator } from "spliterator"

import {
	type OpenAddressesRecord,
	openAddressesRow,
	postcodeNearPoint,
	repeatsStoredPoint,
} from "#tools/dev-tools/us/address-coverage/openaddresses"

const { values } = parseArguments({
	options: {
		plan: { type: "string" },
		release: { type: "string" },
		states: { type: "string" },
		"out-dir": { type: "string" },
		"exclude-unread-sources": { type: "boolean" },
	},
	allowNegative: true,
})

if (!values.plan || !values.release) throw new Error("--plan and --release are required")

const release = values.release
const plan = await readLocalJSONFile<Array<{ member: string; license: unknown }>>(values.plan)
const only = values.states ? new Set(values.states.split(",")) : null
const cache = currentSourcePath("openaddresses")

await makeDirectories(cache)

const admitter = createSourceAdmitter(
	await readUSAddressSourceAdmission(),
	values["exclude-unread-sources"] ?? EXCLUDE_UNREAD_SOURCES
)

const admitted = plan.filter((source) => admitter.admits(`openaddresses:${source.member}`))

for (const { source, reason, because } of admitter.excluded) {
	console.log(`excluded ${source}: ${reason}: ${because}`)
}

for (const { source, reason } of admitter.admittedUnread) {
	console.log(`admitted unread ${source}: ${reason}`)
}

const states = new Map<string, string[]>()

for (const { member } of admitted) {
	const state = member.split("/")[1]!

	if (!only || only.has(state)) {
		states.set(state, [...(states.get(state) ?? []), member])
	}
}

console.log(`plan ${plan.length}, admitted ${admitted.length}, states ${states.size}`)

await using scratch = await temporaryDirectory("us-openaddresses-")

for (const [state, members] of states) {
	const live = addressPointDatabasePath(`address-points-us-${state}.db`)
	const out = values["out-dir"] ? resolvePath(values["out-dir"], `address-points-us-${state}.db`) : live
	const tmp = `${out.toString()}.tmp-${process.pid}`

	await makeDirectories(dirname(out))
	await removePathIfPresent(tmp)

	// A database already staged under `--out-dir`, such as a fresh `situs address-points` build, is the base.
	const base = (await pathExists(out)) ? out : live

	if (await pathExists(base)) {
		using source = new DatabaseClient<never>(base, { readOnly: true })

		source.exec(`VACUUM INTO '${tmp}'`)
	} else {
		throw new Error(`No address-point database for ${state} at ${live.toString()}`)
	}

	let read = 0
	let added = 0
	let repeated = 0
	let unusable = 0
	const missing: string[] = []

	{
		using db = new DatabaseClient<never>(tmp)

		const columns = (db.prepare("PRAGMA table_info(address_point)").all() as Array<{ name: string }>).map(
			(column) => column.name
		)

		// The repeat check below reads this index, and the lookup's search around a locality requires it.
		db.exec("CREATE INDEX IF NOT EXISTS idx_ap_street ON address_point (street_norm, number)")

		// A rerun replaces its own earlier rows.
		// A bare `openaddresses` source came from another build and stays.
		db.exec("DELETE FROM address_point WHERE source LIKE 'openaddresses:us/%'")

		const hasCell = columns.includes("h3_cell")
		const stored = db.prepare("SELECT lat, lon FROM address_point WHERE street_norm = ? AND number = ?")

		const insert = db.prepare(
			`INSERT INTO address_point (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
		)

		// Most runs state no postcode, and a street segment holding the number states one.
		using segments = new DatabaseClient<never>(interpolationDatabasePath(`interpolation-us-${state}.db`), {
			readOnly: true,
		})

		const segmentPostcode = segments.prepare(
			"SELECT postcode, geometry FROM street_segment WHERE street_norm = ? AND min_hn <= ? AND max_hn >= ? AND postcode IS NOT NULL"
		)

		for (const member of members) {
			const zip = cache(`${member.replaceAll("/", "__")}.zip`)

			if (!(await pathExists(zip))) {
				// A failed transfer is reported with the state's counts, and a rerun retries it because no file was kept.
				const partial = `${zip.toString()}.part`

				try {
					const response = await fetch(`https://results.openaddresses.io/latest/run/${member}.zip`)

					if (!response.ok || !response.body) {
						missing.push(`${member} (${response.status})`)

						continue
					}

					await pipeline(Readable.fromWeb(response.body), openWriteStream(partial))
					await movePath(partial, zip)
				} catch (error) {
					await removePathIfPresent(partial)
					missing.push(`${member} (${String(error)})`)

					continue
				}
			}

			const csv = scratch.path(`${member.replaceAll("/", "__")}.csv`)

			try {
				await extractZipEntry(zip, `${member}.csv`, csv)
			} catch (error) {
				missing.push(`${member} (${String(error)})`)

				continue
			}

			db.exec("BEGIN")

			for await (const record of CSVSpliterator.fromAsync<OpenAddressesRecord>(csv, { normalizeKeys: true })) {
				read++

				const row = openAddressesRow(record, member, release)

				if (!row) {
					unusable++

					continue
				}

				if (repeatsStoredPoint(row, stored.all(row.street_norm, row.number) as Array<{ lat: number; lon: number }>)) {
					repeated++

					continue
				}

				const houseNumber = Number.parseInt(row.number, 10)

				if (!row.postcode && !Number.isNaN(houseNumber)) {
					row.postcode = postcodeNearPoint(
						row,
						segmentPostcode.all(row.street_norm, houseNumber, houseNumber) as Array<{
							postcode: string
							geometry: string
						}>
					)
				}

				const cell = hasCell ? shortCellToInt(latLngToCell(row.lat, row.lon, ADDRESS_POINT_H3_RESOLUTION)) : null

				// A column the run's row doesn't fill, such as a national build's `admin_code`, is stored as NULL.
				insert.run(
					...columns.map((column) => (column === "h3_cell" ? cell : (row[column as keyof typeof row] ?? null)))
				)

				added++
			}

			db.exec("COMMIT")
			await removePathIfPresent(csv)
		}

		db.exec("ANALYZE")
	}

	await swapDatabaseIntoPlace(tmp, out)
	await sealDatabase(out)

	console.log(
		`${state}: sources ${members.length}, read ${read}, added ${added}, repeated ${repeated}, unusable ${unusable}`
	)

	if (missing.length) {
		console.log(`  unread: ${missing.join("; ")}`)
	}
}
