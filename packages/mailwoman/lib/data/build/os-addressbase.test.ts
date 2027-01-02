// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   End-to-end tests for the code-only `os-addressbase` recipe using 100% synthetic
 *   fictional UK addresses modeled on the `docs.os.uk` AddressBase Core CSV header.
 *
 *   Zero real Ordnance Survey or Royal Mail PAF records appear in this file.
 */

import { BuildRecipeName, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type ResolverBackend } from "@mailwoman/core/resolver"
import { LayerTier, refusalsForPublication } from "@mailwoman/license/publication"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { createWOFResolver } from "@mailwoman/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, it } from "vitest"

import {
	createOSAddressBaseRecipe,
	DEFAULT_OS_ADDRESSBASE_LICENSE,
	OS_ADDRESSBASE_ATTRIBUTION,
	OS_ADDRESSBASE_CORE_HEADERS,
} from "#data/build/os-addressbase"
import { executeBuild, planBuild } from "#data/install/build"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { CustomerAddressPointDatabaseProvider } from "#geocode/layers/customer-address-points"
import { extractGeocodeResult } from "#geocode/result"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const SYNTHETIC_UPRN_FLAT_1 = "100099900001"
const SYNTHETIC_UPRN_FLAT_2 = "100099900002"
const SYNTHETIC_USRN = "99000421"
const SYNTHETIC_TOID = "osgb1000009990002"

function syntheticAddressBaseCSV(): string {
	const header = OS_ADDRESSBASE_CORE_HEADERS.join(",")

	// 100% fictional UK premises, street names, towns, synthetic postcodes, and synthetic IDs.
	const rowFlat1 = [
		SYNTHETIC_UPRN_FLAT_1,
		"",
		"",
		SYNTHETIC_USRN,
		"osgb1000009990001",
		"RD06",
		"530001",
		"180001",
		"51.50111",
		"-0.14111",
		"1",
		"2026-12-01",
		'"FLAT 1, 42 FICTIONAL WAY, TESTMINSTER, SW1A 9ZZ"',
		"",
		"",
		"Flat 1",
		"",
		"42",
		"Fictional Way",
		"",
		"Testminster",
		"TESTMINSTER",
		"",
		"SW1A 9ZZ",
		"1A",
		"E09000999",
		"I",
	].join(",")

	const rowFlat2 = [
		SYNTHETIC_UPRN_FLAT_2,
		"",
		"",
		SYNTHETIC_USRN,
		SYNTHETIC_TOID,
		"RD06",
		"530002",
		"180002",
		"51.50122",
		"-0.14122",
		"1",
		"2026-12-01",
		'"BLUE HERON CLINIC, FLAT 2, 42 FICTIONAL WAY, TESTMINSTER, SW1A 9ZZ"',
		"",
		"Blue Heron Clinic",
		"Flat 2",
		"",
		"42",
		"Fictional Way",
		"",
		"Testminster",
		"TESTMINSTER",
		"",
		"SW1A 9ZZ",
		"1B",
		"E09000999",
		"I",
	].join(",")

	return [header, rowFlat1, rowFlat2].join("\n")
}

/**
 * Minimal synthetic gazetteer backend covering our fictional GB town and one non-GB city
 * so the end-to-end resolution test runs with zero external databases.
 */
function syntheticAtlasBackend(): ResolverBackend {
	const places: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 9_001_001,
			name: "Testminster",
			placetype: "locality",
			country: "GB",
			lat: 51.501,
			lon: -0.141,
			score: 5.5,
			population: 100_000,
			bbox: { minLat: 51.48, maxLat: 51.52, minLon: -0.17, maxLon: -0.11 },
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 9_002_001,
			name: "Paris",
			placetype: "locality",
			country: "FR",
			lat: 48.8566,
			lon: 2.3522,
			score: 6.8,
			population: 2_100_000,
			bbox: { minLat: 48.81, maxLat: 48.91, minLon: 2.22, maxLon: 2.47 },
		},
	]

	return {
		async findPlace(query) {
			const needle = query.text.trim().toLowerCase()

			return places.filter(
				(place) =>
					place.name.toLowerCase() === needle && (!query.country || place.country === query.country.toUpperCase())
			)
		},
	}
}

describe("os-addressbase code-only recipe", () => {
	it("defaults to GB and LicenseRef-OrdnanceSurvey-Customer and rejects non-GB countries", async () => {
		const dir = fixtures.use(await temporaryDirectory("os-ab-plan-"))
		const csvPath = dir.path("synthetic-addressbase-core.csv").toString()

		await writeLocalTextFile(syntheticAddressBaseCSV(), csvPath)

		const recipe = createOSAddressBaseRecipe()

		const defaultPlan = await planBuild(dir.path("root"), recipe, {
			countries: [],
			region: null,
			inputPath: csvPath,
		})

		expect(defaultPlan.problems).toEqual([])
		expect(defaultPlan.plan.outputs.map((output) => output.country)).toEqual(["GB"])
		expect(defaultPlan.inputs[0]?.input.license).toBe(DEFAULT_OS_ADDRESSBASE_LICENSE)

		const wrongCountry = await planBuild(dir.path("root"), recipe, {
			countries: ["DE"],
			region: null,
			inputPath: csvPath,
		})

		expect(wrongCountry.problems.map((problem) => problem.detail)).toEqual([
			expect.stringContaining("os-addressbase covers GB only"),
		])
	})

	it("builds a synthetic AddressBase layer, resolves noisy GB address with UPRN/USRN/TOID, enforces license isolation, and preserves non-GB fallback", async () => {
		const dir = fixtures.use(await temporaryDirectory("os-ab-e2e-"))
		const dataRoot = dir.path("root").toString()
		const csvPath = dir.path("synthetic-addressbase-core.csv").toString()

		await writeLocalTextFile(syntheticAddressBaseCSV(), csvPath)

		const recipe = createOSAddressBaseRecipe()

		const report = await planBuild(dataRoot, recipe, {
			countries: ["GB"],
			region: null,
			inputPath: csvPath,
		})

		expect(report.problems).toEqual([])

		const built = await executeBuild(report, recipe, {
			builderSHA: "mailwoman@test",
			activate: true,
		})

		expect(built.activatedGeneration).toBe(1)
		expect(built.outputs).toHaveLength(1)

		const dbPath = built.outputs[0]!.path

		expect(built.outputs[0]!.manifest).toMatchObject({
			recipe: BuildRecipeName.OSAddressBase,
			license: DEFAULT_OS_ADDRESSBASE_LICENSE,
			observedCountries: ["GB"],
		})

		// Verify private layer_manifest metadata and strict non-publishability.
		using db = new DatabaseClient<layerschemadatabase>(dbPath, { readOnly: true })
		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "os-addressbase-gb",
			tier: LayerTier.Private,
			license: DEFAULT_OS_ADDRESSBASE_LICENSE,
			attribution: OS_ADDRESSBASE_ATTRIBUTION,
			source: "os-addressbase:gb",
		})

		expect(
			refusalsForPublication([
				{ name: manifest.name, tier: manifest.tier, license: manifest.license, publishedAs: "address-points-gb.db" },
			])
		).toHaveLength(1)

		// Verify strict license isolation: MAILWOMAN_DATA_POLICY=no-share-alike admits the customer layer.
		using provider = await CustomerAddressPointDatabaseProvider.create(dataRoot, {
			admit: (layerManifest, path) =>
				assertLayerObligationsAccepted(layerManifest, path, [ObligationRefusal.ShareAlike]),
		})

		// Verify noisy GB query ("Blue Heron Clinic, Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ")
		// matches the exact Flat 2 synthetic UPRN, USRN, and TOID.
		const noisyGBInput = "Blue Heron Clinic, Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ"

		const gbTree: AddressTree = {
			raw: noisyGBInput,
			roots: [
				{ tag: "venue", value: "Blue Heron Clinic", start: 0, end: 17, confidence: 0.99, children: [] },
				{ tag: "unit", value: "Flat 2", start: 19, end: 25, confidence: 0.99, children: [] },
				{
					tag: "street",
					value: "Fictional Way",
					start: 30,
					end: 43,
					confidence: 0.99,
					children: [{ tag: "house_number", value: "42", start: 27, end: 29, confidence: 0.99, children: [] }],
				},
				{ tag: "locality", value: "Testminster", start: 45, end: 56, confidence: 0.99, children: [] },
				{ tag: "postcode", value: "SW1A 9ZZ", start: 58, end: 66, confidence: 0.99, children: [] },
			],
		}

		const resolver = createWOFResolver(syntheticAtlasBackend())

		const resolvedGB = await resolver.resolveTree(gbTree, {
			defaultCountry: { country: "GB", source: "inferred" },
			addressPoints: provider.for("GB").addressPoints ?? undefined,
		})

		const geocodeGB = extractGeocodeResult(noisyGBInput, resolvedGB)

		expect(geocodeGB.resolution_tier).toBe("address_point")
		expect(geocodeGB.lat).toBeCloseTo(51.50122, 5)
		expect(geocodeGB.lon).toBeCloseTo(-0.14122, 5)
		expect(geocodeGB.coordinate_source?.source).toBe("os-addressbase:gb")

		expect(geocodeGB.rooftop).toEqual({
			localityNorm: "testminster",
			postcode: "SW1A 9ZZ",
			sourceRecordID: SYNTHETIC_UPRN_FLAT_2,
			externalIDs: {
				toid: SYNTHETIC_TOID,
				uprn: SYNTHETIC_UPRN_FLAT_2,
				usrn: SYNTHETIC_USRN,
			},
		})

		// Verify provider exposes layerDatabases for OGC /collections manifest inspection.
		expect(provider.layerDatabases("GB")).toEqual([{ tier: "addressPoints", path: dbPath, sourceLocations: {} }])

		// Verify global non-GB fallback: a French query receives no GB customer address points
		// and resolves against the global atlas without license cross-contamination.
		expect(provider.for("FR")).toEqual({})

		const frInput = "10 Rue de la Paix, Paris"

		const frTree: AddressTree = {
			raw: frInput,
			roots: [
				{
					tag: "street",
					value: "Rue de la Paix",
					start: 3,
					end: 17,
					confidence: 0.99,
					children: [{ tag: "house_number", value: "10", start: 0, end: 2, confidence: 0.99, children: [] }],
				},
				{ tag: "locality", value: "Paris", start: 19, end: 24, confidence: 0.99, children: [] },
			],
		}

		const resolvedFR = await resolver.resolveTree(frTree, {
			addressPoints: provider.for("FR").addressPoints ?? undefined,
		})

		const geocodeFR = extractGeocodeResult(frInput, resolvedFR)

		expect(geocodeFR.countryCode).toBe("FR")
		expect(geocodeFR.resolution_tier).toBe("admin")
		expect(geocodeFR.rooftop).toBeNull()
		expect(geocodeFR.coordinate_source).toBeNull()
	})
})
