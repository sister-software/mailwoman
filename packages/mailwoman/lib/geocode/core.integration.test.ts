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

	it("resolves standalone display-form DIGIPINs directly and preserves local suffixes beside plus codes", async () => {
		const resolver = createWOFResolver(
			fakeBackend([
				makePlace({
					id: 85_918_967,
					name: "Many Farms",
					placetype: "locality",
					lat: 36.350689,
					lon: -109.62659,
					country: "US",
				}),
				makePlace({
					id: 85_688_719,
					name: "AZ",
					placetype: "region",
					lat: 34.255149,
					lon: -111.62621,
					country: "US",
				}),
				makePlace({
					id: 85_922_355,
					name: "Mountain View",
					placetype: "locality",
					lat: 37.413921,
					lon: -122.085078,
					country: "US",
				}),
				makePlace({
					id: 85_688_637,
					name: "CA",
					placetype: "region",
					lat: 36.531544,
					lon: -119.586168,
					country: "US",
				}),
			])
		)

		const classifier = {
			parse: async (text: string): Promise<AddressTree> => {
				if (text === "89XJ+8MM House 2B, Many Farms, AZ") {
					return {
						raw: text,
						roots: [
							node({ tag: "postcode", value: "89XJ+8MM", start: 0, end: 8 }),
							node({ tag: "street", value: "House", start: 9, end: 14 }),
							node({ tag: "house_number", value: "2B", start: 15, end: 17 }),
							node({ tag: "locality", value: "Many Farms", start: 19, end: 29 }),
							node({ tag: "region", value: "AZ", start: 31, end: 33 }),
						],
					}
				}

				if (text === "7JVW52GR+2V Block A Unit 3") {
					return {
						raw: text,
						roots: [
							node({ tag: "venue", value: "7JVW", start: 0, end: 4 }),
							node({ tag: "street", value: "52GR+2V Block A", start: 4, end: 19 }),
							node({ tag: "unit", value: "Unit 3", start: 20, end: 26 }),
						],
					}
				}

				if (text === "849VCWC8+R9 Apt 4B, Mountain View, CA") {
					return {
						raw: text,
						roots: [
							node({ tag: "unit", value: "849VCWC8+R9 Apt 4B", start: 0, end: 18 }),
							node({ tag: "locality", value: "Mountain View", start: 20, end: 33 }),
							node({ tag: "region", value: "CA", start: 35, end: 37 }),
						],
					}
				}

				throw new Error(`unexpected parse input: ${text}`)
			},
		}

		const digipin = await geocodeAddress("39J-49L-L8T4", { classifier, resolver, placeCountry: "none" })

		expect(() => GeocodeResultSchema.parse(digipin)).not.toThrow()
		expect(digipin.resolution_tier).toBe("digipin")
		expect(digipin.epistemic_status).toBe("derived")
		expect(digipin.lat).toBeCloseTo(28.622788, 4)
		expect(digipin.lon).toBeCloseTo(77.213033, 4)
		expect(digipin.uncertainty_m).toBeGreaterThanOrEqual(2)
		expect(digipin.uncertainty_m).toBeLessThanOrEqual(4)

		const manyFarms = await geocodeAddress("89XJ+8MM House 2B, Many Farms, AZ", {
			classifier,
			resolver,
			placeCountry: "none",
		})

		expect(() => GeocodeResultSchema.parse(manyFarms)).not.toThrow()
		expect(manyFarms.resolution_tier).toBe("plus_code")
		expect(manyFarms.lat).toBeCloseTo(36.3483375, 5)
		expect(manyFarms.lon).toBeCloseTo(-109.618328125, 5)
		expect(manyFarms.house_number).toBe("2B")
		expect(manyFarms.components.house_number).toBe("2B")
		expect(manyFarms.street).toBe("House")
		expect(manyFarms.postcode).toBeNull()

		const tajBlock = await geocodeAddress("7JVW52GR+2V Block A Unit 3", {
			classifier,
			resolver,
			placeCountry: "none",
		})

		expect(() => GeocodeResultSchema.parse(tajBlock)).not.toThrow()
		expect(tajBlock.resolution_tier).toBe("plus_code")
		expect(tajBlock.lat).toBeCloseTo(27.1750625, 5)
		expect(tajBlock.lon).toBeCloseTo(78.0421875, 5)
		expect(tajBlock.venue).toBeNull()
		expect(tajBlock.components.venue).toBeUndefined()
		expect(tajBlock.street).toBe("Block A")
		expect(tajBlock.components.street).toBe("Block A")
		expect(tajBlock.unit).toBe("Unit 3")
		expect(tajBlock.components.unit).toBe("Unit 3")

		const mountainView = await geocodeAddress("849VCWC8+R9 Apt 4B, Mountain View, CA", {
			classifier,
			resolver,
			placeCountry: "none",
		})

		expect(() => GeocodeResultSchema.parse(mountainView)).not.toThrow()
		expect(mountainView.resolution_tier).toBe("plus_code")
		expect(mountainView.lat).toBeCloseTo(37.4220625, 5)
		expect(mountainView.lon).toBeCloseTo(-122.0840625, 5)
		expect(mountainView.unit).toBe("Apt 4B")
		expect(mountainView.components.unit).toBe("Apt 4B")
	})
})
