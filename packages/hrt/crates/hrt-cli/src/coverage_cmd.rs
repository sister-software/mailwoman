// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `hrt coverage`: builds the global H3 "fog of war" address-coverage PMTiles v3 archive directly from SQLite serving
//! catalogs without DuckDB, intermediate NDJSON, or `tippecanoe`.
//!
//! Reads every rooftop address layer (`addresses/index.json`, `address-points/address-points-*.db`,
//! `ban/address-points-fr.db`), every permissive street-network layer (`streets/index.json` and
//! `interpolation/interpolation-*.db`), global postcodes from `candidate.db`, and settlement salience from
//! `admin-global-priority-importance-*.db`.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Mutex;
use std::time::Instant;

use h3o::{CellIndex, LatLng, Resolution};
use hrt_e::Value;
use hrt_osm::coords::{world_x, world_y};
use hrt_profile::{Attribute, Emitted};
use hrt_render::{Feature, Geom, Polygon, ZoomSettings, MAX_ZOOM};
use rayon::prelude::*;
use rusqlite::{Connection, OpenFlags};
use serde_json::Value as JsonValue;

use crate::pipeline::{build_from_emitted, PipelineOptions};

/// Per-cell rooftop point and street/segment counts at the fine H3 resolution.
#[derive(Clone, Copy, Debug, Default)]
struct CellCounts {
	pt: u32,
	seg: u32,
}

impl CellCounts {
	fn add(&mut self, other: CellCounts) {
		self.pt = self.pt.saturating_add(other.pt);
		self.seg = self.seg.saturating_add(other.seg);
	}
}

/// Rollup accumulator for coarser H3 resolutions.
#[derive(Clone, Copy, Debug, Default)]
struct RollupAccum {
	pt: u64,
	seg: u64,
	cov_sum: f64,
	cells: u32,
}

impl RollupAccum {
	fn add(&mut self, other: RollupAccum) {
		self.pt += other.pt;
		self.seg += other.seg;
		self.cov_sum += other.cov_sum;
		self.cells += other.cells;
	}
}

/// Source kind for fine rooftop address points.
#[derive(Clone, Debug)]
enum PointSource {
	/// Unified address layer `detail.db` (`address` table with `lat`, `lon`).
	UnifiedAddress(PathBuf),
	/// Legacy national or state address-point database (`address_point` table with `lat`, `lon`).
	AddressPoint(PathBuf),
}

/// Source kind for fine street-level geometry.
#[derive(Clone, Debug)]
enum StreetSource {
	/// Permissive street table (`street` and `street_crossing` tables with `latitude`, `longitude`).
	StreetTable(PathBuf),
	/// TIGER interpolation database (`street_segment` table with JSON `geometry` array).
	Interpolation(PathBuf),
}

/// Configuration for `hrt coverage`.
#[derive(Clone, Debug)]
pub struct CoverageOptions {
	pub output: PathBuf,
	pub data_root: Option<PathBuf>,
	pub extra_address_dbs: Vec<PathBuf>,
	pub extra_street_dbs: Vec<PathBuf>,
	pub candidate_db: Option<PathBuf>,
	pub importance_db: Option<PathBuf>,
	pub geonames_postal: Option<PathBuf>,
	pub fine_res: u8,
	pub halo_res: u8,
	pub rollup: Vec<u8>,
	pub domain_res: u8,
	pub max_zoom: u8,
	pub saturation: f64,
	pub sat_seg: f64,
	pub interp_weight: f64,
	pub optimistic_gamma: f64,
	pub postcode_ceiling: f64,
	pub salience_floor: f64,
	pub include_streets: bool,
	pub include_interp: bool,
	pub include_postcode_holes: bool,
	pub bounds: Option<[f64; 4]>,
}

impl Default for CoverageOptions {
	fn default() -> Self {
		Self {
			output: PathBuf::new(),
			data_root: None,
			extra_address_dbs: Vec::new(),
			extra_street_dbs: Vec::new(),
			candidate_db: None,
			importance_db: None,
			geonames_postal: None,
			fine_res: 9,
			halo_res: 7,
			rollup: vec![7, 5],
			domain_res: 6,
			max_zoom: 12,
			saturation: 25.0,
			sat_seg: 8.0,
			interp_weight: 0.4,
			optimistic_gamma: 2.0,
			postcode_ceiling: 0.85,
			salience_floor: 0.15,
			include_streets: true,
			include_interp: true,
			include_postcode_holes: true,
			bounds: None,
		}
	}
}

/// Summary report printed after building `coverage` PMTiles.
#[derive(Clone, Debug, Default)]
pub struct CoverageReport {
	pub point_dbs: usize,
	pub street_dbs: usize,
	pub fine_occupied_cells: usize,
	pub fine_emitted_cells: usize,
	pub postcode_cells: usize,
	pub hole_cells: usize,
	pub features: usize,
	pub tiles: u64,
	pub bytes: u64,
}

fn to_resolution(res: u8) -> io::Result<Resolution> {
	Resolution::try_from(res)
		.map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, format!("invalid H3 resolution {res}")))
}

fn res_onset_zoom(res: u8) -> u8 {
	match res {
		0..=5 => 0,
		6 => 5,
		7 => 7,
		8 => 9,
		9 => 10,
		10 => 12,
		_ => 14,
	}
}

fn build_bands(all_res: &[u8], max_zoom: u8) -> HashMap<u8, (u8, u8)> {
	let mut asc = all_res.to_vec();
	asc.sort_unstable();
	asc.dedup();
	let mut bands = HashMap::new();
	for (i, &res) in asc.iter().enumerate() {
		if i + 1 == asc.len() {
			bands.insert(res, (max_zoom, max_zoom));
		} else {
			let lo = if i == 0 { 0 } else { res_onset_zoom(res) };
			let next_res = asc[i + 1];
			let hi = if i + 2 == asc.len() {
				max_zoom.saturating_sub(1)
			} else {
				res_onset_zoom(next_res).min(max_zoom).saturating_sub(1)
			};
			bands.insert(res, (lo.min(hi), hi));
		}
	}
	bands
}

fn open_ro(path: &Path) -> io::Result<Connection> {
	Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
		.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))
}

fn table_exists(conn: &Connection, table: &str) -> bool {
	conn.query_row(
		"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 LIMIT 1",
		[table],
		|_| Ok(()),
	)
	.is_ok()
}

fn lat_lon_to_cell(lat: f64, lon: f64, res: Resolution) -> Option<CellIndex> {
	if !lat.is_finite() || !lon.is_finite() || !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
		return None;
	}
	LatLng::new(lat, lon).ok().map(|ll| ll.to_cell(res))
}

/// Converts an H3 cell boundary to Web Mercator world coordinates, splitting antimeridian-crossing cells into east and
/// west halves so `hrt-render` clips both cleanly at `x = 0` and `x = 1` instead of dropping or smearing them.
pub fn h3_cell_to_geom(cell: CellIndex) -> Geom {
	let boundary = cell.boundary();
	let mut degs: Vec<(f64, f64)> = Vec::with_capacity(boundary.len());
	let mut min_lon = f64::INFINITY;
	let mut max_lon = f64::NEG_INFINITY;
	for vertex in boundary.iter() {
		let lon = vertex.lng();
		let lat = vertex.lat();
		if lon < min_lon {
			min_lon = lon;
		}
		if lon > max_lon {
			max_lon = lon;
		}
		degs.push((lon, lat));
	}
	let to_ring = |shift: fn(f64) -> f64| -> Vec<[f64; 2]> {
		let mut ring: Vec<[f64; 2]> = degs
			.iter()
			.map(|&(lon, lat)| [world_x(shift(lon)), world_y(lat)])
			.collect();
		if let Some(&first) = ring.first() {
			ring.push(first);
		}
		ring
	};
	if max_lon - min_lon <= 180.0 {
		Geom::Polygon(Polygon {
			shell: to_ring(|lon| lon),
			holes: Vec::new(),
		})
	} else {
		let east = Polygon {
			shell: to_ring(|lon| if lon < 0.0 { lon + 360.0 } else { lon }),
			holes: Vec::new(),
		};
		let west = Polygon {
			shell: to_ring(|lon| if lon > 0.0 { lon - 360.0 } else { lon }),
			holes: Vec::new(),
		};
		Geom::MultiPolygon(vec![east, west])
	}
}

/// Extracts the first `[lon, lat]` pair from a compact JSON coordinate array `[[lon, lat], ...]`.
fn parse_first_coord_pair(text: &str) -> Option<(f64, f64)> {
	let trimmed = text.trim_start();
	let inner = trimmed.strip_prefix('[')?.trim_start().strip_prefix('[')?;
	let end = inner.find(']')?;
	let pair = &inner[..end];
	let (lon_s, lat_s) = pair.split_once(',')?;
	let lon = lon_s.trim().parse::<f64>().ok()?;
	let lat = lat_s.trim().parse::<f64>().ok()?;
	Some((lat, lon))
}

struct DiscoveredSources {
	point_sources: Vec<PointSource>,
	street_sources: Vec<StreetSource>,
	candidate_db: Option<PathBuf>,
	importance_db: Option<PathBuf>,
}

fn discover_sources(opts: &CoverageOptions) -> io::Result<DiscoveredSources> {
	let mut point_sources = Vec::new();
	let mut street_sources = Vec::new();
	let mut covered_point_countries: HashSet<String> = HashSet::new();

	for path in &opts.extra_address_dbs {
		let conn = open_ro(path)?;
		if table_exists(&conn, "address") {
			point_sources.push(PointSource::UnifiedAddress(path.clone()));
		} else {
			point_sources.push(PointSource::AddressPoint(path.clone()));
		}
	}
	for path in &opts.extra_street_dbs {
		let conn = open_ro(path)?;
		if table_exists(&conn, "street") {
			street_sources.push(StreetSource::StreetTable(path.clone()));
		} else {
			street_sources.push(StreetSource::Interpolation(path.clone()));
		}
	}

	let mut candidate_db = opts.candidate_db.clone();
	let mut importance_db = opts.importance_db.clone();

	if let Some(root) = &opts.data_root {
		let db_root = root.join("db");

		// 1. Unified address layers from db/addresses/index.json (for example US 2026-12-03, NO 2026-12-11).
		let addr_index = db_root.join("addresses").join("index.json");
		if addr_index.is_file() {
			let index: JsonValue = serde_json::from_str(&fs::read_to_string(&addr_index)?)
				.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
			if let Some(countries) = index.get("countries").and_then(JsonValue::as_object) {
				for (cc, entry) in countries {
					let Some(manifest_rel) = entry.get("manifest").and_then(JsonValue::as_str) else {
						continue;
					};
					let manifest_path = db_root.join(manifest_rel);
					if !manifest_path.is_file() {
						continue;
					}
					let manifest: JsonValue = serde_json::from_str(&fs::read_to_string(&manifest_path)?)
						.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
					let mut added_for_cc = false;
					if let Some(regions) = manifest.get("regions").and_then(JsonValue::as_array) {
						for region in regions {
							if let Some(detail_rel) = region
								.get("detail")
								.and_then(|d| d.get("path"))
								.and_then(JsonValue::as_str)
							{
								let detail_path = db_root.join(detail_rel);
								if detail_path.is_file() {
									point_sources.push(PointSource::UnifiedAddress(detail_path));
									added_for_cc = true;
								}
							}
						}
					}
					if added_for_cc {
						covered_point_countries.insert(cc.to_ascii_uppercase());
					}
				}
			}
		}

		// 2. Non-overlapping national/state address-point databases under db/address-points/.
		let ap_dir = db_root.join("address-points");
		if ap_dir.is_dir() {
			let mut entries: Vec<PathBuf> = fs::read_dir(&ap_dir)?
				.filter_map(|e| e.ok().map(|entry| entry.path()))
				.filter(|p| p.extension().is_some_and(|ext| ext == "db"))
				.collect();
			entries.sort();
			for path in entries {
				let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
					continue;
				};
				let Some(rest) = name.strip_prefix("address-points-").and_then(|s| s.strip_suffix(".db")) else {
					continue;
				};
				let cc = rest.split('-').next().unwrap_or("").to_ascii_uppercase();
				if cc.len() != 2 || covered_point_countries.contains(&cc) {
					continue;
				}
				point_sources.push(PointSource::AddressPoint(path));
			}
		}

		// 3. French BAN rooftop database under db/ban/address-points-fr.db.
		let ban_fr = db_root.join("ban").join("address-points-fr.db");
		if ban_fr.is_file() && !covered_point_countries.contains("FR") {
			point_sources.push(PointSource::AddressPoint(ban_fr));
		}

		// 4. Permissive street-network tables from db/streets/index.json.
		if opts.include_streets {
			let streets_index = db_root.join("streets").join("index.json");
			if streets_index.is_file() {
				let index: JsonValue = serde_json::from_str(&fs::read_to_string(&streets_index)?)
					.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
				if let Some(countries) = index.get("countries").and_then(JsonValue::as_object) {
					for entry in countries.values() {
						let Some(manifest_rel) = entry.get("manifest").and_then(JsonValue::as_str) else {
							continue;
						};
						let manifest_path = db_root.join(manifest_rel);
						if !manifest_path.is_file() {
							continue;
						}
						let manifest: JsonValue = serde_json::from_str(&fs::read_to_string(&manifest_path)?)
							.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
						if let Some(regions) = manifest.get("regions").and_then(JsonValue::as_array) {
							for region in regions {
								if let Some(file_rel) = region
									.get("file")
									.and_then(|f| f.get("path"))
									.and_then(JsonValue::as_str)
								{
									let file_path = db_root.join(file_rel);
									if file_path.is_file() {
										street_sources.push(StreetSource::StreetTable(file_path));
									}
								}
							}
						}
					}
				}
			}
		}

		// 5. Interpolation street segments under db/interpolation/.
		if opts.include_interp {
			let interp_dir = db_root.join("interpolation");
			if interp_dir.is_dir() {
				let mut entries: Vec<PathBuf> = fs::read_dir(&interp_dir)?
					.filter_map(|e| e.ok().map(|entry| entry.path()))
					.filter(|p| {
						p.file_name()
							.and_then(|s| s.to_str())
							.is_some_and(|n| n.starts_with("interpolation-") && n.ends_with(".db"))
					})
					.collect();
				entries.sort();
				for path in entries {
					street_sources.push(StreetSource::Interpolation(path));
				}
			}
		}

		// 6. Candidate DB (postcodes) and WOF importance DB (settlement salience).
		if candidate_db.is_none() {
			let default_cand = db_root.join("wof").join("candidate.db");
			if default_cand.is_file() {
				candidate_db = Some(default_cand);
			}
		}
		if importance_db.is_none() {
			let wof_dir = db_root.join("wof");
			let md5_path = wof_dir.join("admin-global-priority.db.md5");
			if md5_path.is_file() {
				if let Ok(text) = fs::read_to_string(&md5_path) {
					if let Some(hash) = text.split_whitespace().next() {
						let short = &hash[..hash.len().min(12)];
						let matched = wof_dir.join(format!("admin-global-priority-importance-{short}.db"));
						if matched.is_file() {
							importance_db = Some(matched);
						}
					}
				}
			}
			if importance_db.is_none() && wof_dir.is_dir() {
				let mut candidates: Vec<PathBuf> = fs::read_dir(&wof_dir)?
					.filter_map(|e| e.ok().map(|entry| entry.path()))
					.filter(|p| {
						p.file_name()
							.and_then(|s| s.to_str())
							.is_some_and(|n| n.starts_with("admin-global-priority-importance-") && n.ends_with(".db"))
					})
					.collect();
				candidates.sort();
				importance_db = candidates.pop();
			}
		}
	}

	Ok(DiscoveredSources {
		point_sources,
		street_sources,
		candidate_db,
		importance_db,
	})
}

fn scan_point_source(source: &PointSource, res: Resolution) -> io::Result<HashMap<u64, CellCounts>> {
	let (path, sql) = match source {
		PointSource::UnifiedAddress(p) => (
			p,
			"SELECT lat, lon FROM address WHERE lat IS NOT NULL AND lon IS NOT NULL",
		),
		PointSource::AddressPoint(p) => (
			p,
			"SELECT lat, lon FROM address_point WHERE lat IS NOT NULL AND lon IS NOT NULL",
		),
	};
	let conn = open_ro(path)?;
	let mut stmt = conn
		.prepare(sql)
		.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
	let mut rows = stmt
		.query([])
		.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
	let mut local: HashMap<u64, CellCounts> = HashMap::new();
	while let Some(row) = rows
		.next()
		.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?
	{
		let lat: f64 = row.get(0).unwrap_or(f64::NAN);
		let lon: f64 = row.get(1).unwrap_or(f64::NAN);
		if let Some(cell) = lat_lon_to_cell(lat, lon, res) {
			local.entry(u64::from(cell)).or_default().pt += 1;
		}
	}
	Ok(local)
}

fn scan_street_source(source: &StreetSource, res: Resolution) -> io::Result<HashMap<u64, CellCounts>> {
	let mut local: HashMap<u64, CellCounts> = HashMap::new();
	match source {
		StreetSource::StreetTable(path) => {
			let conn = open_ro(path)?;
			for sql in [
				"SELECT latitude, longitude FROM street WHERE latitude IS NOT NULL AND longitude IS NOT NULL",
				"SELECT latitude, longitude FROM street_crossing WHERE latitude IS NOT NULL AND longitude IS NOT NULL",
			] {
				let Ok(mut stmt) = conn.prepare(sql) else {
					continue;
				};
				let mut rows = stmt
					.query([])
					.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
				while let Some(row) = rows
					.next()
					.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?
				{
					let lat: f64 = row.get(0).unwrap_or(f64::NAN);
					let lon: f64 = row.get(1).unwrap_or(f64::NAN);
					if let Some(cell) = lat_lon_to_cell(lat, lon, res) {
						local.entry(u64::from(cell)).or_default().seg += 1;
					}
				}
			}
		}
		StreetSource::Interpolation(path) => {
			let conn = open_ro(path)?;
			let Ok(mut stmt) = conn.prepare("SELECT geometry FROM street_segment WHERE geometry IS NOT NULL") else {
				return Ok(local);
			};
			let mut rows = stmt
				.query([])
				.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
			while let Some(row) = rows
				.next()
				.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?
			{
				if let Ok(geom_text) = row.get_ref(0).and_then(|v| Ok(v.as_str()?)) {
					if let Some((lat, lon)) = parse_first_coord_pair(geom_text) {
						if let Some(cell) = lat_lon_to_cell(lat, lon, res) {
							local.entry(u64::from(cell)).or_default().seg += 1;
						}
					}
				}
			}
		}
	}
	Ok(local)
}

fn load_postcode_cells(
	candidate_db: Option<&Path>,
	geonames_postal: Option<&Path>,
	domain_res: Resolution,
) -> io::Result<HashSet<u64>> {
	let mut raw_cells: HashSet<CellIndex> = HashSet::new();
	if let Some(path) = candidate_db {
		let conn = open_ro(path)?;
		let sql = "SELECT c.latitude, c.longitude FROM candidate c JOIN placetype_codes p ON p.id = c.placetype_id WHERE p.placetype = 'postalcode' AND c.is_primary = 1 AND c.latitude IS NOT NULL AND c.longitude IS NOT NULL";
		let mut stmt = conn
			.prepare(sql)
			.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
		let mut rows = stmt
			.query([])
			.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
		while let Some(row) = rows
			.next()
			.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?
		{
			let lat: f64 = row.get(0).unwrap_or(f64::NAN);
			let lon: f64 = row.get(1).unwrap_or(f64::NAN);
			if let Some(cell) = lat_lon_to_cell(lat, lon, domain_res) {
				raw_cells.insert(cell);
			}
		}
	} else if let Some(path) = geonames_postal {
		let file = fs::File::open(path)?;
		for line in BufReader::new(file).lines() {
			let line = line?;
			let mut cols = line.split('\t');
			let lat = cols.nth(9).and_then(|s| s.parse::<f64>().ok());
			let lon = cols.next().and_then(|s| s.parse::<f64>().ok());
			if let (Some(lat), Some(lon)) = (lat, lon) {
				if let Some(cell) = lat_lon_to_cell(lat, lon, domain_res) {
					raw_cells.insert(cell);
				}
			}
		}
	}
	let mut spread: HashSet<u64> = HashSet::with_capacity(raw_cells.len() * 3);
	for cell in raw_cells {
		for neighbor in cell.grid_disk::<Vec<_>>(1) {
			spread.insert(u64::from(neighbor));
		}
	}
	Ok(spread)
}

fn load_salience_cells(
	importance_db: &Path,
	domain_res: Resolution,
	salience_floor: f64,
) -> io::Result<HashMap<u64, f64>> {
	let conn = open_ro(importance_db)?;
	let sql = "SELECT s.latitude, s.longitude, imp.importance FROM spr s JOIN place_importance imp ON imp.id = s.id WHERE s.placetype IN ('locality','localadmin','borough','neighbourhood','macrohood','microhood') AND s.is_current = 1 AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL AND imp.importance >= ?1";
	let mut stmt = conn
		.prepare(sql)
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?;
	let mut rows = stmt
		.query([salience_floor])
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?;
	let mut sal: HashMap<u64, f64> = HashMap::new();
	while let Some(row) = rows
		.next()
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?
	{
		let lat: f64 = row.get(0).unwrap_or(f64::NAN);
		let lon: f64 = row.get(1).unwrap_or(f64::NAN);
		let importance: f64 = row.get(2).unwrap_or(0.0);
		if let Some(cell) = lat_lon_to_cell(lat, lon, domain_res) {
			let s = importance.clamp(0.0, 1.0).sqrt();
			for neighbor in cell.grid_disk::<Vec<_>>(1) {
				let entry = sal.entry(u64::from(neighbor)).or_insert(0.0);
				if s > *entry {
					*entry = s;
				}
			}
		}
	}
	Ok(sal)
}

fn coverage_zooms() -> [ZoomSettings; MAX_ZOOM as usize + 1] {
	[ZoomSettings {
		buffer_pixels: 4.0,
		min_pixel_size: 0.0,
		pixel_tolerance: 0.0,
		label_grid_pixel_size: 0.0,
		label_grid_limit: 0,
	}; MAX_ZOOM as usize + 1]
}

fn round3(value: f64) -> f64 {
	(value * 1000.0).round() / 1000.0
}

#[allow(clippy::too_many_arguments)]
fn make_hex_emitted(
	cell: CellIndex,
	min_zoom: u8,
	max_zoom: u8,
	fog: f64,
	optimistic_gamma: f64,
	pt: u64,
	seg: u64,
	pc: u64,
	res: u8,
	zooms: [ZoomSettings; MAX_ZOOM as usize + 1],
) -> Emitted {
	let geometry = h3_cell_to_geom(cell);
	let source_size = geometry.area().abs().sqrt();
	let fog = fog.clamp(0.0, 1.0);
	let fog_r = round3(fog);
	let fog_opt_r = round3(fog.powf(optimistic_gamma));
	Emitted {
		feature: Feature {
			layer: 0,
			id: u64::from(cell) as i64,
			geometry,
			min_zoom,
			max_zoom,
			sort_key: 0,
			zooms,
			has_label_grid: false,
			source_size,
		},
		attributes: vec![
			Attribute {
				key: "fog".to_owned(),
				value: Value::Double(fog_r),
				min_zoom: 0,
			},
			Attribute {
				key: "fog_opt".to_owned(),
				value: Value::Double(fog_opt_r),
				min_zoom: 0,
			},
			Attribute {
				key: "pt".to_owned(),
				value: Value::Int(pt as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "seg".to_owned(),
				value: Value::Int(seg as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "pc".to_owned(),
				value: Value::Int(pc as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "res".to_owned(),
				value: Value::Int(i64::from(res)),
				min_zoom: 0,
			},
		],
	}
}

/// Builds the global H3 address-coverage PMTiles v3 archive.
pub fn build(opts: &CoverageOptions, scratch: &Path) -> io::Result<CoverageReport> {
	let fine_res = to_resolution(opts.fine_res)?;
	let halo_res = to_resolution(opts.halo_res)?;
	let domain_res = to_resolution(opts.domain_res)?;
	let rollup_res: Vec<Resolution> = opts
		.rollup
		.iter()
		.map(|&r| to_resolution(r))
		.collect::<io::Result<_>>()?;
	let mut all_res = vec![opts.fine_res];
	all_res.extend_from_slice(&opts.rollup);
	let bands = build_bands(&all_res, opts.max_zoom);

	let DiscoveredSources {
		point_sources,
		street_sources,
		candidate_db,
		importance_db,
	} = discover_sources(opts)?;
	eprintln!(
		"coverage sources: {} rooftop DB(s), {} street/interp DB(s), candidate={}, importance={}",
		point_sources.len(),
		street_sources.len(),
		candidate_db
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
		importance_db
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
	);

	// 1. Scan all rooftop and street databases in parallel into fine H3 cells.
	let t_scan = Instant::now();
	let point_maps: Vec<HashMap<u64, CellCounts>> = point_sources
		.par_iter()
		.map(|src| scan_point_source(src, fine_res))
		.collect::<io::Result<Vec<_>>>()?;
	let street_maps: Vec<HashMap<u64, CellCounts>> = street_sources
		.par_iter()
		.map(|src| scan_street_source(src, fine_res))
		.collect::<io::Result<Vec<_>>>()?;

	let mut fine_counts: HashMap<u64, CellCounts> = HashMap::new();
	for map in point_maps.into_iter().chain(street_maps) {
		for (cell, counts) in map {
			fine_counts.entry(cell).or_default().add(counts);
		}
	}
	eprintln!(
		"scanned {} occupied res-{} cells in {:.2?}",
		fine_counts.len(),
		opts.fine_res,
		t_scan.elapsed()
	);

	// 2. Collect unique halo parents (for fine-res neighborhood expansion) and domain-res parents (to exclude from coarse holes).
	let mut halo_parents: HashSet<CellIndex> = HashSet::new();
	let mut fine_domain_parents: HashSet<u64> = HashSet::new();
	for &raw in fine_counts.keys() {
		let cell = CellIndex::try_from(raw).expect("valid H3 cell");
		if let Some(parent) = cell.parent(halo_res) {
			halo_parents.insert(parent);
		}
		if let Some(domain_parent) = cell.parent(domain_res) {
			fine_domain_parents.insert(u64::from(domain_parent));
		}
	}
	let halo_parents_vec: Vec<CellIndex> = halo_parents.into_iter().collect();

	// 3. Load global postcode + salience holes (cells outside fine_domain_parents).
	let mut hole_cells: Vec<(CellIndex, f64)> = Vec::new();
	let mut postcode_cell_count = 0usize;
	if opts.include_postcode_holes {
		if let Some(imp_path) = importance_db.as_deref() {
			let t_holes = Instant::now();
			let pc_cells = load_postcode_cells(candidate_db.as_deref(), opts.geonames_postal.as_deref(), domain_res)?;
			postcode_cell_count = pc_cells.len();
			let sal_cells = load_salience_cells(imp_path, domain_res, opts.salience_floor)?;
			for (raw, salience) in sal_cells {
				if fine_domain_parents.contains(&raw) {
					continue;
				}
				let cov = if pc_cells.contains(&raw) {
					opts.postcode_ceiling
				} else {
					0.0
				};
				let fog = salience * (1.0 - cov);
				if fog > 0.05 {
					if let Ok(cell) = CellIndex::try_from(raw) {
						hole_cells.push((cell, fog));
					}
				}
			}
			eprintln!(
				"computed {} uncovered-civilization holes ({} postcode halo cells) in {:.2?}",
				hole_cells.len(),
				postcode_cell_count,
				t_holes.elapsed()
			);
		}
	}

	let metadata = serde_json::json!({
		"name": "Mailwoman address coverage",
		"description": "Mailwoman global H3 address coverage",
		"attribution": "© Sister Software · National address & road registers / Who's On First / GeoNames / Overture",
		"format": "pbf",
		"version": "2",
		"vector_layers": [{
			"id": "coverage",
			"description": "",
			"minzoom": 0,
			"maxzoom": opts.max_zoom,
			"fields": {
				"fog": "Number",
				"fog_opt": "Number",
				"pc": "Number",
				"pt": "Number",
				"res": "Number",
				"seg": "Number",
			}
		}]
	})
	.to_string();

	let zooms = coverage_zooms();
	let ln_sat_pt = (1.0 + opts.saturation).ln();
	let ln_sat_seg = (1.0 + opts.sat_seg).ln();
	let fine_band = *bands.get(&opts.fine_res).unwrap_or(&(opts.max_zoom, opts.max_zoom));
	let fine_emitted_counter = Mutex::new(0usize);
	let total_features_counter = Mutex::new(0usize);

	let report = build_from_emitted(
		|emit| {
			// Stream Stage 1 fine cells in parallel by halo parent while accumulating coarser rollups.
			let rollup_maps: Vec<Mutex<HashMap<u64, RollupAccum>>> =
				rollup_res.iter().map(|_| Mutex::new(HashMap::new())).collect();

			halo_parents_vec.par_chunks(128).for_each(|chunk| {
				let mut batch: Vec<Emitted> = Vec::with_capacity(2048);
				let mut local_rollups: Vec<HashMap<u64, RollupAccum>> =
					rollup_res.iter().map(|_| HashMap::new()).collect();
				let mut local_fine = 0usize;

				for &parent in chunk {
					for cell in parent.children(fine_res) {
						let counts = fine_counts.get(&u64::from(cell)).copied().unwrap_or_default();
						let pt_cov = if counts.pt > 0 {
							((1.0 + f64::from(counts.pt)).ln() / ln_sat_pt).min(1.0)
						} else {
							0.0
						};
						let seg_cov = if counts.seg > 0 {
							((1.0 + f64::from(counts.seg)).ln() / ln_sat_seg).min(1.0)
						} else {
							0.0
						};
						let cov = (pt_cov + opts.interp_weight * seg_cov).min(1.0);
						let fog = 1.0 - cov;
						batch.push(make_hex_emitted(
							cell,
							fine_band.0,
							fine_band.1,
							fog,
							opts.optimistic_gamma,
							u64::from(counts.pt),
							u64::from(counts.seg),
							0,
							opts.fine_res,
							zooms,
						));
						local_fine += 1;
						for (idx, &r) in rollup_res.iter().enumerate() {
							if let Some(rp) = cell.parent(r) {
								let acc = local_rollups[idx].entry(u64::from(rp)).or_default();
								acc.pt += u64::from(counts.pt);
								acc.seg += u64::from(counts.seg);
								acc.cov_sum += cov;
								acc.cells += 1;
							}
						}
						if batch.len() >= 2048 {
							emit(&batch);
							batch.clear();
						}
					}
				}
				if !batch.is_empty() {
					emit(&batch);
				}
				*fine_emitted_counter.lock().unwrap() += local_fine;
				*total_features_counter.lock().unwrap() += local_fine;
				for (idx, map) in local_rollups.into_iter().enumerate() {
					let mut global = rollup_maps[idx].lock().unwrap();
					for (k, v) in map {
						global.entry(k).or_default().add(v);
					}
				}
			});

			// Emit Stage 1 rollups (res 7, res 5).
			for (idx, &res_num) in opts.rollup.iter().enumerate() {
				let band = *bands.get(&res_num).unwrap_or(&(0, opts.max_zoom));
				let entries: Vec<(u64, RollupAccum)> = rollup_maps[idx].lock().unwrap().drain().collect();
				*total_features_counter.lock().unwrap() += entries.len();
				entries.par_chunks(2048).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(raw, acc)| {
							let cell = CellIndex::try_from(raw).expect("valid H3 cell");
							let mean_cov = if acc.cells > 0 {
								acc.cov_sum / f64::from(acc.cells)
							} else {
								0.0
							};
							make_hex_emitted(
								cell,
								band.0,
								band.1,
								1.0 - mean_cov,
								opts.optimistic_gamma,
								acc.pt,
								acc.seg,
								0,
								res_num,
								zooms,
							)
						})
						.collect();
					emit(&batch);
				});
			}

			// Emit Stage 2 uncovered-civilization holes (domain_res + res-4 low-zoom rollup).
			if !hole_cells.is_empty() {
				let pc_onset = res_onset_zoom(opts.domain_res).min(opts.max_zoom);
				*total_features_counter.lock().unwrap() += hole_cells.len();
				hole_cells.par_chunks(2048).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(cell, fog)| {
							make_hex_emitted(
								cell,
								pc_onset,
								opts.max_zoom,
								fog,
								opts.optimistic_gamma,
								0,
								0,
								0,
								opts.domain_res,
								zooms,
							)
						})
						.collect();
					emit(&batch);
				});

				if pc_onset > 0 {
					let res4 = Resolution::Four;
					let mut r4: HashMap<u64, (f64, u32)> = HashMap::new();
					for &(cell, fog) in &hole_cells {
						if let Some(p) = cell.parent(res4) {
							let entry = r4.entry(u64::from(p)).or_insert((0.0, 0));
							entry.0 += fog;
							entry.1 += 1;
						}
					}
					let r4_entries: Vec<(u64, (f64, u32))> = r4.into_iter().collect();
					*total_features_counter.lock().unwrap() += r4_entries.len();
					r4_entries.par_chunks(1024).for_each(|chunk| {
						let batch: Vec<Emitted> = chunk
							.iter()
							.map(|&(raw, (fog_sum, cnt))| {
								let cell = CellIndex::try_from(raw).expect("valid H3 cell");
								make_hex_emitted(
									cell,
									0,
									pc_onset - 1,
									fog_sum / f64::from(cnt),
									opts.optimistic_gamma,
									0,
									0,
									0,
									4,
									zooms,
								)
							})
							.collect();
						emit(&batch);
					});
				}
			}

			Ok(())
		},
		opts.bounds,
		&opts.output,
		scratch,
		&["coverage"],
		opts.max_zoom,
		&metadata,
		PipelineOptions::default(),
	)?;

	let bytes = fs::metadata(&opts.output)?.len();
	let fine_emitted_cells = fine_emitted_counter.into_inner().unwrap();
	let features = total_features_counter.into_inner().unwrap();
	Ok(CoverageReport {
		point_dbs: point_sources.len(),
		street_dbs: street_sources.len(),
		fine_occupied_cells: fine_counts.len(),
		fine_emitted_cells,
		postcode_cells: postcode_cell_count,
		hole_cells: hole_cells.len(),
		features,
		tiles: report.tiles,
		bytes,
	})
}

/// CLI entry point for `hrt coverage <output.pmtiles> [options...]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.is_empty() {
		eprintln!(
			"usage: hrt coverage <output.pmtiles> [data-root=<dir>] [address-db=<path>] [street-db=<path>] [candidate=<path>] [importance=<path>] [geonames-postal=<path>] [fine-res=9] [halo-res=7] [rollup=7,5] [domain-res=6] [max-zoom=12] [saturation=25] [sat-seg=8] [interp-weight=0.4] [optimistic-gamma=2] [postcode-ceiling=0.85] [salience-floor=0.15] [no-streets] [no-interp] [no-postcode] [bounds=<w,s,e,n>]"
		);
		return ExitCode::from(2);
	}
	let mut opts = CoverageOptions {
		output: PathBuf::from(&args[0]),
		..CoverageOptions::default()
	};
	for arg in &args[1..] {
		if let Some(v) = arg.strip_prefix("data-root=") {
			opts.data_root = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("address-db=") {
			opts.extra_address_dbs.push(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("street-db=") {
			opts.extra_street_dbs.push(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("candidate=") {
			opts.candidate_db = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("importance=") {
			opts.importance_db = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("geonames-postal=") {
			opts.geonames_postal = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("fine-res=") {
			opts.fine_res = v.parse().unwrap_or(opts.fine_res);
		} else if let Some(v) = arg.strip_prefix("halo-res=") {
			opts.halo_res = v.parse().unwrap_or(opts.halo_res);
		} else if let Some(v) = arg.strip_prefix("rollup=") {
			opts.rollup = v.split(',').filter_map(|s| s.parse::<u8>().ok()).collect();
		} else if let Some(v) = arg.strip_prefix("domain-res=") {
			opts.domain_res = v.parse().unwrap_or(opts.domain_res);
		} else if let Some(v) = arg.strip_prefix("max-zoom=") {
			opts.max_zoom = v.parse().unwrap_or(opts.max_zoom);
		} else if let Some(v) = arg.strip_prefix("saturation=") {
			opts.saturation = v.parse().unwrap_or(opts.saturation);
		} else if let Some(v) = arg.strip_prefix("sat-seg=") {
			opts.sat_seg = v.parse().unwrap_or(opts.sat_seg);
		} else if let Some(v) = arg.strip_prefix("interp-weight=") {
			opts.interp_weight = v.parse().unwrap_or(opts.interp_weight);
		} else if let Some(v) = arg.strip_prefix("optimistic-gamma=") {
			opts.optimistic_gamma = v.parse().unwrap_or(opts.optimistic_gamma);
		} else if let Some(v) = arg.strip_prefix("postcode-ceiling=") {
			opts.postcode_ceiling = v.parse().unwrap_or(opts.postcode_ceiling);
		} else if let Some(v) = arg.strip_prefix("salience-floor=") {
			opts.salience_floor = v.parse().unwrap_or(opts.salience_floor);
		} else if arg == "no-streets" {
			opts.include_streets = false;
		} else if arg == "no-interp" {
			opts.include_interp = false;
		} else if arg == "no-postcode" {
			opts.include_postcode_holes = false;
		} else if let Some(v) = arg.strip_prefix("bounds=") {
			opts.bounds = crate::parse_bounds(v);
		} else {
			eprintln!("unknown option for hrt coverage: {arg}");
			return ExitCode::from(2);
		}
	}
	let started = Instant::now();
	let scratch = tempfile::tempdir().expect("a scratch directory");
	match build(&opts, scratch.path()) {
		Ok(report) => {
			let summary = serde_json::json!({
				"out": opts.output.display().to_string(),
				"point_dbs": report.point_dbs,
				"street_dbs": report.street_dbs,
				"fine_occupied_cells": report.fine_occupied_cells,
				"fine_emitted_cells": report.fine_emitted_cells,
				"postcode_cells": report.postcode_cells,
				"hole_cells": report.hole_cells,
				"features": report.features,
				"tiles": report.tiles,
				"bytes": report.bytes,
			});
			println!("{summary}");
			eprintln!(
				"built {} ({} features, {} tiles, {} bytes) in {:.2?}",
				opts.output.display(),
				report.features,
				report.tiles,
				report.bytes,
				started.elapsed()
			);
			ExitCode::SUCCESS
		}
		Err(error) => {
			eprintln!("hrt coverage failed: {error}");
			ExitCode::FAILURE
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use hrt_pmtiles::Reader;

	#[test]
	fn splits_antimeridian_h3_cell_without_wrapping() {
		// Near 180° in the Aleutian / Fiji band.
		let ll = LatLng::new(51.9, 179.99).unwrap();
		let cell = ll.to_cell(Resolution::Five);
		let geom = h3_cell_to_geom(cell);
		match geom {
			Geom::MultiPolygon(polys) => {
				assert_eq!(polys.len(), 2);
				for poly in &polys {
					let xs: Vec<f64> = poly.shell.iter().map(|p| p[0]).collect();
					let span = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max)
						- xs.iter().copied().fold(f64::INFINITY, f64::min);
					assert!(span < 0.2, "split ring should not span globe: span={span}");
				}
			}
			Geom::Polygon(poly) => {
				let xs: Vec<f64> = poly.shell.iter().map(|p| p[0]).collect();
				let span = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max)
					- xs.iter().copied().fold(f64::INFINITY, f64::min);
				assert!(span < 0.2, "non-crossing ring should not span globe: span={span}");
			}
			other => panic!("expected Polygon or MultiPolygon, got {other:?}"),
		}
	}

	#[test]
	fn builds_coverage_pmtiles_from_rooftop_street_candidate_and_importance_dbs() {
		let dir = tempfile::tempdir().unwrap();
		let addr_db = dir.path().join("detail.db");
		let street_db = dir.path().join("streets.db");
		let cand_db = dir.path().join("candidate.db");
		let imp_db = dir.path().join("importance.db");
		let out = dir.path().join("coverage.pmtiles");

		{
			let c = Connection::open(&addr_db).unwrap();
			c.execute_batch(
				"CREATE TABLE address (address_id INTEGER PRIMARY KEY, lat REAL, lon REAL);
				 INSERT INTO address VALUES (1, 59.9139, 10.7522), (2, 59.9140, 10.7523);",
			)
			.unwrap();
		}
		{
			let c = Connection::open(&street_db).unwrap();
			c.execute_batch(
				"CREATE TABLE street (id INTEGER PRIMARY KEY, latitude REAL, longitude REAL);
				 CREATE TABLE street_crossing (id INTEGER PRIMARY KEY, latitude REAL, longitude REAL);
				 INSERT INTO street VALUES (1, 51.5074, -0.1278);
				 INSERT INTO street_crossing VALUES (1, 51.5075, -0.1279);",
			)
			.unwrap();
		}
		{
			let c = Connection::open(&cand_db).unwrap();
			c.execute_batch(
				"CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT);
				 CREATE TABLE candidate (placetype_id INTEGER, is_primary INTEGER, latitude REAL, longitude REAL);
				 INSERT INTO placetype_codes VALUES (1, 'postalcode');
				 INSERT INTO candidate VALUES (1, 1, 48.8566, 2.3522);",
			)
			.unwrap();
		}
		{
			let c = Connection::open(&imp_db).unwrap();
			c.execute_batch(
				"CREATE TABLE spr (id INTEGER PRIMARY KEY, placetype TEXT, is_current INTEGER, latitude REAL, longitude REAL);
				 CREATE TABLE place_importance (id INTEGER PRIMARY KEY, importance REAL);
				 INSERT INTO spr VALUES (1, 'locality', 1, -1.2921, 36.8219), (2, 'locality', 1, 59.9139, 10.7522);
				 INSERT INTO place_importance VALUES (1, 0.9), (2, 0.9);",
			)
			.unwrap();
		}

		let opts = CoverageOptions {
			output: out.clone(),
			extra_address_dbs: vec![addr_db],
			extra_street_dbs: vec![street_db],
			candidate_db: Some(cand_db),
			importance_db: Some(imp_db),
			fine_res: 7,
			halo_res: 6,
			rollup: vec![5],
			domain_res: 6,
			max_zoom: 8,
			..CoverageOptions::default()
		};
		let report = build(&opts, dir.path()).unwrap();
		assert_eq!(report.point_dbs, 1);
		assert_eq!(report.street_dbs, 1);
		assert_eq!(report.fine_occupied_cells, 2);
		assert!(report.hole_cells > 0);
		assert!(report.tiles > 0);

		let reader = Reader::open(&out).unwrap();
		let meta: JsonValue = serde_json::from_slice(&reader.metadata().unwrap()).unwrap();
		assert_eq!(meta["vector_layers"][0]["id"], "coverage");
		assert_eq!(meta["vector_layers"][0]["fields"]["fog"], "Number");
		assert_eq!(meta["vector_layers"][0]["fields"]["fog_opt"], "Number");
	}
}
