# `@mailwoman/undersea`

This private workspace builds the IHO-IOC GEBCO Gazetteer of Undersea Feature Names into a sealed layer
and a browser asset. Earth draws the asset's names on the ocean and searches them, so a query such as
`Mariana Trench` finds the trench. Issue #2896 records the source decision.

## Source and terms

NOAA NCEI publishes the gazetteer as a public ArcGIS feature service owned by `ncei_noaa`:
`https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/Undersea_Features/FeatureServer`.
Layer 0 holds points, layer 1 lines and layer 2 polygons. Each record has `NAME`, `TYPE` (the generic term,
such as `Trench`) and `FEATURE_ID`. The service records no depth.

The manifest records `LicenseRef-GEBCO-Operator-Election`: the operator's own election of 2026-11-02, made
without a written grant. GEBCO and NOAA NCEI publish the gazetteer with a citation request and no stated
restriction, and GEBCO's disclaimer excludes only use for navigation or for safety at sea.
`docs/engineering/reference/layer-interface.mdx` records the basis. The citation `IHO-IOC GEBCO Gazetteer of
Undersea Feature Names, www.gebco.net` is in the manifest and the Earth footer. A request for written
confirmation has gone to GEBCO, and if its reply restricts reuse, the layer moves to GeoNames class `U`.

## Build

```sh
yarn workspace @mailwoman/undersea build:layer
```

The run reads the three service layers into `$MAILWOMAN_DATA_ROOT/snapshots/undersea/<date>/`, with a
`receipt.json` holding each file's record count and SHA-256. It refuses a pull whose count differs from the
count the service declares. `--source <dir>` rebuilds from a kept download.

It writes two files under `$MAILWOMAN_DATA_ROOT/db/undersea/`:

- `undersea-gebco.db` holds the `undersea_feature` table, one row per record and geometry kind with the
  publisher's geometry as GeoJSON, plus `layer_manifest` and `layer_coverage`. Coverage rows use the
  `source_present` basis at H3 resolution 3.
- `undersea-features.geojson` is the browser asset. A line keeps its longest part, so a label can follow a
  trench. A point or polygon becomes its label point, with its bounding box in the properties.

## Depths

The service records no depth. The build reads one through the tile worker at z8, from the terrarium elevation tiles the map draws.
Those tiles hold NOAA ETOPO1 bathymetry offshore at about 1.8 km per sample. Only a
depression gets a depth: a deep, hole, trench, trough, basin, plain, canyon, valley or caldera reports its
deepest sample. The grid reads Challenger Deep at −10,763 m against about −10,920 m surveyed, so a depth is
the grid's value rather than a sounding. A rise gets none, because the grid smooths a summit away: Vema
Seamount, about 11 m below the surface at its top, reads −1,206 m.

## Published asset

The 2026-11-02 pull held 2,632 points, 1,128 lines and 1,652 polygons, and the build kept all 5,412. It read
a depth for 1,175 of the 1,176 depressions. Earth reads the asset from
`https://public.mailwoman.post/undersea/gebco-2026-11-02/v2/undersea-features.geojson`. The path is served as
immutable, so a changed asset goes to a new path, and `PRODUCTION_CONFIG.underseaFeaturesURL` in
`packages/earth/lib/config.ts` moves with it.

## Bathymetry tiles

`tools/bathymetry.run.ts` builds Earth's ocean-depth raster PMTiles archive from the NOAA NCEI ETOPO 2022
15-arc-second ice-surface global relief model (288 15-degree GeoTIFF tiles, CC0 1.0, DOI
`10.25921/fd45-gt74`, not for navigation).

```sh
yarn workspace @mailwoman/undersea build:bathymetry --fetch --build --max-zoom 9 --format png
```

The fetch downloads all 288 GeoTIFFs with a SHA-256 `receipt.json` into
`$MAILWOMAN_DATA_ROOT/snapshots/etopo-2022-15s/`. The build stitches them into a virtual mosaic, warps
float32 elevations to Web Mercator with cubic-spline resampling (`gdalwarp -r cubicspline`), applies the
shared `OCEAN_DEPTH_STOPS` color ramp offline (`gdaldem color-relief -alpha`), builds an MBTiles pyramid
with `average` overviews from `maxZoom` down to z0 (skipping all-transparent land tiles), and converts the
archive to `$MAILWOMAN_DATA_ROOT/tiles/bathymetry/bathymetry.v1.pmtiles`. Pass `--publish` (with `.env`
loaded for `RCLONE_S3_*`) to upload to `mailwoman-tiles` R2.

`tools/contours.run.ts` extracts smoothed vector bathymetric contour lines (isobaths) from the same
288-tile ETOPO 2022 snapshot:

```sh
yarn workspace @mailwoman/undersea build:contours --build --publish
```

The pipeline smooths the mosaic across two geographic warp passes (`average` at 45 arc-seconds, then
`cubicspline` at 30 arc-seconds), extracts 11 depth tiers from `-100 m` to `-10,000 m` with `gdal_contour`,
drops short micro-loops, applies Chaikin subdivision, and packs the `isobaths` vector layer into
`$MAILWOMAN_DATA_ROOT/tiles/bathymetry/bathymetry-contours.v2.pmtiles` with `tippecanoe`.
