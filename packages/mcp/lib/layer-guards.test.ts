// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The layer-absent guards are pure and transport-independent, so they live outside `cli.ts`.
 *
 *   Each guard is exercised on three branches: path `undefined`, path set with a
 *   missing file and path set with a present file.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterEach, describe, expect, it } from "vitest"

import {
	assertBDCDatabaseExists,
	assertDatabaseExists,
	assertFilerDatabaseExists,
	assertPOIDatabaseExists,
	openBDCDatabaseIfPresent,
	openFilerDatabaseIfPresent,
	openPlausibilityPOIDeps,
} from "#layer-guards"

let scratch: TemporaryDirectory | null = null

afterEach(async () => {
	await scratch?.[Symbol.asyncDispose]()
	scratch = null
})

/**
 * A schema-less empty db is a faithful "file present" fixture for both callers
 * because they only re-open read-only and never query.
 */
async function emptySqliteFile(name: string): Promise<{ root: PathBuilder; path: PathBuilder }> {
	scratch = await temporaryDirectory("mcp-layer-guards-")
	const path = scratch.path(name)

	new DatabaseClient<POIDatabase>(path).destroy()

	return { root: scratch.path, path }
}

/**
 * `POILookup`'s constructor eagerly prepares statements against `poi`/`poi_search`
 * and queries `poi_category_codes`, so the "file present" branch needs these tables to exist.
 */
async function poiFixtureFile(name: string): Promise<{ root: PathBuilder; path: PathBuilder }> {
	scratch = await temporaryDirectory("mcp-layer-guards-")
	const path = scratch.path(name)
	using kdb = new DatabaseClient<POIDatabase>(path)

	await createPOITable(kdb)
	// Also creates `poi_category_codes`, per `poi-schema.ts`'s naming.
	await createPOIStagingTables(kdb)
	createPOISearchFTS(kdb)

	return { root: scratch.path, path }
}

describe("path confinement", () => {
	it("rejects paths outside the allowed data root before checking file existence", async () => {
		scratch = await temporaryDirectory("mcp-confinement-")
		const opts = { allowedRoots: [scratch.path] }

		await expect(assertPOIDatabaseExists("mailwoman_poi_search", "/etc/passwd", opts)).rejects.toThrow(
			/outside the allowed data root/
		)

		await expect(
			assertDatabaseExists("mailwoman_layer_manifest", "database", scratch.path("..", "escape.db"), opts)
		).rejects.toThrow(/outside the allowed data root/)

		await expect(openBDCDatabaseIfPresent("/etc/passwd", opts)).rejects.toThrow(/outside the allowed data root/)
	})
})

describe("openBDCDatabaseIfPresent", () => {
	it("returns null when databasePath is undefined", async () => {
		await expect(openBDCDatabaseIfPresent(undefined)).resolves.toBeNull()
	})

	it("returns null when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-")

		await expect(openBDCDatabaseIfPresent(scratch.path("bdc.db"), { allowedRoots: [scratch.path] })).resolves.toBeNull()
	})

	it("opens the database when the file is present inside the allowed root", async () => {
		const { root, path } = await emptySqliteFile("bdc.db")
		using db = await openBDCDatabaseIfPresent(path, { allowedRoots: [root] })

		expect(db).not.toBeNull()
	})
})

describe("openPlausibilityPOIDeps", () => {
	it("returns undefined when databasePath is undefined", async () => {
		await expect(openPlausibilityPOIDeps(undefined)).resolves.toBeUndefined()
	})

	it("returns undefined when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-poi-")

		await expect(
			openPlausibilityPOIDeps(scratch.path("poi.db"), { allowedRoots: [scratch.path] })
		).resolves.toBeUndefined()
	})

	it("opens a lookup + schemadb pair sharing one handle when the file is present", async () => {
		const { root, path } = await poiFixtureFile("poi.db")
		const poi = await openPlausibilityPOIDeps(path, { allowedRoots: [root] })

		expect(poi).toBeDefined()
		expect(poi?.lookup).toBeDefined()
		expect(poi?.schemadb).toBeDefined()

		await poi?.schemadb.destroy()
	})
})

describe("assertBDCDatabaseExists", () => {
	it("throws a friendly error naming the layer when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-bdc-")
		const missing = scratch.path("bdc.db")

		await expect(
			assertBDCDatabaseExists("mailwoman_bdc_filing_landscape", missing, { allowedRoots: [scratch.path] })
		).rejects.toThrow(/mailwoman_bdc_filing_landscape: bdc\.db not found at/)
	})

	it("does not throw when the file is present", async () => {
		const { root, path } = await emptySqliteFile("bdc.db")

		await expect(
			assertBDCDatabaseExists("mailwoman_bdc_filing_landscape", path, { allowedRoots: [root] })
		).resolves.not.toThrow()
	})
})

describe("openFilerDatabaseIfPresent", () => {
	it("returns null when databasePath is undefined", async () => {
		await expect(openFilerDatabaseIfPresent(undefined)).resolves.toBeNull()
	})

	it("returns null when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-filer-")

		await expect(
			openFilerDatabaseIfPresent(scratch.path("filer.db"), { allowedRoots: [scratch.path] })
		).resolves.toBeNull()
	})

	it("opens the database when the file is present", async () => {
		const { root, path } = await emptySqliteFile("filer.db")
		using db = await openFilerDatabaseIfPresent(path, { allowedRoots: [root] })

		expect(db).not.toBeNull()
	})
})

describe("assertFilerDatabaseExists", () => {
	it("throws a friendly error naming the layer when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-filer-assert-")
		const missing = scratch.path("filer.db")

		await expect(
			assertFilerDatabaseExists("mailwoman_filer_lookup", missing, { allowedRoots: [scratch.path] })
		).rejects.toThrow(/mailwoman_filer_lookup: filer\.db not found at/)
	})

	it("does not throw when the file is present", async () => {
		const { root, path } = await emptySqliteFile("filer.db")

		await expect(
			assertFilerDatabaseExists("mailwoman_filer_lookup", path, { allowedRoots: [root] })
		).resolves.not.toThrow()
	})
})

describe("assertPOIDatabaseExists and assertDatabaseExists", () => {
	it("throws a friendly error naming poi.db or database when the file is missing inside the allowed root", async () => {
		scratch = await temporaryDirectory("mcp-missing-generic-")
		const opts = { allowedRoots: [scratch.path] }

		await expect(assertPOIDatabaseExists("mailwoman_poi_search", scratch.path("poi.db"), opts)).rejects.toThrow(
			/mailwoman_poi_search: poi\.db not found at/
		)

		await expect(
			assertDatabaseExists("mailwoman_layer_manifest", "database", scratch.path("layer.db"), opts)
		).rejects.toThrow(/mailwoman_layer_manifest: database not found at/)
	})
})
