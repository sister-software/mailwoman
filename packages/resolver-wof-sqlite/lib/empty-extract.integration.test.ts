// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A present-but-tableless extract must make the street-level lookups a no-op miss.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { openAddressLayerLookup } from "#address/keys/open"
import type { StreetSegmentDatabase } from "#labels/street"
import { StreetInterpolator } from "#labels/street/interpolation"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const query = { street: "Main St", number: "100", postcode: "03301", bbox: null }

async function tablelessDBFile(): Promise<PathBuilder> {
	const dir = fixtures.use(await temporaryDirectory("mw-empty-extract-")).path
	const path = dir("empty.db")
	using seed = new DatabaseClient<unknown>(path)
	seed.exec("CREATE TABLE unrelated (x)")

	return path
}

describe("empty/tableless extract degrades gracefully (#568)", () => {
	it("openAddressLayerLookup: missing key_postcode table → opens, find() returns null", async () => {
		const dbFile = await tablelessDBFile()
		let lookup: ReturnType<typeof openAddressLayerLookup> | null = null

		expect(() => (lookup = openAddressLayerLookup(dbFile, "US"))).not.toThrow()

		expect(await lookup!.find(query)).toBeNull()
		lookup![Symbol.dispose]()
	})

	it("StreetInterpolator: missing street_segment table → constructs, find() returns null", () => {
		const db = DatabaseClient.temp<unknown>()
		db.exec("CREATE TABLE unrelated (x)")
		let interp: StreetInterpolator | null = null

		expect(
			() => (interp = new StreetInterpolator({ database: DatabaseClient.temp<StreetSegmentDatabase>() }))
		).not.toThrow()

		expect(interp!.find(query)).toBeNull()
	})
})
