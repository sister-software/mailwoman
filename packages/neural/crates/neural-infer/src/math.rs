// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Scalar and vectorized elementwise math matching ONNX Runtime's float32 and dynamic-uint8 ops.

/// Error function `erf(x)` evaluated in f64 via Abramowitz & Stegun 7.1.26 (`|err| < 1.5e-7`).
#[inline]
pub fn erf_f32(x: f32) -> f32 {
    if x == 0.0 {
        return 0.0;
    }
    let sign = if x < 0.0 { -1.0f64 } else { 1.0f64 };
    let ax = f64::from(x.abs());
    const P: f64 = 0.3275911;
    const A1: f64 = 0.254829592;
    const A2: f64 = -0.284496736;
    const A3: f64 = 1.421413741;
    const A4: f64 = -1.453152027;
    const A5: f64 = 1.061405429;
    let t = 1.0 / (1.0 + P * ax);
    let poly = ((((A5 * t + A4) * t + A3) * t + A2) * t + A1) * t;
    let y = 1.0 - poly * (-ax * ax).exp();
    (sign * y) as f32
}

/// Exact Gaussian Error Linear Unit: `x * 0.5 * (erf(x / sqrt(2)) + 1.0)`.
#[inline]
pub fn gelu_inplace(xs: &mut [f32]) {
    let inv_sqrt2 = core::f32::consts::FRAC_1_SQRT_2;
    for x in xs.iter_mut() {
        let v = *x;
        *x = v * 0.5 * (erf_f32(v * inv_sqrt2) + 1.0);
    }
}

/// Row-wise LayerNorm (`axis = -1`, `stash_type = 1`): `y = (x - mean) / sqrt(var + eps) * gamma + beta`.
pub fn layer_norm_rows(
    src: &[f32],
    dst: &mut [f32],
    rows: usize,
    dim: usize,
    gamma: &[f32],
    beta: &[f32],
    eps: f32,
) {
    for r in 0..rows {
        let base = r * dim;
        let row_in = &src[base..base + dim];
        let row_out = &mut dst[base..base + dim];

        let mut sum = 0.0f32;
        for &v in row_in {
            sum += v;
        }
        let mean = sum / (dim as f32);

        let mut var_sum = 0.0f32;
        for &v in row_in {
            let d = v - mean;
            var_sum += d * d;
        }
        let inv_std = 1.0f32 / (var_sum / (dim as f32) + eps).sqrt();

        for i in 0..dim {
            row_out[i] = (row_in[i] - mean) * inv_std * gamma[i] + beta[i];
        }
    }
}

/// Numerically stable softmax in place over one slice.
pub fn softmax_inplace(xs: &mut [f32]) {
    if xs.is_empty() {
        return;
    }
    let mut max_v = f32::NEG_INFINITY;
    for &v in xs.iter() {
        if v > max_v {
            max_v = v;
        }
    }
    let mut sum = 0.0f32;
    for v in xs.iter_mut() {
        let e = (*v - max_v).exp();
        *v = e;
        sum += e;
    }
    if sum > 0.0 {
        let inv = 1.0f32 / sum;
        for v in xs.iter_mut() {
            *v *= inv;
        }
    }
}

/// ONNX `DynamicQuantizeLinear` (asymmetric uint8 over `[0, 255]`, widened to include 0),
/// writing centered `i16` values (`q_u8 - zero_point`, in `[-255, 255]`) into `out_centered`
/// so `MatMulInteger` against symmetric `i8` weights (`w_zp = 0`) is exact `sum_k q_i16[k] * w_i8[k]`.
///
/// Returns `scale` (`0.0` when all inputs are zero).
pub fn dynamic_quantize_centered_i16(src: &[f32], out_centered: &mut [i16]) -> f32 {
    debug_assert!(out_centered.len() >= src.len());
    let mut rmin = 0.0f32;
    let mut rmax = 0.0f32;
    for &v in src {
        if v < rmin {
            rmin = v;
        }
        if v > rmax {
            rmax = v;
        }
    }
    let scale = (rmax - rmin) / 255.0f32;
    if scale <= 0.0 || !scale.is_finite() {
        for q in out_centered[..src.len()].iter_mut() {
            *q = 0;
        }
        return 0.0;
    }
    let zp = ((-rmin) / scale).round_ties_even().clamp(0.0, 255.0);
    let zp_i16 = zp as i16;
    for (i, &v) in src.iter().enumerate() {
        let q = ((v / scale).round_ties_even() + zp).clamp(0.0, 255.0) as i16;
        out_centered[i] = q - zp_i16;
    }
    scale
}
