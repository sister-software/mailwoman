// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI handler for `hrt extract`: single-pass OSM extraction into partitioned ZSTD Parquet staging files, optionally
//! building a PMTiles basemap archive in the same `pass1` + `pass2` scan.

use std::io;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Instant;

use hrt_osm::header_metadata;
use hrt_profile::country::CountryCoder;
use hrt_profile::extract::manifest::{
	borders_provenance, sha256_file, ExtractOptionsProvenance, Pass2Summary, StagingManifest,
};
use hrt_profile::extract::writer::WriterConfig;
use hrt_profile::extract::{extract_pbf, ExtractProfile};

use crate::{basemap_profile, parse_bounds, pipeline, usage};

/// Executes `hrt extract <input.osm.pbf> <staging-dir> [options...]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.len() < 2 {
		return usage();
	}
	let input_path = PathBuf::from(&args[0]);
	let staging_dir = PathBuf::from(&args[1]);

	let mut borders_path: Option<PathBuf> = None;
	let mut countries: Option<Arc<CountryCoder>> = None;
	let mut writer_config = WriterConfig::new(staging_dir.clone());
	let mut explicit_max_buffered = false;

	let mut tiles_path: Option<PathBuf> = None;
	let mut layers: Vec<String> = Vec::new();
	let mut wikidata = None;
	let mut places_path: Option<PathBuf> = None;
	let mut wof_lookup: Option<hrt_profile::wof::WofLookup> = None;
	let mut qrank = None;
	let mut raw = false;
	let mut extra = Vec::new();
	let mut clip_path = None;
	let mut clip_buffer = hrt_profile::clip::DEFAULT_BUFFER;
	let mut fonts = None;
	let mut bounds = None;
	let mut footprints = hrt_profile::layers::buildings::Footprints::Osm;
	let mut pipeline_options = pipeline::PipelineOptions::default();

	for option in &args[2..] {
		if let Some(path) = option.strip_prefix("borders=") {
			let path = PathBuf::from(path);
			match CountryCoder::from_path(&path) {
				Ok(coder) => {
					borders_path = Some(path);
					countries = Some(Arc::new(coder));
				}
				Err(error) => {
					eprintln!("could not read {}: {error}", path.display());
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(text) = option.strip_prefix("flush-rows=") {
			match text.parse::<usize>() {
				Ok(value) if value > 0 => {
					writer_config.flush_rows = value;
					if !explicit_max_buffered {
						writer_config.max_buffered_rows = writer_config.max_buffered_rows.max(value.saturating_mul(16));
					}
				}
				_ => {
					eprintln!("flush-rows must be a positive integer, but was {text}");
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(text) = option.strip_prefix("max-buffered-rows=") {
			match text.parse::<usize>() {
				Ok(value) if value > 0 => {
					writer_config.max_buffered_rows = value;
					explicit_max_buffered = true;
				}
				_ => {
					eprintln!("max-buffered-rows must be a positive integer, but was {text}");
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(path) = option.strip_prefix("tiles=") {
			tiles_path = Some(PathBuf::from(path));
		} else if let Some(names) = option.strip_prefix("layer=") {
			layers.extend(names.split(',').map(str::to_owned));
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
		} else if let Some(path) = option.strip_prefix("commercial-areas=") {
			extra.push(pipeline::ExtraSource {
				name: "commercial_areas".into(),
				path: path.into(),
				format: pipeline::SourceFormat::GeoParquet,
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

	let started = Instant::now();
	let result = match tiles_path {
		None => extract_pbf(&input_path, borders_path.as_deref(), countries, writer_config).map(|m| (m, None)),
		Some(tiles_output) => {
			let chosen: Vec<&str> = if layers.is_empty() {
				basemap_profile::PORTED_LAYERS.to_vec()
			} else {
				layers.iter().map(String::as_str).collect()
			};
			let Some(mut profile) = basemap_profile::BasemapProfile::new(&chosen, countries.clone()) else {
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
			extract_with_tiles(
				&input_path,
				borders_path.as_deref(),
				countries,
				writer_config,
				bounds,
				&extra,
				&tiles_output,
				&profile,
				pipeline_options,
			)
			.map(|(manifest, report)| (manifest, Some((tiles_output, report))))
		}
	};

	match result {
		Ok((manifest, tiles_result)) => {
			eprintln!(
				"extracted {} rows ({} files, {} bytes across {} countries) into {} in {:.2?}",
				manifest.totals.rows,
				manifest.totals.files,
				manifest.totals.bytes,
				manifest.by_country.len(),
				staging_dir.display(),
				started.elapsed(),
			);
			for (kind, stats) in &manifest.by_kind {
				eprintln!(
					"  kind={kind}: {} rows, {} files, {} bytes",
					stats.rows, stats.files, stats.bytes
				);
			}
			if let Some((tiles_output, report)) = tiles_result {
				eprintln!(
					"built {} ({} tiles from {} records) in the same pass",
					tiles_output.display(),
					report.tiles,
					report.records
				);
			}
			ExitCode::SUCCESS
		}
		Err(error) => {
			eprintln!("extract failed: {error}");
			ExitCode::FAILURE
		}
	}
}

#[allow(clippy::too_many_arguments)]
fn extract_with_tiles(
	input: &Path,
	borders_path: Option<&Path>,
	countries: Option<Arc<CountryCoder>>,
	config: WriterConfig,
	bounds: Option<[f64; 4]>,
	extra: &[pipeline::ExtraSource],
	tiles_output: &Path,
	profile: &basemap_profile::BasemapProfile,
	pipeline_options: pipeline::PipelineOptions,
) -> io::Result<(StagingManifest, pipeline::BuildReport)> {
	let staging_dir = config.staging_dir.clone();
	let options = ExtractOptionsProvenance {
		flush_rows: config.flush_rows,
		row_group_rows: config.row_group_rows,
		compression: format!("zstd({})", config.zstd_level),
		tiles_output: Some(tiles_output.display().to_string()),
	};
	let header = header_metadata(input)?;
	let (input_bytes, input_sha256) = sha256_file(input)?;
	let borders = borders_path.map(borders_provenance).transpose()?;

	let extractor = ExtractProfile::new(countries, config)?;
	let scratch = tempfile::tempdir()?;
	let report = pipeline::build_with_observer_and_options(
		Some(input),
		bounds,
		extra,
		tiles_output,
		scratch.path(),
		profile,
		pipeline_options,
		&|source| {
			extractor.process(source);
		},
	)?;
	let (summary, skipped) = extractor.finish()?;
	let pass2_counts = report.pass2.as_ref().cloned().unwrap_or_default();
	let manifest = StagingManifest::build(
		input,
		input_bytes,
		input_sha256,
		header,
		borders,
		options,
		Pass2Summary::from_counts(&pass2_counts, skipped),
		summary,
	);
	manifest.write_to(&staging_dir)?;
	Ok((manifest, report))
}
