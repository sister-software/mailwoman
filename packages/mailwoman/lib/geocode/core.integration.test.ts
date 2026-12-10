// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import {
	CORROBORATION_STATUS,
	GeocodeResultSchema,
	isOpenStreetMapSource,
	SourceCorroborationSchema,
} from "@mailwoman/core/geocode"
import { createLayerManifestTable, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type ResolverBackend,
	type StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import {
	crossingKeys,
	STREET_TABLE_DDL,
	type StreetTableDatabase,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { createWOFResolver } from "@mailwoman/resolver/resolve"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { geocodeAddress } from "#geocode/core"
import { openOSMStreets } from "#geocode/layers/osm"
import { SOURCE_ORDER } from "#geocode/options/source-order"

function node(over: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
	return {
		start: 0,
		end: over.value.length,
		confidence: 0.95,
		children: [],
		...over,
	}
}

function makePlace(
	over: Partial<ResolvedPlace> & Pick<ResolvedPlace, "id" | "name" | "placetype" | "lat" | "lon" | "country">
): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		score: 100,
		exactMatch: true,
		...over,
	}
}

function fakeBackend(places: readonly ResolvedPlace[]): ResolverBackend {
	return {
		findPlace: async (query) => {
			const needle = query.text.trim().toLowerCase()
			const types = query.placetype ? (Array.isArray(query.placetype) ? query.placetype : [query.placetype]) : null

			return places.filter(
				(place) =>
					place.name.toLowerCase() === needle &&
					(!types || types.includes(place.placetype)) &&
					(!query.country || place.country?.toUpperCase() === query.country.toUpperCase())
			)
		},
	}
}

async function seedSyntheticStreetsDB(dataRoot: ReturnType<Awaited<ReturnType<typeof temporaryDirectory>>["path"]>) {
	const osmDir = dataRoot("db", "osm")

	await makeDirectories(osmDir)

	using db = new DatabaseClient<StreetTableDatabase>(osmDir("streets.db"))

	db.exec(STREET_TABLE_DDL)

	const [marketA, marketB] = crossingKeys("Market St", "Castro St")
	const [rivoliA, rivoliB] = crossingKeys("Rue de Rivoli", "Boulevard de Sébastopol")
	const [thatA, thatB] = crossingKeys("That St", "The Other St")

	db.prepare(
		"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
	).run(marketA, marketB, 1, 37.76267, -122.4352, 2)

	db.prepare(
		"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
	).run(rivoliA, rivoliB, 2, 48.85853, 2.34816, 6)

	// Unincorporated place crossing without a street_crossing_place entry.
	db.prepare(
		"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
	).run(thatA, thatB, 3, 44.73891, -63.3031, 1)

	db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(1, 85_922_583)
	db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(2, 101_751_119)

	await createLayerManifestTable(db)

	await writeLayerManifest(db, {
		name: "osm-streets-global",
		version: "2026-10-26",
		schemaVersion: 1,
		tier: LayerTier.BuildLocal,
		license: "ODbL-1.0",
		attribution: "© OpenStreetMap contributors",
		source: "openstreetmap:planet",
		sourceVintage: "2026-10-26",
		buildCmd: "test",
		buildSHA: "0123456789abcdef",
		freshnessPolicy: "sealed",
		spineKeys: { street: { column: "name_key" } },
		createdAt: "2026-12-05T00:00:00Z",
		sourceRecords: null,
		sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
		sourceSHA256: "c".repeat(64),
		sourceFilename: "planet-261026.osm.pbf",
		sourceSnapshotDate: "2026-10-26",
		transformations: ["test"],
	})
}

describe("geocodeAddress intersection resolution through synthetic streets.db", () => {
	it("resolves intersection_a + intersection_b, unincorporated near fallback, and ampersand-joined streets with ODbL attribution", async () => {
		await using dir = await temporaryDirectory("geocode-intersections-")
		const dataRoot = dir.path("data")

		await seedSyntheticStreetsDB(dataRoot)

		using osmStreets = await openOSMStreets(dataRoot)

		expect(osmStreets).not.toBeNull()

		const resolver = createWOFResolver(
			fakeBackend([
				makePlace({
					id: 85_922_583,
					name: "San Francisco",
					placetype: "locality",
					lat: 37.7749,
					lon: -122.4194,
					country: "US",
				}),
				makePlace({
					id: 85_688_637,
					name: "CA",
					placetype: "region",
					lat: 36.7783,
					lon: -119.4179,
					country: "US",
				}),
				makePlace({
					id: 101_751_119,
					name: "Paris",
					placetype: "locality",
					lat: 48.8566,
					lon: 2.3522,
					country: "FR",
				}),
				makePlace({
					id: 101_747_101,
					name: "Porters Lake",
					placetype: "locality",
					lat: 44.742,
					lon: -63.305,
					country: "CA",
				}),
				makePlace({
					id: 85_682_057,
					name: "NS",
					placetype: "region",
					lat: 45,
					lon: -63,
					country: "CA",
				}),
			])
		)

		const trees = new Map<string, AddressTree>([
			[
				"Market St & Castro St, San Francisco, CA",
				{
					raw: "Market St & Castro St, San Francisco, CA",
					roots: [
						node({
							tag: "region",
							value: "CA",
							start: 38,
							end: 40,
							children: [
								node({
									tag: "locality",
									value: "San Francisco",
									start: 23,
									end: 36,
									children: [
										node({ tag: "intersection_a", value: "Market St", start: 0, end: 9 }),
										node({ tag: "intersection_b", value: "Castro St", start: 12, end: 21 }),
									],
								}),
							],
						}),
					],
				},
			],
			[
				"That St & The Other St, Porters Lake, NS B3E 1H3",
				{
					raw: "That St & The Other St, Porters Lake, NS B3E 1H3",
					roots: [
						node({
							tag: "region",
							value: "NS",
							start: 38,
							end: 40,
							children: [
								node({
									tag: "locality",
									value: "Porters Lake",
									start: 24,
									end: 36,
									children: [
										node({ tag: "intersection_a", value: "That St", start: 0, end: 7 }),
										node({ tag: "intersection_b", value: "The Other St", start: 10, end: 22 }),
										node({ tag: "postcode", value: "B3E 1H3", start: 41, end: 48 }),
									],
								}),
							],
						}),
					],
				},
			],
			[
				"Rue de Rivoli & Boulevard de Sébastopol, Paris",
				{
					raw: "Rue de Rivoli & Boulevard de Sébastopol, Paris",
					roots: [
						node({
							tag: "locality",
							value: "Paris",
							start: 41,
							end: 46,
							children: [
								node({
									tag: "street",
									value: "de Rivoli & Boulevard de Sébastopol",
									start: 4,
									end: 39,
									children: [node({ tag: "street_prefix", value: "Rue", start: 0, end: 3 })],
								}),
							],
						}),
					],
				},
			],
		])

		const classifier = {
			parse: async (input: string) => trees.get(input)!,
		}

		const sf = await geocodeAddress("Market St & Castro St, San Francisco, CA", {
			classifier,
			resolver,
			osmStreetTable: () => osmStreets,
			placeCountry: "none",
		})

		expect(() => GeocodeResultSchema.parse(sf)).not.toThrow()
		expect(sf.resolution_tier).toBe("intersection")
		expect(sf.epistemic_status).toBe("derived")
		expect(sf.lat).toBeCloseTo(37.76267, 5)
		expect(sf.lon).toBeCloseTo(-122.4352, 5)
		expect(sf.uncertainty_m).toBe(25)

		expect(sf.coordinate_source).toEqual({
			source: "openstreetmap:planet",
			release: "2026-10-26",
			source_snapshot_date: "2026-10-26",
		})

		expect(isOpenStreetMapSource(sf.coordinate_source?.source)).toBe(true)

		const porters = await geocodeAddress("That St & The Other St, Porters Lake, NS B3E 1H3", {
			classifier,
			resolver,
			osmStreetTable: () => osmStreets,
			placeCountry: "none",
		})

		expect(porters.resolution_tier).toBe("intersection")
		expect(porters.lat).toBeCloseTo(44.73891, 5)
		expect(porters.lon).toBeCloseTo(-63.3031, 5)

		expect(porters.coordinate_source).toEqual({
			source: "openstreetmap:planet",
			release: "2026-10-26",
			source_snapshot_date: "2026-10-26",
		})

		const paris = await geocodeAddress("Rue de Rivoli & Boulevard de Sébastopol, Paris", {
			classifier,
			resolver,
			osmStreetTable: () => osmStreets,
			placeCountry: "none",
		})

		expect(paris.resolution_tier).toBe("intersection")
		expect(paris.lat).toBeCloseTo(48.85853, 5)
		expect(paris.lon).toBeCloseTo(2.34816, 5)

		expect(paris.coordinate_source).toEqual({
			source: "openstreetmap:planet",
			release: "2026-10-26",
			source_snapshot_date: "2026-10-26",
		})

		// Dual-source crossing corroboration between a permissive register and OSM streets.db.
		const permissiveLookup: StreetCentroidLookup = {
			find: () => null,
			findCrossings: () => [
				{
					lat: 37.7627,
					lon: -122.4352,
					nodes: 2,
					uncertaintyM: 25,
					source: "tiger:us",
					release: "2026",
				},
			],
		}

		const corroborated = await geocodeAddress("Market St & Castro St, San Francisco, CA", {
			classifier,
			resolver,
			nationalDatabases: (cc) => (cc === "us" ? { streetCentroids: permissiveLookup } : {}),
			osmStreetTable: () => osmStreets,
			corroborateSources: true,
			sourceOrder: SOURCE_ORDER.RegistersFirst,
			placeCountry: "none",
		})

		expect(corroborated.resolution_tier).toBe("intersection")
		expect(corroborated.coordinate_source).toEqual({ source: "tiger:us", release: "2026" })
		expect(corroborated.corroboration).toBeDefined()
		expect(() => SourceCorroborationSchema.parse(corroborated.corroboration)).not.toThrow()
		expect(corroborated.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(isOpenStreetMapSource(corroborated.corroboration?.secondary?.source?.source)).toBe(true)

		const osmStrict = await geocodeAddress("Market St & Castro St, San Francisco, CA", {
			classifier,
			resolver,
			nationalDatabases: (cc) => (cc === "us" ? { streetCentroids: permissiveLookup } : {}),
			osmStreetTable: () => osmStreets,
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			placeCountry: "none",
		})

		expect(osmStrict.resolution_tier).toBe("intersection")

		expect(osmStrict.coordinate_source).toEqual({
			source: "openstreetmap:planet",
			release: "2026-10-26",
			source_snapshot_date: "2026-10-26",
		})

		expect(osmStrict.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(osmStrict.corroboration?.secondary?.source).toEqual({ source: "tiger:us", release: "2026" })
	})
})
