// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	CORROBORATION_STATUS,
	GeocodeResultSchema,
	isOpenStreetMapSource,
	SourceCorroborationSchema,
} from "@mailwoman/core/geocode"
import { createLayerManifestTable, LayerFreshnessPolicy, writeLayerManifest } from "@mailwoman/core/layers"
import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type ResolverBackend,
	type StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	crossingKeys,
	STREET_TABLE_DDL,
	type StreetTableDatabase,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { createWOFResolver } from "@mailwoman/resolver/resolve"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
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

	it("recovers omitted suffixes and directionals across Redmond, Wauwatosa, and Washington DC dev cases with ML disabled", async () => {
		const span = (raw: string, tag: AddressNode["tag"], value: string, children: AddressNode[] = []): AddressNode => {
			const start = Math.max(raw.toLowerCase().indexOf(value.toLowerCase()), 0)

			return node({
				tag,
				value,
				start,
				end: start + value.length,
				children,
			})
		}

		const buildTree = (
			raw: string,
			parts: {
				number: string
				prefix?: string
				street: string
				suffix?: string
				locality: string
				region: string
				postcode?: string
			}
		): AddressTree => ({
			raw,
			roots: [
				span(raw, "street", parts.street, [
					span(raw, "house_number", parts.number),
					...(parts.prefix ? [span(raw, "street_prefix", parts.prefix)] : []),
					...(parts.suffix ? [span(raw, "street_suffix", parts.suffix)] : []),
				]),
				span(raw, "locality", parts.locality),
				span(raw, "region", parts.region),
				...(parts.postcode ? [span(raw, "postcode", parts.postcode)] : []),
			],
		})

		const trees: Record<string, AddressTree> = {
			"15860 NE ONE MICROSOFT WAY\nREDMUND WA": buildTree("15860 NE ONE MICROSOFT WAY\nREDMUND WA", {
				number: "15860",
				prefix: "NE",
				street: "One Microsoft",
				suffix: "Way",
				locality: "Redmund",
				region: "WA",
			}),
			"15860 NE ONE MICROWSOFT WAY\nREDMUND WA": buildTree("15860 NE ONE MICROWSOFT WAY\nREDMUND WA", {
				number: "15860",
				prefix: "NE",
				street: "One Microwsoft",
				suffix: "Way",
				locality: "Redmund",
				region: "WA",
			}),
			"15860 NE ONE MICROSOFT\nREDMUND WA": buildTree("15860 NE ONE MICROSOFT\nREDMUND WA", {
				number: "15860",
				prefix: "NE",
				street: "One Microsoft",
				locality: "Redmund",
				region: "WA",
			}),
			"15860 NE ONE MICROWSOFT\nREDMUND WA": buildTree("15860 NE ONE MICROWSOFT\nREDMUND WA", {
				number: "15860",
				prefix: "NE",
				street: "One Microwsoft",
				locality: "Redmund",
				region: "WA",
			}),
			"15800 One Microsoft Way, Redmond, WA 98052": buildTree("15800 One Microsoft Way, Redmond, WA 98052", {
				number: "15800",
				street: "One Microsoft",
				suffix: "Way",
				locality: "Redmond",
				region: "WA",
				postcode: "98052",
			}),
			"6840 Blanchard, Wauwatosa, WI 53213": buildTree("6840 Blanchard, Wauwatosa, WI 53213", {
				number: "6840",
				street: "Blanchard",
				locality: "Wauwatosa",
				region: "WI",
				postcode: "53213",
			}),
			"1600 Pennsylvania Ave, Washington, DC 20500": buildTree("1600 Pennsylvania Ave, Washington, DC 20500", {
				number: "1600",
				street: "Pennsylvania",
				suffix: "Ave",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			}),
			"1600 Pennsylvania Ave, Washington, DC": buildTree("1600 Pennsylvania Ave, Washington, DC", {
				number: "1600",
				street: "Pennsylvania",
				suffix: "Ave",
				locality: "Washington",
				region: "DC",
			}),
		}

		const classifier = {
			parse: async (text: string): Promise<AddressTree> => {
				const matched = trees[text]

				if (!matched) throw new Error(`unexpected parse input: ${text}`)

				return structuredClone(matched)
			},
		}

		const makeRecord = (
			number: string,
			streetRaw: string,
			postcode: string,
			locality: string,
			subdivision: string,
			lat: number,
			lon: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKey(streetRaw)

			return {
				source: "usgov-nad",
				sourceRecordID: `nad-${subdivision}-${postcode}-${streetKey}-${number}`,
				country: "US",
				subdivision,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
				],
				adminCode: null,
				lat,
				lon,
				placement: "rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("geocode-stage2-recovery-")

		async function* rows() {
			yield makeRecord("15860", "NE One Microsoft Way", "98052", "Redmond", "US-WA", 47.640115, -122.128886)
			yield makeRecord("15800", "NE One Microsoft Way", "98052", "Redmond", "US-WA", 47.640861, -122.129668)
			yield makeRecord("6840", "Blanchard St", "53213", "Wauwatosa", "US-WI", 43.0512, -87.9978)
			yield makeRecord("1600", "Pennsylvania Ave NW", "20500", "Washington", "US-DC", 38.897676, -77.03653)
			yield makeRecord("1600", "Pennsylvania Ave SE", "20003", "Washington", "US-DC", 38.88012, -76.98221)
		}

		await buildAddressLayer({
			records: rows(),
			sources: new Map([["usgov-nad", { license: "CC0-1.0", authority: null }]]),
			manifest: {
				name: "addresses-us-dev",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using addressPoints = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const places: ResolvedPlace[] = [
			makePlace({
				id: 85_688_623,
				name: "WA",
				placetype: "region",
				lat: 47.4,
				lon: -120.5,
				country: "US",
			}),
			makePlace({
				id: 101_729_803,
				name: "Redmond",
				placetype: "locality",
				lat: 47.674,
				lon: -122.1215,
				country: "US",
			}),
			makePlace({
				id: 85_688_517,
				name: "WI",
				placetype: "region",
				lat: 44.5,
				lon: -89.5,
				country: "US",
			}),
			makePlace({
				id: 101_731_535,
				name: "Wauwatosa",
				placetype: "locality",
				lat: 43.0495,
				lon: -88.0076,
				country: "US",
			}),
			makePlace({
				id: 85_688_741,
				name: "DC",
				placetype: "region",
				lat: 38.9072,
				lon: -77.0369,
				country: "US",
			}),
			makePlace({
				id: 85_931_779,
				name: "Washington",
				placetype: "locality",
				lat: 38.9072,
				lon: -77.0369,
				country: "US",
			}),
		]

		const resolver = createWOFResolver({
			findPlace: async (query) => {
				const needle = query.text.trim().toLowerCase()
				const mapped = needle === "redmund" ? "redmond" : needle
				const types = query.placetype ? (Array.isArray(query.placetype) ? query.placetype : [query.placetype]) : null

				return places.filter(
					(place) =>
						place.name.toLowerCase() === mapped &&
						(!types || types.includes(place.placetype)) &&
						(!query.country || place.country?.toUpperCase() === query.country.toUpperCase())
				)
			},
		})

		const run = (input: string) =>
			geocodeAddress(input, {
				classifier,
				resolver,
				databases: () => ({ addressPoints }),
				placeCountry: "none",
			})

		// All four Redmond newline dev cases with ML disabled.
		const redmondExact = GeocodeResultSchema.parse(await run("15860 NE ONE MICROSOFT WAY\nREDMUND WA"))

		expect(redmondExact.resolution_tier).toBe("address_point")
		expect(redmondExact.lat).toBeCloseTo(47.640115, 5)
		expect(redmondExact.standardized).toBeUndefined()

		expect(redmondExact.matched_key).toMatchObject({
			matchedStreet: "northeast one microsoft way",
			streetMatch: "written",
		})

		// Verify canonical record, USPS Pub 28 formatting, and corrections diff on all 4 Redmond cases.
		// Cases with explicit thoroughfare class (`WAY`) stay automatic FIX.
		// Cases omitting `WAY` emit non-mutating CONFIRM with the register expansion in `suggestions[]`.
		const redmondStandardizedCases = [
			{
				input: "15860 NE ONE MICROSOFT WAY\nREDMUND WA",
				expectedAction: "FIX" as const,
				expectedStreetMatch: "written",
				expectedWrittenStreet: "NE ONE MICROSOFT WAY",
				expectedStreetCorrection: null,
			},
			{
				input: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
				expectedAction: "FIX" as const,
				expectedStreetMatch: "fuzzy-edit1",
				expectedWrittenStreet: "NE ONE MICROWSOFT WAY",
				expectedStreetCorrection: {
					field: "street",
					from: "NE One Microwsoft Way",
					to: "NE ONE MICROSOFT WAY",
					kind: "semantic",
					reason: "street_fuzzy_edit1",
				},
			},
			{
				input: "15860 NE ONE MICROSOFT\nREDMUND WA",
				expectedAction: "CONFIRM" as const,
				expectedStreetMatch: "bare-core",
				expectedWrittenStreet: "NE ONE MICROSOFT",
				expectedStreetCorrection: null,
			},
			{
				input: "15860 NE ONE MICROWSOFT\nREDMUND WA",
				expectedAction: "CONFIRM" as const,
				expectedStreetMatch: "fuzzy-edit1",
				expectedWrittenStreet: "NE ONE MICROWSOFT",
				expectedStreetCorrection: null,
			},
		] as const

		for (const redmondCase of redmondStandardizedCases) {
			const geocoded = GeocodeResultSchema.parse(
				await geocodeAddress(redmondCase.input, {
					classifier,
					resolver,
					databases: () => ({ addressPoints }),
					placeCountry: "none",
					includeStandardized: true,
					postalStandard: "usps-pub28",
				})
			)

			// 1. Top-level parsed fields remain verbatim.
			expect(geocoded.locality).toBe("Redmund")
			expect(geocoded.postcode).toBeNull()
			expect(geocoded.resolution_tier).toBe("address_point")
			expect(geocoded.matched_key?.streetMatch).toBe(redmondCase.expectedStreetMatch)

			const std = geocoded.standardized!

			// 2. Canonical matched record assertions (separate from formatting and diff).
			expect(std.action, redmondCase.input).toBe(redmondCase.expectedAction)
			expect(std.basis).toBe("address_point")
			expect(std.source_text_disagreement).toBe(false)

			expect(std.record_source).toMatchObject({
				source: "usgov-nad",
				license: "CC0-1.0",
				obligations: [],
				source_record_id: "nad-US-WA-98052-northeast one microsoft way-15860",
			})

			expect(std.standard).toBe("usps-pub28")

			if (redmondCase.expectedAction === "CONFIRM") {
				// Omitted thoroughfare class keeps the caller's written street and locality intact
				// and places the full canonical register expansion in `suggestions[]`.
				expect(std.components.street).toBe(redmondCase.expectedWrittenStreet)
				expect(std.components.locality).toBe("REDMUND")
				expect(std.components.postcode).toBeUndefined()
				expect(std.corrections).toEqual([])
				expect(std.suggestions?.[0]?.formatted).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")

				expect(std.suggestions?.[0]?.components).toMatchObject({
					house_number: "15860",
					street: "NE ONE MICROSOFT WAY",
					locality: "REDMOND",
					region: "WA",
					postcode: "98052",
				})

				continue
			}

			// 3. Formatted USPS Pub 28 envelope assertions (separate from record and diff).
			expect(std.formatted).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")
			expect(std.lines).toEqual(["15860 NE ONE MICROSOFT WAY", "REDMOND WA  98052"])
			expect(std.single_line).toBe("15860 NE ONE MICROSOFT WAY REDMOND WA  98052")

			expect(std.components).toMatchObject({
				house_number: "15860",
				street: "NE ONE MICROSOFT WAY",
				locality: "REDMOND",
				region: "WA",
				postcode: "98052",
			})

			// 4. Per-field corrections[] diff assertions (separate from record and formatted output).
			const expectedCorrections = [
				...(redmondCase.expectedStreetCorrection ? [redmondCase.expectedStreetCorrection] : []),
				{
					field: "locality",
					from: "Redmund",
					to: "REDMOND",
					kind: "semantic",
					reason: "register_locality_correction",
				},
				{
					field: "postcode",
					from: null,
					to: "98052",
					kind: "enrichment",
					reason: "register_postcode_enrichment",
				},
			]

			expect(std.corrections).toHaveLength(expectedCorrections.length)

			for (const expectedDiff of expectedCorrections) {
				expect(std.corrections).toContainEqual(
					expect.objectContaining({
						...expectedDiff,
						source: "usgov-nad",
						license: "CC0-1.0",
						obligations: [],
					})
				)
			}

			expect(std.field_provenance.locality).toBe("corrected")
			expect(std.field_provenance.postcode).toBe("enriched")
			expect(std.field_provenance.house_number).toBe("verified")
			expect(std.field_provenance.street).toBe(redmondCase.expectedStreetCorrection ? "corrected" : "verified")
		}

		// Explicit-thoroughfare Redmond `address_point` FIX cases stay `FIX` even with
		// an abstaining WOF ranker, while omitted-thoroughfare cases stay non-mutating
		// `CONFIRM` with the register expansion in `suggestions[]`.
		const abstainingWOFArtifact: LearnedCandidateRankerArtifact = {
			version: LEARNED_RANKER_ARTIFACT_VERSION,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: -3 }, hi: { leaf: 4 } }],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
			provenance: {
				trainedAt: "2026-12-22T00:00:00.000Z",
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
				trainQueryCount: 10,
				trainRowCount: 30,
				calibrationQueryCount: 10,
				retrieverVersion: null,
				quantizationMode: "none",
				zeroODbLAttested: true,
				excludedSources: ["openstreetmap"],
				calibrationECE: 0.01,
				calibrationBrier: 0.01,
				lockedPrecisionAtFixThreshold: 0.99,
				targetFixPrecision: 0.98,
			},
		}

		for (const redmondCase of redmondStandardizedCases) {
			const learnedGeocoded = GeocodeResultSchema.parse(
				await geocodeAddress(redmondCase.input, {
					classifier,
					resolver,
					databases: () => ({ addressPoints }),
					placeCountry: "none",
					includeStandardized: true,
					postalStandard: "usps-pub28",
					learnedRanker: true,
					learnedRankerArtifact: abstainingWOFArtifact,
				})
			)

			expect(learnedGeocoded.resolution_tier, redmondCase.input).toBe("address_point")
			expect(learnedGeocoded.standardized?.action, redmondCase.input).toBe(redmondCase.expectedAction)

			if (redmondCase.expectedAction === "FIX") {
				expect(learnedGeocoded.standardized?.formatted, redmondCase.input).toBe(
					"15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052"
				)
			} else {
				expect(learnedGeocoded.standardized?.components.street, redmondCase.input).toBe(
					redmondCase.expectedWrittenStreet
				)

				expect(
					learnedGeocoded.standardized?.suggestions?.some(
						(entry) => entry.formatted === "15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052"
					),
					redmondCase.input
				).toBe(true)
			}
		}

		const redmondTypo = GeocodeResultSchema.parse(await run("15860 NE ONE MICROWSOFT WAY\nREDMUND WA"))

		expect(redmondTypo.resolution_tier).toBe("address_point")
		expect(redmondTypo.lat).toBeCloseTo(47.640115, 5)

		expect(redmondTypo.matched_key).toMatchObject({
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1",
		})

		expect(redmondTypo.unfollowed_components).toEqual([
			{ tag: "street", value: "NE One Microwsoft Way", reason: "street_fuzzy_edit1" },
		])

		const redmondOmittedSuffix = GeocodeResultSchema.parse(await run("15860 NE ONE MICROSOFT\nREDMUND WA"))

		expect(redmondOmittedSuffix.resolution_tier).toBe("address_point")
		expect(redmondOmittedSuffix.lat).toBeCloseTo(47.640115, 5)

		expect(redmondOmittedSuffix.matched_key).toMatchObject({
			matchedStreet: "northeast one microsoft way",
			streetMatch: "bare-core",
		})

		expect(redmondOmittedSuffix.unfollowed_components).toEqual([
			{ tag: "street", value: "NE One Microsoft", reason: "street_bare_core" },
		])

		const redmondTypoOmittedSuffix = GeocodeResultSchema.parse(await run("15860 NE ONE MICROWSOFT\nREDMUND WA"))

		expect(redmondTypoOmittedSuffix.resolution_tier).toBe("address_point")
		expect(redmondTypoOmittedSuffix.lat).toBeCloseTo(47.640115, 5)

		expect(redmondTypoOmittedSuffix.matched_key).toMatchObject({
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1",
		})

		// Omitted directional with postcode confirmation.
		const redmondOmittedDir = GeocodeResultSchema.parse(await run("15800 One Microsoft Way, Redmond, WA 98052"))

		expect(redmondOmittedDir.resolution_tier).toBe("address_point")
		expect(redmondOmittedDir.lat).toBeCloseTo(47.640861, 5)

		expect(redmondOmittedDir.matched_key).toMatchObject({
			matchedStreet: "northeast one microsoft way",
			streetMatch: "directional-relaxed",
		})

		expect(redmondOmittedDir.unfollowed_components).toEqual([
			{ tag: "street", value: "One Microsoft Way", reason: "street_directional_relaxed" },
		])

		// Omitted suffix in Wauwatosa postcode scope.
		const wauwatosa = GeocodeResultSchema.parse(await run("6840 Blanchard, Wauwatosa, WI 53213"))

		expect(wauwatosa.resolution_tier).toBe("address_point")
		expect(wauwatosa.lat).toBeCloseTo(43.0512, 4)

		expect(wauwatosa.matched_key).toMatchObject({
			matchedStreet: "blanchard street",
			streetMatch: "bare-core",
		})

		expect(wauwatosa.unfollowed_components).toEqual([{ tag: "street", value: "Blanchard", reason: "street_bare_core" }])

		// DC with postcode recovers NW uniquely.
		// DC without postcode abstains from address_point.
		const dcWithPostcode = GeocodeResultSchema.parse(await run("1600 Pennsylvania Ave, Washington, DC 20500"))

		expect(dcWithPostcode.resolution_tier).toBe("address_point")
		expect(dcWithPostcode.lat).toBeCloseTo(38.897676, 5)

		expect(dcWithPostcode.matched_key).toMatchObject({
			matchedStreet: "pennsylvania avenue northwest",
			streetMatch: "directional-relaxed",
		})

		const dcWithoutPostcode = GeocodeResultSchema.parse(await run("1600 Pennsylvania Ave, Washington, DC"))

		expect(dcWithoutPostcode.resolution_tier).toBe("admin")
		expect(dcWithoutPostcode.matched_key).toBeUndefined()
	})

	it("recovers wrong postcodes, corroborated one-edit postcodes, and bounded adjacent suburbs with explicit unfollowed provenance", async () => {
		const span = (raw: string, tag: AddressNode["tag"], value: string, children: AddressNode[] = []): AddressNode => {
			const start = Math.max(raw.toLowerCase().indexOf(value.toLowerCase()), 0)

			return node({
				tag,
				value,
				start,
				end: start + value.length,
				children,
			})
		}

		const buildTree = (
			raw: string,
			parts: {
				number?: string
				street: string
				locality?: string
				region: string
				postcode?: string
			}
		): AddressTree => ({
			raw,
			roots: [
				span(raw, "street", parts.street, parts.number ? [span(raw, "house_number", parts.number)] : []),
				...(parts.locality ? [span(raw, "locality", parts.locality)] : []),
				span(raw, "region", parts.region),
				...(parts.postcode ? [span(raw, "postcode", parts.postcode)] : []),
			],
		})

		const trees: Record<string, AddressTree> = {
			"6840 Blanchard St, Wauwatosa, WI 53299": buildTree("6840 Blanchard St, Wauwatosa, WI 53299", {
				number: "6840",
				street: "Blanchard St",
				locality: "Wauwatosa",
				region: "WI",
				postcode: "53299",
			}),
			"Blanchard St, Wauwatosa, WI 53299": buildTree("Blanchard St, Wauwatosa, WI 53299", {
				street: "Blanchard St",
				locality: "Wauwatosa",
				region: "WI",
				postcode: "53299",
			}),
			"6840 Blanchard St, WI 53231": buildTree("6840 Blanchard St, WI 53231", {
				number: "6840",
				street: "Blanchard St",
				region: "WI",
				postcode: "53231",
			}),
			"15800 NE One Microsoft Way, WA 98O52": buildTree("15800 NE One Microsoft Way, WA 98O52", {
				number: "15800",
				street: "NE One Microsoft Way",
				region: "WA",
				postcode: "98O52",
			}),
			"100 Oak St, WI 53219": buildTree("100 Oak St, WI 53219", {
				number: "100",
				street: "Oak St",
				region: "WI",
				postcode: "53219",
			}),
			"15800 NE One Microsoft Way, Bellevue, WA": buildTree("15800 NE One Microsoft Way, Bellevue, WA", {
				number: "15800",
				street: "NE One Microsoft Way",
				locality: "Bellevue",
				region: "WA",
			}),
			"100 Main St, Bellevue, WA": buildTree("100 Main St, Bellevue, WA", {
				number: "100",
				street: "Main St",
				locality: "Bellevue",
				region: "WA",
			}),
			"999 Far Rd, Bellevue, WA": buildTree("999 Far Rd, Bellevue, WA", {
				number: "999",
				street: "Far Rd",
				locality: "Bellevue",
				region: "WA",
			}),
		}

		const classifier = {
			parse: async (text: string): Promise<AddressTree> => {
				const matched = trees[text]

				if (!matched) throw new Error(`unexpected test input: ${text}`)

				return structuredClone(matched)
			},
		}

		const makeRecord = (
			number: string,
			streetRaw: string,
			postcode: string,
			locality: string,
			subregion: string,
			subdivision: string,
			lat: number,
			lon: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKey(streetRaw)

			return {
				source: "usgov-nad",
				sourceRecordID: `${subdivision}-${postcode}-${locality}-${number}-${streetRaw}`,
				country: "US",
				subdivision,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
					{
						level: "subregion",
						form: AddressNameForm.Written,
						value: subregion,
						key: normalizeLocalityForKey(subregion),
					},
				],
				adminCode: null,
				lat,
				lon,
				placement: "Structure - Rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("geocode-stage4a-recovery-")

		async function* rows() {
			yield makeRecord("6840", "Blanchard St", "53213", "Wauwatosa", "Milwaukee", "US-WI", 43.0512, -87.9978)
			yield makeRecord("6844", "Blanchard St", "53213", "Wauwatosa", "Milwaukee", "US-WI", 43.0518, -87.9975)
			yield makeRecord("100", "Oak St", "53213", "Wauwatosa", "Milwaukee", "US-WI", 43.05, -88)
			yield makeRecord("100", "Oak St", "53214", "West Allis", "Milwaukee", "US-WI", 43.01, -88.01)
			yield makeRecord("15800", "NE One Microsoft Way", "98052", "Redmond", "King", "US-WA", 47.640861, -122.129668)
			yield makeRecord("100", "Main St", "98052", "Redmond", "King", "US-WA", 47.674, -122.121)
			yield makeRecord("100", "Main St", "98033", "Kirkland", "King", "US-WA", 47.676, -122.206)
			yield makeRecord("999", "Far Rd", "98072", "Woodinville", "King", "US-WA", 47.765, -122.15)
		}

		await buildAddressLayer({
			records: rows(),
			sources: new Map([["usgov-nad", { license: "CC0-1.0", authority: null }]]),
			manifest: {
				name: "addresses-us-stage4a",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using addressPoints = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const bellevueBox = { minLat: 47.535, maxLat: 47.661, minLon: -122.223, maxLon: -122.079 }
		const wauwatosaBox = { minLat: 43.03, maxLat: 43.1, minLon: -88.07, maxLon: -87.98 }

		const places: ResolvedPlace[] = [
			makePlace({ id: 85_688_623, name: "WA", placetype: "region", lat: 47.4, lon: -120.5, country: "US" }),
			makePlace({
				id: 101_730_457,
				name: "Bellevue",
				placetype: "locality",
				lat: 47.6098,
				lon: -122.1707,
				bbox: bellevueBox,
				country: "US",
			}),
			makePlace({ id: 85_688_517, name: "WI", placetype: "region", lat: 44.5, lon: -89.5, country: "US" }),
			makePlace({
				id: 101_733_089,
				name: "Wauwatosa",
				placetype: "locality",
				lat: 43.0495,
				lon: -88.0076,
				bbox: wauwatosaBox,
				country: "US",
			}),
			// Wrong ZIP `53299` resolves ~110 km away to trigger `applyPostcodeConsistency` move + revert.
			makePlace({ id: 99_953_299, name: "53299", placetype: "postalcode", lat: 43.0731, lon: -89.4012, country: "US" }),
		]

		const ancestorsByID: Record<number, Array<{ id: number; placetype: string; name: string }>> = {
			101_730_457: [
				{ id: 102_086_191, placetype: "county", name: "King" },
				{ id: 85_688_623, placetype: "region", name: "Washington" },
			],
			101_733_089: [
				{ id: 102_081_837, placetype: "county", name: "Milwaukee" },
				{ id: 85_688_517, placetype: "region", name: "Wisconsin" },
			],
		}

		const resolver = createWOFResolver({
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
			ancestors: (id) => ancestorsByID[Number(id)] ?? [],
		})

		const run = (input: string) =>
			geocodeAddress(input, {
				classifier,
				resolver,
				databases: () => ({ addressPoints }),
				placeCountry: "none",
			})

		// Wrong ZIP `53299` moves locality ~110 km, then reverts when rooftop confirms at Wauwatosa (`53213`).
		const wrongZipRooftop = GeocodeResultSchema.parse(await run("6840 Blanchard St, Wauwatosa, WI 53299"))

		expect(wrongZipRooftop.resolution_tier).toBe("address_point")
		expect(wrongZipRooftop.lat).toBeCloseTo(43.0512, 4)
		expect(wrongZipRooftop.rooftop?.postcode).toBe("53213")

		expect(wrongZipRooftop.unfollowed_components).toEqual([
			expect.objectContaining({ tag: "postcode", value: "53299", reason: "postcode_unfollowed" }),
		])

		// Street-only wrong ZIP falls back to street_locality and marks postcode unfollowed.
		const wrongZipStreet = GeocodeResultSchema.parse(await run("Blanchard St, Wauwatosa, WI 53299"))

		expect(wrongZipStreet.resolution_tier).toBe("street")
		expect(wrongZipStreet.lat).toBeCloseTo(43.0515, 3)

		expect(wrongZipStreet.unfollowed_components).toEqual([
			expect.objectContaining({ tag: "postcode", value: "53299", reason: "postcode_unfollowed" }),
		])

		// Corroborated one-edit postcode recovery (`53231` -> `53213` and `98O52` -> `98052`).
		const transposedZip = GeocodeResultSchema.parse(await run("6840 Blanchard St, WI 53231"))

		expect(transposedZip.resolution_tier).toBe("address_point")
		expect(transposedZip.rooftop?.postcode).toBe("53213")

		expect(transposedZip.unfollowed_components).toEqual([
			{ tag: "postcode", value: "53231", reason: "postcode_edit1_recovered" },
		])

		const ocrZip = GeocodeResultSchema.parse(await run("15800 NE One Microsoft Way, WA 98O52"))

		expect(ocrZip.resolution_tier).toBe("address_point")
		expect(ocrZip.rooftop?.postcode).toBe("98052")

		expect(ocrZip.unfollowed_components).toEqual([
			{ tag: "postcode", value: "98O52", reason: "postcode_edit1_recovered" },
		])

		// Ambiguous one-edit postcode (`100 Oak St` in both `53213` and `53214`) abstains.
		const ambiguousZip = GeocodeResultSchema.parse(await run("100 Oak St, WI 53219"))

		expect(ambiguousZip.resolution_tier).toBe("admin")

		// Adjacent-suburb recovery: Bellevue -> Redmond via King County fallback, `locality` in `unfollowed`.
		const neighborSuburb = GeocodeResultSchema.parse(await run("15800 NE One Microsoft Way, Bellevue, WA"))

		expect(neighborSuburb.resolution_tier).toBe("address_point")
		expect(neighborSuburb.lat).toBeCloseTo(47.640861, 5)
		expect(neighborSuburb.rooftop?.localityNorm).toBe("redmond")
		expect(neighborSuburb.rooftop?.postcode).toBe("98052")

		expect(neighborSuburb.unfollowed_components).toEqual([
			{ tag: "locality", value: "Bellevue", reason: "locality_neighbor_suburb", distance_km: 0 },
		])

		// Multi-suburb collision (`100 Main St` in both Redmond and Kirkland) abstains to admin.
		const suburbCollision = GeocodeResultSchema.parse(await run("100 Main St, Bellevue, WA"))

		expect(suburbCollision.resolution_tier).toBe("admin")

		// Beyond locked 10 km radius (`999 Far Rd` at ~11.5 km outside Bellevue extent) abstains to admin.
		const beyondRadius = GeocodeResultSchema.parse(await run("999 Far Rd, Bellevue, WA"))

		expect(beyondRadius.resolution_tier).toBe("admin")
	})
})
