// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The layer-absent guards are pure and transport-independent, so they live outside `cli.ts`.
 *
 *   Each guard is exercised on three branches: path `undefined`, path set with a
 *   missing file and path set with a present file.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/core/fs/temporary"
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
async function emptySqliteFile(name: string): Promise<PathBuilder> {
	scratch = await temporaryDirectory("mcp-layer-guards-")
	const path = scratch.path(name)

	new DatabaseClient<POIDatabase>(path).destroy()

	return path
}

/**
 * `POILookup`'s constructor eagerly prepares statements against `poi`/`poi_search`
 * and queries `poi_category_codes`, so the "file present" branch needs these tables to exist.
 */
async function poiFixtureFile(name: string): Promise<PathBuilder> {
	scratch = await temporaryDirectory("mcp-layer-guards-")
	const path = scratch.path(name)
	using kdb = new DatabaseClient<POIDatabase>(path)

	await createPOITable(kdb)
	// Also creates `poi_category_codes`, per `poi-schema.ts`'s naming.
	await createPOIStagingTables(kdb)
	createPOISearchFTS(kdb)

	return path
}

describe("openBDCDatabaseIfPresent", () => {
	it("returns null when databasePath is undefined", async () => {
		await expect(openBDCDatabaseIfPresent(undefined)).resolves.toBeNull()
	})

	it("returns null when the file is missing", async () => {
		await expect(openBDCDatabaseIfPresent("/nonexistent/path/bdc.db")).resolves.toBeNull()
	})

	it("opens the database when the file is present", async () => {
		const path = await emptySqliteFile("bdc.db")
		using db = await openBDCDatabaseIfPresent(path)

		expect(db).not.toBeNull()
	})
})

describe("openPlausibilityPOIDeps", () => {
	it("returns undefined when databasePath is undefined", async () => {
		await expect(openPlausibilityPOIDeps(undefined)).resolves.toBeUndefined()
	})

	it("returns undefined when the file is missing", async () => {
		await expect(openPlausibilityPOIDeps("/nonexistent/path/poi.db")).resolves.toBeUndefined()
	})

	it("opens a lookup + schemadb pair sharing one handle when the file is present", async () => {
		const path = await poiFixtureFile("poi.db")
		const poi = await openPlausibilityPOIDeps(path)

		expect(poi).toBeDefined()
		expect(poi?.lookup).toBeDefined()
		expect(poi?.schemadb).toBeDefined()

		await poi?.schemadb.destroy()
	})
})

describe("assertBDCDatabaseExists", () => {
	it("throws a friendly error naming the layer when the file is missing", async () => {
		await expect(assertBDCDatabaseExists("mailwoman_bdc_filing_landscape", "/nonexistent/path/bdc.db")).rejects.toThrow(
			/mailwoman_bdc_filing_landscape: bdc\.db not found at "\/nonexistent\/path\/bdc\.db"/
		)
	})

	it("does not throw when the file is present", async () => {
		const path = await emptySqliteFile("bdc.db")

		await expect(assertBDCDatabaseExists("mailwoman_bdc_filing_landscape", path)).resolves.not.toThrow()
	})
})

describe("openFilerDatabaseIfPresent", () => {
	it("returns null when databasePath is undefined", async () => {
		await expect(openFilerDatabaseIfPresent(undefined)).resolves.toBeNull()
	})

	it("returns null when the file is missing", async () => {
		await expect(openFilerDatabaseIfPresent("/nonexistent/path/filer.db")).resolves.toBeNull()
	})

	it("opens the database when the file is present", async () => {
		const path = await emptySqliteFile("filer.db")
		using db = await openFilerDatabaseIfPresent(path)

		expect(db).not.toBeNull()
	})
})

describe("assertFilerDatabaseExists", () => {
	it("throws a friendly error naming the layer when the file is missing", async () => {
		await expect(assertFilerDatabaseExists("mailwoman_filer_lookup", "/nonexistent/path/filer.db")).rejects.toThrow(
			/mailwoman_filer_lookup: filer\.db not found at "\/nonexistent\/path\/filer\.db"/
		)
	})

	it("does not throw when the file is present", async () => {
		const path = await emptySqliteFile("filer.db")

		await expect(assertFilerDatabaseExists("mailwoman_filer_lookup", path)).resolves.not.toThrow()
	})
})

describe("assertPOIDatabaseExists and assertDatabaseExists", () => {
	it("throws a friendly error naming poi.db or database when the file is missing", async () => {
		await expect(assertPOIDatabaseExists("mailwoman_poi_search", "/nonexistent/poi.db")).rejects.toThrow(
			/mailwoman_poi_search: poi\.db not found at "\/nonexistent\/poi\.db"/
		)

		await expect(assertDatabaseExists("mailwoman_layer_manifest", "database", "/nonexistent/layer.db")).rejects.toThrow(
			/mailwoman_layer_manifest: database not found at "\/nonexistent\/layer\.db"/
		)
	})
})
