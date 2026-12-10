// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! World-coordinate bounding boxes and Web Mercator slippy-tile WGS84 bounds.

use geo_types::{Coord, Geometry};
use hrt_osm::coords::{world_lat, world_lon};

/// Returns `[min_x, min_y, max_x, max_y]` in Web Mercator world `[0, 1]` coordinates for a point, line, polygon, or
/// multipolygon geometry.
pub fn world_bbox_of(geom: &Geometry<f64>) -> Option<[f64; 4]> {
	let mut min_x = f64::INFINITY;
	let mut min_y = f64::INFINITY;
	let mut max_x = f64::NEG_INFINITY;
	let mut max_y = f64::NEG_INFINITY;
	let mut visit = |c: Coord<f64>| {
		min_x = min_x.min(c.x);
		min_y = min_y.min(c.y);
		max_x = max_x.max(c.x);
		max_y = max_y.max(c.y);
	};
	match geom {
		Geometry::Point(pt) => visit(pt.0),
		Geometry::LineString(line) => {
			for &c in &line.0 {
				visit(c);
			}
		}
		Geometry::Polygon(poly) => {
			for &c in &poly.exterior().0 {
				visit(c);
			}
		}
		Geometry::MultiPolygon(mp) => {
			for poly in &mp.0 {
				for &c in &poly.exterior().0 {
					visit(c);
				}
			}
		}
		_ => return None,
	}
	min_x.is_finite().then_some([min_x, min_y, max_x, max_y])
}

/// Returns `[west, south, east, north]` WGS84 degrees for a slippy tile cell `(z, x, y)`.
pub fn cell_bounds_wgs84(z: u8, x: u32, y: u32) -> [f64; 4] {
	let scale = f64::from(1u32 << z);
	let west = world_lon(f64::from(x) / scale);
	let east = world_lon(f64::from(x + 1) / scale);
	let north = world_lat(f64::from(y) / scale);
	let south = world_lat(f64::from(y + 1) / scale);
	[west, south, east, north]
}
