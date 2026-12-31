// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Multiscale spherical coordinate encoding (Sphere2Vec) for dateline-safe, latitude-invariant geometry.
//!
//! Converts WGS84 `(lat_deg, lon_deg)` to unit-sphere Cartesian `(x, y, z)` and sinusoidal Fourier features
//! across explicit metric length scales. All trigonometry runs in `f64` before casting bounded `[-1, 1]`
//! features to `f32`, preserving numerical precision at 10 m spatial frequencies and matching
//! `packages/neural/lib/channels/sphere2vec.ts` bit-for-bit up to IEEE 754 `f64 -> f32` rounding.

/// Mean Earth radius in meters (IUGG / WGS84 volumetric mean radius).
pub const EARTH_RADIUS_M: f64 = 6_371_008.8;

/// Coarse-to-regional length scales (meters) for postcode-anchor centroids.
pub const SPHERE2VEC_POSTCODE_SCALES_M: [f64; 4] = [1_000.0, 10_000.0, 100_000.0, 1_000_000.0];

/// Output width of [`encode_sphere2vec_postcode`]: 3 unit-sphere axes + `4 * 6` sinusoidal features.
pub const SPHERE2VEC_POSTCODE_DIM: usize = 3 + SPHERE2VEC_POSTCODE_SCALES_M.len() * 6;

/// Street-to-continental length scales (meters) for AddressBind and physical-prior coordinate encoders.
pub const SPHERE2VEC_FULL_SCALES_M: [f64; 7] = [10.0, 50.0, 250.0, 1_000.0, 10_000.0, 100_000.0, 1_000_000.0];

/// Output width of [`encode_sphere2vec_full`]: 3 unit-sphere axes + `7 * 6` sinusoidal features.
pub const SPHERE2VEC_FULL_DIM: usize = 3 + SPHERE2VEC_FULL_SCALES_M.len() * 6;

/// Converts WGS84 `(lat_deg, lon_deg)` into unit-sphere Cartesian `(x, y, z)` in `f64`.
///
/// Clamps latitude to `[-90, 90]`. At the poles (`|lat_deg| == 90`), `x` and `y` are forced to exact `0.0`
/// so polar coordinates are strictly invariant to longitude regardless of `cos(pi / 2)` rounding.
pub fn lat_lon_to_unit_sphere(lat_deg: f64, lon_deg: f64) -> [f64; 3] {
	let clamped_lat = lat_deg.clamp(-90.0, 90.0);
	if clamped_lat == 90.0 {
		return [0.0, 0.0, 1.0];
	}
	if clamped_lat == -90.0 {
		return [0.0, 0.0, -1.0];
	}
	let phi = clamped_lat.to_radians();
	let lambda = lon_deg.to_radians();
	let cos_phi = phi.cos();
	[cos_phi * lambda.cos(), cos_phi * lambda.sin(), phi.sin()]
}

/// Encodes `(lat_deg, lon_deg)` with `[x, y, z]` followed by `[sin(w*x), cos(w*x), sin(w*y), cos(w*y), sin(w*z), cos(w*z)]`
/// for each metric scale `s` in `scales_m`, where `w = pi * EARTH_RADIUS_M / s`.
pub fn encode_sphere2vec(lat_deg: f64, lon_deg: f64, scales_m: &[f64]) -> Vec<f32> {
	let [x, y, z] = lat_lon_to_unit_sphere(lat_deg, lon_deg);
	let mut out = Vec::with_capacity(3 + scales_m.len() * 6);
	out.push(x as f32);
	out.push(y as f32);
	out.push(z as f32);

	for &scale_m in scales_m {
		let omega = std::f64::consts::PI * EARTH_RADIUS_M / scale_m;
		let ax = omega * x;
		let ay = omega * y;
		let az = omega * z;
		out.push(ax.sin() as f32);
		out.push(ax.cos() as f32);
		out.push(ay.sin() as f32);
		out.push(ay.cos() as f32);
		out.push(az.sin() as f32);
		out.push(az.cos() as f32);
	}

	out
}

/// Encodes a postcode centroid using [`SPHERE2VEC_POSTCODE_SCALES_M`] (`SPHERE2VEC_POSTCODE_DIM = 27`).
pub fn encode_sphere2vec_postcode(lat_deg: f64, lon_deg: f64) -> Vec<f32> {
	encode_sphere2vec(lat_deg, lon_deg, &SPHERE2VEC_POSTCODE_SCALES_M)
}

/// Encodes a point coordinate using [`SPHERE2VEC_FULL_SCALES_M`] (`SPHERE2VEC_FULL_DIM = 45`).
pub fn encode_sphere2vec_full(lat_deg: f64, lon_deg: f64) -> Vec<f32> {
	encode_sphere2vec(lat_deg, lon_deg, &SPHERE2VEC_FULL_SCALES_M)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn l2_distance(a: &[f32], b: &[f32]) -> f32 {
		a.iter()
			.zip(b.iter())
			.map(|(x, y)| {
				let d = x - y;
				d * d
			})
			.sum::<f32>()
			.sqrt()
	}

	#[test]
	fn dimensions_and_bounds_hold() {
		let p = encode_sphere2vec_postcode(51.5034, -0.1276);
		let f = encode_sphere2vec_full(51.5034, -0.1276);
		assert_eq!(p.len(), SPHERE2VEC_POSTCODE_DIM);
		assert_eq!(f.len(), SPHERE2VEC_FULL_DIM);
		for &v in p.iter().chain(f.iter()) {
			assert!(v.is_finite() && (-1.0..=1.0).contains(&v), "out of bounds: {v}");
		}
	}

	#[test]
	fn dateline_continuity_holds_across_antimeridian() {
		let west = encode_sphere2vec_full(0.0, 179.9999);
		let east = encode_sphere2vec_full(0.0, -179.9999);
		let prime_west = encode_sphere2vec_full(0.0, -0.0001);
		let prime_east = encode_sphere2vec_full(0.0, 0.0001);
		let dateline_dist = l2_distance(&west, &east);
		let prime_dist = l2_distance(&prime_west, &prime_east);
		assert!(
			(dateline_dist - prime_dist).abs() < 1e-4,
			"dateline step {dateline_dist} diverged from equal prime-meridian step {prime_dist}"
		);
		// Exact ±180° equality.
		let exact_pos = encode_sphere2vec_full(12.34, 180.0);
		let exact_neg = encode_sphere2vec_full(12.34, -180.0);
		assert!(l2_distance(&exact_pos, &exact_neg) < 1e-5);
	}

	#[test]
	fn polar_longitude_invariance_is_exact() {
		let north_a = encode_sphere2vec_full(90.0, -120.5);
		let north_b = encode_sphere2vec_full(90.0, 45.25);
		assert_eq!(north_a, north_b);

		let south_a = encode_sphere2vec_full(-90.0, 179.0);
		let south_b = encode_sphere2vec_full(-90.0, -10.0);
		assert_eq!(south_a, south_b);
	}

	#[test]
	fn fine_scales_separate_nearby_buildings() {
		// 10 Downing Street vs 11 Downing Street (~10 m apart).
		let ten = encode_sphere2vec_full(51.5033635, -0.1276248);
		let eleven = encode_sphere2vec_full(51.5034450, -0.1276910);
		let paris = encode_sphere2vec_full(48.8566, 2.3522);
		let d_nearby = l2_distance(&ten, &eleven);
		let d_far = l2_distance(&ten, &paris);
		assert!(
			d_nearby > 0.1,
			"fine 10m band should distinguish adjacent buildings: {d_nearby}"
		);
		assert!(
			d_nearby < d_far,
			"nearby distance {d_nearby} should be smaller than Paris {d_far}"
		);
	}
}
