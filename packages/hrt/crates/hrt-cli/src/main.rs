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
//!   [osm=<input.osm.pbf>] [bounds=<west,south,east,north>]` builds a standalone `nature.pmtiles` archive holding
//!   `landcover` (z0–z15) and `trees` (z15), updated independently from human-development basemap layers.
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
//! - `hrt titrate <input.osm.pbf> [threads=<n[,n...]>] [chunk-mb=<n[,n...]>] [gzip-level=<0..9[,...]>] [repeat=<n>]
//!   [<basemap-test options>...]` sweeps thread count, sort-chunk memory, and tile gzip level in isolated child runs
//!   and prints wall clock, peak RSS, and archive size for each configuration.

mod basemap_profile;
mod building_tiles;
mod clock;
mod commercial_cmd;
mod extract_cmd;
mod inspect;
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

use hrt_profile::Profile;

/// Returns the process peak resident set size (`VmHWM`) in KiB on Linux.
#[cfg(target_os = "linux")]
fn peak_rss_kib() -> Option<u64> {
	let status = std::fs::read_to_string("/proc/self/status").ok()?;
	for line in status.lines() {
		if let Some(rest) = line.strip_prefix("VmHWM:") {
			let value = rest.split_whitespace().next()?;
			return value.parse::<u64>().ok();
		}
	}
	None
}

#[cfg(not(target_os = "linux"))]
fn peak_rss_kib() -> Option<u64> {
	None
}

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
		"       hrt nature <output.pmtiles> [treetops=<path>] [worldcover=<path>] [landcover=<path>] [ne=<path>] [osm=<file.osm.pbf>] [bounds=<w,s,e,n>]"
	);
	eprintln!(
		"       hrt nature-extract canopy <chm.tif> <treetops.parquet> [bounds=<w,s,e,n>] [min-height=<m>] [min-spacing=<m>]"
	);
	eprintln!(
		"       hrt nature-extract worldcover <worldcover.tif> <worldcover.parquet> [bounds=<w,s,e,n>] [min-pixels=<n>] [simplify=<px>]"
	);
	eprintln!("       hrt commercial-analyze <theme=buildings dir> <places.parquet> <out-dir> [bounds=<w,s,e,n>]");
	eprintln!(
		"       hrt building-tiles <theme=buildings dir> <output.pmtiles> [bounds=<w,s,e,n>] [osm=<file.osm.pbf>] [coarse=12,13|13|12|none]"
	);
	eprintln!("       hrt overlay <export dir> <output.pmtiles> [max-zoom=<zoom>] [bounds=<w,s,e,n>] [postcodes-only]");
	eprintln!("       hrt pgf-probe <pgf-encoding.zip> <names.txt> <out.tsv>");
	eprintln!("       hrt render-dump <input.osm.pbf>");
	eprintln!("       hrt clock <a.pmtiles> <b.pmtiles> [max details]");
	eprintln!("       hrt record <archive.pmtiles> <out.jsonl>");
	eprintln!("       hrt inspect <archive.pmtiles> [min-tiles=<n>] [min-bytes=<n>] [require-layer=<name>[,...]]");
	eprintln!(
		"       hrt titrate <input.osm.pbf> [threads=<n[,n...]>] [chunk-mb=<n[,n...]>] [gzip-level=<0..9[,...]>] [repeat=<n>] [<basemap-test options>...]"
	);
	ExitCode::from(2)
}

fn main() -> ExitCode {
	let args: Vec<String> = std::env::args().skip(1).collect();
	match args.first().map(String::as_str) {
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
			for option in &args[2..] {
				if let Some(text) = option.strip_prefix("bounds=") {
					match parse_bounds(text) {
						Some(parsed) => bounds = Some(parsed),
						None => {
							eprintln!("bounds must be west,south,east,north degrees, but was {text}");
							return ExitCode::FAILURE;
						}
					}
				} else if let Some(path) = option.strip_prefix("treetops=") {
					extra.push(pipeline::ExtraSource {
						name: "treetops".into(),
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
			build(&osm, bounds, &extra, &args[1], &nature_profile::NatureProfile)
		}
		Some("nature-extract") if args.len() >= 4 => {
			let mode = args[1].as_str();
			let input_tif = PathBuf::from(&args[2]);
			let output_parquet = PathBuf::from(&args[3]);
			let mut bounds = None;
			let mut min_height: u8 = 3;
			let mut min_spacing: f64 = 4.0;
			let mut min_pixels: usize = 4;
			let mut simplify: f64 = 0.6;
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
				} else {
					return usage();
				}
			}
			let started = Instant::now();
			let window = match hrt_sources::geotiff::read_window(&input_tif, bounds) {
				Ok(win) => win,
				Err(error) => {
					eprintln!("could not read {}: {error}", input_tif.display());
					return ExitCode::FAILURE;
				}
			};
			match mode {
				"canopy" => {
					let treetops = hrt_sources::nature::extract_treetops(&window, min_height, min_spacing);
					if let Err(error) = hrt_sources::nature::write_treetops_parquet(&output_parquet, &treetops) {
						eprintln!("could not write {}: {error}", output_parquet.display());
						return ExitCode::FAILURE;
					}
					eprintln!(
						"extracted {} treetops from {}x{} window ({:.2} m/px) into {} in {:.2?}",
						treetops.len(),
						window.width,
						window.height,
						window.meters_per_pixel(),
						output_parquet.display(),
						started.elapsed()
					);
					ExitCode::SUCCESS
				}
				"worldcover" => {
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
		Some("inspect") if args.len() >= 2 => inspect::run(&args[1..]),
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
