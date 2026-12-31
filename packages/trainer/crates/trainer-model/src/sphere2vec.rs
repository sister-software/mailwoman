// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Reusable multiscale spherical coordinate encoder (`Sphere2Vec`) for `trainer-model`.
//!
//! Mirrors `mtf_channels::sphere2vec` and `packages/neural/lib/channels/sphere2vec.ts` for raw
//! `(lat_deg, lon_deg)` Fourier features and wraps them with a compact residual-free MLP
//! (`Linear -> GELU -> LayerNorm -> Linear -> L2Norm`) for AddressBind and dark-matter coordinate heads.

use crate::init;
use crate::layers::{LayerNorm, Linear};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use tch::{Kind, Tensor};

/// Mean Earth radius in meters (IUGG / WGS84 volumetric mean radius).
pub const EARTH_RADIUS_M: f64 = 6_371_008.8;

/// Street-to-continental length scales in meters (`SPHERE2VEC_FULL_DIM = 45`).
pub const SPHERE2VEC_FULL_SCALES_M: [f64; 7] = [10.0, 50.0, 250.0, 1_000.0, 10_000.0, 100_000.0, 1_000_000.0];

/// Output width of raw full-scale Sphere2Vec Fourier features: `3 + 7 * 6 = 45`.
pub const SPHERE2VEC_FULL_DIM: i64 = 3 + (SPHERE2VEC_FULL_SCALES_M.len() as i64) * 6;

/// Coarse-to-regional length scales in meters (`SPHERE2VEC_POSTCODE_DIM = 27`).
pub const SPHERE2VEC_POSTCODE_SCALES_M: [f64; 4] = [1_000.0, 10_000.0, 100_000.0, 1_000_000.0];

/// Output width of postcode-anchor Sphere2Vec Fourier features: `3 + 4 * 6 = 27`.
pub const SPHERE2VEC_POSTCODE_DIM: i64 = 3 + (SPHERE2VEC_POSTCODE_SCALES_M.len() as i64) * 6;

/// Converts WGS84 `(lat_deg, lon_deg)` into unit-sphere Cartesian `(x, y, z)` in `f64`.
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

/// Encodes `(lat_deg, lon_deg)` into deterministic Sphere2Vec Fourier features in `f64 -> f32`.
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

/// Encodes a batch of `(lat_deg, lon_deg)` pairs into a `(N, SPHERE2VEC_FULL_DIM)` `f32` tensor on `device`.
pub fn encode_sphere2vec_batch(coords: &[(f64, f64)], device: tch::Device) -> Tensor {
	let n = coords.len() as i64;
	let mut flat = Vec::with_capacity(coords.len() * (SPHERE2VEC_FULL_DIM as usize));
	for &(lat, lon) in coords {
		flat.extend(encode_sphere2vec(lat, lon, &SPHERE2VEC_FULL_SCALES_M));
	}
	Tensor::from_slice(&flat)
		.view([n, SPHERE2VEC_FULL_DIM])
		.to_kind(Kind::Float)
		.to_device(device)
}

/// Configuration for [`Sphere2VecMLP`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sphere2VecMLPSpec {
	pub input_dim: i64,
	pub hidden_dim: i64,
	pub output_dim: i64,
	pub l2_norm: bool,
}

impl Default for Sphere2VecMLPSpec {
	fn default() -> Self {
		Self {
			input_dim: SPHERE2VEC_FULL_DIM,
			hidden_dim: 128,
			output_dim: 128,
			l2_norm: true,
		}
	}
}

/// Compact coordinate projection MLP mapping raw Sphere2Vec Fourier features into an embedding space.
pub struct Sphere2VecMLP {
	pub fc_in: Linear,
	pub norm: LayerNorm,
	pub fc_out: Linear,
	pub l2_norm: bool,
}

impl Sphere2VecMLP {
	pub fn new(store: &mut Store, prefix: &str, spec: &Sphere2VecMLPSpec) -> Self {
		let fc_in = Linear::new(store, &format!("{prefix}.fc_in"), spec.input_dim, spec.hidden_dim, true);
		let norm = LayerNorm::new(store, &format!("{prefix}.norm"), spec.hidden_dim);
		let fc_out = Linear::new(
			store,
			&format!("{prefix}.fc_out"),
			spec.hidden_dim,
			spec.output_dim,
			true,
		);
		init::xavier_uniform_(&fc_in.weight);
		if let Some(b) = &fc_in.bias {
			init::zeros_(b);
		}
		init::xavier_uniform_(&fc_out.weight);
		if let Some(b) = &fc_out.bias {
			init::zeros_(b);
		}
		Self {
			fc_in,
			norm,
			fc_out,
			l2_norm: spec.l2_norm,
		}
	}

	/// Projects raw Sphere2Vec features `(B, input_dim)` to `(B, output_dim)`.
	pub fn forward(&self, features: &Tensor) -> Tensor {
		let h = self.norm.forward(&self.fc_in.forward(features).gelu("none"));
		let out = self.fc_out.forward(&h);
		if self.l2_norm {
			let denom = out.norm_scalaropt_dim(2.0, [-1], true).clamp_min(1e-12);
			out / denom
		} else {
			out
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use tch::Device;

	#[test]
	fn mlp_forward_outputs_unit_vectors() {
		tch::manual_seed(42);
		let mut store = Store::default();
		let spec = Sphere2VecMLPSpec::default();
		let mlp = Sphere2VecMLP::new(&mut store, "coord_encoder", &spec);
		let batch = encode_sphere2vec_batch(&[(51.5034, -0.1276), (35.6762, 139.6503)], Device::Cpu);
		let out = mlp.forward(&batch);
		assert_eq!(out.size(), vec![2, 128]);
		let norms: Vec<f32> = Vec::try_from(out.norm_scalaropt_dim(2.0, [-1], false)).unwrap();
		for n in norms {
			assert!((n - 1.0).abs() < 1e-5, "expected unit norm, got {n}");
		}
	}
}
