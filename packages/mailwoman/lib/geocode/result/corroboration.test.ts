// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	GeocodeResultSchema,
	isOpenStreetMapSource,
	SourceCorroborationSchema,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import { createLayerManifestTable, writeLayerManifest, type LayerManifest } from "@mailwoman/core/layers"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type InterpolatedPointHit,
	type InterpolationLookup,
	type LandmarkHit,
	type LandmarkLookup,
	type ResolveOpts,
	type Resolver,
	ScopeStrength,
	type StreetCentroidHit,
	type StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { OSM_ATTRIBUTION, OSM_LICENSE } from "@mailwoman/osm/license"
import { osmDatabaseRoot } from "@mailwoman/osm/paths"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import {
	ADDRESS_POINT_H3_RESOLUTION,
	type AddressLookupDatabase,
	createAddressScopedKeyTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { applyLandmark } from "@mailwoman/resolver/resolve/landmark"
import {
	applyAddressPoint,
	applyAddressPointStreetCentroid,
	applyInterpolation,
	applyStreetCentroid,
} from "@mailwoman/resolver/street/tier"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { geocodeAddress } from "#geocode/core"
import { openOSMRegionDatabases } from "#geocode/layers/osm"
import { SOURCE_ORDER } from "#geocode/options/source-order"
import { createDualSourceAddressPointLookup, isCorroborationEnabled } from "#geocode/result/corroboration"
import type { POIExecutorLookup } from "#poi/executor"

const REGISTER_HIT: AddressPointHit = {
	lat: 48.8556,
	lon: 2.3578,
	source: "ban:fr",
	release: "2026-09-01",
	localityNorm: "paris",
	postcode: "75004",
}

// ~11 meters north of REGISTER_HIT (well inside the 50 m agreement band).
const OSM_AGREEING_HIT: AddressPointHit = {
	lat: 48.8557,
	lon: 2.3578,
	source: "openstreetmap:fr",
	release: "2026-11-20",
	localityNorm: "paris",
	postcode: "75004",
}

// ~222 meters north of REGISTER_HIT (outside the 50 m agreement band).
const OSM_DISPUTED_HIT: AddressPointHit = {
	lat: 48.8576,
	lon: 2.3578,
	source: "openstreetmap:fr",
	release: "2026-11-20",
	localityNorm: "paris",
	postcode: "75004",
}

const QUERY = { street: "Rue de Rivoli", number: "10", postcode: "75004", bbox: null }

function fakeLookup(hit: AddressPointHit | null, onCall?: () => void): AddressPointLookup {
	return {
		find: () => {
			onCall?.()

			return hit
		},
	}
}

describe("isCorroborationEnabled", () => {
	it("stays off under default registers-first with corroborateSources=false", () => {
		expect(isCorroborationEnabled({ sourceOrder: SOURCE_ORDER.RegistersFirst, corroborateSources: false })).toBe(false)
	})

	it("turns on for registers-first with corroborateSources=true and for both osm-first orders", () => {
		expect(isCorroborationEnabled({ sourceOrder: SOURCE_ORDER.RegistersFirst, corroborateSources: true })).toBe(true)
		expect(isCorroborationEnabled({ sourceOrder: SOURCE_ORDER.OSMFirst, corroborateSources: false })).toBe(true)
		expect(isCorroborationEnabled({ sourceOrder: SOURCE_ORDER.OSMFirstStrict, corroborateSources: false })).toBe(true)
	})
})

describe("createDualSourceAddressPointLookup", () => {
	it("reports corroborated and keeps register coordinate under registers-first when both sources agree within 50 m", async () => {
		const callOrder: string[] = []
		const records: SourceCorroboration[] = []

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(REGISTER_HIT, () => callOrder.push("register")),
			osmLookup: fakeLookup(OSM_AGREEING_HIT, () => callOrder.push("osm")),
			sourceOrder: SOURCE_ORDER.RegistersFirst,
			onCorroboration: (r) => records.push(r),
		})

		const hit = await lookup.find(QUERY)

		expect(callOrder).toEqual(["register", "osm"])
		expect(hit).toEqual(REGISTER_HIT)
		expect(records).toHaveLength(1)

		const parsed = SourceCorroborationSchema.parse(records[0])

		expect(parsed.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(parsed.agreement_threshold_m).toBe(CORROBORATION_AGREEMENT_THRESHOLD_M)
		expect(parsed.distance_m).toBeGreaterThan(5)
		expect(parsed.distance_m).toBeLessThan(20)
		expect(parsed.primary.source).toEqual({ source: "ban:fr", release: "2026-09-01" })
		expect(parsed.secondary?.source).toEqual({ source: "openstreetmap:fr", release: "2026-11-20" })
	})

	it("reports disputed and keeps register coordinate under osm-first (designated precedence) when sources disagree beyond 50 m", async () => {
		const callOrder: string[] = []
		const records: SourceCorroboration[] = []

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(REGISTER_HIT, () => callOrder.push("register")),
			osmLookup: fakeLookup(OSM_DISPUTED_HIT, () => callOrder.push("osm")),
			sourceOrder: SOURCE_ORDER.OSMFirst,
			onCorroboration: (r) => records.push(r),
		})

		const hit = await lookup.find(QUERY)

		expect(callOrder).toEqual(["osm", "register"])
		expect(hit).toEqual(REGISTER_HIT)
		expect(records[0]?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(records[0]?.distance_m).toBeGreaterThan(200)
		expect(records[0]?.primary.source?.source).toBe("ban:fr")
		expect(records[0]?.secondary?.source?.source).toBe("openstreetmap:fr")
	})

	it("answers from OSM and records register as secondary under osm-first-strict when both hold the key", async () => {
		const records: SourceCorroboration[] = []

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(REGISTER_HIT),
			osmLookup: fakeLookup(OSM_DISPUTED_HIT),
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			onCorroboration: (r) => records.push(r),
		})

		const hit = await lookup.find(QUERY)

		expect(hit).toEqual(OSM_DISPUTED_HIT)
		expect(records[0]?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(records[0]?.primary.source?.source).toBe("openstreetmap:fr")
		expect(records[0]?.secondary?.source?.source).toBe("ban:fr")
	})

	it("reports register_only when OSM is absent or lacks the key", async () => {
		const records: SourceCorroboration[] = []

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(REGISTER_HIT),
			osmLookup: fakeLookup(null),
			sourceOrder: SOURCE_ORDER.OSMFirst,
			onCorroboration: (r) => records.push(r),
		})

		const hit = await lookup.find(QUERY)

		expect(hit).toEqual(REGISTER_HIT)

		expect(records[0]).toMatchObject({
			status: CORROBORATION_STATUS.RegisterOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			secondary: null,
		})

		expect(records[0]?.primary.source?.source).toBe("ban:fr")
	})

	it("reports observed_only when OSM answers and no register holds the key", async () => {
		const records: SourceCorroboration[] = []

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(null),
			osmLookup: fakeLookup(OSM_AGREEING_HIT),
			sourceOrder: SOURCE_ORDER.OSMFirst,
			onCorroboration: (r) => records.push(r),
		})

		const hit = await lookup.find(QUERY)

		expect(hit).toEqual(OSM_AGREEING_HIT)

		expect(records[0]).toMatchObject({
			status: CORROBORATION_STATUS.ObservedOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			secondary: null,
		})

		expect(records[0]?.primary.source?.source).toBe("openstreetmap:fr")
	})

	it("returns null and records nothing when neither source holds the key", async () => {
		const onCorroboration = vi.fn()

		const lookup = createDualSourceAddressPointLookup({
			registerLookup: fakeLookup(null),
			osmLookup: fakeLookup(null),
			sourceOrder: SOURCE_ORDER.OSMFirst,
			onCorroboration,
		})

		expect(await lookup.find(QUERY)).toBeNull()
		expect(onCorroboration).not.toHaveBeenCalled()
	})
})

function parisParsedTree(): AddressTree {
	const input = "10 Rue de Rivoli, 75004 Paris"

	return {
		raw: input,
		roots: [
			{
				tag: "street",
				value: "Rue de Rivoli",
				start: 3,
				end: 16,
				confidence: 1,
				children: [{ tag: "house_number", value: "10", start: 0, end: 2, confidence: 1, children: [] }],
			},
			{ tag: "postcode", value: "75004", start: 18, end: 23, confidence: 1, children: [] },
			{ tag: "locality", value: "Paris", start: 24, end: 29, confidence: 1, children: [] },
		],
	}
}

function stubParisResolver(): Resolver {
	return {
		artifactCoverage: null,
		async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
			const cloned = structuredClone(tree)
			const locality = cloned.roots.find((n) => n.tag === "locality")

			if (locality) {
				locality.lat = 48.8566
				locality.lon = 2.3522
				locality.metadata = { resolver_country: "FR", resolver_name: "Paris" }
			}

			if (opts?.addressPoints) {
				await applyAddressPoint(cloned.roots, opts.addressPoints)
			}

			return cloned
		},
	}
}

const STUB_CLASSIFIER = { parse: async () => parisParsedTree() }

describe("geocodeAddress end-to-end sourceOrder and corroboration", () => {
	it("incurs zero OSM reads and omits corroboration under default registers-first", async () => {
		const osmRead = vi.fn()

		const result = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			nationalDatabases: () => ({ addressPoints: fakeLookup(REGISTER_HIT) }),
			osmDatabases: () => {
				osmRead()

				return { addressPoints: fakeLookup(OSM_AGREEING_HIT) }
			},
		})

		expect(GeocodeResultSchema.parse(result).resolution_tier).toBe("address_point")
		expect(result.lat).toBe(REGISTER_HIT.lat)
		expect(result.coordinate_source?.source).toBe("ban:fr")
		expect(result.corroboration).toBeUndefined()
		expect(osmRead).not.toHaveBeenCalled()
	})

	it("attaches corroborated evidence under registers-first when corroborateSources is true", async () => {
		const result = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			corroborateSources: true,
			nationalDatabases: () => ({ addressPoints: fakeLookup(REGISTER_HIT) }),
			osmDatabases: () => ({ addressPoints: fakeLookup(OSM_AGREEING_HIT) }),
		})

		const parsed = GeocodeResultSchema.parse(result)

		expect(parsed.lat).toBe(REGISTER_HIT.lat)
		expect(parsed.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(parsed.corroboration?.primary.source?.source).toBe("ban:fr")
		expect(parsed.corroboration?.secondary?.source?.source).toBe("openstreetmap:fr")
		expect(parsed.corroboration?.distance_m).toBeLessThan(CORROBORATION_AGREEMENT_THRESHOLD_M)
	})

	it("keeps register coordinate on disputed ties under osm-first and fills register gaps from OSM", async () => {
		const disputed = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirst,
			nationalDatabases: () => ({ addressPoints: fakeLookup(REGISTER_HIT) }),
			osmDatabases: () => ({ addressPoints: fakeLookup(OSM_DISPUTED_HIT) }),
		})

		expect(disputed.lat).toBe(REGISTER_HIT.lat)
		expect(disputed.coordinate_source?.source).toBe("ban:fr")
		expect(disputed.corroboration?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(disputed.corroboration?.secondary?.source?.source).toBe("openstreetmap:fr")

		const gapFill = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirst,
			nationalDatabases: () => ({ addressPoints: fakeLookup(null) }),
			osmDatabases: () => ({ addressPoints: fakeLookup(OSM_AGREEING_HIT) }),
		})

		expect(gapFill.lat).toBe(OSM_AGREEING_HIT.lat)
		expect(gapFill.coordinate_source?.source).toBe("openstreetmap:fr")
		expect(gapFill.corroboration?.status).toBe(CORROBORATION_STATUS.ObservedOnly)
		expect(gapFill.corroboration?.secondary).toBeNull()
	})

	it("answers from OSM with register recorded as secondary under osm-first-strict", async () => {
		const result = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			nationalDatabases: () => ({ addressPoints: fakeLookup(REGISTER_HIT) }),
			osmDatabases: () => ({ addressPoints: fakeLookup(OSM_DISPUTED_HIT) }),
		})

		expect(result.lat).toBe(OSM_DISPUTED_HIT.lat)
		expect(result.coordinate_source?.source).toBe("openstreetmap:fr")
		expect(result.corroboration?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(result.corroboration?.primary.source?.source).toBe("openstreetmap:fr")
		expect(result.corroboration?.secondary?.source?.source).toBe("ban:fr")
	})

	it("preserves MAILWOMAN_DATA_POLICY=no-share-alike isolation while allowing register_only corroboration", async () => {
		await using directory = await temporaryDirectory("mw-corrob-refuse-")
		const root = osmDatabaseRoot(directory.path)

		await makeDirectories(root)

		const manifest: LayerManifest = {
			name: "osm-address-points-fr-fr",
			version: "fixture",
			schemaVersion: 1,
			tier: "build-local",
			license: OSM_LICENSE,
			attribution: OSM_ATTRIBUTION,
			source: "openstreetmap:fr",
			sourceVintage: "2026-12-01",
			buildCmd: "fixture",
			buildSHA: "fixture",
			freshnessPolicy: "sealed",
			spineKeys: { h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION } },
			createdAt: "2026-12-01T00:00:00.000Z",
			sourceRecords: null,
			sourceURL: "https://download.geofabrik.de/europe/france-latest.osm.pbf",
			sourceSHA256: "a".repeat(64),
		}

		{
			const frDir = root("address", "fr")

			await makeDirectories(frDir)

			using db = new DatabaseClient<AddressLookupDatabase>(frDir("lookup.db").toString())

			await createAddressScopedKeyTable(db, "key_postcode")
			await createLayerManifestTable(db)
			await writeLayerManifest(db, manifest)
		}

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")

		try {
			await expect(openOSMRegionDatabases(directory.path)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		} finally {
			vi.unstubAllEnvs()
		}

		const registerOnly = await geocodeAddress("10 Rue de Rivoli, 75004 Paris", {
			classifier: STUB_CLASSIFIER,
			parsedTree: parisParsedTree(),
			resolver: stubParisResolver(),
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller", strength: ScopeStrength.Hard },
			corroborateSources: true,
			nationalDatabases: () => ({ addressPoints: fakeLookup(REGISTER_HIT) }),
		})

		expect(registerOnly.corroboration?.status).toBe(CORROBORATION_STATUS.RegisterOnly)
		expect(registerOnly.corroboration?.secondary).toBeNull()
	})
})

describe("remaining four resolver tiers in sourceOrder (#3515)", () => {
	const PERMISSIVE_STREET: StreetCentroidHit = {
		lat: 51.512,
		lon: -0.123,
		uncertaintyM: 120,
		source: "os-open-roads:gb",
		release: "2026-11-07",
	}

	const OSM_STREET_AGREEING: StreetCentroidHit = {
		lat: 51.5121,
		lon: -0.123,
		uncertaintyM: 90,
		source: "openstreetmap:gb",
		release: "2026-12-04",
	}

	const OSM_STREET_DISPUTED: StreetCentroidHit = {
		lat: 51.514,
		lon: -0.123,
		uncertaintyM: 90,
		source: "openstreetmap:gb",
		release: "2026-12-04",
	}

	const TIGER_HIT: InterpolatedPointHit = {
		lat: 38.8977,
		lon: -77.0365,
		interpolated: true,
		method: "tiger_range",
		parityMatched: true,
		bracket: "both",
		uncertaintyM: 25,
		source: "tiger:us-dc",
		release: "2026-10-02",
	}

	const OSM_INTERP_HIT: InterpolatedPointHit = {
		lat: 38.8978,
		lon: -77.0365,
		interpolated: true,
		method: "osm_interpolation",
		parityMatched: true,
		bracket: "both",
		uncertaintyM: 12,
		source: "openstreetmap:us",
		release: "2026-12-04",
	}

	function fakeStreetLookup(hit: StreetCentroidHit | null, onCall?: () => void): StreetCentroidLookup {
		return {
			find: () => {
				onCall?.()

				return hit
			},
		}
	}

	function fakeInterpLookup(hit: InterpolatedPointHit | null, onCall?: () => void): InterpolationLookup {
		return {
			radiusCalibration: null,
			find: () => {
				onCall?.()

				return hit
			},
		}
	}

	function fakePOILookup(hits: ReturnType<POIExecutorLookup["search"]>, onCall?: () => void): POIExecutorLookup {
		return {
			search: () => {
				onCall?.()

				return hits
			},
		}
	}

	function streetOnlyTree(): AddressTree {
		const input = "High Street, London"

		return {
			raw: input,
			roots: [
				{ tag: "street", value: "High Street", start: 0, end: 11, confidence: 1, children: [] },
				{ tag: "locality", value: "London", start: 13, end: 19, confidence: 1, children: [] },
			],
		}
	}

	function stubStreetResolver(): Resolver {
		return {
			artifactCoverage: null,
			async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
				const cloned = structuredClone(tree)
				const locality = cloned.roots.find((n) => n.tag === "locality")

				if (locality) {
					locality.lat = 51.5074
					locality.lon = -0.1278
					locality.placeID = "wof:101750367"
					locality.metadata = { resolver_name: "London", resolver_country: "GB" }
				}

				if (opts?.streetCentroids) {
					applyStreetCentroid(cloned.roots, cloned.raw, opts.streetCentroids, opts.streetCountryHints ?? ["gb"])
				}

				if (opts?.fallbackStreetCentroids) {
					applyStreetCentroid(cloned.roots, cloned.raw, opts.fallbackStreetCentroids, opts.streetCountryHints ?? ["gb"])
				}

				return cloned
			},
		}
	}

	function stubUSInterpResolver(): Resolver {
		return {
			artifactCoverage: null,
			async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
				const cloned = structuredClone(tree)
				const locality = cloned.roots.find((n) => n.tag === "locality")

				if (locality) {
					locality.lat = 38.9072
					locality.lon = -77.0369
					locality.placeID = "wof:85931779"
					locality.metadata = { resolver_name: "Washington", resolver_country: "US" }
				}

				if (opts?.interpolation) {
					applyInterpolation(cloned.roots, opts.interpolation, opts.interpolationRadiusCalibration)
				}

				return cloned
			},
		}
	}

	function usInterpTree(): AddressTree {
		const input = "1600 Pennsylvania Ave NW, Washington, DC 20500"

		return {
			raw: input,
			roots: [
				{
					tag: "street",
					value: "Pennsylvania Ave NW",
					start: 5,
					end: 24,
					confidence: 1,
					children: [{ tag: "house_number", value: "1600", start: 0, end: 4, confidence: 1, children: [] }],
				},
				{ tag: "locality", value: "Washington", start: 26, end: 36, confidence: 1, children: [] },
				{ tag: "region", value: "DC", start: 38, end: 40, confidence: 1, children: [] },
				{ tag: "postcode", value: "20500", start: 41, end: 46, confidence: 1, children: [] },
			],
		}
	}

	it("street tier makes zero OSM reads under default registers-first and enforces designated vs strict precedence", async () => {
		const osmSpy = vi.fn()

		const defaultRes = await geocodeAddress("High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: streetOnlyTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			nationalDatabases: () => ({ streetCentroids: fakeStreetLookup(PERMISSIVE_STREET) }),
			osmStreetTable: () => fakeStreetLookup(OSM_STREET_AGREEING, osmSpy),
		})

		expect(defaultRes.resolution_tier).toBe("street")
		expect(defaultRes.lat).toBe(PERMISSIVE_STREET.lat)
		expect(defaultRes.coordinate_source?.source).toBe("os-open-roads:gb")
		expect(defaultRes.corroboration).toBeUndefined()
		expect(osmSpy).not.toHaveBeenCalled()

		const corroboratedRes = await geocodeAddress("High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: streetOnlyTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			corroborateSources: true,
			nationalDatabases: () => ({ streetCentroids: fakeStreetLookup(PERMISSIVE_STREET) }),
			osmStreetTable: () => fakeStreetLookup(OSM_STREET_AGREEING),
		})

		expect(corroboratedRes.lat).toBe(PERMISSIVE_STREET.lat)
		expect(corroboratedRes.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(isOpenStreetMapSource(corroboratedRes.corroboration?.secondary?.source?.source)).toBe(true)

		const osmFirstRes = await geocodeAddress("High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: streetOnlyTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirst,
			nationalDatabases: () => ({ streetCentroids: fakeStreetLookup(PERMISSIVE_STREET) }),
			osmStreetTable: () => fakeStreetLookup(OSM_STREET_DISPUTED),
		})

		expect(osmFirstRes.lat).toBe(PERMISSIVE_STREET.lat)
		expect(osmFirstRes.corroboration?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(osmFirstRes.corroboration?.primary.source?.source).toBe("os-open-roads:gb")
		expect(osmFirstRes.corroboration?.secondary?.source?.source).toBe("openstreetmap:gb")

		const strictRes = await geocodeAddress("High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: streetOnlyTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			nationalDatabases: () => ({ streetCentroids: fakeStreetLookup(PERMISSIVE_STREET) }),
			osmStreetTable: () => fakeStreetLookup(OSM_STREET_DISPUTED),
		})

		expect(strictRes.lat).toBe(OSM_STREET_DISPUTED.lat)
		expect(strictRes.coordinate_source?.source).toBe("openstreetmap:gb")
		expect(isOpenStreetMapSource(strictRes.coordinate_source?.source)).toBe(true)
		expect(strictRes.corroboration?.status).toBe(CORROBORATION_STATUS.Disputed)
		expect(strictRes.corroboration?.primary.source?.source).toBe("openstreetmap:gb")
		expect(strictRes.corroboration?.secondary?.source?.source).toBe("os-open-roads:gb")

		// Default registers-first falls back to OSM when the permissive street table misses.
		const fallbackRes = await geocodeAddress("High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: streetOnlyTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			nationalDatabases: () => ({ streetCentroids: fakeStreetLookup(null) }),
			osmStreetTable: () => fakeStreetLookup(OSM_STREET_AGREEING),
		})

		expect(fallbackRes.lat).toBe(OSM_STREET_AGREEING.lat)
		expect(fallbackRes.coordinate_source?.source).toBe("openstreetmap:gb")
	})

	it("interpolation tier places OSM addr:interpolation ahead of TIGER under osm-first and keeps zero extra reads on default", async () => {
		const osmSpy = vi.fn()

		const defaultRes = await geocodeAddress("1600 Pennsylvania Ave NW, Washington, DC 20500", {
			classifier: STUB_CLASSIFIER,
			parsedTree: usInterpTree(),
			resolver: stubUSInterpResolver(),
			placeCountry: "none",
			defaultCountry: { country: "US", source: "caller", strength: ScopeStrength.Hard },
			databases: () => ({ interpolation: fakeInterpLookup(TIGER_HIT) }),
			osmInterpolation: fakeInterpLookup(OSM_INTERP_HIT, osmSpy),
		})

		expect(defaultRes.resolution_tier).toBe("interpolated")
		expect(defaultRes.lat).toBe(TIGER_HIT.lat)
		expect(defaultRes.coordinate_source?.source).toBe("tiger:us-dc")
		expect(defaultRes.corroboration).toBeUndefined()
		expect(osmSpy).not.toHaveBeenCalled()

		const osmFirstRes = await geocodeAddress("1600 Pennsylvania Ave NW, Washington, DC 20500", {
			classifier: STUB_CLASSIFIER,
			parsedTree: usInterpTree(),
			resolver: stubUSInterpResolver(),
			placeCountry: "none",
			defaultCountry: { country: "US", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirst,
			databases: () => ({ interpolation: fakeInterpLookup(TIGER_HIT) }),
			osmInterpolation: fakeInterpLookup(OSM_INTERP_HIT),
		})

		expect(osmFirstRes.resolution_tier).toBe("interpolated")
		expect(osmFirstRes.lat).toBe(OSM_INTERP_HIT.lat)
		expect(osmFirstRes.coordinate_source?.source).toBe("openstreetmap:us")
		expect(isOpenStreetMapSource(osmFirstRes.coordinate_source?.source)).toBe(true)
		expect(osmFirstRes.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(osmFirstRes.corroboration?.primary.source?.source).toBe("openstreetmap:us")
		expect(osmFirstRes.corroboration?.secondary?.source?.source).toBe("tiger:us-dc")

		const fallbackRes = await geocodeAddress("1600 Pennsylvania Ave NW, Washington, DC 20500", {
			classifier: STUB_CLASSIFIER,
			parsedTree: usInterpTree(),
			resolver: stubUSInterpResolver(),
			placeCountry: "none",
			defaultCountry: { country: "US", source: "caller", strength: ScopeStrength.Hard },
			databases: () => ({ interpolation: fakeInterpLookup(null) }),
			osmInterpolation: fakeInterpLookup(OSM_INTERP_HIT),
		})

		expect(fallbackRes.lat).toBe(OSM_INTERP_HIT.lat)
		expect(fallbackRes.coordinate_source?.source).toBe("openstreetmap:us")
	})

	it("venue/POI tier respects sourceOrder, tags openstreetmap:<cc>, and attaches corroboration", async () => {
		const overtureHit = {
			id: "ov-1",
			name: "Tate Modern",
			categoryID: "museum",
			brandWikidata: null,
			gersID: null,
			latitude: 51.5076,
			longitude: -0.0994,
			country: "GB",
			confidence: 0.99,
			street: null,
			h3Cell: 0,
			distanceM: null,
		}

		const osmHit = {
			id: "osm-1",
			name: "Tate Modern",
			categoryID: "museum",
			brandWikidata: null,
			gersID: null,
			latitude: 51.5077,
			longitude: -0.0994,
			country: "GB",
			confidence: 0.95,
			street: null,
			h3Cell: 0,
			distanceM: null,
		}

		const venueTree = (): AddressTree => ({
			raw: "Tate Modern, London",
			roots: [
				{ tag: "venue", value: "Tate Modern", start: 0, end: 11, confidence: 1, children: [] },
				{ tag: "locality", value: "London", start: 13, end: 19, confidence: 1, children: [] },
			],
		})

		const osmSpy = vi.fn()

		const defaultRes = await geocodeAddress("Tate Modern, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: venueTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			poiLookup: fakePOILookup([overtureHit]),
			osmPOILookup: fakePOILookup([osmHit], osmSpy),
		})

		expect(defaultRes.resolution_tier).toBe("venue")
		expect(defaultRes.lat).toBe(overtureHit.latitude)
		expect(defaultRes.coordinate_source).toBeNull()
		expect(defaultRes.corroboration).toBeUndefined()
		expect(osmSpy).not.toHaveBeenCalled()

		const corroboratedRes = await geocodeAddress("Tate Modern, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: venueTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			corroborateSources: true,
			poiLookup: { ...fakePOILookup([overtureHit]), release: "2026-11-18" },
			osmPOILookup: { ...fakePOILookup([osmHit]), release: "2026-10-26" },
		})

		expect(corroboratedRes.lat).toBe(overtureHit.latitude)
		expect(corroboratedRes.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(corroboratedRes.corroboration?.primary.source).toEqual({ source: "overture:places", release: "2026-11-18" })

		expect(corroboratedRes.corroboration?.secondary?.source).toEqual({
			source: "openstreetmap:gb",
			release: "2026-10-26",
		})

		const osmFirstRes = await geocodeAddress("Tate Modern, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: venueTree(),
			resolver: stubStreetResolver(),
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirst,
			poiLookup: { ...fakePOILookup([overtureHit]), release: "2026-11-18" },
			osmPOILookup: { ...fakePOILookup([osmHit]), release: "2026-10-26" },
		})

		expect(osmFirstRes.resolution_tier).toBe("venue")
		expect(osmFirstRes.lat).toBe(osmHit.latitude)
		expect(osmFirstRes.coordinate_source).toEqual({ source: "openstreetmap:gb", release: "2026-10-26" })
		expect(isOpenStreetMapSource(osmFirstRes.coordinate_source?.source)).toBe(true)
		expect(osmFirstRes.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(osmFirstRes.corroboration?.primary.source).toEqual({ source: "openstreetmap:gb", release: "2026-10-26" })
		expect(osmFirstRes.corroboration?.secondary?.source).toEqual({ source: "overture:places", release: "2026-11-18" })
		expect(() => GeocodeResultSchema.parse(osmFirstRes)).not.toThrow()
	})

	it("place-name tier preserves concorded WOF IDs and propagates corroboration through geocodeAddress", async () => {
		const wofPlace = {
			id: 101_751_119,
			name: "Luxembourg",
			placetype: "locality",
			country: "LU",
			lat: 49.6116,
			lon: 6.1319,
			parent_id: 85_633_275,
			score: 5.1,
			prominence: 5.1,
			population: 125_000,
			referential: 5.1,
			encyclopedic: 0.9,
			importance: 0.9,
			exactMatch: true,
		}

		const osmPlaceHit: LandmarkHit = {
			qid: "osm:R407489",
			name: "Luxembourg",
			kind: "settlement",
			country: "LU",
			lat: 49.6117,
			lon: 6.1319,
			sitelinks: 0,
			primary: true,
			code: false,
			concordedWOFID: wofPlace.id,
			release: "2026-10-26",
		}

		const osmPlaces: LandmarkLookup = {
			release: "2026-10-26",
			find: () => [osmPlaceHit],
		}

		const placeResolver: Resolver = {
			artifactCoverage: null,
			async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
				const cloned = structuredClone(tree)

				if (opts?.osmPlaces) {
					await applyLandmark(cloned.roots, opts.writtenInput ?? cloned.raw, opts.osmPlaces, null, {
						backend: {
							findPlace: async () => [],
							place: (id: number) => (id === wofPlace.id ? wofPlace : null),
							ancestors: (id: number | string) =>
								Number(id) === wofPlace.id ? [{ id: 85_633_275, placetype: "country", name: "Luxembourg" }] : [],
						},
						order: opts.osmPlaceOrder ?? "registers-first",
						corroborate: opts.corroboratePlaces ?? false,
						includeAncestors: true,
					})
				}

				return cloned
			},
		}

		const tree: AddressTree = {
			raw: "Luxembourg",
			roots: [{ tag: "locality", value: "Luxembourg", start: 0, end: 10, confidence: 1, children: [] }],
		}

		const osmFirstRes = await geocodeAddress("Luxembourg", {
			classifier: STUB_CLASSIFIER,
			parsedTree: tree,
			resolver: placeResolver,
			placeCountry: "none",
			sourceOrder: SOURCE_ORDER.OSMFirst,
			osmPlaces,
		})

		expect(osmFirstRes.resolution_tier).toBe("admin")
		expect(osmFirstRes.lat).toBe(wofPlace.lat)
		expect(osmFirstRes.hierarchy[0]?.placeID).toBe(`wof:${wofPlace.id}`)
		expect(osmFirstRes.corroboration?.status).toBe(CORROBORATION_STATUS.Corroborated)
		expect(osmFirstRes.corroboration?.primary.source?.source).toBe("gazetteer:wof")

		expect(osmFirstRes.corroboration?.secondary?.source).toEqual({
			source: "openstreetmap:lu",
			release: "2026-10-26",
		})

		expect(() => GeocodeResultSchema.parse(osmFirstRes)).not.toThrow()

		const strictRes = await geocodeAddress("Luxembourg", {
			classifier: STUB_CLASSIFIER,
			parsedTree: tree,
			resolver: placeResolver,
			placeCountry: "none",
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			osmPlaces,
		})

		expect(strictRes.resolution_tier).toBe("admin")
		expect(strictRes.lat).toBe(osmPlaceHit.lat)
		expect(strictRes.hierarchy[0]?.placeID).toBe(`wof:${wofPlace.id}`)
		expect(strictRes.coordinate_source).toEqual({ source: "openstreetmap:lu", release: "2026-10-26" })
		expect(isOpenStreetMapSource(strictRes.coordinate_source?.source)).toBe(true)
		expect(strictRes.corroboration?.primary.source).toEqual({ source: "openstreetmap:lu", release: "2026-10-26" })
		expect(strictRes.corroboration?.secondary?.source?.source).toBe("gazetteer:wof")
		expect(() => GeocodeResultSchema.parse(strictRes)).not.toThrow()
	})

	it("prefers permissive address-point street centroids over secondary OSM streets, including after country rescope (#3777)", async () => {
		const nzRegisterStreet: StreetCentroidHit = {
			lat: -40.62013,
			lon: 175.28154,
			uncertaintyM: 250,
			source: "overture:nz/countrywide",
			release: "2026-11-18.0",
		}

		const osmStreet: StreetCentroidHit = {
			lat: -40.61581,
			lon: 175.28467,
			uncertaintyM: 600,
			source: "openstreetmap:planet",
			release: "2026-10-26",
		}

		const nzAddressPoints: AddressPointLookup = {
			find: () => null,
			findStreetCentroid: () => nzRegisterStreet,
		}

		const rescopingResolver: Resolver = {
			artifactCoverage: null,
			async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
				const cloned = structuredClone(tree)
				const locality = cloned.roots.find((n) => n.tag === "locality")

				if (locality) {
					locality.lat = -40.6217
					locality.lon = 175.2867
					locality.placeID = "wof:101914279"
					locality.metadata = { resolver_name: "Levin", resolver_country: "NZ" }
				}

				if (opts?.streetCentroids) {
					applyStreetCentroid(cloned.roots, cloned.raw, opts.streetCentroids, opts.streetCountryHints ?? [])
				}

				if (opts?.addressPoints) {
					await applyAddressPointStreetCentroid(cloned.roots, opts.addressPoints)
				}

				if (opts?.fallbackStreetCentroids) {
					applyStreetCentroid(cloned.roots, cloned.raw, opts.fallbackStreetCentroids, opts.streetCountryHints ?? [], {
						fromFallback: true,
					})
				}

				return cloned
			},
		}

		const tree: AddressTree = {
			raw: "Weraroa Road, Levin",
			roots: [
				{ tag: "street", value: "Weraroa Road", start: 0, end: 12, confidence: 1, children: [] },
				{ tag: "locality", value: "Levin", start: 14, end: 19, confidence: 1, children: [] },
			],
		}

		// Simulate a coarse placer guessing GB on pass 1 before Levin resolves to NZ on pass 2.
		const result = await geocodeAddress("Weraroa Road, Levin", {
			classifier: STUB_CLASSIFIER,
			parsedTree: tree,
			resolver: rescopingResolver,
			placeCountry: () => ({ country: "GB", confidence: 0.7 }),
			nationalDatabases: (cc) => (cc === "nz" ? { addressPoints: nzAddressPoints } : {}),
			osmStreetTable: () => fakeStreetLookup(osmStreet),
		})

		expect(result.resolution_tier).toBe("street")
		expect(result.lat).toBeCloseTo(nzRegisterStreet.lat, 5)
		expect(result.coordinate_source?.source).toBe("overture:nz/countrywide")
	})

	it("makes zero calls to every excluded OSM layer when excludeOSMSources is true (batch CRM isolation)", async () => {
		const osmAddressPointsSpy = vi.fn(() => null)
		const osmStreetsSpy = vi.fn(() => null)
		const osmInterpSpy = vi.fn(() => null)
		const osmPOISpy = vi.fn(() => [])
		const osmPlacesSpy = vi.fn(() => [])

		const seenResolveOpts: ResolveOpts[] = []

		const spyResolver: Resolver = {
			artifactCoverage: null,
			async resolveTree(tree: AddressTree, opts?: ResolveOpts): Promise<AddressTree> {
				if (opts) {
					seenResolveOpts.push(opts)
				}

				const cloned = structuredClone(tree)
				const locality = cloned.roots.find((n) => n.tag === "locality")

				if (locality) {
					locality.lat = 51.5074
					locality.lon = -0.1278
					locality.placeID = "wof:101750367"
					locality.metadata = { resolver_name: "London", resolver_country: "GB" }
				}

				if (opts?.addressPoints) {
					await opts.addressPoints.find({ street: "High Street", number: "10", postcode: null, bbox: null })
				}

				if (opts?.streetCentroids) {
					opts.streetCentroids("gb")?.find({ street: "High Street", places: [101_750_367] })
				}

				if (opts?.fallbackStreetCentroids) {
					opts.fallbackStreetCentroids("gb")?.find({ street: "High Street", places: [101_750_367] })
				}

				if (opts?.interpolation) {
					opts.interpolation.find({ street: "High Street", number: "10" })
				}

				if (opts?.osmPlaces) {
					await opts.osmPlaces.find("High Street")
				}

				return cloned
			},
		}

		const addressTree: AddressTree = {
			raw: "10 High Street, London",
			roots: [
				{
					tag: "street",
					value: "High Street",
					start: 3,
					end: 14,
					confidence: 1,
					children: [{ tag: "house_number", value: "10", start: 0, end: 2, confidence: 1, children: [] }],
				},
				{ tag: "locality", value: "London", start: 16, end: 22, confidence: 1, children: [] },
			],
		}

		const result = await geocodeAddress("10 High Street, London", {
			classifier: STUB_CLASSIFIER,
			parsedTree: addressTree,
			resolver: spyResolver,
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller", strength: ScopeStrength.Hard },
			sourceOrder: SOURCE_ORDER.OSMFirstStrict,
			corroborateSources: true,
			allowOSMStandardization: true,
			excludeOSMSources: true,
			nationalDatabases: () => ({}),
			osmDatabases: () => ({
				addressPoints: { find: osmAddressPointsSpy },
				streetCentroids: { find: osmStreetsSpy },
				interpolation: { radiusCalibration: null, find: osmInterpSpy },
			}),
			osmStreetTable: () => ({ find: osmStreetsSpy }),
			osmInterpolation: { radiusCalibration: null, find: osmInterpSpy },
			osmPOILookup: { search: osmPOISpy },
			osmPlaces: { find: osmPlacesSpy },
			isStreetGeneric: () => false,
		})

		expect(result.lat).toBe(51.5074)
		expect(result.coordinate_source).toBeNull()
		expect(result.corroboration).toBeUndefined()
		expect(osmAddressPointsSpy).not.toHaveBeenCalled()
		expect(osmStreetsSpy).not.toHaveBeenCalled()
		expect(osmInterpSpy).not.toHaveBeenCalled()
		expect(osmPOISpy).not.toHaveBeenCalled()
		expect(osmPlacesSpy).not.toHaveBeenCalled()
		expect(seenResolveOpts.every((opts) => opts.allowOSMStandardization !== true)).toBe(true)
	})
})
