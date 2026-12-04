// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	GeocodeResultSchema,
	SourceCorroborationSchema,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import { writeLayerManifest, type LayerManifest } from "@mailwoman/core/layers"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type ResolveOpts,
	type Resolver,
	ScopeStrength,
} from "@mailwoman/core/resolver"
import { OSM_ATTRIBUTION, OSM_LICENSE } from "@mailwoman/osm/license"
import { osmDatabaseRoot } from "@mailwoman/osm/paths"
import {
	ADDRESS_POINT_H3_RESOLUTION,
	createSpineAddressPointTables,
	type SpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import { applyAddressPoint } from "@mailwoman/resolver/street/tier"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { geocodeAddress } from "#geocode/core"
import { openOSMRegionDatabases } from "#geocode/layers/osm"
import { SOURCE_ORDER } from "#geocode/options/source-order"
import {
	corroborationKey,
	createDualSourceAddressPointLookup,
	isCorroborationEnabled,
} from "#geocode/result/corroboration"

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
		expect(corroborationKey(48.8556, 2.3578, "ban:fr")).toBe("48.8556,2.3578,ban:fr")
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

	it("preserves MAILWOMAN_REFUSE_OBLIGATIONS=share-alike isolation while allowing register_only corroboration", async () => {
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
			using db = new DatabaseClient<SpineAddressPointDatabase>(root("address-points-fr-fr.db").toString())

			await createSpineAddressPointTables(db)
			await writeLayerManifest(db, manifest)
		}

		vi.stubEnv("MAILWOMAN_REFUSE_OBLIGATIONS", "share-alike")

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
