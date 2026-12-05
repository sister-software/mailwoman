// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Quantized int8/i16 GEMM and float32 vector inner loops with hand-tuned `wasm32-simd128`
//! kernels and exact scalar fallbacks for native testing and non-SIMD hosts.
//!
//! Because activations are centered to `i16` (`q_u8 - x_zp` in `[-255, 255]`) and weights are
//! symmetric `i8` (`[-128, 127]`, `w_zp = 0`), every product fits in `[-32640, 32640]` and
//! `wasm32::i32x4_dot_i16x8` accumulates 16 MACs per 6 SIMD instructions with zero overflow
//! for inner dimensions up to 32,768.

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::*;

/// Returns `true` when compiled with WebAssembly `simd128` instructions.
#[inline]
pub const fn is_simd128() -> bool {
    cfg!(all(target_arch = "wasm32", target_feature = "simd128"))
}

/// Exact integer dot product `sum_k a[k] * b[k]` for centered `i16` activations and symmetric `i8` weights.
#[inline]
pub fn dot_i16_i8(a: &[i16], b: &[i8]) -> i32 {
    debug_assert_eq!(a.len(), b.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe { dot_i16_i8_simd(a, b) }
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        let mut acc = 0i32;
        for (&x, &w) in a.iter().zip(b.iter()) {
            acc += i32::from(x) * i32::from(w);
        }
        acc
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
#[inline]
unsafe fn dot_i16_i8_simd(a: &[i16], b: &[i8]) -> i32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = i32x4_splat(0);
    let mut k = 0usize;
    while k + 16 <= n {
        let w16 = v128_load(b_ptr.add(k).cast::<v128>());
        let x_lo = v128_load(a_ptr.add(k).cast::<v128>());
        let x_hi = v128_load(a_ptr.add(k + 8).cast::<v128>());
        let w_lo = i16x8_extend_low_i8x16(w16);
        let w_hi = i16x8_extend_high_i8x16(w16);
        acc = i32x4_add(acc, i32x4_dot_i16x8(x_lo, w_lo));
        acc = i32x4_add(acc, i32x4_dot_i16x8(x_hi, w_hi));
        k += 16;
    }
    let mut sum = i32x4_extract_lane::<0>(acc)
        + i32x4_extract_lane::<1>(acc)
        + i32x4_extract_lane::<2>(acc)
        + i32x4_extract_lane::<3>(acc);
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

/// 4-way output-unrolled quantized GEMM:
/// `dst[m, n] = (sum_k a_centered[m, k] * w[n, k]) as f32 * combined_scale + bias[n]`.
///
/// `a_centered` has shape `[rows, in_dim]`, `w` has row-major shape `[out_dim, in_dim]`,
/// `bias` has length `out_dim`, and `dst` has shape `[rows, out_dim]`.
#[allow(clippy::too_many_arguments)]
pub fn linear_qint8_prequant(
    a_centered: &[i16],
    w: &[i8],
    bias: &[f32],
    combined_scale: f32,
    rows: usize,
    in_dim: usize,
    out_dim: usize,
    dst: &mut [f32],
) {
    debug_assert!(a_centered.len() >= rows * in_dim);
    debug_assert_eq!(w.len(), out_dim * in_dim);
    debug_assert_eq!(bias.len(), out_dim);
    debug_assert!(dst.len() >= rows * out_dim);

    if combined_scale == 0.0 {
        for m in 0..rows {
            dst[m * out_dim..(m + 1) * out_dim].copy_from_slice(bias);
        }
        return;
    }

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            linear_qint8_prequant_simd(
                a_centered,
                w,
                bias,
                combined_scale,
                rows,
                in_dim,
                out_dim,
                dst,
            );
        }
    }

    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        for m in 0..rows {
            let a_row = &a_centered[m * in_dim..(m + 1) * in_dim];
            let d_row = &mut dst[m * out_dim..(m + 1) * out_dim];
            let mut n = 0usize;
            while n + 4 <= out_dim {
                let w0 = &w[n * in_dim..(n + 1) * in_dim];
                let w1 = &w[(n + 1) * in_dim..(n + 2) * in_dim];
                let w2 = &w[(n + 2) * in_dim..(n + 3) * in_dim];
                let w3 = &w[(n + 3) * in_dim..(n + 4) * in_dim];
                let mut s0 = 0i32;
                let mut s1 = 0i32;
                let mut s2 = 0i32;
                let mut s3 = 0i32;
                for k in 0..in_dim {
                    let x = i32::from(a_row[k]);
                    s0 += x * i32::from(w0[k]);
                    s1 += x * i32::from(w1[k]);
                    s2 += x * i32::from(w2[k]);
                    s3 += x * i32::from(w3[k]);
                }
                d_row[n] = (s0 as f32) * combined_scale + bias[n];
                d_row[n + 1] = (s1 as f32) * combined_scale + bias[n + 1];
                d_row[n + 2] = (s2 as f32) * combined_scale + bias[n + 2];
                d_row[n + 3] = (s3 as f32) * combined_scale + bias[n + 3];
                n += 4;
            }
            while n < out_dim {
                let s = dot_i16_i8(a_row, &w[n * in_dim..(n + 1) * in_dim]);
                d_row[n] = (s as f32) * combined_scale + bias[n];
                n += 1;
            }
        }
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
#[allow(clippy::too_many_arguments)]
unsafe fn linear_qint8_prequant_simd(
    a_centered: &[i16],
    w: &[i8],
    bias: &[f32],
    combined_scale: f32,
    rows: usize,
    in_dim: usize,
    out_dim: usize,
    dst: &mut [f32],
) {
    let w_base = w.as_ptr();
    let a_base = a_centered.as_ptr();
    let mut m = 0usize;

    // Tile 4 activation rows against each weight row so `w` is loaded and sign-extended once per 4 tokens.
    while m + 4 <= rows {
        let a0 = a_base.add(m * in_dim);
        let a1 = a_base.add((m + 1) * in_dim);
        let a2 = a_base.add((m + 2) * in_dim);
        let a3 = a_base.add((m + 3) * in_dim);
        for n in 0..out_dim {
            let wn = w_base.add(n * in_dim);
            let mut acc0 = i32x4_splat(0);
            let mut acc1 = i32x4_splat(0);
            let mut acc2 = i32x4_splat(0);
            let mut acc3 = i32x4_splat(0);
            let mut k = 0usize;
            while k + 16 <= in_dim {
                let b = v128_load(wn.add(k).cast::<v128>());
                let w_lo = i16x8_extend_low_i8x16(b);
                let w_hi = i16x8_extend_high_i8x16(b);

                acc0 = i32x4_add(
                    acc0,
                    i32x4_dot_i16x8(v128_load(a0.add(k).cast::<v128>()), w_lo),
                );
                acc0 = i32x4_add(
                    acc0,
                    i32x4_dot_i16x8(v128_load(a0.add(k + 8).cast::<v128>()), w_hi),
                );

                acc1 = i32x4_add(
                    acc1,
                    i32x4_dot_i16x8(v128_load(a1.add(k).cast::<v128>()), w_lo),
                );
                acc1 = i32x4_add(
                    acc1,
                    i32x4_dot_i16x8(v128_load(a1.add(k + 8).cast::<v128>()), w_hi),
                );

                acc2 = i32x4_add(
                    acc2,
                    i32x4_dot_i16x8(v128_load(a2.add(k).cast::<v128>()), w_lo),
                );
                acc2 = i32x4_add(
                    acc2,
                    i32x4_dot_i16x8(v128_load(a2.add(k + 8).cast::<v128>()), w_hi),
                );

                acc3 = i32x4_add(
                    acc3,
                    i32x4_dot_i16x8(v128_load(a3.add(k).cast::<v128>()), w_lo),
                );
                acc3 = i32x4_add(
                    acc3,
                    i32x4_dot_i16x8(v128_load(a3.add(k + 8).cast::<v128>()), w_hi),
                );

                k += 16;
            }
            let mut s0 = i32x4_extract_lane::<0>(acc0)
                + i32x4_extract_lane::<1>(acc0)
                + i32x4_extract_lane::<2>(acc0)
                + i32x4_extract_lane::<3>(acc0);
            let mut s1 = i32x4_extract_lane::<0>(acc1)
                + i32x4_extract_lane::<1>(acc1)
                + i32x4_extract_lane::<2>(acc1)
                + i32x4_extract_lane::<3>(acc1);
            let mut s2 = i32x4_extract_lane::<0>(acc2)
                + i32x4_extract_lane::<1>(acc2)
                + i32x4_extract_lane::<2>(acc2)
                + i32x4_extract_lane::<3>(acc2);
            let mut s3 = i32x4_extract_lane::<0>(acc3)
                + i32x4_extract_lane::<1>(acc3)
                + i32x4_extract_lane::<2>(acc3)
                + i32x4_extract_lane::<3>(acc3);
            while k < in_dim {
                let wv = i32::from(*wn.add(k));
                s0 += i32::from(*a0.add(k)) * wv;
                s1 += i32::from(*a1.add(k)) * wv;
                s2 += i32::from(*a2.add(k)) * wv;
                s3 += i32::from(*a3.add(k)) * wv;
                k += 1;
            }
            let bn = bias[n];
            dst[m * out_dim + n] = (s0 as f32) * combined_scale + bn;
            dst[(m + 1) * out_dim + n] = (s1 as f32) * combined_scale + bn;
            dst[(m + 2) * out_dim + n] = (s2 as f32) * combined_scale + bn;
            dst[(m + 3) * out_dim + n] = (s3 as f32) * combined_scale + bn;
        }
        m += 4;
    }

    while m < rows {
        let a_ptr = a_base.add(m * in_dim);
        let d_row = &mut dst[m * out_dim..(m + 1) * out_dim];
        let mut n = 0usize;
        while n + 4 <= out_dim {
            let w0 = w_base.add(n * in_dim);
            let w1 = w_base.add((n + 1) * in_dim);
            let w2 = w_base.add((n + 2) * in_dim);
            let w3 = w_base.add((n + 3) * in_dim);
            let mut acc0 = i32x4_splat(0);
            let mut acc1 = i32x4_splat(0);
            let mut acc2 = i32x4_splat(0);
            let mut acc3 = i32x4_splat(0);
            let mut k = 0usize;
            while k + 16 <= in_dim {
                let x_lo = v128_load(a_ptr.add(k).cast::<v128>());
                let x_hi = v128_load(a_ptr.add(k + 8).cast::<v128>());

                let b0 = v128_load(w0.add(k).cast::<v128>());
                acc0 = i32x4_add(acc0, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(b0)));
                acc0 = i32x4_add(acc0, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(b0)));

                let b1 = v128_load(w1.add(k).cast::<v128>());
                acc1 = i32x4_add(acc1, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(b1)));
                acc1 = i32x4_add(acc1, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(b1)));

                let b2 = v128_load(w2.add(k).cast::<v128>());
                acc2 = i32x4_add(acc2, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(b2)));
                acc2 = i32x4_add(acc2, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(b2)));

                let b3 = v128_load(w3.add(k).cast::<v128>());
                acc3 = i32x4_add(acc3, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(b3)));
                acc3 = i32x4_add(acc3, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(b3)));

                k += 16;
            }
            let mut s0 = i32x4_extract_lane::<0>(acc0)
                + i32x4_extract_lane::<1>(acc0)
                + i32x4_extract_lane::<2>(acc0)
                + i32x4_extract_lane::<3>(acc0);
            let mut s1 = i32x4_extract_lane::<0>(acc1)
                + i32x4_extract_lane::<1>(acc1)
                + i32x4_extract_lane::<2>(acc1)
                + i32x4_extract_lane::<3>(acc1);
            let mut s2 = i32x4_extract_lane::<0>(acc2)
                + i32x4_extract_lane::<1>(acc2)
                + i32x4_extract_lane::<2>(acc2)
                + i32x4_extract_lane::<3>(acc2);
            let mut s3 = i32x4_extract_lane::<0>(acc3)
                + i32x4_extract_lane::<1>(acc3)
                + i32x4_extract_lane::<2>(acc3)
                + i32x4_extract_lane::<3>(acc3);
            while k < in_dim {
                let x = i32::from(*a_ptr.add(k));
                s0 += x * i32::from(*w0.add(k));
                s1 += x * i32::from(*w1.add(k));
                s2 += x * i32::from(*w2.add(k));
                s3 += x * i32::from(*w3.add(k));
                k += 1;
            }
            d_row[n] = (s0 as f32) * combined_scale + bias[n];
            d_row[n + 1] = (s1 as f32) * combined_scale + bias[n + 1];
            d_row[n + 2] = (s2 as f32) * combined_scale + bias[n + 2];
            d_row[n + 3] = (s3 as f32) * combined_scale + bias[n + 3];
            n += 4;
        }
        while n < out_dim {
            let s = dot_i16_i8_simd(
                core::slice::from_raw_parts(a_ptr, in_dim),
                core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim),
            );
            d_row[n] = (s as f32) * combined_scale + bias[n];
            n += 1;
        }
        m += 1;
    }
}

/// Vector-matrix product `dst[j] = (sum_g v_centered[g] * w[g, j]) as f32 * combined_scale`
/// for SMEAR LoRA blending (`[1, G] @ [G, M] -> [M]`).
pub fn vec_mat_qint8_prequant(
    v_centered: &[i16],
    w: &[i8],
    combined_scale: f32,
    g_len: usize,
    cols: usize,
    dst: &mut [f32],
) {
    debug_assert!(v_centered.len() >= g_len);
    debug_assert_eq!(w.len(), g_len * cols);
    debug_assert!(dst.len() >= cols);

    if combined_scale == 0.0 {
        for x in dst[..cols].iter_mut() {
            *x = 0.0;
        }
        return;
    }

    // Accumulate in f32 across G (G is 10, exact for integer products <= 255*128*10 = 326,400 < 2^24).
    let v0 = f32::from(v_centered[0]);
    let row0 = &w[0..cols];
    for j in 0..cols {
        dst[j] = v0 * f32::from(row0[j]);
    }
    for g in 1..g_len {
        let vg = f32::from(v_centered[g]);
        if vg == 0.0 {
            continue;
        }
        let row = &w[g * cols..(g + 1) * cols];
        for j in 0..cols {
            dst[j] += vg * f32::from(row[j]);
        }
    }
    for x in dst[..cols].iter_mut() {
        *x *= combined_scale;
    }
}

/// Float32 dot product `sum_k a[k] * b[k]`.
#[inline]
pub fn dot_f32(a: &[f32], b: &[f32]) -> f32 {
    debug_assert_eq!(a.len(), b.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe { dot_f32_simd(a, b) }
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        let mut acc = 0.0f32;
        for (&x, &y) in a.iter().zip(b.iter()) {
            acc += x * y;
        }
        acc
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
#[inline]
unsafe fn dot_f32_simd(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = f32x4_splat(0.0);
    let mut k = 0usize;
    while k + 4 <= n {
        let va = v128_load(a_ptr.add(k).cast::<v128>());
        let vb = v128_load(b_ptr.add(k).cast::<v128>());
        acc = f32x4_add(acc, f32x4_mul(va, vb));
        k += 4;
    }
    let mut sum = f32x4_extract_lane::<0>(acc)
        + f32x4_extract_lane::<1>(acc)
        + f32x4_extract_lane::<2>(acc)
        + f32x4_extract_lane::<3>(acc);
    while k < n {
        sum += *a_ptr.add(k) * *b_ptr.add(k);
        k += 1;
    }
    sum
}

/// Float32 axpy: `dst[i] += alpha * src[i]`.
#[inline]
pub fn axpy_f32(dst: &mut [f32], src: &[f32], alpha: f32) {
    debug_assert_eq!(dst.len(), src.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            let n = dst.len();
            let d_ptr = dst.as_mut_ptr();
            let s_ptr = src.as_ptr();
            let va = f32x4_splat(alpha);
            let mut k = 0usize;
            while k + 4 <= n {
                let vd = v128_load(d_ptr.add(k).cast::<v128>());
                let vs = v128_load(s_ptr.add(k).cast::<v128>());
                v128_store(
                    d_ptr.add(k).cast::<v128>(),
                    f32x4_add(vd, f32x4_mul(va, vs)),
                );
                k += 4;
            }
            while k < n {
                *d_ptr.add(k) += alpha * *s_ptr.add(k);
                k += 1;
            }
        }
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        for (d, &s) in dst.iter_mut().zip(src.iter()) {
            *d += alpha * s;
        }
    }
}
