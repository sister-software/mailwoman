// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The build pipeline: OpenStreetMap features through a profile, the renderer, the sort, and the tile encoder into a
//! PMTiles archive.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use flate2::write::GzEncoder;
use hrt_e::{encode_tile, LayerBuilder, Value, DEFAULT_EXTENT};
use hrt_osm::coords::{world_x, world_y};
use hrt_osm::{header_bounds, pass1, pass2};
use hrt_pmtiles::{tile_id, ArchiveSummary, Writer, WriterOptions};
use hrt_profile::{Emitted, Profile, TileFeature, TileLayers};
use hrt_render::commands::unscale;
use hrt_render::{GeometryType, RenderConfig, RenderCounts, Renderer};
use hrt_sort::key::{layer_of, tile_of};
use hrt_sort::{encode_key, FeatureRecord, Sorter, Tiles};
use rayon::prelude::*;

use crate::fill_runs::{FillIndex, LockstepTiles, ThreadFillCollector, TileWork};
use crate::progress::{Progress, Work};

/// The number of zooms [`ZoomTimes`] keeps, 0 to 15.
const ZOOMS: usize = 16;

/// The most layers [`ZoomTimes`] keeps per zoom. The basemap profile has fourteen.
const MAX_LAYERS: usize = 32;

/// A tile with more records than this post-processes its layers on several threads.
const PARALLEL_LAYER_RECORDS: usize = 20_000;

/// Thread time spent encoding each zoom's tiles: in total, per layer in post-processing, and in the slowest tile.
struct ZoomTimes {
	tiles: [AtomicU64; ZOOMS],
	total_nanos: [AtomicU64; ZOOMS],
	layer_nanos: Vec<[AtomicU64; MAX_LAYERS]>,
	slowest: Vec<Mutex<(u64, u64)>>,
	slowest_nanos: [AtomicU64; ZOOMS],
}

impl ZoomTimes {
	fn new() -> ZoomTimes {
		ZoomTimes {
			tiles: Default::default(),
			total_nanos: Default::default(),
			layer_nanos: (0..ZOOMS).map(|_| Default::default()).collect(),
			slowest: (0..ZOOMS).map(|_| Mutex::new((0, 0))).collect(),
			slowest_nanos: Default::default(),
		}
	}

	fn add_layer(&self, zoom: u8, layer: usize, took: Duration) {
		if let (Some(row), true) = (self.layer_nanos.get(usize::from(zoom)), layer < MAX_LAYERS) {
			row[layer].fetch_add(took.as_nanos() as u64, Ordering::Relaxed);
		}
	}

	fn add_tile(&self, tile_id: u64, took: Duration) {
		let zoom = usize::from(hrt_pmtiles::tile_id_to_zxy(tile_id).0);
		if zoom >= ZOOMS {
			return;
		}
		let nanos = took.as_nanos() as u64;
		self.tiles[zoom].fetch_add(1, Ordering::Relaxed);
		self.total_nanos[zoom].fetch_add(nanos, Ordering::Relaxed);
		if nanos > self.slowest_nanos[zoom].load(Ordering::Relaxed) {
			let mut slowest = self.slowest[zoom].lock().unwrap();
			if nanos > slowest.1 {
				*slowest = (tile_id, nanos);
				self.slowest_nanos[zoom].store(nanos, Ordering::Relaxed);
			}
		}
	}

	fn add_filled_run(&self, start_tile_id: u64, len: u32) {
		let zoom = usize::from(hrt_pmtiles::tile_id_to_zxy(start_tile_id).0);
		if zoom < ZOOMS {
			self.tiles[zoom].fetch_add(u64::from(len), Ordering::Relaxed);
		}
	}

	/// A line giving zoom `zoom`'s tiles, thread time by layer with the largest first, and its slowest tile.
	fn summary(&self, zoom: u8, layer_names: &[&str], wall: Duration) -> String {
		let z = usize::from(zoom);
		let seconds = |nanos: u64| nanos as f64 / 1e9;
		let mut layers: Vec<(&str, u64)> = layer_names
			.iter()
			.enumerate()
			.take(MAX_LAYERS)
			.map(|(index, name)| (*name, self.layer_nanos[z][index].load(Ordering::Relaxed)))
			.filter(|(_, nanos)| *nanos > 0)
			.collect();
		layers.sort_by_key(|(_, nanos)| std::cmp::Reverse(*nanos));
		let layers: Vec<String> = layers
			.iter()
			.map(|(name, nanos)| format!("{name} {:.0} s", seconds(*nanos)))
			.collect();
		let (slowest_id, slowest_nanos) = *self.slowest[z].lock().unwrap();
		let (_, x, y) = hrt_pmtiles::tile_id_to_zxy(slowest_id);
		format!(
			"z{zoom} written: {} tiles in {:.0} s; encode thread time {:.0} s; post-processing by layer: {}; slowest tile {zoom}/{x}/{y} {:.1} s",
			self.tiles[z].load(Ordering::Relaxed),
			wall.as_secs_f64(),
			seconds(self.total_nanos[z].load(Ordering::Relaxed)),
			if layers.is_empty() { "none".to_owned() } else { layers.join(", ") },
			seconds(slowest_nanos),
		)
	}
}

/// Counts from a build.
#[derive(Debug, Default)]
pub struct BuildReport {
	pub pass2: Option<hrt_osm::Pass2Counts>,
	pub render: RenderCounts,
	pub records: u64,
	pub tiles: u64,
	pub archive: Option<ArchiveSummary>,
}

/// Tunable build parameters for sorting memory and tile compression.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PipelineOptions {
	/// Target memory size of each per-thread sort chunk before flushing to disk.
	pub sort_chunk_bytes: usize,
	/// Gzip compression level for encoded tiles (0 to 9).
	pub gzip_level: u32,
}

impl Default for PipelineOptions {
	fn default() -> Self {
		Self {
			sort_chunk_bytes: 64 << 20,
			gzip_level: flate2::Compression::default().level(),
		}
	}
}

fn type_code(geom_type: GeometryType) -> u64 {
	match geom_type {
		GeometryType::Unknown => 0,
		GeometryType::Point => 1,
		GeometryType::Line => 2,
		GeometryType::Polygon => 3,
	}
}

/// Encodes one tile's sorted records, layers in name order, or `None` when the tile has no layer lists.
///
/// Each layer's features go through the profile's post-processing first, at the precision they were rendered with,
/// and lines are reduced to the tile extent afterwards, as in Planetiler's `FeatureGroup`. A tile with more than
/// [`PARALLEL_LAYER_RECORDS`] records post-processes its layers on several threads; the layers keep their order.
fn encode(entries: &[(u64, Vec<u8>)], profile: &impl Profile, times: &ZoomTimes) -> io::Result<Option<Vec<u8>>> {
	let Some(&(first_key, _)) = entries.first() else {
		return Ok(None);
	};
	let (zoom, tile_x, tile_y) = hrt_pmtiles::tile_id_to_zxy(tile_of(first_key));
	let layer_names = profile.layers();
	let mut by_layer: TileLayers = Vec::new();
	for (key, value) in entries {
		let name = layer_names[layer_of(*key) as usize];
		let record =
			FeatureRecord::decode(value, hrt_sort::key::has_group(*key)).map_err(|error| io::Error::other(error.0))?;
		let feature = TileFeature {
			id: record.id,
			geometry: record.geometry,
			attributes: record.attributes,
		};
		match by_layer.last_mut() {
			Some((current, features)) if *current == name => features.push(feature),
			_ => by_layer.push((name, vec![feature])),
		}
	}
	by_layer.sort_by(|a, b| a.0.cmp(b.0));
	let by_layer = profile.post_process_tile(zoom, tile_x, tile_y, by_layer);

	let post_process = |(name, features): (&'static str, Vec<TileFeature>)| {
		let started = Instant::now();
		let processed = profile.post_process(name, zoom, features);
		if let Some(index) = layer_names.iter().position(|layer| *layer == name) {
			times.add_layer(zoom, index, started.elapsed());
		}
		(name, processed)
	};
	let by_layer: Vec<(&str, Vec<TileFeature>)> = if entries.len() > PARALLEL_LAYER_RECORDS {
		by_layer.into_par_iter().map(post_process).collect()
	} else {
		by_layer.into_iter().map(post_process).collect()
	};

	let mut layers = Vec::with_capacity(by_layer.len());
	for (name, processed) in by_layer {
		// Planetiler adds a layer only when post-processing left it a feature, and skips a tile left with no layers.
		if processed.is_empty() {
			continue;
		}
		let mut layer = LayerBuilder::new(name, DEFAULT_EXTENT);
		for feature in processed {
			let geometry = unscale(&feature.geometry);
			let attributes: Vec<(&str, Value)> = feature
				.attributes
				.iter()
				.map(|(key, value)| (key.as_str(), value.clone()))
				.collect();
			let id = (feature.id != 0).then_some(feature.id as u64);
			layer.add_encoded_feature(id, type_code(geometry.geom_type), &geometry.commands, &attributes);
		}
		layers.push(layer);
	}
	if layers.is_empty() {
		return Ok(None);
	}
	Ok(Some(encode_tile(&layers)))
}

/// Returns the build's bounds from the input file's header, `[west, south, east, north]` degrees, or `None` for the
/// whole world. As in Planetiler, a header box with no area counts as absent.
pub fn input_bounds(input: &Path) -> io::Result<Option<[f64; 4]>> {
	Ok(header_bounds(input)?.filter(|[west, south, east, north]| (east - west) * (north - south) > 0.0))
}

/// Returns the renderer settings for a build of `max_zoom` within `bounds`.
pub fn render_config(max_zoom: u8, bounds: Option<[f64; 4]>) -> RenderConfig {
	match bounds {
		None => RenderConfig::world(max_zoom),
		Some([west, south, east, north]) => RenderConfig {
			max_zoom,
			world_bounds: [world_x(west), world_y(north), world_x(east), world_y(south)],
			integer_polygon_snap: false,
		},
	}
}

fn gzip(bytes: &[u8], level: u32) -> io::Result<Vec<u8>> {
	let mut encoder = GzEncoder::new(
		Vec::with_capacity(bytes.len() / 2 + 64),
		flate2::Compression::new(level),
	);
	encoder.write_all(bytes)?;
	encoder.finish()
}

/// The format of an input other than the OpenStreetMap file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SourceFormat {
	/// A GeoPackage, possibly zipped.
	GeoPackage,
	/// A zip archive holding one or more shapefiles.
	ShapefileZip,
	/// A GeoParquet file, or a directory of them such as an Overture theme with its hive partitions.
	GeoParquet,
}

/// An input other than the OpenStreetMap file, under the source name the profile routes on.
#[derive(Clone, Debug)]
pub struct ExtraSource {
	pub name: String,
	pub path: std::path::PathBuf,
	pub format: SourceFormat,
}

/// Optional zoom and ancestor-cell filter applied before sorting so a coarse overview or single-cell build sorts and
/// encodes only tiles in its exact target range.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TileScope {
	pub min_zoom: u8,
	pub max_zoom: u8,
	pub cell: Option<(u8, u32, u32)>,
}

impl TileScope {
	pub(crate) fn accepts(self, z: u8, x: u32, y: u32) -> bool {
		if z < self.min_zoom || z > self.max_zoom {
			return false;
		}
		if let Some((cz, cx, cy)) = self.cell {
			if z < cz {
				return false;
			}
			let shift = z - cz;
			return (x >> shift) == cx && (y >> shift) == cy;
		}
		true
	}
}

struct ThreadWriter<'s> {
	writer: hrt_sort::ChunkWriter<'s>,
	counts: RenderCounts,
	fills: ThreadFillCollector,
}

/// Renders a profile's features into the per-thread sort writers and optional filled-tile run collectors.
struct Emitter<'a, 's> {
	writers: &'a [Mutex<ThreadWriter<'s>>],
	threads: usize,
	config: RenderConfig,
	scope: Option<TileScope>,
	use_fill_bypass: bool,
	failure: &'a Mutex<Option<io::Error>>,
}

impl Emitter<'_, '_> {
	fn emit(&self, emitted: &[Emitted]) {
		if emitted.is_empty() {
			return;
		}
		let slot = rayon::current_thread_index().map_or(self.threads, |index| index.min(self.threads));
		let mut guard = self.writers[slot].lock().unwrap();
		let ThreadWriter { writer, counts, fills } = &mut *guard;
		let mut bytes = Vec::new();
		for emitted in emitted {
			if let Some(scope) = self.scope {
				if emitted.feature.min_zoom > scope.max_zoom || emitted.feature.max_zoom < scope.min_zoom {
					continue;
				}
			}
			let mut zoom_attributes: Option<(u8, Vec<(String, Value)>)> = None;
			let mut sink = |rendered: hrt_render::RenderedFeature| {
				if let Some(scope) = self.scope {
					if !scope.accepts(rendered.z, rendered.x as u32, rendered.y as u32) {
						return;
					}
				}
				// The renderer works from the highest zoom down, so the attributes are computed once per zoom.
				if zoom_attributes.as_ref().is_none_or(|(zoom, _)| *zoom != rendered.z) {
					zoom_attributes = Some((rendered.z, emitted.attributes_at(rendered.z)));
				}
				let attributes = &zoom_attributes.as_ref().unwrap().1;
				let key = encode_key(
					tile_id(rendered.z, rendered.x as u32, rendered.y as u32),
					rendered.layer as u8,
					rendered.sort_key,
					rendered.group.is_some(),
				);
				bytes.clear();
				FeatureRecord {
					group: rendered.group,
					id: rendered.id,
					geometry: rendered.geometry,
					attributes: attributes.clone(),
				}
				.encode(&mut bytes);
				if let Err(error) = writer.add(key, &bytes) {
					self.failure.lock().unwrap().get_or_insert(error);
				}
			};
			let mut on_filled = |batch: hrt_render::FilledBatch<'_>| {
				let attributes = emitted.attributes_at(batch.zoom);
				fills.record(batch, &attributes, self.scope);
			};
			let mut renderer = if self.use_fill_bypass {
				Renderer::with_fill_handler(self.config, &mut sink, &mut on_filled)
			} else {
				Renderer::new(self.config, &mut sink)
			};
			if let Some(scope) = self.scope {
				if emitted.feature.max_zoom > scope.max_zoom {
					let mut clamped = emitted.feature.clone();
					clamped.max_zoom = scope.max_zoom;
					renderer.render(&clamped);
				} else {
					renderer.render(&emitted.feature);
				}
			} else {
				renderer.render(&emitted.feature);
			}
			counts.add(&renderer.counts);
		}
	}
}

/// Reads an extra source within `bounds` and renders its features, a batch at a time on rayon's threads.
fn process_extra_source(
	source: &ExtraSource,
	bounds: Option<[f64; 4]>,
	profile: &impl Profile,
	emitter: &Emitter<'_, '_>,
	progress: &Progress,
) -> io::Result<u64> {
	// Extractions are kept beside the archive, so a later build reuses them.
	let cache = source.path.with_extension("hrt-unzipped");
	std::fs::create_dir_all(&cache)?;
	let empty_nodes = hrt_osm::NodeStore::default();
	let mut batch: Vec<hrt_sources::Record> = Vec::with_capacity(1024);
	let flush = |batch: &mut Vec<hrt_sources::Record>| {
		batch.par_iter().for_each(|record| {
			let feature = hrt_osm::SourceFeature::fixed(
				record.id,
				hrt_osm::ElementKind::Other,
				(source.name.as_str(), record.layer.as_str()),
				&record.tags,
				record.geometry.clone(),
				&empty_nodes,
			);
			emitter.emit(&profile.process(&feature));
		});
		batch.clear();
	};
	let mut each = |record: hrt_sources::Record| {
		batch.push(record);
		if batch.len() == batch.capacity() {
			flush(&mut batch);
		}
	};
	let mut count = 0;
	match source.format {
		SourceFormat::GeoPackage => {
			let path = if source.path.extension().is_some_and(|ext| ext == "zip") {
				hrt_sources::geopackage::unzip_geopackage(&source.path, &cache)?
			} else {
				source.path.clone()
			};
			count += hrt_sources::geopackage::read(&path, bounds, &mut each)?;
		}
		SourceFormat::ShapefileZip => {
			for shapefile in hrt_sources::shapefile_zip::unzip_shapefiles(&source.path, &cache)? {
				count += hrt_sources::shapefile_zip::read(&shapefile, bounds, &mut each)?;
			}
		}
		// The reader runs its row groups on rayon's threads, so each record renders on the thread that read it.
		SourceFormat::GeoParquet => {
			count += hrt_sources::overture::read(&source.path, bounds, |record| {
				let _working = progress.working(Work::Other(record.id));
				let feature = hrt_osm::SourceFeature::fixed(
					record.id,
					hrt_osm::ElementKind::Other,
					(source.name.as_str(), record.layer.as_str()),
					&record.tags,
					record.geometry,
					&empty_nodes,
				);
				let emitted = profile.process(&feature);
				drop(feature);
				emitter.emit(&emitted);
				progress.tick();
			})?;
		}
	}
	flush(&mut batch);
	Ok(count)
}

/// The progress stage name of an extra source.
fn source_stage(name: &str) -> &'static str {
	match name {
		"ne" => "source: Natural Earth",
		"osm_water" => "source: OSM water polygons",
		"osm_land" => "source: OSM land polygons",
		"landcover" => "source: Daylight land cover",
		"worldcover" => "source: ESA WorldCover",
		"treetops" => "source: canopy treetops",
		"chm_coverage" => "source: canopy coverage",
		"overture_buildings" => "source: Overture buildings",
		"commercial_areas" => "source: commercial areas",
		"overture_divisions" => "source: Overture divisions",
		_ => "source: other",
	}
}

/// Builds an archive from the OpenStreetMap file `input`, when given, and the extra sources, with explicit sort-chunk
/// and compression options. The archive covers `bounds` (`[west, south, east, north]` degrees) when given, else the
/// OpenStreetMap file's header bounds, else the world.
pub fn build_with_options(
	input: Option<&Path>,
	bounds: Option<[f64; 4]>,
	extra_sources: &[ExtraSource],
	output: &Path,
	scratch: &Path,
	profile: &impl Profile,
	pipeline_options: PipelineOptions,
) -> io::Result<BuildReport> {
	build_with_observer_and_options(
		input,
		bounds,
		extra_sources,
		output,
		scratch,
		profile,
		pipeline_options,
		&|_| {},
	)
}

/// Encodes one tile stream (merged from `sorter` and `fills`) into `archive` in ascending Hilbert tile-ID order.
///
/// Pure filled-tile runs bypass rayon encoding and gzip compression after their first cached `(template_id, zoom)`
/// body, entering `pending` at the same sequence counter as materialized tiles so PMTiles ordering stays exact.
#[allow(clippy::too_many_arguments)]
fn merge_and_encode_tiles(
	sorter: Sorter,
	fills: FillIndex,
	profile: &impl Profile,
	archive: &mut Writer,
	threads: usize,
	gzip_level: u32,
	progress: Option<&Progress>,
	log_zoom_summaries: bool,
) -> io::Result<u64> {
	if log_zoom_summaries && !fills.runs.is_empty() {
		eprintln!(
			"filled-tile bypass: {} runs covering {} tiles ({} templates)",
			fills.runs.len(),
			fills.total_filled_tiles(),
			fills.templates.len()
		);
	}
	let window = (threads * 1024) as u64;
	let times = ZoomTimes::new();
	let layer_names = profile.layers();
	let mut stream = LockstepTiles::new(Tiles::new(sorter.merge()?), fills)?;
	let mut fill_cache: HashMap<(u32, u8), Option<Arc<Vec<u8>>>> = HashMap::new();
	enum Encoded {
		Tile {
			tile_id: u64,
			body: io::Result<Option<Vec<u8>>>,
		},
		Run {
			start: u64,
			len: u32,
			body: Option<Arc<Vec<u8>>>,
		},
	}
	let (sender, receiver) = mpsc::channel::<(u64, Encoded)>();
	let mut written_tiles = 0u64;
	rayon::in_place_scope(|scope| -> io::Result<()> {
		let mut pending: BTreeMap<u64, Encoded> = BTreeMap::new();
		let (mut handed_out, mut written, mut in_flight) = (0u64, 0u64, 0u64);
		let mut exhausted = false;
		let mut zoom: Option<(u8, Instant)> = None;
		let drain_ready = |pending: &mut BTreeMap<u64, Encoded>,
		                   written: &mut u64,
		                   zoom: &mut Option<(u8, Instant)>,
		                   archive: &mut Writer,
		                   written_tiles: &mut u64|
		 -> io::Result<()> {
			while let Some(encoded) = pending.remove(written) {
				match encoded {
					Encoded::Tile { tile_id, body } => {
						if log_zoom_summaries {
							let tile_zoom = hrt_pmtiles::tile_id_to_zxy(tile_id).0;
							match *zoom {
								Some((current, _)) if current == tile_zoom => {}
								Some((current, started)) => {
									eprintln!("progress {}", times.summary(current, layer_names, started.elapsed()));
									*zoom = Some((tile_zoom, Instant::now()));
								}
								None => *zoom = Some((tile_zoom, Instant::now())),
							}
						}
						if let Some(body) = body? {
							archive.add_tile(tile_id, &body)?;
							*written_tiles += 1;
						}
						if let Some(progress) = progress {
							progress.add(1);
							if log_zoom_summaries {
								progress.tile(tile_id);
							}
						}
					}
					Encoded::Run { start, len, body } => {
						if log_zoom_summaries {
							let tile_zoom = hrt_pmtiles::tile_id_to_zxy(start).0;
							match *zoom {
								Some((current, _)) if current == tile_zoom => {}
								Some((current, started)) => {
									eprintln!("progress {}", times.summary(current, layer_names, started.elapsed()));
									*zoom = Some((tile_zoom, Instant::now()));
								}
								None => *zoom = Some((tile_zoom, Instant::now())),
							}
						}
						if let Some(body) = body {
							archive.add_tile_run(start, len, &body)?;
							*written_tiles += u64::from(len);
							times.add_filled_run(start, len);
						}
						if let Some(progress) = progress {
							progress.add(u64::from(len));
							if log_zoom_summaries {
								progress.tile(start + u64::from(len) - 1);
							}
						}
					}
				}
				*written += 1;
			}
			Ok(())
		};

		loop {
			while !exhausted && in_flight < window && handed_out - written < window {
				let Some(work) = stream.next_work()? else {
					exhausted = true;
					break;
				};
				match work {
					TileWork::PureFillRun {
						start,
						len,
						zoom: run_zoom,
						template_id,
					} => {
						let body = if let Some(cached) = fill_cache.get(&(template_id, run_zoom)) {
							cached.clone()
						} else {
							let tmpl = stream.template(template_id);
							let entry = vec![(
								encode_key(start, tmpl.layer, tmpl.sort_key, false),
								tmpl.record_bytes.clone(),
							)];
							let encoded = encode(&entry, profile, &times)?
								.map(|bytes| gzip(&bytes, gzip_level).map(Arc::new))
								.transpose()?;
							fill_cache.insert((template_id, run_zoom), encoded.clone());
							encoded
						};
						let sequence = handed_out;
						handed_out += 1;
						pending.insert(sequence, Encoded::Run { start, len, body });
						drain_ready(&mut pending, &mut written, &mut zoom, archive, &mut written_tiles)?;
					}
					TileWork::Materialized(tile) => {
						let (sequence, sender, times) = (handed_out, sender.clone(), &times);
						handed_out += 1;
						in_flight += 1;
						scope.spawn(move |_| {
							let working = progress.map(|p| p.working(Work::Tile(tile.tile_id)));
							let body = encode(&tile.entries, profile, times)
								.and_then(|bytes| bytes.map(|b| gzip(&b, gzip_level)).transpose());
							if let Some(working) = working {
								times.add_tile(tile.tile_id, working.elapsed());
								drop(working);
							}
							// The receiver is gone only after an earlier tile failed, and that error is the one reported.
							let _ = sender.send((
								sequence,
								Encoded::Tile {
									tile_id: tile.tile_id,
									body,
								},
							));
						});
					}
				}
			}
			drain_ready(&mut pending, &mut written, &mut zoom, archive, &mut written_tiles)?;
			if written == handed_out && exhausted {
				break;
			}
			let (sequence, encoded) = receiver.recv().map_err(io::Error::other)?;
			in_flight -= 1;
			pending.insert(sequence, encoded);
			drain_ready(&mut pending, &mut written, &mut zoom, archive, &mut written_tiles)?;
		}
		if log_zoom_summaries {
			if let Some((current, started)) = zoom {
				eprintln!("progress {}", times.summary(current, layer_names, started.elapsed()));
			}
		}
		Ok(())
	})?;
	Ok(written_tiles)
}

/// Builds an archive with explicit pipeline options while handing every OpenStreetMap `SourceFeature` from pass 2 to
/// `on_osm_feature` in the same pass.
#[allow(clippy::too_many_arguments)]
pub fn build_with_observer_and_options(
	input: Option<&Path>,
	bounds: Option<[f64; 4]>,
	extra_sources: &[ExtraSource],
	output: &Path,
	scratch: &Path,
	profile: &impl Profile,
	pipeline_options: PipelineOptions,
	on_osm_feature: &(impl Fn(&hrt_osm::SourceFeature<'_>) + Sync),
) -> io::Result<BuildReport> {
	let progress = Progress::start();
	let mut state = match input {
		Some(input) => {
			progress.stage("pass 1: relations and node locations", "");
			Some(pass1(input, |relation| profile.keep_relation(relation))?)
		}
		None => None,
	};
	// Coarse Hilbert partitioning (key >> 54 groups z0..z15 into ~171 monotonic buckets) bounds open chunk readers
	// and deletes finished ZSTD-1 chunk files progressively during merge.
	let sorter = Sorter::with_key_partition_shift(scratch, pipeline_options.sort_chunk_bytes, 54);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<ThreadWriter<'_>>> = (0..=threads)
		.map(|_| {
			Mutex::new(ThreadWriter {
				writer: sorter.writer(),
				counts: RenderCounts::default(),
				fills: ThreadFillCollector::default(),
			})
		})
		.collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let bounds = match (bounds, input) {
		(Some(bounds), _) => Some(bounds),
		(None, Some(input)) => input_bounds(input)?,
		(None, None) => None,
	};
	let mut config = render_config(profile.max_zoom(), bounds);
	config.integer_polygon_snap = profile.use_integer_polygon_snap();
	let emitter = Emitter {
		writers: &writers,
		threads,
		config,
		scope: None,
		use_fill_bypass: !profile.has_tile_dependent_post_process(),
		failure: &failure,
	};

	let mut pass2_counts = None;
	if let (Some(input), Some(state)) = (input, state.take()) {
		progress.stage("pass 2: OSM features", "features");
		let counts = pass2(input, &state, |source| {
			let _working = progress.working(match source.kind {
				hrt_osm::ElementKind::Node => Work::Node(source.id),
				hrt_osm::ElementKind::Way => Work::Way(source.id),
				hrt_osm::ElementKind::Relation => Work::Relation(source.id),
				hrt_osm::ElementKind::Other => Work::Other(source.id),
			});
			on_osm_feature(source);
			emitter.emit(&profile.process(source));
			progress.tick();
		})?;
		pass2_counts = Some(counts);
		// Drop the planet node-location store before reading extra sources (such as Overture or ESA WorldCover)
		// and before sorting and encoding tiles.
		drop(state);
	}
	for source in extra_sources {
		let unit = if source.format == SourceFormat::GeoParquet {
			"features"
		} else {
			""
		};
		progress.stage(source_stage(&source.name), unit);
		process_extra_source(source, bounds, profile, &emitter, &progress)?;
	}
	progress.stage("sort: flushing chunks", "");
	let mut render_counts = RenderCounts::default();
	let mut collectors = Vec::with_capacity(writers.len());
	for slot in writers {
		let ThreadWriter { writer, counts, fills } = slot.into_inner().unwrap();
		render_counts.add(&counts);
		collectors.push(fills);
		writer.finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}
	let fills = FillIndex::from_collectors(collectors);

	let mut report = BuildReport {
		pass2: pass2_counts,
		render: render_counts,
		records: sorter.records(),
		..BuildReport::default()
	};
	let mut options = WriterOptions {
		zoom_range: Some((0, profile.max_zoom())),
		..WriterOptions::default()
	};
	if let Some(bounds) = bounds {
		options.bounds = bounds;
	}
	let mut archive = Writer::new(options, tempfile::tempfile_in(scratch)?);
	progress.stage("merge and encode", "tiles");
	report.tiles = merge_and_encode_tiles(
		sorter,
		fills,
		profile,
		&mut archive,
		threads,
		pipeline_options.gzip_level,
		Some(&progress),
		true,
	)?;
	progress.stage("write archive", "");
	let mut out = BufWriter::new(File::create(output)?);
	report.archive = Some(archive.finish(profile.metadata().as_bytes(), &mut out)?);
	out.flush()?;
	Ok(report)
}

/// Builds a scoped PMTiles archive (for example a `z0..=6` overview or a single `z6` cell's `z7..=15` tiles) from a
/// pre-extracted feature stream plus optional extra sources, writing atomically to `output` with optional metadata JSON
/// override (carrying a derivation digest).
#[allow(clippy::too_many_arguments)]
pub fn build_scoped_from_stream(
	feed_osm: impl FnOnce(&(dyn Fn(&hrt_osm::SourceFeature<'_>) + Sync)) -> io::Result<()>,
	bounds: Option<[f64; 4]>,
	extra_sources: &[ExtraSource],
	output: &Path,
	scratch: &Path,
	profile: &impl Profile,
	pipeline_options: PipelineOptions,
	scope: TileScope,
	metadata_override: Option<&str>,
) -> io::Result<BuildReport> {
	let progress = Progress::start();
	let sorter = Sorter::with_key_partition_shift(scratch, pipeline_options.sort_chunk_bytes, 54);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<ThreadWriter<'_>>> = (0..=threads)
		.map(|_| {
			Mutex::new(ThreadWriter {
				writer: sorter.writer(),
				counts: RenderCounts::default(),
				fills: ThreadFillCollector::default(),
			})
		})
		.collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let mut config = render_config(profile.max_zoom(), bounds);
	config.integer_polygon_snap = profile.use_integer_polygon_snap();
	let emitter = Emitter {
		writers: &writers,
		threads,
		config,
		scope: Some(scope),
		use_fill_bypass: !profile.has_tile_dependent_post_process(),
		failure: &failure,
	};

	let on_feature = |source: &hrt_osm::SourceFeature<'_>| {
		emitter.emit(&profile.process(source));
	};
	feed_osm(&on_feature)?;

	for source in extra_sources {
		process_extra_source(source, bounds, profile, &emitter, &progress)?;
	}
	let mut render_counts = RenderCounts::default();
	let mut collectors = Vec::with_capacity(writers.len());
	for slot in writers {
		let ThreadWriter { writer, counts, fills } = slot.into_inner().unwrap();
		render_counts.add(&counts);
		collectors.push(fills);
		writer.finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}
	let fills = FillIndex::from_collectors(collectors);

	let mut report = BuildReport {
		pass2: None,
		render: render_counts,
		records: sorter.records(),
		..BuildReport::default()
	};
	let mut options = WriterOptions {
		zoom_range: Some((scope.min_zoom, scope.max_zoom.min(profile.max_zoom()))),
		..WriterOptions::default()
	};
	if let Some(bounds) = bounds {
		options.bounds = bounds;
	}
	let mut archive = Writer::new(options, tempfile::tempfile_in(scratch)?);
	report.tiles = merge_and_encode_tiles(
		sorter,
		fills,
		profile,
		&mut archive,
		threads,
		pipeline_options.gzip_level,
		None,
		false,
	)?;

	let parent = output.parent().unwrap_or_else(|| Path::new("."));
	std::fs::create_dir_all(parent)?;
	let tmp_path = parent.join(format!(
		".{}.build-{}.tmp",
		output.file_name().and_then(|s| s.to_str()).unwrap_or("tile"),
		std::process::id()
	));
	let metadata = metadata_override
		.map(str::to_owned)
		.unwrap_or_else(|| profile.metadata());
	let mut out = BufWriter::new(File::create(&tmp_path)?);
	report.archive = Some(archive.finish(metadata.as_bytes(), &mut out)?);
	out.flush()?;
	drop(out);
	std::fs::rename(&tmp_path, output)?;
	Ok(report)
}

/// Minimal pass-through profile for builders that emit [`Emitted`] features directly (such as `hrt coverage` and
/// `hrt geojson`).
struct DirectProfile {
	layers: Vec<&'static str>,
	max_zoom: u8,
	metadata: String,
}

impl Profile for DirectProfile {
	fn layers(&self) -> &[&'static str] {
		&self.layers
	}

	fn max_zoom(&self) -> u8 {
		self.max_zoom
	}

	fn process(&self, _source: &hrt_osm::SourceFeature<'_>) -> Vec<Emitted> {
		Vec::new()
	}

	fn metadata(&self) -> String {
		self.metadata.clone()
	}
}

/// Builds a PMTiles v3 archive atomically from a parallel producer of [`Emitted`] features, reusing the Hilbert sorter
/// and parallel tile encoder without OpenStreetMap pass 1/pass 2 overhead.
#[allow(clippy::too_many_arguments)]
pub fn build_from_emitted(
	feed: impl FnOnce(&(dyn Fn(&[Emitted]) + Sync)) -> io::Result<()>,
	bounds: Option<[f64; 4]>,
	output: &Path,
	scratch: &Path,
	layer_names: &[&'static str],
	max_zoom: u8,
	metadata_json: &str,
	pipeline_options: PipelineOptions,
) -> io::Result<BuildReport> {
	let profile = DirectProfile {
		layers: layer_names.to_vec(),
		max_zoom,
		metadata: metadata_json.to_owned(),
	};
	let progress = Progress::start();
	let sorter = Sorter::with_key_partition_shift(scratch, pipeline_options.sort_chunk_bytes, 54);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<ThreadWriter<'_>>> = (0..=threads)
		.map(|_| {
			Mutex::new(ThreadWriter {
				writer: sorter.writer(),
				counts: RenderCounts::default(),
				fills: ThreadFillCollector::default(),
			})
		})
		.collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let config = render_config(max_zoom, bounds);
	let emitter = Emitter {
		writers: &writers,
		threads,
		config,
		scope: None,
		use_fill_bypass: !profile.has_tile_dependent_post_process(),
		failure: &failure,
	};

	progress.stage("render features", "features");
	let on_emitted = |emitted: &[Emitted]| {
		emitter.emit(emitted);
		progress.add(emitted.len() as u64);
	};
	feed(&on_emitted)?;

	progress.stage("sort: flushing chunks", "");
	let mut render_counts = RenderCounts::default();
	let mut collectors = Vec::with_capacity(writers.len());
	for slot in writers {
		let ThreadWriter { writer, counts, fills } = slot.into_inner().unwrap();
		render_counts.add(&counts);
		collectors.push(fills);
		writer.finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}
	let fills = FillIndex::from_collectors(collectors);

	let mut report = BuildReport {
		pass2: None,
		render: render_counts,
		records: sorter.records(),
		..BuildReport::default()
	};
	let mut options = WriterOptions {
		zoom_range: Some((0, max_zoom)),
		..WriterOptions::default()
	};
	if let Some(bounds) = bounds {
		options.bounds = bounds;
	}
	let mut archive = Writer::new(options, tempfile::tempfile_in(scratch)?);
	progress.stage("merge and encode", "tiles");
	report.tiles = merge_and_encode_tiles(
		sorter,
		fills,
		&profile,
		&mut archive,
		threads,
		pipeline_options.gzip_level,
		Some(&progress),
		false,
	)?;

	let parent = output.parent().unwrap_or_else(|| Path::new("."));
	std::fs::create_dir_all(parent)?;
	let tmp_path = parent.join(format!(
		".{}.build-{}.tmp",
		output.file_name().and_then(|s| s.to_str()).unwrap_or("tile"),
		std::process::id()
	));
	let mut out = BufWriter::new(File::create(&tmp_path)?);
	report.archive = Some(archive.finish(metadata_json.as_bytes(), &mut out)?);
	out.flush()?;
	drop(out);
	std::fs::rename(&tmp_path, output)?;
	Ok(report)
}

#[cfg(test)]
mod tests {
	use super::*;
	use hrt_osm::{ElementKind, Geometry, NodeStore, SourceFeature, Tags};
	use hrt_profile::layers::landuse;
	use hrt_profile::{Collector, CollectorConfig, Input};
	use hrt_render::snap::SnapCounts;

	struct ParityTestProfile {
		tile_dependent: bool,
	}

	impl Profile for ParityTestProfile {
		fn layers(&self) -> &[&'static str] {
			&["landcover", "landuse"]
		}

		fn max_zoom(&self) -> u8 {
			7
		}

		fn has_tile_dependent_post_process(&self) -> bool {
			self.tile_dependent
		}

		fn process(&self, source: &SourceFeature<'_>) -> Vec<Emitted> {
			let config = CollectorConfig::new(7);
			let input = Input::new(source);
			let mut collector = Collector::new(&input, config);
			let layer = if source.source == "landcover" { 0 } else { 1 };
			let kind = source.tags.get("kind").unwrap_or("forest");
			let builder = collector
				.polygon(layer)
				.set_attr("kind", kind)
				.set_zoom_range(0, 7)
				.set_min_pixel_size_at_all_zooms(0.0);
			if let Some(name) = source.tags.get("name") {
				builder.set_attr("name", name);
			}
			collector.finish()
		}

		fn post_process(&self, layer: &str, zoom: u8, features: Vec<TileFeature>) -> Vec<TileFeature> {
			let mut counts = SnapCounts::default();
			match layer {
				"landuse" => landuse::post_process(zoom, features, &mut counts),
				"landcover" => hrt_profile::layers::landcover::post_process(features, &mut counts),
				_ => features,
			}
		}

		fn metadata(&self) -> String {
			r#"{"vector_layers":[{"id":"landcover"},{"id":"landuse"}]}"#.to_owned()
		}
	}

	fn world_square(west: f64, south: f64, east: f64, north: f64) -> Geometry {
		let x0 = world_x(west);
		let x1 = world_x(east);
		let y0 = world_y(north);
		let y1 = world_y(south);
		Geometry::Polygon(geo_types::Polygon::new(
			geo_types::LineString::from(vec![(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]),
			vec![],
		))
	}

	#[test]
	fn filled_tile_bypass_matches_full_sorter_byte_for_byte() {
		let tmp = tempfile::tempdir().unwrap();
		let bounds = Some([-20.0, -20.0, 20.0, 20.0]);
		let scope = TileScope {
			min_zoom: 0,
			max_zoom: 7,
			cell: None,
		};

		let feed = |emit: &(dyn Fn(&SourceFeature<'_>) + Sync)| -> io::Result<()> {
			let empty_nodes = NodeStore::default();
			// Large background polygon covering many pure filled tiles at z5..z7.
			let bg_tags = Tags(vec![("kind".into(), "forest".into())]);
			let bg = SourceFeature::fixed(
				101,
				ElementKind::Other,
				("landcover", "landcover"),
				&bg_tags,
				world_square(-15.0, -15.0, 15.0, 15.0),
				&empty_nodes,
			);
			emit(&bg);
			// Second identical-kind overlapping polygon to exercise overlap materialization & merge_nearby_polygons.
			let overlap_tags = Tags(vec![("kind".into(), "forest".into())]);
			let overlap = SourceFeature::fixed(
				102,
				ElementKind::Other,
				("landcover", "landcover"),
				&overlap_tags,
				world_square(-5.0, -5.0, 5.0, 5.0),
				&empty_nodes,
			);
			emit(&overlap);
			// Named landuse polygon whose `name` must be stripped by landuse::post_process below z15.
			let park_tags = Tags(vec![
				("kind".into(), "park".into()),
				("name".into(), "Central Reserve".into()),
			]);
			let park = SourceFeature::fixed(
				201,
				ElementKind::Other,
				("landuse", "landuse"),
				&park_tags,
				world_square(0.0, 0.0, 10.0, 10.0),
				&empty_nodes,
			);
			emit(&park);
			Ok(())
		};

		let bypass_path = tmp.path().join("bypass.pmtiles");
		let baseline_path = tmp.path().join("baseline.pmtiles");
		let scratch_a = tmp.path().join("scratch_a");
		let scratch_b = tmp.path().join("scratch_b");
		std::fs::create_dir_all(&scratch_a).unwrap();
		std::fs::create_dir_all(&scratch_b).unwrap();

		let bypass_report = build_scoped_from_stream(
			feed,
			bounds,
			&[],
			&bypass_path,
			&scratch_a,
			&ParityTestProfile { tile_dependent: false },
			PipelineOptions::default(),
			scope,
			None,
		)
		.unwrap();
		let baseline_report = build_scoped_from_stream(
			feed,
			bounds,
			&[],
			&baseline_path,
			&scratch_b,
			&ParityTestProfile { tile_dependent: true },
			PipelineOptions::default(),
			scope,
			None,
		)
		.unwrap();

		assert_eq!(bypass_report.tiles, baseline_report.tiles);
		assert!(
			bypass_report.records < baseline_report.records,
			"expected fill bypass to sort fewer records ({} vs {})",
			bypass_report.records,
			baseline_report.records
		);

		let reader_a = hrt_pmtiles::Reader::open(&bypass_path).unwrap();
		let reader_b = hrt_pmtiles::Reader::open(&baseline_path).unwrap();
		let expand = |reader: &hrt_pmtiles::Reader| -> BTreeMap<u64, Vec<u8>> {
			let mut map = BTreeMap::new();
			for entry in reader.entries().unwrap() {
				let body = reader.tile(&entry).unwrap();
				for offset in 0..u64::from(entry.run_length) {
					map.insert(entry.tile_id + offset, body.clone());
				}
			}
			map
		};
		let tiles_a = expand(&reader_a);
		let tiles_b = expand(&reader_b);
		assert!(!tiles_a.is_empty());
		assert_eq!(tiles_a.len(), tiles_b.len());
		for (id, body_a) in &tiles_a {
			let body_b = tiles_b.get(id).expect("tile missing in baseline");
			assert_eq!(body_a, body_b, "tile {id} diverged between fill bypass and baseline");
		}
	}
}
