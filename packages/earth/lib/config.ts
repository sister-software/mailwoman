// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The origins the app talks to are typed URLs.
 *
 *   A composed URL cannot lose its trailing slash.
 *   One object lets a staging deployment swap all three at once.
 */

/**
 * Optional independent tileset archives layered over the geography basemap.
 *
 * When omitted, Earth loads every vector layer from `basemapTileJSONURL`.
 * Query parameters override individual archives (such as `?streets=`, `?nature=`, or `?trees=`).
 */
export interface SplitBasemapConfig {
	/**
	 * Separate streets tileset TileJSON (`roads`, `transit`, `places`, `pois`,
	 * `landuse`, `infrastructure`, addresses).
	 */
	streetsTileJSONURL?: URL
	/**
	 * Separate buildings footprint tileset TileJSON, plus optional `landuse` commercial shading.
	 */
	buildingsTileJSONURL?: URL
	/**
	 * Separate sub-municipal districts tileset TileJSON (`districts`).
	 */
	districtsTileJSONURL?: URL
	/**
	 * Separate nature tileset TileJSON (high-zoom `landcover`, plus fallback `trees` in combined archives).
	 */
	natureTileJSONURL?: URL
	/**
	 * Separate z15 trees tileset TileJSON (`trees`).
	 */
	treesTileJSONURL?: URL
	/**
	 * Optional unified z0–z11 albedo-only WebP biome raster TileJSON (`land-texture.v1.json`).
	 */
	landTextureTileJSONURL?: URL
	/**
	 * Default compact `MWB2` 3D buildings tileset name on the tile worker, overridden by `?buildings3d=`.
	 */
	buildings3dTileset?: string
}

export interface EarthConfig {
	/**
	 * The public, unauthenticated bucket every model and gazetteer artifact resolves against.
	 */
	dataOriginURL: URL
	/**
	 * The tile worker serving the basemap and overlay tiles.
	 */
	tileWorkerURL: URL
	/**
	 * The basemap's TileJSON, on the tile worker.
	 */
	basemapTileJSONURL: URL
	/**
	 * Independent per-cadence tilesets (`streets`, `buildings`, `districts`, `nature`, `trees`, `buildings3d`)
	 * layered over `basemapTileJSONURL` once split planet archives are published.
	 */
	splitTilesets?: SplitBasemapConfig
	/**
	 * Same-origin base for the staged range worker and sqlite-wasm runtime files.
	 *
	 * A worker script has to come from the page's own origin.
	 * This is a path on that origin, rather than a URL on the data origin.
	 */
	sqliteRuntimeBaseURL: string
	/**
	 * The hosted native API that parses and geocodes for the page, or `null` to run the model in the browser.
	 *
	 * `?geocoder-api=<URL>` overrides it, and `?geocoder=local` selects the browser runtime.
	 */
	geocoderAPIURL: URL | null
	/**
	 * The gazetteer Worker.
	 *
	 * It answers a bare place name from the Wikidata and OpenStreetMap landmark layers.
	 */
	landmarkAPIURL: URL
	/**
	 * The GEBCO undersea gazetteer's browser asset, built by `@mailwoman/undersea`.
	 * The map draws its labels, and the search reads its names.
	 */
	underseaFeaturesURL: URL
}

/**
 * The production origins: the public R2 bucket that serves every artifact
 * and the tile worker's custom domain.
 *
 * The SQLite runtime files are staged under `public/` by the build.
 */
export const PRODUCTION_CONFIG: EarthConfig = {
	dataOriginURL: new URL("https://public.mailwoman.post/"),
	tileWorkerURL: new URL("https://tiles.mailwoman.post/"),
	basemapTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-16-geography.json"),
	splitTilesets: {
		streetsTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-16-streets.json"),
		buildingsTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-buildings.json"),
		districtsTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-districts.json"),
		natureTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-16-nature.json"),
		treesTileJSONURL: new URL("https://tiles.mailwoman.post/planet-2026-12-14-trees.json"),
		landTextureTileJSONURL: new URL("https://tiles.mailwoman.post/land-texture.v1.json"),
		buildings3dTileset: "planet-2026-12-buildings3d",
	},
	sqliteRuntimeBaseURL: "/sqlite",
	geocoderAPIURL: new URL("https://api.mailwoman.post/"),
	landmarkAPIURL: new URL("https://places.mailwoman.post/"),
	underseaFeaturesURL: new URL("https://public.mailwoman.post/undersea/gebco-2026-11-02/v2/undersea-features.geojson"),
}
