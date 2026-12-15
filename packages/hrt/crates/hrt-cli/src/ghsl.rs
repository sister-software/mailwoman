// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Reads the EU JRC Global Human Settlement Layer `GHS_SMOD` 1 km Degree of Urbanization GeoTIFF
//! (`ESRI:54009` World Mollweide, 16-bit tiled BigTIFF with TIFF LZW compression) into H3 settlement salience maps.
//!
//! Uses a closed-form inverse Mollweide projection (`R = 6_371_007.181 m`) and decodes all tiles in parallel with
//! `rayon`, requiring no external GDAL, PROJ, or TIFF crate dependency.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io;
use std::path::Path;

use h3o::{LatLng, Resolution};
use rayon::prelude::*;

/// Authalic sphere radius used by `ESRI:54009` World Mollweide (meters).
const MOLLWEIDE_R: f64 = 6_371_007.181;

/// Maps a `GHS_SMOD` R2023A Degree of Urbanization class code to its Value-by-Alpha settlement weight `sal in [0, 1]`.
///
/// Water (`10`), very low-density rural (`11`), and nodata (`-200`) return `0.0` so uninhabited land stays clear.
pub fn smod_weight(class: i16) -> f64 {
	match class {
		30 => 1.00, // Urban center
		23 => 0.88, // Dense urban cluster
		22 => 0.78, // Semi-dense urban cluster
		21 => 0.68, // Suburban / peri-urban
		13 => 0.55, // Rural cluster
		12 => 0.32, // Low-density rural
		_ => 0.0,
	}
}

/// Closed-form inverse Mollweide projection (`ESRI:54009` `(x, y)` meters to `(lat, lon)` degrees).
pub fn inverse_mollweide(x: f64, y: f64) -> Option<(f64, f64)> {
	let r_sqrt2 = MOLLWEIDE_R * std::f64::consts::SQRT_2;
	let sin_theta = y / r_sqrt2;
	if !(-1.0..=1.0).contains(&sin_theta) {
		return None;
	}
	let theta = sin_theta.asin();
	let cos_theta = theta.cos();
	if cos_theta.abs() < 1e-12 {
		return None;
	}
	let sin_lat = (2.0 * theta + (2.0 * theta).sin()) / std::f64::consts::PI;
	if !(-1.0..=1.0).contains(&sin_lat) {
		return None;
	}
	let lat = sin_lat.asin().to_degrees();
	let lon = ((std::f64::consts::PI * x) / (2.0 * r_sqrt2 * cos_theta)).to_degrees();
	if !(-180.0..=180.0).contains(&lon) || !(-90.0..=90.0).contains(&lat) {
		return None;
	}
	Some((lat, lon))
}

/// Decodes a TIFF 6.0 MSB-first LZW stream (compression = 5, early-change code width 9..12 bits).
pub fn decode_tiff_lzw(input: &[u8], out: &mut Vec<u8>) -> io::Result<()> {
	const CLEAR: usize = 256;
	const EOI: usize = 257;
	const FIRST_CODE: usize = 258;
	const MAX_CODES: usize = 4096;

	out.clear();
	let mut bit_pos: usize = 0;
	let total_bits = input.len() * 8;

	let read_bits = |pos: &mut usize, width: usize| -> Option<usize> {
		if *pos + width > total_bits {
			return None;
		}
		let mut acc: usize = 0;
		let mut rem = width;
		while rem > 0 {
			let byte_idx = *pos >> 3;
			let bit_in_byte = *pos & 7;
			let avail = 8 - bit_in_byte;
			let take = rem.min(avail);
			let shift = avail - take;
			let mask = (1usize << take) - 1;
			acc = (acc << take) | (((input[byte_idx] as usize) >> shift) & mask);
			*pos += take;
			rem -= take;
		}
		Some(acc)
	};

	let mut prefix = [0u16; MAX_CODES];
	let mut suffix = [0u8; MAX_CODES];
	let mut stack = Vec::with_capacity(MAX_CODES);

	let mut code_width = 9usize;
	let mut next_code = FIRST_CODE;
	let mut prev_code: Option<usize> = None;
	let mut prev_first_byte = 0u8;

	while let Some(code) = read_bits(&mut bit_pos, code_width) {
		if code == EOI {
			break;
		}
		if code == CLEAR {
			code_width = 9;
			next_code = FIRST_CODE;
			prev_code = None;
			continue;
		}

		stack.clear();
		let first_byte = if code < 256 {
			stack.push(code as u8);
			code as u8
		} else if code < next_code {
			let mut cur = code;
			while cur >= 256 {
				stack.push(suffix[cur]);
				cur = prefix[cur] as usize;
			}
			let first = cur as u8;
			stack.push(first);
			first
		} else if code == next_code {
			let Some(prev) = prev_code else {
				return Err(io::Error::new(
					io::ErrorKind::InvalidData,
					"LZW KwKwK code before previous code",
				));
			};
			stack.push(prev_first_byte);
			let mut cur = prev;
			while cur >= 256 {
				stack.push(suffix[cur]);
				cur = prefix[cur] as usize;
			}
			let first = cur as u8;
			stack.push(first);
			first
		} else {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("LZW out-of-range code {code} (next {next_code})"),
			));
		};

		for &b in stack.iter().rev() {
			out.push(b);
		}

		if let Some(prev) = prev_code {
			if next_code < MAX_CODES {
				prefix[next_code] = prev as u16;
				suffix[next_code] = first_byte;
				next_code += 1;
				// TIFF LZW early-change: widen at 511, 1023, 2047.
				if (next_code == 511 || next_code == 1023 || next_code == 2047) && code_width < 12 {
					code_width += 1;
				}
			}
		}

		prev_code = Some(code);
		prev_first_byte = first_byte;
	}

	Ok(())
}

struct TiledTiffMeta {
	width: usize,
	height: usize,
	bits_per_sample: u16,
	compression: u16,
	predictor: u16,
	tile_width: usize,
	tile_height: usize,
	tile_offsets: Vec<u64>,
	tile_byte_counts: Vec<u64>,
	scale_x: f64,
	scale_y: f64,
	origin_x: f64,
	origin_y: f64,
}

fn read_u16(buf: &[u8], off: usize, le: bool) -> io::Result<u16> {
	let slice: [u8; 2] = buf
		.get(off..off + 2)
		.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF u16 out of bounds"))?
		.try_into()
		.unwrap();
	Ok(if le {
		u16::from_le_bytes(slice)
	} else {
		u16::from_be_bytes(slice)
	})
}

fn read_u32(buf: &[u8], off: usize, le: bool) -> io::Result<u32> {
	let slice: [u8; 4] = buf
		.get(off..off + 4)
		.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF u32 out of bounds"))?
		.try_into()
		.unwrap();
	Ok(if le {
		u32::from_le_bytes(slice)
	} else {
		u32::from_be_bytes(slice)
	})
}

fn read_u64(buf: &[u8], off: usize, le: bool) -> io::Result<u64> {
	let slice: [u8; 8] = buf
		.get(off..off + 8)
		.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF u64 out of bounds"))?
		.try_into()
		.unwrap();
	Ok(if le {
		u64::from_le_bytes(slice)
	} else {
		u64::from_be_bytes(slice)
	})
}

fn read_f64(buf: &[u8], off: usize, le: bool) -> io::Result<f64> {
	let slice: [u8; 8] = buf
		.get(off..off + 8)
		.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF f64 out of bounds"))?
		.try_into()
		.unwrap();
	Ok(if le {
		f64::from_le_bytes(slice)
	} else {
		f64::from_be_bytes(slice)
	})
}

fn read_int_array(buf: &[u8], field_type: u16, count: usize, val_off: u64, le: bool) -> io::Result<Vec<u64>> {
	let elem_size = match field_type {
		3 => 2usize,  // SHORT
		4 => 4usize,  // LONG
		16 => 8usize, // LONG8
		other => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported TIFF integer array type {other}"),
			));
		}
	};
	let mut out = Vec::with_capacity(count);
	let base = val_off as usize;
	for i in 0..count {
		let off = base + i * elem_size;
		let v = match elem_size {
			2 => u64::from(read_u16(buf, off, le)?),
			4 => u64::from(read_u32(buf, off, le)?),
			8 => read_u64(buf, off, le)?,
			_ => unreachable!(),
		};
		out.push(v);
	}
	Ok(out)
}

fn parse_tiff_meta(buf: &[u8]) -> io::Result<(bool, TiledTiffMeta)> {
	if buf.len() < 16 {
		return Err(io::Error::new(io::ErrorKind::InvalidData, "TIFF file too short"));
	}
	let le = match &buf[0..2] {
		b"II" => true,
		b"MM" => false,
		_ => return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid TIFF byte order")),
	};
	let magic = read_u16(buf, 2, le)?;
	let is_big = match magic {
		42 => false,
		43 => true,
		_ => {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				format!("unsupported TIFF magic {magic}"),
			))
		}
	};

	let (entry_count, entries_start, entry_stride) = if is_big {
		let ifd_off = read_u64(buf, 8, le)? as usize;
		let count = read_u64(buf, ifd_off, le)? as usize;
		(count, ifd_off + 8, 20usize)
	} else {
		let ifd_off = read_u32(buf, 4, le)? as usize;
		let count = usize::from(read_u16(buf, ifd_off, le)?);
		(count, ifd_off + 2, 12usize)
	};

	let mut width = 0usize;
	let mut height = 0usize;
	let mut bits_per_sample = 8u16;
	let mut compression = 1u16;
	let mut predictor = 1u16;
	let mut tile_width = 0usize;
	let mut tile_height = 0usize;
	let mut tile_offsets = Vec::new();
	let mut tile_byte_counts = Vec::new();
	let mut scale_x = 1000.0;
	let mut scale_y = 1000.0;
	let mut origin_x = -18_041_000.0;
	let mut origin_y = 9_000_000.0;

	for i in 0..entry_count {
		let off = entries_start + i * entry_stride;
		let tag = read_u16(buf, off, le)?;
		let field_type = read_u16(buf, off + 2, le)?;
		let (count, val_off, inline_u64) = if is_big {
			let c = read_u64(buf, off + 4, le)? as usize;
			let raw_val = read_u64(buf, off + 12, le)?;
			let scalar = match field_type {
				3 => u64::from(read_u16(buf, off + 12, le)?),
				4 => u64::from(read_u32(buf, off + 12, le)?),
				_ => raw_val,
			};
			(c, raw_val, scalar)
		} else {
			let c = read_u32(buf, off + 4, le)? as usize;
			let raw_val = u64::from(read_u32(buf, off + 8, le)?);
			let scalar = match field_type {
				3 => u64::from(read_u16(buf, off + 8, le)?),
				_ => raw_val,
			};
			(c, raw_val, scalar)
		};

		match tag {
			256 => width = inline_u64 as usize,
			257 => height = inline_u64 as usize,
			258 => bits_per_sample = inline_u64 as u16,
			259 => compression = inline_u64 as u16,
			317 => predictor = inline_u64 as u16,
			322 => tile_width = inline_u64 as usize,
			323 => tile_height = inline_u64 as usize,
			324 => tile_offsets = read_int_array(buf, field_type, count, val_off, le)?,
			325 => tile_byte_counts = read_int_array(buf, field_type, count, val_off, le)?,
			33550 if count >= 2 => {
				scale_x = read_f64(buf, val_off as usize, le)?;
				scale_y = read_f64(buf, val_off as usize + 8, le)?;
			}
			33922 if count >= 6 => {
				origin_x = read_f64(buf, val_off as usize + 24, le)?;
				origin_y = read_f64(buf, val_off as usize + 32, le)?;
			}
			_ => {}
		}
	}

	if width == 0 || height == 0 || tile_width == 0 || tile_height == 0 {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			"TIFF is missing tiled raster dimensions",
		));
	}

	Ok((
		le,
		TiledTiffMeta {
			width,
			height,
			bits_per_sample,
			compression,
			predictor,
			tile_width,
			tile_height,
			tile_offsets,
			tile_byte_counts,
			scale_x,
			scale_y,
			origin_x,
			origin_y,
		},
	))
}

/// Per-cell settlement salience maps at coarse (`res 6`) and local (`res 7`, storing `(weight, smod_class)`) scale.
pub type SalienceMaps = (HashMap<u64, f64>, HashMap<u64, (f64, u8)>);

/// Decodes the GHSL `GHS_SMOD` GeoTIFF in parallel and bins settled pixels (`class >= 12`) into `domain_res` (`res 6`)
/// and `local_res` (`res 7`) H3 salience maps.
pub fn load_ghs_smod_maps(path: &Path, domain_res: Resolution, local_res: Resolution) -> io::Result<SalienceMaps> {
	let buf = fs::read(path).map_err(|error| io::Error::other(format!("{}: {error}", path.display())))?;
	let (le, meta) = parse_tiff_meta(&buf)?;
	if meta.bits_per_sample != 16 && meta.bits_per_sample != 8 {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!(
				"{}: unsupported bits_per_sample {}",
				path.display(),
				meta.bits_per_sample
			),
		));
	}
	if meta.compression != 1 && meta.compression != 5 {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("{}: unsupported TIFF compression {}", path.display(), meta.compression),
		));
	}
	if meta.predictor != 1 {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("{}: unsupported TIFF predictor {}", path.display(), meta.predictor),
		));
	}

	let tiles_across = meta.width.div_ceil(meta.tile_width);
	let num_tiles = meta.tile_offsets.len().min(meta.tile_byte_counts.len());

	let per_tile: io::Result<Vec<SalienceMaps>> = (0..num_tiles)
		.into_par_iter()
		.map(|tile_idx| {
			let off = meta.tile_offsets[tile_idx] as usize;
			let len = meta.tile_byte_counts[tile_idx] as usize;
			let mut domain_local: HashMap<u64, f64> = HashMap::new();
			let mut fine_local: HashMap<u64, (f64, u8)> = HashMap::new();
			if len == 0 {
				return Ok((domain_local, fine_local));
			}
			let compressed = buf
				.get(off..off + len)
				.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF tile slice out of bounds"))?;
			let mut decoded =
				Vec::with_capacity(meta.tile_width * meta.tile_height * usize::from(meta.bits_per_sample / 8));
			if meta.compression == 5 {
				decode_tiff_lzw(compressed, &mut decoded)?;
			} else {
				decoded.extend_from_slice(compressed);
			}

			let tx = tile_idx % tiles_across;
			let ty = tile_idx / tiles_across;
			let x0 = tx * meta.tile_width;
			let y0 = ty * meta.tile_height;
			let valid_w = meta.tile_width.min(meta.width.saturating_sub(x0));
			let valid_h = meta.tile_height.min(meta.height.saturating_sub(y0));
			let bps = usize::from(meta.bits_per_sample / 8);

			for py in 0..valid_h {
				let row_off = py * meta.tile_width * bps;
				let world_y = meta.origin_y - ((y0 + py) as f64 + 0.5) * meta.scale_y;
				for px in 0..valid_w {
					let idx = row_off + px * bps;
					if idx + bps > decoded.len() {
						break;
					}
					let class = if bps == 2 {
						let bytes = [decoded[idx], decoded[idx + 1]];
						if le {
							i16::from_le_bytes(bytes)
						} else {
							i16::from_be_bytes(bytes)
						}
					} else {
						i16::from(decoded[idx])
					};
					let weight = smod_weight(class);
					if weight <= 0.0 {
						continue;
					}
					let world_x = meta.origin_x + ((x0 + px) as f64 + 0.5) * meta.scale_x;
					let Some((lat, lon)) = inverse_mollweide(world_x, world_y) else {
						continue;
					};
					let Ok(ll) = LatLng::new(lat, lon) else {
						continue;
					};
					let dcell = u64::from(ll.to_cell(domain_res));
					domain_local
						.entry(dcell)
						.and_modify(|prev| {
							if weight > *prev {
								*prev = weight;
							}
						})
						.or_insert(weight);

					let lcell = u64::from(ll.to_cell(local_res));
					let cls = class as u8;
					fine_local
						.entry(lcell)
						.and_modify(|prev| {
							if weight > prev.0 {
								*prev = (weight, cls);
							}
						})
						.or_insert((weight, cls));
				}
			}
			Ok((domain_local, fine_local))
		})
		.collect();

	let mut domain_sal: HashMap<u64, f64> = HashMap::new();
	let mut local_sal: HashMap<u64, (f64, u8)> = HashMap::new();
	for (d, l) in per_tile? {
		for (k, v) in d {
			domain_sal
				.entry(k)
				.and_modify(|prev| {
					if v > *prev {
						*prev = v;
					}
				})
				.or_insert(v);
		}
		for (k, v) in l {
			local_sal
				.entry(k)
				.and_modify(|prev| {
					if v.0 > prev.0 {
						*prev = v;
					}
				})
				.or_insert(v);
		}
	}

	Ok((domain_sal, local_sal))
}

/// Reads a `GHS_SMOD` 1 km GeoTIFF and returns every Bing `z9` quadkey containing at least one pixel with
/// `class >= min_smod_class`, paired with an `8x8` `u64` bitmask of the `z12` sub-tiles (`bit = sub_y * 8 + sub_x`)
/// touched by those pixels (padded by `pad_deg` degrees so urban perimeter parks are not clipped at `z12` borders).
pub fn read_smod_populated_quadkey_masks(
	path: &Path,
	min_smod_class: i16,
	pad_deg: f64,
) -> io::Result<BTreeMap<String, u64>> {
	let buf = fs::read(path)?;
	let (le, meta) = parse_tiff_meta(&buf)?;
	let tiles_across = meta.width.div_ceil(meta.tile_width);
	let num_tiles = meta.tile_offsets.len().min(meta.tile_byte_counts.len());
	let pad = pad_deg.max(0.0);

	let per_tile: io::Result<Vec<HashMap<(u32, u32), u64>>> = (0..num_tiles)
		.into_par_iter()
		.map(|tile_idx| {
			let off = meta.tile_offsets[tile_idx] as usize;
			let len = meta.tile_byte_counts[tile_idx] as usize;
			let mut local: HashMap<(u32, u32), u64> = HashMap::new();
			if len == 0 {
				return Ok(local);
			}
			let compressed = buf
				.get(off..off + len)
				.ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "TIFF tile slice out of bounds"))?;
			let mut decoded =
				Vec::with_capacity(meta.tile_width * meta.tile_height * usize::from(meta.bits_per_sample / 8));
			if meta.compression == 5 {
				decode_tiff_lzw(compressed, &mut decoded)?;
			} else {
				decoded.extend_from_slice(compressed);
			}

			let tx = tile_idx % tiles_across;
			let ty = tile_idx / tiles_across;
			let x0 = tx * meta.tile_width;
			let y0 = ty * meta.tile_height;
			let valid_w = meta.tile_width.min(meta.width.saturating_sub(x0));
			let valid_h = meta.tile_height.min(meta.height.saturating_sub(y0));
			let bps = usize::from(meta.bits_per_sample / 8);
			let n12 = f64::from(1u32 << 12);
			let max_t12 = (1i64 << 12) - 1;
			let lat_to_t12 = |lat: f64| -> u32 {
				let rad = lat.clamp(-85.051_128_779_806_59, 85.051_128_779_806_59).to_radians();
				(((1.0 - (rad.tan() + 1.0 / rad.cos()).ln() / std::f64::consts::PI) * 0.5 * n12).floor() as i64)
					.clamp(0, max_t12) as u32
			};
			let lon_to_t12 =
				|lon: f64| -> u32 { (((lon + 180.0) / 360.0 * n12).floor() as i64).clamp(0, max_t12) as u32 };

			for py in 0..valid_h {
				let row_off = py * meta.tile_width * bps;
				let world_y = meta.origin_y - ((y0 + py) as f64 + 0.5) * meta.scale_y;
				for px in 0..valid_w {
					let idx = row_off + px * bps;
					if idx + bps > decoded.len() {
						break;
					}
					let class = if bps == 2 {
						let bytes = [decoded[idx], decoded[idx + 1]];
						if le {
							i16::from_le_bytes(bytes)
						} else {
							i16::from_be_bytes(bytes)
						}
					} else {
						i16::from(decoded[idx])
					};
					if class < min_smod_class {
						continue;
					}
					let world_x = meta.origin_x + ((x0 + px) as f64 + 0.5) * meta.scale_x;
					let Some((lat, lon)) = inverse_mollweide(world_x, world_y) else {
						continue;
					};
					if !(-85.051_128_779_806_59..=85.051_128_779_806_59).contains(&lat) {
						continue;
					}
					let t12_x0 = lon_to_t12((lon - pad).max(-180.0));
					let t12_x1 = lon_to_t12((lon + pad).min(179.999_999));
					let t12_y0 = lat_to_t12(lat + pad);
					let t12_y1 = lat_to_t12(lat - pad);
					for t12_y in t12_y0..=t12_y1 {
						let qy = t12_y >> 3;
						let sub_y = t12_y & 7;
						for t12_x in t12_x0..=t12_x1 {
							let qx = t12_x >> 3;
							let sub_x = t12_x & 7;
							let bit = 1u64 << (sub_y * 8 + sub_x);
							*local.entry((qx, qy)).or_insert(0) |= bit;
						}
					}
				}
			}
			Ok(local)
		})
		.collect();

	let mut masks: BTreeMap<String, u64> = BTreeMap::new();
	for map in per_tile? {
		for ((qx, qy), mask) in map {
			let qk = hrt_sources::canopy::tile_to_quadkey(qx, qy, 9);
			*masks.entry(qk).or_insert(0) |= mask;
		}
	}
	Ok(masks)
}

/// Reads a `GHS_SMOD` 1 km GeoTIFF and returns every Bing `z9` quadkey containing at least one pixel with
/// `class >= min_smod_class` (`12` = low-density rural and up; `11` = very low-density rural and up).
#[allow(dead_code)]
pub fn read_smod_populated_quadkeys(path: &Path, min_smod_class: i16) -> io::Result<BTreeSet<String>> {
	Ok(read_smod_populated_quadkey_masks(path, min_smod_class, 0.0)?
		.into_keys()
		.collect())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn inverse_mollweide_maps_origin_and_poles_cleanly() {
		let (lat0, lon0) = inverse_mollweide(0.0, 0.0).unwrap();
		assert!(lat0.abs() < 1e-9);
		assert!(lon0.abs() < 1e-9);
		// Outside the projection ellipse returns None.
		assert!(inverse_mollweide(18_000_000.0, 8_000_000.0).is_none());
	}

	#[test]
	fn smod_weights_order_urban_above_rural_and_drop_water() {
		assert_eq!(smod_weight(10), 0.0);
		assert_eq!(smod_weight(11), 0.0);
		assert_eq!(smod_weight(-200), 0.0);
		assert!(smod_weight(12) > 0.0);
		assert!(smod_weight(12) < smod_weight(13));
		assert!(smod_weight(21) < smod_weight(30));
		assert_eq!(smod_weight(30), 1.0);
	}

	#[test]
	fn decodes_tiff_lzw_clear_literals_and_eoi() {
		// 9-bit MSB-first codes: CLEAR (256), 'A' (65), 'B' (66), 'A' (65), 'B' (66) via code 258, EOI (257).
		let codes: &[usize] = &[256, 65, 66, 258, 257];
		let mut bits = Vec::new();
		for &code in codes {
			for b in (0..9).rev() {
				bits.push(((code >> b) & 1) as u8);
			}
		}
		let mut packed = Vec::new();
		for chunk in bits.chunks(8) {
			let mut byte = 0u8;
			for (i, &bit) in chunk.iter().enumerate() {
				byte |= bit << (7 - i);
			}
			packed.push(byte);
		}
		let mut out = Vec::new();
		decode_tiff_lzw(&packed, &mut out).unwrap();
		assert_eq!(out, b"ABAB");
	}
}
