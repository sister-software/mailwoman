// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structure sources that span countries.
 *
 *   These are the inputs of the basemaps the map draws, plus the catalog that
 *   individual landmark models come from.
 */

import { LicenseReviewState, type LicenseDecision } from "@mailwoman/license/decision"

import { permittedByGrant } from "#grants"
import { RESEARCH_HANDOFF_NOTE } from "#research"
import { INTERNATIONAL, StructureDetail, type StructureOperation, type StructureSource } from "#types"

/**
 * The retrieval date of every terms copy this module cites.
 */
const RETRIEVED_AT = "2026-10-22"

/**
 * The directory, relative to the repository root, that holds the retrieved terms copies.
 */
const TERMS = "packages/structures/data/licenses"

/**
 * Structure sources that span countries: the basemap inputs, the elevation tiles
 * behind the hillshade, and the Commons model catalog.
 */
export const INTERNATIONAL_SOURCES: readonly StructureSource[] = [
	{
		sourceID: "international-osm",
		jurisdiction: INTERNATIONAL,
		name: "OpenStreetMap",
		publisher: "OpenStreetMap contributors",
		datasetURL: "https://www.openstreetmap.org/copyright",
		detail: [StructureDetail.Footprint, StructureDetail.RoofAttributes],
		formats: ["OSM PBF (Geofabrik extract)"],
		license: "international-osm",
		attribution: "© OpenStreetMap contributors, available under the Open Database License",
		attributionURL: "https://www.openstreetmap.org/copyright",
		note: "The `hrt` geography build also reads osmdata coastline water and land polygons derived from OpenStreetMap.",
	},
	{
		sourceID: "international-osm-power",
		jurisdiction: INTERNATIONAL,
		name: "OpenStreetMap power infrastructure feature collection",
		publisher: "OpenStreetMap contributors",
		datasetURL: "https://wiki.openstreetmap.org/wiki/Key:power",
		detail: [StructureDetail.Infrastructure],
		formats: ["OSM PBF (hrt extract feature/power)", "SQLite sealed layer"],
		license: "international-osm",
		attribution: "© OpenStreetMap contributors, available under the Open Database License",
		attributionURL: "https://www.openstreetmap.org/copyright",
		note: "Built from `kind=feature` staging rows with `collection = 'power'` under the build-local ODbL-1.0 layer interface.",
	},
	{
		sourceID: "international-overture-buildings",
		jurisdiction: INTERNATIONAL,
		name: "Overture Maps buildings theme",
		publisher: "Overture Maps Foundation",
		datasetURL: "https://docs.overturemaps.org/guides/buildings/",
		detail: [StructureDetail.Footprint, StructureDetail.RoofAttributes],
		formats: ["GeoParquet"],
		license: "international-overture",
		attribution:
			"Overture Maps buildings: OpenStreetMap contributors (ODbL), Esri Community Maps contributors (CC BY 4.0), " +
			"Microsoft Global ML Building Footprints (ODbL), Google Open Buildings (CC BY 4.0), USGS 3DEP, " +
			"Shi et al. East Asian buildings, doi:10.5281/zenodo.8174931 (CC BY 4.0), work derived from BTN 2024 ign.es " +
			"(CC BY 4.0)",
		attributionURL: "https://docs.overturemaps.org/attribution/",
		note: "Overture states that building parts currently derive from OpenStreetMap.",
	},
	{
		sourceID: "international-overture-base",
		jurisdiction: INTERNATIONAL,
		name: "Overture Maps base theme (land and ocean)",
		publisher: "Overture Maps Foundation",
		datasetURL: "https://docs.overturemaps.org/guides/base/",
		detail: [StructureDetail.LandCover],
		formats: ["GeoParquet"],
		license: "international-overture",
		attribution:
			"Overture Maps base: OpenStreetMap contributors (ODbL), Daylight Map Distribution, © ESA WorldCover project " +
			"2020 / contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium, ETOPO1, " +
			"GLOBathy",
		attributionURL: "https://docs.overturemaps.org/attribution/",
		note: "Used by `planet.v4.pmtiles`. The `hrt` geography build reads osmdata coastline polygons derived from OpenStreetMap.",
	},
	{
		sourceID: "international-overture-divisions",
		jurisdiction: INTERNATIONAL,
		name: "Overture Maps divisions theme (boroughs, localities, and neighborhoods)",
		publisher: "Overture Maps Foundation",
		datasetURL: "https://docs.overturemaps.org/guides/divisions/",
		detail: [StructureDetail.District],
		formats: ["GeoParquet"],
		license: "international-overture-divisions",
		attribution:
			"Overture Maps divisions: OpenStreetMap contributors (ODbL), geoBoundaries (CC BY 4.0), " +
			"Esri Community Maps contributors (CC BY 4.0), Land Information New Zealand (LINZ) (CC BY 4.0)",
		attributionURL: "https://docs.overturemaps.org/attribution/#divisions",
		note: "Supplies `districts.pmtiles` polygon boundaries and interior label points for sub-municipal areas.",
	},
	{
		sourceID: "international-overture-places",
		jurisdiction: INTERNATIONAL,
		name: "Overture Maps places theme (commercial corridor density input)",
		publisher: "Overture Maps Foundation",
		datasetURL: "https://docs.overturemaps.org/guides/places/",
		detail: [StructureDetail.Cartographic],
		formats: ["GeoParquet"],
		license: "international-overture-places",
		attribution:
			"Overture Maps places: Meta, Microsoft, PinMeTo, Krick, RenderSEO, DAC, BrightQuery, Birdeye, Uberall, " +
			"OpenTravel Alliance (CDLA Permissive 2.0); Foursquare, Copyright 2024 Foursquare Labs, Inc. (Apache 2.0, " +
			"modified); AllThePlaces (CC0 1.0)",
		attributionURL: "https://docs.overturemaps.org/attribution/#places",
		note: "Used by `hrt commercial-analyze` to compute commercial corridor polygons and building palette indices without redistributing raw POI records.",
	},
	{
		sourceID: "international-koppen-geiger-2023",
		jurisdiction: INTERNATIONAL,
		name: "High-resolution Köppen-Geiger climate classification maps (1991–2020, 0.1 degree)",
		publisher: "GloH2O (Beck et al., 2023)",
		datasetURL: "https://www.gloh2o.org/koppen/",
		detail: [StructureDetail.LandCover],
		formats: ["AGRD v1 ZSTD-tiled raster (from GeoTIFF)"],
		license: "international-koppen-geiger-2023",
		attribution:
			"Köppen-Geiger climate maps: Beck et al. (2023), Scientific Data 10, 724 (CC BY 4.0); tiled for facade rules.",
		attributionURL: "https://www.gloh2o.org/koppen/",
		note: "Bundled at `packages/structures/data/facade/koppen.grid` and sampled by `hrt-facade` per building.",
	},
	{
		sourceID: "international-meta-wri-chm",
		jurisdiction: INTERNATIONAL,
		name: "High Resolution Canopy Height Maps",
		publisher: "Meta and World Resources Institute",
		datasetURL: "https://registry.opendata.aws/dataforgood-fb-forests/",
		detail: [StructureDetail.HeightRaster],
		formats: ["Cloud-optimized GeoTIFF"],
		license: "international-meta-wri-chm",
		attribution:
			"Meta and World Resources Institute (WRI) - 2024. High Resolution Canopy Height Maps (CHM). Source imagery " +
			"for CHM © 2016 Maxar. Treetops derived by Mailwoman.",
		attributionURL: "https://registry.opendata.aws/dataforgood-fb-forests/",
		note: "The basemap build derives treetop points from the raster, which adapts it.",
	},
	{
		sourceID: "international-esa-worldcover-2021",
		jurisdiction: INTERNATIONAL,
		name: "ESA WorldCover 10 m 2021 v200",
		publisher: "European Space Agency WorldCover Consortium",
		datasetURL: "https://esa-worldcover.org/en/data-access",
		detail: [StructureDetail.LandCover],
		formats: ["Cloud-optimized GeoTIFF"],
		license: "international-esa-worldcover-2021",
		attribution:
			"© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover " +
			"consortium (CC BY 4.0); tiled by Mailwoman.",
		attributionURL: "https://esa-worldcover.org/en/data-access",
		note: "Read by `hrt nature-extract worldcover` and `hrt land-texture` for high-zoom landcover and z0–z11 biome albedos.",
	},
	{
		sourceID: "international-copernicus-dem-glo30",
		jurisdiction: INTERNATIONAL,
		name: "Copernicus DEM GLO-30",
		publisher: "European Space Agency and Airbus",
		datasetURL: "https://registry.opendata.aws/copernicus-dem/",
		detail: [StructureDetail.HeightRaster],
		formats: ["Cloud-optimized GeoTIFF"],
		license: "international-copernicus-dem-glo30",
		attribution:
			"© DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European " +
			"Union and ESA; all rights reserved.",
		attributionURL: "https://registry.opendata.aws/copernicus-dem/",
		note: "Sampled by `hrt land-texture` for isotropic slope-driven exposed-rock albedo tinting.",
	},
	{
		sourceID: "international-nasa-blue-marble-ng",
		jurisdiction: INTERNATIONAL,
		name: "NASA Blue Marble Next Generation",
		publisher: "NASA Earth Observatory (GIBS)",
		datasetURL: "https://earthobservatory.nasa.gov/features/BlueMarble",
		detail: [StructureDetail.LandCover],
		formats: ["JPEG WMTS"],
		license: "international-nasa-blue-marble-ng",
		attribution: "NASA Earth Observatory Blue Marble Next Generation (U.S. Public Domain)",
		attributionURL: "https://earthobservatory.nasa.gov/image-use-policy",
		note: "Sampled at z8 by `hrt land-texture` as a low-frequency chromaticity prior.",
	},
	{
		sourceID: "international-daylight",
		jurisdiction: INTERNATIONAL,
		name: "Daylight Map Distribution landcover",
		publisher: "Daylight Map Distribution",
		datasetURL: "https://daylightmap.org/2023/10/11/landcover.html",
		detail: [StructureDetail.LandCover],
		formats: ["GeoPackage"],
		license: "international-daylight",
		attribution: "Daylight Map Distribution (ODbL), landcover from ESA WorldCover 2020",
		attributionURL: "https://daylightmap.org/attribution.html",
		note: "The Protomaps profile reads it as `daylight-landcover.gpkg` for low-zoom landcover.",
	},
	{
		sourceID: "international-natural-earth",
		jurisdiction: INTERNATIONAL,
		name: "Natural Earth",
		publisher: "Natural Earth",
		datasetURL: "https://www.naturalearthdata.com/",
		detail: [StructureDetail.Cartographic],
		formats: ["GeoPackage"],
		license: "international-natural-earth",
		attribution: "Made with Natural Earth",
		attributionURL: "https://www.naturalearthdata.com/about/terms-of-use/",
		note: "Public domain. The credit is voluntary.",
	},
	{
		sourceID: "international-terrain-tiles",
		jurisdiction: INTERNATIONAL,
		name: "Terrain Tiles (Tilezen Joerd) on AWS",
		publisher: "Mapzen and the Tilezen project",
		datasetURL: "https://registry.opendata.aws/terrain-tiles/",
		detail: [StructureDetail.HeightRaster],
		formats: ["Terrarium PNG"],
		license: "international-terrain-tiles",
		attribution:
			"Terrain: Mapzen; USGS 3DEP, GMTED2010 and SRTM; NOAA ETOPO1; Copernicus EU-DEM; © Commonwealth of Australia " +
			"(Geoscience Australia) 2017; © offene Daten Österreichs; Open Government Licence – Canada; INEGI; " +
			"© Land Information New Zealand; © Kartverket; © Environment Agency 2015; ArcticDEM; shaded by Mailwoman",
		attributionURL: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
		note: "The tile worker serves these tiles from Cloudflare's edge cache, filling misses from `elevation-tiles-prod.s3.amazonaws.com`.",
	},
	{
		sourceID: "international-etopo-2022",
		jurisdiction: INTERNATIONAL,
		name: "NOAA ETOPO 2022 15 Arc-Second Global Relief Model",
		publisher: "NOAA National Centers for Environmental Information",
		datasetURL: "https://www.ncei.noaa.gov/products/etopo-global-relief-model",
		detail: [StructureDetail.HeightRaster],
		formats: ["GeoTIFF"],
		license: "international-etopo-2022",
		attribution: "Bathymetry: NOAA NCEI ETOPO 2022 (CC0 1.0, not for navigation)",
		attributionURL: "https://doi.org/10.25921/fd45-gt74",
		note:
			"`packages/undersea/tools/bathymetry.run.ts` resamples the 288 ice-surface GeoTIFF tiles with cubic spline " +
			"and maps depths offline into a raster PMTiles archive served by the tile worker.",
	},
	{
		sourceID: "international-wikimedia-commons-models",
		jurisdiction: INTERNATIONAL,
		name: "Wikimedia Commons 3D models linked from Wikidata P4896",
		publisher: "Each file's author, as its Commons page states",
		datasetURL: "https://www.wikidata.org/wiki/Property:P4896",
		detail: [StructureDetail.Model],
		formats: ["STL"],
		license: "international-wikimedia-commons-models",
		note:
			"Commons licenses each file separately. This row records the catalog. A model enters a build only under " +
			"its own decision.",
	},
	{
		sourceID: "international-3dmr-4",
		jurisdiction: INTERNATIONAL,
		name: "Eiffel Tower, 3D Model Repository model 4, revision 3",
		publisher: "n42k on 3dmr.eu, from the Blend Swap file 67944 by ingoenius",
		datasetURL: "https://3dmr.eu/model/4",
		detail: [StructureDetail.Model],
		formats: ["glTF binary"],
		license: "international-3dmr-4",
		attribution: "Eiffel Tower model by ingoenius (Blend Swap) and n42k (3dmr.eu), CC0 1.0",
		attributionURL: "https://3dmr.eu/model/4",
		note:
			"`packages/structures/sdk/landmarks/convert.run.ts` drops the model's textures and UV coordinates, merges its " +
			"meshes into one, and the map draws it in one color.",
	},
	{
		sourceID: "international-ffs-public-domain",
		jurisdiction: INTERNATIONAL,
		name: "Mailwoman FFS Procedural Models of Public-Domain Monuments",
		publisher: "Teffen Ellis / Nirrius LLC d/b/a Sister Software (mailwoman/ffs)",
		datasetURL: "https://github.com/mailwoman/ffs",
		detail: [StructureDetail.Model],
		formats: ["glTF binary"],
		license: "international-ffs-public-domain",
		attribution:
			"Landmark 3D models © Teffen Ellis (CC-BY-NC-SA-4.0 OR LicenseRef-Commercial via Nirrius LLC d/b/a Sister Software)",
		attributionURL: "https://earth.mailwoman.post/sources",
		note:
			"Original Blender procedural meshes authored from factual heritage dimensions of worldwide public-domain " +
			"monuments; each entry records its item-level heritage reference URL in model.sourceURL.",
	},
]

/**
 * The license decisions {@link INTERNATIONAL_SOURCES} point at.
 */
export const INTERNATIONAL_LICENSES: readonly LicenseDecision<StructureOperation>[] = [
	{
		licenseID: "international-osm",
		state: LicenseReviewState.Elected,
		electedTerms: "Open Data Commons Open Database License 1.0",
		spdx: "ODbL-1.0",
		retrievedCopy: `${TERMS}/international-osm.md`,
		retrievedAt: RETRIEVED_AT,
		electedBecause: "OpenStreetMap offers one grant.",
		operations: permittedByGrant({
			fetch: "The copyright page grants copying of the data.",
			convert: "The copyright page grants adapting the data.",
			adapt:
				"The copyright page grants adapting the data, and a result built upon it is distributed only under the ODbL.",
			redistribute:
				"The copyright page grants distributing the data with credit to OpenStreetMap and a statement of the ODbL.",
			"commercial-sublicense":
				"The ODbL places no restriction on commercial use. A derivative database stays under the ODbL.",
		}),
	},
	{
		licenseID: "international-overture",
		state: LicenseReviewState.Elected,
		electedTerms: "Open Data Commons Open Database License, as Overture states for the buildings and base themes",
		spdx: "ODbL-1.0",
		retrievedCopy: `${TERMS}/international-overture.md`,
		retrievedAt: RETRIEVED_AT,
		electedBecause:
			"Overture states the ODbL for both themes. Its CC BY 4.0 inputs are credited in the theme attribution lists.",
		operations: permittedByGrant({
			fetch: "Both themes are released under the ODbL, which grants copying.",
			convert: "The ODbL grants adapting the database.",
			adapt: "The ODbL grants adapting the database. A derivative database stays under the ODbL.",
			redistribute: "The ODbL grants distribution with the attribution lists the theme pages give.",
			"commercial-sublicense": "The ODbL places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-overture-divisions",
		state: LicenseReviewState.Elected,
		electedTerms: "Open Data Commons Open Database License, as Overture states for the divisions theme",
		spdx: "ODbL-1.0",
		retrievedCopy: `${TERMS}/international-overture-divisions.md`,
		retrievedAt: "2026-12-10",
		electedBecause:
			"Overture publishes the divisions theme under ODbL-1.0 and lists its CC BY 4.0 upstream inputs on the attribution page.",
		operations: permittedByGrant({
			fetch: "The divisions theme is released under the ODbL, which grants copying.",
			convert: "The ODbL grants adapting the database.",
			adapt: "The ODbL grants adapting the database. A derivative database stays under the ODbL.",
			redistribute: "The ODbL grants distribution with the attribution list the divisions section gives.",
			"commercial-sublicense": "The ODbL places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-overture-places",
		state: LicenseReviewState.Elected,
		electedTerms:
			"CDLA-Permissive-2.0 (Meta, Microsoft, PinMeTo, Krick, RenderSEO, DAC, BrightQuery, Birdeye, Uberall, " +
			"OpenTravel Alliance), Apache-2.0 (Foursquare, Copyright 2024 Foursquare Labs, Inc.), and CC0-1.0 " +
			"(AllThePlaces)",
		spdx: "CDLA-Permissive-2.0 AND Apache-2.0 AND CC0-1.0",
		retrievedCopy: `${TERMS}/international-overture-places.md`,
		retrievedAt: "2026-12-10",
		electedBecause:
			"Every listed upstream provider in Overture's Places theme grants permissive use, adaptation, and redistribution " +
			"compatible with ODbL-1.0 basemap outputs when Apache-2.0 Foursquare copyright and notice credits are kept.",
		operations: permittedByGrant({
			fetch: "CDLA-Permissive-2.0 §3.1, Apache-2.0 §2, and CC0-1.0 §2 grant copying the dataset.",
			convert: "CDLA-Permissive-2.0 §3.1, Apache-2.0 §2, and CC0-1.0 §2 grant transforming the data.",
			adapt: "CDLA-Permissive-2.0 §3.1 and §5.4 (Results), Apache-2.0 §2, and CC0-1.0 §2 grant derivative outputs.",
			redistribute:
				"Apache-2.0 §4 permits redistribution with the Foursquare copyright and modification notice. " +
				"CDLA-Permissive-2.0 §5.4 imposes no obligations on computational results, and CC0-1.0 waives copyright.",
			"commercial-sublicense": "None of CDLA-Permissive-2.0, Apache-2.0, or CC0-1.0 restricts commercial use.",
		}),
	},
	{
		licenseID: "international-koppen-geiger-2023",
		state: LicenseReviewState.Elected,
		electedTerms: "Creative Commons Attribution 4.0 International (CC BY 4.0)",
		spdx: "CC-BY-4.0",
		retrievedCopy: `${TERMS}/international-koppen-geiger-2023.md`,
		retrievedAt: "2026-12-10",
		electedBecause:
			"GloH2O and the Scientific Data 2023 paper release the Köppen-Geiger maps under CC BY 4.0 with attribution to Beck et al. (2023).",
		operations: permittedByGrant({
			fetch: "CC BY 4.0 §2(a)(1)(A) grants reproduction.",
			convert: "CC BY 4.0 §2(a)(1)(B) grants producing Adapted Material, here the ZSTD-tiled grid.",
			adapt: "CC BY 4.0 §2(a)(1)(B) grants adapting the grid into per-building facade style bytes.",
			redistribute: "CC BY 4.0 §2(a)(1) grants sharing, conditioned by §3(a) on attribution and a modification note.",
			"commercial-sublicense": "CC BY 4.0 places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-meta-wri-chm",
		state: LicenseReviewState.Elected,
		electedTerms: "Creative Commons Attribution 4.0 International",
		spdx: "CC-BY-4.0",
		retrievedCopy: `${TERMS}/international-meta-wri-chm.md`,
		retrievedAt: RETRIEVED_AT,
		electedBecause: "The registry entry gives one license.",
		operations: permittedByGrant({
			fetch: "CC BY 4.0 §2(a)(1)(A) grants reproduction.",
			convert: "CC BY 4.0 §2(a)(1)(B) grants producing Adapted Material.",
			adapt: "CC BY 4.0 §2(a)(1)(B) grants producing Adapted Material, here the treetop points.",
			redistribute: "CC BY 4.0 §2(a)(1) grants sharing, conditioned by §3(a) on attribution and a modification note.",
			"commercial-sublicense": "CC BY 4.0 places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-esa-worldcover-2021",
		state: LicenseReviewState.Elected,
		electedTerms: "Creative Commons Attribution 4.0 International (CC BY 4.0)",
		spdx: "CC-BY-4.0",
		retrievedCopy: `${TERMS}/international-esa-worldcover.md`,
		retrievedAt: "2026-12-14",
		electedBecause: "ESA WorldCover releases the 2021 v200 product globally under CC BY 4.0.",
		operations: permittedByGrant({
			fetch: "CC BY 4.0 §2(a)(1)(A) grants reproduction.",
			convert: "CC BY 4.0 §2(a)(1)(B) grants producing Adapted Material, here vector landcover and biome tiles.",
			adapt: "CC BY 4.0 §2(a)(1)(B) grants adapting the classification into OKLab biome albedos.",
			redistribute: "CC BY 4.0 §2(a)(1) grants sharing, conditioned by §3(a) on attribution and a modification note.",
			"commercial-sublicense": "CC BY 4.0 places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-copernicus-dem-glo30",
		state: LicenseReviewState.Elected,
		electedTerms: "Copernicus WorldDEM-30 Free and Open License (EU/ESA)",
		retrievedCopy: `${TERMS}/international-copernicus-dem-glo30.md`,
		retrievedAt: "2026-12-14",
		electedBecause:
			"Copernicus GLO-30 is distributed worldwide under the Copernicus open license permitting commercial use and " +
			"derived products with the DLR/Airbus/Copernicus attribution notice.",
		operations: permittedByGrant({
			fetch: "Copernicus GLO-30 is published on AWS Open Data for free global access.",
			convert: "The Copernicus DEM license grants reproduction and transformation.",
			adapt: "The Copernicus DEM license grants deriving slope-tinted albedo values.",
			redistribute: "The Copernicus DEM license permits redistribution with the required DLR/Airbus/Copernicus credit.",
			"commercial-sublicense": "The Copernicus DEM license permits commercial use worldwide.",
		}),
	},
	{
		licenseID: "international-nasa-blue-marble-ng",
		state: LicenseReviewState.Elected,
		electedTerms: "U.S. Government Public Domain (NASA Earth Observatory)",
		retrievedCopy: `${TERMS}/international-nasa-blue-marble-ng.md`,
		retrievedAt: "2026-12-14",
		electedBecause: "NASA Earth Observatory places Blue Marble Next Generation imagery in the U.S. public domain.",
		operations: permittedByGrant({
			fetch: "NASA imagery is in the U.S. public domain.",
			convert: "Public domain imagery may be converted without restriction.",
			adapt: "Public domain imagery may be adapted into OKLab chromaticity priors.",
			redistribute: "Public domain imagery may be redistributed freely with voluntary NASA credit.",
			"commercial-sublicense": "Public domain imagery carries no commercial use restriction.",
		}),
	},
	{
		licenseID: "international-daylight",
		state: LicenseReviewState.Elected,
		electedTerms: "Open Data Commons Open Database License",
		spdx: "ODbL-1.0",
		retrievedCopy: `${TERMS}/international-daylight.md`,
		retrievedAt: RETRIEVED_AT,
		electedBecause:
			"The attribution page states the ODbL for the distribution. Its landcover derives from ESA WorldCover 2020, " +
			"which ESA releases under CC BY 4.0 (packages/structures/data/licenses/international-esa-worldcover.md).",
		operations: permittedByGrant({
			fetch: "The ODbL grants copying.",
			convert: "The ODbL grants adapting the database.",
			adapt: "The ODbL grants adapting the database. A derivative database stays under the ODbL.",
			redistribute: "The ODbL grants distribution with the attribution the page lists.",
			"commercial-sublicense": "The ODbL places no restriction on commercial use.",
		}),
	},
	{
		licenseID: "international-natural-earth",
		state: LicenseReviewState.Elected,
		electedTerms: "Public domain, as the Natural Earth terms of use state",
		retrievedCopy: `${TERMS}/international-natural-earth.md`,
		retrievedAt: RETRIEVED_AT,
		electedBecause: "The terms page dedicates every version of the data to the public domain.",
		operations: permittedByGrant({
			fetch: "The data is in the public domain.",
			convert: '"You may use the maps in any manner, including modifying the content and design".',
			adapt: '"You may use the maps in any manner, including modifying the content and design".',
			redistribute: '"No permission is needed to use Natural Earth."',
			"commercial-sublicense": "The data is in the public domain.",
		}),
	},
	{
		licenseID: "international-terrain-tiles",
		state: LicenseReviewState.Elected,
		electedTerms:
			"Each input's own terms: public domain (USGS, NOAA), CC BY 4.0 (Austria, Australia, New Zealand, Norway, " +
			"ArcticDEM), the Open Government Licences of Canada and the United Kingdom, INEGI's free-use terms, and " +
			"Delegated Regulation (EU) No 1159/2013 for EU-DEM",
		retrievedCopy: `${TERMS}/international-terrain-tiles-inputs.md`,
		retrievedAt: "2026-10-24",
		electedBecause:
			"Every input's publisher permits reproduction, adaptation and redistribution with a source credit, which the " +
			`map gives for each input listed in ${TERMS}/international-terrain-tiles.md.`,
		operations: permittedByGrant({
			fetch: "The tiles are published on AWS Open Data without access constraints.",
			convert: 'Regulation 1159/2013 Art. 7(1)(d): "adaptation, modification and combination with other data".',
			adapt: 'OGL v3: "adapt the Information"; INEGI: "Puede adaptar y reordenar la información."',
			redistribute: 'Regulation 1159/2013 Art. 7(1)(b): "distribution"; OGL – Canada: "publish, ... distribute".',
			"commercial-sublicense":
				'OGL v3: "exploit the Information commercially"; INEGI: "Puede explotar comercialmente la información". ' +
				"Regulation 1159/2013 Art. 7 permits use worldwide without a purpose limit.",
		}),
	},
	{
		licenseID: "international-wikimedia-commons-models",
		state: LicenseReviewState.Unchecked,
		publisherStatement: "Licensed per file, under terms each file page states.",
		note: RESEARCH_HANDOFF_NOTE,
	},
	{
		licenseID: "international-3dmr-4",
		state: LicenseReviewState.Elected,
		electedTerms: "Creative Commons CC0 1.0 Universal Public Domain Dedication",
		spdx: "CC0-1.0",
		retrievedCopy: `${TERMS}/international-3dmr-4.md`,
		retrievedAt: "2026-11-04",
		electedBecause:
			"3DMR states CC0 1.0 for the model, and the Blend Swap file it was taken from states CC Zero, so both the " +
			"uploader and the original author dedicated it.",
		operations: permittedByGrant({
			fetch: "CC0 1.0 §2 waives copyright, including the right to reproduce the work.",
			convert: "CC0 1.0 §2 waives the right to adapt the work.",
			adapt: "CC0 1.0 §2 waives the right to adapt the work.",
			redistribute: "CC0 1.0 §2 waives the rights of distribution and public display.",
			"commercial-sublicense": "CC0 1.0 §2 waives every right for any purpose, including commercial purposes.",
		}),
	},
	{
		licenseID: "international-etopo-2022",
		state: LicenseReviewState.Elected,
		electedTerms: "Creative Commons Zero 1.0 Universal Public Domain Dedication",
		spdx: "CC0-1.0",
		retrievedCopy: `${TERMS}/international-etopo-2022.md`,
		retrievedAt: "2026-12-02",
		electedBecause:
			"NOAA NCEI metadata for DOI 10.25921/fd45-gt74 dedicates the model worldwide under CC0-1.0, excluding only " +
			"navigation.",
		operations: permittedByGrant({
			fetch: "CC0 1.0 §2 waives copyright, including the right to reproduce the work.",
			convert: "CC0 1.0 §2 waives the right to adapt the work.",
			adapt: "CC0 1.0 §2 waives the right to adapt the work.",
			redistribute: "CC0 1.0 §2 waives the rights of distribution and public display.",
			"commercial-sublicense": "CC0 1.0 §2 waives every right for any purpose, including commercial purposes.",
		}),
	},
	{
		licenseID: "international-ffs-public-domain",
		state: LicenseReviewState.Elected,
		electedTerms:
			"Original Mailwoman FFS procedural meshes (CC-BY-NC-SA-4.0 OR LicenseRef-Commercial) of worldwide public-domain monuments",
		spdx: "CC-BY-NC-SA-4.0 OR LicenseRef-Commercial",
		retrievedCopy: `${TERMS}/international-ffs-public-domain.md`,
		retrievedAt: "2027-01-01",
		electedBecause:
			"Teffen Ellis owns the original procedural Blender geometry and authorizes commercial operation and sublicensing " +
			"through Nirrius LLC d/b/a Sister Software alongside CC-BY-NC-SA-4.0 public redistribution; every underlying " +
			"monument is audited as worldwide public domain in mailwoman/ffs.",
		operations: permittedByGrant({
			fetch: "Authored in mailwoman/ffs by Teffen Ellis for Mailwoman Earth.",
			convert: "Dual-licensed under CC-BY-NC-SA-4.0 OR LicenseRef-Commercial by Teffen Ellis.",
			adapt: "Dual-licensed under CC-BY-NC-SA-4.0 OR LicenseRef-Commercial by Teffen Ellis.",
			redistribute: "Publicly redistributed under CC-BY-NC-SA-4.0 with attribution to Teffen Ellis.",
			"commercial-sublicense": "Commercial licensing administered by Nirrius LLC d/b/a Sister Software.",
		}),
	},
]
