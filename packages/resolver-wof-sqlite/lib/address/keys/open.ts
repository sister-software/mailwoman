// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isFileSync, pathExists } from "@mailwoman/core/fs/readers/stat"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { localAddressStatementRunner } from "#address/keys/local-runner"
import { AddressKeyPointLookup } from "#address/keys/point-lookup"

function resolveLookupFile(path: PathBuilderLike): string {
	const candidate = resolvePath(path, "lookup.db")

	return isFileSync(candidate) ? candidate : path.toString()
}

/**
 * Opens one region's local `lookup.db` (or a directory containing `lookup.db`).
 *
 * Lazily opens the sibling `detail.db` when needed, and closes every open file on dispose.
 *
 * @param country The ISO 3166-1 alpha-2 code of the country the file covers.
 */
export function openAddressLayerLookup(lookupPath: PathBuilderLike, country: string): AddressPointLookup & Disposable {
	const resolvedLookupPath = resolveLookupFile(lookupPath)
	const db = new DatabaseClient<unknown>(resolvedLookupPath, { readOnly: true })
	const detailPath = resolvePath(dirname(resolvedLookupPath), "detail.db")
	let detailDB: DatabaseClient<unknown> | null = null

	const lookup = new AddressKeyPointLookup(localAddressStatementRunner(db), {
		country,
		detail: async () => {
			if (!(await pathExists(detailPath))) return null

			detailDB ??= new DatabaseClient<unknown>(detailPath, { readOnly: true })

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

	const row = db
		.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'key_postcode' LIMIT 1")
		.get()

	return row != null
}
