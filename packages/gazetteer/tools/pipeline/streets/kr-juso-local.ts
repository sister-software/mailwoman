// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Local-only South Korea Juso coordinate and street-network builder adapter.
 *
 * Article 25(10) (`도로명주소법 제25조 제10항`) prohibits exporting restricted maps.
 * Enforcement Decree Article 46 (`시행령 제46조`) requires purpose-of-use review.
 *
 * Stamps `LicenseRef-KR-Juso-Coordinates-Domestic-Only` at `tier: LayerTier.BuildLocal`.
 * Stays excluded from `STREET_BUILD_ADAPTERS` and every public bucket publish catalog.
 */

import type { LayerManifest } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { STAGING_COVERAGE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import type { LatLon } from "@mailwoman/spatial/position"
import type { PathBuilderLike } from "path-ts"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetNetworkEdge } from "#tools/pipeline/streets"
import type { StreetBuildAdapter, StreetBuildRegionPlan, StreetBuildStamp } from "#tools/pipeline/streets/adapter"
import {
	buildStreetSource,
	type BuildStreetSourceOptions,
	type BuildStreetSourceResult,
} from "#tools/pipeline/streets/build"
import { type CoordinateTransform, isValidWGS84Point } from "#tools/pipeline/streets/geometry"
import { readPermissiveRoadEdges, type ReadPermissiveRoadEdgesOptions } from "#tools/pipeline/streets/permissive"
import type { PermissiveRoadAdapterSpec } from "#tools/pipeline/streets/specs"

/**
 * Identifier for the local-only South Korea Juso street adapter.
 *
 * @public
 */
export const KR_JUSO_LOCAL_ADAPTER_ID = "kr-juso-local"

/**
 * Provenance source identifier stamped into local-only South Korea Juso street manifests.
 *
 * @public
 */
export const KR_JUSO_LOCAL_SOURCE = "juso-kr-roads-local:kr"

/**
 * Repository-defined license identifier carrying `LicenseObligation.DataResidency`.
 *
 * @public
 */
export const KR_JUSO_LOCAL_LICENSE = "LicenseRef-KR-Juso-Coordinates-Domestic-Only"

/**
 * Default release tag when `--release` is omitted.
 *
 * @public
 */
export const KR_JUSO_LOCAL_DEFAULT_RELEASE = "2026-12"

/**
 * Ministry of the Interior and Safety electronic map distribution portal recorded in `source_url`.
 *
 * @public
 */
export const KR_JUSO_LOCAL_SOURCE_URL = "https://business.juso.go.kr/addrlink/elctrnMapData/geoDataList.do"

/**
 * Attribution notice citing MOIS and the domestic-residency statutory basis.
 *
 * @public
 */
export const KR_JUSO_LOCAL_ATTRIBUTION =
	"Contains Road Name Address electronic map data from the Ministry of the Interior and Safety (행정안전부 도로명주소 전자지도). Domestic processing within the Republic of Korea only under 도로명주소법 제25조 제10항 and 시행령 제46조."

const KR_JUSO_LOCAL_SPEC: PermissiveRoadAdapterSpec = {
	id: KR_JUSO_LOCAL_ADAPTER_ID,
	country: "KR",
	continent: "asia",
	source: KR_JUSO_LOCAL_SOURCE,
	defaultRelease: KR_JUSO_LOCAL_DEFAULT_RELEASE,
	license: KR_JUSO_LOCAL_LICENSE,
	attribution: KR_JUSO_LOCAL_ATTRIBUTION,
	sourceURL: KR_JUSO_LOCAL_SOURCE_URL,
	epistemicStatus: "designated",
	defaultSourceSubpath: ["kr-juso-local", "roads"],
	defaultEncoding: "euc-kr",
	nameFields: ["RN", "ROAD_NM", "ROAD_NAME", "KOR_RN", "NAME"],
	alternateNameFields: ["ENG_RN", "ENG_NAME", "ROAD_ENG", "ALT_NAME"],
	startNodeFields: ["FNODE", "FNODE_ID", "START_NODE", "SNODE"],
	endNodeFields: ["TNODE", "TNODE_ID", "END_NODE", "ENODE"],
	ignoreNames: ["미부여", "이름없음"],
}

// Korea 2000 / Unified CS (EPSG:5179) Transverse Mercator parameters on the GRS80 ellipsoid.
const GRS80_A = 6_378_137
const GRS80_F = 1 / 298.257222101
const GRS80_E2 = 2 * GRS80_F - GRS80_F * GRS80_F
const GRS80_EP2 = GRS80_E2 / (1 - GRS80_E2)
const EPSG5179_K0 = 0.9996
const EPSG5179_LAT0 = (38 * Math.PI) / 180
const EPSG5179_LON0 = (127.5 * Math.PI) / 180
const EPSG5179_FALSE_EASTING = 1_000_000
const EPSG5179_FALSE_NORTHING = 2_000_000

/**
 * Maximum absolute latitude and longitude magnitudes in WGS84 degrees.
 */
const WGS84_ABS_LAT_LIMIT = 90
const WGS84_ABS_LON_LIMIT = 180

function meridionalArc(latRad: number): number {
	const e2 = GRS80_E2
	const e4 = e2 * e2
	const e6 = e4 * e2

	return (
		GRS80_A *
		((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * latRad -
			((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * latRad) +
			((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * latRad) -
			((35 * e6) / 3072) * Math.sin(6 * latRad))
	)
}

const EPSG5179_M0 = meridionalArc(EPSG5179_LAT0)

/**
 * Converts Korea 2000 / Unified CS (`EPSG:5179`) meters to WGS84 `(lat, lon)`.
 *
 * Returns `null` for non-finite inputs or coordinates outside WGS84 bounds.
 *
 * @public
 */
export function epsg5179ToWGS84(easting: number, northing: number): LatLon | null {
	if (!Number.isFinite(easting) || !Number.isFinite(northing)) return null

	const x = easting - EPSG5179_FALSE_EASTING
	const y = northing - EPSG5179_FALSE_NORTHING
	const m = EPSG5179_M0 + y / EPSG5179_K0

	const e2 = GRS80_E2
	const e4 = e2 * e2
	const e6 = e4 * e2
	const mu = m / (GRS80_A * (1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256))
	const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2))
	const e1Sq = e1 * e1
	const e1Cu = e1Sq * e1
	const e1Qu = e1Cu * e1

	const phi1 =
		mu +
		((3 * e1) / 2 - (27 * e1Cu) / 32) * Math.sin(2 * mu) +
		((21 * e1Sq) / 16 - (55 * e1Qu) / 32) * Math.sin(4 * mu) +
		((151 * e1Cu) / 96) * Math.sin(6 * mu) +
		((1097 * e1Qu) / 512) * Math.sin(8 * mu)

	const sinPhi1 = Math.sin(phi1)
	const cosPhi1 = Math.cos(phi1)
	const tanPhi1 = Math.tan(phi1)

	const n1 = GRS80_A / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1)
	const t1 = tanPhi1 * tanPhi1
	const c1 = GRS80_EP2 * cosPhi1 * cosPhi1
	const r1 = (GRS80_A * (1 - e2)) / (1 - e2 * sinPhi1 * sinPhi1) ** 1.5
	const d = x / (n1 * EPSG5179_K0)

	const d2 = d * d
	const d3 = d2 * d
	const d4 = d2 * d2
	const d5 = d4 * d
	const d6 = d4 * d2

	const latRad =
		phi1 -
		((n1 * tanPhi1) / r1) *
			(d2 / 2 -
				((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * GRS80_EP2) * d4) / 24 +
				((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * GRS80_EP2 - 3 * c1 * c1) * d6) / 720)

	const lonRad =
		EPSG5179_LON0 +
		(d -
			((1 + 2 * t1 + c1) * d3) / 6 +
			((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * GRS80_EP2 + 24 * t1 * t1) * d5) / 120) /
			cosPhi1

	const lat = (latRad * 180) / Math.PI
	const lon = (lonRad * 180) / Math.PI

	if (!isValidWGS84Point(lat, lon)) {
		return null
	}

	return { lat, lon }
}

/**
 * Transforms WGS84 degree pairs directly and projects `EPSG:5179` meter pairs to WGS84.
 *
 * @public
 */
export const krJusoCoordinateTransform: CoordinateTransform = (x, y) => {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null

	if (Math.abs(x) <= WGS84_ABS_LON_LIMIT && Math.abs(y) <= WGS84_ABS_LAT_LIMIT) {
		return { lat: y, lon: x }
	}

	return epsg5179ToWGS84(x, y)
}

/**
 * Build provenance inputs for {@linkcode krJusoLocalStreetLayerManifest}.
 *
 * @public
 */
export interface KRJusoLocalStreetManifestInput {
	release: string
	region?: string
	attribution?: string
	buildCmd: string
	buildSHA: string
	createdAt: string
}

/**
 * Composes the validated `layer_manifest` row for a local-only South Korea Juso street table.
 *
 * Stamps `tier: LayerTier.BuildLocal` and `license: "LicenseRef-KR-Juso-Coordinates-Domestic-Only"`.
 * `contributingLayerManifest` checks `assertTierMatchesLicense` and rejects `LayerTier.Shipped`.
 *
 * @public
 */
export function krJusoLocalStreetLayerManifest(input: KRJusoLocalStreetManifestInput): LayerManifest {
	const region = input.region?.trim().toLowerCase()
	const name = region ? `streets-${region}-${KR_JUSO_LOCAL_ADAPTER_ID}` : `streets-${KR_JUSO_LOCAL_ADAPTER_ID}`

	return {
		...contributingLayerManifest({
			name,
			version: input.release,
			tier: LayerTier.BuildLocal,
			license: KR_JUSO_LOCAL_LICENSE,
			attribution: input.attribution?.trim() || KR_JUSO_LOCAL_ATTRIBUTION,
			source: KR_JUSO_LOCAL_SOURCE,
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
		sourceURL: KR_JUSO_LOCAL_SOURCE_URL,
	}
}

/**
 * Streams South Korea Juso electronic-map road centerlines into {@linkcode StreetNetworkEdge} records.
 *
 * Accepts local Shapefile, GeoJSON, or GeoPackage extracts in WGS84 degrees or `EPSG:5179` meters.
 *
 * @public
 */
export function readKRJusoLocalEdges(
	input: PathBuilderLike | readonly PathBuilderLike[],
	options: ReadPermissiveRoadEdgesOptions = {}
): AsyncGenerator<StreetNetworkEdge> {
	return readPermissiveRoadEdges(KR_JUSO_LOCAL_SPEC, input, {
		...options,
		transform: options.transform ?? krJusoCoordinateTransform,
	})
}

/**
 * Creates a local-only South Korea Juso {@linkcode StreetBuildAdapter} stamped `build-local`.
 *
 * Excluded from `STREET_BUILD_ADAPTERS` and public shipped catalogs.
 *
 * @public
 */
export function createKRJusoLocalStreetAdapter(
	options: { attribution?: string; transform?: CoordinateTransform } = {}
): StreetBuildAdapter {
	const attribution = options.attribution?.trim() || KR_JUSO_LOCAL_ATTRIBUTION

	return {
		id: KR_JUSO_LOCAL_ADAPTER_ID,
		country: "KR",
		source: KR_JUSO_LOCAL_SOURCE,
		defaultRelease: KR_JUSO_LOCAL_DEFAULT_RELEASE,
		license: KR_JUSO_LOCAL_LICENSE,
		attribution,
		epistemicStatus: "designated",
		defaultInput: () => currentSourcePath("kr-juso-local", "roads").toString(),
		async planRegions(input, subdivision): Promise<readonly StreetBuildRegionPlan[]> {
			const trimmedSubdivision = subdivision?.trim()

			if (!trimmedSubdivision) {
				return [
					{
						region: "kr",
						subdivision: null,
						filename: "streets.db",
						edges: () => readKRJusoLocalEdges(input, { transform: options.transform }),
					},
				]
			}

			const upper = trimmedSubdivision.toUpperCase()
			const normalizedSubdivision = upper.startsWith("KR-") ? upper : `KR-${upper}`
			const region = normalizedSubdivision.toLowerCase()

			return [
				{
					region,
					subdivision: normalizedSubdivision,
					filename: `${region}.db`,
					edges: () => readKRJusoLocalEdges(input, { transform: options.transform }),
				},
			]
		},
		layerManifest(region, stamp: StreetBuildStamp) {
			return krJusoLocalStreetLayerManifest({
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

/**
 * Default local-only South Korea Juso street adapter.
 *
 * @public
 */
export const krJusoLocalStreetAdapter: StreetBuildAdapter = createKRJusoLocalStreetAdapter()

/**
 * Builds a local-only South Korea Juso schema v2 street table under `tier: "build-local"`.
 *
 * Doesn't update any public `streets/index.json` unless the operator supplies a local `indexPath`.
 *
 * @public
 */
export async function buildKRJusoLocalStreets(
	options: Omit<BuildStreetSourceOptions, "source" | "adapter">
): Promise<BuildStreetSourceResult> {
	return buildStreetSource({
		...options,
		adapter: krJusoLocalStreetAdapter,
	})
}
