// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `hrt coverage`: builds the global multi-scale "fog of war" address-coverage PMTiles v3 archive directly from SQLite
//! serving catalogs and Natural Earth administrative boundaries without DuckDB, intermediate NDJSON, or `tippecanoe`.
//!
//! Reads every rooftop address layer (`addresses/index.json`, `address-points/address-points-*.db`,
//! `ban/address-points-fr.db`), every permissive street-network layer (`streets/index.json` and
//! `interpolation/interpolation-*.db`), global postcodes from `candidate.db`, settlement salience from
//! `admin-global-priority-importance-*.db`, and Natural Earth `admin_0` / `admin_1` polygons.
//!
//! Uses one unified precision-tier coverage ruler across every zoom band:
//! - `z = 0`: Natural Earth `admin_0` country polygons scored by salience-weighted mean coverage.
//! - `z = 1..8`: Natural Earth `admin_1` state/province polygons (plus `admin_0` fallbacks for territories without
//!   `admin_1` subdivisions) scored by salience-weighted mean coverage, overlapping `z = 8` for smooth crossfade.
//! - `z = 8..9`: H3 `res 7` (`~1.2 km`) occupied cells (`coverage_fine`) + disjoint `GHS_SMOD >= 12` uncovered/postcode
//!   settlement cells (`coverage_ceiling`, overzoomed above `z = 9`).
//! - `z = 10..11`: H3 `res 8` (`~460 m`) occupied cells (single-step 7x transition from `res 7`).
//! - `z = 12+`: H3 `res 9` (`~174 m`) occupied cells (single-step 7x transition from `res 8`, no empty farmland halos).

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

/// Occupied-cell rollup accumulator for coarser H3 resolutions (`res 8`, `res 7`, `res 6`).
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
	pub ceiling_output: Option<PathBuf>,
	pub data_root: Option<PathBuf>,
	pub extra_address_dbs: Vec<PathBuf>,
	pub extra_street_dbs: Vec<PathBuf>,
	pub candidate_db: Option<PathBuf>,
	pub importance_db: Option<PathBuf>,
	pub ghsl_smod: Option<PathBuf>,
	pub geonames_postal: Option<PathBuf>,
	pub admin0_geojson: Option<PathBuf>,
	pub admin1_geojson: Option<PathBuf>,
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
			ceiling_output: None,
			data_root: None,
			extra_address_dbs: Vec::new(),
			extra_street_dbs: Vec::new(),
			candidate_db: None,
			importance_db: None,
			ghsl_smod: None,
			geonames_postal: None,
			admin0_geojson: None,
			admin1_geojson: None,
			fine_res: 9,
			halo_res: 7,
			rollup: vec![8, 7],
			domain_res: 6,
			max_zoom: 12,
			saturation: 25.0,
			sat_seg: 8.0,
			interp_weight: 0.65,
			optimistic_gamma: 2.0,
			postcode_ceiling: 0.25,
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
	pub admin0_polygons: usize,
	pub admin1_polygons: usize,
	pub fine_occupied_cells: usize,
	pub fine_emitted_cells: usize,
	pub postcode_cells: usize,
	pub hole_cells: usize,
	pub features: usize,
	pub tiles: u64,
	pub bytes: u64,
	pub ceiling_features: usize,
	pub ceiling_tiles: u64,
	pub ceiling_bytes: u64,
}

/// Axis-aligned bounding box in `(lon, lat)` degrees.
#[derive(Clone, Copy, Debug)]
struct BBox {
	min_lon: f64,
	min_lat: f64,
	max_lon: f64,
	max_lat: f64,
}

impl BBox {
	fn empty() -> Self {
		Self {
			min_lon: f64::INFINITY,
			min_lat: f64::INFINITY,
			max_lon: f64::NEG_INFINITY,
			max_lat: f64::NEG_INFINITY,
		}
	}

	fn include(&mut self, lon: f64, lat: f64) {
		if lon < self.min_lon {
			self.min_lon = lon;
		}
		if lon > self.max_lon {
			self.max_lon = lon;
		}
		if lat < self.min_lat {
			self.min_lat = lat;
		}
		if lat > self.max_lat {
			self.max_lat = lat;
		}
	}

	fn contains(&self, lon: f64, lat: f64) -> bool {
		lon >= self.min_lon && lon <= self.max_lon && lat >= self.min_lat && lat <= self.max_lat
	}
}

/// One polygon ring in `(lon, lat)` degrees with its precomputed bounding box for fast point-in-polygon rejection.
#[derive(Clone, Debug)]
struct DegRing {
	bbox: BBox,
	pts: Vec<[f64; 2]>,
}

/// One polygon (shell + holes) in `(lon, lat)` degrees.
#[derive(Clone, Debug)]
struct DegPolygon {
	bbox: BBox,
	shell: DegRing,
	holes: Vec<DegRing>,
}

/// One Natural Earth administrative polygon with both degree geometry (for PIP) and projected Mercator geometry (for
/// tile rendering).
#[derive(Clone, Debug)]
struct AdminPolygon {
	name: String,
	iso2: String,
	bbox: BBox,
	parts: Vec<DegPolygon>,
	geom: Geom,
}

/// Fast 1° x 1° grid index over Natural Earth polygons for parallel point-in-polygon lookup.
struct PolygonGrid {
	buckets: Vec<Vec<usize>>,
}

impl PolygonGrid {
	fn build(polys: &[AdminPolygon]) -> Self {
		let mut buckets: Vec<Vec<usize>> = vec![Vec::new(); 360 * 180];
		for (idx, poly) in polys.iter().enumerate() {
			if !poly.bbox.min_lon.is_finite() {
				continue;
			}
			let x0 = ((poly.bbox.min_lon.floor() as i32) + 180).clamp(0, 359) as usize;
			let x1 = ((poly.bbox.max_lon.floor() as i32) + 180).clamp(0, 359) as usize;
			let y0 = ((poly.bbox.min_lat.floor() as i32) + 90).clamp(0, 179) as usize;
			let y1 = ((poly.bbox.max_lat.floor() as i32) + 90).clamp(0, 179) as usize;
			for y in y0..=y1 {
				let row = y * 360;
				for x in x0..=x1 {
					buckets[row + x].push(idx);
				}
			}
		}
		Self { buckets }
	}

	fn locate(&self, polys: &[AdminPolygon], lon: f64, lat: f64) -> Option<usize> {
		let x = ((lon.floor() as i32) + 180).clamp(0, 359) as usize;
		let y = ((lat.floor() as i32) + 90).clamp(0, 179) as usize;
		let candidates = &self.buckets[y * 360 + x];
		for &idx in candidates {
			let poly = &polys[idx];
			if !poly.bbox.contains(lon, lat) {
				continue;
			}
			if point_in_admin_polygon(poly, lon, lat) {
				return Some(idx);
			}
		}
		None
	}
}

fn point_in_ring(ring: &DegRing, lon: f64, lat: f64) -> bool {
	if !ring.bbox.contains(lon, lat) || ring.pts.len() < 3 {
		return false;
	}
	let mut inside = false;
	let n = ring.pts.len();
	let mut j = n - 1;
	for i in 0..n {
		let [xi, yi] = ring.pts[i];
		let [xj, yj] = ring.pts[j];
		if ((yi > lat) != (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) {
			inside = !inside;
		}
		j = i;
	}
	inside
}

fn point_in_admin_polygon(poly: &AdminPolygon, lon: f64, lat: f64) -> bool {
	for part in &poly.parts {
		if !part.bbox.contains(lon, lat) {
			continue;
		}
		if point_in_ring(&part.shell, lon, lat) && !part.holes.iter().any(|hole| point_in_ring(hole, lon, lat)) {
			return true;
		}
	}
	false
}

/// Aggregated salience-weighted precision metrics for one administrative polygon.
#[derive(Clone, Copy, Debug, Default)]
struct AdminAccum {
	sal_weight: f64,
	sal_cov: f64,
	rooftop_weight: f64,
	street_weight: f64,
	postcode_weight: f64,
	data_cells: u64,
	data_cov: f64,
	pt: u64,
	seg: u64,
	pc: u64,
}

impl AdminAccum {
	fn merge(&mut self, other: AdminAccum) {
		self.sal_weight += other.sal_weight;
		self.sal_cov += other.sal_cov;
		self.rooftop_weight += other.rooftop_weight;
		self.street_weight += other.street_weight;
		self.postcode_weight += other.postcode_weight;
		self.data_cells += other.data_cells;
		self.data_cov += other.data_cov;
		self.pt += other.pt;
		self.seg += other.seg;
		self.pc += other.pc;
	}
}

/// Unified precision-tier coverage score `cov in [0, 1]` and tier label.
///
/// Every zoom level (`admin_0`, `admin_1`, `res 7`, `res 8`, `res 9`) uses this monotonic ladder:
/// - Rooftop (`pt > 0`): `1.0` (uniform rooftop tier with zero count-dependent fog penalty).
/// - Street / interpolation only (`pt == 0 && seg > 0`): `0.45..=interp_weight`.
/// - Postcode only (`pt == 0 && seg == 0 && has_pc`): `postcode_ceiling` (default `0.25`).
/// - Admin-only / uncovered (`pt == 0 && seg == 0 && !has_pc`): `0.0`.
fn unified_cell_coverage(
	pt: u64,
	seg: u64,
	has_pc: bool,
	_ln_sat_pt: f64,
	ln_sat_seg: f64,
	interp_weight: f64,
	postcode_ceiling: f64,
) -> (f64, &'static str) {
	if pt > 0 {
		(1.0, "rooftop")
	} else if seg > 0 {
		let street_floor = 0.45f64.min(interp_weight);
		let street_span = (interp_weight - street_floor).max(0.0);
		let density = ((1.0 + seg as f64).ln() / ln_sat_seg).min(1.0);
		(street_floor + street_span * density, "street")
	} else if has_pc {
		(postcode_ceiling.clamp(0.0, 1.0), "postcode")
	} else {
		(0.0, "admin")
	}
}

fn to_resolution(res: u8) -> io::Result<Resolution> {
	Resolution::try_from(res)
		.map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, format!("invalid H3 resolution {res}")))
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

fn parse_deg_and_world_ring(value: &JsonValue) -> Option<(DegRing, Vec<[f64; 2]>)> {
	let array = value.as_array()?;
	let mut deg_pts: Vec<[f64; 2]> = Vec::with_capacity(array.len());
	let mut world_pts: Vec<[f64; 2]> = Vec::with_capacity(array.len() + 1);
	let mut bbox = BBox::empty();
	for item in array {
		let pair = item.as_array()?;
		let lon = pair.first()?.as_f64()?;
		let lat = pair.get(1)?.as_f64()?;
		if !lon.is_finite() || !lat.is_finite() {
			continue;
		}
		bbox.include(lon, lat);
		deg_pts.push([lon, lat]);
		world_pts.push([world_x(lon), world_y(lat)]);
	}
	if deg_pts.len() < 3 {
		return None;
	}
	if let (Some(&first), Some(&last)) = (world_pts.first(), world_pts.last()) {
		if first != last {
			world_pts.push(first);
		}
	}
	Some((DegRing { bbox, pts: deg_pts }, world_pts))
}

fn parse_deg_and_world_polygon(value: &JsonValue) -> Option<(DegPolygon, Polygon)> {
	let rings = value.as_array()?;
	let (shell_deg, shell_world) = parse_deg_and_world_ring(rings.first()?)?;
	let poly_bbox = shell_deg.bbox;
	let mut holes_deg = Vec::new();
	let mut holes_world = Vec::new();
	for hole_val in rings.iter().skip(1) {
		if let Some((hd, hw)) = parse_deg_and_world_ring(hole_val) {
			holes_deg.push(hd);
			holes_world.push(hw);
		}
	}
	Some((
		DegPolygon {
			bbox: poly_bbox,
			shell: shell_deg,
			holes: holes_deg,
		},
		Polygon {
			shell: shell_world,
			holes: holes_world,
		},
	))
}

fn extract_str_prop(props: &serde_json::Map<String, JsonValue>, keys: &[&str]) -> String {
	for &key in keys {
		if let Some(val) = props.get(key).and_then(JsonValue::as_str) {
			let trimmed = val.trim();
			if !trimmed.is_empty() && trimmed != "-99" {
				return trimmed.to_owned();
			}
		}
	}
	String::new()
}

fn load_admin_polygons(path: &Path, is_admin1: bool) -> io::Result<Vec<AdminPolygon>> {
	let file = fs::File::open(path).map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
	let root: JsonValue = serde_json::from_reader(BufReader::new(file))
		.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, format!("{}: {error}", path.display())))?;
	let features = root.get("features").and_then(JsonValue::as_array).ok_or_else(|| {
		io::Error::new(
			io::ErrorKind::InvalidData,
			format!("{}: missing features", path.display()),
		)
	})?;

	let mut out = Vec::with_capacity(features.len());
	for feature in features {
		let Some(props) = feature.get("properties").and_then(JsonValue::as_object) else {
			continue;
		};
		let iso2 = if is_admin1 {
			extract_str_prop(props, &["iso_a2", "ISO_A2_EH", "ISO_A2"])
		} else {
			extract_str_prop(props, &["ISO_A2_EH", "ISO_A2", "iso_a2"])
		};
		if iso2.eq_ignore_ascii_case("AQ") {
			continue;
		}
		let name = if is_admin1 {
			let region = extract_str_prop(props, &["name", "name_en", "NAME"]);
			let admin = extract_str_prop(props, &["admin", "ADMIN"]);
			if !region.is_empty() && !admin.is_empty() && region != admin {
				format!("{region}, {admin}")
			} else if !region.is_empty() {
				region
			} else {
				admin
			}
		} else {
			extract_str_prop(props, &["NAME", "NAME_LONG", "ADMIN", "name"])
		};
		let Some(geometry) = feature.get("geometry") else {
			continue;
		};
		let Some(kind) = geometry.get("type").and_then(JsonValue::as_str) else {
			continue;
		};
		let Some(coords) = geometry.get("coordinates") else {
			continue;
		};
		let (parts, geom) = match kind {
			"Polygon" => {
				let Some((dp, wp)) = parse_deg_and_world_polygon(coords) else {
					continue;
				};
				(vec![dp], Geom::Polygon(wp))
			}
			"MultiPolygon" => {
				let Some(arr) = coords.as_array() else {
					continue;
				};
				let mut dps = Vec::with_capacity(arr.len());
				let mut wps = Vec::with_capacity(arr.len());
				for item in arr {
					if let Some((dp, wp)) = parse_deg_and_world_polygon(item) {
						dps.push(dp);
						wps.push(wp);
					}
				}
				if dps.is_empty() {
					continue;
				}
				(dps, Geom::MultiPolygon(wps))
			}
			_ => continue,
		};
		let mut bbox = BBox::empty();
		for part in &parts {
			bbox.include(part.bbox.min_lon, part.bbox.min_lat);
			bbox.include(part.bbox.max_lon, part.bbox.max_lat);
		}
		out.push(AdminPolygon {
			name,
			iso2: iso2.to_ascii_uppercase(),
			bbox,
			parts,
			geom,
		});
	}
	Ok(out)
}

struct DiscoveredSources {
	point_sources: Vec<PointSource>,
	street_sources: Vec<StreetSource>,
	candidate_db: Option<PathBuf>,
	importance_db: Option<PathBuf>,
	ghsl_smod: Option<PathBuf>,
	admin0_geojson: Option<PathBuf>,
	admin1_geojson: Option<PathBuf>,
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
	let mut ghsl_smod = opts.ghsl_smod.clone();
	let mut admin0_geojson = opts.admin0_geojson.clone();
	let mut admin1_geojson = opts.admin1_geojson.clone();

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

		// 7. Natural Earth public-domain admin_0 and admin_1 boundaries.
		let ne_dir = root.join("natural-earth").join("v5.1.2");
		if admin0_geojson.is_none() {
			let p = ne_dir.join("ne_10m_admin_0_map_units.geojson");
			if p.is_file() {
				admin0_geojson = Some(p);
			}
		}
		if admin1_geojson.is_none() {
			let p = ne_dir.join("ne_10m_admin_1_states_provinces.geojson");
			if p.is_file() {
				admin1_geojson = Some(p);
			}
		}

		// 8. EU JRC GHSL GHS_SMOD 1 km global settlement grid (CC-BY 4.0).
		if ghsl_smod.is_none() {
			let p = root
				.join("ghsl")
				.join("GHS_SMOD_E2020_GLOBE_R2023A_54009_1000_V1_0")
				.join("GHS_SMOD_E2020_GLOBE_R2023A_54009_1000_V1_0.tif");
			if p.is_file() {
				ghsl_smod = Some(p);
			}
		}
	}

	Ok(DiscoveredSources {
		point_sources,
		street_sources,
		candidate_db,
		importance_db,
		ghsl_smod,
		admin0_geojson,
		admin1_geojson,
	})
}

fn scan_point_source(src: &PointSource, res: Resolution) -> io::Result<HashMap<u64, CellCounts>> {
	let (path, sql) = match src {
		PointSource::UnifiedAddress(p) => (
			p.as_path(),
			"SELECT lat, lon FROM address WHERE lat IS NOT NULL AND lon IS NOT NULL",
		),
		PointSource::AddressPoint(p) => (
			p.as_path(),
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

fn scan_street_source(src: &StreetSource, res: Resolution) -> io::Result<HashMap<u64, CellCounts>> {
	let mut local: HashMap<u64, CellCounts> = HashMap::new();
	match src {
		StreetSource::StreetTable(path) => {
			let conn = open_ro(path)?;
			for table in ["street", "street_crossing"] {
				if !table_exists(&conn, table) {
					continue;
				}
				let sql = format!(
					"SELECT latitude, longitude FROM {table} WHERE latitude IS NOT NULL AND longitude IS NOT NULL"
				);
				let mut stmt = conn
					.prepare(&sql)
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
					if let Some(cell) = lat_lon_to_cell(lat, lon, res) {
						local.entry(u64::from(cell)).or_default().seg += 1;
					}
				}
			}
		}
		StreetSource::Interpolation(path) => {
			let conn = open_ro(path)?;
			if !table_exists(&conn, "street_segment") {
				return Ok(local);
			}
			let mut stmt = conn
				.prepare("SELECT geometry FROM street_segment WHERE geometry IS NOT NULL")
				.map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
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

fn load_halo_domain_cells(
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
	let mut direct: HashSet<u64> = HashSet::with_capacity(raw_cells.len());
	for cell in raw_cells {
		direct.insert(u64::from(cell));
	}
	Ok(direct)
}

/// Loads WOF settlement salience at both `domain_res` (`res 6`, for fast admin polygon aggregation) and `local_res`
/// (`res 7`, for local zoom `z = 8..12` uncovered/postcode-only settlements) when `GHS_SMOD` is unavailable.
fn load_salience_maps(
	importance_db: &Path,
	domain_res: Resolution,
	local_res: Resolution,
	salience_floor: f64,
) -> io::Result<crate::ghsl::SalienceMaps> {
	let conn = open_ro(importance_db)?;
	let sql = "SELECT s.latitude, s.longitude, imp.importance FROM spr s JOIN place_importance imp ON imp.id = s.id WHERE s.placetype IN ('locality','localadmin','borough','neighbourhood','macrohood','microhood') AND s.is_current = 1 AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL AND imp.importance >= ?1";
	let mut stmt = conn
		.prepare(sql)
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?;
	let mut rows = stmt
		.query([salience_floor])
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?;
	let mut domain_sal: HashMap<u64, f64> = HashMap::new();
	let mut local_sal: HashMap<u64, (f64, u8)> = HashMap::new();
	while let Some(row) = rows
		.next()
		.map_err(|error| io::Error::other(format!("{}: {error}", importance_db.display())))?
	{
		let lat: f64 = row.get(0).unwrap_or(f64::NAN);
		let lon: f64 = row.get(1).unwrap_or(f64::NAN);
		let importance: f64 = row.get(2).unwrap_or(0.0);
		let s = importance.clamp(0.0, 1.0).sqrt();
		if let Some(dcell) = lat_lon_to_cell(lat, lon, domain_res) {
			for neighbor in dcell.grid_disk::<Vec<_>>(1) {
				let key = u64::from(neighbor);
				let weight = if neighbor == dcell { s } else { s * 0.55 };
				domain_sal
					.entry(key)
					.and_modify(|prev| {
						if weight > *prev {
							*prev = weight;
						}
					})
					.or_insert(weight);
			}
		}
		if let Some(lcell) = lat_lon_to_cell(lat, lon, local_res) {
			if importance >= 0.45 {
				for neighbor in lcell.grid_disk::<Vec<_>>(1) {
					let key = u64::from(neighbor);
					let weight = if neighbor == lcell { s } else { s * 0.65 };
					local_sal
						.entry(key)
						.and_modify(|prev| {
							if weight > prev.0 {
								*prev = (weight, 0);
							}
						})
						.or_insert((weight, 0));
				}
			} else {
				let key = u64::from(lcell);
				local_sal
					.entry(key)
					.and_modify(|prev| {
						if s > prev.0 {
							*prev = (s, 0);
						}
					})
					.or_insert((s, 0));
			}
		}
	}
	Ok((domain_sal, local_sal))
}

fn hex_zooms() -> [ZoomSettings; MAX_ZOOM as usize + 1] {
	[ZoomSettings {
		buffer_pixels: 0.5,
		min_pixel_size: 0.0,
		pixel_tolerance: 0.0,
		label_grid_pixel_size: 0.0,
		label_grid_limit: 0,
	}; MAX_ZOOM as usize + 1]
}

fn admin_zooms() -> [ZoomSettings; MAX_ZOOM as usize + 1] {
	// Zero pixel tolerance quantizes shared Natural Earth edges onto the same MVT grid without inter-state slivers.
	[ZoomSettings {
		buffer_pixels: 4.0,
		min_pixel_size: 0.0,
		pixel_tolerance: 0.0,
		label_grid_pixel_size: 0.0,
		label_grid_limit: 0,
	}; MAX_ZOOM as usize + 1]
}

fn round3(v: f64) -> f64 {
	(v.clamp(0.0, 1.0) * 1000.0).round() / 1000.0
}

#[allow(clippy::too_many_arguments)]
fn make_hex_emitted(
	cell: CellIndex,
	min_zoom: u8,
	max_zoom: u8,
	fog: f64,
	gamma: f64,
	tier: &'static str,
	pt: u64,
	seg: u64,
	pc: u64,
	res: u8,
	sal: f64,
	smod: u8,
	zooms: [ZoomSettings; MAX_ZOOM as usize + 1],
) -> Emitted {
	let geometry = h3_cell_to_geom(cell);
	let source_size = geometry.area().abs().sqrt();
	let f = round3(fog);
	let f_opt = round3(fog.clamp(0.0, 1.0).powf(gamma));
	let mut attributes = vec![
		Attribute {
			key: "kind".to_owned(),
			value: Value::String("cell".to_owned()),
			min_zoom: 0,
		},
		Attribute {
			key: "tier".to_owned(),
			value: Value::String(tier.to_owned()),
			min_zoom: 0,
		},
		Attribute {
			key: "fog".to_owned(),
			value: Value::Double(f),
			min_zoom: 0,
		},
		Attribute {
			key: "fog_opt".to_owned(),
			value: Value::Double(f_opt),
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
	];
	if sal > 0.0 {
		attributes.push(Attribute {
			key: "sal".to_owned(),
			value: Value::Double(round3(sal)),
			min_zoom: 0,
		});
	}
	if smod > 0 {
		attributes.push(Attribute {
			key: "smod".to_owned(),
			value: Value::Int(i64::from(smod)),
			min_zoom: 0,
		});
	}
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
		attributes,
	}
}

fn dominant_admin_tier(acc: &AdminAccum) -> (&'static str, i64, i64, i64) {
	if acc.sal_weight > 0.0 {
		let r = acc.rooftop_weight / acc.sal_weight;
		let s = acc.street_weight / acc.sal_weight;
		let p = acc.postcode_weight / acc.sal_weight;
		let tier = if r >= 0.50 {
			"rooftop"
		} else if r + s >= 0.50 {
			"street"
		} else if r + s + p >= 0.25 {
			"postcode"
		} else {
			"admin"
		};
		return (
			tier,
			(r * 100.0).round() as i64,
			(s * 100.0).round() as i64,
			(p * 100.0).round() as i64,
		);
	}
	if acc.pt > 0 {
		("rooftop", 100, 0, 0)
	} else if acc.seg > 0 {
		("street", 0, 100, 0)
	} else if acc.pc > 0 {
		("postcode", 0, 0, 100)
	} else {
		("admin", 0, 0, 0)
	}
}

fn make_admin_emitted(
	poly: &AdminPolygon,
	acc: &AdminAccum,
	kind: &'static str,
	min_zoom: u8,
	max_zoom: u8,
	gamma: f64,
	zooms: [ZoomSettings; MAX_ZOOM as usize + 1],
) -> Option<Emitted> {
	let mean_cov = if acc.sal_weight > 0.0 {
		acc.sal_cov / acc.sal_weight
	} else if acc.data_cells > 0 {
		acc.data_cov / acc.data_cells as f64
	} else {
		// Uninhabited territory with neither WOF settlements nor address data: keep clear.
		return None;
	};
	let geometry = poly.geom.clone();
	let source_size = geometry.area().abs().sqrt();
	let fog = (1.0 - mean_cov).clamp(0.0, 1.0);
	let f = round3(fog);
	let f_opt = round3(fog.powf(gamma));
	let (tier, rooftop_pct, street_pct, postcode_pct) = dominant_admin_tier(acc);
	Some(Emitted {
		feature: Feature {
			layer: 0,
			id: 0,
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
				key: "kind".to_owned(),
				value: Value::String(kind.to_owned()),
				min_zoom: 0,
			},
			Attribute {
				key: "name".to_owned(),
				value: Value::String(poly.name.clone()),
				min_zoom: 0,
			},
			Attribute {
				key: "iso2".to_owned(),
				value: Value::String(poly.iso2.clone()),
				min_zoom: 0,
			},
			Attribute {
				key: "tier".to_owned(),
				value: Value::String(tier.to_owned()),
				min_zoom: 0,
			},
			Attribute {
				key: "fog".to_owned(),
				value: Value::Double(f),
				min_zoom: 0,
			},
			Attribute {
				key: "fog_opt".to_owned(),
				value: Value::Double(f_opt),
				min_zoom: 0,
			},
			Attribute {
				key: "pt".to_owned(),
				value: Value::Int(acc.pt as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "seg".to_owned(),
				value: Value::Int(acc.seg as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "pc".to_owned(),
				value: Value::Int(acc.pc as i64),
				min_zoom: 0,
			},
			Attribute {
				key: "rooftop_pct".to_owned(),
				value: Value::Int(rooftop_pct),
				min_zoom: 0,
			},
			Attribute {
				key: "street_pct".to_owned(),
				value: Value::Int(street_pct),
				min_zoom: 0,
			},
			Attribute {
				key: "postcode_pct".to_owned(),
				value: Value::Int(postcode_pct),
				min_zoom: 0,
			},
		],
	})
}

/// Builds the global multi-scale address-coverage PMTiles v3 archive.
pub fn build(opts: &CoverageOptions, scratch: &Path) -> io::Result<CoverageReport> {
	let fine_res = to_resolution(opts.fine_res)?;
	let res8 = to_resolution(8)?;
	let res7 = to_resolution(7)?;
	let domain_res = to_resolution(opts.domain_res)?;

	let DiscoveredSources {
		point_sources,
		street_sources,
		candidate_db,
		importance_db,
		ghsl_smod,
		admin0_geojson,
		admin1_geojson,
	} = discover_sources(opts)?;
	eprintln!(
		"coverage sources: {} rooftop DB(s), {} street/interp DB(s), candidate={}, ghsl={}, importance={}, admin0={}, admin1={}",
		point_sources.len(),
		street_sources.len(),
		candidate_db
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
		ghsl_smod
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
		importance_db
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
		admin0_geojson
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
		admin1_geojson
			.as_ref()
			.map_or("none".to_owned(), |p| p.display().to_string()),
	);

	// 1. Scan all rooftop and street databases in parallel into fine H3 cells (res 9).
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

	// 2. Load global postal-domain cells and GHSL GHS_SMOD (or fallback WOF) settlement salience maps.
	let mut pc_cells: HashSet<u64> = HashSet::new();
	let mut domain_sal: HashMap<u64, f64> = HashMap::new();
	let mut local_sal: HashMap<u64, (f64, u8)> = HashMap::new();
	let mut halo_cell_count = 0usize;
	if opts.include_postcode_holes {
		let t_sal = Instant::now();
		pc_cells = load_halo_domain_cells(candidate_db.as_deref(), opts.geonames_postal.as_deref(), domain_res)?;
		halo_cell_count = pc_cells.len();
		if let Some(ghsl_path) = ghsl_smod.as_deref() {
			let (ds, ls) = crate::ghsl::load_ghs_smod_maps(ghsl_path, domain_res, res7)?;
			domain_sal = ds;
			local_sal = ls;
		} else if let Some(imp_path) = importance_db.as_deref() {
			let (ds, ls) = load_salience_maps(imp_path, domain_res, res7, opts.salience_floor)?;
			domain_sal = ds;
			local_sal = ls;
		}
		eprintln!(
			"loaded {} halo cells, {} res-6 and {} res-7 salience cells in {:.2?}",
			halo_cell_count,
			domain_sal.len(),
			local_sal.len(),
			t_sal.elapsed()
		);
	}

	// 3. Roll up occupied fine cells into res 8, res 7, and domain res 6 (occupied-only averages, zero farmland halo).
	let t_rollup = Instant::now();
	let ln_sat_pt = (1.0 + opts.saturation).ln();
	let ln_sat_seg = (1.0 + opts.sat_seg).ln();
	let fine_vec: Vec<(u64, CellCounts)> = fine_counts.into_iter().collect();

	let mut res8_map: HashMap<u64, RollupAccum> = HashMap::new();
	let mut res7_map: HashMap<u64, RollupAccum> = HashMap::new();
	let mut domain_map: HashMap<u64, RollupAccum> = HashMap::new();
	type RollupTriple = (
		HashMap<u64, RollupAccum>,
		HashMap<u64, RollupAccum>,
		HashMap<u64, RollupAccum>,
	);
	let chunk_rollups: Vec<RollupTriple> = fine_vec
		.par_chunks(65_536)
		.map(|chunk| {
			let mut l8: HashMap<u64, RollupAccum> = HashMap::new();
			let mut l7: HashMap<u64, RollupAccum> = HashMap::new();
			let mut l6: HashMap<u64, RollupAccum> = HashMap::new();
			for &(raw, counts) in chunk {
				let cell = CellIndex::try_from(raw).expect("valid H3 cell");
				let (cov, _) = unified_cell_coverage(
					u64::from(counts.pt),
					u64::from(counts.seg),
					false,
					ln_sat_pt,
					ln_sat_seg,
					opts.interp_weight,
					opts.postcode_ceiling,
				);
				let add_entry = |map: &mut HashMap<u64, RollupAccum>, target: CellIndex| {
					let entry = map.entry(u64::from(target)).or_default();
					entry.pt += u64::from(counts.pt);
					entry.seg += u64::from(counts.seg);
					entry.cov_sum += cov;
					entry.cells += 1;
				};
				if opts.fine_res > 8 {
					if let Some(p8) = cell.parent(res8) {
						add_entry(&mut l8, p8);
					}
				}
				if opts.fine_res > 7 {
					if let Some(p7) = cell.parent(res7) {
						add_entry(&mut l7, p7);
					}
				}
				if let Some(p6) = cell.parent(domain_res) {
					add_entry(&mut l6, p6);
				}
			}
			(l8, l7, l6)
		})
		.collect();
	for (l8, l7, l6) in chunk_rollups {
		for (k, v) in l8 {
			res8_map.entry(k).or_default().add(v);
		}
		for (k, v) in l7 {
			res7_map.entry(k).or_default().add(v);
		}
		for (k, v) in l6 {
			domain_map.entry(k).or_default().add(v);
		}
	}
	eprintln!(
		"rolled up {} res-8, {} res-7, {} res-6 occupied cells in {:.2?}",
		res8_map.len(),
		res7_map.len(),
		domain_map.len(),
		t_rollup.elapsed()
	);

	// 4. Load Natural Earth admin_0 and admin_1 polygons and score them on the exact same unified res-6 scale.
	let t_admin = Instant::now();
	let admin0_polys: Vec<AdminPolygon> = match admin0_geojson.as_deref() {
		Some(path) => load_admin_polygons(path, false)?,
		None => Vec::new(),
	};
	let mut admin1_polys: Vec<AdminPolygon> = match admin1_geojson.as_deref() {
		Some(path) => load_admin_polygons(path, true)?,
		None => Vec::new(),
	};
	if !admin0_polys.is_empty() && !admin1_polys.is_empty() {
		let admin1_isos: HashSet<&str> = admin1_polys.iter().map(|p| p.iso2.as_str()).collect();
		let fallbacks: Vec<AdminPolygon> = admin0_polys
			.iter()
			.filter(|p| !p.iso2.is_empty() && !admin1_isos.contains(p.iso2.as_str()))
			.cloned()
			.collect();
		admin1_polys.extend(fallbacks);
	}
	let has_admin_layers = !admin0_polys.is_empty() && !admin1_polys.is_empty();

	let mut admin0_emitted: Vec<Emitted> = Vec::new();
	let mut admin1_emitted: Vec<Emitted> = Vec::new();
	if has_admin_layers {
		let grid0 = PolygonGrid::build(&admin0_polys);
		let grid1 = PolygonGrid::build(&admin1_polys);

		// Collect every res-6 cell that has either settlement salience or fine address/street data.
		let mut domain_keys: HashSet<u64> = HashSet::with_capacity(domain_sal.len() + domain_map.len());
		domain_keys.extend(domain_sal.keys().copied());
		domain_keys.extend(domain_map.keys().copied());
		let domain_keys_vec: Vec<u64> = domain_keys.into_iter().collect();

		let (acc0, acc1) = domain_keys_vec
			.par_chunks(8192)
			.map(|chunk| {
				let mut local0 = vec![AdminAccum::default(); admin0_polys.len()];
				let mut local1 = vec![AdminAccum::default(); admin1_polys.len()];
				for &raw in chunk {
					let Ok(cell) = CellIndex::try_from(raw) else {
						continue;
					};
					let ll = LatLng::from(cell);
					let lon = ll.lng();
					let lat = ll.lat();
					let sal = domain_sal.get(&raw).copied().unwrap_or(0.0);
					let has_pc = pc_cells.contains(&raw);
					let (cov, tier, pt, seg) = if let Some(d) = domain_map.get(&raw) {
						let mean_cov = d.cov_sum / f64::from(d.cells.max(1));
						let tier = if d.pt > 0 { "rooftop" } else { "street" };
						(mean_cov, tier, d.pt, d.seg)
					} else if has_pc {
						(opts.postcode_ceiling.clamp(0.0, 1.0), "postcode", 0, 0)
					} else {
						(0.0, "admin", 0, 0)
					};
					let apply = |acc: &mut AdminAccum| {
						if sal > 0.0 {
							acc.sal_weight += sal;
							acc.sal_cov += sal * cov;
							match tier {
								"rooftop" => acc.rooftop_weight += sal,
								"street" => acc.street_weight += sal,
								"postcode" => acc.postcode_weight += sal,
								_ => {}
							}
						}
						if pt > 0 || seg > 0 {
							acc.data_cells += 1;
							acc.data_cov += cov;
						}
						acc.pt += pt;
						acc.seg += seg;
						if has_pc {
							acc.pc += 1;
						}
					};
					if let Some(i0) = grid0.locate(&admin0_polys, lon, lat) {
						apply(&mut local0[i0]);
					}
					if let Some(i1) = grid1.locate(&admin1_polys, lon, lat) {
						apply(&mut local1[i1]);
					}
				}
				(local0, local1)
			})
			.reduce(
				|| {
					(
						vec![AdminAccum::default(); admin0_polys.len()],
						vec![AdminAccum::default(); admin1_polys.len()],
					)
				},
				|(mut a0, mut a1), (b0, b1)| {
					for (dst, src) in a0.iter_mut().zip(b0) {
						dst.merge(src);
					}
					for (dst, src) in a1.iter_mut().zip(b1) {
						dst.merge(src);
					}
					(a0, a1)
				},
			);

		let azooms = admin_zooms();
		for (poly, acc) in admin0_polys.iter().zip(acc0.iter()) {
			if let Some(em) = make_admin_emitted(
				poly,
				acc,
				"country",
				0,
				0,
				opts.optimistic_gamma,
				azooms,
			) {
				admin0_emitted.push(em);
			}
		}
		if opts.max_zoom >= 1 {
			for (poly, acc) in admin1_polys.iter().zip(acc1.iter()) {
				if let Some(em) = make_admin_emitted(
					poly,
					acc,
					"region",
					1,
					8.min(opts.max_zoom),
					opts.optimistic_gamma,
					azooms,
				) {
					admin1_emitted.push(em);
				}
			}
		}
		eprintln!(
			"scored {} country (z0) and {} region (z1-8) polygons across {} domain cells in {:.2?}",
			admin0_emitted.len(),
			admin1_emitted.len(),
			domain_keys_vec.len(),
			t_admin.elapsed()
		);
	}

	// 5. Build disjoint res-7 uncovered/postcode-only settlement cells (only where res7_map has no fine data).
	let mut hole_cells: Vec<(CellIndex, f64, &'static str, u64, f64, u8)> = Vec::new();
	for (&raw, &(sal, smod)) in &local_sal {
		if res7_map.contains_key(&raw) {
			continue;
		}
		let Ok(cell) = CellIndex::try_from(raw) else {
			continue;
		};
		let has_pc = cell
			.parent(domain_res)
			.is_some_and(|p6| pc_cells.contains(&u64::from(p6)));
		let (cov, tier) = if has_pc {
			(opts.postcode_ceiling.clamp(0.0, 1.0), "postcode")
		} else {
			(0.0, "admin")
		};
		let fog = sal * (1.0 - cov);
		if fog > 0.05 {
			hole_cells.push((cell, fog, tier, u64::from(has_pc), sal, smod));
		}
	}

	let hzooms = hex_zooms();
	let fine_emitted_count = fine_vec.len();
	let admin0_count = admin0_emitted.len();
	let admin1_count = admin1_emitted.len();
	let hole_count = hole_cells.len();

	// Zoom bands for H3 cells: single-step transitions (res 7 -> res 8 -> res 9) starting at z8 when admin polygons
	// cover z0-8, or z0 when running standalone without Natural Earth polygons.
	let res7_min_z = if has_admin_layers { 8 } else { 0 };
	let res7_max_z = 9.min(opts.max_zoom);
	let res8_min_z = 10;
	let res8_max_z = 11.min(opts.max_zoom);
	let res9_min_z = opts.max_zoom.min(12);

	let res7_entries: Vec<(u64, RollupAccum)> = res7_map.into_iter().collect();
	let res8_entries: Vec<(u64, RollupAccum)> = res8_map.into_iter().collect();

	let common_fields = serde_json::json!({
		"fog": "Number",
		"fog_opt": "Number",
		"iso2": "String",
		"kind": "String",
		"name": "String",
		"pc": "Number",
		"postcode_pct": "Number",
		"pt": "Number",
		"res": "Number",
		"rooftop_pct": "Number",
		"sal": "Number",
		"seg": "Number",
		"smod": "Number",
		"street_pct": "Number",
		"tier": "String",
	});

	if let Some(ceiling_out) = &opts.ceiling_output {
		let ceiling_max_zoom = 9.min(opts.max_zoom);
		let ceiling_metadata = serde_json::json!({
			"name": "Mailwoman address coverage ceiling",
			"description": "Mailwoman permissive retrieval precision ceiling (admin boundaries z0-8, GHSL GHS_SMOD settlement cells z8-9)",
			"attribution": "© Sister Software · Natural Earth v5.1.2 / EU JRC GHSL GHS_SMOD R2023A / National address & road registers / Who's On First / GeoNames",
			"format": "pbf",
			"version": "3",
			"vector_layers": [{
				"id": "coverage_ceiling",
				"description": "",
				"minzoom": 0,
				"maxzoom": ceiling_max_zoom,
				"fields": common_fields,
			}]
		})
		.to_string();

		let ceiling_scratch = scratch.join("ceiling");
		fs::create_dir_all(&ceiling_scratch)?;
		let ceiling_counter = Mutex::new(0usize);
		let ceiling_report = build_from_emitted(
			|emit| {
				if !admin0_emitted.is_empty() {
					*ceiling_counter.lock().unwrap() += admin0_emitted.len();
					emit(&admin0_emitted);
				}
				if !admin1_emitted.is_empty() {
					*ceiling_counter.lock().unwrap() += admin1_emitted.len();
					admin1_emitted.par_chunks(256).for_each(|chunk| {
						emit(chunk);
					});
				}
				if res7_min_z <= ceiling_max_zoom && !hole_cells.is_empty() {
					*ceiling_counter.lock().unwrap() += hole_cells.len();
					hole_cells.par_chunks(2048).for_each(|chunk| {
						let batch: Vec<Emitted> = chunk
							.iter()
							.map(|&(cell, fog, tier, pc, sal, smod)| {
								make_hex_emitted(
									cell,
									res7_min_z,
									ceiling_max_zoom,
									fog,
									opts.optimistic_gamma,
									tier,
									0,
									0,
									pc,
									7,
									sal,
									smod,
									hzooms,
								)
							})
							.collect();
						emit(&batch);
					});
				}
				Ok(())
			},
			opts.bounds,
			ceiling_out,
			&ceiling_scratch,
			&["coverage_ceiling"],
			ceiling_max_zoom,
			&ceiling_metadata,
			PipelineOptions::default(),
		)?;

		let fine_metadata = serde_json::json!({
			"name": "Mailwoman address coverage fine cells",
			"description": "Mailwoman permissive rooftop and street H3 cells (res 7 z8-9, res 8 z10-11, res 9 z12)",
			"attribution": "© Sister Software · National address & road registers / TIGER / BAN / OS Open Roads",
			"format": "pbf",
			"version": "3",
			"vector_layers": [{
				"id": "coverage_fine",
				"description": "",
				"minzoom": res7_min_z,
				"maxzoom": opts.max_zoom,
				"fields": common_fields,
			}]
		})
		.to_string();

		let fine_scratch = scratch.join("fine");
		fs::create_dir_all(&fine_scratch)?;
		let fine_counter = Mutex::new(0usize);
		let fine_report = build_from_emitted(
			|emit| {
				if res7_min_z <= res7_max_z && !res7_entries.is_empty() {
					*fine_counter.lock().unwrap() += res7_entries.len();
					res7_entries.par_chunks(2048).for_each(|chunk| {
						let batch: Vec<Emitted> = chunk
							.iter()
							.map(|&(raw, acc)| {
								let cell = CellIndex::try_from(raw).expect("valid H3 cell");
								let mean_cov = acc.cov_sum / f64::from(acc.cells.max(1));
								let tier = if acc.pt > 0 { "rooftop" } else { "street" };
								let (sal, smod) = local_sal.get(&raw).copied().unwrap_or((0.0, 0));
								make_hex_emitted(
									cell,
									res7_min_z,
									res7_max_z,
									1.0 - mean_cov,
									opts.optimistic_gamma,
									tier,
									acc.pt,
									acc.seg,
									0,
									7,
									sal,
									smod,
									hzooms,
								)
							})
							.collect();
						emit(&batch);
					});
				}
				if res8_min_z <= res8_max_z && !res8_entries.is_empty() {
					*fine_counter.lock().unwrap() += res8_entries.len();
					res8_entries.par_chunks(2048).for_each(|chunk| {
						let batch: Vec<Emitted> = chunk
							.iter()
							.map(|&(raw, acc)| {
								let cell = CellIndex::try_from(raw).expect("valid H3 cell");
								let mean_cov = acc.cov_sum / f64::from(acc.cells.max(1));
								let tier = if acc.pt > 0 { "rooftop" } else { "street" };
								make_hex_emitted(
									cell,
									res8_min_z,
									res8_max_z,
									1.0 - mean_cov,
									opts.optimistic_gamma,
									tier,
									acc.pt,
									acc.seg,
									0,
									8,
									0.0,
									0,
									hzooms,
								)
							})
							.collect();
						emit(&batch);
					});
				}
				if !fine_vec.is_empty() {
					*fine_counter.lock().unwrap() += fine_vec.len();
					fine_vec.par_chunks(4096).for_each(|chunk| {
						let batch: Vec<Emitted> = chunk
							.iter()
							.map(|&(raw, counts)| {
								let cell = CellIndex::try_from(raw).expect("valid H3 cell");
								let (cov, tier) = unified_cell_coverage(
									u64::from(counts.pt),
									u64::from(counts.seg),
									false,
									ln_sat_pt,
									ln_sat_seg,
									opts.interp_weight,
									opts.postcode_ceiling,
								);
								make_hex_emitted(
									cell,
									res9_min_z,
									opts.max_zoom,
									1.0 - cov,
									opts.optimistic_gamma,
									tier,
									u64::from(counts.pt),
									u64::from(counts.seg),
									0,
									opts.fine_res,
									0.0,
									0,
									hzooms,
								)
							})
							.collect();
						emit(&batch);
					});
				}
				Ok(())
			},
			opts.bounds,
			&opts.output,
			&fine_scratch,
			&["coverage_fine"],
			opts.max_zoom,
			&fine_metadata,
			PipelineOptions::default(),
		)?;

		let bytes = fs::metadata(&opts.output)?.len();
		let ceiling_bytes = fs::metadata(ceiling_out)?.len();
		return Ok(CoverageReport {
			point_dbs: point_sources.len(),
			street_dbs: street_sources.len(),
			admin0_polygons: admin0_count,
			admin1_polygons: admin1_count,
			fine_occupied_cells: fine_emitted_count,
			fine_emitted_cells: fine_emitted_count,
			postcode_cells: halo_cell_count,
			hole_cells: hole_count,
			features: fine_counter.into_inner().unwrap(),
			tiles: fine_report.tiles,
			bytes,
			ceiling_features: ceiling_counter.into_inner().unwrap(),
			ceiling_tiles: ceiling_report.tiles,
			ceiling_bytes,
		});
	}

	let metadata = serde_json::json!({
		"name": "Mailwoman address coverage",
		"description": "Mailwoman global multi-scale address coverage (admin boundaries z0-8, H3 hexes z8-12)",
		"attribution": "© Sister Software · Natural Earth v5.1.2 / EU JRC GHSL GHS_SMOD R2023A / National address & road registers / Who's On First / GeoNames / Overture",
		"format": "pbf",
		"version": "3",
		"vector_layers": [{
			"id": "coverage",
			"description": "",
			"minzoom": 0,
			"maxzoom": opts.max_zoom,
			"fields": common_fields,
		}]
	})
	.to_string();

	let total_features_counter = Mutex::new(0usize);
	let report = build_from_emitted(
		|emit| {
			if !admin0_emitted.is_empty() {
				*total_features_counter.lock().unwrap() += admin0_emitted.len();
				emit(&admin0_emitted);
			}
			if !admin1_emitted.is_empty() {
				*total_features_counter.lock().unwrap() += admin1_emitted.len();
				admin1_emitted.par_chunks(256).for_each(|chunk| {
					emit(chunk);
				});
			}

			if res7_min_z <= res7_max_z && !res7_entries.is_empty() {
				*total_features_counter.lock().unwrap() += res7_entries.len();
				res7_entries.par_chunks(2048).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(raw, acc)| {
							let cell = CellIndex::try_from(raw).expect("valid H3 cell");
							let mean_cov = acc.cov_sum / f64::from(acc.cells.max(1));
							let tier = if acc.pt > 0 { "rooftop" } else { "street" };
							let (sal, smod) = local_sal.get(&raw).copied().unwrap_or((0.0, 0));
							make_hex_emitted(
								cell,
								res7_min_z,
								res7_max_z,
								1.0 - mean_cov,
								opts.optimistic_gamma,
								tier,
								acc.pt,
								acc.seg,
								0,
								7,
								sal,
								smod,
								hzooms,
							)
						})
						.collect();
					emit(&batch);
				});
			}

			if res7_min_z <= opts.max_zoom && !hole_cells.is_empty() {
				*total_features_counter.lock().unwrap() += hole_cells.len();
				hole_cells.par_chunks(2048).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(cell, fog, tier, pc, sal, smod)| {
							make_hex_emitted(
								cell,
								res7_min_z,
								opts.max_zoom,
								fog,
								opts.optimistic_gamma,
								tier,
								0,
								0,
								pc,
								7,
								sal,
								smod,
								hzooms,
							)
						})
						.collect();
					emit(&batch);
				});
			}

			if res8_min_z <= res8_max_z && !res8_entries.is_empty() {
				*total_features_counter.lock().unwrap() += res8_entries.len();
				res8_entries.par_chunks(2048).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(raw, acc)| {
							let cell = CellIndex::try_from(raw).expect("valid H3 cell");
							let mean_cov = acc.cov_sum / f64::from(acc.cells.max(1));
							let tier = if acc.pt > 0 { "rooftop" } else { "street" };
							make_hex_emitted(
								cell,
								res8_min_z,
								res8_max_z,
								1.0 - mean_cov,
								opts.optimistic_gamma,
								tier,
								acc.pt,
								acc.seg,
								0,
								8,
								0.0,
								0,
								hzooms,
							)
						})
						.collect();
					emit(&batch);
				});
			}

			if !fine_vec.is_empty() {
				*total_features_counter.lock().unwrap() += fine_vec.len();
				fine_vec.par_chunks(4096).for_each(|chunk| {
					let batch: Vec<Emitted> = chunk
						.iter()
						.map(|&(raw, counts)| {
							let cell = CellIndex::try_from(raw).expect("valid H3 cell");
							let (cov, tier) = unified_cell_coverage(
								u64::from(counts.pt),
								u64::from(counts.seg),
								false,
								ln_sat_pt,
								ln_sat_seg,
								opts.interp_weight,
								opts.postcode_ceiling,
							);
							make_hex_emitted(
								cell,
								res9_min_z,
								opts.max_zoom,
								1.0 - cov,
								opts.optimistic_gamma,
								tier,
								u64::from(counts.pt),
								u64::from(counts.seg),
								0,
								opts.fine_res,
								0.0,
								0,
								hzooms,
							)
						})
						.collect();
					emit(&batch);
				});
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
	let features = total_features_counter.into_inner().unwrap();
	Ok(CoverageReport {
		point_dbs: point_sources.len(),
		street_dbs: street_sources.len(),
		admin0_polygons: admin0_count,
		admin1_polygons: admin1_count,
		fine_occupied_cells: fine_emitted_count,
		fine_emitted_cells: fine_emitted_count,
		postcode_cells: halo_cell_count,
		hole_cells: hole_count,
		features,
		tiles: report.tiles,
		bytes,
		ceiling_features: 0,
		ceiling_tiles: 0,
		ceiling_bytes: 0,
	})
}

/// CLI entry point for `hrt coverage <output.pmtiles> [options...]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.is_empty() {
		eprintln!(
			"usage: hrt coverage <output.pmtiles> [ceiling-out=<path>] [data-root=<dir>] [address-db=<path>] [street-db=<path>] [candidate=<path>] [ghsl=<path>] [importance=<path>] [geonames-postal=<path>] [admin0=<path>] [admin1=<path>] [fine-res=9] [halo-res=7] [rollup=8,7] [domain-res=6] [max-zoom=12] [saturation=25] [sat-seg=8] [interp-weight=0.65] [optimistic-gamma=2] [postcode-ceiling=0.25] [salience-floor=0.15] [no-streets] [no-interp] [no-postcode] [bounds=<w,s,e,n>]"
		);
		return ExitCode::from(2);
	}
	let mut opts = CoverageOptions {
		output: PathBuf::from(&args[0]),
		..CoverageOptions::default()
	};
	for arg in &args[1..] {
		if let Some(v) = arg.strip_prefix("ceiling-out=") {
			opts.ceiling_output = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("data-root=") {
			opts.data_root = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("address-db=") {
			opts.extra_address_dbs.push(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("street-db=") {
			opts.extra_street_dbs.push(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("candidate=") {
			opts.candidate_db = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("ghsl=") {
			opts.ghsl_smod = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("importance=") {
			opts.importance_db = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("geonames-postal=") {
			opts.geonames_postal = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("admin0=") {
			opts.admin0_geojson = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("admin1=") {
			opts.admin1_geojson = Some(PathBuf::from(v));
		} else if let Some(v) = arg.strip_prefix("fine-res=") {
			opts.fine_res = v.parse().unwrap_or(opts.fine_res);
		} else if let Some(v) = arg.strip_prefix("halo-res=") {
			opts.halo_res = v.parse().unwrap_or(opts.halo_res);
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
		} else if let Some(v) = arg.strip_prefix("rollup=") {
			opts.rollup = v.split(',').filter_map(|s| s.trim().parse().ok()).collect();
		} else if arg == "no-streets" {
			opts.include_streets = false;
		} else if arg == "no-interp" {
			opts.include_interp = false;
		} else if arg == "no-postcode" {
			opts.include_postcode_holes = false;
		} else if let Some(v) = arg.strip_prefix("bounds=") {
			let parts: Vec<f64> = v.split(',').filter_map(|s| s.trim().parse().ok()).collect();
			if parts.len() == 4 {
				opts.bounds = Some([parts[0], parts[1], parts[2], parts[3]]);
			}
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
				"ceiling_out": opts.ceiling_output.as_ref().map(|p| p.display().to_string()),
				"point_dbs": report.point_dbs,
				"street_dbs": report.street_dbs,
				"admin0_polygons": report.admin0_polygons,
				"admin1_polygons": report.admin1_polygons,
				"fine_occupied_cells": report.fine_occupied_cells,
				"fine_emitted_cells": report.fine_emitted_cells,
				"postcode_cells": report.postcode_cells,
				"hole_cells": report.hole_cells,
				"features": report.features,
				"tiles": report.tiles,
				"bytes": report.bytes,
				"ceiling_features": report.ceiling_features,
				"ceiling_tiles": report.ceiling_tiles,
				"ceiling_bytes": report.ceiling_bytes,
			});
			println!("{summary}");
			if let Some(ceiling_out) = &opts.ceiling_output {
				eprintln!(
					"built {} ({} features, {} tiles, {} bytes) and {} ({} features, {} tiles, {} bytes) in {:.2?}",
					ceiling_out.display(),
					report.ceiling_features,
					report.ceiling_tiles,
					report.ceiling_bytes,
					opts.output.display(),
					report.features,
					report.tiles,
					report.bytes,
					started.elapsed()
				);
			} else {
				eprintln!(
					"built {} ({} features, {} tiles, {} bytes) in {:.2?}",
					opts.output.display(),
					report.features,
					report.tiles,
					report.bytes,
					started.elapsed()
				);
			}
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
					assert!(
						span < 0.2,
						"antimeridian split polygon should not span the globe: {span}"
					);
				}
			}
			other => panic!("expected split MultiPolygon at antimeridian, got {other:?}"),
		}
	}

	#[test]
	fn unified_coverage_ladder_is_strictly_monotonic() {
		let ln_pt = (1.0 + 25.0f64).ln();
		let ln_seg = (1.0 + 8.0f64).ln();
		let (admin_cov, admin_tier) = unified_cell_coverage(0, 0, false, ln_pt, ln_seg, 0.65, 0.25);
		let (pc_cov, pc_tier) = unified_cell_coverage(0, 0, true, ln_pt, ln_seg, 0.65, 0.25);
		let (seg_cov, seg_tier) = unified_cell_coverage(0, 4, true, ln_pt, ln_seg, 0.65, 0.25);
		let (pt_cov, pt_tier) = unified_cell_coverage(5, 0, true, ln_pt, ln_seg, 0.65, 0.25);
		assert_eq!(admin_tier, "admin");
		assert_eq!(pc_tier, "postcode");
		assert_eq!(seg_tier, "street");
		assert_eq!(pt_tier, "rooftop");
		assert!(admin_cov < pc_cov);
		assert!(pc_cov < seg_cov);
		assert!(seg_cov < pt_cov);
	}

	#[test]
	fn builds_coverage_pmtiles_with_admin_boundaries_and_local_hexes() {
		let dir = tempfile::tempdir().unwrap();
		let ap_path = dir.path().join("address-points-pl.db");
		let st_path = dir.path().join("streets-gb.db");
		let cand_path = dir.path().join("candidate.db");
		let imp_path = dir.path().join("importance.db");
		let admin0_path = dir.path().join("admin0.geojson");
		let admin1_path = dir.path().join("admin1.geojson");
		let out_path = dir.path().join("coverage.pmtiles");

		{
			let conn = Connection::open(&ap_path).unwrap();
			conn.execute_batch(
				"CREATE TABLE address_point (lat REAL, lon REAL);
				 INSERT INTO address_point VALUES (52.23, 21.01), (52.2301, 21.0101), (52.2302, 21.0102);",
			)
			.unwrap();
		}
		{
			let conn = Connection::open(&st_path).unwrap();
			conn.execute_batch(
				"CREATE TABLE street (latitude REAL, longitude REAL);
				 INSERT INTO street VALUES (51.50, -0.12), (51.501, -0.121);",
			)
			.unwrap();
		}
		{
			let conn = Connection::open(&cand_path).unwrap();
			conn.execute_batch(
				"CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT);
				 CREATE TABLE candidate (placetype_id INTEGER, is_primary INTEGER, latitude REAL, longitude REAL);
				 INSERT INTO placetype_codes VALUES (1, 'postalcode');
				 INSERT INTO candidate VALUES (1, 1, 52.52, 13.40);",
			)
			.unwrap();
		}
		{
			let conn = Connection::open(&imp_path).unwrap();
			conn.execute_batch(
				"CREATE TABLE spr (id INTEGER PRIMARY KEY, placetype TEXT, is_current INTEGER, latitude REAL, longitude REAL);
				 CREATE TABLE place_importance (id INTEGER PRIMARY KEY, importance REAL);
				 INSERT INTO spr VALUES (1, 'locality', 1, 52.23, 21.01), (2, 'locality', 1, 52.52, 13.40), (3, 'locality', 1, 51.50, -0.12);
				 INSERT INTO place_importance VALUES (1, 0.8), (2, 0.9), (3, 0.9);",
			)
			.unwrap();
		}
		let poly_geojson = |name: &str, iso: &str, w: f64, s: f64, e: f64, n: f64| {
			serde_json::json!({
				"type": "Feature",
				"properties": { "NAME": name, "name": name, "admin": name, "ISO_A2_EH": iso, "iso_a2": iso },
				"geometry": {
					"type": "Polygon",
					"coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]
				}
			})
		};
		let fc = serde_json::json!({
			"type": "FeatureCollection",
			"features": [
				poly_geojson("Poland", "PL", 19.0, 51.0, 23.0, 54.0),
				poly_geojson("Germany", "DE", 11.0, 51.0, 15.0, 54.0),
				poly_geojson("United Kingdom", "GB", -2.0, 50.0, 2.0, 53.0)
			]
		});
		fs::write(&admin0_path, fc.to_string()).unwrap();
		fs::write(&admin1_path, fc.to_string()).unwrap();

		let opts = CoverageOptions {
			output: out_path.clone(),
			extra_address_dbs: vec![ap_path],
			extra_street_dbs: vec![st_path],
			candidate_db: Some(cand_path),
			importance_db: Some(imp_path),
			admin0_geojson: Some(admin0_path),
			admin1_geojson: Some(admin1_path),
			max_zoom: 10,
			..CoverageOptions::default()
		};
		let report = build(&opts, dir.path()).unwrap();
		assert_eq!(report.point_dbs, 1);
		assert_eq!(report.street_dbs, 1);
		assert_eq!(report.admin0_polygons, 3);
		assert_eq!(report.admin1_polygons, 3);
		assert!(report.fine_occupied_cells >= 2);
		assert!(report.hole_cells >= 1);
		assert!(report.tiles > 0);

		let reader = Reader::open(&out_path).unwrap();
		let meta = String::from_utf8(reader.metadata().unwrap()).unwrap();
		assert!(meta.contains("\"id\":\"coverage\""));
		assert!(meta.contains("\"tier\":\"String\""));
		assert!(meta.contains("\"kind\":\"String\""));
		assert!(meta.contains("\"sal\":\"Number\""));
		assert!(meta.contains("\"smod\":\"Number\""));

		// Verify split v8 ceiling + fine archives.
		let ceiling_path = dir.path().join("coverage-ceiling-v9.pmtiles");
		let fine_path = dir.path().join("coverage-fine-v8.pmtiles");
		let split_opts = CoverageOptions {
			output: fine_path.clone(),
			ceiling_output: Some(ceiling_path.clone()),
			..opts
		};
		let split_report = build(&split_opts, dir.path()).unwrap();
		assert!(split_report.ceiling_features > 0);
		assert!(split_report.ceiling_tiles > 0);
		assert!(split_report.ceiling_bytes > 0);
		assert!(split_report.features > 0);
		assert!(split_report.tiles > 0);

		let ceiling_meta = String::from_utf8(Reader::open(&ceiling_path).unwrap().metadata().unwrap()).unwrap();
		assert!(ceiling_meta.contains("\"id\":\"coverage_ceiling\""));
		assert!(ceiling_meta.contains("\"maxzoom\":9"));
		let fine_meta = String::from_utf8(Reader::open(&fine_path).unwrap().metadata().unwrap()).unwrap();
		assert!(fine_meta.contains("\"id\":\"coverage_fine\""));
	}
}
