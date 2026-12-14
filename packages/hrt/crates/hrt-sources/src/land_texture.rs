// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Unified `z0–z11` albedo-only biome raster synthesis (`land-texture.v1`).
//!
//! Composites four public global layers in perceptual OKLab space without directional lighting:
//! 1. **ESA WorldCover 10 m** (fractional area histogram per `z11` pixel across a 5×5 subpixel grid)
//! 2. **Canopy height** (Meta/WRI 1 m CHM or ETH 10 m CHM) modulating forest chroma and richness
//! 3. **NASA Blue Marble Next Generation** (low-frequency `z8` chromaticity prior, strictly lightness-clamped)
//! 4. **Copernicus DEM GLO-30** (isotropic terrain slope shifting steep ridges `> 26°` toward high-key rock hue)
//!
//! Valid land colors are dilated 12 pixels outward over water so WebP macroblocks produce zero dark ringing halos
//! beneath vector `ocean-fill` and inland `water` polygons. Pure-ocean tiles are omitted.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use rayon::prelude::*;
use zune_jpeg::JpegDecoder;

use crate::color::{
	hex_to_oklab, linear_rgb_to_oklab, linear_to_srgb_u8, oklab_to_linear_rgb, oklab_to_srgb, srgb_u8_to_linear, Oklab,
};
use crate::geotiff::{
	for_each_strip_band, lon_lat_to_3857, parse_header, read_f32_window, read_window, Crs, FloatRasterWindow,
	RasterWindow,
};
use crate::http_cache::fetch_optional_to_cache;

/// Standard raster tile dimension in pixels (`256×256`).
pub const TILE_SIZE: usize = 256;

/// Coastal dilation halo around each `z11` tile in pixels.
const COASTAL_DILATION_PX: usize = 12;

/// Neutral ground fallback matching `GuideMapPalette.ground` (`#efede8`).
const GROUND_RGB: [u8; 3] = [0xef, 0xed, 0xe8];

/// NASA GIBS WMTS base URL for Blue Marble Next Generation in Web Mercator (`z0..z8`).
const GIBS_BMNG_Z8_BASE: &str =
	"https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/8";

/// ESA WorldCover 10 m v200 public S3 prefix.
const WORLDCOVER_S3_BASE: &str = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map";

/// Copernicus DEM GLO-30 public S3 prefix.
const COPERNICUS_DEM_S3_BASE: &str = "https://copernicus-dem-30m.s3.amazonaws.com";

/// Configuration for building a `land-texture.v1` biome raster pyramid.
#[derive(Clone, Debug)]
pub struct LandTextureConfig {
	/// Geographic extent `[west, south, east, north]` in WGS84 degrees.
	pub bounds: [f64; 4],
	/// Minimum zoom to emit (normally `0`).
	pub min_zoom: u8,
	/// Maximum native synthesis zoom (normally `11`).
	pub max_zoom: u8,
	/// Optional directory holding pre-downloaded ESA WorldCover 10 m GeoTIFFs.
	pub worldcover_dir: Option<PathBuf>,
	/// Optional directory holding canopy-height GeoTIFFs (Meta 1 m CHM or ETH 10 m CHM).
	pub canopy_dir: Option<PathBuf>,
	/// Local disk cache for NASA Blue Marble NG tiles, Copernicus GLO-30 DEM tiles, and missing WorldCover tiles.
	pub cache_dir: PathBuf,
}

/// One rendered `256×256` RGB raster tile in the pyramid.
#[derive(Clone, Debug)]
pub struct RenderedTile {
	pub z: u8,
	pub x: u32,
	pub y: u32,
	/// Row-major `256 * 256 * 3` sRGB bytes.
	pub rgb: Vec<u8>,
	/// Per-pixel land mask (`256 * 256`), true when at least one land subpixel contributed.
	pub land_mask: Vec<bool>,
}

/// Summary statistics returned alongside the rendered tile pyramid.
#[derive(Clone, Debug)]
pub struct LandTextureStats {
	pub total_z_max_candidates: usize,
	pub emitted_z_max_tiles: usize,
	pub skipped_ocean_tiles: usize,
	pub total_emitted_tiles: usize,
	pub min_oklab_l: f32,
	pub max_oklab_l: f32,
}

/// Converts WGS84 `(lon, lat)` to fractional Web Mercator tile coordinates at zoom `z`.
pub fn lon_lat_to_tile_f64(lon: f64, lat: f64, z: u8) -> (f64, f64) {
	let n = f64::from(1u32 << z);
	let x = (lon + 180.0) / 360.0 * n;
	let lat_clamped = lat.clamp(-85.051_128_779_806_59, 85.051_128_779_806_59);
	let rad = lat_clamped.to_radians();
	let y = (1.0 - (rad.tan() + 1.0 / rad.cos()).ln() / std::f64::consts::PI) * 0.5 * n;
	(x, y)
}

/// Converts fractional Web Mercator tile coordinates `(fx, fy)` at zoom `z` to WGS84 `(lon, lat)`.
#[inline]
pub fn tile_f64_to_lon_lat(fx: f64, fy: f64, z: u8) -> (f64, f64) {
	let n = f64::from(1u32 << z);
	let lon = fx / n * 360.0 - 180.0;
	let lat = (std::f64::consts::PI * (1.0 - 2.0 * fy / n)).sinh().atan().to_degrees();
	(lon, lat)
}

/// Returns inclusive `(tx0, ty0, tx1, ty1)` Web Mercator tile range intersecting `bounds` at zoom `z`.
pub fn bounds_to_tile_range(bounds: [f64; 4], z: u8) -> (u32, u32, u32, u32) {
	let max_idx = (1u32 << z) - 1;
	let (x0, y0) = lon_lat_to_tile_f64(bounds[0], bounds[3], z);
	let (x1, y1) = lon_lat_to_tile_f64(bounds[2], bounds[1], z);
	let tx0 = (x0.floor() as i64).clamp(0, i64::from(max_idx)) as u32;
	let ty0 = (y0.floor() as i64).clamp(0, i64::from(max_idx)) as u32;
	let tx1 = ((x1 - 1e-9).floor() as i64).clamp(i64::from(tx0), i64::from(max_idx)) as u32;
	let ty1 = ((y1 - 1e-9).floor() as i64).clamp(i64::from(ty0), i64::from(max_idx)) as u32;
	(tx0, ty0, tx1, ty1)
}

fn bounds_intersect(a: [f64; 4], b: [f64; 4]) -> bool {
	a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
}

fn expand_bounds(bounds: [f64; 4], pad_deg: f64) -> [f64; 4] {
	[
		(bounds[0] - pad_deg).max(-180.0),
		(bounds[1] - pad_deg).max(-85.051_128_78),
		(bounds[2] + pad_deg).min(180.0),
		(bounds[3] + pad_deg).min(85.051_128_78),
	]
}

// ---------------------------------------------------------------------------
// WorldCover 10 m mosaic
// ---------------------------------------------------------------------------

struct WorldCoverMosaic {
	windows: Vec<RasterWindow>,
}

impl WorldCoverMosaic {
	fn load(bounds: [f64; 4], local_dir: Option<&Path>, cache_dir: &Path) -> io::Result<Self> {
		let padded = expand_bounds(bounds, 0.08);
		let lat_start = ((padded[1].floor() as i32).div_euclid(3) * 3).clamp(-90, 87);
		let lat_end = ((padded[3].floor() as i32).div_euclid(3) * 3).clamp(-90, 87);
		let lon_start = ((padded[0].floor() as i32).div_euclid(3) * 3).clamp(-180, 177);
		let lon_end = ((padded[2].floor() as i32).div_euclid(3) * 3).clamp(-180, 177);

		let wc_cache = cache_dir.join("worldcover");
		let mut coords = Vec::new();
		let mut lat = lat_start;
		while lat <= lat_end {
			let mut lon = lon_start;
			while lon <= lon_end {
				coords.push((lat, lon));
				lon += 3;
			}
			lat += 3;
		}

		let loaded: Vec<Option<RasterWindow>> = coords
			.into_par_iter()
			.map(|(lat, lon)| -> io::Result<Option<RasterWindow>> {
				let ns = if lat >= 0 { 'N' } else { 'S' };
				let ew = if lon >= 0 { 'E' } else { 'W' };
				let name = format!(
					"ESA_WorldCover_10m_2021_v200_{ns}{:02}{ew}{:03}_Map.tif",
					lat.abs(),
					lon.abs()
				);
				let existing = local_dir
					.map(|dir| dir.join(&name))
					.filter(|p| p.is_file())
					.or_else(|| {
						let cached = wc_cache.join(&name);
						cached.is_file().then_some(cached)
					});

				let tile_path = match existing {
					Some(path) => Some(path),
					None => {
						let url = format!("{WORLDCOVER_S3_BASE}/{name}");
						fetch_optional_to_cache(&url, &wc_cache.join(&name))?
					}
				};

				if let Some(path) = tile_path {
					let win = read_window(&path, Some(padded))?;
					if win.width > 0 && win.height > 0 {
						return Ok(Some(win));
					}
				}
				Ok(None)
			})
			.collect::<io::Result<Vec<_>>>()?;

		let windows = loaded.into_iter().flatten().collect();
		Ok(WorldCoverMosaic { windows })
	}

	#[inline]
	fn sample(&self, lon: f64, lat: f64) -> u8 {
		for win in &self.windows {
			let gx = (lon - win.origin_x) / win.scale_x - f64::from(win.x0);
			let gy = (win.origin_y - lat) / win.scale_y - f64::from(win.y0);
			if gx >= 0.0 && gy >= 0.0 && gx < win.width as f64 && gy < win.height as f64 {
				return win.get(gx as usize, gy as usize);
			}
		}
		0
	}
}

// ---------------------------------------------------------------------------
// Copernicus DEM GLO-30 mosaic
// ---------------------------------------------------------------------------

struct DemMosaic {
	windows: Vec<FloatRasterWindow>,
}

impl DemMosaic {
	fn load(bounds: [f64; 4], cache_dir: &Path) -> io::Result<Self> {
		let padded = expand_bounds(bounds, 0.08);
		let lat_start = (padded[1].floor() as i32).clamp(-90, 89);
		let lat_end = (padded[3].floor() as i32).clamp(-90, 89);
		let lon_start = (padded[0].floor() as i32).clamp(-180, 179);
		let lon_end = (padded[2].floor() as i32).clamp(-180, 179);

		let dem_cache = cache_dir.join("dem");
		let mut coords = Vec::new();
		for lat in lat_start..=lat_end {
			for lon in lon_start..=lon_end {
				coords.push((lat, lon));
			}
		}

		let loaded: Vec<Option<FloatRasterWindow>> = coords
			.into_par_iter()
			.map(|(lat, lon)| -> io::Result<Option<FloatRasterWindow>> {
				let ns = if lat >= 0 { 'N' } else { 'S' };
				let ew = if lon >= 0 { 'E' } else { 'W' };
				let stem = format!(
					"Copernicus_DSM_COG_10_{ns}{:02}_00_{ew}{:03}_00_DEM",
					lat.abs(),
					lon.abs()
				);
				let url = format!("{COPERNICUS_DEM_S3_BASE}/{stem}/{stem}.tif");
				let dest = dem_cache.join(format!("{stem}.tif"));
				if let Some(path) = fetch_optional_to_cache(&url, &dest)? {
					let win = read_f32_window(&path, Some(padded))?;
					if win.width > 0 && win.height > 0 {
						return Ok(Some(win));
					}
				}
				Ok(None)
			})
			.collect::<io::Result<Vec<_>>>()?;

		let windows = loaded.into_iter().flatten().collect();
		Ok(DemMosaic { windows })
	}

	#[inline]
	fn sample_elevation(&self, lon: f64, lat: f64) -> Option<f32> {
		for win in &self.windows {
			if let Some(elev) = win.sample_lon_lat(lon, lat) {
				return Some(elev);
			}
		}
		None
	}

	/// Computes isotropic terrain slope in degrees and elevation in meters at `(lon, lat)` using a ~35 m central stencil.
	fn sample_slope_and_elevation(&self, lon: f64, lat: f64) -> (f32, f32) {
		let Some(center) = self.sample_elevation(lon, lat) else {
			return (0.0, 0.0);
		};
		let cos_lat = lat.to_radians().cos().max(0.05);
		let step_m = 35.0;
		let d_lat = step_m / 111_320.0;
		let d_lon = step_m / (111_320.0 * cos_lat);

		let z_w = self.sample_elevation(lon - d_lon, lat).unwrap_or(center);
		let z_e = self.sample_elevation(lon + d_lon, lat).unwrap_or(center);
		let z_s = self.sample_elevation(lon, lat - d_lat).unwrap_or(center);
		let z_n = self.sample_elevation(lon, lat + d_lat).unwrap_or(center);

		let dz_dx = f64::from(z_e - z_w) / (2.0 * step_m);
		let dz_dy = f64::from(z_n - z_s) / (2.0 * step_m);
		let slope_deg = (dz_dx.hypot(dz_dy)).atan().to_degrees() as f32;
		(slope_deg, center)
	}
}

// ---------------------------------------------------------------------------
// Downsampled canopy height mosaic (Meta 1 m CHM or ETH 10 m CHM)
// ---------------------------------------------------------------------------

struct CanopyGrid {
	width: usize,
	height: usize,
	crs: Crs,
	origin_x: f64,
	origin_y: f64,
	cell_x: f64,
	cell_y: f64,
	/// Mean canopy height in meters per coarse cell (`~32 m` spacing).
	heights: Vec<f32>,
}

impl CanopyGrid {
	fn load_downsampled(path: &Path, bounds: [f64; 4]) -> io::Result<Option<Self>> {
		let mut file = File::open(path)?;
		let header = parse_header(&mut file)?;
		if header.bits_per_sample != 8 || !bounds_intersect(header.wgs84_bounds(), bounds) {
			return Ok(None);
		}
		let (x0, y0, x1, y1) = header.bounds_to_pixel_rect(Some(bounds));
		if x0 >= x1 || y0 >= y1 {
			return Ok(None);
		}
		let mpp = header.meters_per_pixel_at_rect(x0, y0, x1, y1);
		let step = (32.0 / mpp).round().clamp(1.0, 64.0) as usize;
		let src_w = (x1 - x0) as usize;
		let src_h = (y1 - y0) as usize;
		let out_w = src_w.div_ceil(step);
		let out_h = src_h.div_ceil(step);
		let mut sums = vec![0.0f32; out_w * out_h];
		let mut counts = vec![0u32; out_w * out_h];

		// Stream strip bands so 1 m CHM GeoTIFFs never materialize in RAM while computing ~32 m mean height.
		let band_rows = (step as u32) * 32;
		for_each_strip_band(&mut file, Some(bounds), band_rows, 0, |win, core_y0, core_y1| {
			for gy in core_y0..core_y1 {
				let local_y = (gy - win.y0) as usize;
				let rel_y = (gy - y0) as usize;
				let oy = rel_y / step;
				let row_base = local_y * win.width;
				let out_base = oy * out_w;
				for rel_x in 0..win.width {
					let h = win.pixels[row_base + rel_x];
					if h > 0 && h < 250 {
						let ox = rel_x / step;
						sums[out_base + ox] += f32::from(h);
						counts[out_base + ox] += 1;
					}
				}
			}
			Ok(())
		})?;

		let heights = sums
			.into_iter()
			.zip(counts)
			.map(|(s, c)| if c > 0 { s / (c as f32) } else { 0.0 })
			.collect();

		let origin_x = header.origin_x + f64::from(x0) * header.scale_x;
		let origin_y = header.origin_y - f64::from(y0) * header.scale_y;
		Ok(Some(CanopyGrid {
			width: out_w,
			height: out_h,
			crs: header.crs,
			origin_x,
			origin_y,
			cell_x: header.scale_x * step as f64,
			cell_y: header.scale_y * step as f64,
			heights,
		}))
	}

	#[inline]
	fn sample(&self, lon: f64, lat: f64) -> Option<f32> {
		let (mx, my) = match self.crs {
			Crs::Epsg4326 => (lon, lat),
			Crs::Epsg3857 => lon_lat_to_3857(lon, lat),
		};
		let gx = (mx - self.origin_x) / self.cell_x;
		let gy = (self.origin_y - my) / self.cell_y;
		if gx < 0.0 || gy < 0.0 || gx >= self.width as f64 || gy >= self.height as f64 {
			return None;
		}
		let x = gx as usize;
		let y = gy as usize;
		Some(self.heights[y * self.width + x])
	}
}

struct CanopyMosaic {
	grids: Vec<CanopyGrid>,
}

impl CanopyMosaic {
	fn load(bounds: [f64; 4], canopy_dir: Option<&Path>) -> io::Result<Self> {
		let Some(dir) = canopy_dir else {
			return Ok(CanopyMosaic { grids: Vec::new() });
		};
		let padded = expand_bounds(bounds, 0.04);
		let mut paths = Vec::new();
		if dir.is_file() {
			paths.push(dir.to_path_buf());
		} else if dir.is_dir() {
			for entry in fs::read_dir(dir)? {
				let path = entry?.path();
				if path.extension().and_then(|s| s.to_str()) == Some("tif") {
					paths.push(path);
				}
			}
			paths.sort();
		}
		let grids = paths
			.into_par_iter()
			.filter_map(|path| match CanopyGrid::load_downsampled(&path, padded) {
				Ok(grid) => grid,
				Err(err) => {
					eprintln!("land-texture: skipping canopy raster {}: {err}", path.display());
					None
				}
			})
			.collect();
		Ok(CanopyMosaic { grids })
	}

	#[inline]
	fn sample(&self, lon: f64, lat: f64) -> Option<f32> {
		let mut best: Option<f32> = None;
		for grid in &self.grids {
			if let Some(h) = grid.sample(lon, lat) {
				best = Some(best.map_or(h, |cur| cur.max(h)));
			}
		}
		best
	}
}

// ---------------------------------------------------------------------------
// NASA Blue Marble Next Generation z8 chromaticity mosaic (GIBS WMTS)
// ---------------------------------------------------------------------------

struct BmngMosaic {
	tiles: HashMap<(u32, u32), Vec<u8>>,
}

impl BmngMosaic {
	fn load(bounds: [f64; 4], cache_dir: &Path) -> io::Result<Self> {
		let padded = expand_bounds(bounds, 0.25);
		let (tx0, ty0, tx1, ty1) = bounds_to_tile_range(padded, 8);
		let bmng_cache = cache_dir.join("bmng");
		let mut coords = Vec::new();
		for ty in ty0..=ty1 {
			for tx in tx0..=tx1 {
				coords.push((tx, ty));
			}
		}

		type BmngTileEntry = ((u32, u32), Vec<u8>);
		let loaded: Vec<Option<BmngTileEntry>> = coords
			.into_par_iter()
			.map(|(tx, ty)| -> io::Result<Option<BmngTileEntry>> {
				let url = format!("{GIBS_BMNG_Z8_BASE}/{ty}/{tx}.jpg");
				let dest = bmng_cache.join(format!("8_{tx}_{ty}.jpg"));
				let Some(path) = fetch_optional_to_cache(&url, &dest)? else {
					return Ok(None);
				};
				let raw = fs::read(&path)?;
				let mut decoder = JpegDecoder::new(raw.as_slice());
				let pixels = decoder.decode().map_err(|err| {
					io::Error::new(io::ErrorKind::InvalidData, format!("BMNG JPEG decode failed: {err:?}"))
				})?;
				if pixels.len() == TILE_SIZE * TILE_SIZE * 3 {
					return Ok(Some(((tx, ty), pixels)));
				}
				Ok(None)
			})
			.collect::<io::Result<Vec<_>>>()?;

		let tiles = loaded.into_iter().flatten().collect();
		Ok(BmngMosaic { tiles })
	}

	/// Samples bilinearly interpolated OKLab from the `z8` Blue Marble NG mosaic at `(lon, lat)`.
	fn sample_oklab(&self, lon: f64, lat: f64) -> Option<Oklab> {
		let (fx, fy) = lon_lat_to_tile_f64(lon, lat, 8);
		let gx = fx * TILE_SIZE as f64 - 0.5;
		let gy = fy * TILE_SIZE as f64 - 0.5;
		let x0 = gx.floor() as i64;
		let y0 = gy.floor() as i64;
		let ux = (gx - x0 as f64).clamp(0.0, 1.0) as f32;
		let uy = (gy - y0 as f64).clamp(0.0, 1.0) as f32;

		let sample_px = |px: i64, py: i64| -> Option<[f32; 3]> {
			let max_px = (256i64 * TILE_SIZE as i64) - 1;
			let cx = px.rem_euclid(256 * TILE_SIZE as i64);
			let cy = py.clamp(0, max_px);
			let tx = (cx / TILE_SIZE as i64) as u32;
			let ty = (cy / TILE_SIZE as i64) as u32;
			let lx = (cx % TILE_SIZE as i64) as usize;
			let ly = (cy % TILE_SIZE as i64) as usize;
			let tile = self.tiles.get(&(tx, ty))?;
			let idx = (ly * TILE_SIZE + lx) * 3;
			Some([
				srgb_u8_to_linear(tile[idx]),
				srgb_u8_to_linear(tile[idx + 1]),
				srgb_u8_to_linear(tile[idx + 2]),
			])
		};

		let c00 = sample_px(x0, y0)?;
		let c10 = sample_px(x0 + 1, y0).unwrap_or(c00);
		let c01 = sample_px(x0, y0 + 1).unwrap_or(c00);
		let c11 = sample_px(x0 + 1, y0 + 1).unwrap_or(c00);

		let mut lin = [0.0f32; 3];
		for ch in 0..3 {
			let top = c00[ch] + (c10[ch] - c00[ch]) * ux;
			let bot = c01[ch] + (c11[ch] - c01[ch]) * ux;
			lin[ch] = top + (bot - top) * uy;
		}
		Some(linear_rgb_to_oklab(lin[0], lin[1], lin[2]))
	}
}

// ---------------------------------------------------------------------------
// OKLab biome albedo compositing
// ---------------------------------------------------------------------------

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
	let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
	t * t * (3.0 - 2.0 * t)
}

/// Computes the albedo-only OKLab color for one valid land pixel from fractional WorldCover class weights,
/// optional canopy height (m), isotropic DEM slope (degrees), and optional low-frequency BMNG chromaticity.
///
/// Enforces Mailwoman's high-key OKLab lightness budget (`L >= 0.765` on forests, `L >= 0.80` on rock/bare ground)
/// so `HillsLayer` and `HillsSlopeLayer` never push crater walls or shaded slopes below `L ~ 0.62`.
pub fn composite_land_pixel(
	class_weights: &[f32; 10],
	canopy_height_m: Option<f32>,
	slope_deg: f32,
	bmng_lab: Option<Oklab>,
) -> Oklab {
	// Indices: 0=forest(10), 1=shrub(20), 2=grass(30), 3=crop(40), 4=built(50),
	//          5=bare(60), 6=snow(70), 7=wetland(90), 8=mangrove(95), 9=moss(100).
	let tall_factor = canopy_height_m.map_or(0.35, |h| ((h - 6.0) / 28.0).clamp(0.0, 1.0));
	let short_forest = hex_to_oklab(0xb8d77f); // Warm bright tropical/young canopy (L ~ 0.84)
	let tall_forest = hex_to_oklab(0x9dc270); // Cooler rich conifer canopy (L ~ 0.78)
	let forest_lab = short_forest.lerp(tall_forest, tall_factor);

	let palette: [Oklab; 10] = [
		forest_lab,             // 0: tree cover (10)
		hex_to_oklab(0xd7e3b3), // 1: shrubland (20)
		hex_to_oklab(0xc6e29c), // 2: grassland (30)
		hex_to_oklab(0xe4eec1), // 3: cropland (40)
		hex_to_oklab(0xefede8), // 4: built-up (50) — GuideMapPalette.ground
		hex_to_oklab(0xe4dfd1), // 5: bare/sparse vegetation (60)
		hex_to_oklab(0xedf4f8), // 6: snow/ice (70)
		hex_to_oklab(0xc2e0cc), // 7: herbaceous wetland (90)
		hex_to_oklab(0x94c188), // 8: mangroves (95)
		hex_to_oklab(0xdbe3bc), // 9: moss/lichen (100)
	];
	let l_bounds: [(f32, f32); 10] = [
		(0.765, 0.855), // forest
		(0.84, 0.905),  // shrub
		(0.84, 0.915),  // grass
		(0.86, 0.93),   // crop
		(0.90, 0.955),  // built-up
		(0.80, 0.88),   // bare/rock
		(0.93, 0.97),   // snow/ice
		(0.80, 0.87),   // wetland
		(0.765, 0.85),  // mangrove
		(0.84, 0.91),   // moss
	];

	let mut acc_l = 0.0f32;
	let mut acc_a = 0.0f32;
	let mut acc_b = 0.0f32;
	let mut min_l = 0.0f32;
	let mut max_l = 0.0f32;
	for i in 0..10 {
		let w = class_weights[i];
		if w > 0.0 {
			acc_l += palette[i].l * w;
			acc_a += palette[i].a * w;
			acc_b += palette[i].b * w;
			min_l += l_bounds[i].0 * w;
			max_l += l_bounds[i].1 * w;
		}
	}
	let mut lab = Oklab::new(acc_l, acc_a, acc_b);

	// Isotropic steep-slope material shift (> 26 deg -> exposed volcanic/alpine rock hue only, zero shading).
	let rock_t = smoothstep(26.0, 48.0, slope_deg);
	if rock_t > 0.0 {
		let snow_w = class_weights[6];
		let forest_w = class_weights[0];
		let rock_strength = rock_t * (1.0 - snow_w) * (0.90 - 0.25 * forest_w);
		let rock_lab = hex_to_oklab(0xe1dbd0); // High-key exposed stone (L ~ 0.88)
		lab = lab.lerp(rock_lab, rock_strength);
		min_l = min_l + (0.80 - min_l) * rock_strength;
		max_l = max_l + (0.88 - max_l) * rock_strength;
	}

	// Low-frequency NASA Blue Marble NG chromaticity prior (hue/chroma only, never lightness).
	if let Some(bmng) = bmng_lab {
		// Suppress ocean-blue BMNG pixels that bleed onto coastal islands at z8 (~611 m).
		let is_ocean_tint = bmng.b < -0.035 && bmng.a < 0.015;
		if !is_ocean_tint {
			let chroma = bmng.a.hypot(bmng.b);
			let scale = if chroma > 0.085 { 0.085 / chroma } else { 1.0 };
			let bmng_a = bmng.a * scale;
			let bmng_b = bmng.b * scale;

			// Bare/shrub/grassland absorb the strongest regional biome tint (volcanic ocher, arid sagebrush, ash).
			let open_w = class_weights[1] + class_weights[2] + class_weights[3] + class_weights[5] + class_weights[9];
			let veg_w = class_weights[0] + class_weights[7] + class_weights[8];
			let fixed_w = class_weights[4] + class_weights[6];
			let chroma_weight = (open_w * 0.30 + veg_w * 0.16 + fixed_w * 0.05).clamp(0.0, 0.32);

			lab.a += (bmng_a - lab.a) * chroma_weight;
			lab.b += (bmng_b - lab.b) * chroma_weight;
		}
	}

	lab.clamp_lightness(min_l, max_l)
}

#[inline]
fn worldcover_class_index(code: u8) -> Option<usize> {
	match code {
		10 => Some(0),
		20 => Some(1),
		30 => Some(2),
		40 => Some(3),
		50 => Some(4),
		60 => Some(5),
		70 => Some(6),
		90 => Some(7),
		95 => Some(8),
		100 => Some(9),
		_ => None, // 0 = nodata, 80 = permanent water
	}
}

/// Dilates valid land colors outward across water/ocean pixels for `passes` iterations in linear RGB.
fn dilate_coastal_pixels(rgb: &mut [u8], filled: &mut [bool], width: usize, height: usize, passes: usize) {
	let mut next_rgb = rgb.to_vec();
	let mut next_filled = filled.to_vec();

	for _ in 0..passes {
		let mut changed = false;
		for y in 0..height {
			for x in 0..width {
				let idx = y * width + x;
				if filled[idx] {
					continue;
				}
				let mut sum = [0.0f32; 3];
				let mut count = 0u32;
				let accumulate = |nx: usize, ny: usize, s: &mut [f32; 3], c: &mut u32| {
					let nidx = ny * width + nx;
					if filled[nidx] {
						s[0] += srgb_u8_to_linear(rgb[nidx * 3]);
						s[1] += srgb_u8_to_linear(rgb[nidx * 3 + 1]);
						s[2] += srgb_u8_to_linear(rgb[nidx * 3 + 2]);
						*c += 1;
					}
				};
				if x > 0 {
					accumulate(x - 1, y, &mut sum, &mut count);
				}
				if x + 1 < width {
					accumulate(x + 1, y, &mut sum, &mut count);
				}
				if y > 0 {
					accumulate(x, y - 1, &mut sum, &mut count);
				}
				if y + 1 < height {
					accumulate(x, y + 1, &mut sum, &mut count);
				}
				if count == 0 {
					if x > 0 && y > 0 {
						accumulate(x - 1, y - 1, &mut sum, &mut count);
					}
					if x + 1 < width && y > 0 {
						accumulate(x + 1, y - 1, &mut sum, &mut count);
					}
					if x > 0 && y + 1 < height {
						accumulate(x - 1, y + 1, &mut sum, &mut count);
					}
					if x + 1 < width && y + 1 < height {
						accumulate(x + 1, y + 1, &mut sum, &mut count);
					}
				}
				if count > 0 {
					let inv = 1.0 / (count as f32);
					next_rgb[idx * 3] = linear_to_srgb_u8(sum[0] * inv);
					next_rgb[idx * 3 + 1] = linear_to_srgb_u8(sum[1] * inv);
					next_rgb[idx * 3 + 2] = linear_to_srgb_u8(sum[2] * inv);
					next_filled[idx] = true;
					changed = true;
				}
			}
		}
		rgb.copy_from_slice(&next_rgb);
		filled.copy_from_slice(&next_filled);
		if !changed {
			break;
		}
	}
}

fn render_z_max_tile(
	z: u8,
	tx: u32,
	ty: u32,
	worldcover: &WorldCoverMosaic,
	canopy: &CanopyMosaic,
	dem: &DemMosaic,
	bmng: &BmngMosaic,
) -> Option<(RenderedTile, f32, f32)> {
	let buf_dim = TILE_SIZE + 2 * COASTAL_DILATION_PX;
	let mut buf_rgb = vec![0u8; buf_dim * buf_dim * 3];
	for px in buf_rgb.as_chunks_mut::<3>().0 {
		*px = GROUND_RGB;
	}
	let mut is_land = vec![false; buf_dim * buf_dim];
	let mut land_pixels = 0usize;
	let mut min_l = 1.0f32;
	let mut max_l = 0.0f32;

	let halo = COASTAL_DILATION_PX as isize;
	for by in 0..buf_dim {
		let py = by as isize - halo;
		for bx in 0..buf_dim {
			let px = bx as isize - halo;

			// 5×5 subpixel fractional WorldCover histogram across the z11 pixel cell.
			let mut counts = [0u32; 10];
			let mut land_sub = 0u32;
			for sy in 0..5 {
				let fy = ty as f64 + (px_to_sub(py, sy)) / TILE_SIZE as f64;
				for sx in 0..5 {
					let fx = tx as f64 + (px_to_sub(px, sx)) / TILE_SIZE as f64;
					let (lon, lat) = tile_f64_to_lon_lat(fx, fy, z);
					if let Some(ci) = worldcover_class_index(worldcover.sample(lon, lat)) {
						counts[ci] += 1;
						land_sub += 1;
					}
				}
			}

			if land_sub == 0 {
				continue;
			}
			let inv = 1.0 / (land_sub as f32);
			let mut weights = [0.0f32; 10];
			for i in 0..10 {
				weights[i] = counts[i] as f32 * inv;
			}

			let fx_center = tx as f64 + (px as f64 + 0.5) / TILE_SIZE as f64;
			let fy_center = ty as f64 + (py as f64 + 0.5) / TILE_SIZE as f64;
			let (lon, lat) = tile_f64_to_lon_lat(fx_center, fy_center, z);

			let canopy_h = canopy.sample(lon, lat);
			let (slope_deg, _elev_m) = dem.sample_slope_and_elevation(lon, lat);
			let bmng_lab = bmng.sample_oklab(lon, lat);

			let lab = composite_land_pixel(&weights, canopy_h, slope_deg, bmng_lab);
			let idx = by * buf_dim + bx;
			let srgb = oklab_to_srgb(lab);
			buf_rgb[idx * 3..idx * 3 + 3].copy_from_slice(&srgb);
			is_land[idx] = true;
			land_pixels += 1;

			if px >= 0 && px < TILE_SIZE as isize && py >= 0 && py < TILE_SIZE as isize {
				min_l = min_l.min(lab.l);
				max_l = max_l.max(lab.l);
			}
		}
	}

	if land_pixels == 0 {
		return None;
	}

	let orig_land = is_land.clone();
	dilate_coastal_pixels(&mut buf_rgb, &mut is_land, buf_dim, buf_dim, COASTAL_DILATION_PX);

	let mut rgb = vec![0u8; TILE_SIZE * TILE_SIZE * 3];
	let mut land_mask = vec![false; TILE_SIZE * TILE_SIZE];
	for y in 0..TILE_SIZE {
		let src_y = y + COASTAL_DILATION_PX;
		for x in 0..TILE_SIZE {
			let src_x = x + COASTAL_DILATION_PX;
			let sidx = src_y * buf_dim + src_x;
			let didx = y * TILE_SIZE + x;
			rgb[didx * 3..didx * 3 + 3].copy_from_slice(&buf_rgb[sidx * 3..sidx * 3 + 3]);
			land_mask[didx] = orig_land[sidx];
		}
	}

	Some((
		RenderedTile {
			z,
			x: tx,
			y: ty,
			rgb,
			land_mask,
		},
		min_l,
		max_l,
	))
}

#[inline]
fn px_to_sub(pixel: isize, sub: usize) -> f64 {
	pixel as f64 + (sub as f64 + 0.5) * 0.2
}

/// Downsamples four child tiles at zoom `z + 1` into one parent tile at zoom `z` in linear RGB,
/// averaging valid land pixels first and running coastal dilation to prevent halo ringing across zoom levels.
fn downsample_parent_tile(z: u8, tx: u32, ty: u32, children: &HashMap<(u32, u32), RenderedTile>) -> RenderedTile {
	let mut rgb = vec![0u8; TILE_SIZE * TILE_SIZE * 3];
	for px in rgb.as_chunks_mut::<3>().0 {
		*px = GROUND_RGB;
	}
	let mut land_mask = vec![false; TILE_SIZE * TILE_SIZE];
	let mut filled = vec![false; TILE_SIZE * TILE_SIZE];

	for qy in 0..2u32 {
		for qx in 0..2u32 {
			let Some(child) = children.get(&(tx * 2 + qx, ty * 2 + qy)) else {
				continue;
			};
			let dst_x0 = (qx as usize) * (TILE_SIZE / 2);
			let dst_y0 = (qy as usize) * (TILE_SIZE / 2);
			for py in 0..(TILE_SIZE / 2) {
				for px in 0..(TILE_SIZE / 2) {
					let mut land_sum = [0.0f32; 3];
					let mut land_cnt = 0u32;
					for dy in 0..2 {
						for dx in 0..2 {
							let cx = px * 2 + dx;
							let cy = py * 2 + dy;
							let cidx = cy * TILE_SIZE + cx;
							if child.land_mask[cidx] {
								land_sum[0] += srgb_u8_to_linear(child.rgb[cidx * 3]);
								land_sum[1] += srgb_u8_to_linear(child.rgb[cidx * 3 + 1]);
								land_sum[2] += srgb_u8_to_linear(child.rgb[cidx * 3 + 2]);
								land_cnt += 1;
							}
						}
					}
					if land_cnt > 0 {
						let inv = 1.0 / (land_cnt as f32);
						let didx = (dst_y0 + py) * TILE_SIZE + (dst_x0 + px);
						rgb[didx * 3] = linear_to_srgb_u8(land_sum[0] * inv);
						rgb[didx * 3 + 1] = linear_to_srgb_u8(land_sum[1] * inv);
						rgb[didx * 3 + 2] = linear_to_srgb_u8(land_sum[2] * inv);
						land_mask[didx] = true;
						filled[didx] = true;
					}
				}
			}
		}
	}

	dilate_coastal_pixels(&mut rgb, &mut filled, TILE_SIZE, TILE_SIZE, COASTAL_DILATION_PX);
	RenderedTile {
		z,
		x: tx,
		y: ty,
		rgb,
		land_mask,
	}
}

/// Renders the complete `min_zoom..=max_zoom` biome albedo tile pyramid for `config.bounds`.
pub fn build_land_texture_pyramid(config: &LandTextureConfig) -> io::Result<(Vec<RenderedTile>, LandTextureStats)> {
	let worldcover = WorldCoverMosaic::load(config.bounds, config.worldcover_dir.as_deref(), &config.cache_dir)?;
	let canopy = CanopyMosaic::load(config.bounds, config.canopy_dir.as_deref())?;
	let dem = DemMosaic::load(config.bounds, &config.cache_dir)?;
	let bmng = BmngMosaic::load(config.bounds, &config.cache_dir)?;

	let (tx0, ty0, tx1, ty1) = bounds_to_tile_range(config.bounds, config.max_zoom);
	let mut coords = Vec::new();
	for ty in ty0..=ty1 {
		for tx in tx0..=tx1 {
			coords.push((tx, ty));
		}
	}
	let total_candidates = coords.len();

	let z_max_results: Vec<(RenderedTile, f32, f32)> = coords
		.into_par_iter()
		.filter_map(|(tx, ty)| render_z_max_tile(config.max_zoom, tx, ty, &worldcover, &canopy, &dem, &bmng))
		.collect();

	let emitted_z_max = z_max_results.len();
	let skipped_ocean = total_candidates - emitted_z_max;
	let mut min_l = 1.0f32;
	let mut max_l = 0.0f32;

	let mut current_level: HashMap<(u32, u32), RenderedTile> = HashMap::with_capacity(emitted_z_max);
	for (tile, lo, hi) in z_max_results {
		if lo < hi {
			min_l = min_l.min(lo);
			max_l = max_l.max(hi);
		}
		current_level.insert((tile.x, tile.y), tile);
	}

	let mut all_tiles: Vec<RenderedTile> = current_level.values().cloned().collect();

	for z in (config.min_zoom..config.max_zoom).rev() {
		let mut parent_coords: Vec<(u32, u32)> = current_level.keys().map(|&(cx, cy)| (cx / 2, cy / 2)).collect();
		parent_coords.sort_unstable();
		parent_coords.dedup();

		let parents: Vec<RenderedTile> = parent_coords
			.into_par_iter()
			.map(|(px, py)| downsample_parent_tile(z, px, py, &current_level))
			.collect();

		let mut next_level = HashMap::with_capacity(parents.len());
		for tile in parents {
			all_tiles.push(tile.clone());
			next_level.insert((tile.x, tile.y), tile);
		}
		current_level = next_level;
	}

	let stats = LandTextureStats {
		total_z_max_candidates: total_candidates,
		emitted_z_max_tiles: emitted_z_max,
		skipped_ocean_tiles: skipped_ocean,
		total_emitted_tiles: all_tiles.len(),
		min_oklab_l: if min_l <= max_l { min_l } else { 0.0 },
		max_oklab_l: if min_l <= max_l { max_l } else { 0.0 },
	};

	Ok((all_tiles, stats))
}

/// Returns the WGS84 `[west, south, east, north]` bounding box of Web Mercator tile `(z, tx, ty)`.
pub fn tile_bounds_wgs84(z: u8, tx: u32, ty: u32) -> [f64; 4] {
	let (west, north) = tile_f64_to_lon_lat(f64::from(tx), f64::from(ty), z);
	let (east, south) = tile_f64_to_lon_lat(f64::from(tx + 1), f64::from(ty + 1), z);
	[west, south, east, north]
}

/// Streams a `min_zoom..=max_zoom` biome albedo tile pyramid in `z6` macro-cells visited in caller-provided order
/// (such as ascending Hilbert `tile_id(6, gx, gy)` order), keeping working memory under 2 GB even for global `z0–z11`
/// pyramids.
///
/// For each zoom `z` within a `z6` cell, `emit_batch` receives all rendered tiles in that cell at zoom `z` so the
/// caller can WebP-encode them in parallel and append them to per-zoom spill files.
pub fn build_land_texture_streaming<F, O>(
	config: &LandTextureConfig,
	cell_order: O,
	mut emit_batch: F,
) -> io::Result<LandTextureStats>
where
	F: FnMut(u8, Vec<RenderedTile>) -> io::Result<()>,
	O: Fn(u32, u32) -> u64,
{
	let (tx0, ty0, tx1, ty1) = bounds_to_tile_range(config.bounds, config.max_zoom);
	let total_candidates = ((tx1 - tx0 + 1) as usize) * ((ty1 - ty0 + 1) as usize);

	if config.max_zoom <= 6 || total_candidates <= 2_048 {
		let (all_tiles, stats) = build_land_texture_pyramid(config)?;
		let mut by_zoom: HashMap<u8, Vec<RenderedTile>> = HashMap::new();
		for tile in all_tiles {
			by_zoom.entry(tile.z).or_default().push(tile);
		}
		for z in config.min_zoom..=config.max_zoom {
			if let Some(batch) = by_zoom.remove(&z) {
				emit_batch(z, batch)?;
			}
		}
		return Ok(stats);
	}

	let macro_zoom: u8 = 6;
	let shift = config.max_zoom - macro_zoom;
	let (gx0, gy0, gx1, gy1) = bounds_to_tile_range(config.bounds, macro_zoom);
	let mut macro_cells: Vec<(u32, u32)> = Vec::new();
	for gy in gy0..=gy1 {
		for gx in gx0..=gx1 {
			macro_cells.push((gx, gy));
		}
	}
	macro_cells.sort_unstable_by_key(|&(gx, gy)| cell_order(gx, gy));

	let mut z6_tiles: HashMap<(u32, u32), RenderedTile> = HashMap::new();
	let mut emitted_z_max = 0usize;
	let mut total_emitted = 0usize;
	let mut min_l = 1.0f32;
	let mut max_l = 0.0f32;
	let total_cells = macro_cells.len();

	for (cell_idx, (gx, gy)) in macro_cells.into_iter().enumerate() {
		let cell_bounds = tile_bounds_wgs84(macro_zoom, gx, gy);
		let clipped = [
			cell_bounds[0].max(config.bounds[0]),
			cell_bounds[1].max(config.bounds[1]),
			cell_bounds[2].min(config.bounds[2]),
			cell_bounds[3].min(config.bounds[3]),
		];
		if clipped[0] >= clipped[2] || clipped[1] >= clipped[3] {
			continue;
		}

		// Quick ocean-cell skip: if zero ESA WorldCover land tiles overlap this z6 cell, skip DEM & BMNG entirely.
		let worldcover = WorldCoverMosaic::load(clipped, config.worldcover_dir.as_deref(), &config.cache_dir)?;
		if worldcover.windows.is_empty() {
			continue;
		}

		let canopy = CanopyMosaic::load(clipped, config.canopy_dir.as_deref())?;
		let dem = DemMosaic::load(clipped, &config.cache_dir)?;
		let bmng = BmngMosaic::load(clipped, &config.cache_dir)?;

		let cell_tx0 = (gx << shift).max(tx0);
		let cell_tx1 = (((gx + 1) << shift) - 1).min(tx1);
		let cell_ty0 = (gy << shift).max(ty0);
		let cell_ty1 = (((gy + 1) << shift) - 1).min(ty1);
		if cell_tx0 > cell_tx1 || cell_ty0 > cell_ty1 {
			continue;
		}

		let mut coords = Vec::with_capacity(((cell_tx1 - cell_tx0 + 1) * (cell_ty1 - cell_ty0 + 1)) as usize);
		for ty in cell_ty0..=cell_ty1 {
			for tx in cell_tx0..=cell_tx1 {
				coords.push((tx, ty));
			}
		}

		let z_max_results: Vec<(RenderedTile, f32, f32)> = coords
			.into_par_iter()
			.filter_map(|(tx, ty)| render_z_max_tile(config.max_zoom, tx, ty, &worldcover, &canopy, &dem, &bmng))
			.collect();

		if z_max_results.is_empty() {
			continue;
		}

		emitted_z_max += z_max_results.len();
		let mut current_level: HashMap<(u32, u32), RenderedTile> = HashMap::with_capacity(z_max_results.len());
		let mut z_max_batch = Vec::with_capacity(z_max_results.len());
		for (tile, lo, hi) in z_max_results {
			if lo < hi {
				min_l = min_l.min(lo);
				max_l = max_l.max(hi);
			}
			z_max_batch.push(tile.clone());
			current_level.insert((tile.x, tile.y), tile);
		}

		total_emitted += z_max_batch.len();
		emit_batch(config.max_zoom, z_max_batch)?;

		let stop_zoom = config.min_zoom.max(macro_zoom);
		for z in (stop_zoom..config.max_zoom).rev() {
			let mut parent_coords: Vec<(u32, u32)> = current_level.keys().map(|&(cx, cy)| (cx / 2, cy / 2)).collect();
			parent_coords.sort_unstable();
			parent_coords.dedup();

			let parents: Vec<RenderedTile> = parent_coords
				.into_par_iter()
				.map(|(px, py)| downsample_parent_tile(z, px, py, &current_level))
				.collect();

			let mut next_level = HashMap::with_capacity(parents.len());
			for tile in &parents {
				next_level.insert((tile.x, tile.y), tile.clone());
			}
			if z >= config.min_zoom {
				total_emitted += parents.len();
				emit_batch(z, parents)?;
			}
			current_level = next_level;
		}

		if let Some(root_tile) = current_level.remove(&(gx, gy)) {
			z6_tiles.insert((gx, gy), root_tile);
		}

		if (cell_idx + 1) % 64 == 0 || cell_idx + 1 == total_cells {
			eprintln!(
				"land-texture: processed cell {}/{total_cells} (6/{gx}/{gy}), z{}_emitted={emitted_z_max}, total_emitted={total_emitted}",
				cell_idx + 1,
				config.max_zoom,
			);
		}
	}

	// Finish z5..=min_zoom from the compact z6 mosaic.
	if config.min_zoom < macro_zoom && !z6_tiles.is_empty() {
		let mut current_level = z6_tiles;
		for z in (config.min_zoom..macro_zoom).rev() {
			let mut parent_coords: Vec<(u32, u32)> = current_level.keys().map(|&(cx, cy)| (cx / 2, cy / 2)).collect();
			parent_coords.sort_unstable();
			parent_coords.dedup();

			let parents: Vec<RenderedTile> = parent_coords
				.into_par_iter()
				.map(|(px, py)| downsample_parent_tile(z, px, py, &current_level))
				.collect();

			let mut next_level = HashMap::with_capacity(parents.len());
			for tile in &parents {
				next_level.insert((tile.x, tile.y), tile.clone());
			}
			total_emitted += parents.len();
			emit_batch(z, parents)?;
			current_level = next_level;
		}
	}

	Ok(LandTextureStats {
		total_z_max_candidates: total_candidates,
		emitted_z_max_tiles: emitted_z_max,
		skipped_ocean_tiles: total_candidates.saturating_sub(emitted_z_max),
		total_emitted_tiles: total_emitted,
		min_oklab_l: if min_l <= max_l { min_l } else { 0.0 },
		max_oklab_l: if min_l <= max_l { max_l } else { 0.0 },
	})
}

/// Ensures OKLab linear-RGB conversion is exercised for external callers that need linear RGB values.
pub fn oklab_to_linear_for_test(lab: Oklab) -> [f32; 3] {
	oklab_to_linear_rgb(lab)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn composite_land_pixel_enforces_high_key_lightness_even_with_dark_basalt_bmng() {
		let mut bare_weights = [0.0f32; 10];
		bare_weights[5] = 1.0; // bare rock / volcanic caldera
		let dark_basalt = crate::color::srgb_to_oklab([28, 22, 18]); // very dark basalt satellite pixel
		let lab = composite_land_pixel(&bare_weights, None, 44.0, Some(dark_basalt));
		assert!(
			(0.799..=0.881).contains(&lab.l),
			"volcanic rock lightness must stay high-key (0.80..=0.88), got {}",
			lab.l
		);
	}

	#[test]
	fn composite_land_pixel_shifts_tall_conifer_forest_distinctly_from_low_canopy() {
		let mut forest = [0.0f32; 10];
		forest[0] = 1.0;
		let short = composite_land_pixel(&forest, Some(6.0), 5.0, None);
		let tall = composite_land_pixel(&forest, Some(34.0), 5.0, None);
		assert!(
			tall.l < short.l,
			"tall conifer canopy should read slightly deeper than low canopy"
		);
		assert!(tall.l >= 0.765, "forest lightness floor violated: {}", tall.l);
	}

	#[test]
	fn coastal_dilation_spreads_land_color_over_adjacent_water() {
		let mut rgb = vec![0u8; 5 * 5 * 3];
		let mut filled = vec![false; 5 * 5];
		// One green land pixel at center (2, 2).
		let c = 2 * 5 + 2;
		rgb[c * 3..c * 3 + 3].copy_from_slice(&[180, 210, 120]);
		filled[c] = true;
		dilate_coastal_pixels(&mut rgb, &mut filled, 5, 5, 4);
		assert!(filled.iter().all(|&f| f), "all pixels within 4 steps should be filled");
		for px in rgb.as_chunks::<3>().0 {
			assert_eq!(*px, [180, 210, 120]);
		}
	}
}
