// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from Planetiler 0.10.2's GeoUtils.snapAndFixPolygon and fixPolygon (Apache-2.0, Copyright Michael Barry).

//! Snapping a tile's polygon to the 4096-unit grid and repairing it, as Planetiler does before encoding.
//!
//! Most polygons take the first step only: each point is rounded to the grid, repeated points are dropped, and when
//! the result is valid its rings are turned so shells run clockwise and holes counter-clockwise with y pointing up. A
//! polygon that rounding made invalid goes through GEOS: repaired with `buffer(0)` if the unrounded polygon was itself
//! invalid, then reduced to the grid with GEOS's precision reducer, which keeps the result valid. GEOS ports the JTS
//! classes Planetiler calls for these steps.

use std::panic::{catch_unwind, AssertUnwindSafe};

use geos::{CoordSeq, Geom as _, Geometry, GeometryTypes, MakeValidMethod, MakeValidParams, Precision};
use i_float::int::point::IntPoint;
use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay::{ContourDirection, IntOverlayOptions, Overlay, ShapeType};
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::core::solver::{Precision as OverlayPrecision, Solver, Strategy};

use crate::geom::{build_geometry, is_ccw, java_round, ring_signed_area, Geom, Line, Polygon, Seq};

/// The grid scale of a tile: 4096 units over 256 pixels.
const TILE_SCALE: f64 = 4096.0 / 256.0;

/// Counts of the polygons that left the rounding fast path, with Planetiler's statistic names.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SnapCounts {
	/// Polygons whose rounded form was invalid and went to the precision reducer.
	pub reduced: u64,
	/// `render_snap_fix_input`: the unrounded polygon was invalid and was buffered by zero first.
	pub fix_input: u64,
	/// `render_snap_fix_input2`: the precision reducer failed and GEOS's repair ran.
	pub fix_input2: u64,
	/// `render_snap_fix_input3`: the second reduction failed and the polygon was buffered out and back in.
	pub fix_input3: u64,
}

/// A polygon that every repair step failed on: `snap_third_time_failed`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SnapError(pub String);

fn round_point(value: f64) -> f64 {
	java_round(value * TILE_SCALE) / TILE_SCALE
}

/// Planetiler's `PointwiseRounder`: a ring of under four points becomes `None`; otherwise every point is rounded and
/// consecutive repeats are dropped.
fn round_ring(seq: &Seq) -> Option<Seq> {
	if seq.len() < 4 {
		return None;
	}
	let mut out: Seq = Vec::with_capacity(seq.len());
	// Java's Double.MIN_VALUE, the smallest subnormal double.
	let mut last = [f64::from_bits(1), f64::from_bits(1)];
	for &[x, y] in seq {
		let point = [round_point(x), round_point(y)];
		if point != last {
			out.push(point);
		}
		last = point;
	}
	if out.len() < 4 {
		None
	} else {
		Some(out)
	}
}

/// JTS `GeometryTransformer.transformLinearRing` over a coordinate function that may return `None`.
fn transform_ring(seq: Option<Seq>) -> Geom {
	match seq {
		None => Geom::LinearRing(Vec::new()),
		Some(seq) if !seq.is_empty() && seq.len() < 4 => Geom::LineString(seq),
		Some(seq) => Geom::LinearRing(seq),
	}
}

/// JTS `GeometryTransformer.transformPolygon` with the default transformer flags.
fn transform_polygon(polygon: &Polygon, ring: &impl Fn(&Seq, bool) -> Geom) -> Geom {
	let shell = ring(&polygon.shell, true);
	let shell_empty = shell.is_empty();
	if polygon.shell.is_empty() && shell_empty {
		return Geom::Polygon(Polygon::default());
	}
	let mut all_rings = !shell_empty && matches!(shell, Geom::LinearRing(_));
	let mut holes = Vec::new();
	for hole in &polygon.holes {
		let hole = ring(hole, false);
		if hole.is_empty() {
			continue;
		}
		if !matches!(hole, Geom::LinearRing(_)) {
			all_rings = false;
		}
		holes.push(hole);
	}
	if all_rings {
		let unwrap = |geom: Geom| match geom {
			Geom::LinearRing(seq) => seq,
			_ => unreachable!(),
		};
		Geom::Polygon(Polygon {
			shell: unwrap(shell),
			holes: holes.into_iter().map(unwrap).collect(),
		})
	} else {
		let mut parts = vec![shell];
		parts.extend(holes);
		build_geometry(parts)
	}
}

fn transform(geom: &Geom, ring: &impl Fn(&Seq, bool) -> Geom) -> Geom {
	match geom {
		Geom::Polygon(polygon) => transform_polygon(polygon, ring),
		Geom::MultiPolygon(polygons) => {
			let parts: Vec<Geom> = polygons
				.iter()
				.map(|polygon| transform_polygon(polygon, ring))
				.filter(|part| !part.is_empty())
				.collect();
			if parts.is_empty() {
				Geom::MultiPolygon(Vec::new())
			} else {
				build_geometry(parts)
			}
		}
		Geom::LinearRing(seq) => ring(seq, true),
		Geom::Collection(parts) => Geom::Collection(
			parts
				.iter()
				.map(|part| transform(part, ring))
				.filter(|part| !part.is_empty())
				.collect(),
		),
		Geom::MultiLineString(lines) => Geom::MultiLineString(lines.clone()),
		other => other.clone(),
	}
}

/// Planetiler's `OrientationFixer`: shells end clockwise and holes counter-clockwise, with y pointing up.
fn fix_orientation(geom: &Geom) -> Geom {
	transform(geom, &|seq: &Seq, outer: bool| {
		let mut ring = seq.clone();
		if is_ccw(&ring) == outer {
			ring.reverse();
		}
		Geom::LinearRing(ring)
	})
}

/// Reverses every ring and line, as JTS's `Geometry.reverse` does.
pub fn reverse(geom: &Geom) -> Geom {
	let rev = |seq: &Seq| seq.iter().rev().copied().collect::<Seq>();
	let rev_polygon = |polygon: &Polygon| Polygon {
		shell: rev(&polygon.shell),
		holes: polygon.holes.iter().map(rev).collect(),
	};
	match geom {
		Geom::LineString(seq) => Geom::LineString(rev(seq)),
		Geom::LinearRing(seq) => Geom::LinearRing(rev(seq)),
		Geom::MultiLineString(lines) => Geom::MultiLineString(
			lines
				.iter()
				.map(|line| Line {
					seq: rev(&line.seq),
					ring: line.ring,
				})
				.collect(),
		),
		Geom::Polygon(polygon) => Geom::Polygon(rev_polygon(polygon)),
		Geom::MultiPolygon(polygons) => Geom::MultiPolygon(polygons.iter().map(rev_polygon).collect()),
		Geom::Collection(parts) => Geom::Collection(parts.iter().map(reverse).collect()),
		other => other.clone(),
	}
}

fn to_geos_seq(seq: &Seq) -> geos::GResult<CoordSeq> {
	CoordSeq::new_from_vec(seq)
}

fn to_geos_polygon(polygon: &Polygon) -> geos::GResult<Geometry> {
	if polygon.shell.is_empty() {
		return Geometry::create_empty_polygon();
	}
	let shell = Geometry::create_linear_ring(to_geos_seq(&polygon.shell)?)?;
	let holes = polygon
		.holes
		.iter()
		.map(|hole| Geometry::create_linear_ring(to_geos_seq(hole)?))
		.collect::<geos::GResult<Vec<_>>>()?;
	Geometry::create_polygon(shell, holes)
}

/// Converts a geometry to GEOS.
pub fn to_geos(geom: &Geom) -> geos::GResult<Geometry> {
	match geom {
		Geom::Point(point) => Geometry::create_point(CoordSeq::new_from_vec(&[point])?),
		Geom::MultiPoint(points) => Geometry::create_multipoint(
			points
				.iter()
				.map(|point| Geometry::create_point(CoordSeq::new_from_vec(&[point])?))
				.collect::<geos::GResult<_>>()?,
		),
		Geom::LineString(seq) => {
			if seq.is_empty() {
				Geometry::create_empty_line_string()
			} else {
				Geometry::create_line_string(to_geos_seq(seq)?)
			}
		}
		Geom::LinearRing(seq) => {
			if seq.is_empty() {
				Geometry::create_empty_collection(GeometryTypes::GeometryCollection)
			} else {
				Geometry::create_linear_ring(to_geos_seq(seq)?)
			}
		}
		Geom::MultiLineString(lines) => Geometry::create_multiline_string(
			lines
				.iter()
				.map(|line| Geometry::create_line_string(to_geos_seq(&line.seq)?))
				.collect::<geos::GResult<_>>()?,
		),
		Geom::Polygon(polygon) => to_geos_polygon(polygon),
		Geom::MultiPolygon(polygons) => {
			Geometry::create_multipolygon(polygons.iter().map(to_geos_polygon).collect::<geos::GResult<_>>()?)
		}
		Geom::Collection(parts) => {
			Geometry::create_geometry_collection(parts.iter().map(to_geos).collect::<geos::GResult<_>>()?)
		}
	}
}

fn from_geos_seq(geom: &impl geos::Geom) -> geos::GResult<Seq> {
	let seq = geom.get_coord_seq()?;
	let size = seq.size()?;
	(0..size)
		.map(|index| Ok([seq.get_x(index)?, seq.get_y(index)?]))
		.collect()
}

fn from_geos_polygon(geom: &impl geos::Geom) -> geos::GResult<Polygon> {
	if geom.is_empty()? {
		return Ok(Polygon::default());
	}
	let shell = from_geos_seq(&geom.get_exterior_ring()?)?;
	let holes = (0..geom.get_num_interior_rings()?)
		.map(|index| from_geos_seq(&geom.get_interior_ring_n(index)?))
		.collect::<geos::GResult<_>>()?;
	Ok(Polygon { shell, holes })
}

/// Converts a GEOS geometry back.
pub fn from_geos(geom: &impl geos::Geom) -> geos::GResult<Geom> {
	Ok(match geom.geometry_type()? {
		GeometryTypes::Point => {
			let seq = from_geos_seq(geom)?;
			if seq.is_empty() {
				Geom::MultiPoint(Vec::new())
			} else {
				Geom::Point(seq[0])
			}
		}
		GeometryTypes::LineString => Geom::LineString(from_geos_seq(geom)?),
		GeometryTypes::LinearRing => Geom::LinearRing(from_geos_seq(geom)?),
		GeometryTypes::Polygon => Geom::Polygon(from_geos_polygon(geom)?),
		GeometryTypes::MultiPoint => Geom::MultiPoint(
			(0..geom.get_num_geometries()?)
				.map(|index| Ok(from_geos_seq(&geom.get_geometry_n(index)?)?[0]))
				.collect::<geos::GResult<_>>()?,
		),
		GeometryTypes::MultiLineString => Geom::MultiLineString(
			(0..geom.get_num_geometries()?)
				.map(|index| {
					let part = geom.get_geometry_n(index)?;
					Ok(Line {
						seq: from_geos_seq(&part)?,
						ring: part.geometry_type()? == GeometryTypes::LinearRing,
					})
				})
				.collect::<geos::GResult<_>>()?,
		),
		GeometryTypes::MultiPolygon => Geom::MultiPolygon(
			(0..geom.get_num_geometries()?)
				.map(|index| from_geos_polygon(&geom.get_geometry_n(index)?))
				.collect::<geos::GResult<_>>()?,
		),
		_ => Geom::Collection(
			(0..geom.get_num_geometries()?)
				.map(|index| from_geos(&geom.get_geometry_n(index)?))
				.collect::<geos::GResult<_>>()?,
		),
	})
}

/// Planetiler's `fixPolygon`: GEOS `buffer(0)` with JTS's default eight segments per quadrant.
pub fn fix_polygon(geom: &Geom) -> geos::GResult<Geom> {
	from_geos(&to_geos(geom)?.buffer(0.0, 8)?)
}

fn reduce(geom: &Geometry) -> geos::GResult<Geom> {
	from_geos(&geom.set_precision(1.0 / TILE_SCALE, Precision::ValidOutput)?)
}

/// Returns whether GEOS considers `geom` valid.
pub fn is_valid(geom: &Geom) -> geos::GResult<bool> {
	to_geos(geom)?.is_valid()
}

/// Snaps a tile's polygon, in tile pixels, to the grid and repairs it, counting the polygons that left the fast path.
pub fn snap_and_fix_polygon(geom: &Geom, counts: &mut SnapCounts) -> Result<Geom, SnapError> {
	let naive = transform(geom, &|seq: &Seq, _outer: bool| transform_ring(round_ring(seq)));
	let mut attempt = || -> geos::GResult<Geom> {
		if is_valid(&naive)? {
			return Ok(fix_orientation(&naive));
		}
		counts.reduced += 1;
		let mut input = to_geos(geom)?;
		if !input.is_valid()? {
			input = input.buffer(0.0, 8)?;
			counts.fix_input += 1;
		}
		reduce(&input)
	};
	let error = match attempt() {
		Ok(result) => return Ok(result),
		Err(error) => error,
	};

	// GEOS reports the robustness failures JTS raises as exceptions through the same error channel.
	let mut repair = || -> geos::GResult<Geom> {
		let mut params = MakeValidParams::new()?;
		params.set_method(MakeValidMethod::Structure)?;
		params.set_keep_collapsed(false)?;
		let fixed = to_geos(geom)?.make_valid_with_params(&params)?;
		counts.fix_input2 += 1;
		match reduce(&fixed) {
			Ok(result) => Ok(result),
			Err(_) => {
				let half = 1.0 / TILE_SCALE / 2.0;
				let buffered = fixed.buffer(half, 8)?.buffer(-half, 8)?;
				counts.fix_input3 += 1;
				reduce(&buffered)
			}
		}
	};
	repair().map_err(|second| SnapError(format!("{error}; {second}")))
}

fn push_ring_to_overlay(overlay: &mut Overlay<i32>, seq: &Seq, want_ccw: bool) {
	if seq.len() < 4 {
		return;
	}
	let points = if seq.first() == seq.last() {
		&seq[..seq.len() - 1]
	} else {
		&seq[..]
	};
	if points.len() < 3 {
		return;
	}
	// Use global shoelace signed area instead of single-vertex `is_ccw`: a 1-pixel simplification
	// pinch at the highest-y vertex flips `is_ccw` and would invert a giant shell under FillRule::Positive.
	let area = ring_signed_area(seq);
	let ring_is_ccw = if area != 0.0 { area < 0.0 } else { is_ccw(seq) };
	let to_int = |&[x, y]: &crate::geom::Xy| IntPoint {
		x: java_round(x * TILE_SCALE) as i32,
		y: java_round(y * TILE_SCALE) as i32,
	};
	if ring_is_ccw == want_ccw {
		overlay.add_path_iter(points.iter().map(to_int), ShapeType::Subject);
	} else {
		overlay.add_path_iter(points.iter().rev().map(to_int), ShapeType::Subject);
	}
}

fn add_geom_to_overlay(overlay: &mut Overlay<i32>, geom: &Geom) {
	match geom {
		Geom::Polygon(polygon) => {
			push_ring_to_overlay(overlay, &polygon.shell, true);
			for hole in &polygon.holes {
				push_ring_to_overlay(overlay, hole, false);
			}
		}
		Geom::MultiPolygon(polygons) => {
			for polygon in polygons {
				push_ring_to_overlay(overlay, &polygon.shell, true);
				for hole in &polygon.holes {
					push_ring_to_overlay(overlay, hole, false);
				}
			}
		}
		Geom::Collection(parts) => {
			for part in parts {
				add_geom_to_overlay(overlay, part);
			}
		}
		_ => {}
	}
}

fn shapes_to_geom(shapes: Vec<Vec<Vec<IntPoint<i32>>>>) -> Geom {
	let to_seq = |contour: &[IntPoint<i32>]| -> Option<Seq> {
		if contour.len() < 3 {
			return None;
		}
		let mut seq = Vec::with_capacity(contour.len() + 1);
		for pt in contour {
			seq.push([f64::from(pt.x) / TILE_SCALE, f64::from(pt.y) / TILE_SCALE]);
		}
		seq.push(seq[0]);
		Some(seq)
	};

	let mut polygons = Vec::with_capacity(shapes.len());
	for shape in shapes {
		let Some((outer, inner)) = shape.split_first() else {
			continue;
		};
		let Some(shell) = to_seq(outer) else {
			continue;
		};
		let holes = inner.iter().filter_map(|ring| to_seq(ring)).collect();
		polygons.push(Polygon { shell, holes });
	}
	match polygons.len() {
		0 => Geom::empty(),
		1 => Geom::Polygon(polygons.pop().unwrap()),
		_ => Geom::MultiPolygon(polygons),
	}
}

const SINGLE_THREAD_SOLVER: Solver = Solver {
	strategy: Strategy::Auto,
	precision: OverlayPrecision::HIGH,
	multithreading: None,
};

/// Maximum vertex count for GEOS fallback inside [`snap_polygon_integer`] and `render_line_or_polygon`, avoiding
/// multi-minute `buffer(0)` stalls and multi-gigabyte C++ heap growth on million-vertex WorldCover polygons.
pub(crate) const MAX_GEOS_FALLBACK_POINTS: usize = 100_000;

fn overlay_shapes_safe(geometries: &[&Geom], fill_rule: FillRule, min_area_grid: usize) -> Result<Geom, ()> {
	let total_points: usize = geometries.iter().map(|geom| geom.num_points()).sum();
	if total_points < 4 {
		return Ok(Geom::empty());
	}
	let options = IntOverlayOptions {
		preserve_input_collinear: false,
		output_direction: ContourDirection::Clockwise,
		preserve_output_collinear: false,
		min_output_area: min_area_grid as u64,
		ogc: true,
	};
	catch_unwind(AssertUnwindSafe(|| {
		let mut overlay = Overlay::<i32>::new_custom(total_points, options, SINGLE_THREAD_SOLVER);
		for geom in geometries {
			add_geom_to_overlay(&mut overlay, geom);
		}
		shapes_to_geom(overlay.overlay(OverlayRule::Subject, fill_rule))
	}))
	.map_err(|_| ())
}

/// Repairs a polygonal geometry in arbitrary world or tile coordinates via pure-Rust integer
/// sweep-line overlay (`i_overlay`) before tile slicing.
///
/// Shifts coordinates by the geometry's floored envelope origin and scales to 4096-unit tile
/// resolution (clamped so `i32` never overflows), avoiding multi-minute GEOS `buffer(0)` stalls
/// on >100k-vertex WorldCover polygons while recovering from `BadPolygonFill` slicing failures.
pub fn repair_polygon_integer(geom: &Geom) -> Option<Geom> {
	let total_points = geom.num_points();
	if total_points < 4 {
		return None;
	}
	let [min_x, min_y, max_x, max_y] = geom.envelope()?;
	let origin_x = min_x.floor();
	let origin_y = min_y.floor();
	let span = (max_x - origin_x).max(max_y - origin_y).max(1.0);
	let grid_scale = (250_000_000.0 / span).min(4096.0);

	let push_ring = |overlay: &mut Overlay<i32>, seq: &Seq, want_ccw: bool| {
		if seq.len() < 4 {
			return;
		}
		let points = if seq.first() == seq.last() {
			&seq[..seq.len() - 1]
		} else {
			&seq[..]
		};
		if points.len() < 3 {
			return;
		}
		let area = ring_signed_area(seq);
		let ring_is_ccw = if area != 0.0 { area < 0.0 } else { is_ccw(seq) };
		let to_int = |&[x, y]: &crate::geom::Xy| IntPoint {
			x: java_round((x - origin_x) * grid_scale) as i32,
			y: java_round((y - origin_y) * grid_scale) as i32,
		};
		if ring_is_ccw == want_ccw {
			overlay.add_path_iter(points.iter().map(to_int), ShapeType::Subject);
		} else {
			overlay.add_path_iter(points.iter().rev().map(to_int), ShapeType::Subject);
		}
	};

	fn push_geom(overlay: &mut Overlay<i32>, geom: &Geom, push_ring: &impl Fn(&mut Overlay<i32>, &Seq, bool)) {
		match geom {
			Geom::Polygon(polygon) => {
				push_ring(overlay, &polygon.shell, true);
				for hole in &polygon.holes {
					push_ring(overlay, hole, false);
				}
			}
			Geom::MultiPolygon(polygons) => {
				for polygon in polygons {
					push_ring(overlay, &polygon.shell, true);
					for hole in &polygon.holes {
						push_ring(overlay, hole, false);
					}
				}
			}
			Geom::Collection(parts) => {
				for part in parts {
					push_geom(overlay, part, push_ring);
				}
			}
			_ => {}
		}
	}

	let decode_shapes = |shapes: Vec<Vec<Vec<IntPoint<i32>>>>| -> Geom {
		let to_seq = |contour: &[IntPoint<i32>]| -> Option<Seq> {
			if contour.len() < 3 {
				return None;
			}
			let mut seq = Vec::with_capacity(contour.len() + 1);
			for pt in contour {
				seq.push([
					origin_x + f64::from(pt.x) / grid_scale,
					origin_y + f64::from(pt.y) / grid_scale,
				]);
			}
			seq.push(seq[0]);
			Some(seq)
		};
		let mut polygons = Vec::with_capacity(shapes.len());
		for shape in shapes {
			let Some((outer, inner)) = shape.split_first() else {
				continue;
			};
			let Some(shell) = to_seq(outer) else {
				continue;
			};
			let holes = inner.iter().filter_map(|ring| to_seq(ring)).collect();
			polygons.push(Polygon { shell, holes });
		}
		match polygons.len() {
			0 => Geom::empty(),
			1 => Geom::Polygon(polygons.pop().unwrap()),
			_ => Geom::MultiPolygon(polygons),
		}
	};

	let options = IntOverlayOptions {
		preserve_input_collinear: false,
		output_direction: ContourDirection::Clockwise,
		preserve_output_collinear: false,
		min_output_area: 0,
		ogc: true,
	};

	for fill_rule in [FillRule::Positive, FillRule::EvenOdd] {
		let repaired = catch_unwind(AssertUnwindSafe(|| {
			let mut overlay = Overlay::<i32>::new_custom(total_points, options, SINGLE_THREAD_SOLVER);
			push_geom(&mut overlay, geom, &push_ring);
			decode_shapes(overlay.overlay(OverlayRule::Subject, fill_rule))
		}));
		if let Ok(result) = repaired {
			if !result.is_empty() {
				return Some(result);
			}
		}
	}
	None
}

/// Snaps a tile's polygon, in tile pixels, to the 4096-unit integer grid using a pure-Rust integer sweep-line overlay.
///
/// Resolves self-touching tile borders, degenerate spikes, and touching holes in one integer pass and returns valid
/// polygons with clockwise shells and counter-clockwise holes (y pointing up), matching [`snap_and_fix_polygon`].
/// Uses `FillRule::Positive` so holes pushed outside a shell by simplification are dropped rather than turned into
/// inverted contours, retrying with `FillRule::EvenOdd` and then GEOS [`snap_and_fix_polygon`] (for bounded-size
/// tiles) if `i_overlay` panics on a degenerate tile.
pub fn snap_polygon_integer(geom: &Geom, counts: &mut SnapCounts) -> Result<Geom, SnapError> {
	if let Ok(snapped) = overlay_shapes_safe(&[geom], FillRule::Positive, 0) {
		return Ok(snapped);
	}
	if let Ok(snapped) = overlay_shapes_safe(&[geom], FillRule::EvenOdd, 0) {
		return Ok(snapped);
	}
	if geom.num_points() <= MAX_GEOS_FALLBACK_POINTS {
		return snap_and_fix_polygon(geom, counts);
	}
	let naive = transform(geom, &|seq: &Seq, _outer: bool| transform_ring(round_ring(seq)));
	Ok(fix_orientation(&naive))
}

/// Unions tile-pixel polygons on the 4096-unit integer grid, dropping rings smaller than `min_area_px`
/// square pixels, and returns valid polygons with clockwise shells and counter-clockwise holes (y pointing up).
///
/// Falls back to GEOS `unary_union` and [`snap_and_fix_polygon`] if `i_overlay` panics on a degenerate cluster.
pub fn union_polygons_integer(geometries: &[Geom], min_area_px: f64) -> Geom {
	let min_area_grid = if min_area_px > 0.0 {
		(min_area_px * TILE_SCALE * TILE_SCALE).floor() as usize
	} else {
		0
	};
	let refs: Vec<&Geom> = geometries.iter().collect();
	if let Ok(unioned) = overlay_shapes_safe(&refs, FillRule::Positive, min_area_grid) {
		return unioned;
	}
	if let Ok(unioned) = overlay_shapes_safe(&refs, FillRule::EvenOdd, min_area_grid) {
		return unioned;
	}
	let total_points: usize = geometries.iter().map(Geom::num_points).sum();
	if total_points > MAX_GEOS_FALLBACK_POINTS {
		return build_geometry(geometries.to_vec());
	}
	let geos_fallback = || -> geos::GResult<Geom> {
		let converted: Vec<Geometry> = geometries.iter().map(to_geos).collect::<geos::GResult<_>>()?;
		let collection = Geometry::create_geometry_collection(converted)?;
		let union = match collection.unary_union() {
			Ok(union) => union,
			Err(_) => collection.make_valid()?.unary_union()?,
		};
		from_geos(&union)
	};
	let mut counts = SnapCounts::default();
	match geos_fallback() {
		Ok(merged) => snap_and_fix_polygon(&merged, &mut counts).unwrap_or(merged),
		Err(_) => build_geometry(geometries.to_vec()),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn a_valid_square_rounds_to_the_grid_and_turns_clockwise() {
		let square = Geom::Polygon(Polygon {
			shell: vec![[0.01, 0.01], [10.02, 0.01], [10.02, 10.03], [0.01, 10.03], [0.01, 0.01]],
			holes: vec![],
		});
		let mut counts = SnapCounts::default();
		let Geom::Polygon(snapped) = snap_and_fix_polygon(&square, &mut counts).unwrap() else {
			panic!("expected a polygon");
		};
		assert_eq!(counts, SnapCounts::default());
		assert!(!is_ccw(&snapped.shell));
		assert!(snapped
			.shell
			.iter()
			.all(|&[x, y]| (x * 16.0).fract() == 0.0 && (y * 16.0).fract() == 0.0));
	}

	#[test]
	fn a_bow_tie_goes_to_the_precision_reducer() {
		let bow_tie = Geom::Polygon(Polygon {
			shell: vec![[0.0, 0.0], [10.0, 10.0], [10.0, 0.0], [0.0, 10.0], [0.0, 0.0]],
			holes: vec![],
		});
		let mut counts = SnapCounts::default();
		let fixed = snap_and_fix_polygon(&bow_tie, &mut counts).unwrap();
		assert_eq!(counts.reduced, 1);
		assert_eq!(counts.fix_input, 1);
		assert!(is_valid(&fixed).unwrap());
	}

	#[test]
	fn integer_snap_fixes_orientation_holes_and_self_intersections() {
		let mut counts = SnapCounts::default();
		let poly_with_hole = Geom::Polygon(Polygon {
			shell: vec![[0.01, 0.01], [20.02, 0.01], [20.02, 20.03], [0.01, 20.03], [0.01, 0.01]],
			holes: vec![vec![[5.0, 5.0], [5.0, 15.0], [15.0, 15.0], [15.0, 5.0], [5.0, 5.0]]],
		});
		let Geom::Polygon(snapped) = snap_polygon_integer(&poly_with_hole, &mut counts).unwrap() else {
			panic!("expected a polygon");
		};
		assert!(!is_ccw(&snapped.shell));
		assert_eq!(snapped.holes.len(), 1);
		assert!(is_ccw(&snapped.holes[0]));
		assert!(is_valid(&Geom::Polygon(snapped)).unwrap());

		let bow_tie = Geom::Polygon(Polygon {
			shell: vec![[0.0, 0.0], [10.0, 10.0], [10.0, 0.0], [0.0, 10.0], [0.0, 0.0]],
			holes: vec![],
		});
		let fixed = snap_polygon_integer(&bow_tie, &mut counts).unwrap();
		assert!(!fixed.is_empty());
		assert!(is_valid(&fixed).unwrap());

		// A hole shifted outside its shell by simplification must be dropped rather than panicking ShapeBinder.
		let stray_hole = Geom::Polygon(Polygon {
			shell: vec![[0.0, 0.0], [0.0, 20.0], [20.0, 20.0], [20.0, 0.0], [0.0, 0.0]],
			holes: vec![
				vec![[5.0, 5.0], [15.0, 5.0], [15.0, 15.0], [5.0, 15.0], [5.0, 5.0]],
				vec![[30.0, 5.0], [40.0, 5.0], [40.0, 15.0], [30.0, 15.0], [30.0, 5.0]],
			],
		});
		let Geom::Polygon(cleaned) = snap_polygon_integer(&stray_hole, &mut counts).unwrap() else {
			panic!("expected single polygon with stray outside hole dropped");
		};
		assert_eq!(cleaned.holes.len(), 1);
		assert!((Geom::Polygon(cleaned).area() - 300.0).abs() < 1.0);

		// Two holes meeting at a shared cross-node vertex and touching the outer boundary resolve to OGC-valid
		// polygons without entering a graph traversal cycle.
		let pinched = Geom::Polygon(Polygon {
			shell: vec![[0.0, 0.0], [0.0, 20.0], [20.0, 20.0], [20.0, 0.0], [0.0, 0.0]],
			holes: vec![
				vec![[0.0, 10.0], [10.0, 10.0], [10.0, 16.0], [4.0, 16.0], [0.0, 10.0]],
				vec![[10.0, 4.0], [16.0, 4.0], [16.0, 10.0], [10.0, 10.0], [10.0, 4.0]],
			],
		});
		let resolved = snap_polygon_integer(&pinched, &mut counts).unwrap();
		assert!(!resolved.is_empty());
		assert!(is_valid(&resolved).unwrap());

		// A large shell with a tiny self-crossing pinch at its highest-y vertex must keep its
		// global orientation instead of inverting and disappearing under FillRule::Positive.
		let pinched_peak = Geom::Polygon(Polygon {
			shell: vec![
				[0.0, 0.0],
				[100.0, 0.0],
				[100.0, 99.0],
				[52.0, 99.0],
				[50.0, 101.0],
				[48.0, 98.0],
				[51.0, 98.0],
				[49.0, 100.0],
				[0.0, 99.0],
				[0.0, 0.0],
			],
			holes: vec![],
		});
		let kept = snap_polygon_integer(&pinched_peak, &mut counts).unwrap();
		assert!(kept.area() > 9000.0, "pinched shell vanished: area={}", kept.area());
		assert!(is_valid(&kept).unwrap());
	}

	#[test]
	fn repair_polygon_integer_fixes_tile_space_self_intersection_and_stray_hole() {
		// Simulate a z13 polygon at tile coordinates around (271, 1807) with a bow-tie self-intersection.
		let bow_tie = Geom::Polygon(Polygon {
			shell: vec![
				[271.1, 1807.1],
				[272.9, 1808.9],
				[272.9, 1807.1],
				[271.1, 1808.9],
				[271.1, 1807.1],
			],
			holes: vec![],
		});
		let repaired = repair_polygon_integer(&bow_tie).expect("repaired bow-tie");
		assert!(!repaired.is_empty());
		assert!(is_valid(&repaired).unwrap());
		let [x0, y0, x1, y1] = repaired.envelope().unwrap();
		assert!(x0 >= 271.09 && x1 <= 272.91);
		assert!(y0 >= 1807.09 && y1 <= 1808.91);

		// A tile-space polygon with one interior hole and one stray outside hole drops the stray hole.
		let with_stray_hole = Geom::Polygon(Polygon {
			shell: vec![
				[271.1, 1807.1],
				[271.1, 1808.9],
				[272.9, 1808.9],
				[272.9, 1807.1],
				[271.1, 1807.1],
			],
			holes: vec![
				vec![
					[271.5, 1807.5],
					[272.5, 1807.5],
					[272.5, 1808.5],
					[271.5, 1808.5],
					[271.5, 1807.5],
				],
				vec![
					[274.0, 1807.5],
					[274.5, 1807.5],
					[274.5, 1808.5],
					[274.0, 1808.5],
					[274.0, 1807.5],
				],
			],
		});
		let Geom::Polygon(cleaned) = repair_polygon_integer(&with_stray_hole).expect("cleaned polygon") else {
			panic!("expected a single polygon");
		};
		assert_eq!(cleaned.holes.len(), 1);
		let [cx0, cy0, cx1, cy1] = Geom::Polygon(cleaned).envelope().unwrap();
		assert!((cx0 - 271.1).abs() < 0.01 && (cx1 - 272.9).abs() < 0.01);
		assert!((cy0 - 1807.1).abs() < 0.01 && (cy1 - 1808.9).abs() < 0.01);
	}
}
