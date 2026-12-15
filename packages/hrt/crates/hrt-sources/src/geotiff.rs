// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Minimal single-band GeoTIFF reader for Cloud-Optimized GeoTIFFs (both Classic TIFF and BigTIFF, striped and
//! tiled, uncompressed, LZW, Deflate, and ZSTD, supporting uint8 and IEEE float32 rasters with predictors 1, 2, and 3).
//!
//! Designed for Meta/WRI 1 m Canopy Height Models (EPSG:3857 BigTIFF, row-striped Deflate + predictor 2),
//! ESA WorldCover 10 m landcover tiles (EPSG:4326 Classic TIFF, 1024×1024 tiled Deflate), and
//! Copernicus DEM GLO-30 tiles (EPSG:4326 Classic TIFF, 1024×1024 tiled float32 Deflate + predictor 3).

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

use flate2::read::ZlibDecoder;
use weezl::{decode::Decoder as LzwDecoder, BitOrder};

const HALF_CIRCUMFERENCE_METERS: f64 = 20_037_508.342_789_244;

/// Coordinate reference system of a GeoTIFF raster.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Crs {
	Epsg4326,
	Epsg3857,
}

/// Converts WGS84 longitude/latitude in degrees to EPSG:3857 meters.
pub fn lon_lat_to_3857(lon: f64, lat: f64) -> (f64, f64) {
	let x = lon * HALF_CIRCUMFERENCE_METERS / 180.0;
	let lat_clamped = lat.clamp(-85.051_128_779_806_59, 85.051_128_779_806_59);
	let rad = lat_clamped.to_radians();
	let y = ((std::f64::consts::FRAC_PI_4 + rad / 2.0).tan().ln()) * HALF_CIRCUMFERENCE_METERS / std::f64::consts::PI;
	(x, y)
}

/// Converts EPSG:3857 meters to WGS84 longitude/latitude in degrees.
pub fn epsg3857_to_lon_lat(x: f64, y: f64) -> (f64, f64) {
	let lon = x * 180.0 / HALF_CIRCUMFERENCE_METERS;
	let lat = (2.0 * (y * std::f64::consts::PI / HALF_CIRCUMFERENCE_METERS).exp().atan() - std::f64::consts::FRAC_PI_2)
		.to_degrees();
	(lon, lat)
}

#[derive(Clone, Debug)]
enum Layout {
	Striped {
		rows_per_strip: u32,
		offsets: Vec<u64>,
		byte_counts: Vec<u64>,
	},
	Tiled {
		tile_width: u32,
		tile_height: u32,
		offsets: Vec<u64>,
		byte_counts: Vec<u64>,
	},
}

/// Parsed metadata of a single-band uint8 or float32 GeoTIFF.
#[derive(Clone, Debug)]
pub struct GeoTiffHeader {
	pub width: u32,
	pub height: u32,
	pub bits_per_sample: u16,
	pub sample_format: u16,
	pub compression: u16,
	pub predictor: u16,
	pub little_endian: bool,
	pub crs: Crs,
	pub scale_x: f64,
	pub scale_y: f64,
	pub origin_x: f64,
	pub origin_y: f64,
	layout: Layout,
}

impl GeoTiffHeader {
	/// Returns the raster's full WGS84 extent `[west, south, east, north]`.
	pub fn wgs84_bounds(&self) -> [f64; 4] {
		let max_x = self.origin_x + f64::from(self.width) * self.scale_x;
		let min_y = self.origin_y - f64::from(self.height) * self.scale_y;
		match self.crs {
			Crs::Epsg4326 => [self.origin_x, min_y, max_x, self.origin_y],
			Crs::Epsg3857 => {
				let (west, south) = epsg3857_to_lon_lat(self.origin_x, min_y);
				let (east, north) = epsg3857_to_lon_lat(max_x, self.origin_y);
				[west, south, east, north]
			}
		}
	}

	/// Maps an optional WGS84 `[west, south, east, north]` bounding box to clamped `[x0, y0, x1, y1)` pixel coordinates.
	pub fn bounds_to_pixel_rect(&self, bounds: Option<[f64; 4]>) -> (u32, u32, u32, u32) {
		match bounds {
			None => (0, 0, self.width, self.height),
			Some([west, south, east, north]) => {
				let (min_mx, min_my, max_mx, max_my) = match self.crs {
					Crs::Epsg4326 => (west, south, east, north),
					Crs::Epsg3857 => {
						let (x_w, y_s) = lon_lat_to_3857(west, south);
						let (x_e, y_n) = lon_lat_to_3857(east, north);
						(x_w, y_s, x_e, y_n)
					}
				};
				let px0 = ((min_mx - self.origin_x) / self.scale_x + 1e-9).floor() as i64;
				let px1 = ((max_mx - self.origin_x) / self.scale_x - 1e-9).ceil() as i64;
				let py0 = ((self.origin_y - max_my) / self.scale_y + 1e-9).floor() as i64;
				let py1 = ((self.origin_y - min_my) / self.scale_y - 1e-9).ceil() as i64;
				let x0 = px0.clamp(0, i64::from(self.width)) as u32;
				let x1 = px1.clamp(0, i64::from(self.width)) as u32;
				let y0 = py0.clamp(0, i64::from(self.height)) as u32;
				let y1 = py1.clamp(0, i64::from(self.height)) as u32;
				(x0, y0, x1, y1)
			}
		}
	}

	/// Approximate ground pixel spacing in meters at the center of pixel rectangle `(x0, y0, x1, y1)`.
	pub fn meters_per_pixel_at_rect(&self, x0: u32, y0: u32, x1: u32, y1: u32) -> f64 {
		let cx = (f64::from(x0) + f64::from(x1)) * 0.5;
		let cy = (f64::from(y0) + f64::from(y1)) * 0.5;
		let my = self.origin_y - cy * self.scale_y;
		let center_lat = match self.crs {
			Crs::Epsg4326 => my,
			Crs::Epsg3857 => {
				let mx = self.origin_x + cx * self.scale_x;
				epsg3857_to_lon_lat(mx, my).1
			}
		};
		let cos_lat = center_lat.to_radians().cos().max(0.01);
		match self.crs {
			Crs::Epsg3857 => self.scale_x * cos_lat,
			Crs::Epsg4326 => self.scale_x * 111_320.0 * cos_lat,
		}
	}

	/// Returns whether this GeoTIFF uses a row-striped layout.
	pub fn is_striped(&self) -> bool {
		matches!(self.layout, Layout::Striped { .. })
	}

	/// Returns the inclusive file byte range `[start, end_inclusive]` covering all non-empty strips intersecting row
	/// range `[y0, y1)` on a row-striped GeoTIFF, or `None` for tiled layouts or empty row spans.
	pub fn strip_byte_range(&self, y0: u32, y1: u32) -> Option<(u64, u64)> {
		let y0 = y0.min(self.height);
		let y1 = y1.min(self.height);
		if y0 >= y1 {
			return None;
		}
		let Layout::Striped {
			rows_per_strip,
			offsets,
			byte_counts,
		} = &self.layout
		else {
			return None;
		};
		let first_strip = (y0 / rows_per_strip) as usize;
		let last_strip = ((y1 - 1) / rows_per_strip) as usize;
		let mut min_start = u64::MAX;
		let mut max_end = 0u64;
		for strip in first_strip..=last_strip {
			let len = *byte_counts.get(strip)?;
			if len == 0 {
				continue;
			}
			let off = *offsets.get(strip)?;
			min_start = min_start.min(off);
			max_end = max_end.max(off.saturating_add(len));
		}
		(min_start < max_end).then_some((min_start, max_end - 1))
	}

	/// Decodes multiple horizontal column spans `[x0, x1)` across rows `[y0, y1)` from an in-memory byte slice
	/// starting at `slice_base_offset`, decompressing each row strip once.
	pub fn decode_striped_spans_from_slice(
		&self,
		slice: &[u8],
		slice_base_offset: u64,
		y0: u32,
		y1: u32,
		col_spans: &[(u32, u32)],
	) -> io::Result<Vec<RasterWindow>> {
		let y0 = y0.min(self.height);
		let y1 = y1.min(self.height);
		let Layout::Striped {
			rows_per_strip,
			offsets,
			byte_counts,
		} = &self.layout
		else {
			return Err(io::Error::new(
				io::ErrorKind::InvalidInput,
				"decode_striped_spans_from_slice requires a striped GeoTIFF",
			));
		};

		let clamped_spans: Vec<(u32, u32)> = col_spans
			.iter()
			.map(|&(x0, x1)| (x0.min(self.width), x1.min(self.width)))
			.collect();
		let win_h = y1.saturating_sub(y0) as usize;
		let mut buffers: Vec<Vec<u8>> = clamped_spans
			.iter()
			.map(|&(x0, x1)| vec![0u8; x1.saturating_sub(x0) as usize * win_h])
			.collect();

		let max_x1 = clamped_spans.iter().map(|&(_, x1)| x1).max().unwrap_or(0) as usize;
		if y0 < y1 && max_x1 > 0 {
			let first_strip = (y0 / rows_per_strip) as usize;
			let last_strip = ((y1 - 1) / rows_per_strip) as usize;
			let row_width = self.width as usize;
			for strip in first_strip..=last_strip {
				let byte_count = byte_counts[strip] as usize;
				if byte_count == 0 {
					continue;
				}
				let off = offsets[strip];
				let rel = off.checked_sub(slice_base_offset).ok_or_else(|| {
					io::Error::new(
						io::ErrorKind::UnexpectedEof,
						format!("strip {strip} offset {off} precedes slice base {slice_base_offset}"),
					)
				})? as usize;
				let raw = slice.get(rel..rel + byte_count).ok_or_else(|| {
					io::Error::new(
						io::ErrorKind::UnexpectedEof,
						format!(
							"strip {strip} bytes [{rel}..{}) exceed slice length {}",
							rel + byte_count,
							slice.len()
						),
					)
				})?;
				let strip_y0 = (strip as u32) * rows_per_strip;
				let strip_rows = (*rows_per_strip).min(self.height - strip_y0) as usize;
				let decoded =
					decode_block_prefix(raw, self.compression, self.predictor, row_width, strip_rows, max_x1)?;
				let copy_y0 = strip_y0.max(y0);
				let copy_y1 = (strip_y0 + strip_rows as u32).min(y1);
				for gy in copy_y0..copy_y1 {
					let src_row_base = (gy - strip_y0) as usize * row_width;
					let dst_row = (gy - y0) as usize;
					for (buf, &(x0, x1)) in buffers.iter_mut().zip(&clamped_spans) {
						if x0 >= x1 {
							continue;
						}
						let span_w = (x1 - x0) as usize;
						let src_start = src_row_base + x0 as usize;
						let dst_start = dst_row * span_w;
						buf[dst_start..dst_start + span_w].copy_from_slice(&decoded[src_start..src_start + span_w]);
					}
				}
			}
		}

		Ok(clamped_spans
			.into_iter()
			.zip(buffers)
			.map(|((x0, x1), pixels)| RasterWindow {
				width: x1.saturating_sub(x0) as usize,
				height: win_h,
				x0,
				y0,
				crs: self.crs,
				scale_x: self.scale_x,
				scale_y: self.scale_y,
				origin_x: self.origin_x,
				origin_y: self.origin_y,
				pixels,
			})
			.collect())
	}
}

/// A decoded rectangular window of uint8 pixels with its georeferencing.
#[derive(Clone, Debug)]
pub struct RasterWindow {
	pub width: usize,
	pub height: usize,
	/// Global pixel origin (column, row) of pixel `(0, 0)` in this window.
	pub x0: u32,
	pub y0: u32,
	pub crs: Crs,
	pub scale_x: f64,
	pub scale_y: f64,
	pub origin_x: f64,
	pub origin_y: f64,
	pub pixels: Vec<u8>,
}

impl RasterWindow {
	/// Creates an in-memory window directly (useful for tests).
	#[allow(clippy::too_many_arguments)]
	pub fn new(
		width: usize,
		height: usize,
		x0: u32,
		y0: u32,
		crs: Crs,
		scale_x: f64,
		scale_y: f64,
		origin_x: f64,
		origin_y: f64,
		pixels: Vec<u8>,
	) -> Self {
		assert_eq!(pixels.len(), width * height);
		RasterWindow {
			width,
			height,
			x0,
			y0,
			crs,
			scale_x,
			scale_y,
			origin_x,
			origin_y,
			pixels,
		}
	}

	/// Returns pixel value at local `(x, y)`.
	#[inline]
	pub fn get(&self, x: usize, y: usize) -> u8 {
		self.pixels[y * self.width + x]
	}

	/// Converts a fractional local pixel grid coordinate `(gx, gy)` (where `(0.0, 0.0)` is the NW corner of pixel
	/// `(0, 0)` and `(0.5, 0.5)` is its center) to WGS84 `(lon, lat)`.
	pub fn grid_to_lon_lat(&self, gx: f64, gy: f64) -> (f64, f64) {
		let mx = self.origin_x + (f64::from(self.x0) + gx) * self.scale_x;
		let my = self.origin_y - (f64::from(self.y0) + gy) * self.scale_y;
		match self.crs {
			Crs::Epsg4326 => (mx, my),
			Crs::Epsg3857 => epsg3857_to_lon_lat(mx, my),
		}
	}

	/// Center WGS84 `(lon, lat)` of local pixel `(x, y)`.
	pub fn pixel_center_lon_lat(&self, x: usize, y: usize) -> (f64, f64) {
		self.grid_to_lon_lat(x as f64 + 0.5, y as f64 + 0.5)
	}

	/// Ground pixel spacing in meters at the window's center latitude.
	pub fn meters_per_pixel(&self) -> f64 {
		let (_, center_lat) = self.grid_to_lon_lat(self.width as f64 * 0.5, self.height as f64 * 0.5);
		let cos_lat = center_lat.to_radians().cos().max(0.01);
		match self.crs {
			Crs::Epsg3857 => self.scale_x * cos_lat,
			Crs::Epsg4326 => self.scale_x * 111_320.0 * cos_lat,
		}
	}
}

/// A decoded rectangular window of IEEE float32 pixels with its georeferencing.
#[derive(Clone, Debug)]
pub struct FloatRasterWindow {
	pub width: usize,
	pub height: usize,
	/// Global pixel origin (column, row) of pixel `(0, 0)` in this window.
	pub x0: u32,
	pub y0: u32,
	pub crs: Crs,
	pub scale_x: f64,
	pub scale_y: f64,
	pub origin_x: f64,
	pub origin_y: f64,
	pub pixels: Vec<f32>,
}

impl FloatRasterWindow {
	/// Returns pixel value at local `(x, y)`.
	#[inline]
	pub fn get(&self, x: usize, y: usize) -> f32 {
		self.pixels[y * self.width + x]
	}

	/// Samples the window at WGS84 `(lon, lat)` using bilinear interpolation.
	pub fn sample_lon_lat(&self, lon: f64, lat: f64) -> Option<f32> {
		if self.width == 0 || self.height == 0 {
			return None;
		}
		let (mx, my) = match self.crs {
			Crs::Epsg4326 => (lon, lat),
			Crs::Epsg3857 => lon_lat_to_3857(lon, lat),
		};
		let gx = (mx - self.origin_x) / self.scale_x - f64::from(self.x0) - 0.5;
		let gy = (self.origin_y - my) / self.scale_y - f64::from(self.y0) - 0.5;
		if gx < -0.5 || gy < -0.5 || gx > self.width as f64 - 0.5 || gy > self.height as f64 - 0.5 {
			return None;
		}
		let x0 = (gx.floor() as isize).clamp(0, self.width as isize - 1) as usize;
		let y0 = (gy.floor() as isize).clamp(0, self.height as isize - 1) as usize;
		let x1 = (x0 + 1).min(self.width - 1);
		let y1 = (y0 + 1).min(self.height - 1);
		let fx = (gx - x0 as f64).clamp(0.0, 1.0) as f32;
		let fy = (gy - y0 as f64).clamp(0.0, 1.0) as f32;

		let v00 = self.get(x0, y0);
		let v10 = self.get(x1, y0);
		let v01 = self.get(x0, y1);
		let v11 = self.get(x1, y1);
		if !v00.is_finite() || !v10.is_finite() || !v01.is_finite() || !v11.is_finite() {
			return Some(v00).filter(|v| v.is_finite());
		}
		let top = v00 + (v10 - v00) * fx;
		let bot = v01 + (v11 - v01) * fx;
		Some(top + (bot - top) * fy)
	}
}

struct Endian {
	little: bool,
}

impl Endian {
	fn u16(&self, b: &[u8]) -> u16 {
		let arr: [u8; 2] = b[..2].try_into().unwrap();
		if self.little {
			u16::from_le_bytes(arr)
		} else {
			u16::from_be_bytes(arr)
		}
	}

	fn u32(&self, b: &[u8]) -> u32 {
		let arr: [u8; 4] = b[..4].try_into().unwrap();
		if self.little {
			u32::from_le_bytes(arr)
		} else {
			u32::from_be_bytes(arr)
		}
	}

	fn u64(&self, b: &[u8]) -> u64 {
		let arr: [u8; 8] = b[..8].try_into().unwrap();
		if self.little {
			u64::from_le_bytes(arr)
		} else {
			u64::from_be_bytes(arr)
		}
	}

	fn f64(&self, b: &[u8]) -> f64 {
		let arr: [u8; 8] = b[..8].try_into().unwrap();
		if self.little {
			f64::from_le_bytes(arr)
		} else {
			f64::from_be_bytes(arr)
		}
	}
}

fn read_at<R: Read + Seek>(reader: &mut R, offset: u64, len: usize) -> io::Result<Vec<u8>> {
	reader.seek(SeekFrom::Start(offset))?;
	let mut buf = vec![0u8; len];
	reader.read_exact(&mut buf)?;
	Ok(buf)
}

#[derive(Clone, Debug)]
struct IfdEntry {
	tag: u16,
	field_type: u16,
	count: u64,
	inline_bytes: [u8; 8],
	inline_capacity: usize,
}

impl IfdEntry {
	fn type_size(field_type: u16) -> Option<usize> {
		match field_type {
			1 | 2 | 6 | 7 => Some(1),
			3 | 8 => Some(2),
			4 | 9 | 11 => Some(4),
			5 | 10 | 12 | 16 | 17 | 18 => Some(8),
			_ => None,
		}
	}

	fn read_raw<R: Read + Seek>(&self, reader: &mut R, e: &Endian) -> io::Result<Vec<u8>> {
		let elem = Self::type_size(self.field_type).ok_or_else(|| {
			io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unknown TIFF type {}", self.field_type),
			)
		})?;
		let total = (self.count as usize)
			.checked_mul(elem)
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "TIFF tag byte count overflow"))?;
		if total <= self.inline_capacity {
			Ok(self.inline_bytes[..total].to_vec())
		} else {
			let offset = if self.inline_capacity == 8 {
				e.u64(&self.inline_bytes)
			} else {
				u64::from(e.u32(&self.inline_bytes[..4]))
			};
			read_at(reader, offset, total)
		}
	}

	fn read_u64s<R: Read + Seek>(&self, reader: &mut R, e: &Endian) -> io::Result<Vec<u64>> {
		let raw = self.read_raw(reader, e)?;
		let count = self.count as usize;
		let mut out = Vec::with_capacity(count);
		match self.field_type {
			3 => {
				for i in 0..count {
					out.push(u64::from(e.u16(&raw[i * 2..])));
				}
			}
			4 => {
				for i in 0..count {
					out.push(u64::from(e.u32(&raw[i * 4..])));
				}
			}
			16 => {
				for i in 0..count {
					out.push(e.u64(&raw[i * 8..]));
				}
			}
			other => {
				return Err(io::Error::new(
					io::ErrorKind::InvalidData,
					format!("expected integer tag {}, got type {other}", self.tag),
				))
			}
		}
		Ok(out)
	}

	fn read_f64s<R: Read + Seek>(&self, reader: &mut R, e: &Endian) -> io::Result<Vec<f64>> {
		let raw = self.read_raw(reader, e)?;
		let count = self.count as usize;
		if self.field_type != 12 {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("expected f64 tag {}, got type {}", self.tag, self.field_type),
			));
		}
		Ok((0..count).map(|i| e.f64(&raw[i * 8..])).collect())
	}
}

/// Parses the primary IFD header of a single-band uint8 GeoTIFF.
pub fn parse_header<R: Read + Seek>(reader: &mut R) -> io::Result<GeoTiffHeader> {
	let preamble = read_at(reader, 0, 16)?;
	let little = match &preamble[0..2] {
		b"II" => true,
		b"MM" => false,
		_ => return Err(io::Error::new(io::ErrorKind::InvalidData, "not a TIFF file")),
	};
	let e = Endian { little };
	let magic = e.u16(&preamble[2..4]);
	let big = match magic {
		42 => false,
		43 => true,
		_ => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported TIFF magic {magic}"),
			))
		}
	};
	let ifd_offset = if big {
		e.u64(&preamble[8..16])
	} else {
		u64::from(e.u32(&preamble[4..8]))
	};

	let count_bytes = read_at(reader, ifd_offset, if big { 8 } else { 2 })?;
	let num_entries = if big {
		e.u64(&count_bytes) as usize
	} else {
		usize::from(e.u16(&count_bytes))
	};
	let entry_size = if big { 20 } else { 12 };
	let raw_entries = read_at(reader, ifd_offset + if big { 8 } else { 2 }, num_entries * entry_size)?;

	let mut entries = Vec::with_capacity(num_entries);
	for i in 0..num_entries {
		let slice = &raw_entries[i * entry_size..(i + 1) * entry_size];
		let tag = e.u16(&slice[0..2]);
		let field_type = e.u16(&slice[2..4]);
		let (count, inline_bytes, inline_capacity) = if big {
			let mut inline = [0u8; 8];
			inline.copy_from_slice(&slice[12..20]);
			(e.u64(&slice[4..12]), inline, 8)
		} else {
			let mut inline = [0u8; 8];
			inline[..4].copy_from_slice(&slice[8..12]);
			(u64::from(e.u32(&slice[4..8])), inline, 4)
		};
		entries.push(IfdEntry {
			tag,
			field_type,
			count,
			inline_bytes,
			inline_capacity,
		});
	}

	let find = |tag: u16| entries.iter().find(|entry| entry.tag == tag);
	let one_u32 = |tag: u16, r: &mut R| -> io::Result<Option<u32>> {
		match find(tag) {
			Some(entry) => Ok(Some(entry.read_u64s(r, &e)?[0] as u32)),
			None => Ok(None),
		}
	};

	let width =
		one_u32(256, reader)?.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing ImageWidth"))?;
	let height =
		one_u32(257, reader)?.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing ImageLength"))?;
	let bps = one_u32(258, reader)?.unwrap_or(8) as u16;
	let sample_format = one_u32(339, reader)?.unwrap_or(1) as u16;
	let supported_format = (bps == 8 && sample_format == 1) || (bps == 32 && sample_format == 3);
	if !supported_format {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("unsupported GeoTIFF BitsPerSample={bps}, SampleFormat={sample_format}; expected 8-bit uint or 32-bit float"),
		));
	}
	let compression = one_u32(259, reader)?.unwrap_or(1) as u16;
	if !matches!(compression, 1 | 5 | 8 | 32946 | 50000) {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("unsupported TIFF compression {compression}"),
		));
	}
	let predictor = one_u32(317, reader)?.unwrap_or(1) as u16;
	if !matches!(predictor, 1..=3) {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("unsupported TIFF predictor {predictor}"),
		));
	}

	let layout = if let Some(tile_width) = one_u32(322, reader)? {
		let tile_height =
			one_u32(323, reader)?.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing TileLength"))?;
		let offsets = find(324)
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing TileOffsets"))?
			.read_u64s(reader, &e)?;
		let byte_counts = find(325)
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing TileByteCounts"))?
			.read_u64s(reader, &e)?;
		Layout::Tiled {
			tile_width,
			tile_height,
			offsets,
			byte_counts,
		}
	} else {
		let rows_per_strip = one_u32(278, reader)?.unwrap_or(height);
		let offsets = find(273)
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing StripOffsets"))?
			.read_u64s(reader, &e)?;
		let byte_counts = find(279)
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing StripByteCounts"))?
			.read_u64s(reader, &e)?;
		Layout::Striped {
			rows_per_strip,
			offsets,
			byte_counts,
		}
	};

	let scale = find(33550)
		.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing ModelPixelScaleTag"))?
		.read_f64s(reader, &e)?;
	let tie = find(33922)
		.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing ModelTiepointTag"))?
		.read_f64s(reader, &e)?;
	if scale.len() < 2 || tie.len() < 6 {
		return Err(io::Error::new(io::ErrorKind::InvalidData, "truncated geotransform"));
	}
	let scale_x = scale[0];
	let scale_y = scale[1];
	let origin_x = tie[3] - tie[0] * scale_x;
	let origin_y = tie[4] + tie[1] * scale_y;

	let mut projected_epsg: Option<u64> = None;
	let mut geographic_epsg: Option<u64> = None;
	if let Some(gk_entry) = find(34735) {
		let keys = gk_entry.read_u64s(reader, &e)?;
		if keys.len() >= 4 {
			let num_keys = keys[3] as usize;
			for i in 0..num_keys {
				let base = 4 + i * 4;
				if base + 3 >= keys.len() {
					break;
				}
				let key_id = keys[base];
				let tiff_loc = keys[base + 1];
				let value = keys[base + 3];
				if tiff_loc != 0 {
					continue;
				}
				match key_id {
					3072 => projected_epsg = Some(value),
					2048 => geographic_epsg = Some(value),
					_ => {}
				}
			}
		}
	}
	let crs = match (projected_epsg, geographic_epsg) {
		(Some(3857), _) => Crs::Epsg3857,
		(Some(other), _) => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported GeoTIFF ProjectedCSTypeGeoKey EPSG:{other}; expected 3857 or geographic 4326"),
			));
		}
		(None, Some(4326)) => Crs::Epsg4326,
		(None, Some(other)) => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported GeoTIFF GeographicTypeGeoKey EPSG:{other}; expected 4326"),
			));
		}
		(None, None) => {
			// Allow minimal GeoTIFFs without a GeoKeyDirectoryTag only when origin and scale fit WGS84 degrees.
			if origin_x.abs() <= 360.0 && origin_y.abs() <= 90.0 && scale_x <= 10.0 && scale_y <= 10.0 {
				Crs::Epsg4326
			} else {
				return Err(io::Error::new(
					io::ErrorKind::InvalidData,
					format!(
						"GeoTIFF lacks GeoKeyDirectoryTag CRS and geotransform origin ({origin_x}, {origin_y}) is outside WGS84 degrees"
					),
				));
			}
		}
	};

	Ok(GeoTiffHeader {
		width,
		height,
		bits_per_sample: bps,
		sample_format,
		compression,
		predictor,
		little_endian: little,
		crs,
		scale_x,
		scale_y,
		origin_x,
		origin_y,
		layout,
	})
}

fn decompress_block(raw: &[u8], compression: u16, expected_bytes: usize) -> io::Result<Vec<u8>> {
	let mut bytes = match compression {
		1 => raw.to_vec(),
		5 => {
			let mut decoder = LzwDecoder::with_tiff_size_switch(BitOrder::Msb, 8);
			decoder
				.decode(raw)
				.map_err(|err| io::Error::new(io::ErrorKind::InvalidData, format!("TIFF LZW decode failed: {err}")))?
		}
		8 | 32946 => {
			let mut decoder = ZlibDecoder::new(raw);
			let mut out = Vec::with_capacity(expected_bytes);
			decoder.read_to_end(&mut out)?;
			out
		}
		50000 => zstd::stream::decode_all(raw)?,
		other => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported TIFF compression {other}"),
			))
		}
	};
	if bytes.len() < expected_bytes {
		bytes.resize(expected_bytes, 0);
	}
	Ok(bytes)
}

fn decode_block_prefix(
	raw: &[u8],
	compression: u16,
	predictor: u16,
	row_width: usize,
	rows: usize,
	prefix_cols: usize,
) -> io::Result<Vec<u8>> {
	let expected = row_width * rows;
	let mut pixels = decompress_block(raw, compression, expected)?;
	if predictor == 2 {
		let limit = prefix_cols.min(row_width);
		for row in 0..rows {
			let base = row * row_width;
			for col in 1..limit {
				pixels[base + col] = pixels[base + col].wrapping_add(pixels[base + col - 1]);
			}
		}
	}
	Ok(pixels)
}

fn decode_block(raw: &[u8], compression: u16, predictor: u16, row_width: usize, rows: usize) -> io::Result<Vec<u8>> {
	decode_block_prefix(raw, compression, predictor, row_width, rows, row_width)
}

fn decode_f32_block(
	raw: &[u8],
	compression: u16,
	predictor: u16,
	little_endian: bool,
	row_width: usize,
	rows: usize,
) -> io::Result<Vec<f32>> {
	let row_bytes = row_width * 4;
	let mut bytes = decompress_block(raw, compression, row_bytes * rows)?;
	let mut out = vec![0.0f32; row_width * rows];

	match predictor {
		1 => {
			for i in 0..(row_width * rows) {
				let chunk: [u8; 4] = bytes[i * 4..(i + 1) * 4].try_into().unwrap();
				out[i] = if little_endian {
					f32::from_le_bytes(chunk)
				} else {
					f32::from_be_bytes(chunk)
				};
			}
		}
		3 => {
			// Adobe TIFF Technical Note 3 floating-point predictor: horizontal byte differencing across
			// each scanline, followed by 4 MSB-first byte planes per row.
			for row in 0..rows {
				let base = row * row_bytes;
				for idx in 1..row_bytes {
					bytes[base + idx] = bytes[base + idx].wrapping_add(bytes[base + idx - 1]);
				}
				let dst_row = row * row_width;
				for col in 0..row_width {
					let b0 = bytes[base + col];
					let b1 = bytes[base + row_width + col];
					let b2 = bytes[base + row_width * 2 + col];
					let b3 = bytes[base + row_width * 3 + col];
					out[dst_row + col] = f32::from_be_bytes([b0, b1, b2, b3]);
				}
			}
		}
		other => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported float32 TIFF predictor {other}"),
			));
		}
	}
	Ok(out)
}

/// Reads an explicit `[x0, y0, x1, y1)` pixel rectangle from a GeoTIFF using a pre-parsed header.
pub fn read_pixel_rect_from_reader<R: Read + Seek>(
	reader: &mut R,
	header: &GeoTiffHeader,
	x0: u32,
	y0: u32,
	x1: u32,
	y1: u32,
) -> io::Result<RasterWindow> {
	let x0 = x0.min(header.width);
	let x1 = x1.min(header.width);
	let y0 = y0.min(header.height);
	let y1 = y1.min(header.height);

	if x0 >= x1 || y0 >= y1 {
		return Ok(RasterWindow {
			width: 0,
			height: 0,
			x0,
			y0,
			crs: header.crs,
			scale_x: header.scale_x,
			scale_y: header.scale_y,
			origin_x: header.origin_x,
			origin_y: header.origin_y,
			pixels: Vec::new(),
		});
	}

	let win_w = (x1 - x0) as usize;
	let win_h = (y1 - y0) as usize;
	let mut pixels = vec![0u8; win_w * win_h];

	match &header.layout {
		Layout::Striped {
			rows_per_strip,
			offsets,
			byte_counts,
		} => {
			let first_strip = (y0 / rows_per_strip) as usize;
			let last_strip = ((y1 - 1) / rows_per_strip) as usize;
			for strip in first_strip..=last_strip {
				let byte_count = byte_counts[strip] as usize;
				if byte_count == 0 {
					continue;
				}
				let strip_y0 = (strip as u32) * rows_per_strip;
				let strip_rows = (*rows_per_strip).min(header.height - strip_y0) as usize;
				let raw = read_at(reader, offsets[strip], byte_count)?;
				let decoded = decode_block(
					&raw,
					header.compression,
					header.predictor,
					header.width as usize,
					strip_rows,
				)?;
				let copy_y0 = strip_y0.max(y0);
				let copy_y1 = (strip_y0 + strip_rows as u32).min(y1);
				for gy in copy_y0..copy_y1 {
					let src_row = (gy - strip_y0) as usize;
					let dst_row = (gy - y0) as usize;
					let src_start = src_row * header.width as usize + x0 as usize;
					let dst_start = dst_row * win_w;
					pixels[dst_start..dst_start + win_w].copy_from_slice(&decoded[src_start..src_start + win_w]);
				}
			}
		}
		Layout::Tiled {
			tile_width,
			tile_height,
			offsets,
			byte_counts,
		} => {
			let tiles_across = header.width.div_ceil(*tile_width);
			let tx0 = x0 / tile_width;
			let tx1 = (x1 - 1) / tile_width;
			let ty0 = y0 / tile_height;
			let ty1 = (y1 - 1) / tile_height;
			for ty in ty0..=ty1 {
				for tx in tx0..=tx1 {
					let idx = (ty * tiles_across + tx) as usize;
					let byte_count = byte_counts[idx] as usize;
					if byte_count == 0 {
						continue;
					}
					let raw = read_at(reader, offsets[idx], byte_count)?;
					let decoded = decode_block(
						&raw,
						header.compression,
						header.predictor,
						*tile_width as usize,
						*tile_height as usize,
					)?;
					let tile_x0 = tx * tile_width;
					let tile_y0 = ty * tile_height;
					let copy_x0 = tile_x0.max(x0);
					let copy_x1 = (tile_x0 + tile_width).min(x1);
					let copy_y0 = tile_y0.max(y0);
					let copy_y1 = (tile_y0 + tile_height).min(y1);
					let span = (copy_x1 - copy_x0) as usize;
					for gy in copy_y0..copy_y1 {
						let src_start = (gy - tile_y0) as usize * (*tile_width as usize) + (copy_x0 - tile_x0) as usize;
						let dst_start = (gy - y0) as usize * win_w + (copy_x0 - x0) as usize;
						pixels[dst_start..dst_start + span].copy_from_slice(&decoded[src_start..src_start + span]);
					}
				}
			}
		}
	}

	Ok(RasterWindow {
		width: win_w,
		height: win_h,
		x0,
		y0,
		crs: header.crs,
		scale_x: header.scale_x,
		scale_y: header.scale_y,
		origin_x: header.origin_x,
		origin_y: header.origin_y,
		pixels,
	})
}

/// Reads the pixel window intersecting `bounds` (`[west, south, east, north]` WGS84 degrees), or the full raster when
/// `bounds` is `None`.
pub fn read_window_from_reader<R: Read + Seek>(reader: &mut R, bounds: Option<[f64; 4]>) -> io::Result<RasterWindow> {
	let header = parse_header(reader)?;
	let (x0, y0, x1, y1) = header.bounds_to_pixel_rect(bounds);
	read_pixel_rect_from_reader(reader, &header, x0, y0, x1, y1)
}

/// Streams horizontal strip bands intersecting `bounds`, padding each read by `halo_rows` above and below so
/// neighborhood filters and non-maximum suppression stay exact across band borders while bounding peak RAM.
///
/// The callback receives `(window, core_y0, core_y1)` where `core_y0..core_y1` are global row indices owned by this
/// band (so `window.y0 <= core_y0` and `core_y1 <= window.y0 + window.height as u32`).
pub fn for_each_strip_band<R: Read + Seek, F>(
	reader: &mut R,
	bounds: Option<[f64; 4]>,
	band_rows: u32,
	halo_rows: u32,
	mut visit: F,
) -> io::Result<GeoTiffHeader>
where
	F: FnMut(RasterWindow, u32, u32) -> io::Result<()>,
{
	let header = parse_header(reader)?;
	let (x0, y0, x1, y1) = header.bounds_to_pixel_rect(bounds);
	if x0 >= x1 || y0 >= y1 {
		return Ok(header);
	}
	let step = band_rows.max(1);
	let mut core_y0 = y0;
	while core_y0 < y1 {
		let core_y1 = core_y0.saturating_add(step).min(y1);
		let read_y0 = core_y0.saturating_sub(halo_rows);
		let read_y1 = core_y1.saturating_add(halo_rows).min(header.height);
		let window = read_pixel_rect_from_reader(reader, &header, x0, read_y0, x1, read_y1)?;
		visit(window, core_y0, core_y1)?;
		core_y0 = core_y1;
	}
	Ok(header)
}

/// Reads the pixel window intersecting `bounds` from a local uint8 GeoTIFF file.
pub fn read_window(path: &Path, bounds: Option<[f64; 4]>) -> io::Result<RasterWindow> {
	let mut file = File::open(path)?;
	read_window_from_reader(&mut file, bounds)
}

/// Reads an explicit `[x0, y0, x1, y1)` pixel rectangle from an IEEE float32 GeoTIFF using a pre-parsed header.
pub fn read_f32_pixel_rect_from_reader<R: Read + Seek>(
	reader: &mut R,
	header: &GeoTiffHeader,
	x0: u32,
	y0: u32,
	x1: u32,
	y1: u32,
) -> io::Result<FloatRasterWindow> {
	if header.bits_per_sample != 32 || header.sample_format != 3 {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!(
				"expected 32-bit float GeoTIFF, got BitsPerSample={} SampleFormat={}",
				header.bits_per_sample, header.sample_format
			),
		));
	}

	let x0 = x0.min(header.width);
	let x1 = x1.min(header.width);
	let y0 = y0.min(header.height);
	let y1 = y1.min(header.height);

	if x0 >= x1 || y0 >= y1 {
		return Ok(FloatRasterWindow {
			width: 0,
			height: 0,
			x0,
			y0,
			crs: header.crs,
			scale_x: header.scale_x,
			scale_y: header.scale_y,
			origin_x: header.origin_x,
			origin_y: header.origin_y,
			pixels: Vec::new(),
		});
	}

	let win_w = (x1 - x0) as usize;
	let win_h = (y1 - y0) as usize;
	let mut pixels = vec![0.0f32; win_w * win_h];

	match &header.layout {
		Layout::Striped {
			rows_per_strip,
			offsets,
			byte_counts,
		} => {
			let first_strip = (y0 / rows_per_strip) as usize;
			let last_strip = ((y1 - 1) / rows_per_strip) as usize;
			for strip in first_strip..=last_strip {
				let byte_count = byte_counts[strip] as usize;
				if byte_count == 0 {
					continue;
				}
				let strip_y0 = (strip as u32) * rows_per_strip;
				let strip_rows = (*rows_per_strip).min(header.height - strip_y0) as usize;
				let raw = read_at(reader, offsets[strip], byte_count)?;
				let decoded = decode_f32_block(
					&raw,
					header.compression,
					header.predictor,
					header.little_endian,
					header.width as usize,
					strip_rows,
				)?;
				let copy_y0 = strip_y0.max(y0);
				let copy_y1 = (strip_y0 + strip_rows as u32).min(y1);
				for gy in copy_y0..copy_y1 {
					let src_row = (gy - strip_y0) as usize;
					let dst_row = (gy - y0) as usize;
					let src_start = src_row * header.width as usize + x0 as usize;
					let dst_start = dst_row * win_w;
					pixels[dst_start..dst_start + win_w].copy_from_slice(&decoded[src_start..src_start + win_w]);
				}
			}
		}
		Layout::Tiled {
			tile_width,
			tile_height,
			offsets,
			byte_counts,
		} => {
			let tiles_across = header.width.div_ceil(*tile_width);
			let tx0 = x0 / tile_width;
			let tx1 = (x1 - 1) / tile_width;
			let ty0 = y0 / tile_height;
			let ty1 = (y1 - 1) / tile_height;
			for ty in ty0..=ty1 {
				for tx in tx0..=tx1 {
					let idx = (ty * tiles_across + tx) as usize;
					let byte_count = byte_counts[idx] as usize;
					if byte_count == 0 {
						continue;
					}
					let raw = read_at(reader, offsets[idx], byte_count)?;
					let decoded = decode_f32_block(
						&raw,
						header.compression,
						header.predictor,
						header.little_endian,
						*tile_width as usize,
						*tile_height as usize,
					)?;
					let tile_x0 = tx * tile_width;
					let tile_y0 = ty * tile_height;
					let copy_x0 = tile_x0.max(x0);
					let copy_x1 = (tile_x0 + tile_width).min(x1);
					let copy_y0 = tile_y0.max(y0);
					let copy_y1 = (tile_y0 + tile_height).min(y1);
					let span = (copy_x1 - copy_x0) as usize;
					for gy in copy_y0..copy_y1 {
						let src_start = (gy - tile_y0) as usize * (*tile_width as usize) + (copy_x0 - tile_x0) as usize;
						let dst_start = (gy - y0) as usize * win_w + (copy_x0 - x0) as usize;
						pixels[dst_start..dst_start + span].copy_from_slice(&decoded[src_start..src_start + span]);
					}
				}
			}
		}
	}

	Ok(FloatRasterWindow {
		width: win_w,
		height: win_h,
		x0,
		y0,
		crs: header.crs,
		scale_x: header.scale_x,
		scale_y: header.scale_y,
		origin_x: header.origin_x,
		origin_y: header.origin_y,
		pixels,
	})
}

/// Reads an IEEE float32 window intersecting `bounds` from a reader.
pub fn read_f32_window_from_reader<R: Read + Seek>(
	reader: &mut R,
	bounds: Option<[f64; 4]>,
) -> io::Result<FloatRasterWindow> {
	let header = parse_header(reader)?;
	let (x0, y0, x1, y1) = header.bounds_to_pixel_rect(bounds);
	read_f32_pixel_rect_from_reader(reader, &header, x0, y0, x1, y1)
}

/// Reads an IEEE float32 window intersecting `bounds` from a local GeoTIFF file.
pub fn read_f32_window(path: &Path, bounds: Option<[f64; 4]>) -> io::Result<FloatRasterWindow> {
	let mut file = File::open(path)?;
	read_f32_window_from_reader(&mut file, bounds)
}

#[cfg(test)]
mod tests {
	use std::io::Cursor;

	use flate2::write::ZlibEncoder;
	use flate2::Compression;
	use std::io::Write as _;

	use super::*;

	/// Builds a minimal valid Classic GeoTIFF (EPSG:4326, striped Deflate + predictor 2) in memory.
	fn build_synthetic_striped_geotiff(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
		let mut encoded = pixels.to_vec();
		for row in 0..height as usize {
			let base = row * width as usize;
			for col in (1..width as usize).rev() {
				encoded[base + col] = encoded[base + col].wrapping_sub(encoded[base + col - 1]);
			}
		}
		let mut zlib = ZlibEncoder::new(Vec::new(), Compression::default());
		zlib.write_all(&encoded).unwrap();
		let compressed = zlib.finish().unwrap();

		let mut out = Vec::new();
		out.extend_from_slice(b"II");
		out.extend_from_slice(&42u16.to_le_bytes());
		out.extend_from_slice(&8u32.to_le_bytes()); // IFD at offset 8

		let num_entries: u16 = 11;
		let data_start = 8 + 2 + u32::from(num_entries) * 12 + 4;
		let scale_offset = data_start;
		let tie_offset = scale_offset + 24;
		let strip_offset = tie_offset + 48;

		out.extend_from_slice(&num_entries.to_le_bytes());
		let mut write_entry = |tag: u16, ty: u16, count: u32, val: u32| {
			out.extend_from_slice(&tag.to_le_bytes());
			out.extend_from_slice(&ty.to_le_bytes());
			out.extend_from_slice(&count.to_le_bytes());
			out.extend_from_slice(&val.to_le_bytes());
		};
		write_entry(256, 4, 1, width);
		write_entry(257, 4, 1, height);
		write_entry(258, 3, 1, 8);
		write_entry(259, 3, 1, 8);
		write_entry(273, 4, 1, strip_offset);
		write_entry(278, 4, 1, height);
		write_entry(279, 4, 1, compressed.len() as u32);
		write_entry(317, 3, 1, 2);
		write_entry(339, 3, 1, 1);
		write_entry(33550, 12, 3, scale_offset);
		write_entry(33922, 12, 6, tie_offset);
		out.extend_from_slice(&0u32.to_le_bytes()); // next IFD

		for v in [0.001f64, 0.001, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		for v in [0.0f64, 0.0, 0.0, -74.0, 41.0, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		out.extend_from_slice(&compressed);
		out
	}

	#[test]
	fn striped_deflate_predictor2_geotiff_reads_subwindow() {
		let mut pixels = Vec::new();
		for y in 0..8u8 {
			for x in 0..8u8 {
				pixels.push(y * 10 + x);
			}
		}
		let tiff = build_synthetic_striped_geotiff(8, 8, &pixels);
		let mut cursor = Cursor::new(tiff);
		// Full raster covers [-74.0, 40.992, -73.992, 41.0]. Ask for pixels x in 2..6, y in 1..5.
		let win = read_window_from_reader(&mut cursor, Some([-73.998, 40.995, -73.994, 40.999])).unwrap();
		assert_eq!((win.x0, win.y0, win.width, win.height), (2, 1, 4, 4));
		assert_eq!(win.get(0, 0), 12);
		assert_eq!(win.get(3, 3), 45);
	}

	#[test]
	fn epsg3857_round_trips_brooklyn() {
		let (mx, my) = lon_lat_to_3857(-73.968, 40.663);
		let (lon, lat) = epsg3857_to_lon_lat(mx, my);
		assert!((lon - -73.968).abs() < 1e-9);
		assert!((lat - 40.663).abs() < 1e-9);
	}

	#[test]
	fn strip_band_streaming_supplies_halo_rows_around_core_slices() {
		let mut pixels = Vec::new();
		for y in 0..10u8 {
			for x in 0..6u8 {
				pixels.push(y * 10 + x);
			}
		}
		let tiff = build_synthetic_striped_geotiff(6, 10, &pixels);
		let mut cursor = Cursor::new(tiff);
		let mut bands = Vec::new();
		for_each_strip_band(&mut cursor, None, 4, 2, |win, core_y0, core_y1| {
			bands.push((
				win.y0,
				win.height,
				core_y0,
				core_y1,
				win.get(0, (core_y0 - win.y0) as usize),
			));
			Ok(())
		})
		.unwrap();
		assert_eq!(bands, vec![(0, 6, 0, 4, 0), (2, 8, 4, 8, 40), (6, 4, 8, 10, 80)]);
	}

	#[test]
	fn parse_header_rejects_unrecognized_projected_crs() {
		let pixels = vec![0u8; 4];
		let mut out = Vec::new();
		out.extend_from_slice(b"II");
		out.extend_from_slice(&42u16.to_le_bytes());
		out.extend_from_slice(&8u32.to_le_bytes());
		let num_entries: u16 = 11;
		let data_start = 8 + 2 + u32::from(num_entries) * 12 + 4;
		let scale_offset = data_start;
		let tie_offset = scale_offset + 24;
		let gk_offset = tie_offset + 48;
		let strip_offset = gk_offset + 16;

		out.extend_from_slice(&num_entries.to_le_bytes());
		let mut write_entry = |tag: u16, ty: u16, count: u32, val: u32| {
			out.extend_from_slice(&tag.to_le_bytes());
			out.extend_from_slice(&ty.to_le_bytes());
			out.extend_from_slice(&count.to_le_bytes());
			out.extend_from_slice(&val.to_le_bytes());
		};
		write_entry(256, 4, 1, 2);
		write_entry(257, 4, 1, 2);
		write_entry(258, 3, 1, 8);
		write_entry(259, 3, 1, 1);
		write_entry(273, 4, 1, strip_offset);
		write_entry(278, 4, 1, 2);
		write_entry(279, 4, 1, 4);
		write_entry(33550, 12, 3, scale_offset);
		write_entry(33922, 12, 6, tie_offset);
		write_entry(34735, 3, 8, gk_offset);
		write_entry(339, 3, 1, 1);
		out.extend_from_slice(&0u32.to_le_bytes());

		for v in [1.0f64, 1.0, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		for v in [0.0f64, 0.0, 0.0, 500_000.0, 4_500_000.0, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		// GeoKeyDirectory: version 1, rev 1.0, 1 key: ProjectedCSTypeGeoKey (3072) = EPSG:32618 (UTM 18N).
		for v in [1u16, 1, 0, 1, 3072, 0, 1, 32618] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		out.extend_from_slice(&pixels);

		let mut cursor = Cursor::new(out);
		let err = parse_header(&mut cursor).unwrap_err();
		assert!(err.to_string().contains("32618"), "unexpected error: {err}");
	}

	#[test]
	fn float32_deflate_predictor3_decodes_exact_elevations() {
		let width = 4u32;
		let height = 3u32;
		let values: Vec<f32> = vec![
			10.5, 250.25, 1420.0, 3055.5, // row 0 (Haleakala summit)
			-5.0, 0.0, 812.75, 2100.125, // row 1
			42.0, 99.5, 1234.5, 2549.0, // row 2 (Mount St. Helens)
		];
		let mut encoded = vec![0u8; (width * height * 4) as usize];
		let row_bytes = (width * 4) as usize;
		for row in 0..height as usize {
			let base = row * row_bytes;
			for col in 0..width as usize {
				let be = values[row * width as usize + col].to_be_bytes();
				encoded[base + col] = be[0];
				encoded[base + width as usize + col] = be[1];
				encoded[base + width as usize * 2 + col] = be[2];
				encoded[base + width as usize * 3 + col] = be[3];
			}
			for idx in (1..row_bytes).rev() {
				encoded[base + idx] = encoded[base + idx].wrapping_sub(encoded[base + idx - 1]);
			}
		}
		let mut zlib = ZlibEncoder::new(Vec::new(), Compression::default());
		zlib.write_all(&encoded).unwrap();
		let compressed = zlib.finish().unwrap();

		let mut out = Vec::new();
		out.extend_from_slice(b"II");
		out.extend_from_slice(&42u16.to_le_bytes());
		out.extend_from_slice(&8u32.to_le_bytes());

		let num_entries: u16 = 11;
		let data_start = 8 + 2 + u32::from(num_entries) * 12 + 4;
		let scale_offset = data_start;
		let tie_offset = scale_offset + 24;
		let strip_offset = tie_offset + 48;

		out.extend_from_slice(&num_entries.to_le_bytes());
		let mut write_entry = |tag: u16, ty: u16, count: u32, val: u32| {
			out.extend_from_slice(&tag.to_le_bytes());
			out.extend_from_slice(&ty.to_le_bytes());
			out.extend_from_slice(&count.to_le_bytes());
			out.extend_from_slice(&val.to_le_bytes());
		};
		write_entry(256, 4, 1, width);
		write_entry(257, 4, 1, height);
		write_entry(258, 3, 1, 32);
		write_entry(259, 3, 1, 8);
		write_entry(273, 4, 1, strip_offset);
		write_entry(278, 4, 1, height);
		write_entry(279, 4, 1, compressed.len() as u32);
		write_entry(317, 3, 1, 3);
		write_entry(339, 3, 1, 3);
		write_entry(33550, 12, 3, scale_offset);
		write_entry(33922, 12, 6, tie_offset);
		out.extend_from_slice(&0u32.to_le_bytes());

		for v in [0.001f64, 0.001, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		for v in [0.0f64, 0.0, 0.0, -156.5, 21.0, 0.0] {
			out.extend_from_slice(&v.to_le_bytes());
		}
		out.extend_from_slice(&compressed);

		let mut cursor = Cursor::new(out);
		let win = read_f32_window_from_reader(&mut cursor, None).unwrap();
		assert_eq!(win.pixels, values);
	}
}
