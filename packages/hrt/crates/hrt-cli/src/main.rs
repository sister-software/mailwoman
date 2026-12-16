// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `hrt`, the Hilbert Rust Tiler.
//!
//! Commands:
//! - `hrt extract <input.osm.pbf> <staging-dir> [borders=<borders.json>] [flush-rows=<n>]
//!   [tiles=<output.pmtiles> [layer=<name>[,<name>]] ...]` extracts addresses, named roads, POIs, places, and
//!   infrastructure features into ZSTD-compressed Parquet partitions (`kind=<k>/country=<cc>/part-*.parquet`) with a
//!   `staging-manifest.json` provenance file. Passing `tiles=<output.pmtiles>` builds the PMTiles basemap archive in
//!   the same pass 1 and pass 2 scan.
//! - `hrt render-test <input.osm.pbf> <output.pmtiles>` builds an archive with the parity profile.
//! - `hrt basemap-test <input.osm.pbf> <output.pmtiles> layer=<name>[,<name>] [borders=<borders.json>] [raw]
//!   [places=<places.csv>] [qrank=<qrank.csv.gz>] [ne=<gpkg or zip>] [osm-water=<zip>] [osm-land=<zip>]
//!   [landcover=<daylight-landcover.gpkg>] [worldcover=<worldcover.parquet>] [treetops=<treetops.parquet>]
//!   [clip=<polygon.geojson>] [clip-buffer=<pixels>] [pgf=<pgf-encoding.zip>]
//!   [overture-buildings=<theme=buildings directory>] [overture-divisions=<theme=divisions directory>] [no-footprints]
//!   [bounds=<west,south,east,north>] [chunk-mb=<n>] [gzip-level=<0..9>]`
//!   builds ported layers of the basemap profile as `packages/hrt/parity/LayerDump.java` builds the fork's own. An
//!   input of `-` reads no OpenStreetMap file. `overture-buildings` takes the `buildings` layer's footprints from
//!   Overture instead of OpenStreetMap, `no-footprints` keeps only its address points, and `bounds` replaces the
//!   OpenStreetMap header's bounds, which a build without an OpenStreetMap file otherwise lacks. `raw`
//!   skips post-processing, `clip` clips every tile to the polygon, buffered by `clip-buffer` (default 4) pixels of a
//!   256-pixel tile as a fraction of the polygon's larger side, and `pgf` registers the fork's fonts so names in their
//!   scripts get `pgf:` attributes.
//! - `hrt building-tiles <theme=buildings directory> <output.pmtiles> [bounds=<west,south,east,north>]
//!   [osm=<input.osm.pbf>] [coarse=12,13|13|12|none]` writes the compact building tiles
//!   `hrt_profile::building_buffers` describes across coarse mid-zoom tiers and full-detail z14 tiles. With an
//!   OpenStreetMap file, buildings join its tags and walls are classified against its roads.
//! - `hrt commercial-analyze <theme=buildings dir> <places.parquet> <out-dir> [bounds=<west,south,east,north>]`
//!   links public-facing Overture venues to building footprints, clusters commercial corridors into
//!   `<out-dir>/commercial-areas.parquet`, and writes enriched building footprints with graph-colored
//!   `commercial_tint` into `<out-dir>/theme=buildings/`.
//! - `hrt nature <output.pmtiles> [treetops=<path>] [worldcover=<path>] [landcover=<daylight.gpkg>] [ne=<gpkg>]
//!   [osm=<input.osm.pbf>] [layer=<name>[,<name>]] [max-zoom=<zoom>] [bounds=<west,south,east,north>]
//!   [chunk-mb=<n>] [gzip-level=<0..9>]` builds a standalone `nature.pmtiles` archive holding `landcover` (z0–z15) and
//!   `trees` (z15), updated independently from human-development basemap layers.
//! - `hrt nature-extract canopy <chm.tif> <treetops.parquet> [bounds=<w,s,e,n>] [min-height=<m>] [min-spacing=<m>]`
//!   detects individual tree crown peaks from a 1 m canopy-height GeoTIFF into `pm:treetops` GeoParquet.
//! - `hrt nature-extract worldcover <worldcover.tif> <worldcover.parquet> [bounds=<w,s,e,n>] [min-pixels=<n>]
//!   [simplify=<px>]` polygonizes an ESA WorldCover 10 m GeoTIFF into GeoParquet.
//! - `hrt overlay <export directory> <output.pmtiles> [max-zoom=<zoom>] [bounds=<west,south,east,north>]` builds the
//!   gazetteer overlay from a `mailwoman gazetteer build geoparquet` export: its boundaries and label points, each
//!   with the place's id and columns. The archive covers the world unless `bounds` limits it. With `postcodes-only`
//!   it holds only the export's postcodes, and without it every other placetype.
//! - `hrt pgf-probe <pgf-encoding.zip> <names.txt> <out.tsv>` writes each name beside its `pgf:` encoding, for
//!   comparison with `packages/hrt/parity/PgfProbe.java`.
//! - `hrt render-dump <input.osm.pbf>` prints every tile piece the parity profile renders, in the line format of
//!   `packages/hrt/parity/RenderDump.java`.
//! - `hrt clock <a.pmtiles> <b.pmtiles> [max details]` compares two archives tile by tile and exits 1 when any tile
//!   differs.
//! - `hrt record <archive.pmtiles> <out.jsonl>` writes the per-tile parity record: each layer's feature count and the
//!   digest of its features in the form `clock` compares.
//! - `hrt inspect <archive.pmtiles> [min-tiles=<n>] [min-bytes=<n>] [require-layer=<name>[,...]]` reads the PMTiles v3
//!   header and metadata JSON to verify tile counts, byte floor, and layer presence before upload.
//! - `hrt extract-cells <input.osm.pbf> <cells-dir> [zoom=6] [bounds=<w,s,e,n>] [chunk-mb=<n>]` runs pass 1 and
//!   pass 2 once and partitions resolved OpenStreetMap features into ZSTD-1 compressed Hilbert cell files plus
//!   `global.hcf.zst` and `cells-index.json`.
//! - `hrt build-cells <cells-dir> <out-dir> layer=<name>[,<name>] [cell=<z/x/y>[,...]] [force] [<basemap options>...]`
//!   builds a two-tier cell-cached tileset (`z0-z6.pmtiles` + `cells/<h6>-<sha8>.pmtiles` + `cells-manifest.json`),
//!   skipping unchanged cells via `STAGE_COMPLETE.json` and PMTiles metadata derivation stamps.
//! - `hrt pmtiles-patch <base.pmtiles> <patch.pmtiles> <output.pmtiles> [cell=<z/x/y>[,...]]` patches a replacement archive
//!   over a base archive by raw compressed tile copy outside the patched Hilbert intervals.
//! - `hrt titrate <input.osm.pbf> [threads=<n[,n...]>] [chunk-mb=<n[,n...]>] [gzip-level=<0..9[,...]>] [repeat=<n>]
//!   [<basemap-test options>...]` sweeps thread count, sort-chunk memory, and tile gzip level in isolated child runs
//!   and prints wall clock, peak RSS, and archive size for each configuration.

mod basemap_profile;
mod building_tiles;
mod canopy_plan;
mod cells;
mod clock;
mod commercial_cmd;
mod coverage_cmd;
mod extract_cmd;
mod fill_runs;
mod geojson_cmd;
mod ghsl;
mod inspect;
mod land_texture;
mod merge_probe;
mod nature_profile;
mod osm_style_store;
mod overlay_profile;
mod parity_profile;
mod pgf_probe;
mod pipeline;
mod progress;
mod record;
mod render_dump;
mod titrate;

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

use hrt_core::process::peak_rss_kib;
use hrt_profile::Profile;

/// Builds `output` with `profile`. An `input` of `-` reads no OpenStreetMap file, for an archive built from the extra
/// sources alone.
fn build(
	input: &str,
	bounds: Option<[f64; 4]>,
	extra: &[pipeline::ExtraSource],
	output: &str,
	profile: &impl Profile,
) -> ExitCode {
	build_with_options(
		input,
		bounds,
		extra,
		output,
		profile,
		pipeline::PipelineOptions::default(),
	)
}

/// Builds `output` with `profile` and explicit sort-chunk and compression options.
fn build_with_options(
	input: &str,
	bounds: Option<[f64; 4]>,
	extra: &[pipeline::ExtraSource],
	output: &str,
	profile: &impl Profile,
	pipeline_options: pipeline::PipelineOptions,
) -> ExitCode {
	let started = Instant::now();
	let output = PathBuf::from(output);
	let input = (input != "-").then(|| PathBuf::from(input));
	let scratch = tempfile::tempdir().expect("a scratch directory");
	match pipeline::build_with_options(
		input.as_deref(),
		bounds,
		extra,
		&output,
		scratch.path(),
		profile,
		pipeline_options,
	) {
		Ok(report) => {
			eprintln!("render: {:?}", report.render);
			eprintln!("sorted {} records into {} tiles", report.records, report.tiles);
			if let Some(archive) = &report.archive {
				eprintln!("archive: {archive:?}");
			}
			if let Some(rss_kib) = peak_rss_kib() {
				eprintln!("peak rss: {rss_kib} KiB");
			}
			eprintln!("built {} in {:.2?}", output.display(), started.elapsed());
			ExitCode::SUCCESS
		}
		Err(error) => {
			eprintln!("build failed: {error}");
			ExitCode::FAILURE
		}
	}
}

/// `west,south,east,north` degrees, or `None` unless all four parse and west < east and south < north.
fn parse_bounds(text: &str) -> Option<[f64; 4]> {
	let values: Vec<f64> = text.split(',').filter_map(|part| part.parse().ok()).collect();
	match values[..] {
		[west, south, east, north] if west < east && south < north => Some([west, south, east, north]),
		_ => None,
	}
}

fn usage() -> ExitCode {
	eprintln!(
		"usage: hrt extract <input.osm.pbf> <staging-dir> [borders=<path>] [flush-rows=<n>] [tiles=<output.pmtiles> [layer=<name>[,<name>]] ...]"
	);
	eprintln!("       hrt render-test <input.osm.pbf> <output.pmtiles>");
	eprintln!(
		"       hrt basemap-test <input.osm.pbf> <output.pmtiles> layer=<name>[,<name>] [borders=<path>] [places=<path>] [qrank=<path>] [raw] [ne=<path>] [osm-water=<path>] [osm-land=<path>] [landcover=<path>] [worldcover=<path>] [treetops=<path>] [commercial-areas=<path>] [clip=<path>] [clip-buffer=<pixels>] [pgf=<path>] [overture-buildings=<dir>] [overture-divisions=<dir>] [no-footprints] [bounds=<w,s,e,n>] [chunk-mb=<n>] [gzip-level=<0..9>]"
	);
	eprintln!(
		"       hrt nature <output.pmtiles> [treetops=<path>] [chm-coverage=<path>] [worldcover=<path>] [landcover=<path>] [ne=<path>] [osm=<file.osm.pbf>] [layer=<name>[,<name>]] [max-zoom=<zoom>] [bounds=<w,s,e,n>] [chunk-mb=<n>] [gzip-level=<0..9>]"
	);
	eprintln!(
		"       hrt nature-extract canopy <chm.tif> <treetops.parquet> [coverage=<chm_coverage.parquet>] [bounds=<w,s,e,n>] [min-height=<m>] [min-spacing=<m>]"
	);
	eprintln!(
		"       hrt nature-extract canopy-region <w,s,e,n|quadkeys.txt> <output-dir> [cache=<dir>] [min-height=<m>] [min-spacing=<m>] [jobs=<n>] [delete-tifs]"
	);
	eprintln!(
		"       hrt canopy-plan <smod.tif> <output-quadkeys.txt> [cache=<dir>] [min-smod=<11..30>] [bounds=<w,s,e,n>] [extra-bbox=<w,s,e,n>]"
	);
	eprintln!(
		"       hrt nature-extract worldcover <worldcover.tif> <worldcover.parquet> [bounds=<w,s,e,n>] [min-pixels=<n>] [simplify=<px>]"
	);
	eprintln!("       hrt commercial-analyze <theme=buildings dir> <places.parquet> <out-dir> [bounds=<w,s,e,n>]");
	eprintln!(
		"       hrt building-tiles <theme=buildings dir> <output.pmtiles> [bounds=<w,s,e,n>] [osm=<file.osm.pbf>] [coarse=12,13|13|12|none]"
	);
	eprintln!("       hrt overlay <export dir> <output.pmtiles> [max-zoom=<zoom>] [bounds=<w,s,e,n>] [postcodes-only]");
	eprintln!(
		"       hrt coverage <output.pmtiles> [data-root=<dir>] [fine-res=9] [halo-res=7] [rollup=7,5] [domain-res=6] [max-zoom=12] [no-streets] [no-interp] [no-postcode]"
	);
	eprintln!(
		"       hrt geojson <input.geojson> <output.pmtiles> layer=<name> [max-zoom=<z>] [name=<title>] [attribution=<text>]"
	);
	eprintln!("       hrt pgf-probe <pgf-encoding.zip> <names.txt> <out.tsv>");
	eprintln!("       hrt render-dump <input.osm.pbf>");
	eprintln!("       hrt clock <a.pmtiles> <b.pmtiles> [max details]");
	eprintln!("       hrt record <archive.pmtiles> <out.jsonl>");
	eprintln!("       hrt extract-cells <input.osm.pbf> <cells-dir> [zoom=6] [bounds=<w,s,e,n>] [chunk-mb=<n>]");
	eprintln!(
		"       hrt build-cells <cells-dir> <out-dir> layer=<name>[,<name>] [cell=<z/x/y>[,...]] [force] [<basemap-test options>...]"
	);
	eprintln!("       hrt pmtiles-patch <base.pmtiles> <patch.pmtiles> <output.pmtiles> [cell=<z/x/y>[,...]]");
	eprintln!("       hrt inspect <archive.pmtiles> [min-tiles=<n>] [min-bytes=<n>] [require-layer=<name>[,...]]");
	eprintln!(
		"       hrt titrate <input.osm.pbf> [threads=<n[,n...]>] [chunk-mb=<n[,n...]>] [gzip-level=<0..9[,...]>] [repeat=<n>] [<basemap-test options>...]"
	);
	ExitCode::from(2)
}

fn main() -> ExitCode {
	let args: Vec<String> = std::env::args().skip(1).collect();
	match args.first().map(String::as_str) {
		Some("coverage") if args.len() >= 2 => coverage_cmd::run(&args[1..]),
		Some("geojson") if args.len() >= 3 => geojson_cmd::run(&args[1..]),
		Some("extract") if args.len() >= 3 => extract_cmd::run(&args[1..]),
		Some("render-test") if args.len() == 3 => build(&args[1], None, &[], &args[2], &parity_profile::ParityProfile),
		Some("merge-probe") if args.len() == 6 => {
			let tile: Vec<u32> = args[2].split('/').filter_map(|part| part.parse().ok()).collect();
			if tile.len() != 3 {
				return usage();
			}
			match merge_probe::probe(
				&PathBuf::from(&args[1]),
				tile[0] as u8,
				tile[1],
				tile[2],
				&args[3],
				&args[4],
				&PathBuf::from(&args[5]),
			) {
				Ok(()) => ExitCode::SUCCESS,
				Err(error) => {
					eprintln!("merge-probe failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("building-tiles") if (3..=6).contains(&args.len()) => {
			let mut bounds = None;
			let mut osm = None;
			let mut coarse_tiers = hrt_profile::building_buffers::DEFAULT_COARSE_TIERS.to_vec();
			for option in &args[3..] {
				if let Some(text) = option.strip_prefix("bounds=") {
					let Some(parsed) = parse_bounds(text) else {
						eprintln!("bounds must be bounds=west,south,east,north degrees, but was {option}");
						return ExitCode::FAILURE;
					};
					bounds = Some(parsed);
				} else if let Some(path) = option.strip_prefix("osm=") {
					osm = Some(PathBuf::from(path));
				} else if let Some(spec) = option.strip_prefix("coarse=") {
					coarse_tiers.clear();
					if spec != "none" {
						for token in spec.split(',') {
							match token {
								"12" => coarse_tiers.push(hrt_profile::building_buffers::CoarseTier::Z12),
								"13" => coarse_tiers.push(hrt_profile::building_buffers::CoarseTier::Z13),
								_ => {
									eprintln!("coarse must be none, 12, 13, or 12,13, but was {option}");
									return ExitCode::FAILURE;
								}
							}
						}
						coarse_tiers.sort_by_key(|tier| tier.zoom);
						coarse_tiers.dedup_by_key(|tier| tier.zoom);
					}
				} else {
					eprintln!(
						"building-tiles takes bounds=<w,s,e,n>, osm=<file.osm.pbf>, and coarse=12,13|13|12|none, but was given {option}"
					);
					return ExitCode::FAILURE;
				}
			}
			let started = Instant::now();
			let scratch = tempfile::tempdir().expect("a scratch directory");
			match building_tiles::build(
				&PathBuf::from(&args[1]),
				bounds,
				osm.as_deref(),
				&PathBuf::from(&args[2]),
				scratch.path(),
				&coarse_tiers,
			) {
				Ok(report) => {
					eprintln!(
						"read {} rows; wrote {} z14 records ({} tiles) and {} coarse records ({} tiles), {} archive bytes",
						report.rows,
						report.records,
						report.tiles,
						report.coarse_records,
						report.coarse_tiles,
						report.archive_bytes
					);
					for stats in &report.by_zoom {
						let avg_bytes = stats.body_bytes.checked_div(stats.tiles).unwrap_or(0);
						eprintln!(
							"  z{}: {} tiles, {} records, {} gzip bytes ({} B/tile avg)",
							stats.zoom, stats.tiles, stats.records, stats.body_bytes, avg_bytes
						);
					}
					eprintln!(
						"OpenStreetMap: {} buildings, {} roads, {} rows joined",
						report.osm_buildings, report.osm_roads, report.joined
					);
					let [street, rear, party, open] = report.edges;
					eprintln!(
						"walls: {street} street, {rear} rear, {party} party, {open} open; {} attached, {} enclosed",
						report.attached, report.enclosed
					);
					if let Some(rss_kib) = peak_rss_kib() {
						eprintln!("peak rss: {rss_kib} KiB");
					}
					eprintln!("built {} in {:.2?}", args[2], started.elapsed());
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("building-tiles failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("commercial-analyze") if (4..=5).contains(&args.len()) => {
			let mut bounds = None;
			if let Some(option) = args.get(4) {
				if let Some(text) = option.strip_prefix("bounds=") {
					let Some(parsed) = parse_bounds(text) else {
						eprintln!("bounds must be bounds=west,south,east,north degrees, but was {option}");
						return ExitCode::FAILURE;
					};
					bounds = Some(parsed);
				} else {
					eprintln!("commercial-analyze takes bounds=<w,s,e,n>, but was given {option}");
					return ExitCode::FAILURE;
				}
			}
			let started = Instant::now();
			match commercial_cmd::run(
				&PathBuf::from(&args[1]),
				&PathBuf::from(&args[2]),
				&PathBuf::from(&args[3]),
				bounds,
			) {
				Ok(_) => {
					eprintln!("wrote commercial outputs to {} in {:.2?}", args[3], started.elapsed());
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("commercial-analyze failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("nature") if args.len() >= 2 => {
			let mut bounds = None;
			let mut osm = "-".to_owned();
			let mut extra = Vec::new();
			let mut profile = nature_profile::NatureProfile::default();
			let mut pipeline_options = pipeline::PipelineOptions::default();
			for option in &args[2..] {
				if let Some(text) = option.strip_prefix("bounds=") {
					match parse_bounds(text) {
						Some(parsed) => bounds = Some(parsed),
						None => {
							eprintln!("bounds must be west,south,east,north degrees, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("max-zoom=") {
					match text.parse::<u8>() {
						Ok(zoom) if zoom <= basemap_profile::MAX_ZOOM => profile.max_zoom = zoom,
						_ => {
							eprintln!("max-zoom must be 0 to {}, but was {text}", basemap_profile::MAX_ZOOM);
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(names) = option.strip_prefix("layer=") {
					profile.include_landcover = false;
					profile.include_trees = false;
					for name in names.split(',') {
						match name {
							"landcover" => profile.include_landcover = true,
							"trees" => profile.include_trees = true,
							_ => {
								eprintln!("nature layers are landcover, trees, but was {name}");
								return ExitCode::FAILURE;
							}
						}
					}
				} else if let Some(text) = option.strip_prefix("chunk-mb=") {
					match text.parse::<usize>() {
						Ok(mb) if mb >= 1 => pipeline_options.sort_chunk_bytes = mb << 20,
						_ => {
							eprintln!("chunk-mb must be an integer >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("gzip-level=") {
					match text.parse::<u32>() {
						Ok(level) if level <= 9 => pipeline_options.gzip_level = level,
						_ => {
							eprintln!("gzip-level must be an integer 0 to 9, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("treetops=") {
					extra.push(pipeline::ExtraSource {
						name: "treetops".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("chm-coverage=") {
					profile.has_chm_coverage = true;
					extra.push(pipeline::ExtraSource {
						name: "chm_coverage".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("worldcover=") {
					extra.push(pipeline::ExtraSource {
						name: "worldcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("landcover=") {
					extra.push(pipeline::ExtraSource {
						name: "landcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("ne=") {
					extra.push(pipeline::ExtraSource {
						name: "ne".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("osm=") {
					osm = path.to_owned();
				} else {
					return usage();
				}
			}
			build_with_options(&osm, bounds, &extra, &args[1], &profile, pipeline_options)
		}
		Some("nature-extract") if args.len() >= 4 => {
			let mode = args[1].as_str();
			let mut bounds = None;
			let mut min_height: u8 = 3;
			let mut min_spacing: f64 = 4.0;
			let mut min_pixels: usize = 4;
			let mut simplify: f64 = 0.6;
			let mut coverage_out: Option<PathBuf> = None;
			let mut cache_dir: Option<PathBuf> = None;
			let mut jobs: usize = 1;
			let mut delete_tifs = false;
			for option in &args[4..] {
				if let Some(text) = option.strip_prefix("bounds=") {
					match parse_bounds(text) {
						Some(parsed) => bounds = Some(parsed),
						None => {
							eprintln!("bounds must be west,south,east,north degrees, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("min-height=") {
					match text.parse::<u8>() {
						Ok(v) if v >= 1 => min_height = v,
						_ => {
							eprintln!("min-height must be an integer >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("min-spacing=") {
					match text.parse::<f64>() {
						Ok(v) if v > 0.0 => min_spacing = v,
						_ => {
							eprintln!("min-spacing must be > 0, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("min-pixels=") {
					match text.parse::<usize>() {
						Ok(v) if v >= 1 => min_pixels = v,
						_ => {
							eprintln!("min-pixels must be >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("simplify=") {
					match text.parse::<f64>() {
						Ok(v) if v >= 0.0 => simplify = v,
						_ => {
							eprintln!("simplify must be >= 0, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("coverage=") {
					coverage_out = Some(PathBuf::from(path));
				} else if let Some(path) = option.strip_prefix("cache=") {
					cache_dir = Some(PathBuf::from(path));
				} else if let Some(text) = option.strip_prefix("jobs=") {
					match text.parse::<usize>() {
						Ok(v) if v >= 1 => jobs = v,
						_ => {
							eprintln!("jobs must be an integer >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if option == "delete-tifs" {
					delete_tifs = true;
				} else {
					return usage();
				}
			}
			let started = Instant::now();
			match mode {
				"canopy" => {
					let input_tif = PathBuf::from(&args[2]);
					let output_parquet = PathBuf::from(&args[3]);
					let extracted = match hrt_sources::canopy::extract_treetops_streaming(
						&input_tif,
						bounds,
						min_height,
						min_spacing,
					) {
						Ok(res) => res,
						Err(error) => {
							eprintln!("could not extract canopy from {}: {error}", input_tif.display());
							return ExitCode::FAILURE;
						}
					};
					if let Err(error) =
						hrt_sources::canopy::write_treetops_parquet(&output_parquet, &extracted.treetops)
					{
						eprintln!("could not write {}: {error}", output_parquet.display());
						return ExitCode::FAILURE;
					}
					if let Some(cov_path) = coverage_out {
						let footprints = extracted
							.covered
							.map(|bbox| {
								vec![hrt_sources::canopy::ChmCoverageFootprint {
									quadkey: input_tif
										.file_stem()
										.and_then(|s| s.to_str())
										.unwrap_or("chm")
										.to_owned(),
									bbox,
								}]
							})
							.unwrap_or_default();
						if let Err(error) = hrt_sources::canopy::write_coverage_parquet(&cov_path, &footprints) {
							eprintln!("could not write {}: {error}", cov_path.display());
							return ExitCode::FAILURE;
						}
					}
					eprintln!(
						"extracted {} treetops from {}x{} window ({:.2} m/px) into {} in {:.2?}",
						extracted.treetops.len(),
						extracted.width,
						extracted.height,
						extracted.meters_per_pixel,
						output_parquet.display(),
						started.elapsed()
					);
					ExitCode::SUCCESS
				}
				"canopy-region" => {
					let output_dir = PathBuf::from(&args[3]);
					if let Err(error) = std::fs::create_dir_all(&output_dir) {
						eprintln!("could not create {}: {error}", output_dir.display());
						return ExitCode::FAILURE;
					}
					let cache = cache_dir.unwrap_or_else(|| output_dir.join("chm-cache"));
					let (plan_entries, clip_bounds) = if let Some(region_bounds) = parse_bounds(&args[2]) {
						let index_path = match hrt_sources::http_cache::fetch_to_cache(
							&format!("{}/tiles.geojson", hrt_sources::canopy::META_CHM_S3_BASE_URL),
							&cache.join("tiles.geojson"),
						) {
							Ok(p) => p,
							Err(error) => {
								eprintln!("failed fetching Meta/WRI tiles.geojson: {error}");
								return ExitCode::FAILURE;
							}
						};
						let available = match hrt_sources::canopy::parse_meta_chm_tiles_index(&index_path) {
							Ok(set) => set,
							Err(error) => {
								eprintln!("failed parsing tiles.geojson: {error}");
								return ExitCode::FAILURE;
							}
						};
						let matched: Vec<hrt_sources::canopy::QuadkeyPlanEntry> =
							hrt_sources::canopy::bing_z9_quadkeys_for_bounds(region_bounds)
								.into_iter()
								.filter(|qk| available.contains(qk))
								.map(|quadkey| hrt_sources::canopy::QuadkeyPlanEntry {
									quadkey,
									z12_mask: u64::MAX,
								})
								.collect();
						(matched, Some(region_bounds))
					} else {
						let qk_path = PathBuf::from(&args[2]);
						let text = match std::fs::read_to_string(&qk_path) {
							Ok(t) => t,
							Err(error) => {
								eprintln!("could not read quadkeys file {}: {error}", qk_path.display());
								return ExitCode::FAILURE;
							}
						};
						let mut list = Vec::new();
						for line in text.lines() {
							match hrt_sources::canopy::parse_quadkey_plan_line(line) {
								Ok(Some(entry)) => list.push(entry),
								Ok(None) => {}
								Err(error) => {
									eprintln!("invalid quadkey plan line in {}: {error}", qk_path.display());
									return ExitCode::FAILURE;
								}
							}
						}
						(list, bounds)
					};

					let opts = hrt_sources::canopy::StreamChmOptions {
						clip_bounds,
						min_height,
						min_spacing_m: min_spacing,
						jobs,
						delete_tifs,
					};
					let summary =
						match hrt_sources::canopy::stream_extract_chm_plan(&plan_entries, &output_dir, &cache, &opts) {
							Ok(summary) => summary,
							Err(error) => {
								eprintln!("canopy-region failed: {error}");
								return ExitCode::FAILURE;
							}
						};
					eprintln!(
						"streamed {} treetops across {} quadkeys (extracted={}, resumed={}) into {} and {} in {:.2?}",
						summary.total_treetops,
						summary.quadkeys_total,
						summary.quadkeys_extracted,
						summary.quadkeys_skipped_existing,
						summary.treetops_dir.display(),
						summary.coverage_path.display(),
						started.elapsed()
					);
					if let Some(rss_kib) = peak_rss_kib() {
						eprintln!("peak rss: {rss_kib} KiB");
					}
					ExitCode::SUCCESS
				}
				"worldcover" => {
					let input_tif = PathBuf::from(&args[2]);
					let output_parquet = PathBuf::from(&args[3]);
					let window = match hrt_sources::geotiff::read_window(&input_tif, bounds) {
						Ok(win) => win,
						Err(error) => {
							eprintln!("could not read {}: {error}", input_tif.display());
							return ExitCode::FAILURE;
						}
					};
					let patches = hrt_sources::nature::extract_worldcover(&window, min_pixels, simplify);
					if let Err(error) = hrt_sources::nature::write_worldcover_parquet(&output_parquet, &patches) {
						eprintln!("could not write {}: {error}", output_parquet.display());
						return ExitCode::FAILURE;
					}
					let counts = hrt_sources::nature::patch_class_counts(&patches);
					eprintln!(
						"extracted {} worldcover patches ({counts:?}) from {}x{} window into {} in {:.2?}",
						patches.len(),
						window.width,
						window.height,
						output_parquet.display(),
						started.elapsed()
					);
					ExitCode::SUCCESS
				}
				_ => usage(),
			}
		}
		Some("overlay") if (3..=6).contains(&args.len()) => {
			let mut bounds = None;
			let mut postcodes_only = false;
			let mut max_zoom = overlay_profile::DEFAULT_MAX_ZOOM;
			for option in &args[3..] {
				if let Some(text) = option.strip_prefix("bounds=") {
					let Some(parsed) = parse_bounds(text) else {
						eprintln!("bounds must be bounds=west,south,east,north degrees, but was {option}");
						return ExitCode::FAILURE;
					};
					bounds = Some(parsed);
				} else if let Some(text) = option.strip_prefix("max-zoom=") {
					match text.parse::<u8>() {
						Ok(zoom) if zoom <= basemap_profile::MAX_ZOOM => max_zoom = zoom,
						_ => {
							eprintln!("max-zoom must be 0 to {}, but was {text}", basemap_profile::MAX_ZOOM);
							return ExitCode::FAILURE;
						}
					}
				} else if option == "postcodes-only" {
					postcodes_only = true;
				} else {
					eprintln!(
						"overlay takes max-zoom=<zoom>, bounds=<w,s,e,n> and postcodes-only, but was given {option}"
					);
					return ExitCode::FAILURE;
				}
			}
			let extra = [pipeline::ExtraSource {
				name: "places".into(),
				path: PathBuf::from(&args[1]),
				format: pipeline::SourceFormat::GeoParquet,
			}];
			build(
				"-",
				bounds,
				&extra,
				&args[2],
				&overlay_profile::OverlayProfile {
					max_zoom,
					postcodes_only,
				},
			)
		}
		Some("pgf-probe") if args.len() == 4 => {
			match pgf_probe::probe(
				&PathBuf::from(&args[1]),
				&PathBuf::from(&args[2]),
				&PathBuf::from(&args[3]),
			) {
				Ok((lines, missing)) => {
					eprintln!("encoded {lines} names; {missing} glyphs missing from the table");
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("pgf-probe failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("basemap-test") if args.len() >= 4 => {
			let mut raw = false;
			let mut layers: Vec<String> = Vec::new();
			let mut countries = None;
			let mut wikidata = None;
			let mut qrank = None;
			let mut extra = Vec::new();
			let mut clip_path = None;
			let mut clip_buffer = hrt_profile::clip::DEFAULT_BUFFER;
			let mut fonts = None;
			let mut bounds = None;
			let mut footprints = hrt_profile::layers::buildings::Footprints::Osm;
			let mut pipeline_options = pipeline::PipelineOptions::default();
			let mut places_path: Option<PathBuf> = None;
			let mut wof_lookup: Option<hrt_profile::wof::WofLookup> = None;
			for option in &args[3..] {
				if let Some(path) = option.strip_prefix("overture-buildings=") {
					extra.push(pipeline::ExtraSource {
						name: "overture_buildings".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
					if footprints == hrt_profile::layers::buildings::Footprints::Osm {
						footprints = hrt_profile::layers::buildings::Footprints::Overture;
					}
				} else if let Some(path) = option.strip_prefix("overture-divisions=") {
					extra.push(pipeline::ExtraSource {
						name: "overture_divisions".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if option == "no-footprints" {
					footprints = hrt_profile::layers::buildings::Footprints::None;
				} else if let Some(text) = option.strip_prefix("bounds=") {
					match parse_bounds(text) {
						Some(parsed) => bounds = Some(parsed),
						None => {
							eprintln!("bounds must be west,south,east,north degrees, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("pgf=") {
					let path = PathBuf::from(path);
					match hrt_profile::pgf::FontRegistry::from_zip(&path, &hrt_profile::pgf::FORK_FONTS) {
						Ok(registry) => fonts = Some(registry),
						Err(error) => {
							eprintln!("could not read the fonts in {}: {error}", path.display());
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("clip=") {
					clip_path = Some(PathBuf::from(path));
				} else if let Some(text) = option.strip_prefix("clip-buffer=") {
					match text.parse::<f64>() {
						Ok(value) if value >= 0.0 => clip_buffer = value,
						_ => {
							eprintln!("clip-buffer must be a number >= 0, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("qrank=") {
					match hrt_profile::layers::pois::QrankDb::from_gzip_csv(&PathBuf::from(path)) {
						Ok(db) => qrank = Some(db),
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("places=") {
					places_path = Some(PathBuf::from(path));
					match hrt_profile::layers::places::WikidataConfigs::from_path(&PathBuf::from(path)) {
						Ok(configs) => wikidata = Some(configs),
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("wof-wikidata=") {
					match hrt_profile::wof::WofLookup::from_path(&PathBuf::from(path)) {
						Ok(lookup) => wof_lookup = Some(lookup),
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if option == "raw" {
					raw = true;
				} else if let Some(names) = option.strip_prefix("layer=") {
					layers.extend(names.split(',').map(str::to_owned));
				} else if let Some(path) = option.strip_prefix("borders=") {
					match hrt_profile::country::CountryCoder::from_path(&PathBuf::from(path)) {
						Ok(coder) => countries = Some(std::sync::Arc::new(coder)),
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("ne=") {
					extra.push(pipeline::ExtraSource {
						name: "ne".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("landcover=") {
					extra.push(pipeline::ExtraSource {
						name: "landcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("commercial-areas=") {
					extra.push(pipeline::ExtraSource {
						name: "commercial_areas".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("worldcover=") {
					extra.push(pipeline::ExtraSource {
						name: "worldcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("treetops=") {
					extra.push(pipeline::ExtraSource {
						name: "treetops".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("chm-coverage=") {
					extra.push(pipeline::ExtraSource {
						name: "chm_coverage".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("osm-land=") {
					extra.push(pipeline::ExtraSource {
						name: "osm_land".into(),
						path: path.into(),
						format: pipeline::SourceFormat::ShapefileZip,
					});
				} else if let Some(path) = option.strip_prefix("osm-water=") {
					extra.push(pipeline::ExtraSource {
						name: "osm_water".into(),
						path: path.into(),
						format: pipeline::SourceFormat::ShapefileZip,
					});
				} else if let Some(text) = option.strip_prefix("chunk-mb=") {
					match text.parse::<usize>() {
						Ok(mb) if mb >= 1 => pipeline_options.sort_chunk_bytes = mb << 20,
						_ => {
							eprintln!("chunk-mb must be an integer >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("gzip-level=") {
					match text.parse::<u32>() {
						Ok(level) if level <= 9 => pipeline_options.gzip_level = level,
						_ => {
							eprintln!("gzip-level must be an integer 0 to 9, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else {
					return usage();
				}
			}
			let names: Vec<&str> = layers.iter().map(String::as_str).collect();
			let Some(mut profile) = basemap_profile::BasemapProfile::new(&names, countries) else {
				eprintln!("ported layers: {}", basemap_profile::PORTED_LAYERS.join(", "));
				return usage();
			};
			profile.raw = raw;
			profile.fonts = fonts;
			profile.footprints = footprints;
			profile.has_chm_coverage = extra.iter().any(|s| s.name == "chm_coverage");
			if let Some(path) = clip_path {
				match hrt_profile::clip::Clip::from_geojson_file(0, basemap_profile::MAX_ZOOM, clip_buffer, &path) {
					Ok(clip) => profile.clip = Some(clip),
					Err(error) => {
						eprintln!("could not build the clip from {}: {error}", path.display());
						return ExitCode::FAILURE;
					}
				}
			}
			if let Some(wikidata) = wikidata {
				profile.wikidata = wikidata;
			}
			if let Some(lookup) = wof_lookup {
				profile.wof = lookup;
			} else if let Some(sibling) = places_path
				.as_deref()
				.and_then(std::path::Path::parent)
				.map(|dir| dir.join("wof-wikidata.csv"))
				.filter(|path| path.is_file())
			{
				match hrt_profile::wof::WofLookup::from_path(&sibling) {
					Ok(lookup) => profile.wof = lookup,
					Err(error) => {
						eprintln!("could not read {}: {error}", sibling.display());
						return ExitCode::FAILURE;
					}
				}
			}
			profile.wof.extend_from_places(&profile.wikidata);
			if let Some(qrank) = qrank {
				profile.qrank = qrank;
			}
			let code = build_with_options(&args[1], bounds, &extra, &args[2], &profile, pipeline_options);
			eprintln!("merge snapping: {:?}", profile.merge_counts.lock().unwrap());
			if !profile.wof_stats.is_empty() {
				eprintln!("{}", profile.wof_stats.format_report());
			}
			if let Some(clip) = &profile.clip {
				eprintln!("clip failures: {:?}", clip.failures);
			}
			if let Some(fonts) = &profile.fonts {
				eprintln!("pgf glyphs missing from the table: {:?}", fonts.missing_glyphs);
			}
			code
		}
		Some("render-dump") if args.len() == 2 => {
			match render_dump::dump(&PathBuf::from(&args[1]), &parity_profile::ParityProfile) {
				Ok(counts) => {
					eprintln!("{counts:?}");
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("render-dump failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("record") if args.len() == 3 => {
			match record::write_record(&PathBuf::from(&args[1]), &PathBuf::from(&args[2])) {
				Ok(tiles) => {
					eprintln!("recorded {tiles} tiles");
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("record failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("extract-cells") if args.len() >= 3 => {
			let mut cell_zoom = cells::DEFAULT_CELL_ZOOM;
			let mut bounds = None;
			let mut chunk_bytes = 64 << 20;
			for option in &args[3..] {
				if let Some(text) = option.strip_prefix("zoom=") {
					match text.parse::<u8>() {
						Ok(z) if (1..=12).contains(&z) => cell_zoom = z,
						_ => {
							eprintln!("zoom must be 1..=12, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("bounds=") {
					match parse_bounds(text) {
						Some(parsed) => bounds = Some(parsed),
						None => {
							eprintln!("bounds must be west,south,east,north degrees, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("chunk-mb=") {
					match text.parse::<usize>() {
						Ok(mb) if mb >= 1 => chunk_bytes = mb << 20,
						_ => {
							eprintln!("chunk-mb must be >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else {
					return usage();
				}
			}
			match cells::extract_cells(
				&PathBuf::from(&args[1]),
				&PathBuf::from(&args[2]),
				cell_zoom,
				bounds,
				chunk_bytes,
			) {
				Ok(_) => {
					if let Some(rss_kib) = peak_rss_kib() {
						eprintln!("peak rss: {rss_kib} KiB");
					}
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("extract-cells failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("build-cells") if args.len() >= 4 => {
			let mut layers: Vec<String> = Vec::new();
			let mut countries = None;
			let mut wikidata = None;
			let mut places_path: Option<PathBuf> = None;
			let mut wof_lookup: Option<hrt_profile::wof::WofLookup> = None;
			let mut qrank = None;
			let mut extra = Vec::new();
			let mut raw = false;
			let mut force = false;
			let mut selected_cells: Option<std::collections::HashSet<String>> = None;
			let mut fonts = None;
			let mut footprints = hrt_profile::layers::buildings::Footprints::Osm;
			let mut pipeline_options = pipeline::PipelineOptions::default();
			let mut profile_flags = Vec::new();

			for option in &args[3..] {
				if option == "force" {
					force = true;
				} else if option == "raw" {
					raw = true;
					profile_flags.push("raw".to_owned());
				} else if option == "no-footprints" {
					footprints = hrt_profile::layers::buildings::Footprints::None;
					profile_flags.push("no-footprints".to_owned());
				} else if let Some(list) = option.strip_prefix("cell=") {
					let set = selected_cells.get_or_insert_with(std::collections::HashSet::new);
					for item in list.split(',').filter(|s| !s.is_empty()) {
						set.insert(item.to_owned());
					}
				} else if let Some(names) = option.strip_prefix("layer=") {
					layers.extend(names.split(',').map(str::to_owned));
				} else if let Some(path) = option.strip_prefix("borders=") {
					match hrt_profile::country::CountryCoder::from_path(&PathBuf::from(path)) {
						Ok(coder) => {
							countries = Some(std::sync::Arc::new(coder));
							profile_flags.push(format!("borders={path}"));
						}
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("places=") {
					places_path = Some(PathBuf::from(path));
					match hrt_profile::layers::places::WikidataConfigs::from_path(&PathBuf::from(path)) {
						Ok(configs) => {
							wikidata = Some(configs);
							profile_flags.push(format!("places={path}"));
						}
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("wof-wikidata=") {
					match hrt_profile::wof::WofLookup::from_path(&PathBuf::from(path)) {
						Ok(lookup) => {
							wof_lookup = Some(lookup);
							profile_flags.push(format!("wof-wikidata={path}"));
						}
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("qrank=") {
					match hrt_profile::layers::pois::QrankDb::from_gzip_csv(&PathBuf::from(path)) {
						Ok(db) => {
							qrank = Some(db);
							profile_flags.push(format!("qrank={path}"));
						}
						Err(error) => {
							eprintln!("could not read {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("pgf=") {
					match hrt_profile::pgf::FontRegistry::from_zip(&PathBuf::from(path), &hrt_profile::pgf::FORK_FONTS)
					{
						Ok(registry) => {
							fonts = Some(registry);
							profile_flags.push(format!("pgf={path}"));
						}
						Err(error) => {
							eprintln!("could not read the fonts in {path}: {error}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("overture-buildings=") {
					extra.push(pipeline::ExtraSource {
						name: "overture_buildings".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
					if footprints == hrt_profile::layers::buildings::Footprints::Osm {
						footprints = hrt_profile::layers::buildings::Footprints::Overture;
					}
				} else if let Some(path) = option.strip_prefix("overture-divisions=") {
					extra.push(pipeline::ExtraSource {
						name: "overture_divisions".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("commercial-areas=") {
					extra.push(pipeline::ExtraSource {
						name: "commercial_areas".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("ne=") {
					extra.push(pipeline::ExtraSource {
						name: "ne".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("landcover=") {
					extra.push(pipeline::ExtraSource {
						name: "landcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoPackage,
					});
				} else if let Some(path) = option.strip_prefix("worldcover=") {
					extra.push(pipeline::ExtraSource {
						name: "worldcover".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("treetops=") {
					extra.push(pipeline::ExtraSource {
						name: "treetops".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("chm-coverage=") {
					extra.push(pipeline::ExtraSource {
						name: "chm_coverage".into(),
						path: path.into(),
						format: pipeline::SourceFormat::GeoParquet,
					});
				} else if let Some(path) = option.strip_prefix("osm-land=") {
					extra.push(pipeline::ExtraSource {
						name: "osm_land".into(),
						path: path.into(),
						format: pipeline::SourceFormat::ShapefileZip,
					});
				} else if let Some(path) = option.strip_prefix("osm-water=") {
					extra.push(pipeline::ExtraSource {
						name: "osm_water".into(),
						path: path.into(),
						format: pipeline::SourceFormat::ShapefileZip,
					});
				} else if let Some(text) = option.strip_prefix("chunk-mb=") {
					match text.parse::<usize>() {
						Ok(mb) if mb >= 1 => pipeline_options.sort_chunk_bytes = mb << 20,
						_ => {
							eprintln!("chunk-mb must be >= 1, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(text) = option.strip_prefix("gzip-level=") {
					match text.parse::<u32>() {
						Ok(level) if level <= 9 => pipeline_options.gzip_level = level,
						_ => {
							eprintln!("gzip-level must be 0..=9, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else {
					return usage();
				}
			}

			let names: Vec<&str> = layers.iter().map(String::as_str).collect();
			let Some(mut profile) = basemap_profile::BasemapProfile::new(&names, countries) else {
				eprintln!("ported layers: {}", basemap_profile::PORTED_LAYERS.join(", "));
				return usage();
			};
			profile.raw = raw;
			profile.fonts = fonts;
			profile.footprints = footprints;
			profile.has_chm_coverage = extra.iter().any(|s| s.name == "chm_coverage");
			if let Some(wikidata) = wikidata {
				profile.wikidata = wikidata;
			}
			if let Some(lookup) = wof_lookup {
				profile.wof = lookup;
			} else if let Some(sibling) = places_path
				.as_deref()
				.and_then(std::path::Path::parent)
				.map(|dir| dir.join("wof-wikidata.csv"))
				.filter(|path| path.is_file())
			{
				match hrt_profile::wof::WofLookup::from_path(&sibling) {
					Ok(lookup) => {
						profile.wof = lookup;
						profile_flags.push(format!("wof-wikidata={}", sibling.display()));
					}
					Err(error) => {
						eprintln!("could not read {}: {error}", sibling.display());
						return ExitCode::FAILURE;
					}
				}
			}
			profile.wof.extend_from_places(&profile.wikidata);
			if let Some(qrank) = qrank {
				profile.qrank = qrank;
			}
			profile_flags.sort();
			let profile_fp = format!("hrt-v{}:{}", env!("CARGO_PKG_VERSION"), profile_flags.join(";"));
			match cells::build_cells(
				&PathBuf::from(&args[1]),
				&PathBuf::from(&args[2]),
				&profile,
				&extra,
				pipeline_options,
				selected_cells.as_ref(),
				&profile_fp,
				force,
			) {
				Ok(_) => {
					if !profile.wof_stats.is_empty() {
						eprintln!("{}", profile.wof_stats.format_report());
					}
					if let Some(rss_kib) = peak_rss_kib() {
						eprintln!("peak rss: {rss_kib} KiB");
					}
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("build-cells failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("pmtiles-patch") if args.len() >= 4 => {
			let mut replace_cells: Vec<(u8, u32, u32)> = Vec::new();
			for option in &args[4..] {
				if let Some(list) = option.strip_prefix("cell=") {
					for item in list.split(',').filter(|s| !s.is_empty()) {
						let parts: Vec<u32> = item.split('/').filter_map(|p| p.parse().ok()).collect();
						if parts.len() != 3 || parts[0] > u32::from(hrt_pmtiles::MAX_ZOOM) {
							eprintln!("cell must be z/x/y, but was {item}");
							return ExitCode::FAILURE;
						}
						replace_cells.push((parts[0] as u8, parts[1], parts[2]));
					}
				} else {
					return usage();
				}
			}
			match hrt_pmtiles::patch_archives(
				&PathBuf::from(&args[1]),
				&PathBuf::from(&args[2]),
				&PathBuf::from(&args[3]),
				&replace_cells,
				None,
			) {
				Ok(summary) => {
					eprintln!(
						"patched {} -> {}: kept={} patch={} replaced={} total_tiles={} bytes={}",
						args[2],
						args[3],
						summary.base_tiles_kept,
						summary.patch_tiles_written,
						summary.base_tiles_replaced,
						summary.archive.addressed_tiles,
						summary.archive.archive_length,
					);
					ExitCode::SUCCESS
				}
				Err(error) => {
					eprintln!("pmtiles-patch failed: {error}");
					ExitCode::FAILURE
				}
			}
		}
		Some("inspect") if args.len() >= 2 => inspect::run(&args[1..]),
		Some("canopy-plan") if args.len() >= 3 => canopy_plan::run(&args[1..]),
		Some("land-texture") if args.len() >= 3 => land_texture::run(&args[1..]),
		Some("titrate") if args.len() >= 2 => titrate::run(&args[1..]),
		Some("clock") if args.len() == 3 || args.len() == 4 => {
			let max_details = args.get(3).and_then(|text| text.parse().ok()).unwrap_or(20);
			match clock::compare(&PathBuf::from(&args[1]), &PathBuf::from(&args[2]), max_details) {
				Ok(report) => {
					for detail in &report.details {
						println!("{detail}");
					}
					println!(
						"tiles: {} in a, {} in b; {} only in a, {} only in b",
						report.tiles_a, report.tiles_b, report.only_in_a, report.only_in_b
					);
					println!(
						"shared tiles: {} equal ({} byte-identical, {} differing only in feature order, {} with {} polygons equal within tolerance), {} different; {} features compared",
						report.equal_contents,
						report.identical_bytes,
						report.order_only,
						report.equal_within_tolerance,
						report.polygons_within_tolerance,
						report.different,
						report.features_compared
					);
					if report.lines_joined_differently > 0 {
						println!(
							"different tiles whose layers differ only in how line pieces are joined: {}",
							report.lines_joined_differently
						);
					}
					for text in report.first_byte_difference.values() {
						println!("first equal tile at its zoom whose bytes differ: {text}");
					}
					if report.different + report.only_in_a + report.only_in_b == 0 {
						ExitCode::SUCCESS
					} else {
						ExitCode::FAILURE
					}
				}
				Err(error) => {
					eprintln!("clock failed: {error}");
					ExitCode::from(2)
				}
			}
		}
		_ => usage(),
	}
}
