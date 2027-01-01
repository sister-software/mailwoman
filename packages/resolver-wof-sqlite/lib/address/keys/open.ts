// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressPointLookup } from "@mailwoman/core/resolver"
import { isFileSync, pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { localAddressStatementRunner } from "#address/keys/local-runner"
import { AddressKeyPointLookup } from "#address/keys/point-lookup"
import { hasTable } from "#sqlite-utils"

function resolveLookupFile(path: PathBuilderLike): string {
	const candidate = resolvePath(path, "lookup.db")

	return isFileSync(candidate) ? candidate : path.toString()
}

/**
 * Options for {@linkcode openAddressLayerLookup}.
 */
export interface OpenAddressLayerLookupOptions {
	/**
	 * Optional SQLite page cache budget in KiB (`PRAGMA cache_size = -<KiB>`).
	 */
	cacheSizeKiB?: number
}

/**
 * Opens one region's local `lookup.db` (or a directory containing `lookup.db`).
 *
 * Lazily opens the sibling `detail.db` when needed, and closes every open file on dispose.
 * An extract without `key_postcode` (such as an empty or tableless file) degrades to a no-op miss.
 *
 * @param country The ISO 3166-1 alpha-2 code of the country the file covers.
 */
export function openAddressLayerLookup(
	lookupPath: PathBuilderLike,
	country: string,
	options: OpenAddressLayerLookupOptions = {}
): AddressPointLookup & Disposable {
	if (options.cacheSizeKiB != null && (!Number.isInteger(options.cacheSizeKiB) || options.cacheSizeKiB < 1)) {
		throw new RangeError(`openAddressLayerLookup cacheSizeKiB must be a positive integer, got ${options.cacheSizeKiB}`)
	}

	const resolvedLookupPath = resolveLookupFile(lookupPath)
	const db = new DatabaseClient<unknown>(resolvedLookupPath, { readOnly: true })

	if (options.cacheSizeKiB != null) {
		db.exec(`PRAGMA cache_size = -${options.cacheSizeKiB}`)
	}

	if (!hasTable(db, "key_postcode")) {
		return {
			find: () => null,
			findStreetCentroid: () => null,
			[Symbol.dispose]: () => {
				db[Symbol.dispose]()
			},
		}
	}

	const detailPath = resolvePath(dirname(resolvedLookupPath), "detail.db")
	let detailDB: DatabaseClient<unknown> | null = null

	const lookup = new AddressKeyPointLookup(localAddressStatementRunner(db), {
		country,
		detail: async () => {
			if (!(await pathExists(detailPath))) return null

			detailDB ??= new DatabaseClient<unknown>(detailPath, { readOnly: true })

			if (options.cacheSizeKiB != null) {
				detailDB.exec(`PRAGMA cache_size = -${options.cacheSizeKiB}`)
			}

			return localAddressStatementRunner(detailDB)
		},
	})

	return {
		find: (query) => lookup.find(query),
		findStreetCentroid: (query) => lookup.findStreetCentroid(query),
		[Symbol.dispose]: () => {
			detailDB?.[Symbol.dispose]()
			db[Symbol.dispose]()
		},
	}
}

/**
 * Reports whether `dbPath` uses the per-level keyed address-layer schema (`key_postcode`).
 *
 * Accepts either a SQLite file path or a directory containing `lookup.db`.
 */
export function isAddressLayerLookupDatabase(dbPath: PathBuilderLike): boolean {
	const resolvedLookupPath = resolveLookupFile(dbPath)

	if (!isFileSync(resolvedLookupPath)) return false

	using db = new DatabaseClient<unknown>(resolvedLookupPath, { readOnly: true })

	return hasTable(db, "key_postcode")
}
