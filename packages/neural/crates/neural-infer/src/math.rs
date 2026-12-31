// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Scalar and vectorized elementwise math matching ONNX Runtime's float32 and dynamic-uint8 ops.

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::*;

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
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            gelu_inplace_simd(xs);
        }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::gelu_inplace(xs);
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::gelu_inplace(xs);
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
        let inv_sqrt2 = core::f32::consts::FRAC_1_SQRT_2;
        for x in xs.iter_mut() {
            let v = *x;
            *x = v * 0.5 * (erf_f32(v * inv_sqrt2) + 1.0);
        }
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
unsafe fn gelu_inplace_simd(xs: &mut [f32]) {
    let n = xs.len();
    let ptr = xs.as_mut_ptr();
    let inv_sqrt2 = f32x4_splat(core::f32::consts::FRAC_1_SQRT_2);
    let half = f32x4_splat(0.5);
    let one = f32x4_splat(1.0);
    let min_z = f32x4_splat(-87.0);
    let sign_mask = u32x4_splat(0x8000_0000);

    // Cody-Waite range reduction constants for `exp(z)` over `[-87.0, 0.0]`.
    let log2e = f32x4_splat(core::f32::consts::LOG2_E);
    let ln2_hi = f32x4_splat(0.693_359_4);
    let ln2_lo = f32x4_splat(-2.121_944_4e-4);
    let c2 = f32x4_splat(0.5);
    let c3 = f32x4_splat(0.166_666_67);
    let c4 = f32x4_splat(0.041_666_668);
    let c5 = f32x4_splat(0.008_333_334);
    let bias127 = i32x4_splat(127);

    // Abramowitz & Stegun 7.1.26 constants.
    let p_const = f32x4_splat(0.327_591_1);
    let a1 = f32x4_splat(0.254_829_6);
    let a2 = f32x4_splat(-0.284_496_74);
    let a3 = f32x4_splat(1.421_413_7);
    let a4 = f32x4_splat(-1.453_152);
    let a5 = f32x4_splat(1.061_405_4);

    let mut i = 0usize;
    while i + 4 <= n {
        let v = v128_load(ptr.add(i).cast::<v128>());
        let ax = f32x4_abs(f32x4_mul(v, inv_sqrt2));
        let z = f32x4_pmax(min_z, f32x4_neg(f32x4_mul(ax, ax)));

        let kf = f32x4_nearest(f32x4_mul(z, log2e));
        let r = f32x4_sub(f32x4_sub(z, f32x4_mul(kf, ln2_hi)), f32x4_mul(kf, ln2_lo));
        let exp_r = f32x4_add(
            one,
            f32x4_mul(
                r,
                f32x4_add(
                    one,
                    f32x4_mul(
                        r,
                        f32x4_add(
                            c2,
                            f32x4_mul(
                                r,
                                f32x4_add(c3, f32x4_mul(r, f32x4_add(c4, f32x4_mul(r, c5)))),
                            ),
                        ),
                    ),
                ),
            ),
        );
        let ki = i32x4_trunc_sat_f32x4(kf);
        let pow2k = i32x4_shl(i32x4_add(ki, bias127), 23);
        let exp_z = f32x4_mul(exp_r, pow2k);

        let t = f32x4_div(one, f32x4_add(one, f32x4_mul(p_const, ax)));
        let poly = f32x4_mul(
            t,
            f32x4_add(
                a1,
                f32x4_mul(
                    t,
                    f32x4_add(
                        a2,
                        f32x4_mul(
                            t,
                            f32x4_add(a3, f32x4_mul(t, f32x4_add(a4, f32x4_mul(t, a5)))),
                        ),
                    ),
                ),
            ),
        );
        let erf_abs = f32x4_sub(one, f32x4_mul(poly, exp_z));
        let erf_signed = v128_xor(erf_abs, v128_and(v, sign_mask));
        let out = f32x4_mul(f32x4_mul(v, half), f32x4_add(erf_signed, one));
        v128_store(ptr.add(i).cast::<v128>(), out);
        i += 4;
    }

    let inv_s = core::f32::consts::FRAC_1_SQRT_2;
    while i < n {
        let v = *ptr.add(i);
        *ptr.add(i) = v * 0.5 * (erf_f32(v * inv_s) + 1.0);
        i += 1;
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
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            layer_norm_rows_simd(src, dst, rows, dim, gamma, beta, eps);
        }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::layer_norm_rows(src, dst, rows, dim, gamma, beta, eps);
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::layer_norm_rows(src, dst, rows, dim, gamma, beta, eps);
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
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
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
unsafe fn layer_norm_rows_simd(
    src: &[f32],
    dst: &mut [f32],
    rows: usize,
    dim: usize,
    gamma: &[f32],
    beta: &[f32],
    eps: f32,
) {
    let g_ptr = gamma.as_ptr();
    let b_ptr = beta.as_ptr();
    let inv_dim = 1.0f32 / (dim as f32);

    for r in 0..rows {
        let base = r * dim;
        let in_ptr = src.as_ptr().add(base);
        let out_ptr = dst.as_mut_ptr().add(base);

        let mut vsum = f32x4_splat(0.0);
        let mut i = 0usize;
        while i + 4 <= dim {
            vsum = f32x4_add(vsum, v128_load(in_ptr.add(i).cast::<v128>()));
            i += 4;
        }
        let mut sum = f32x4_extract_lane::<0>(vsum)
            + f32x4_extract_lane::<1>(vsum)
            + f32x4_extract_lane::<2>(vsum)
            + f32x4_extract_lane::<3>(vsum);
        while i < dim {
            sum += *in_ptr.add(i);
            i += 1;
        }
        let mean = sum * inv_dim;
        let vmean = f32x4_splat(mean);

        let mut vvar = f32x4_splat(0.0);
        let mut i = 0usize;
        while i + 4 <= dim {
            let d = f32x4_sub(v128_load(in_ptr.add(i).cast::<v128>()), vmean);
            vvar = f32x4_add(vvar, f32x4_mul(d, d));
            i += 4;
        }
        let mut var_sum = f32x4_extract_lane::<0>(vvar)
            + f32x4_extract_lane::<1>(vvar)
            + f32x4_extract_lane::<2>(vvar)
            + f32x4_extract_lane::<3>(vvar);
        while i < dim {
            let d = *in_ptr.add(i) - mean;
            var_sum += d * d;
            i += 1;
        }
        let inv_std = 1.0f32 / (var_sum * inv_dim + eps).sqrt();
        let vinv = f32x4_splat(inv_std);

        let mut i = 0usize;
        while i + 4 <= dim {
            let x = v128_load(in_ptr.add(i).cast::<v128>());
            let g = v128_load(g_ptr.add(i).cast::<v128>());
            let b = v128_load(b_ptr.add(i).cast::<v128>());
            let y = f32x4_add(f32x4_mul(f32x4_mul(f32x4_sub(x, vmean), vinv), g), b);
            v128_store(out_ptr.add(i).cast::<v128>(), y);
            i += 4;
        }
        while i < dim {
            *out_ptr.add(i) = (*in_ptr.add(i) - mean) * inv_std * *g_ptr.add(i) + *b_ptr.add(i);
            i += 1;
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
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe { dynamic_quantize_centered_i16_simd(src, out_centered) }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::dynamic_quantize_centered_i16(src, out_centered)
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::dynamic_quantize_centered_i16(src, out_centered)
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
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
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
unsafe fn dynamic_quantize_centered_i16_simd(src: &[f32], out_centered: &mut [i16]) -> f32 {
    let n = src.len();
    let s_ptr = src.as_ptr();
    let d_ptr = out_centered.as_mut_ptr();

    let mut vmin = f32x4_splat(0.0);
    let mut vmax = f32x4_splat(0.0);
    let mut i = 0usize;
    while i + 4 <= n {
        let v = v128_load(s_ptr.add(i).cast::<v128>());
        vmin = f32x4_pmin(vmin, v);
        vmax = f32x4_pmax(vmax, v);
        i += 4;
    }
    let mut rmin = f32x4_extract_lane::<0>(vmin)
        .min(f32x4_extract_lane::<1>(vmin))
        .min(f32x4_extract_lane::<2>(vmin))
        .min(f32x4_extract_lane::<3>(vmin));
    let mut rmax = f32x4_extract_lane::<0>(vmax)
        .max(f32x4_extract_lane::<1>(vmax))
        .max(f32x4_extract_lane::<2>(vmax))
        .max(f32x4_extract_lane::<3>(vmax));
    while i < n {
        let v = *s_ptr.add(i);
        if v < rmin {
            rmin = v;
        }
        if v > rmax {
            rmax = v;
        }
        i += 1;
    }

    let scale = (rmax - rmin) / 255.0f32;
    if scale <= 0.0 || !scale.is_finite() {
        for q in out_centered[..n].iter_mut() {
            *q = 0;
        }
        return 0.0;
    }
    let zp = ((-rmin) / scale).round_ties_even().clamp(0.0, 255.0);
    let zp_i16 = zp as i16;

    let vscale = f32x4_splat(scale);
    let vzp = f32x4_splat(zp);
    let vzero = f32x4_splat(0.0);
    let v255 = f32x4_splat(255.0);
    let vzp_i16 = i16x8_splat(zp_i16);

    let mut i = 0usize;
    while i + 8 <= n {
        let v0 = v128_load(s_ptr.add(i).cast::<v128>());
        let v1 = v128_load(s_ptr.add(i + 4).cast::<v128>());
        let q0 = f32x4_pmin(
            v255,
            f32x4_pmax(vzero, f32x4_add(f32x4_nearest(f32x4_div(v0, vscale)), vzp)),
        );
        let q1 = f32x4_pmin(
            v255,
            f32x4_pmax(vzero, f32x4_add(f32x4_nearest(f32x4_div(v1, vscale)), vzp)),
        );
        let i0 = i32x4_trunc_sat_f32x4(q0);
        let i1 = i32x4_trunc_sat_f32x4(q1);
        let centered = i16x8_sub(i16x8_narrow_i32x4(i0, i1), vzp_i16);
        v128_store(d_ptr.add(i).cast::<v128>(), centered);
        i += 8;
    }
    while i < n {
        let v = *s_ptr.add(i);
        let q = ((v / scale).round_ties_even() + zp).clamp(0.0, 255.0) as i16;
        *d_ptr.add(i) = q - zp_i16;
        i += 1;
    }
    scale
}
