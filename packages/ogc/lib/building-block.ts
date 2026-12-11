// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Versioned OGC Building Block schema bundle and OpenAPI 3.0/3.1 reference profiles
 * for Mailwoman's ISO 19160-1 aligned `/search` GeoJSON feature surface.
 *
 * Every JSON Schema Draft 2020-12 document and OpenAPI 3.0/3.1 profile is derived
 * directly from the package's Zod schemas and route table so the published building
 * block cannot drift from the live HTTP responses.
 */

import { emitOpenAPIDocuments, type OpenAPIDocInfo } from "@mailwoman/api-kit"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { prettyJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { z } from "zod"

import { createOGCApp, OGC_DOC_INFO } from "#app"
import { OGCCollectionID } from "#collections"
import type { OGCEngine, OGCItemSource, OGCServedCollection } from "#engine"
import type { OpenAPI30Document } from "#html"
import {
	OGCSearchComponentsSchema,
	OGCSearchFeatureSchema,
	OGCSearchPropertiesSchema,
	OGCSearchResponseSchema,
} from "#schema"

/**
 * Reverse-DNS OGC Building Block identifier for Mailwoman's ISO 19160-1 address search profile.
 *
 * @public
 */
export const OGC_BUILDING_BLOCK_ID = "post.mailwoman.ogc.address-search"

/**
 * Semantic version of the emitted OGC Building Block schema bundle.
 *
 * @public
 */
export const OGC_BUILDING_BLOCK_VERSION = "1.0.0"

/**
 * Canonical base URI under which versioned JSON Schema files are identified.
 *
 * @public
 */
export const OGC_BUILDING_BLOCK_BASE_URI = "https://mailwoman.post/schemas/ogc/building-block"

/**
 * JSON Schema Draft 2020-12 meta-schema URI.
 *
 * @public
 */
export const JSON_SCHEMA_2020_12_DIALECT = "https://json-schema.org/draft/2020-12/schema"

/**
 * Reference citation entry in an OGC Building Block `bblock.json` descriptor.
 *
 * @public
 */
export interface OGCBuildingBlockSource {
	title: string
	link: string
}

/**
 * OGC Building Blocks `bblock.json` metadata descriptor.
 *
 * @public
 */
export interface OGCBuildingBlockMetadata {
	itemIdentifier: string
	name: string
	abstract: string
	status: "under-development" | "stable"
	dateTimeAddition: string
	dateOfLastChange: string
	itemClass: "schema"
	register: string
	version: string
	packageVersion: string
	tags: readonly string[]
	dependsOn: readonly string[]
	sources: readonly OGCBuildingBlockSource[]
	schema: {
		"application/json": string
		"application/yaml": string
	}
}

/**
 * Options for building the OGC Building Block schema and OpenAPI reference bundle.
 *
 * @public
 */
export interface OGCBuildingBlockOptions {
	/**
	 * Public service base URL stamped into the OpenAPI `servers` list.
	 */
	baseURL?: string
	/**
	 * Collections documented in the OpenAPI reference profile.
	 *
	 * @defaultValue Every collection declared in {@link OGCCollectionID}.
	 */
	collections?: readonly OGCCollectionID[]
	/**
	 * Include OGC API Features Part 1 `/items` routes in the emitted OpenAPI reference profile.
	 *
	 * @defaultValue `true`
	 */
	serveItems?: boolean
	/**
	 * Include opt-in OGC API - DGGS Part 1 `/dggs` routes in the emitted OpenAPI reference profile.
	 *
	 * @defaultValue `false`
	 */
	serveDGGS?: boolean
	/**
	 * Base URI prefix for `$id` fields in emitted JSON Schema Draft 2020-12 documents.
	 *
	 * @defaultValue `${OGC_BUILDING_BLOCK_BASE_URI}/v${OGC_BUILDING_BLOCK_VERSION}`
	 */
	schemaBaseURI?: string
}

/**
 * Draft 2020-12 JSON Schema documents included in the OGC Building Block bundle.
 *
 * @public
 */
export interface OGCBuildingBlockSchemas {
	feature: Record<string, unknown>
	featureCollection: Record<string, unknown>
	properties: Record<string, unknown>
	components: Record<string, unknown>
}

/**
 * Complete versioned OGC Building Block bundle combining `bblock.json`, JSON Schema
 * Draft 2020-12 definitions, and OpenAPI 3.0/3.1 reference profiles.
 *
 * @public
 */
export interface OGCBuildingBlockBundle {
	version: string
	packageVersion: string
	collections: readonly OGCCollectionID[]
	bblock: OGCBuildingBlockMetadata
	schemas: OGCBuildingBlockSchemas
	openapi: {
		v30: OpenAPI30Document
		v31: Record<string, unknown>
	}
}

const REFERENCE_ITEM_SOURCE: OGCItemSource = {
	page: async () => [],
	item: async () => null,
}

const DEFAULT_BUILDING_BLOCK_SOURCES: readonly OGCBuildingBlockSource[] = [
	{
		title: "ISO 19160-1:2015 Addressing — Part 1: Conceptual model",
		link: "https://www.iso.org/standard/61710.html",
	},
	{
		title: "OGC API - Common - Part 1: Core (OGC 19-072)",
		link: "https://docs.ogc.org/is/19-072/19-072.html",
	},
	{
		title: "OGC API - Common - Part 2: Geospatial Data (OGC 20-024)",
		link: "https://www.opengis.net/doc/is/ogcapi-common-2/1.0",
	},
	{
		title: "OGC API - Features - Part 1: Core (OGC 17-069r4)",
		link: "https://docs.ogc.org/is/17-069r4/17-069r4.html",
	},
]

function toDraft202012Schema(
	schema: z.ZodType,
	metadata: { id: string; title: string; description: string }
): Record<string, unknown> {
	const emitted = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown>

	return {
		$schema: JSON_SCHEMA_2020_12_DIALECT,
		$id: metadata.id,
		title: metadata.title,
		description: metadata.description,
		...emitted,
	}
}

/**
 * Emits JSON Schema Draft 2020-12 documents for Mailwoman's ISO 19160-1 aligned `/search`
 * GeoJSON feature, feature collection, properties, and structured components.
 *
 * @public
 */
export function buildOGCBuildingBlockSchemas(
	schemaBaseURI = `${OGC_BUILDING_BLOCK_BASE_URI}/v${OGC_BUILDING_BLOCK_VERSION}`
): OGCBuildingBlockSchemas {
	const base = schemaBaseURI.replace(/\/+$/u, "")

	return {
		feature: toDraft202012Schema(OGCSearchFeatureSchema, {
			id: `${base}/schema.json`,
			title: "Mailwoman ISO 19160-1 Address Search Feature",
			description:
				"GeoJSON Point Feature returned by Mailwoman `/search`, carrying ISO 19160-1 structured address components, coordinate placement class, dataset snapshot date, and external register identifiers.",
		}),
		featureCollection: toDraft202012Schema(OGCSearchResponseSchema, {
			id: `${base}/search-response.schema.json`,
			title: "Mailwoman ISO 19160-1 Address Search FeatureCollection",
			description:
				"GeoJSON FeatureCollection returned by Mailwoman `/search`, with `timeStamp`, `links`, `numberReturned`, and ISO 19160-1 aligned features.",
		}),
		properties: toDraft202012Schema(OGCSearchPropertiesSchema, {
			id: `${base}/search-properties.schema.json`,
			title: "Mailwoman Address Search Feature Properties",
			description:
				"Properties object of one `/search` GeoJSON Feature, including `collection_id`, `kind`, `placement`, `source_snapshot_date`, `source_record_id`, `external_ids`, `components`, and opt-in `positions`.",
		}),
		components: toDraft202012Schema(OGCSearchComponentsSchema, {
			id: `${base}/components.schema.json`,
			title: "Mailwoman ISO 19160-1 Structured Address Components",
			description:
				"Structured ISO 19160-1 aligned address components (`house_number`, `street`, `unit`, `building_name`, `building_number`, `venue`, `po_box`, `dependent_locality`, `locality`, `subregion`, `region`, `postcode`, `country_code`).",
		}),
	}
}

/**
 * Emits OpenAPI 3.0.3 and 3.1.0 reference documents for `@mailwoman/ogc` covering the
 * requested collections (by default every collection, including `venues` and `digipin`).
 *
 * @public
 */
export function buildOGCBuildingBlockOpenAPI(options: OGCBuildingBlockOptions = {}): {
	v30: OpenAPI30Document
	v31: Record<string, unknown>
} {
	const collectionIDs = options.collections ?? Object.values(OGCCollectionID)
	const serveItems = options.serveItems ?? true
	const serveDGGS = options.serveDGGS === true

	const collections: OGCServedCollection[] = collectionIDs.map((id) => ({
		id,
		regions: null,
		...(serveItems && (id === OGCCollectionID.Places || id === OGCCollectionID.Postcodes)
			? { items: REFERENCE_ITEM_SOURCE }
			: {}),
	}))

	const referenceEngine: OGCEngine = {
		collections,
		search: async () => [],
	}

	const app = createOGCApp(referenceEngine, {
		baseURL: options.baseURL,
		serveItems,
		serveDGGS,
	})

	const baseDocInfo: OpenAPIDocInfo = serveDGGS
		? {
				...OGC_DOC_INFO,
				tags: [
					...(OGC_DOC_INFO.tags ?? []),
					{ name: "dggs", description: "Opt-in read-only OGC API - DGGS Part 1 discrete global grid resources." },
				],
			}
		: OGC_DOC_INFO

	const docInfo: OpenAPIDocInfo = options.baseURL
		? { ...baseDocInfo, servers: [{ url: options.baseURL }] }
		: baseDocInfo

	const documents = emitOpenAPIDocuments(app, docInfo)

	return {
		v30: documents.v30 as OpenAPI30Document,
		v31: documents.v31 as Record<string, unknown>,
	}
}

/**
 * Builds the complete versioned OGC Building Block bundle (`bblock.json`, JSON Schema
 * 2020-12 schemas, and OpenAPI 3.0/3.1 reference profiles) from live package definitions.
 *
 * @public
 */
export function buildOGCBuildingBlockBundle(options: OGCBuildingBlockOptions = {}): OGCBuildingBlockBundle {
	const collections = options.collections ?? Object.values(OGCCollectionID)

	const schemaBaseURI = (
		options.schemaBaseURI ?? `${OGC_BUILDING_BLOCK_BASE_URI}/v${OGC_BUILDING_BLOCK_VERSION}`
	).replace(/\/+$/u, "")

	const schemas = buildOGCBuildingBlockSchemas(schemaBaseURI)
	const openapi = buildOGCBuildingBlockOpenAPI({ ...options, collections })

	const bblock: OGCBuildingBlockMetadata = {
		itemIdentifier: OGC_BUILDING_BLOCK_ID,
		name: "Mailwoman ISO 19160 Address Search Feature",
		abstract:
			"GeoJSON Point Feature and OpenAPI 3.0/3.1 reference profile for ISO 19160-1 aligned address geocoding over OGC API Common and Features, including result kind (`address` vs `grid_reference`), `legal` and `functional` response profiles, placement classes, dataset snapshot dates, external identifiers, structured components, venues, and DIGIPIN collections.",
		status: "under-development",
		dateTimeAddition: "2026-12-10T00:00:00Z",
		dateOfLastChange: "2026-12-10",
		itemClass: "schema",
		register: "mailwoman-ogc",
		version: OGC_BUILDING_BLOCK_VERSION,
		packageVersion: OGC_DOC_INFO.version,
		tags: ["addressing", "iso-19160", "geojson", "ogc-api-features", "geocoding"],
		dependsOn: ["ogc.geo.features.feature"],
		sources: DEFAULT_BUILDING_BLOCK_SOURCES,
		schema: {
			"application/json": `${schemaBaseURI}/schema.json`,
			"application/yaml": `${schemaBaseURI}/schema.yaml`,
		},
	}

	return {
		version: OGC_BUILDING_BLOCK_VERSION,
		packageVersion: OGC_DOC_INFO.version,
		collections,
		bblock,
		schemas,
		openapi,
	}
}

const YAML_PLAIN_SAFE = /^[A-Za-z0-9_./:-]+$/u
const YAML_RESERVED = /^(?:true|false|null|yes|no|on|off|~|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)$/iu

function formatYAMLScalar(value: string | number | boolean | null): string {
	if (value === null) return "null"

	if (typeof value === "number" || typeof value === "boolean") return String(value)

	if (value.length && YAML_PLAIN_SAFE.test(value) && !YAML_RESERVED.test(value) && !value.startsWith("-")) {
		return value
	}

	return stringifyJSON(value)
}

function serializeYAMLNode(value: unknown, indent: number): string {
	const pad = " ".repeat(indent)

	if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
		return formatYAMLScalar(value)
	}

	if (Array.isArray(value)) {
		if (!value.length) return "[]"

		return value
			.map((item) => {
				if (item != null && typeof item === "object") {
					const nested = serializeYAMLNode(item, indent + 2)

					if (Array.isArray(item) && !item.length) return `${pad}- []`

					if (!Array.isArray(item) && !Object.keys(item).length) return `${pad}- {}`

					return `${pad}-\n${nested}`
				}

				return `${pad}- ${formatYAMLScalar(item as string | number | boolean | null)}`
			})
			.join("\n")
	}

	const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)

	if (!entries.length) return "{}"

	return entries
		.map(([key, child]) => {
			const formattedKey = formatYAMLScalar(key)

			if (child != null && typeof child === "object") {
				if (Array.isArray(child) && !child.length) return `${pad}${formattedKey}: []`

				if (!Array.isArray(child) && !Object.keys(child).length) return `${pad}${formattedKey}: {}`

				return `${pad}${formattedKey}:\n${serializeYAMLNode(child, indent + 2)}`
			}

			return `${pad}${formattedKey}: ${formatYAMLScalar(child as string | number | boolean | null)}`
		})
		.join("\n")
}

/**
 * Serializes an {@link OGCBuildingBlockBundle} into the file map expected by an
 * OGC Building Blocks register: `bblock.json`, `schema.json`, `schema.yaml`,
 * companion JSON Schemas, and OpenAPI 3.0/3.1 reference documents.
 *
 * @public
 */
export function serializeOGCBuildingBlockFiles(bundle: OGCBuildingBlockBundle): Readonly<Record<string, string>> {
	return {
		"bblock.json": prettyJSON(bundle.bblock, true, 2),
		"schema.json": prettyJSON(bundle.schemas.feature, true, 2),
		"schema.yaml": `${serializeYAMLNode(bundle.schemas.feature, 0)}\n`,
		"search-response.schema.json": prettyJSON(bundle.schemas.featureCollection, true, 2),
		"search-properties.schema.json": prettyJSON(bundle.schemas.properties, true, 2),
		"components.schema.json": prettyJSON(bundle.schemas.components, true, 2),
		"openapi-3.0.json": prettyJSON(bundle.openapi.v30, true, 2),
		"openapi-3.1.json": prettyJSON(bundle.openapi.v31, true, 2),
	}
}

/**
 * Writes the versioned OGC Building Block bundle files into `outDir` and returns the written file paths.
 *
 * @public
 */
export async function writeOGCBuildingBlockBundle(
	outDir: PathBuilderLike,
	options: OGCBuildingBlockOptions = {}
): Promise<string[]> {
	const directory = PathBuilder.from(outDir)

	await makeDirectories(directory)

	const files = serializeOGCBuildingBlockFiles(buildOGCBuildingBlockBundle(options))
	const written: string[] = []

	for (const [name, content] of Object.entries(files)) {
		const target = directory(name)

		await writeLocalTextFile(content, target)
		written.push(target.toString())
	}

	return written
}
