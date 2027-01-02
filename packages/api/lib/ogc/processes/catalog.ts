// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OGC API - Processes 1.0 Core conformance URIs and declarative process descriptions.
 */

import type { APICapability } from "#capabilities"
import type { OGCLink } from "#ogc/schema"

/**
 * OGC API - Processes - Part 1: Core conformance classes implemented by Mailwoman.
 */
export const OGC_PROCESSES_CONFORMANCE_CLASSES = [
	"http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/core",
	"http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/json",
	"http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/oas30",
	"http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/ogc-process-description",
] as const

/**
 * Identifier for one Mailwoman OGC Process.
 */
export type MailwomanProcessID =
	| "parse-address"
	| "geocode"
	| "reverse-geocode"
	| "standardize-address"
	| "format-address"

/**
 * Declarative OGC Process entry linking an OGC process ID to its backing capability and REST path.
 */
export interface ProcessCatalogEntry {
	readonly id: MailwomanProcessID
	readonly title: string
	readonly description: string
	readonly version: string
	readonly capability: APICapability
	readonly nativePath: string
	readonly inputs: Readonly<Record<string, unknown>>
	readonly outputs: Readonly<Record<string, unknown>>
}

/**
 * Every OGC API - Processes 1.0 process exposed over Mailwoman's library capabilities.
 */
export const MAILWOMAN_PROCESS_CATALOG: readonly ProcessCatalogEntry[] = [
	{
		id: "parse-address",
		title: "Parse Address",
		description: "Segment a free-form postal address string into structured components and a decoded address tree.",
		version: "1.0.0",
		capability: "parse",
		nativePath: "/parse",
		inputs: {
			address: {
				title: "Address",
				description: "Free-form postal address string.",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "string", minLength: 1 },
			},
			debug: {
				title: "Debug",
				description: "Include XML diagnostic decode output when true.",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "boolean", default: false },
			},
			input_mode: {
				title: "Input mode",
				description: "Input register mode (`auto`, `formatted`, or `unformatted`).",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string", enum: ["auto", "formatted", "unformatted"], default: "auto" },
			},
		},
		outputs: {
			result: {
				title: "Parsed address",
				description: "Structured address components and decoded tree.",
				schema: { type: "object" },
			},
		},
	},
	{
		id: "geocode",
		title: "Geocode Address",
		description:
			"Resolve a postal address to WGS-84 coordinates, hierarchy, provenance, and optional router access-point hints.",
		version: "1.0.0",
		capability: "geocode",
		nativePath: "/geocode",
		inputs: {
			address: {
				title: "Address",
				description: "Free-form postal address string.",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "string", minLength: 1 },
			},
			include_tree: {
				title: "Include tree",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "boolean", default: false },
			},
			include_positions: {
				title: "Include positions",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "boolean", default: false },
			},
			include_access_hint: {
				title: "Include routable access hint",
				description: "Attach a router-neutral access-point hint derived from placement positions.",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "boolean", default: false },
			},
			access_hint_router: {
				title: "Router payload dialect",
				description: "Optional downstream routing payload (`valhalla`, `graphhopper`, or `osrm`).",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string", enum: ["valhalla", "graphhopper", "osrm"] },
			},
			allow_osm_standardization: {
				title: "Allow OSM standardization",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "boolean", default: false },
			},
		},
		outputs: {
			result: {
				title: "Geocode result",
				description: "Resolved coordinates, resolution tier, hierarchy, and provenance.",
				schema: { type: "object" },
			},
		},
	},
	{
		id: "reverse-geocode",
		title: "Reverse Geocode",
		description: "Resolve a WGS-84 latitude and longitude to its enclosing administrative hierarchy.",
		version: "1.0.0",
		capability: "reverse",
		nativePath: "/reverse",
		inputs: {
			lat: {
				title: "Latitude",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "number", minimum: -90, maximum: 90 },
			},
			lon: {
				title: "Longitude",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "number", minimum: -180, maximum: 180 },
			},
			layers: {
				title: "Layers",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "array", items: { type: "string" } },
			},
			limit: {
				title: "Limit",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "integer", minimum: 1 },
			},
		},
		outputs: {
			result: {
				title: "Reverse geocode result",
				description: "Containment grade and ordered administrative hierarchy.",
				schema: { type: "object" },
			},
		},
	},
	{
		id: "standardize-address",
		title: "Standardize Address",
		description: "Normalize and validate a postal address against national and international postal standards.",
		version: "1.0.0",
		capability: "geocode",
		nativePath: "/standardize",
		inputs: {
			address: {
				title: "Address",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string" },
			},
			components: {
				title: "Components",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "object" },
			},
			country: {
				title: "Country",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string" },
			},
			postal_standard: {
				title: "Postal standard",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string" },
			},
		},
		outputs: {
			result: {
				title: "Standardized address",
				description: "Standardized fields, formatted lines, corrections, and provenance.",
				schema: { type: "object" },
			},
		},
	},
	{
		id: "format-address",
		title: "Format Address",
		description:
			"Render structured address components into country-specific postal lines and optional UPU S42 elements.",
		version: "1.0.0",
		capability: "format",
		nativePath: "/format",
		inputs: {
			components: {
				title: "Components",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "object" },
			},
			country: {
				title: "Country",
				minOccurs: 1,
				maxOccurs: 1,
				schema: { type: "string", minLength: 2, maxLength: 2 },
			},
			standard: {
				title: "Postal standard",
				minOccurs: 0,
				maxOccurs: 1,
				schema: { type: "string" },
			},
		},
		outputs: {
			result: {
				title: "Formatted address",
				description: "Rendered postal envelope text, line array, and optional UPU S42 elements.",
				schema: { type: "object" },
			},
		},
	},
]

function trimTrailingSlash(base: string): string {
	return base.endsWith("/") ? base.slice(0, -1) : base
}

/**
 * Build an OGC Process Summary object for `GET /processes`.
 */
export function buildProcessSummary(base: string, entry: ProcessCatalogEntry) {
	const root = trimTrailingSlash(base)

	return {
		id: entry.id,
		title: entry.title,
		description: entry.description,
		version: entry.version,
		jobControlOptions: ["sync-execute"],
		outputTransmission: ["value"],
		links: [
			{
				href: `${root}/processes/${encodeURIComponent(entry.id)}`,
				rel: "self",
				type: "application/json",
				title: entry.title,
			},
			{
				href: `${root}/processes/${encodeURIComponent(entry.id)}/execution`,
				rel: "http://www.opengis.net/def/rel/ogc/1.0/execute",
				type: "application/json",
				title: `Execute ${entry.title}`,
			},
		],
	}
}

/**
 * Build a full OGC Process Description object for `GET /processes/{processId}`.
 */
export function buildProcessDescription(base: string, entry: ProcessCatalogEntry) {
	return {
		...buildProcessSummary(base, entry),
		inputs: entry.inputs,
		outputs: entry.outputs,
	}
}

/**
 * Landing-page link contributed when OGC API - Processes is active.
 */
export function processesLandingLinks(base: string): OGCLink[] {
	const root = trimTrailingSlash(base)

	return [
		{
			href: `${root}/processes`,
			rel: "http://www.opengis.net/def/rel/ogc/1.0/processes",
			type: "application/json",
			title: "Processes",
		},
	]
}
