// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from the basemaps fork's feature/Smoothing.java (BSD-3-Clause, Protomaps).

//! Rounding road corners with three capped passes of Chaikin's algorithm.
//!
//! Each pass replaces every interior vertex with two points, one on each adjoining segment, a quarter of the way along
//! it but never more than 6 meters from the vertex. End vertices stay where they are, so junctions stay connected.

use std::f64::consts::PI;

use hrt_e::Value;
use hrt_render::commands::encode_geometry;
use hrt_render::geom::{ring_signed_area, Geom, GeometryType, Line, Polygon, Xy};
use hrt_render::java_math;

use crate::merge::decode;
use crate::TileFeature;

/// The farthest a replacement point sits from the vertex it replaces, in meters.
const MAX_INSET_METERS: f64 = 6.0;
const PASSES: usize = 3;
/// Meters per world unit at the equator.
const EQUATOR_METERS: f64 = 40_075_016.686;

// The Java functions are used where Java calls them: a last-bit difference in a smoothed point can change the vertex
// a later simplification keeps.
fn max_inset_world_units(world_y: f64) -> f64 {
	let latitude = java_math::atan(java_math::sinh(PI * (1.0 - 2.0 * world_y)));
	MAX_INSET_METERS / (EQUATOR_METERS * latitude.cos())
}

fn towards(from: Xy, to: Xy, max_inset: f64) -> Xy {
	let dx = to[0] - from[0];
	let dy = to[1] - from[1];
	let length = java_math::hypot(dx, dy);
	if length == 0.0 {
		return from;
	}
	let distance = (length * 0.25).min(max_inset);
	[from[0] + dx / length * distance, from[1] + dy / length * distance]
}

fn smooth(line: &[Xy]) -> Vec<Xy> {
	if line.len() < 3 {
		return line.to_vec();
	}
	let max_inset = max_inset_world_units(line[0][1]);
	let mut coords = line.to_vec();
	for _ in 0..PASSES {
		let mut out = Vec::with_capacity(coords.len() * 2);
		out.push(coords[0]);
		for window in coords.windows(3) {
			out.push(towards(window[1], window[0], max_inset));
			out.push(towards(window[1], window[2], max_inset));
		}
		out.push(coords[coords.len() - 1]);
		coords = out;
	}
	coords
}

/// Rounds every corner of a closed ring, its first vertex included, and closes it again.
fn round_ring(closed: &[Xy], max_inset: f64, passes: usize) -> Vec<Xy> {
	if closed.len() < 4 {
		return closed.to_vec();
	}
	let mut ring = closed[..closed.len() - 1].to_vec();
	for _ in 0..passes {
		let n = ring.len();
		let mut out = Vec::with_capacity(n * 2);
		for i in 0..n {
			let previous = ring[(i + n - 1) % n];
			let next = ring[(i + 1) % n];
			out.push(towards(ring[i], previous, max_inset));
			out.push(towards(ring[i], next, max_inset));
		}
		ring = out;
	}
	ring.push(ring[0]);
	ring
}

/// The fork's `roundWorldPolygon`: rounds every corner of a polygon in world coordinates by `passes` capped passes,
/// moving each corner at most `max_inset_meters`. Any geometry other than one polygon, and a result GEOS finds invalid,
/// comes back unchanged.
pub fn round_world_polygon(geometry: &Geom, max_inset_meters: f64, passes: usize) -> Geom {
	use geos::Geom as _;
	let Geom::Polygon(polygon) = geometry else {
		return geometry.clone();
	};
	if polygon.shell.is_empty() {
		return geometry.clone();
	}
	let Some(centroid_y) = hrt_render::snap::to_geos(geometry)
		.ok()
		.and_then(|shape| shape.get_centroid().ok())
		.and_then(|centroid| centroid.get_y().ok())
	else {
		return geometry.clone();
	};
	// The 6-meter cap in world units, scaled to this call's cap, multiplied and divided in the Java order.
	let max_inset = max_inset_world_units(centroid_y) * max_inset_meters / MAX_INSET_METERS;
	let rounded = Geom::Polygon(hrt_render::Polygon {
		shell: round_ring(&polygon.shell, max_inset, passes),
		holes: polygon
			.holes
			.iter()
			.map(|hole| round_ring(hole, max_inset, passes))
			.collect(),
	});
	let valid = hrt_render::snap::to_geos(&rounded)
		.ok()
		.and_then(|shape| shape.is_valid().ok())
		.unwrap_or(false);
	if valid {
		rounded
	} else {
		geometry.clone()
	}
}

/// The fork's `smoothWorldLine`: rounds the corners of a line or multi-line in world coordinates.
pub fn smooth_world_line(geometry: &Geom) -> Geom {
	match geometry {
		Geom::LineString(seq) => Geom::LineString(smooth(seq)),
		Geom::MultiLineString(lines) => Geom::MultiLineString(
			lines
				.iter()
				.map(|line| Line {
					seq: smooth(&line.seq),
					ring: false,
				})
				.collect(),
		),
		other => other.clone(),
	}
}

const TILE_SIZE_PX: f64 = 256.0;
/// Cosine threshold (~10° deflection) below which nearly straight vertices skip Chaikin splitting.
const NEAR_COLLINEAR_COS: f64 = -0.985;

fn is_tile_interior(point: Xy) -> bool {
	point[0] > 0.0 && point[0] < TILE_SIZE_PX && point[1] > 0.0 && point[1] < TILE_SIZE_PX
}

fn is_near_collinear(prev: Xy, curr: Xy, next: Xy) -> bool {
	let ux = prev[0] - curr[0];
	let uy = prev[1] - curr[1];
	let vx = next[0] - curr[0];
	let vy = next[1] - curr[1];
	let u_len = ux.hypot(uy);
	let v_len = vx.hypot(vy);
	if u_len == 0.0 || v_len == 0.0 {
		return true;
	}
	((ux * vx + uy * vy) / (u_len * v_len)) < NEAR_COLLINEAR_COS
}

fn towards_tile(from: Xy, to: Xy, max_inset_px: f64) -> Xy {
	let dx = to[0] - from[0];
	let dy = to[1] - from[1];
	let length = dx.hypot(dy);
	if length == 0.0 {
		return from;
	}
	let distance = (length * 0.25).min(max_inset_px);
	[from[0] + dx / length * distance, from[1] + dy / length * distance]
}

/// Rounds strictly interior corners of a closed tile-pixel ring (`[0, 256]`) in pure Rust.
///
/// Any vertex on or outside `(0, 256)^2` or adjacent to such a vertex stays pinned on every pass.
/// Because `(0, 256)^2` is convex, every edge touching or crossing the visible tile border keeps
/// identical endpoints in both adjacent tiles (`0` MVT units discrepancy).
fn round_tile_ring(closed: &[Xy], max_inset_px: f64, passes: usize) -> Option<Vec<Xy>> {
	if closed.len() < 4 || passes == 0 || max_inset_px <= 0.0 {
		return None;
	}
	let original_area = ring_signed_area(closed);
	if !original_area.is_finite() || original_area.abs() < 1e-6 {
		return None;
	}
	let mut ring = closed[..closed.len() - 1].to_vec();
	let mut modified = false;
	for _ in 0..passes {
		let n = ring.len();
		if n < 3 {
			return None;
		}
		let mut out = Vec::with_capacity(n * 2);
		for i in 0..n {
			let prev = ring[(i + n - 1) % n];
			let curr = ring[i];
			let next = ring[(i + 1) % n];
			if !is_tile_interior(curr)
				|| !is_tile_interior(prev)
				|| !is_tile_interior(next)
				|| is_near_collinear(prev, curr, next)
			{
				out.push(curr);
			} else {
				out.push(towards_tile(curr, prev, max_inset_px));
				out.push(towards_tile(curr, next, max_inset_px));
				modified = true;
			}
		}
		ring = out;
	}
	if !modified {
		return None;
	}
	ring.push(ring[0]);
	let rounded_area = ring_signed_area(&ring);
	if !rounded_area.is_finite()
		|| rounded_area.abs() < 1e-6
		|| rounded_area.signum() != original_area.signum()
		|| ring.iter().any(|p| !p[0].is_finite() || !p[1].is_finite())
	{
		return None;
	}
	Some(ring)
}

fn round_tile_polygon(polygon: &Polygon, max_inset_px: f64, passes: usize) -> Option<Polygon> {
	let mut changed = false;
	let shell = match round_tile_ring(&polygon.shell, max_inset_px, passes) {
		Some(rounded) => {
			changed = true;
			rounded
		}
		None => polygon.shell.clone(),
	};
	let holes: Vec<Vec<Xy>> = polygon
		.holes
		.iter()
		.map(|hole| match round_tile_ring(hole, max_inset_px, passes) {
			Some(rounded) => {
				changed = true;
				rounded
			}
			None => hole.clone(),
		})
		.collect();
	changed.then_some(Polygon { shell, holes })
}

fn matches_kind(feature: &TileFeature, kinds: &[&str]) -> bool {
	feature
		.attributes
		.iter()
		.any(|(key, value)| key == "kind" && matches!(value, Value::String(kind) if kinds.contains(&kind.as_str())))
}

/// Rounds strictly interior polygon corners in tile-pixel space (`[0, 256]`) using pure-Rust capped Chaikin passes.
///
/// Features that are not polygonal, do not match `kinds` (when provided), or have no interior corners to round
/// pass through unchanged without re-encoding.
pub fn round_tile_polygons(
	features: Vec<TileFeature>,
	max_inset_px: f64,
	passes: usize,
	kinds: Option<&[&str]>,
) -> Vec<TileFeature> {
	if passes == 0 || max_inset_px <= 0.0 {
		return features;
	}
	features
		.into_iter()
		.map(|mut feature| {
			if feature.geometry.geom_type != GeometryType::Polygon {
				return feature;
			}
			if let Some(allowed) = kinds {
				if !matches_kind(&feature, allowed) {
					return feature;
				}
			}
			let decoded = decode(&feature.geometry);
			let rounded = match decoded {
				Geom::Polygon(polygon) => round_tile_polygon(&polygon, max_inset_px, passes).map(Geom::Polygon),
				Geom::MultiPolygon(polygons) => {
					let mut any = false;
					let updated: Vec<Polygon> = polygons
						.into_iter()
						.map(|polygon| match round_tile_polygon(&polygon, max_inset_px, passes) {
							Some(rounded) => {
								any = true;
								rounded
							}
							None => polygon,
						})
						.collect();
					any.then_some(Geom::MultiPolygon(updated))
				}
				_ => None,
			};
			if let Some(geom) = rounded {
				feature.geometry = encode_geometry(&geom, 0);
			}
			feature
		})
		.collect()
}

#[cfg(test)]
mod tests {
	use super::*;

	fn polygon_feature(shell: Vec<Xy>, kind: &str) -> TileFeature {
		TileFeature {
			id: 1,
			geometry: encode_geometry(
				&Geom::Polygon(Polygon {
					shell,
					holes: Vec::new(),
				}),
				0,
			),
			attributes: vec![("kind".into(), Value::String(kind.into()))],
		}
	}

	fn crossing_y_at_x(ring: &[Xy], target_x: f64) -> Vec<f64> {
		let mut ys = Vec::new();
		for edge in ring.windows(2) {
			let (a, b) = (edge[0], edge[1]);
			if (a[0] <= target_x && b[0] >= target_x) || (a[0] >= target_x && b[0] <= target_x) {
				let dx = b[0] - a[0];
				if dx.abs() > 1e-9 {
					let t = (target_x - a[0]) / dx;
					ys.push(a[1] + t * (b[1] - a[1]));
				}
			}
		}
		ys.sort_by(|a, b| a.total_cmp(b));
		ys
	}

	#[test]
	fn interior_polygon_corners_soften_and_kinds_filter_preserves_urban_shapes() {
		let square = vec![[40.0, 40.0], [120.0, 40.0], [120.0, 120.0], [40.0, 120.0], [40.0, 40.0]];
		let features = vec![
			polygon_feature(square.clone(), "park"),
			polygon_feature(square.clone(), "industrial"),
		];
		let out = round_tile_polygons(features, 2.0, 2, Some(&["park"]));
		let Geom::Polygon(park) = decode(&out[0].geometry) else {
			panic!("expected park polygon");
		};
		let Geom::Polygon(industrial) = decode(&out[1].geometry) else {
			panic!("expected industrial polygon");
		};
		// Two Chaikin passes turn 4 corners into 16 vertices (+ closing vertex = 17).
		assert_eq!(park.shell.len(), 17);
		assert_eq!(industrial.shell, square);
	}

	#[test]
	fn border_crossing_segments_match_exactly_across_adjacent_tiles() {
		// Shared world polygon crossing x = 256 (tile A) / x = 0 (tile B) with exact slope 0.75
		// so both clipped rings cross the shared tile boundary at y = 100.75 and y = 180.0.
		let tile_a_shell = vec![
			[200.0, 60.0],
			[255.0, 100.0],
			[260.0, 103.75],
			[260.0, 180.0],
			[200.0, 180.0],
			[200.0, 60.0],
		];
		let tile_b_shell = vec![
			[-4.0, 97.75],
			[-1.0, 100.0],
			[15.0, 112.0],
			[80.0, 112.0],
			[80.0, 180.0],
			[-4.0, 180.0],
			[-4.0, 97.75],
		];
		let out_a = round_tile_polygons(vec![polygon_feature(tile_a_shell, "park")], 2.0, 2, None);
		let out_b = round_tile_polygons(vec![polygon_feature(tile_b_shell, "park")], 2.0, 2, None);
		let Geom::Polygon(poly_a) = decode(&out_a[0].geometry) else {
			panic!("expected polygon A");
		};
		let Geom::Polygon(poly_b) = decode(&out_b[0].geometry) else {
			panic!("expected polygon B");
		};
		let ys_a = crossing_y_at_x(&poly_a.shell, 256.0);
		let ys_b = crossing_y_at_x(&poly_b.shell, 0.0);
		assert_eq!(ys_a, vec![100.75, 180.0]);
		assert_eq!(ys_b, vec![100.75, 180.0]);
		// Both border-crossing endpoints stay pinned verbatim.
		assert!(poly_a.shell.windows(2).any(|w| w == [[255.0, 100.0], [260.0, 103.75]]));
		assert!(poly_b.shell.windows(2).any(|w| w == [[-1.0, 100.0], [15.0, 112.0]]));
		// Interior corners on both tiles still rounded (vertex counts grew).
		assert!(poly_a.shell.len() > 6);
		assert!(poly_b.shell.len() > 7);
	}
}
