// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import {
	buildOGCBuildingBlockBundle,
	buildOGCBuildingBlockOpenAPI,
	buildOGCBuildingBlockSchemas,
	createOGCApp,
	geocodeSearchHits,
	JSON_SCHEMA_2020_12_DIALECT,
	OGC_BUILDING_BLOCK_ID,
	OGC_BUILDING_BLOCK_VERSION,
	OGCCollectionID,
	type OGCSearchFeature,
	OGCSearchFeatureSchema,
	type OGCSearchResponse,
	OGCSearchResponseSchema,
	serializeOGCBuildingBlockFiles,
	writeOGCBuildingBlockBundle,
} from "#index"

const OPENAPI_31_ONLY_KEYS = new Set(["identifier", "jsonSchemaDialect", "webhooks", "prefixItems", "const"])

function openAPI31OnlyPaths(node: unknown, path = ""): string[] {
	if (Array.isArray(node)) return node.flatMap((item, index) => openAPI31OnlyPaths(item, `${path}/${index}`))

	if (node == null || typeof node !== "object") return []

	return Object.entries(node).flatMap(([key, value]) => {
		const here = `${path}/${key}`
		const own = OPENAPI_31_ONLY_KEYS.has(key) || (key === "type" && Array.isArray(value)) ? [here] : []

		return [...own, ...openAPI31OnlyPaths(value, here)]
	})
}

/**
 * Minimal Draft 2020-12 JSON Schema structural validator covering `$ref` (`#/$defs/...`), object,
 * array, required, properties, additionalProperties, enum, const, type, and nullable unions.
 */
function validateAgainstJSONSchema(
	schema: Record<string, unknown>,
	value: unknown,
	path = "$",
	root: Record<string, unknown> = schema
): string[] {
	if (typeof schema["$ref"] === "string") {
		const ref = schema["$ref"]
		const match = /^#\/\$defs\/(.+)$/u.exec(ref)

		if (!match) return [`${path}: unsupported $ref ${ref}`]

		const defs = root["$defs"] as Record<string, Record<string, unknown>> | undefined
		const target = defs?.[match[1]!]

		if (!target) return [`${path}: unresolved $ref ${ref}`]

		return validateAgainstJSONSchema(target, value, path, root)
	}

	const errors: string[] = []

	if ("const" in schema && value !== schema["const"]) {
		errors.push(`${path}: expected const ${stringifyJSON(schema["const"])}, got ${stringifyJSON(value)}`)
	}

	if (Array.isArray(schema["enum"]) && !schema["enum"].includes(value)) {
		errors.push(`${path}: value ${stringifyJSON(value)} not in enum ${stringifyJSON(schema["enum"])}`)
	}

	if (Array.isArray(schema["anyOf"])) {
		const branches = schema["anyOf"] as Record<string, unknown>[]

		if (!branches.some((branch) => validateAgainstJSONSchema(branch, value, path, root).length === 0)) {
			errors.push(`${path}: value ${stringifyJSON(value)} matched no anyOf branch`)
		}

		return errors
	}

	const expectedType = schema["type"]

	if (expectedType != null) {
		const allowed = Array.isArray(expectedType) ? (expectedType as string[]) : [expectedType as string]
		const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value

		const matches = allowed.some((type) =>
			type === "integer" ? typeof value === "number" && Number.isInteger(value) : actual === type
		)

		if (!matches) {
			errors.push(`${path}: expected type ${allowed.join("|")}, got ${actual}`)

			return errors
		}
	}

	if (value != null && typeof value === "object" && !Array.isArray(value)) {
		const record = value as Record<string, unknown>
		const required = (schema["required"] as string[] | undefined) ?? []
		const properties = (schema["properties"] as Record<string, Record<string, unknown>> | undefined) ?? {}

		for (const key of required) {
			if (!(key in record)) {
				errors.push(`${path}.${key}: missing required property`)
			}
		}

		for (const [key, child] of Object.entries(record)) {
			const propSchema = properties[key]

			if (propSchema) {
				errors.push(...validateAgainstJSONSchema(propSchema, child, `${path}.${key}`, root))
			} else if (schema["additionalProperties"] && typeof schema["additionalProperties"] === "object") {
				errors.push(
					...validateAgainstJSONSchema(
						schema["additionalProperties"] as Record<string, unknown>,
						child,
						`${path}.${key}`,
						root
					)
				)
			} else if (schema["additionalProperties"] === false) {
				errors.push(`${path}.${key}: unexpected property`)
			}
		}
	}

	if (Array.isArray(value)) {
		const prefixItems = schema["prefixItems"] as Record<string, unknown>[] | undefined
		const itemsSchema = schema["items"] as Record<string, unknown> | undefined

		if (prefixItems) {
			for (const [index, tupleSchema] of prefixItems.entries()) {
				if (index < value.length) {
					errors.push(...validateAgainstJSONSchema(tupleSchema, value[index], `${path}[${index}]`, root))
				}
			}
		} else if (itemsSchema && typeof itemsSchema === "object") {
			for (const [index, element] of value.entries()) {
				errors.push(...validateAgainstJSONSchema(itemsSchema, element, `${path}[${index}]`, root))
			}
		}
	}

	return errors
}

function sampleGeocodeResult(fields: Partial<GeocodeResult> & Pick<GeocodeResult, "input">): GeocodeResult {
	return {
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: null,
		lon: null,
		resolution_tier: "admin",
		epistemic_status: "observed",
		derivation: null,
		entity: null,
		rooftop: null,
		coordinate_source: null,
		uncertainty_m: null,
		locality: null,
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: null,
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...fields,
	}
}

describe("OGC Building Block schema bundle and OpenAPI reference profile", () => {
	test("emits Draft 2020-12 JSON Schemas covering ISO 19160 properties, placement, snapshot date, external IDs, positions, and all collections", () => {
		const schemas = buildOGCBuildingBlockSchemas()

		for (const doc of [schemas.feature, schemas.featureCollection, schemas.properties, schemas.components]) {
			expect(doc["$schema"]).toBe(JSON_SCHEMA_2020_12_DIALECT)
			expect(typeof doc["$id"]).toBe("string")
		}

		const props = schemas.properties["properties"] as Record<string, Record<string, unknown>>

		for (const field of [
			"display_name",
			"score",
			"collection_id",
			"source_record_id",
			"external_ids",
			"placement",
			"source_snapshot_date",
			"components",
			"iso19160_4",
			"positions",
			"altitude_bounds_m",
		]) {
			expect(props[field], `missing property ${field}`).toBeDefined()
		}

		expect(props["collection_id"]?.["enum"]).toEqual(Object.values(OGCCollectionID))
		expect(props["collection_id"]?.["enum"]).toContain("venues")
		expect(props["collection_id"]?.["enum"]).toContain("digipin")
		expect(props["collection_id"]?.["enum"]).toContain("spatial-id")

		const componentProps = schemas.components["properties"] as Record<string, Record<string, unknown>>

		for (const field of [
			"house_number",
			"street",
			"unit",
			"building_name",
			"building_number",
			"venue",
			"po_box",
			"dependent_locality",
			"locality",
			"subregion",
			"region",
			"postcode",
			"country_code",
		]) {
			expect(componentProps[field], `missing component property ${field}`).toBeDefined()
		}
	})

	test("emits OpenAPI 3.0.3 (strictly 3.0-clean) and 3.1.0 profiles documenting venues, digipin, and Features Part 1 items routes", () => {
		const { v30, v31 } = buildOGCBuildingBlockOpenAPI({ baseURL: "https://ogc.example.org/" })

		expect(v30.openapi).toBe("3.0.3")
		expect(openAPI31OnlyPaths(v30)).toEqual([])
		expect(v31["openapi"]).toBe("3.1.0")
		expect(v30.servers).toEqual([{ url: "https://ogc.example.org/" }])

		const paths30 = Object.keys(v30.paths ?? {})

		expect(paths30).toEqual(
			expect.arrayContaining([
				"/",
				"/conformance",
				"/api",
				"/collections",
				"/collections/{collectionId}",
				"/collections/{collectionId}/items",
				"/collections/{collectionId}/items/{featureId}",
				"/search",
			])
		)

		const searchParams =
			(v30.paths?.["/search"]?.get?.parameters as Array<{ name: string }> | undefined)?.map(({ name }) => name) ?? []

		expect(searchParams).toEqual(
			expect.arrayContaining([
				"q",
				"limit",
				"bbox",
				"include_positions",
				"include_iso19160_4",
				"position_preference",
				"venues[version]",
				"venues[relevance]",
				"digipin[version]",
				"digipin[relevance]",
				"spatial-id[version]",
				"spatial-id[relevance]",
			])
		)

		const components30 = (v30.components as { schemas?: Record<string, unknown> } | undefined)?.schemas ?? {}

		expect(Object.keys(components30)).toEqual(
			expect.arrayContaining([
				"OGCSearchFeature",
				"OGCSearchProperties",
				"OGCSearchComponents",
				"OGCSearchResponse",
				"OGCCollection",
				"OGCCollections",
			])
		)

		// Default profile keeps opt-in DGGS routes omitted.
		expect(paths30.some((path) => path.startsWith("/dggs"))).toBe(false)
	})

	test("emits OpenAPI 3.0.3 (strictly 3.0-clean) and 3.1.0 profiles with DGGS routes when serveDGGS is enabled", () => {
		const { v30, v31 } = buildOGCBuildingBlockOpenAPI({
			baseURL: "https://ogc.example.org/",
			serveDGGS: true,
		})

		expect(v30.openapi).toBe("3.0.3")
		expect(openAPI31OnlyPaths(v30)).toEqual([])
		expect(v31["openapi"]).toBe("3.1.0")

		const paths30 = Object.keys(v30.paths ?? {})

		expect(paths30).toEqual(expect.arrayContaining(["/dggs", "/dggs/{dggrsId}", "/dggs/{dggrsId}/zones/{zoneId}"]))

		expect(Object.keys((v31["paths"] as Record<string, unknown> | undefined) ?? {})).toEqual(
			expect.arrayContaining(["/dggs", "/dggs/{dggrsId}", "/dggs/{dggrsId}/zones/{zoneId}"])
		)
	})

	test("validates projected /search GeoJSON features (address, venue, DIGIPIN) against emitted Draft 2020-12 JSON Schemas", async () => {
		const bundle = buildOGCBuildingBlockBundle()

		expect(bundle.bblock.itemIdentifier).toBe(OGC_BUILDING_BLOCK_ID)
		expect(bundle.bblock.version).toBe(OGC_BUILDING_BLOCK_VERSION)
		expect(bundle.bblock.itemClass).toBe("schema")
		expect(bundle.collections).toEqual(Object.values(OGCCollectionID))

		const addressHits = geocodeSearchHits(
			sampleGeocodeResult({
				input: "Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ",
				lat: 51.50122,
				lon: -0.14122,
				resolution_tier: "address_point",
				house_number: "42",
				street: "Fictional Way",
				unit: "Flat 2",
				locality: "Testminster",
				postcode: "SW1A 9ZZ",
				countryCode: "GB",
				placement: "entrance",
				rooftop: {
					localityNorm: "testminster",
					postcode: "SW1A 9ZZ",
					placement: "entrance",
					sourceRecordID: "100099900002",
					externalIDs: { uprn: "100099900002", usrn: "99000421" },
				},
				positions: [
					{
						lat: 51.50122,
						lon: -0.14122,
						placement: "entrance",
						rawPlacement: "entrée",
						source: "os-addressbase:gb",
						authority: "os",
						unit: "Flat 2",
						distanceM: 0,
						chosen: true,
					},
				],
				coordinate_source: {
					source: "os-addressbase:gb",
					release: "2026-12-01",
					source_snapshot_date: "2026-11-30",
				},
			})
		)

		const venueHits = geocodeSearchHits(
			sampleGeocodeResult({
				input: "Tate Modern, London",
				lat: 51.5076,
				lon: -0.0994,
				resolution_tier: "venue",
				venue: "Tate Modern",
				locality: "London",
				countryCode: "GB",
				entity: { name: "Tate Modern", categoryID: "museum", confidence: 0.99, country: "GB" },
				coordinate_source: { source: "overture:places", release: "2026-11-18", source_snapshot_date: "2026-11-18" },
			})
		)

		const digipinHits = geocodeSearchHits(
			sampleGeocodeResult({
				input: "39J-49L-L8T4",
				lat: 28.622788,
				lon: 77.213033,
				resolution_tier: "digipin",
				epistemic_status: "derived",
			})
		)

		const spatialIDHits = geocodeSearchHits(
			sampleGeocodeResult({
				input: "20/0/931389/412906",
				lat: 35.681236,
				lon: 139.767125,
				altitude_m: 16,
				altitude_bounds_m: [0, 32],
				resolution_tier: "spatial_id",
				epistemic_status: "derived",
			})
		)

		const app = createOGCApp({
			collections: Object.values(OGCCollectionID).map((id) => ({ id, regions: null })),
			search: async () => [...addressHits, ...venueHits, ...digipinHits, ...spatialIDHits],
		})

		const response = await app.request("/search?q=test&include_positions=true")
		expect(response.status).toBe(200)
		const body = (await response.json()) as OGCSearchResponse

		expect(() => OGCSearchResponseSchema.parse(body)).not.toThrow()
		expect(validateAgainstJSONSchema(bundle.schemas.featureCollection, body)).toEqual([])
		expect(body.features).toHaveLength(4)

		expect(body.features.map((feature) => feature.properties.kind)).toEqual([
			"address",
			"address",
			"grid_reference",
			"grid_reference",
		])

		// 2D features keep 2-element coordinates and omit altitude_bounds_m.
		expect(body.features[0]?.geometry.coordinates).toHaveLength(2)
		expect(body.features[0]?.properties.altitude_bounds_m).toBeUndefined()
		expect(body.features[2]?.geometry.coordinates).toHaveLength(2)
		expect(body.features[2]?.properties.altitude_bounds_m).toBeUndefined()
		// 3D Spatial ID feature emits [lon, lat, altitude_m] and altitude_bounds_m.
		expect(body.features[3]?.geometry.coordinates).toEqual([139.767125, 35.681236, 16])
		expect(body.features[3]?.properties.altitude_bounds_m).toEqual([0, 32])
		expect(body.features[3]?.properties.collection_id).toBe(OGCCollectionID.SpatialID)

		for (const feature of body.features as OGCSearchFeature[]) {
			expect(() => OGCSearchFeatureSchema.parse(feature)).not.toThrow()
			expect(validateAgainstJSONSchema(bundle.schemas.feature, feature)).toEqual([])
			expect(validateAgainstJSONSchema(bundle.schemas.properties, feature.properties)).toEqual([])

			if (feature.properties.components) {
				expect(validateAgainstJSONSchema(bundle.schemas.components, feature.properties.components)).toEqual([])
			}
		}

		// Negative check: invalid placement fails the emitted JSON Schema.
		const invalidFeature = {
			...body.features[0],
			properties: { ...body.features[0]!.properties, placement: "bogus" },
		}

		expect(validateAgainstJSONSchema(bundle.schemas.feature, invalidFeature).length).toBeGreaterThan(0)
	})

	test("serializes and writes bblock.json, schema.json, schema.yaml, and OpenAPI 3.0/3.1 files", async () => {
		const bundle = buildOGCBuildingBlockBundle()
		const serialized = serializeOGCBuildingBlockFiles(bundle)

		expect(Object.keys(serialized)).toEqual([
			"bblock.json",
			"schema.json",
			"schema.yaml",
			"search-response.schema.json",
			"search-properties.schema.json",
			"components.schema.json",
			"openapi-3.0.json",
			"openapi-3.1.json",
		])

		expect(serialized["schema.yaml"]).toContain(`"$schema": ${JSON_SCHEMA_2020_12_DIALECT}`)
		expect(serialized["schema.yaml"]).toContain("source_record_id:")
		expect(serialized["schema.yaml"]).toContain("source_snapshot_date:")
		expect(serialized["schema.yaml"]).toContain("components:")
		expect(serialized["schema.yaml"]).toContain("kind:")
		expect(serialized["schema.yaml"]).toContain("AddressPlacement:")
		expect(serialized["schema.yaml"]).toContain("AddressPosition:")

		await using scratch = await temporaryDirectory("ogc-bblock-")
		const written = await writeOGCBuildingBlockBundle(scratch.path("bblock"))

		expect(written).toHaveLength(8)

		const metadata = await readLocalJSONFile<{ itemIdentifier: string; version: string }>(
			scratch.path("bblock", "bblock.json")
		)

		expect(metadata.itemIdentifier).toBe(OGC_BUILDING_BLOCK_ID)
		expect(metadata.version).toBe(OGC_BUILDING_BLOCK_VERSION)

		const yamlText = await readLocalTextFile(scratch.path("bblock", "schema.yaml"))

		expect(yamlText).toBe(serialized["schema.yaml"])
	})
})
