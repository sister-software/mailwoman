// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Reusable multiscale spherical coordinate encoder (`Sphere2Vec`) for `trainer-model`.
//!
//! Reuses `mtf_channels::sphere2vec` for raw `(lat_deg, lon_deg)` Fourier features and wraps them
//! with a compact residual-free MLP (`Linear -> GELU -> LayerNorm -> Linear -> L2Norm`) for
//! AddressBind and dark-matter coordinate heads.

use crate::init;
use crate::layers::{LayerNorm, Linear};
use crate::store::Store;
pub use mtf_channels::sphere2vec::{
	encode_sphere2vec, encode_sphere2vec_full, encode_sphere2vec_postcode, lat_lon_to_unit_sphere, EARTH_RADIUS_M,
	SPHERE2VEC_FULL_SCALES_M, SPHERE2VEC_POSTCODE_SCALES_M,
};
use serde::{Deserialize, Serialize};
use tch::{Kind, Tensor};

/// Output width of raw full-scale Sphere2Vec Fourier features: `3 + 7 * 6 = 45`.
pub const SPHERE2VEC_FULL_DIM: i64 = mtf_channels::sphere2vec::SPHERE2VEC_FULL_DIM as i64;

/// Output width of postcode-anchor Sphere2Vec Fourier features: `3 + 4 * 6 = 27`.
pub const SPHERE2VEC_POSTCODE_DIM: i64 = mtf_channels::sphere2vec::SPHERE2VEC_POSTCODE_DIM as i64;

/// Encodes a batch of `(lat_deg, lon_deg)` pairs into a `(N, SPHERE2VEC_FULL_DIM)` `f32` tensor on `device`.
pub fn encode_sphere2vec_batch(coords: &[(f64, f64)], device: tch::Device) -> Tensor {
	let n = coords.len() as i64;
	let mut flat = Vec::with_capacity(coords.len() * mtf_channels::sphere2vec::SPHERE2VEC_FULL_DIM);
	for &(lat, lon) in coords {
		flat.extend(encode_sphere2vec_full(lat, lon));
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
