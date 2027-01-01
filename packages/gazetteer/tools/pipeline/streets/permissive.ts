// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared Wave 2 multi-continental permissive road-network reader and adapter factory.
 *
 * Streams Shapefile, GeoJSON/NDJSON, and GeoPackage road centerlines into {@link StreetNetworkEdge}
 * records and stamps validated `tier: "shipped"` manifests across five inhabited continents.
 */

import type { LayerManifest } from "@mailwoman/core/layers"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { LayerTier } from "@mailwoman/license/publication"
import { STAGING_COVERAGE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { isDirectory } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetNetworkEdge } from "#tools/pipeline/streets"
import type { StreetBuildAdapter, StreetBuildRegionPlan, StreetBuildStamp } from "#tools/pipeline/streets/adapter"
import { streamGeoJSONFeatures } from "#tools/pipeline/streets/geojson"
import { coordinateNodeID, type CoordinateTransform, type VectorFeatureRecord } from "#tools/pipeline/streets/geometry"
import { streamGeoPackageFeatures } from "#tools/pipeline/streets/geopackage"
import { streamShapefileRecords } from "#tools/pipeline/streets/shapefile"
import {
	AU_ROADS_SPEC,
	BR_IBGE_SPEC,
	CA_STATCAN_SPEC,
	CH_SWISSTOPO_SPEC,
	ES_IGN_SPEC,
	FI_DIGIROAD_SPEC,
	FR_BD_TOPO_SPEC,
	JP_GSI_SPEC,
	MX_INEGI_SPEC,
	NL_NWB_SPEC,
	NO_ELVEG_SPEC,
	NZ_LINZ_SPEC,
	PERMISSIVE_ROAD_ADAPTER_SPECS,
	SG_LTA_SPEC,
	TW_MOI_SPEC,
	ZA_MUNICIPAL_SPEC,
	type PermissiveRoadAdapterSpec,
} from "#tools/pipeline/streets/specs"

/**
 * Counters accumulated while streaming road features through {@link readPermissiveRoadEdges}.
 */
export interface PermissiveRoadReadStats {
	files: number
	records: number
	keptEdges: number
	skippedUnnamed: number
	skippedGeometry: number
	alternateNames: number
	synthesizedNodes: number
}

/**
 * Options for {@link readPermissiveRoadEdges}.
 */
export interface ReadPermissiveRoadEdgesOptions {
	/**
	 * Optional encoding override for ESRI `.dbf` tables lacking a `.cpg` sidecar.
	 */
	encoding?: string
	/**
	 * Optional coordinate transform from source `(x, y)` to WGS84 `(lat, lon)`.
	 */
	transform?: CoordinateTransform
	/**
	 * Optional GeoPackage feature table filter overriding `spec.gpkgTables`.
	 */
	gpkgTables?: readonly string[]
	/**
	 * Optional mutable stats object updated as features are streamed.
	 */
	stats?: PermissiveRoadReadStats
}

/**
 * Build provenance inputs for {@link permissiveStreetLayerManifest}.
 */
export interface PermissiveStreetManifestInput {
	release: string
	region?: string
	attribution?: string
	city?: string
	buildCmd: string
	buildSHA: string
	createdAt: string
}

/**
 * Configurable municipality and attribution options for the South Africa municipal adapter.
 */
export interface ZAMunicipalAdapterOptions {
	city?: string
	attribution?: string
}

const DEFAULT_IGNORE_NAMES = new Set(["", "n/a", "n/d", "none", "null", "s/n", "unknown", "unnamed"])

const SUPPORTED_VECTOR_EXTENSIONS = [
	".shp",
	".geojson",
	".ndjson",
	".geojsonl",
	".geojsonseq",
	".gpkg",
	".json",
] as const

const DIRECTORY_VECTOR_GLOBS = [
	"**/*.shp",
	"**/*.geojson",
	"**/*.ndjson",
	"**/*.geojsonl",
	"**/*.geojsonseq",
	"**/*.gpkg",
] as const

/**
 * Creates a zeroed {@link PermissiveRoadReadStats} accumulator.
 */
export function createPermissiveReadStats(): PermissiveRoadReadStats {
	return {
		files: 0,
		records: 0,
		keptEdges: 0,
		skippedUnnamed: 0,
		skippedGeometry: 0,
		alternateNames: 0,
		synthesizedNodes: 0,
	}
}

function formatManifestAttribution(
	spec: PermissiveRoadAdapterSpec,
	input: { attribution?: string; city?: string }
): string {
	const custom = input.attribution?.trim()

	if (custom) return custom

	const city = input.city?.trim()

	if (city) return `${city} — ${spec.attribution}`

	return spec.attribution
}

/**
 * Composes the validated `layer_manifest` row for a Wave 2 permissive street table.
 *
 * Stamps `tier: "shipped"`, the adapter's registered permissive license,
 * source provenance, and res-6 H3 coverage spine keys.
 * `contributingLayerManifest` enforces license admissibility and refuses share-alike
 * or data-residency terms.
 */
export function permissiveStreetLayerManifest(
	spec: PermissiveRoadAdapterSpec,
	input: PermissiveStreetManifestInput
): LayerManifest {
	const region = input.region?.trim().toLowerCase()
	const name = region ? `streets-${region}-${spec.id}` : `streets-${spec.id}`

	return {
		...contributingLayerManifest({
			name,
			version: input.release,
			tier: LayerTier.Shipped,
			license: spec.license,
			attribution: formatManifestAttribution(spec, input),
			source: spec.source,
			sourceVintage: input.release,
			buildCmd: input.buildCmd,
			buildSHA: input.buildSHA,
			createdAt: input.createdAt,
			spineKeys: {
				street: { column: "name_key" },
				wofID: "place_id",
				h3: { column: "h3_cell", resolution: STAGING_COVERAGE_H3_RESOLUTION },
			},
		}),
		sourceURL: spec.sourceURL,
	}
}

function buildIgnoreSet(spec: PermissiveRoadAdapterSpec): ReadonlySet<string> {
	if (!spec.ignoreNames?.length) return DEFAULT_IGNORE_NAMES

	const combined = new Set(DEFAULT_IGNORE_NAMES)

	for (const entry of spec.ignoreNames) {
		combined.add(entry.trim().toLowerCase())
	}

	return combined
}

function normalizePropertyValue(value: unknown): string {
	if (typeof value === "string") return value.trim()

	if (typeof value === "number" && Number.isFinite(value)) return String(value)

	return ""
}

function normalizeProperties(raw: Readonly<Record<string, unknown>>): Map<string, string> {
	const map = new Map<string, string>()

	for (const [key, value] of Object.entries(raw)) {
		const text = normalizePropertyValue(value)

		if (text) {
			map.set(key.toUpperCase(), text)
		}
	}

	return map
}

function firstValidField(
	properties: ReadonlyMap<string, string>,
	candidates: readonly string[] | undefined,
	ignoreSet: ReadonlySet<string>,
	excludeLower?: string
): string {
	if (!candidates?.length) return ""

	for (const candidate of candidates) {
		const value = properties.get(candidate.toUpperCase())

		if (!value) continue

		const lower = value.toLowerCase()

		if (ignoreSet.has(lower)) continue

		if (excludeLower && lower === excludeLower) continue

		return value
	}

	return ""
}

function extractPrimaryName(
	properties: ReadonlyMap<string, string>,
	spec: PermissiveRoadAdapterSpec,
	ignoreSet: ReadonlySet<string>
): string {
	const direct = firstValidField(properties, spec.nameFields, ignoreSet)

	if (direct) return direct

	if (!spec.nameParts?.length) return ""

	for (const tuple of spec.nameParts) {
		const segments: string[] = []

		for (const field of tuple) {
			const part = properties.get(field.toUpperCase())

			if (part && !ignoreSet.has(part.toLowerCase())) {
				segments.push(part)
			}
		}

		if (segments.length) {
			const joined = segments.join(" ").replaceAll(/\s+/gu, " ").trim()

			if (joined && !ignoreSet.has(joined.toLowerCase())) {
				return joined
			}
		}
	}

	return ""
}

function firstRawField(properties: ReadonlyMap<string, string>, candidates: readonly string[] | undefined): string {
	if (!candidates?.length) return ""

	for (const candidate of candidates) {
		const value = properties.get(candidate.toUpperCase())

		if (value) return value
	}

	return ""
}

function selectedUppercaseFields(spec: PermissiveRoadAdapterSpec): Set<string> {
	const fields = new Set<string>()

	for (const list of [spec.nameFields, spec.alternateNameFields, spec.startNodeFields, spec.endNodeFields]) {
		if (!list) continue

		for (const field of list) {
			fields.add(field.toUpperCase())
		}
	}

	if (spec.nameParts) {
		for (const tuple of spec.nameParts) {
			for (const field of tuple) {
				fields.add(field.toUpperCase())
			}
		}
	}

	return fields
}

async function resolveInputFiles(input: PathBuilderLike | readonly PathBuilderLike[]): Promise<string[]> {
	if (Array.isArray(input)) {
		return input.map((item) => resolvePath(item)).toSorted(compareByScalarValue)
	}

	const resolved = resolvePath(input as PathBuilderLike)

	if (!(await isDirectory(resolved))) {
		return [resolved]
	}

	const discovered = new Set<string>()

	for (const pattern of DIRECTORY_VECTOR_GLOBS) {
		for (const match of await sortedGlob(resolved, pattern)) {
			discovered.add(match)
		}
	}

	return [...discovered].toSorted(compareByScalarValue)
}

function streamVectorFile(
	filePath: string,
	spec: PermissiveRoadAdapterSpec,
	selectedFields: ReadonlySet<string>,
	options: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<VectorFeatureRecord> {
	const lower = filePath.toLowerCase()

	if (lower.endsWith(".shp")) {
		return streamShapefileRecords(filePath, {
			defaultEncoding: options.encoding ?? spec.defaultEncoding,
			transform: options.transform,
			fields: selectedFields,
		})
	}

	if (lower.endsWith(".gpkg")) {
		return streamGeoPackageFeatures(filePath, {
			tables: options.gpkgTables ?? spec.gpkgTables,
			transform: options.transform,
		})
	}

	if (
		SUPPORTED_VECTOR_EXTENSIONS.some(
			(ext) => lower.endsWith(ext) || lower.endsWith(`${ext}.gz`) || lower.endsWith(`${ext}.zst`)
		)
	) {
		return streamGeoJSONFeatures(filePath, { transform: options.transform })
	}

	throw new Error(`Unsupported street vector file format for ${spec.id}: ${filePath}`)
}

/**
 * Streams {@link StreetNetworkEdge} records for one {@link PermissiveRoadAdapterSpec} from
 * Shapefile (`.shp`), GeoJSON/NDJSON (`.geojson`, `.ndjson`, `.geojsonl`, `.geojsonseq`),
 * or GeoPackage (`.gpkg`) inputs.
 */
export async function* readPermissiveRoadEdges(
	spec: PermissiveRoadAdapterSpec,
	input: PathBuilderLike | readonly PathBuilderLike[],
	options: ReadPermissiveRoadEdgesOptions = {}
): AsyncGenerator<StreetNetworkEdge> {
	const files = await resolveInputFiles(input)
	const ignoreSet = buildIgnoreSet(spec)
	const selectedFields = selectedUppercaseFields(spec)
	const stats = options.stats

	for (const filePath of files) {
		if (stats) {
			stats.files++
		}

		for await (const feature of streamVectorFile(filePath, spec, selectedFields, options)) {
			if (stats) {
				stats.records++
			}

			const properties = normalizeProperties(feature.properties)
			const name = extractPrimaryName(properties, spec, ignoreSet)

			if (!name) {
				if (stats) {
					stats.skippedUnnamed++
				}

				continue
			}

			const geometry = feature.geometry

			if (!geometry) {
				if (stats) {
					stats.skippedGeometry++
				}

				continue
			}

			const alternateName = firstValidField(properties, spec.alternateNameFields, ignoreSet, name.toLowerCase()) || null
			const explicitStart = firstRawField(properties, spec.startNodeFields)
			const explicitEnd = firstRawField(properties, spec.endNodeFields)
			const startNode = explicitStart || coordinateNodeID(geometry.start)
			const endNode = explicitEnd || coordinateNodeID(geometry.end)

			if (stats) {
				stats.keptEdges++

				if (alternateName) {
					stats.alternateNames++
				}

				if (!explicitStart || !explicitEnd) {
					stats.synthesizedNodes++
				}
			}

			yield {
				name,
				...(alternateName ? { alternateName } : {}),
				startNode,
				endNode,
				start: geometry.start,
				middle: geometry.middle,
				end: geometry.end,
				meters: geometry.meters,
			}
		}
	}
}

async function resolveSubdivisionInput(
	input: PathBuilderLike,
	normalizedSubdivision: string,
	shortSubdivision: string
): Promise<PathBuilderLike> {
	const resolved = resolvePath(input)

	if (!(await isDirectory(resolved))) return resolved

	for (const candidate of [
		normalizedSubdivision.toLowerCase(),
		normalizedSubdivision,
		shortSubdivision.toLowerCase(),
		shortSubdivision,
	]) {
		const subDir = resolvePath(resolved, candidate)

		if (await isDirectory(subDir)) {
			return subDir
		}
	}

	return resolved
}

/**
 * Builds a {@link StreetBuildAdapter} from a declarative {@link PermissiveRoadAdapterSpec}.
 */
export function createPermissiveStreetAdapter(
	spec: PermissiveRoadAdapterSpec,
	overrides: { attribution?: string; city?: string } = {}
): StreetBuildAdapter {
	const attribution = formatManifestAttribution(spec, overrides)

	return {
		id: spec.id,
		country: spec.country,
		source: spec.source,
		defaultRelease: spec.defaultRelease,
		license: spec.license,
		attribution,
		epistemicStatus: spec.epistemicStatus,
		defaultInput: () => currentSourcePath(...spec.defaultSourceSubpath).toString(),
		async planRegions(input, subdivision) {
			if (!subdivision?.trim()) {
				const region = spec.country.toLowerCase()

				return [
					{
						region,
						subdivision: null,
						filename: "streets.db",
						edges: () => readPermissiveRoadEdges(spec, input),
					},
				]
			}

			const raw = subdivision.trim().toUpperCase()

			if (raw === spec.country) {
				const region = spec.country.toLowerCase()

				return [
					{
						region,
						subdivision: null,
						filename: "streets.db",
						edges: () => readPermissiveRoadEdges(spec, input),
					},
				]
			}

			const prefixedMatch = /^([A-Z]{2})-(.+)$/u.exec(raw)

			if (prefixedMatch && prefixedMatch[1] !== spec.country) {
				throw new Error(
					`${spec.id} builds streets for ${spec.country}; subdivision ${subdivision} belongs to ${prefixedMatch[1]}`
				)
			}

			const shortCode = prefixedMatch ? prefixedMatch[2]! : raw
			const normalizedSubdivision = `${spec.country}-${shortCode}`
			const region = normalizedSubdivision.toLowerCase()
			const regionInput = await resolveSubdivisionInput(input, normalizedSubdivision, shortCode)

			const plan: StreetBuildRegionPlan = {
				region,
				subdivision: normalizedSubdivision,
				filename: `${region}.db`,
				edges: () => readPermissiveRoadEdges(spec, regionInput),
			}

			return [plan]
		},
		layerManifest(region: StreetBuildRegionPlan, stamp: StreetBuildStamp) {
			return permissiveStreetLayerManifest(spec, {
				release: stamp.release,
				region: region.region,
				attribution: stamp.attribution ?? attribution,
				buildCmd: stamp.buildCmd,
				buildSHA: stamp.buildSHA,
				createdAt: stamp.createdAt,
			})
		},
	}
}

type EdgeInput = PathBuilderLike | readonly PathBuilderLike[]

/**
 * Streams Mexico INEGI Red Nacional de Caminos road edges.
 */
export function readMXINEGIEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(MX_INEGI_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Mexico INEGI Red Nacional de Caminos.
 */
export function mxINEGIStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(MX_INEGI_SPEC, input)
}

/**
 * Streams Brazil IBGE Face de Logradouros road edges.
 */
export function readBRIBGEEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(BR_IBGE_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Brazil IBGE Face de Logradouros.
 */
export function brIBGEStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(BR_IBGE_SPEC, input)
}

/**
 * Streams Taiwan MOI / TGOS road edges.
 */
export function readTWMOIEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(TW_MOI_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Taiwan MOI / TGOS.
 */
export function twMOIStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(TW_MOI_SPEC, input)
}

/**
 * Streams Japan GSI / MLIT Digital Road Map edges.
 */
export function readJPGSIEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(JP_GSI_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Japan GSI / MLIT Digital Road Map.
 */
export function jpGSIStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(JP_GSI_SPEC, input)
}

/**
 * Streams Singapore LTA / SLA road edges.
 */
export function readSGLTAEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(SG_LTA_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Singapore LTA / SLA.
 */
export function sgLTAStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(SG_LTA_SPEC, input)
}

/**
 * Streams South Africa municipal / CD:NGI road edges.
 */
export function readZAMunicipalEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(ZA_MUNICIPAL_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for South Africa municipal / CD:NGI centerlines.
 */
export function zaMunicipalStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(ZA_MUNICIPAL_SPEC, input)
}

/**
 * Creates a South Africa municipal street adapter with a custom municipality label or attribution string.
 */
export function createZAMunicipalAdapter(options: ZAMunicipalAdapterOptions = {}): StreetBuildAdapter {
	return createPermissiveStreetAdapter(ZA_MUNICIPAL_SPEC, options)
}

/**
 * Streams New Zealand LINZ NZ Road Centrelines edges.
 */
export function readNZLINZEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(NZ_LINZ_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for New Zealand LINZ NZ Road Centrelines.
 */
export function nzLINZStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(NZ_LINZ_SPEC, input)
}

/**
 * Streams Australian state open road network edges.
 */
export function readAURoadsEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(AU_ROADS_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Australian state open road networks.
 */
export function auRoadsStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(AU_ROADS_SPEC, input)
}

/**
 * Streams Canada Statistics Canada National Road Network edges.
 */
export function readCAStatCanEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(CA_STATCAN_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Canada Statistics Canada National Road Network.
 */
export function caStatCanStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(CA_STATCAN_SPEC, input)
}

/**
 * Streams France IGN BD TOPO road edges.
 */
export function readFRBDTopoEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(FR_BD_TOPO_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for France IGN BD TOPO.
 */
export function frBDTopoStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(FR_BD_TOPO_SPEC, input)
}

/**
 * Streams Netherlands Rijkswaterstaat Nationaal Wegenbestand road edges.
 */
export function readNLNWBEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(NL_NWB_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Netherlands Rijkswaterstaat Nationaal Wegenbestand.
 */
export function nlNWBStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(NL_NWB_SPEC, input)
}

/**
 * Streams Spain IGN Redes de Transporte road edges.
 */
export function readESIGNEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(ES_IGN_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Spain IGN Redes de Transporte.
 */
export function esIGNStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(ES_IGN_SPEC, input)
}

/**
 * Streams Norway Kartverket Elveg 2.0 road edges.
 */
export function readNOElvegEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(NO_ELVEG_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Norway Kartverket Elveg 2.0.
 */
export function noElvegStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(NO_ELVEG_SPEC, input)
}

/**
 * Streams Finland Väylävirasto Digiroad edges.
 */
export function readFIDigiroadEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(FI_DIGIROAD_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Finland Väylävirasto Digiroad.
 */
export function fiDigiroadStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(FI_DIGIROAD_SPEC, input)
}

/**
 * Streams Switzerland swisstopo swissTLM3D road edges.
 */
export function readCHSwisstopoEdges(
	input: EdgeInput,
	options?: ReadPermissiveRoadEdgesOptions
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(CH_SWISSTOPO_SPEC, input, options)
}

/**
 * Composes a `layer_manifest` row for Switzerland swisstopo swissTLM3D.
 */
export function chSwisstopoStreetLayerManifest(input: PermissiveStreetManifestInput): LayerManifest {
	return permissiveStreetLayerManifest(CH_SWISSTOPO_SPEC, input)
}

/**
 * Instantiated Wave 2 {@link StreetBuildAdapter} entries keyed by `--source` identifier.
 */
export const PERMISSIVE_STREET_ADAPTERS: Readonly<Record<string, StreetBuildAdapter>> = Object.fromEntries(
	PERMISSIVE_ROAD_ADAPTER_SPECS.map((spec) => [spec.id, createPermissiveStreetAdapter(spec)])
)
