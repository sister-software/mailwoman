// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GeocodeResultSchema } from "@mailwoman/core/geocode"
import { createRequestContext } from "@mailwoman/core/pipeline"
import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type Resolver,
	type ResolveOpts,
	RESOLVE_SWITCH_DEFAULTS,
} from "@mailwoman/core/resolver"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { createWOFResolver } from "@mailwoman/resolver"
import { AbortKind, AbortReason } from "@mailwoman/sdk/async/abort"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it, vi } from "vitest"

import {
	decoderSettingOptions,
	GEOCODE_SWITCH_DEFAULTS,
	geocodeAddress,
	geocodeSwitches,
	type GeocodeClassifier,
	type GeocodeDeps,
	parseForGeocode,
	extractGeocodeResult,
	recognizeBarePostcode,
} from "#geocode"
import type { GeocodeStageRecord } from "#geocode/stages"

function node(partial: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
	return { start: 0, end: 0, confidence: 1, children: [], ...partial }
}

describe("ExtractGeocodeResult — resolved-place surfacing", () => {
	const resolvedParis = (): AddressTree => ({
		raw: "55 rue du faubourg saint-honoré 75008 paris",
		roots: [
			node({
				tag: "locality",
				value: "paris",
				lat: 48.8566,
				lon: 2.3522,
				placeID: "wof:1159322569",
				metadata: { resolver_name: "Paris", resolver_country: "FR" },
			}),
		],
	})

	it("surfaces the resolved gazetteer name on each hierarchy entry (not the parsed span)", () => {
		const r = extractGeocodeResult("55 rue du faubourg saint-honoré 75008 paris", resolvedParis())
		expect(r.hierarchy[0]?.name).toBe("Paris")
		expect(r.hierarchy[0]?.value).toBe("paris")
	})

	it("surfaces the resolved ISO-3166 alpha-2 country code", () => {
		expect(extractGeocodeResult("…", resolvedParis()).countryCode).toBe("FR")
	})

	it("countryCode is null when no node carries a resolved country", () => {
		const tree: AddressTree = {
			raw: "berlin",
			roots: [node({ tag: "locality", value: "Berlin", lat: 52.5, lon: 13.4, placeID: "wof:101909779" })],
		}

		expect(extractGeocodeResult("berlin", tree).countryCode).toBeNull()
	})

	it("hierarchy entry name falls back to the parsed value when unresolved-named", () => {
		const tree: AddressTree = {
			raw: "berlin",
			roots: [node({ tag: "locality", value: "Berlin", lat: 52.5, lon: 13.4, placeID: "wof:101909779" })],
		}

		expect(extractGeocodeResult("berlin", tree).hierarchy[0]?.name).toBe("Berlin")
	})
})

describe("ExtractGeocodeResult — a component the answer did not follow", () => {
	const refused = (): AddressTree => ({
		raw: "Nawāda, 744301",
		roots: [
			node({
				tag: "locality",
				value: "Nawāda",
				lat: 24.88,
				lon: 85.53,
				placeID: "wof:1",
				metadata: { resolver_name: "Nawada", postcode_city_mismatch: true, postcode_move_refused_km: 1914.2 },
			}),
			node({ tag: "postcode", value: "744301", start: 8, end: 14 }),
		],
	})

	it("reports the refused postcode with the distance following it would have moved the answer", () => {
		const r = extractGeocodeResult("Nawāda, 744301", refused())

		expect(r.unfollowed_components).toEqual([
			{ tag: "postcode", value: "744301", reason: "postcode_move_refused", distance_km: 1914.2 },
		])

		expect(r.components.postcode).toBe("744301")
		expect(r.dropped_components).toBeNull()
	})

	it("ignores a postcode refusal stamped on an out-of-lineage dropped dependent_locality", () => {
		const tree: AddressTree = {
			raw: "Indra Nagar, Byatarayanapura, Bengaluru, 560092",
			roots: [
				node({
					tag: "locality",
					value: "Bengaluru",
					lat: 12.970541,
					lon: 77.604785,
					placeID: "wof:102030819",
					metadata: { resolver_name: "Bangalore", ancestors: [{ id: 85_672_165 }] },
				}),
				node({
					tag: "dependent_locality",
					value: "Byatarayanapura",
					lat: 13.066587,
					lon: 77.594952,
					placeID: "wof:85927611",
					metadata: {
						resolver_name: "Byatarayanapura",
						contained_by_parent: true,
						ancestors: [{ id: 102_030_819 }, { id: 85_672_165 }],
					},
				}),
				node({
					tag: "dependent_locality",
					value: "Indra Nagar",
					lat: 17.16917,
					lon: 77.335551,
					placeID: "wof:1813780451",
					metadata: {
						resolver_name: "Indra Nagar",
						postcode_city_mismatch: true,
						postcode_move_refused_km: 439.25,
						ancestors: [{ id: 99_999_999 }],
					},
				}),
				node({ tag: "postcode", value: "560092", start: 41, end: 47 }),
			],
		}

		const r = extractGeocodeResult("Indra Nagar, Byatarayanapura, Bengaluru, 560092", tree)

		expect(r.unfollowed_components).toBeNull()
		expect(r.hierarchy.find((h) => h.value === "Byatarayanapura")?.in_winner_lineage).toBe(true)
		expect(r.hierarchy.find((h) => h.value === "Indra Nagar")?.in_winner_lineage).toBe(false)
	})

	it("reports a locality the rooftop row lies outside, and keeps the rooftop coordinate", () => {
		const tree: AddressTree = {
			raw: "12 High Street, Whitchurch",
			roots: [
				node({ tag: "house_number", value: "12", start: 0, end: 2 }),
				node({
					tag: "street",
					value: "High Street",
					start: 3,
					end: 14,
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: 52.969088,
							lon: -2.6835909,
							source: "osm",
							release: "1",
							locality_norm: "whitchurch",
						},
					},
				}),
				node({
					tag: "locality",
					value: "Whitchurch",
					start: 16,
					end: 26,
					lat: 51.23174,
					lon: -1.332674,
					placeID: "wof:101852471",
					metadata: { rooftop_outside_locality_km: 214.1 },
				}),
			],
		}

		const r = extractGeocodeResult("12 High Street, Whitchurch", tree)

		expect(r.unfollowed_components).toEqual([
			{ tag: "locality", value: "Whitchurch", reason: "rooftop_outside_locality", distance_km: 214.1 },
		])

		expect(r.lat).toBe(52.969088)
		expect(r.resolution_tier).toBe("address_point")
	})

	it("nulls the field when the answer followed everything it parsed", () => {
		const agreeing: AddressTree = {
			raw: "Paris, 75008",
			roots: [
				node({ tag: "locality", value: "Paris", lat: 48.8566, lon: 2.3522, placeID: "wof:1" }),
				node({ tag: "postcode", value: "75008", start: 7, end: 12 }),
			],
		}

		expect(extractGeocodeResult("Paris, 75008", agreeing).unfollowed_components).toBeNull()
	})
})

describe("ExtractGeocodeResult — ranked candidates for limit>1", () => {
	it("surfaces the resolved primary plus its alternatives, self first", () => {
		const tree: AddressTree = {
			raw: "springfield",
			roots: [
				node({
					tag: "locality",
					value: "springfield",
					lat: 37.19,
					lon: -93.29,
					placeID: "wof:100",
					metadata: { resolver_name: "Springfield", resolver_country: "US" },

					alternatives: [
						{ id: 201, name: "Springfield", placetype: "locality", lat: 42.11, lon: -72.54, country: "US" },
						{ id: 202, name: "Springfield", placetype: "locality", lat: 39.77, lon: -89.65, country: "US" },
					],
				}),
			],
		}

		const r = extractGeocodeResult("springfield", tree)
		expect(r.candidates).toHaveLength(3)

		expect(r.candidates[0]).toMatchObject({
			name: "Springfield",
			tag: "locality",
			lat: 37.19,
			countryCode: "US",
			placeID: "wof:100",
		})

		expect(r.candidates[1]).toMatchObject({ name: "Springfield", lat: 42.11, countryCode: "US", placeID: "wof:201" })
		expect(r.candidates[2]).toMatchObject({ lat: 39.77, placeID: "wof:202" })
	})

	it("keeps a coincident township and drops a repeated place ID", () => {
		const tree: AddressTree = {
			raw: "springfield",
			roots: [
				node({
					tag: "locality",
					value: "springfield",
					lat: 37.194291,
					lon: -93.291579,
					placeID: "wof:100",
					metadata: { resolver_name: "Springfield", resolver_country: "US" },
					alternatives: [
						{
							id: 101,
							name: "Springfield Township",
							placetype: "localadmin",
							lat: 37.194301,
							lon: -93.291581,
							country: "US",
						},

						{ id: 201, name: "Springfield", placetype: "locality", lat: 42.115503, lon: -72.53952, country: "US" },
						{ id: 100, name: "Springfield", placetype: "locality", lat: 37.194291, lon: -93.291579, country: "US" },
					],
				}),
			],
		}

		const r = extractGeocodeResult("springfield", tree)
		expect(r.candidates.map((c) => c.placeID)).toEqual(["wof:100", "wof:101", "wof:201"])
	})

	it("is a single entry for an unambiguous result (no alternatives)", () => {
		const tree: AddressTree = {
			raw: "berlin",
			roots: [
				node({
					tag: "locality",
					value: "Berlin",
					lat: 52.5,
					lon: 13.4,
					placeID: "wof:101909779",
					metadata: { resolver_name: "Berlin", resolver_country: "DE" },
				}),
			],
		}

		expect(extractGeocodeResult("berlin", tree).candidates).toHaveLength(1)
	})
})

describe("ExtractGeocodeResult — parsed house-grade fields", () => {
	const rooftopTree = (tier: "address_point" | "interpolated" | "admin"): AddressTree => ({
		raw: "123 east sheldon rd 75001 paris",
		roots: [
			node({
				tag: "street",
				value: "Sheldon",
				start: 9,
				end: 16,
				metadata:
					tier === "address_point"
						? { resolution_tier: "address_point", address_point: { lat: 48.8548, lon: 2.3451 } }
						: tier === "interpolated"
							? {
									resolution_tier: "interpolated",
									interpolated_point: { lat: 48.8548, lon: 2.3451 },
									uncertainty_m: 40,
								}
							: null,
				children: [
					node({ tag: "house_number", value: "123", start: 0, end: 3 }),
					node({ tag: "street_prefix", value: "East", start: 4, end: 8 }),
					node({ tag: "street_suffix", value: "Rd", start: 17, end: 19 }),
				],
			}),
			node({
				tag: "locality",
				value: "paris",
				lat: 48.8566,
				lon: 2.3522,
				metadata: { resolver_name: "Paris", resolver_country: "FR" },
			}),
			node({ tag: "postcode", value: "75001" }),
		],
	})

	it("surfaces the parsed house number + FULL reassembled street on a rooftop (address_point) result", () => {
		const r = extractGeocodeResult("123 East Sheldon Rd 75001 Paris", rooftopTree("address_point"))
		expect(r.resolution_tier).toBe("address_point")
		expect(r.house_number).toBe("123")
		expect(r.street).toBe("East Sheldon Rd")
		expect(r.lat).toBe(48.8548)
		expect(r.postcode).toBe("75001")
	})

	it("surfaces the same house-grade fields on an interpolated result", () => {
		const r = extractGeocodeResult("123 East Sheldon Rd 75001 Paris", rooftopTree("interpolated"))
		expect(r.resolution_tier).toBe("interpolated")
		expect(r.house_number).toBe("123")
		expect(r.street).toBe("East Sheldon Rd")
	})

	it("still carries the parsed spans on an admin-tier fallback (the consumer checks on the tier, not their presence)", () => {
		const r = extractGeocodeResult("123 East Sheldon Rd 75001 Paris", rooftopTree("admin"))
		expect(r.resolution_tier).toBe("admin")
		expect(r.house_number).toBe("123")
		expect(r.street).toBe("East Sheldon Rd")
	})

	it("is null for both when the parse found no street / house number (a bare locality query)", () => {
		const tree: AddressTree = {
			raw: "berlin",
			roots: [node({ tag: "locality", value: "Berlin", lat: 52.5, lon: 13.4 })],
		}

		const r = extractGeocodeResult("berlin", tree)
		expect(r.house_number).toBeNull()
		expect(r.street).toBeNull()
	})

	it("Retains locale-specific parsed components that have no legacy named result field", () => {
		const tree: AddressTree = {
			raw: "りんりん, 〒506-0025 岐阜県高山市天満町3丁目 57",
			roots: [
				node({ tag: "venue", value: "りんりん" }),
				node({ tag: "postcode", value: "506-0025" }),
				node({ tag: "prefecture", value: "岐阜県" }),
				node({ tag: "municipality", value: "高山市" }),
				node({ tag: "district", value: "天満町" }),
				node({ tag: "block", value: "3丁目" }),
				node({ tag: "house_number", value: "57" }),
			],
		}

		expect(extractGeocodeResult(tree.raw, tree).components).toMatchObject({
			venue: "りんりん",
			postcode: "506-0025",
			prefecture: "岐阜県",
			municipality: "高山市",
			district: "天満町",
			block: "3丁目",
			house_number: "57",
		})
	})
})

describe("RecognizeBarePostcode", () => {
	const tree = (roots: AddressNode[], raw = "N7 0BT"): AddressTree => ({ raw, roots })

	it("retags a whole-input GB postcode the model read as a street", () => {
		const out = recognizeBarePostcode(tree([node({ tag: "street", value: "N7 0BT", end: 6 })]))
		expect(out.roots[0]?.tag).toBe("postcode")
		expect(out.roots[0]?.metadata?.["bare_postcode_retag"]).toBe(true)
	})

	it("retags a CA postcode the same way", () => {
		const out = recognizeBarePostcode(tree([node({ tag: "venue", value: "K2P 1L4" })], "K2P 1L4"))
		expect(out.roots[0]?.tag).toBe("postcode")
	})

	it("leaves a tree that already found a postcode alone", () => {
		const out = recognizeBarePostcode(tree([node({ tag: "postcode", value: "N7 0BT" })], "N7 0BT"))
		expect(out.roots[0]?.tag).toBe("postcode")
		expect(out.roots[0]?.metadata?.["bare_postcode_retag"]).toBeUndefined()
	})

	it("never touches a postcode-shaped span inside a longer address", () => {
		const out = recognizeBarePostcode(
			tree([node({ tag: "locality", value: "London" }), node({ tag: "street", value: "N7 0BT" })], "London N7 0BT")
		)

		expect(out.roots[1]?.tag).toBe("street")
	})

	it("never touches a street name that is not an unforgeable postcode shape", () => {
		for (const value of ["Main Street", "90210", "1012 LG", "75013", "Broadway"]) {
			const out = recognizeBarePostcode(tree([node({ tag: "street", value })], value))
			expect(out.roots[0]?.tag).toBe("street")
		}
	})

	it("leaves a bare seven-letter city name a locality (#3136)", () => {
		for (const value of ["Toronto", "Glasgow", "Chicago", "Bristol", "Hamburg"]) {
			const out = recognizeBarePostcode(tree([node({ tag: "locality", value })], value))
			expect(out.roots[0]?.tag).toBe("locality")
		}
	})

	it("retags a bare Eircode", () => {
		const out = recognizeBarePostcode(tree([node({ tag: "street", value: "A65 F4E2" })], "A65 F4E2"))
		expect(out.roots[0]?.tag).toBe("postcode")
	})
})

describe("ExtractGeocodeResult — unit-grade postcodes lead the admin ladder ( NL, GB)", () => {
	const gbTree = (postcodeName = "N70BT"): AddressTree => ({
		raw: "29 Brecknock Road, London, N7 0BT",
		roots: [
			node({
				tag: "locality",
				value: "London",
				lat: 51.500525578898,
				lon: -0.109400835283853,
				placeID: "wof:101750367",
				metadata: { resolver_name: "London", resolver_country: "GB" },
			}),
			node({
				tag: "postcode",
				value: "N7 0BT",
				lat: 51.54997980304472,
				lon: -0.1306932211473067,
				placeID: "wof:1",
				metadata: { resolver_name: postcodeName, resolver_country: "GB" },
			}),
		],
	})

	it("returns the GB unit-postcode centroid, not the locality centroid", () => {
		const r = extractGeocodeResult("29 Brecknock Road, London, N7 0BT", gbTree())
		expect(r.lat).toBeCloseTo(51.54998, 4)
		expect(r.lon).toBeCloseTo(-0.130693, 4)
	})

	it("reports the postcode tier for the unit-postcode centroid, with no uncertainty for a point-only row", () => {
		const r = extractGeocodeResult("29 Brecknock Road, London, N7 0BT", gbTree())
		expect(r.resolution_tier).toBe("postcode")
		expect(r.epistemic_status).toBe("derived")
		expect(r.uncertainty_m).toBeNull()
	})

	it("derives the postcode tier's uncertainty from the row's stored extent", () => {
		const tree = gbTree()
		const postcode = tree.roots.find((n) => n.tag === "postcode")!

		// About 222 m of latitude corner to corner.
		postcode.metadata = {
			...postcode.metadata,
			resolver_bbox: { minLat: 51.549, maxLat: 51.551, minLon: -0.1307, maxLon: -0.1307 },
		}

		expect(extractGeocodeResult(tree.raw, tree).uncertainty_m).toBe(111)
	})

	it("keeps the locality centroid when the resolver only reached the OUTWARD stem", () => {
		const r = extractGeocodeResult("29 Brecknock Road, London, N7 0BT", gbTree("N7"))
		expect(r.lat).toBeCloseTo(51.500526, 4)
		expect(r.resolution_tier).toBe("admin")
	})

	it("keeps the locality centroid for a US ZIP (area-class, the locality-first epoch convention)", () => {
		const tree: AddressTree = {
			raw: "350 5th Ave, New York, NY 10118",
			roots: [
				node({
					tag: "locality",
					value: "New York",
					lat: 40.7128,
					lon: -74.006,
					metadata: { resolver_name: "New York", resolver_country: "US" },
				}),
				node({
					tag: "postcode",
					value: "10118",
					lat: 40.7484,
					lon: -73.9857,
					metadata: { resolver_name: "10118", resolver_country: "US" },
				}),
			],
		}

		expect(extractGeocodeResult(tree.raw, tree).lat).toBeCloseTo(40.7128, 4)
	})

	it("Still leads with an NL PC6 exact hit ( unchanged)", () => {
		const tree: AddressTree = {
			raw: "Damrak 1, 1012 LG Amsterdam",
			roots: [
				node({ tag: "locality", value: "Amsterdam", lat: 52.3676, lon: 4.9041 }),
				node({
					tag: "postcode",
					value: "1012 LG",
					lat: 52.3759,
					lon: 4.8975,
					metadata: { resolver_name: "1012LG" },
				}),
			],
		}

		expect(extractGeocodeResult(tree.raw, tree).lat).toBeCloseTo(52.3759, 4)
	})
})

describe("ExtractGeocodeResult — street-tier locality from the register commune", () => {
	const streetTierTree = (): AddressTree => ({
		raw: "Rue Sainte-Catherine, Bordeaux",
		roots: [
			node({ tag: "region", value: "Bordeaux", start: 22, end: 30 }),
			node({
				tag: "street",
				value: "Sainte-Catherine",
				start: 4,
				end: 20,
				metadata: {
					resolution_tier: "street",
					street_centroid: { lat: 44.8364, lon: -0.5736 },
					street_locality: "Bordeaux",
					uncertainty_m: 586,
				},
				children: [node({ tag: "street_prefix", value: "Rue", start: 0, end: 3 })],
			}),
		],
	})

	it("decorates `locality` from the register commune, never the street's first token", () => {
		const r = extractGeocodeResult("Rue Sainte-Catherine, Bordeaux", streetTierTree())
		expect(r.resolution_tier).toBe("street")
		expect(r.locality).toBe("Bordeaux")
	})

	it("inserts the commune into the hierarchy when no locality entry exists", () => {
		const r = extractGeocodeResult("Rue Sainte-Catherine, Bordeaux", streetTierTree())
		const localityEntry = r.hierarchy.find((h) => h.tag === "locality")
		expect(localityEntry?.name).toBe("Bordeaux")
	})

	it("does not override a locality hierarchy entry the walk already resolved", () => {
		const tree = streetTierTree()

		tree.roots.push(
			node({
				tag: "locality",
				value: "bordeaux",
				lat: 44.84,
				lon: -0.58,
				placeID: "wof:117496",
				metadata: { resolver_name: "Bordeaux" },
			})
		)

		const r = extractGeocodeResult("Rue Sainte-Catherine, Bordeaux", tree)
		expect(r.hierarchy.filter((h) => h.tag === "locality")).toHaveLength(1)
		expect(r.hierarchy[0]?.placeID).toBe("wof:117496")
	})

	it("is inert for non-street tiers and postcode-scoped street hits (no street_locality stamped)", () => {
		const tree: AddressTree = {
			raw: "berlin",
			roots: [node({ tag: "locality", value: "Berlin", lat: 52.5, lon: 13.4 })],
		}

		const r = extractGeocodeResult("berlin", tree)
		expect(r.locality).toBe("Berlin")
		expect(r.hierarchy).toHaveLength(1)
	})
})

describe("ParseForGeocode — query-shape emission prior", () => {
	type ParseOpts = Parameters<GeocodeClassifier["parse"]>[1]

	function recordingClassifier(): { classifier: GeocodeClassifier; calls: Array<{ text: string; opts?: ParseOpts }> } {
		const calls: Array<{ text: string; opts?: ParseOpts }> = []

		const classifier: GeocodeClassifier = {
			parse(text, opts) {
				calls.push({ text, opts })

				return Promise.resolve({ raw: text, roots: [] })
			},
		}

		return { classifier, calls }
	}

	it("keeps the postal mark 〒 for a character-path classifier and strips it for a SentencePiece one", async () => {
		const sentencepiece = recordingClassifier()
		await parseForGeocode("〒885-0061 宮崎県都城市下長飯町1867-2", { classifier: sentencepiece.classifier })
		expect(sentencepiece.calls[0]!.text).toBe("885-0061 宮崎県都城市下長飯町1867-2")

		const char = recordingClassifier()

		await parseForGeocode("〒885-0061 宮崎県都城市下長飯町1867-2", {
			classifier: { ...char.classifier, encoder: "char" },
		})

		expect(char.calls[0]!.text).toBe("〒885-0061 宮崎県都城市下長飯町1867-2")
	})

	it("passes a queryShape computed on the exact model input (converges with the runtime pipeline)", async () => {
		const { classifier, calls } = recordingClassifier()
		await parseForGeocode("Damrak 1, 1012 LG Amsterdam", { classifier })

		expect(calls).toHaveLength(1)
		const { text, opts } = calls[0]!
		expect(opts?.queryShape).toBeDefined()

		expect(opts!.queryShape).toEqual(computeQueryShape(text))
	})

	it("carries the known-format hit that biases B-postcode (the belt reaches the geocode path)", async () => {
		const { classifier, calls } = recordingClassifier()
		await parseForGeocode("Damrak 1, 1012 LG Amsterdam", { classifier })

		const formats = calls[0]!.opts!.queryShape!.knownFormats

		expect(formats).toEqual([
			expect.objectContaining({
				format: "postcode",
				locale: "nl-NL",
				span: expect.objectContaining({ body: "1012 LG" }),
			}),
		])
	})

	it("Is an empty-format shape for the bare street+city class — nothing for the prior to bias ( falsified)", async () => {
		const { classifier, calls } = recordingClassifier()
		await parseForGeocode("Wetstraat, Brussel", { classifier })

		const qs = calls[0]!.opts!.queryShape!

		expect(qs.knownFormats).toHaveLength(0)
		expect(qs.regionAbbreviations ?? []).toHaveLength(0)
	})
})

describe("The request context of a geocode", () => {
	const cityState = (text: string): AddressTree => ({
		raw: text,
		roots: [
			node({ tag: "locality", value: "Dublin", start: 0, end: 6 }),
			node({ tag: "locality", value: "TX", start: 8, end: 10 }),
		],
	})

	function depsOver(resolveTree: Resolver["resolveTree"], onParse: () => void = () => {}): GeocodeDeps {
		const classifier: GeocodeClassifier = {
			parse: async (text) => {
				onParse()

				return cityState(text)
			},
		}

		return { classifier, resolver: { resolveTree, artifactCoverage: null }, placeCountry: "none" }
	}

	it("records each stage's decision or change in the order the stages ran, and times each stage", async () => {
		const records: GeocodeStageRecord[] = []
		const context = createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })

		await geocodeAddress(
			"Dublin, TX",
			depsOver(async (tree) => tree),
			context
		)

		expect(records).toEqual([
			{
				kind: "tree-rewrite",
				stage: "region-recognition",
				removed: ['locality [0, 6): "Dublin"', 'locality [8, 10): "TX"'],
				added: [
					'region [8, 10): "TX" {"region_recognition":"us-state","country_hint":"US"}',
					'  locality [0, 6): "Dublin"',
				],
			},
			{ kind: "country-scope", stage: "country-scope", resolver: null, withheld: null },
			{
				kind: "rooftop-selection",
				stage: "rooftop-selection",
				first: { country: null, source: null },
				second: null,
			},
		])

		expect(Object.keys(context.timing)).toEqual([
			"token-classify",
			"region-recognition",
			"bare-postcode",
			"postcode-contradiction",
			"stranded-affix",
			"country-scope",
			"resolve",
			"rooftop-selection",
		])
	})

	it("writes the decisions and skips the costly records for a request that traces without detail", async () => {
		const records: GeocodeStageRecord[] = []

		await geocodeAddress(
			"Dublin, TX",
			depsOver(async (tree) => tree),
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record), detail: false })
		)

		expect(records.map((record) => record.kind)).toEqual(["country-scope", "rooftop-selection"])
	})

	it("answers as an untraced request and records a fault when the decode's trace can't be built", async () => {
		const resolveTree: Resolver["resolveTree"] = async (tree) => ({
			raw: tree.raw,
			roots: [node({ tag: "locality", value: "Dublin", lat: 32.08, lon: -98.34, placeID: "wof:1" })],
		})

		const deps: GeocodeDeps = {
			...depsOver(resolveTree),
			classifier: {
				parse: async (text, opts) => {
					opts?.onTrace?.(() => {
						throw new RangeError("the explanation has no spans")
					})

					return cityState(text)
				},
			},
		}

		const records: GeocodeStageRecord[] = []
		const traced = createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		const untraced = createRequestContext<GeocodeStageRecord>()

		const tracedTree = await parseForGeocode("Dublin, TX", deps, traced)
		const untracedTree = await parseForGeocode("Dublin, TX", deps, untraced)

		expect(tracedTree).toEqual(untracedTree)

		expect(await geocodeAddress("Dublin, TX", { ...deps, parsedTree: tracedTree }, traced)).toEqual(
			await geocodeAddress("Dublin, TX", { ...deps, parsedTree: untracedTree }, untraced)
		)

		expect(records.map((record) => record.kind)).not.toContain("decode")

		expect(traced.faults).toMatchObject([
			{ stage: "decode-trace", name: "RangeError", message: "the explanation has no spans" },
		])

		expect(untraced.faults).toEqual([])
	})

	it("states the source of each resolve and what the resolved country changed for the second", async () => {
		const records: GeocodeStageRecord[] = []
		const lookups: Array<unknown> = []
		const national: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }
		const osm: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const streetTree: AddressTree = {
			raw: "10 O'Connell St, Dublin",
			roots: [
				node({ tag: "house_number", value: "10", start: 0, end: 2 }),
				node({ tag: "street", value: "O'Connell St", start: 3, end: 15 }),
				node({ tag: "locality", value: "Dublin", start: 17, end: 23 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				lookups.push(opts?.addressPoints ?? null)

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "Dublin", metadata: { resolver_country: "IE" } })],
				}
			}),
			classifier: { parse: async () => streetTree },
			defaultCountry: { country: "GB", source: "caller" },
			nationalDatabases: (country) => (country === "gb" ? { addressPoints: national } : {}),
			osmDatabases: (country) => (country === "ie" ? { addressPoints: osm } : {}),
		}

		await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(records.find((record) => record.kind === "rooftop-selection")).toMatchObject({
			first: { country: "gb", source: "national" },
			second: { country: "IE", source: "osm", changed: ["address-points"] },
		})

		expect(lookups).toEqual([national, osm])
	})

	it("skips a second resolve when only street hints or absent interpolation databases differ", async () => {
		const records: GeocodeStageRecord[] = []
		let resolves = 0

		const deps: GeocodeDeps = {
			...depsOver(async (tree) => {
				resolves++

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "Oranjestad", metadata: { resolver_country: "AW" } })],
				}
			}),
			classifier: {
				parse: async (text) => ({ raw: text, roots: [node({ tag: "locality", value: "Oranjestad" })] }),
			},
			nationalDatabases: () => ({}),
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			"Oranjestad",
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(resolves).toBe(1)

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: null, source: null },
			second: null,
		})
	})

	it("skips a second resolve for address points when the parsed tree contains no street node", async () => {
		const records: GeocodeStageRecord[] = []
		let resolves = 0
		const auLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }
		const nationalDatabases = vi.fn((country: string) => (country === "au" ? { addressPoints: auLookup } : {}))

		const deps: GeocodeDeps = {
			...depsOver(async (tree) => {
				resolves++

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "Melbourne", metadata: { resolver_country: "AU" } })],
				}
			}),
			classifier: {
				parse: async (text) => ({ raw: text, roots: [node({ tag: "locality", value: "Melbourne" })] }),
			},
			nationalDatabases,
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			"Melbourne",
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(resolves).toBe(1)
		expect(nationalDatabases).not.toHaveBeenCalledWith("au")

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: null, source: null },
			second: null,
		})
	})

	it("runs a second resolve when the resolved country changes the placetype map and clears foreign national address points", async () => {
		const records: GeocodeStageRecord[] = []
		const lookups: Array<unknown> = []
		const twLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				lookups.push(opts?.addressPoints ?? null)

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "孟定农场", metadata: { resolver_country: "CN" } })],
				}
			}),
			classifier: {
				parse: async (text) => ({ raw: text, roots: [node({ tag: "locality", value: "孟定农场" })] }),
			},
			defaultCountry: { country: "TW", source: "caller" },
			nationalDatabases: (country) => (country === "tw" ? { addressPoints: twLookup } : {}),
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			"云南省临沧市孟定农场三分场二队",
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(lookups).toEqual([twLookup, null])

		expect(records.find((record) => record.kind === "rooftop-selection")).toMatchObject({
			first: { country: "tw", source: "national" },
			second: { country: "CN", source: null, changed: ["placetype-map"] },
		})
	})

	it("skips a second resolve when a foreign national or OSM lookup missed and the resolved country has none", async () => {
		const records: GeocodeStageRecord[] = []
		const seenOpts: ResolveOpts[] = []
		const esLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const streetTree: AddressTree = {
			raw: "ALMAS TOWER, UNIT ALMAS 08-C, DUBAI, United Arab Emirates",
			roots: [
				node({ tag: "street", value: "ALMAS TOWER", start: 0, end: 11 }),
				node({ tag: "locality", value: "DUBAI", start: 30, end: 35 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				seenOpts.push(opts ?? {})

				return {
					raw: tree.raw,
					roots: [
						node({ tag: "locality", value: "DUBAI", lat: 25.2, lon: 55.27, metadata: { resolver_country: "AE" } }),
					],
				}
			}),
			classifier: { parse: async () => streetTree },
			placeCountry: () => ({ country: "ES", confidence: 0.9, posterior: { ES: 0.9 } }),
			nationalDatabases: (country) => (country === "es" ? { addressPoints: esLookup } : {}),
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(seenOpts).toHaveLength(1)
		expect(seenOpts[0]?.addressPoints).toBeUndefined()

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: "es", source: "national" },
			second: null,
		})
	})

	it("re-resolves without address points when a foreign national lookup stamped a rooftop or address-point street centroid", async () => {
		const records: GeocodeStageRecord[] = []
		const lookups: Array<unknown> = []
		const deOsmLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const streetTree: AddressTree = {
			raw: "4/28 MAZMANYAN STREET, YEREVAN, Armenia",
			roots: [
				node({ tag: "house_number", value: "4/28", start: 0, end: 4 }),
				node({ tag: "street", value: "MAZMANYAN STREET", start: 5, end: 21 }),
				node({ tag: "locality", value: "YEREVAN", start: 23, end: 30 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				lookups.push(opts?.addressPoints ?? null)

				return {
					raw: tree.raw,
					roots: [
						node({
							tag: "street",
							value: "MAZMANYAN STREET",
							metadata:
								opts?.addressPoints === deOsmLookup
									? {
											resolution_tier: "address_point",
											address_point: { lat: 52.5, lon: 13.4, source: "openstreetmap:de", release: "2026" },
										}
									: {},
						}),
						node({ tag: "locality", value: "YEREVAN", lat: 40.18, lon: 44.51, metadata: { resolver_country: "AM" } }),
					],
				}
			}),
			classifier: { parse: async () => streetTree },
			placeCountry: () => ({ country: "DE", confidence: 0.9, posterior: { DE: 0.9 } }),
			nationalDatabases: () => ({}),
			osmDatabases: (country) => (country === "de" ? { addressPoints: deOsmLookup } : {}),
		}

		const result = await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(lookups).toEqual([deOsmLookup, null])
		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(40.18)

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: "de", source: "osm" },
			second: { country: "AM", source: null, changed: ["address-points"] },
		})
	})

	it("skips a second resolve when pass one resolved a street centroid from streetCentroids despite a foreign national lookup", async () => {
		const records: GeocodeStageRecord[] = []
		const seenOpts: ResolveOpts[] = []
		const gbLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const streetTree: AddressTree = {
			raw: "Rue de Rivoli, Paris",
			roots: [
				node({ tag: "street", value: "Rue de Rivoli", start: 0, end: 13 }),
				node({ tag: "locality", value: "Paris", start: 15, end: 20 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				seenOpts.push(opts ?? {})

				return {
					raw: tree.raw,
					roots: [
						node({
							tag: "street",
							value: "Rue de Rivoli",
							metadata: {
								resolution_tier: "street",
								street_centroid: { lat: 48.8566, lon: 2.3522, source: "ban:fr", release: "2026" },
							},
						}),
						node({ tag: "locality", value: "Paris", lat: 48.8566, lon: 2.3522, metadata: { resolver_country: "FR" } }),
					],
				}
			}),
			classifier: { parse: async () => streetTree },
			placeCountry: () => ({ country: "GB", confidence: 0.9, posterior: { GB: 0.9 } }),
			nationalDatabases: (country) =>
				country === "gb"
					? { addressPoints: gbLookup }
					: country === "fr"
						? { streetCentroids: { find: () => null } }
						: {},
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(seenOpts).toHaveLength(1)
		expect(seenOpts[0]?.addressPoints).toBeUndefined()

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: "gb", source: "national" },
			second: null,
		})
	})

	it("switches from a foreign national lookup to the matching region lookup when the placer guessed another country", async () => {
		const records: GeocodeStageRecord[] = []
		const lookups: Array<unknown> = []
		const caLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }
		const txLookup: NonNullable<ResolveOpts["addressPoints"]> = { find: () => null }

		const streetTree: AddressTree = {
			raw: "100 Congress Ave, Austin, TX",
			roots: [
				node({ tag: "house_number", value: "100", start: 0, end: 3 }),
				node({ tag: "street", value: "Congress Ave", start: 4, end: 16 }),
				node({ tag: "locality", value: "Austin", start: 18, end: 24 }),
				node({ tag: "region", value: "TX", start: 26, end: 28 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				lookups.push(opts?.addressPoints ?? null)

				return {
					raw: tree.raw,
					roots: [
						node({ tag: "locality", value: "Austin", lat: 30.26, lon: -97.74, metadata: { resolver_country: "US" } }),
					],
				}
			}),
			classifier: { parse: async () => streetTree },
			placeCountry: () => ({ country: "CA", confidence: 0.9, posterior: { CA: 0.9 } }),
			databases: (subdivision) => (subdivision === "US-TX" ? { addressPoints: txLookup } : {}),
			nationalDatabases: (country) => (country === "ca" ? { addressPoints: caLookup } : {}),
			osmDatabases: () => ({}),
		}

		await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(lookups).toEqual([caLookup, txLookup])

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: "ca", source: "national" },
			second: { country: "US", source: "region", changed: ["address-points"] },
		})
	})

	it("replaces a foreign address-point street centroid with the resolved country's lookup when available", async () => {
		const records: GeocodeStageRecord[] = []
		const lookups: Array<unknown> = []

		const gbLookup: NonNullable<ResolveOpts["addressPoints"]> = {
			find: () => null,
			findStreetCentroid: () => null,
		}

		const ieLookup: NonNullable<ResolveOpts["addressPoints"]> = {
			find: () => null,
			findStreetCentroid: () => null,
		}

		const streetTree: AddressTree = {
			raw: "O'Connell St, Dublin",
			roots: [
				node({ tag: "street", value: "O'Connell St", start: 0, end: 12 }),
				node({ tag: "locality", value: "Dublin", start: 14, end: 20 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				lookups.push(opts?.addressPoints ?? null)

				return {
					raw: tree.raw,
					roots: [
						node({
							tag: "street",
							value: "O'Connell St",
							metadata:
								opts?.addressPoints === gbLookup
									? {
											resolution_tier: "street",
											street_centroid_from_address_points: true,
											street_centroid: { lat: 51.5, lon: -0.1, source: "os:gb", release: "2026" },
										}
									: opts?.addressPoints === ieLookup
										? {
												resolution_tier: "street",
												street_centroid_from_address_points: true,
												street_centroid: { lat: 53.35, lon: -6.26, source: "openstreetmap:ie", release: "2026" },
											}
										: {},
						}),
						node({ tag: "locality", value: "Dublin", lat: 53.35, lon: -6.26, metadata: { resolver_country: "IE" } }),
					],
				}
			}),
			classifier: { parse: async () => streetTree },
			placeCountry: () => ({ country: "GB", confidence: 0.9, posterior: { GB: 0.9 } }),
			nationalDatabases: (country) => (country === "gb" ? { addressPoints: gbLookup } : {}),
			osmDatabases: (country) => (country === "ie" ? { addressPoints: ieLookup } : {}),
		}

		const result = await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(lookups).toEqual([gbLookup, ieLookup])
		expect(result.lat).toBe(53.35)

		expect(records.find((record) => record.kind === "rooftop-selection")).toEqual({
			kind: "rooftop-selection",
			stage: "rooftop-selection",
			first: { country: "gb", source: "national" },
			second: { country: "IE", source: "osm", changed: ["address-points"] },
		})
	})

	it("runs a second resolve when a numbered street address gains a country interpolation database", async () => {
		const records: GeocodeStageRecord[] = []
		const seenInterpolation: Array<unknown> = []
		const deInterp: NonNullable<ResolveOpts["interpolation"]> = { find: () => null, radiusCalibration: null }

		const streetTree: AddressTree = {
			raw: "Hauptstraße 5, Berlin",
			roots: [
				node({ tag: "street", value: "Hauptstraße", start: 0, end: 11 }),
				node({ tag: "house_number", value: "5", start: 12, end: 13 }),
				node({ tag: "locality", value: "Berlin", start: 15, end: 21 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				seenInterpolation.push(opts?.interpolation ?? null)

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "Berlin", metadata: { resolver_country: "DE" } })],
				}
			}),
			classifier: { parse: async () => streetTree },
			osmDatabases: (country) => (country === "de" ? { interpolation: deInterp } : {}),
		}

		await geocodeAddress(
			streetTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(seenInterpolation).toEqual([null, deInterp])

		expect(records.find((record) => record.kind === "rooftop-selection")).toMatchObject({
			first: { country: null, source: null },
			second: { country: "DE", source: null, changed: ["interpolation"] },
		})
	})

	it("withholds a hard inferred scope before cross-country rooftop corroboration runs on a zero-match address", async () => {
		const records: GeocodeStageRecord[] = []

		const sgLookup: NonNullable<ResolveOpts["addressPoints"]> = {
			find: () => ({
				lat: 1.3433218,
				lon: 103.9600784,
				source: "overture:OpenAddresses/Singapore Land Authority",
				release: "2026-06-17.0",
				localityNorm: "singapore",
				postcode: "487972",
			}),
		}

		const sgTree: AddressTree = {
			raw: "10 Meragi Close S(487972)",
			roots: [
				node({ tag: "house_number", value: "10", start: 0, end: 2 }),
				node({ tag: "street", value: "Meragi Close", start: 3, end: 15 }),
				node({ tag: "postcode", value: "487972", start: 18, end: 24 }),
			],
		}

		const deps: GeocodeDeps = {
			...depsOver(async (tree, opts) => {
				if (opts?.defaultCountry?.country === "US") {
					return tree
				}

				return {
					raw: tree.raw,
					roots: [
						node({ tag: "house_number", value: "10", start: 0, end: 2 }),
						node({
							tag: "street",
							value: "Meragi Close",
							start: 3,
							end: 15,
							metadata:
								opts?.addressPoints === sgLookup
									? {
											resolution_tier: "address_point",
											address_point: {
												lat: 1.3433218,
												lon: 103.9600784,
												source: "overture:OpenAddresses/Singapore Land Authority",
												release: "2026-06-17.0",
												locality_norm: "singapore",
											},
										}
									: {},
						}),
						node({
							tag: "postcode",
							value: "487972",
							lat: 1.3433218,
							lon: 103.9600784,
							metadata: { resolver_country: "SG" },
						}),
					],
				}
			}),
			classifier: { parse: async () => sgTree },
			defaultCountry: { country: "US", source: "inferred" },
			nationalDatabases: (country) => (country === "sg" ? { addressPoints: sgLookup } : {}),
		}

		const result = await geocodeAddress(
			sgTree.raw,
			deps,
			createRequestContext<GeocodeStageRecord>({ trace: (record) => void records.push(record) })
		)

		expect(result.countryCode).toBe("SG")
		expect(result.resolution_tier).toBe("address_point")

		const scopeRecords = records.filter((record) => record.kind === "country-scope")

		expect(scopeRecords.at(-1)).toEqual({
			kind: "country-scope",
			stage: "country-scope",
			resolver: null,
			withheld: { country: "US", reason: "no_match_in_country" },
		})
	})

	it("rejects with the signal's reason before the resolve when the request aborts during the decode", async () => {
		const controller = new AbortController()
		const reason = new AbortReason(AbortKind.Caller)
		let resolves = 0

		const deps = depsOver(
			async (tree) => {
				resolves++

				return tree
			},
			() => controller.abort(reason)
		)

		await expect(geocodeAddress("Dublin, TX", deps, createRequestContext({ signal: controller.signal }))).rejects.toBe(
			reason
		)

		expect(resolves).toBe(0)
	})
})

describe("The lineage-attachment wiring", () => {
	function capturingDeps(captured: Array<ResolveOpts | undefined>): GeocodeDeps {
		const classifier: GeocodeClassifier = {
			parse: async (text) => ({ raw: text, roots: [node({ tag: "locality", value: "Weimar" })] }),
		}

		const resolver: Resolver = {
			resolveTree: async (tree, opts) => {
				captured.push(opts)

				return {
					raw: tree.raw,
					roots: [node({ tag: "locality", value: "Weimar", lat: 1, lon: 2, placeID: "wof:1" })],
				}
			},
			artifactCoverage: null,
		}

		return { classifier, resolver, placeCountry: "none" }
	}

	it("always requests includeAncestors — the stamp the admin-coherence verdicts read", async () => {
		const captured: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", capturingDeps(captured))

		expect(captured[0]?.includeAncestors).toBe(true)
	})

	it("an unset switch resolves exactly as its explicit default", async () => {
		const unset: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", capturingDeps(unset))

		const explicit: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", { ...capturingDeps(explicit), ...GEOCODE_SWITCH_DEFAULTS })

		expect(explicit).toEqual(unset)
		expect(geocodeSwitches({})).toEqual(GEOCODE_SWITCH_DEFAULTS)

		expect(geocodeSwitches({ formerDivisions: true })).toMatchObject({
			formerDivisions: true,
			countyDesignatorFallback: false,
			scopeCountryRetrieval: false,
			extentAdminWinner: false,
		})
	})

	it("passes every forwarded switch as an explicit value", async () => {
		const captured: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", capturingDeps(captured))

		expect(captured[0]).toMatchObject({
			includeAncestors: true,
			countyDesignatorFallback: false,
			formerDivisions: false,
			scopeCountryRetrieval: false,
			extentAdminWinner: false,
		})

		expect(captured[0]).not.toHaveProperty("diagnoseUnreachable")
	})

	it("forwards an explicit countyDesignatorFallback: true", async () => {
		const captured: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", { ...capturingDeps(captured), countyDesignatorFallback: true })

		expect(captured[0]?.countyDesignatorFallback).toBe(true)
	})

	it("forwards an explicit extentAdminWinner: true", async () => {
		const captured: Array<ResolveOpts | undefined> = []
		await geocodeAddress("Weimar", { ...capturingDeps(captured), extentAdminWinner: true })

		expect(captured[0]?.extentAdminWinner).toBe(true)
	})

	it("shares the resolver's default for every switch it only forwards", () => {
		for (const key of [
			"diagnoseUnreachable",
			"countyDesignatorFallback",
			"formerDivisions",
			"scopeCountryRetrieval",
			"extentAdminWinner",
		] as const) {
			expect(GEOCODE_SWITCH_DEFAULTS[key]).toBe(RESOLVE_SWITCH_DEFAULTS[key])
		}
	})

	it("keeps venueWholeNameWithStreetGeneric off by default", () => {
		expect(GEOCODE_SWITCH_DEFAULTS.venueWholeNameWithStreetGeneric).toBe(false)
	})
})

describe(": a famous namesake the model reads as a `street` keeps its candidate list", () => {
	const SPRINGFIELDS: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 10,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			lat: 37.194291,
			lon: -93.291579,
			score: 8,
			prominence: 5.1,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 11,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			lat: 42.1015,
			lon: -72.5898,
			score: 7,
			prominence: 5.05,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 12,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			lat: 39.7817,
			lon: -89.6501,
			score: 6,
			prominence: 5.02,
			exactMatch: true,
		},
	]

	const deps = (): Pick<GeocodeDeps, "classifier" | "resolver" | "placeCountry"> => ({
		classifier: {
			parse: async (text) => ({
				raw: text,
				roots: [node({ tag: "street", value: text, end: text.length, confidence: 0.4 })],
			}),
		},
		resolver: createWOFResolver({
			findPlace: async (query) =>
				query.text.trim().toLowerCase() === "springfield" ? SPRINGFIELDS.map((p) => ({ ...p })) : [],
		}),

		placeCountry: "none",
	})

	it("returns every namesake, not just the winner", async () => {
		const result = await geocodeAddress("Springfield", deps())

		expect(result.lat).toBe(37.194291)
		expect(result.lon).toBe(-93.291579)
		expect(result.candidates.map((c) => c.placeID)).toEqual(["wof:10", "wof:11", "wof:12"])
	})

	it("and the recovered margin lets `declared_ambiguity` fire", async () => {
		const result = await geocodeAddress("Springfield", deps())
		const marker = result.intent_markers.find((m) => m.code === "declared_ambiguity")

		expect(marker).toBeDefined()

		expect(marker!.evidence?.["margin"]).toBeCloseTo(0.05, 4)
	})
})

describe("epistemic_status — what the evidence permits, beside how the coordinate was made", () => {
	const rooftopTree = (
		metadata: Record<string, unknown> | null | undefined,
		locality: { lat: number; lon: number } | null = { lat: 48.8566, lon: 2.3522 }
	): AddressTree => ({
		raw: "123 east sheldon rd 75001 paris",
		roots: [
			node({ tag: "street", value: "Sheldon", start: 9, end: 16, metadata, children: [] }),
			node({
				tag: "locality",
				value: "paris",
				start: 26,
				end: 31,
				...(locality ? { lat: locality.lat, lon: locality.lon, placeID: "wof:1159322569" } : {}),
			}),
		],
	})

	it("is unresolved when no coordinate was produced", () => {
		const r = extractGeocodeResult("123 east sheldon rd 75001 paris", rooftopTree(undefined, null))

		expect(r.lat).toBeNull()
		expect(r.epistemic_status).toBe("unresolved")
	})

	it("Is derived for an interpolated tier — a rule computed it without authority assigned it", () => {
		const r = extractGeocodeResult(
			"123 east sheldon rd 75001 paris",
			rooftopTree({
				resolution_tier: "interpolated",
				interpolated_point: { lat: 48.8548, lon: 2.3451 },
				uncertainty_m: 40,
			})
		)

		expect(r.resolution_tier).toBe("interpolated")
		expect(r.epistemic_status).toBe("derived")
	})

	it("separates mechanism from authority: a rooftop is observed until its register says designated", () => {
		const observed = extractGeocodeResult(
			"123 east sheldon rd 75001 paris",
			rooftopTree({ resolution_tier: "address_point", address_point: { lat: 48.8548, lon: 2.3451 } })
		)

		const designated = extractGeocodeResult(
			"123 east sheldon rd 75001 paris",
			rooftopTree({
				resolution_tier: "address_point",
				address_point: { lat: 48.8548, lon: 2.3451, basis: "designated" },
			})
		)

		expect(observed.resolution_tier).toBe("address_point")
		expect(observed.epistemic_status).toBe("observed")
		expect(designated.resolution_tier).toBe("address_point")
		expect(designated.epistemic_status).toBe("designated")
	})

	it("is observed for an admin label point", () => {
		const r = extractGeocodeResult("123 east sheldon rd 75001 paris", rooftopTree(undefined))

		expect(r.resolution_tier).toBe("admin")
		expect(r.epistemic_status).toBe("observed")
	})
})

describe("decoderSettingOptions", () => {
	it("adds no classifier option at the defaults, so a default parse decodes as before the settings existed", () => {
		expect(decoderSettingOptions({})).toEqual({})
	})

	it("passes each setting that is on", () => {
		expect(
			decoderSettingOptions({
				pairPriorWordPieces: true,
				pairPriorChildPostcodeStrip: true,
			})
		).toEqual({
			pairPriorWordPieces: true,
			pairPriorChildPostcodeStrip: true,
		})
	})
})

describe("geocodeAddress larger_namesake_abroad street verification", () => {
	const orariPA: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: "pa-orari",
		name: "Orari",
		placetype: "locality",
		country: "PA",
		lat: 8.6112,
		lon: -80.4807,
		score: 2.083,
		population: 120,
		importance: 0.012,
		exactMatch: true,
	}

	const orariNZ: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: "nz-orari",
		name: "Orari",
		placetype: "locality",
		country: "NZ",
		lat: -44.1371,
		lon: 171.2976,
		score: 0,
		population: null,
		importance: null,
		exactMatch: true,
	}

	const streetTree = (): AddressTree => ({
		raw: "2 Orari Station Road, Orari",
		roots: [
			node({
				tag: "locality",
				value: "Orari",
				children: [node({ tag: "house_number", value: "2" }), node({ tag: "street", value: "Orari Station Road" })],
			}),
		],
	})

	const dummyClassifier: GeocodeClassifier = {
		parse: async () => streetTree(),
	}

	it("keeps the locale scope in one pass when the inferred country resolves to an address point", async () => {
		const seenCountries: Array<string | null> = []
		const stageRecords: GeocodeStageRecord[] = []

		const resolver: Resolver = {
			artifactCoverage: null,
			findPlace: async (query) => (query.country === "NZ" ? [orariNZ] : [orariPA]),
			resolveTree: async (_tree, opts) => {
				seenCountries.push(opts?.defaultCountry?.country ?? null)

				return {
					raw: "2 Orari Station Road, Orari",
					roots: [
						node({
							tag: "locality",
							value: "Orari",
							lat: -44.1371,
							lon: 171.2976,
							placeID: "nz-orari",
							metadata: { resolver_name: "Orari", resolver_country: "NZ" },
							children: [
								node({ tag: "house_number", value: "2" }),
								node({
									tag: "street",
									value: "Orari Station Road",
									lat: -44.1371,
									lon: 171.2976,
									metadata: {
										resolution_tier: "address_point",
										address_point: { lat: -44.1371, lon: 171.2976 },
									},
								}),
							],
						}),
					],
				}
			},
		}

		const result = await geocodeAddress(
			"2 Orari Station Road, Orari",
			{
				classifier: dummyClassifier,
				resolver,
				placeCountry: "none",
				parsedTree: streetTree(),
				defaultCountry: { country: "NZ", source: "inferred" },
			},
			createRequestContext({ trace: (record) => void stageRecords.push(record) })
		)

		expect(seenCountries).toEqual(["NZ"])
		expect(result.countryCode).toBe("NZ")
		expect(result.resolution_tier).toBe("address_point")

		const scopeRecords = stageRecords.filter((record) => record.kind === "country-scope")

		expect(scopeRecords.at(-1)).toMatchObject({
			resolver: { country: "NZ", source: "inferred" },
			withheld: null,
		})
	})

	it("falls back abroad and keeps larger_namesake_abroad when the inferred country only reaches admin", async () => {
		const seenCountries: Array<string | null> = []
		const stageRecords: GeocodeStageRecord[] = []

		const resolver: Resolver = {
			artifactCoverage: null,
			findPlace: async (query) => (query.country === "NZ" ? [orariNZ] : [orariPA]),
			resolveTree: async (_tree, opts) => {
				const country = opts?.defaultCountry?.country ?? null

				seenCountries.push(country)

				const winner = country === "NZ" ? orariNZ : orariPA

				return {
					raw: "2 Orari Station Road, Orari",
					roots: [
						node({
							tag: "locality",
							value: "Orari",
							lat: winner.lat,
							lon: winner.lon,
							placeID: String(winner.id),
							metadata: { resolver_name: winner.name, resolver_country: winner.country },
						}),
					],
				}
			},
		}

		const result = await geocodeAddress(
			"2 Orari Station Road, Orari",
			{
				classifier: dummyClassifier,
				resolver,
				placeCountry: "none",
				parsedTree: streetTree(),
				defaultCountry: { country: "NZ", source: "inferred" },
			},
			createRequestContext({ trace: (record) => void stageRecords.push(record) })
		)

		expect(seenCountries).toEqual(["NZ", null])
		expect(result.countryCode).toBe("PA")
		expect(result.resolution_tier).toBe("admin")

		const scopeRecords = stageRecords.filter((record) => record.kind === "country-scope")

		expect(scopeRecords.at(-1)).toMatchObject({
			resolver: null,
			withheld: { country: "NZ", reason: "larger_namesake_abroad" },
		})
	})

	it("falls back abroad and keeps larger_namesake_abroad when the inferred country only reaches a near-fallback street hit", async () => {
		const seenCountries: Array<string | null> = []
		const stageRecords: GeocodeStageRecord[] = []

		const resolver: Resolver = {
			artifactCoverage: null,
			findPlace: async (query) => (query.country === "NZ" ? [orariNZ] : [orariPA]),
			resolveTree: async (_tree, opts) => {
				const country = opts?.defaultCountry?.country ?? null

				seenCountries.push(country)

				const winner = country === "NZ" ? orariNZ : orariPA

				return {
					raw: "2 Orari Station Road, Orari",
					roots: [
						node({
							tag: "locality",
							value: "Orari",
							lat: winner.lat,
							lon: winner.lon,
							placeID: String(winner.id),
							metadata: { resolver_name: winner.name, resolver_country: winner.country },
							...(country === "NZ"
								? {
										children: [
											node({
												tag: "street",
												value: "Orari Station Road",
												metadata: {
													resolution_tier: "street",
													street_centroid_from_near: true,
													street_centroid: { lat: -44.2, lon: 171.3, source: "test:nz", release: "2026" },
												},
											}),
										],
									}
								: {}),
						}),
					],
				}
			},
		}

		const result = await geocodeAddress(
			"2 Orari Station Road, Orari",
			{
				classifier: dummyClassifier,
				resolver,
				placeCountry: "none",
				parsedTree: streetTree(),
				defaultCountry: { country: "NZ", source: "inferred" },
			},
			createRequestContext({ trace: (record) => void stageRecords.push(record) })
		)

		expect(seenCountries).toEqual(["NZ", null])
		expect(result.countryCode).toBe("PA")
		expect(result.resolution_tier).toBe("admin")

		const scopeRecords = stageRecords.filter((record) => record.kind === "country-scope")

		expect(scopeRecords.at(-1)).toMatchObject({
			resolver: null,
			withheld: { country: "NZ", reason: "larger_namesake_abroad" },
		})
	})
})

describe("geocodeAddress — gluedHouseNumberRetry (#3502)", () => {
	const rawGlued = "Carroll Township Municipal Building, 130Baird Street, Monongahela, PA 15063"
	const splitInput = "Carroll Township Municipal Building, 130 Baird Street, Monongahela, PA 15063"

	function adminTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({ tag: "street", value: "130Baird Street" }),
				node({
					tag: "locality",
					value: "Monongahela",
					lat: 40.194644,
					lon: -79.921813,
					placeID: "wof:101718465",
					metadata: { resolver_name: "Monongahela", resolver_country: "US" },
				}),
			],
		}
	}

	function postcodeTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({
					tag: "postcode",
					value: "15063",
					lat: 40.18,
					lon: -79.92,
					placeID: "wof:554785745",
					metadata: { resolver_name: "15063", resolver_country: "US" },
				}),
			],
		}
	}

	function unresolvedTree(raw: string): AddressTree {
		return {
			raw,
			roots: [node({ tag: "street", value: "130Baird Street" })],
		}
	}

	function addressPointTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({
					tag: "street",
					value: "Baird Street",
					children: [node({ tag: "house_number", value: "130" })],
					metadata: {
						resolution_tier: "address_point",
						address_point: { lat: 40.16846, lon: -79.915337, source: "usgov-nad", release: "2026-11-21" },
					},
				}),
				node({
					tag: "locality",
					value: "Monongahela",
					lat: 40.194644,
					lon: -79.921813,
					placeID: "wof:101718465",
					metadata: { resolver_name: "Monongahela", resolver_country: "US" },
				}),
			],
		}
	}

	function interpolatedTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({
					tag: "street",
					value: "Baird Street",
					children: [node({ tag: "house_number", value: "130" })],
					metadata: {
						resolution_tier: "interpolated",
						interpolated_point: { lat: 40.1684, lon: -79.9153, source: "tiger", release: "2025" },
						uncertainty_m: 35,
					},
				}),
			],
		}
	}

	function streetCentroidTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({
					tag: "street",
					value: "Baird Street",
					metadata: {
						resolution_tier: "street",
						street_centroid: { lat: 40.1685, lon: -79.9154 },
						uncertainty_m: 120,
					},
				}),
			],
		}
	}

	function venueTree(raw: string): AddressTree {
		return {
			raw,
			roots: [
				node({
					tag: "venue",
					value: "Carroll Township Municipal Building",
					lat: 40.168456,
					lon: -79.915367,
					metadata: { landmark_sitelinks: 1, resolver_name: "Carroll Township Municipal Building" },
				}),
			],
		}
	}

	function makeFixture(resolve: (raw: string) => AddressTree) {
		const parsedInputs: string[] = []
		const resolvedRaws: string[] = []

		const classifier: GeocodeClassifier = {
			parse: async (text) => {
				parsedInputs.push(text)

				return { raw: text, roots: [node({ tag: "street", value: text })] }
			},
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree) => {
				resolvedRaws.push(tree.raw)

				return resolve(tree.raw)
			},
		}

		return { classifier, resolver, parsedInputs, resolvedRaws }
	}

	it("accepts the retry when splitting improves admin to address_point and records provenance", async () => {
		const { classifier, resolver, parsedInputs, resolvedRaws } = makeFixture((raw) =>
			raw === splitInput ? addressPointTree(raw) : adminTree(raw)
		)

		// `parsedTree` mirrors GeocodeSession.geocode, so the retry must re-parse the rewritten input.
		const result = GeocodeResultSchema.parse(
			await geocodeAddress(rawGlued, {
				classifier,
				resolver,
				placeCountry: "none",
				parsedTree: adminTree(rawGlued),
			})
		)

		expect(parsedInputs).toEqual([splitInput])
		expect(resolvedRaws).toEqual([rawGlued, splitInput])
		expect(result.input).toBe(rawGlued)
		expect(result.resolution_tier).toBe("address_point")
		expect(result.lat).toBe(40.16846)
		expect(result.lon).toBe(-79.915337)
		expect(result.house_number).toBe("130")
		expect(result.street).toBe("Baird Street")

		expect(result.input_rewrite).toEqual({
			kind: "glued_house_number",
			from: rawGlued,
			to: splitInput,
		})
	})

	it("accepts the retry when splitting improves postcode to interpolated or unresolved to street", async () => {
		const interpFixture = makeFixture((raw) => (raw === splitInput ? interpolatedTree(raw) : postcodeTree(raw)))

		const interpResult = await geocodeAddress(rawGlued, {
			classifier: interpFixture.classifier,
			resolver: interpFixture.resolver,
			placeCountry: "none",
		})

		expect(interpResult.resolution_tier).toBe("interpolated")
		expect(interpResult.input).toBe(rawGlued)

		expect(interpResult.input_rewrite).toEqual({
			kind: "glued_house_number",
			from: rawGlued,
			to: splitInput,
		})

		const streetFixture = makeFixture((raw) => (raw === splitInput ? streetCentroidTree(raw) : unresolvedTree(raw)))

		const streetResult = await geocodeAddress(rawGlued, {
			classifier: streetFixture.classifier,
			resolver: streetFixture.resolver,
			placeCountry: "none",
		})

		expect(streetResult.resolution_tier).toBe("street")

		expect(streetResult.input_rewrite).toEqual({
			kind: "glued_house_number",
			from: rawGlued,
			to: splitInput,
		})
	})

	it("rejects the retry when the retry stays coarse (admin, postcode, or unresolved)", async () => {
		for (const [label, firstTree, retryTree] of [
			["admin -> admin", adminTree, adminTree],
			["admin -> postcode", adminTree, postcodeTree],
			["unresolved -> admin", unresolvedTree, adminTree],
		] as const) {
			const { classifier, resolver, resolvedRaws } = makeFixture((raw) =>
				raw === splitInput ? retryTree(raw) : firstTree(raw)
			)

			const result = await geocodeAddress(rawGlued, {
				classifier,
				resolver,
				placeCountry: "none",
			})

			expect(resolvedRaws, label).toEqual([rawGlued, splitInput])
			expect(result.input_rewrite, label).toBeUndefined()
			expect(result.resolution_tier, label).toBe("admin")
		}
	})

	it("skips the retry when the initial result is already finer than coarse", async () => {
		for (const [label, fineTree] of [
			["address_point", addressPointTree],
			["interpolated", interpolatedTree],
			["street", streetCentroidTree],
			["venue", venueTree],
		] as const) {
			const { classifier, resolver, parsedInputs } = makeFixture((raw) => fineTree(raw))

			const result = await geocodeAddress(rawGlued, {
				classifier,
				resolver,
				placeCountry: "none",
			})

			expect(parsedInputs, label).toEqual([rawGlued])
			expect(result.input_rewrite, label).toBeUndefined()
		}
	})

	it("skips the retry for intact unit suffixes, ordinals, and French repetition indexes", async () => {
		for (const intact of ["12A Main St", "1st Ave", "3bis Rue des Lyonnais"]) {
			const { classifier, resolver, parsedInputs } = makeFixture((raw) => adminTree(raw))

			const result = await geocodeAddress(intact, {
				classifier,
				resolver,
				placeCountry: "none",
			})

			expect(parsedInputs, intact).toEqual([intact])
			expect(result.input_rewrite, intact).toBeUndefined()
		}
	})
})

describe("geocodeAddress with extentAdminWinner (#3508)", () => {
	const places: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_977_539,
			name: "New York",
			placetype: "locality",
			country: "US",
			lat: 40.68295,
			lon: -73.9708,
			score: 6.9,
			bbox: { minLat: 40.496134, maxLat: 40.915533, minLon: -74.255591, maxLon: -73.700009 },
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 554_785_745,
			name: "10112",
			placetype: "postalcode",
			country: "US",
			lat: 40.759167,
			lon: -73.979668,
			score: 5,
			bbox: { minLat: 40.758436, maxLat: 40.759899, minLon: -73.980886, maxLon: -73.97845 },
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_974_973,
			name: "Tonopah",
			placetype: "locality",
			country: "US",
			lat: 38.082202,
			lon: -117.227635,
			score: 3.4,
			bbox: { minLat: 38.047894, maxLat: 38.15232, minLon: -117.315655, maxLon: -117.186046 },
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 554_751_569,
			name: "89049",
			placetype: "postalcode",
			country: "US",
			lat: 38.364434,
			lon: -116.261483,
			score: 5,
			bbox: { minLat: 37.863911, maxLat: 39.161793, minLon: -117.625891, maxLon: -115.421581 },
		},
	]

	const resolver = createWOFResolver({
		async findPlace(query) {
			const needle = query.text.trim().toLowerCase()
			const types = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return places.filter((p) => {
				if (p.name.toLowerCase() !== needle) return false

				if (types && !types.includes(p.placetype)) return false

				if (query.country && p.country && p.country.toUpperCase() !== query.country.toUpperCase()) return false

				return true
			})
		},
	})

	function classifierFor(tree: AddressTree): GeocodeClassifier {
		return { parse: async () => tree }
	}

	it("switches Rockefeller 10112 from New York locality to 10112 postcode with admin_choice when enabled", async () => {
		const input = "30 Rockefeller Plaza, New York, NY 10112"

		const tree: AddressTree = {
			raw: input,
			roots: [
				node({ tag: "venue", value: "30 Rockefeller Plaza" }),
				node({ tag: "locality", value: "New York" }),
				node({ tag: "postcode", value: "10112" }),
			],
		}

		const off = GeocodeResultSchema.parse(
			await geocodeAddress(input, {
				classifier: classifierFor(tree),
				resolver,
				placeCountry: "none",
				defaultCountry: { country: "US", source: "caller" },
				extentAdminWinner: false,
			})
		)

		const on = GeocodeResultSchema.parse(
			await geocodeAddress(input, {
				classifier: classifierFor(tree),
				resolver,
				placeCountry: "none",
				defaultCountry: { country: "US", source: "caller" },
				extentAdminWinner: true,
			})
		)

		expect(off.resolution_tier).toBe("admin")
		expect(off.lat).toBeCloseTo(40.68295, 5)
		expect(off.admin_choice).toBeNull()

		expect(on.resolution_tier).toBe("postcode")
		expect(on.lat).toBeCloseTo(40.759167, 5)
		expect(on.lon).toBeCloseTo(-73.979668, 5)

		expect(on.admin_choice).toMatchObject({
			chosen_tier: "postcode",
			chosen_name: "10112",
			over_tier: "locality",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})
	})

	it("preserves Tonopah locality inside 89049 with admin_choice when enabled", async () => {
		const input = "Clown Motel, 521 N Main St, Tonopah, NV 89049"

		const tree: AddressTree = {
			raw: input,
			roots: [
				node({ tag: "venue", value: "Clown Motel" }),
				node({ tag: "house_number", value: "521" }),
				node({ tag: "street", value: "N Main St" }),
				node({ tag: "locality", value: "Tonopah" }),
				node({ tag: "postcode", value: "89049" }),
			],
		}

		const off = GeocodeResultSchema.parse(
			await geocodeAddress(input, {
				classifier: classifierFor(tree),
				resolver,
				placeCountry: "none",
				defaultCountry: { country: "US", source: "caller" },
				extentAdminWinner: false,
			})
		)

		const on = GeocodeResultSchema.parse(
			await geocodeAddress(input, {
				classifier: classifierFor(tree),
				resolver,
				placeCountry: "none",
				defaultCountry: { country: "US", source: "caller" },
				extentAdminWinner: true,
			})
		)

		// Under baseline, applyPostcodeConsistency overwrites Tonopah's point with 89049's centroid.
		expect(off.resolution_tier).toBe("admin")
		expect(off.lat).toBeCloseTo(38.364434, 5)
		expect(off.admin_choice).toBeNull()

		expect(on.resolution_tier).toBe("admin")
		expect(on.lat).toBeCloseTo(38.082202, 5)
		expect(on.lon).toBeCloseTo(-117.227635, 5)

		expect(on.admin_choice).toMatchObject({
			chosen_tier: "locality",
			chosen_name: "Tonopah",
			over_tier: "postcode",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})
	})
})
