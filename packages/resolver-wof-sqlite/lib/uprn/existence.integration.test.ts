// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `uprnAbsenceAt` separates the two nulls, over a fixture built by the same DDL and cell derivation the builder
 *   uses, so a fixture row and a production row cannot disagree on which cell a coordinate keys to.
 */

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { CoverageBasis } from "@mailwoman/evidence"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
	createUPRNIndexes,
	createUPRNTable,
	UPRNLookup,
	uprnAbsenceAt,
	uprnCoverageCell,
	uprnH3Cell,
	type UPRNDatabase,
} from "#uprn"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

/**
 * Westminster holds a point.
 *
 * Edinburgh is covered and empty.
 * New York is outside coverage entirely.
 */
const WESTMINSTER = { latitude: 51.5007, longitude: -0.1246 }
const EDINBURGH = { latitude: 55.9533, longitude: -3.1883 }
const NEW_YORK = { latitude: 40.7128, longitude: -74.006 }

let dir: PathBuilder

beforeAll(async () => {
	dir = fixtures.use(await temporaryDirectory("uprn-existence-")).path
})

async function fixture(
	name: string,
	basis: CoverageBasis,
	options: { countries?: readonly string[] | null; omitManifest?: boolean } = {}
): Promise<PathBuilder> {
	const path = dir(name)
	using kdb = new DatabaseClient<UPRNDatabase>(path)

	await createUPRNTable(kdb)
	await createLayerCoverageTable(kdb)

	kdb
		.prepare("INSERT INTO uprn (uprn, lat, lon, h3_cell) VALUES (?, ?, ?, ?)")
		.run(1, WESTMINSTER.latitude, WESTMINSTER.longitude, uprnH3Cell(WESTMINSTER.latitude, WESTMINSTER.longitude))

	await createUPRNIndexes(kdb)

	if (!options.omitManifest) {
		await createLayerManifestTable(kdb)

		await writeLayerManifest(kdb, {
			name: "os-open-uprn",
			version: "fixture",
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: "OGL-UK-3.0",
			attribution: "Contains Ordnance Survey data © Crown copyright and database right 2026.",
			source: "os-open-uprn",
			sourceVintage: "2026-08",
			buildCmd: "existence.test.ts",
			buildSHA: "fixture",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
			createdAt: "2026-08-18T00:00:00.000Z",
			sourceRecords: null,
			countries: options.countries === undefined ? ["GB"] : options.countries,
		})
	}

	// Both cells are covered.
	// Only one holds a point.
	// That's the whole distinction under test.
	const cells = new Set([WESTMINSTER, EDINBURGH].map((p) => uprnCoverageCell(p.latitude, p.longitude)))

	await writeLayerCoverage(
		kdb,
		[...cells].map((h3Cell) => ({ h3Cell, completeness: 1, basis, observedRows: 1 }))
	)

	return path
}

async function open(
	name: string,
	basis: CoverageBasis,
	options: { countries?: readonly string[] | null; omitManifest?: boolean } = {}
) {
	const path = await fixture(name, basis, options)
	const lookup = fixtures.use(new UPRNLookup({ databasePath: path }))
	const schemadb = fixtures.use(new DatabaseClient<UPRNDatabase>(path, { readOnly: true }))

	return { lookup, schemadb }
}

describe("uprnAbsenceAt", () => {
	it("an empty DESIGNATED cell yields an exclusion", async () => {
		const deps = await open("designated.db", CoverageBasis.Designated)
		const e = await uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250, country: "GB" })

		expect(e).not.toBeNull()
		expect(e!.scope.basis).toBe("designated")
		expect(e!.scope.layer).toBe("os-open-uprn")
		// Vintage comes from the extract's own manifest, never a literal.
		expect(e!.vintage).toBe("2026-08")
	})

	it("a point within the radius yields null — presence is not this probe's business", async () => {
		const deps = await open("present.db", CoverageBasis.Designated)

		await expect(uprnAbsenceAt({ ...deps, ...WESTMINSTER, radiusM: 250, country: "GB" })).resolves.toBeNull()
	})

	it("an empty SOURCE_PRESENT cell yields null — the check refuses regardless of emptiness", async () => {
		const deps = await open("sourcepresent.db", CoverageBasis.SourcePresent)

		await expect(uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250, country: "GB" })).resolves.toBeNull()
	})

	it("a point outside any covered cell yields null — unsurveyed is unknown, not absence", async () => {
		const deps = await open("outside.db", CoverageBasis.Designated)

		await expect(uprnAbsenceAt({ ...deps, ...NEW_YORK, radiusM: 250, country: "GB" })).resolves.toBeNull()
	})

	it("a non-GB country yields null even inside a covered cell", async () => {
		const deps = await open("scoped.db", CoverageBasis.Designated)

		await expect(uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250, country: "FR" })).resolves.toBeNull()
	})

	it("an omitted country yields null because the probe is country-scoped", async () => {
		const deps = await open("unknown-country.db", CoverageBasis.Designated)

		await expect(uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250 })).resolves.toBeNull()
	})

	it("an absent manifest yields null instead of throwing or inventing false", async () => {
		const deps = await open("no-manifest.db", CoverageBasis.Designated, { omitManifest: true })

		await expect(uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250, country: "GB" })).resolves.toBeNull()
	})

	it("a second country declared in layer_manifest becomes answerable without a code change", async () => {
		const deps = await open("ie-covered.db", CoverageBasis.Designated, { countries: ["GB", "IE"] })
		const exclusion = await uprnAbsenceAt({ ...deps, ...EDINBURGH, radiusM: 250, country: "IE" })

		expect(exclusion).not.toBeNull()
		expect(exclusion!.scope.basis).toBe("designated")
	})
})
