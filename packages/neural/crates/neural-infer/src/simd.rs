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

/// Returns the active SIMD backend identifier for diagnostics.
pub fn backend_name() -> &'static str {
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        "wasm-simd128"
    }
    #[cfg(all(target_arch = "wasm32", not(target_feature = "simd128")))]
    {
        "wasm-scalar"
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::backend_name()
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::backend_name()
    }
    #[cfg(not(any(
        target_arch = "wasm32",
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
        "native-scalar"
    }
}

/// Exact integer dot product `sum_k a[k] * b[k]` for centered `i16` activations and symmetric `i8` weights.
#[inline]
pub fn dot_i16_i8(a: &[i16], b: &[i8]) -> i32 {
    debug_assert_eq!(a.len(), b.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe { dot_i16_i8_simd(a, b) }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::dot_i16_i8(a, b)
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::dot_i16_i8(a, b)
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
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
unsafe fn hsum_i32x4(v: v128) -> i32 {
    let hi = i32x4_shuffle::<2, 3, 0, 1>(v, v);
    let s1 = i32x4_add(v, hi);
    i32x4_extract_lane::<0>(s1) + i32x4_extract_lane::<1>(s1)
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
    let mut sum = hsum_i32x4(acc);
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

/// Computes four exact integer dot products `a · b0..b3` in one pass over `a`.
#[inline]
pub fn dot_i16_i8_x4(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    debug_assert_eq!(a.len(), b0.len());
    debug_assert_eq!(a.len(), b1.len());
    debug_assert_eq!(a.len(), b2.len());
    debug_assert_eq!(a.len(), b3.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe { dot_i16_i8_x4_simd(a, b0, b1, b2, b3) }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::dot_i16_i8_x4(a, b0, b1, b2, b3)
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::dot_i16_i8_x4(a, b0, b1, b2, b3)
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
        let mut s0 = 0i32;
        let mut s1 = 0i32;
        let mut s2 = 0i32;
        let mut s3 = 0i32;
        for k in 0..a.len() {
            let x = i32::from(a[k]);
            s0 += x * i32::from(b0[k]);
            s1 += x * i32::from(b1[k]);
            s2 += x * i32::from(b2[k]);
            s3 += x * i32::from(b3[k]);
        }
        [s0, s1, s2, s3]
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
#[inline]
unsafe fn dot_i16_i8_x4_simd(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let p0 = b0.as_ptr();
    let p1 = b1.as_ptr();
    let p2 = b2.as_ptr();
    let p3 = b3.as_ptr();
    let mut acc0 = i32x4_splat(0);
    let mut acc1 = i32x4_splat(0);
    let mut acc2 = i32x4_splat(0);
    let mut acc3 = i32x4_splat(0);
    let mut k = 0usize;
    while k + 16 <= n {
        let x_lo = v128_load(a_ptr.add(k).cast::<v128>());
        let x_hi = v128_load(a_ptr.add(k + 8).cast::<v128>());

        let w0 = v128_load(p0.add(k).cast::<v128>());
        acc0 = i32x4_add(acc0, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(w0)));
        acc0 = i32x4_add(acc0, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(w0)));

        let w1 = v128_load(p1.add(k).cast::<v128>());
        acc1 = i32x4_add(acc1, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(w1)));
        acc1 = i32x4_add(acc1, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(w1)));

        let w2 = v128_load(p2.add(k).cast::<v128>());
        acc2 = i32x4_add(acc2, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(w2)));
        acc2 = i32x4_add(acc2, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(w2)));

        let w3 = v128_load(p3.add(k).cast::<v128>());
        acc3 = i32x4_add(acc3, i32x4_dot_i16x8(x_lo, i16x8_extend_low_i8x16(w3)));
        acc3 = i32x4_add(acc3, i32x4_dot_i16x8(x_hi, i16x8_extend_high_i8x16(w3)));

        k += 16;
    }
    let mut s0 = hsum_i32x4(acc0);
    let mut s1 = hsum_i32x4(acc1);
    let mut s2 = hsum_i32x4(acc2);
    let mut s3 = hsum_i32x4(acc3);
    while k < n {
        let x = i32::from(*a_ptr.add(k));
        s0 += x * i32::from(*p0.add(k));
        s1 += x * i32::from(*p1.add(k));
        s2 += x * i32::from(*p2.add(k));
        s3 += x * i32::from(*p3.add(k));
        k += 1;
    }
    [s0, s1, s2, s3]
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

    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::linear_qint8_prequant(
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

    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::linear_qint8_prequant(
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

    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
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
    let d_base = dst.as_mut_ptr();
    let b_base = bias.as_ptr();

    // Block output columns outer so each weight block stays L1/L2-resident across all
    // activation rows (32 * 512 B = 16 KiB; 16 * 1536 B = 24 KiB).
    let n_block = if in_dim <= 512 { 32usize } else { 16usize };
    let mut n0 = 0usize;

    while n0 < out_dim {
        let n_end = (n0 + n_block).min(out_dim);
        let mut m = 0usize;

        // 8x1 microkernel: 8 activation rows share one weight load and one i8->i16 sign-extend
        // (8 accumulators + b + w + x = 11 vector registers, avoiding XMM spills).
        while m + 8 <= rows {
            let a0 = a_base.add(m * in_dim);
            let a1 = a_base.add((m + 1) * in_dim);
            let a2 = a_base.add((m + 2) * in_dim);
            let a3 = a_base.add((m + 3) * in_dim);
            let a4 = a_base.add((m + 4) * in_dim);
            let a5 = a_base.add((m + 5) * in_dim);
            let a6 = a_base.add((m + 6) * in_dim);
            let a7 = a_base.add((m + 7) * in_dim);
            let d0 = d_base.add(m * out_dim);
            let d1 = d_base.add((m + 1) * out_dim);
            let d2 = d_base.add((m + 2) * out_dim);
            let d3 = d_base.add((m + 3) * out_dim);
            let d4 = d_base.add((m + 4) * out_dim);
            let d5 = d_base.add((m + 5) * out_dim);
            let d6 = d_base.add((m + 6) * out_dim);
            let d7 = d_base.add((m + 7) * out_dim);

            for n in n0..n_end {
                let wn = w_base.add(n * in_dim);
                let mut acc0 = i32x4_splat(0);
                let mut acc1 = i32x4_splat(0);
                let mut acc2 = i32x4_splat(0);
                let mut acc3 = i32x4_splat(0);
                let mut acc4 = i32x4_splat(0);
                let mut acc5 = i32x4_splat(0);
                let mut acc6 = i32x4_splat(0);
                let mut acc7 = i32x4_splat(0);
                let mut k = 0usize;

                while k + 16 <= in_dim {
                    let b = v128_load(wn.add(k).cast::<v128>());
                    let w_lo = i16x8_extend_low_i8x16(b);
                    acc0 = i32x4_add(
                        acc0,
                        i32x4_dot_i16x8(v128_load(a0.add(k).cast::<v128>()), w_lo),
                    );
                    acc1 = i32x4_add(
                        acc1,
                        i32x4_dot_i16x8(v128_load(a1.add(k).cast::<v128>()), w_lo),
                    );
                    acc2 = i32x4_add(
                        acc2,
                        i32x4_dot_i16x8(v128_load(a2.add(k).cast::<v128>()), w_lo),
                    );
                    acc3 = i32x4_add(
                        acc3,
                        i32x4_dot_i16x8(v128_load(a3.add(k).cast::<v128>()), w_lo),
                    );
                    acc4 = i32x4_add(
                        acc4,
                        i32x4_dot_i16x8(v128_load(a4.add(k).cast::<v128>()), w_lo),
                    );
                    acc5 = i32x4_add(
                        acc5,
                        i32x4_dot_i16x8(v128_load(a5.add(k).cast::<v128>()), w_lo),
                    );
                    acc6 = i32x4_add(
                        acc6,
                        i32x4_dot_i16x8(v128_load(a6.add(k).cast::<v128>()), w_lo),
                    );
                    acc7 = i32x4_add(
                        acc7,
                        i32x4_dot_i16x8(v128_load(a7.add(k).cast::<v128>()), w_lo),
                    );

                    let w_hi = i16x8_extend_high_i8x16(b);
                    acc0 = i32x4_add(
                        acc0,
                        i32x4_dot_i16x8(v128_load(a0.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc1 = i32x4_add(
                        acc1,
                        i32x4_dot_i16x8(v128_load(a1.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc2 = i32x4_add(
                        acc2,
                        i32x4_dot_i16x8(v128_load(a2.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc3 = i32x4_add(
                        acc3,
                        i32x4_dot_i16x8(v128_load(a3.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc4 = i32x4_add(
                        acc4,
                        i32x4_dot_i16x8(v128_load(a4.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc5 = i32x4_add(
                        acc5,
                        i32x4_dot_i16x8(v128_load(a5.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc6 = i32x4_add(
                        acc6,
                        i32x4_dot_i16x8(v128_load(a6.add(k + 8).cast::<v128>()), w_hi),
                    );
                    acc7 = i32x4_add(
                        acc7,
                        i32x4_dot_i16x8(v128_load(a7.add(k + 8).cast::<v128>()), w_hi),
                    );

                    k += 16;
                }

                let mut s0 = hsum_i32x4(acc0);
                let mut s1 = hsum_i32x4(acc1);
                let mut s2 = hsum_i32x4(acc2);
                let mut s3 = hsum_i32x4(acc3);
                let mut s4 = hsum_i32x4(acc4);
                let mut s5 = hsum_i32x4(acc5);
                let mut s6 = hsum_i32x4(acc6);
                let mut s7 = hsum_i32x4(acc7);

                while k < in_dim {
                    let wv = i32::from(*wn.add(k));
                    s0 += i32::from(*a0.add(k)) * wv;
                    s1 += i32::from(*a1.add(k)) * wv;
                    s2 += i32::from(*a2.add(k)) * wv;
                    s3 += i32::from(*a3.add(k)) * wv;
                    s4 += i32::from(*a4.add(k)) * wv;
                    s5 += i32::from(*a5.add(k)) * wv;
                    s6 += i32::from(*a6.add(k)) * wv;
                    s7 += i32::from(*a7.add(k)) * wv;
                    k += 1;
                }

                let bn = *b_base.add(n);
                *d0.add(n) = (s0 as f32) * combined_scale + bn;
                *d1.add(n) = (s1 as f32) * combined_scale + bn;
                *d2.add(n) = (s2 as f32) * combined_scale + bn;
                *d3.add(n) = (s3 as f32) * combined_scale + bn;
                *d4.add(n) = (s4 as f32) * combined_scale + bn;
                *d5.add(n) = (s5 as f32) * combined_scale + bn;
                *d6.add(n) = (s6 as f32) * combined_scale + bn;
                *d7.add(n) = (s7 as f32) * combined_scale + bn;
            }

            m += 8;
        }

        // 4x1 tile when 4..7 rows remain.
        while m + 4 <= rows {
            let a0 = a_base.add(m * in_dim);
            let a1 = a_base.add((m + 1) * in_dim);
            let a2 = a_base.add((m + 2) * in_dim);
            let a3 = a_base.add((m + 3) * in_dim);
            let d0 = d_base.add(m * out_dim);
            let d1 = d_base.add((m + 1) * out_dim);
            let d2 = d_base.add((m + 2) * out_dim);
            let d3 = d_base.add((m + 3) * out_dim);

            for n in n0..n_end {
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
                let mut s0 = hsum_i32x4(acc0);
                let mut s1 = hsum_i32x4(acc1);
                let mut s2 = hsum_i32x4(acc2);
                let mut s3 = hsum_i32x4(acc3);
                while k < in_dim {
                    let wv = i32::from(*wn.add(k));
                    s0 += i32::from(*a0.add(k)) * wv;
                    s1 += i32::from(*a1.add(k)) * wv;
                    s2 += i32::from(*a2.add(k)) * wv;
                    s3 += i32::from(*a3.add(k)) * wv;
                    k += 1;
                }
                let bn = *b_base.add(n);
                *d0.add(n) = (s0 as f32) * combined_scale + bn;
                *d1.add(n) = (s1 as f32) * combined_scale + bn;
                *d2.add(n) = (s2 as f32) * combined_scale + bn;
                *d3.add(n) = (s3 as f32) * combined_scale + bn;
            }

            m += 4;
        }

        // Handle remaining 1..3 rows in a single pass while `w[n0..n_end]` is hot in L1/L2.
        match rows - m {
            3 => {
                let a0 = a_base.add(m * in_dim);
                let a1 = a_base.add((m + 1) * in_dim);
                let a2 = a_base.add((m + 2) * in_dim);
                let d0 = d_base.add(m * out_dim);
                let d1 = d_base.add((m + 1) * out_dim);
                let d2 = d_base.add((m + 2) * out_dim);
                let mut n = n0;
                while n + 2 <= n_end {
                    let w0 = w_base.add(n * in_dim);
                    let w1 = w_base.add((n + 1) * in_dim);
                    let mut acc00 = i32x4_splat(0);
                    let mut acc01 = i32x4_splat(0);
                    let mut acc10 = i32x4_splat(0);
                    let mut acc11 = i32x4_splat(0);
                    let mut acc20 = i32x4_splat(0);
                    let mut acc21 = i32x4_splat(0);
                    let mut k = 0usize;
                    while k + 16 <= in_dim {
                        let b0 = v128_load(w0.add(k).cast::<v128>());
                        let b1 = v128_load(w1.add(k).cast::<v128>());

                        let w0_lo = i16x8_extend_low_i8x16(b0);
                        let w1_lo = i16x8_extend_low_i8x16(b1);

                        let x0 = v128_load(a0.add(k).cast::<v128>());
                        acc00 = i32x4_add(acc00, i32x4_dot_i16x8(x0, w0_lo));
                        acc01 = i32x4_add(acc01, i32x4_dot_i16x8(x0, w1_lo));

                        let x1 = v128_load(a1.add(k).cast::<v128>());
                        acc10 = i32x4_add(acc10, i32x4_dot_i16x8(x1, w0_lo));
                        acc11 = i32x4_add(acc11, i32x4_dot_i16x8(x1, w1_lo));

                        let x2 = v128_load(a2.add(k).cast::<v128>());
                        acc20 = i32x4_add(acc20, i32x4_dot_i16x8(x2, w0_lo));
                        acc21 = i32x4_add(acc21, i32x4_dot_i16x8(x2, w1_lo));

                        let w0_hi = i16x8_extend_high_i8x16(b0);
                        let w1_hi = i16x8_extend_high_i8x16(b1);

                        let x0h = v128_load(a0.add(k + 8).cast::<v128>());
                        acc00 = i32x4_add(acc00, i32x4_dot_i16x8(x0h, w0_hi));
                        acc01 = i32x4_add(acc01, i32x4_dot_i16x8(x0h, w1_hi));

                        let x1h = v128_load(a1.add(k + 8).cast::<v128>());
                        acc10 = i32x4_add(acc10, i32x4_dot_i16x8(x1h, w0_hi));
                        acc11 = i32x4_add(acc11, i32x4_dot_i16x8(x1h, w1_hi));

                        let x2h = v128_load(a2.add(k + 8).cast::<v128>());
                        acc20 = i32x4_add(acc20, i32x4_dot_i16x8(x2h, w0_hi));
                        acc21 = i32x4_add(acc21, i32x4_dot_i16x8(x2h, w1_hi));

                        k += 16;
                    }
                    let mut s00 = hsum_i32x4(acc00);
                    let mut s01 = hsum_i32x4(acc01);
                    let mut s10 = hsum_i32x4(acc10);
                    let mut s11 = hsum_i32x4(acc11);
                    let mut s20 = hsum_i32x4(acc20);
                    let mut s21 = hsum_i32x4(acc21);
                    while k < in_dim {
                        let wv0 = i32::from(*w0.add(k));
                        let wv1 = i32::from(*w1.add(k));
                        let xv0 = i32::from(*a0.add(k));
                        let xv1 = i32::from(*a1.add(k));
                        let xv2 = i32::from(*a2.add(k));
                        s00 += xv0 * wv0;
                        s01 += xv0 * wv1;
                        s10 += xv1 * wv0;
                        s11 += xv1 * wv1;
                        s20 += xv2 * wv0;
                        s21 += xv2 * wv1;
                        k += 1;
                    }
                    let bn0 = *b_base.add(n);
                    let bn1 = *b_base.add(n + 1);
                    *d0.add(n) = (s00 as f32) * combined_scale + bn0;
                    *d0.add(n + 1) = (s01 as f32) * combined_scale + bn1;
                    *d1.add(n) = (s10 as f32) * combined_scale + bn0;
                    *d1.add(n + 1) = (s11 as f32) * combined_scale + bn1;
                    *d2.add(n) = (s20 as f32) * combined_scale + bn0;
                    *d2.add(n + 1) = (s21 as f32) * combined_scale + bn1;
                    n += 2;
                }
                if n < n_end {
                    let wn = core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim);
                    let bn = *b_base.add(n);
                    *d0.add(n) = (dot_i16_i8_simd(core::slice::from_raw_parts(a0, in_dim), wn)
                        as f32)
                        * combined_scale
                        + bn;
                    *d1.add(n) = (dot_i16_i8_simd(core::slice::from_raw_parts(a1, in_dim), wn)
                        as f32)
                        * combined_scale
                        + bn;
                    *d2.add(n) = (dot_i16_i8_simd(core::slice::from_raw_parts(a2, in_dim), wn)
                        as f32)
                        * combined_scale
                        + bn;
                }
            }
            2 => {
                let a0 = a_base.add(m * in_dim);
                let a1 = a_base.add((m + 1) * in_dim);
                let d0 = d_base.add(m * out_dim);
                let d1 = d_base.add((m + 1) * out_dim);
                let mut n = n0;
                // 2x2 zero-spill microkernel: 4 accumulators + 4 activation regs + b + w_lo + w_hi = 11 XMM regs.
                while n + 2 <= n_end {
                    let w0 = w_base.add(n * in_dim);
                    let w1 = w_base.add((n + 1) * in_dim);
                    let mut acc00 = i32x4_splat(0);
                    let mut acc01 = i32x4_splat(0);
                    let mut acc10 = i32x4_splat(0);
                    let mut acc11 = i32x4_splat(0);
                    let mut k = 0usize;
                    while k + 16 <= in_dim {
                        let x0_lo = v128_load(a0.add(k).cast::<v128>());
                        let x0_hi = v128_load(a0.add(k + 8).cast::<v128>());
                        let x1_lo = v128_load(a1.add(k).cast::<v128>());
                        let x1_hi = v128_load(a1.add(k + 8).cast::<v128>());

                        let b0 = v128_load(w0.add(k).cast::<v128>());
                        let wl0 = i16x8_extend_low_i8x16(b0);
                        let wh0 = i16x8_extend_high_i8x16(b0);
                        acc00 = i32x4_add(acc00, i32x4_dot_i16x8(x0_lo, wl0));
                        acc00 = i32x4_add(acc00, i32x4_dot_i16x8(x0_hi, wh0));
                        acc10 = i32x4_add(acc10, i32x4_dot_i16x8(x1_lo, wl0));
                        acc10 = i32x4_add(acc10, i32x4_dot_i16x8(x1_hi, wh0));

                        let b1 = v128_load(w1.add(k).cast::<v128>());
                        let wl1 = i16x8_extend_low_i8x16(b1);
                        let wh1 = i16x8_extend_high_i8x16(b1);
                        acc01 = i32x4_add(acc01, i32x4_dot_i16x8(x0_lo, wl1));
                        acc01 = i32x4_add(acc01, i32x4_dot_i16x8(x0_hi, wh1));
                        acc11 = i32x4_add(acc11, i32x4_dot_i16x8(x1_lo, wl1));
                        acc11 = i32x4_add(acc11, i32x4_dot_i16x8(x1_hi, wh1));

                        k += 16;
                    }
                    let mut s00 = hsum_i32x4(acc00);
                    let mut s01 = hsum_i32x4(acc01);
                    let mut s10 = hsum_i32x4(acc10);
                    let mut s11 = hsum_i32x4(acc11);
                    while k < in_dim {
                        let x0 = i32::from(*a0.add(k));
                        let x1 = i32::from(*a1.add(k));
                        let wv0 = i32::from(*w0.add(k));
                        let wv1 = i32::from(*w1.add(k));
                        s00 += x0 * wv0;
                        s01 += x0 * wv1;
                        s10 += x1 * wv0;
                        s11 += x1 * wv1;
                        k += 1;
                    }
                    let bn0 = *b_base.add(n);
                    let bn1 = *b_base.add(n + 1);
                    *d0.add(n) = (s00 as f32) * combined_scale + bn0;
                    *d0.add(n + 1) = (s01 as f32) * combined_scale + bn1;
                    *d1.add(n) = (s10 as f32) * combined_scale + bn0;
                    *d1.add(n + 1) = (s11 as f32) * combined_scale + bn1;
                    n += 2;
                }
                if n < n_end {
                    let wn = core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim);
                    let bn = *b_base.add(n);
                    *d0.add(n) = (dot_i16_i8_simd(core::slice::from_raw_parts(a0, in_dim), wn)
                        as f32)
                        * combined_scale
                        + bn;
                    *d1.add(n) = (dot_i16_i8_simd(core::slice::from_raw_parts(a1, in_dim), wn)
                        as f32)
                        * combined_scale
                        + bn;
                }
            }
            1 => {
                let a_ptr = a_base.add(m * in_dim);
                let d_ptr = d_base.add(m * out_dim);
                let mut n = n0;
                while n + 4 <= n_end {
                    let w0 = w_base.add(n * in_dim);
                    let w1 = w_base.add((n + 1) * in_dim);
                    let w2 = w_base.add((n + 2) * in_dim);
                    let w3 = w_base.add((n + 3) * in_dim);
                    let [s0, s1, s2, s3] = dot_i16_i8_x4_simd(
                        core::slice::from_raw_parts(a_ptr, in_dim),
                        core::slice::from_raw_parts(w0, in_dim),
                        core::slice::from_raw_parts(w1, in_dim),
                        core::slice::from_raw_parts(w2, in_dim),
                        core::slice::from_raw_parts(w3, in_dim),
                    );
                    *d_ptr.add(n) = (s0 as f32) * combined_scale + *b_base.add(n);
                    *d_ptr.add(n + 1) = (s1 as f32) * combined_scale + *b_base.add(n + 1);
                    *d_ptr.add(n + 2) = (s2 as f32) * combined_scale + *b_base.add(n + 2);
                    *d_ptr.add(n + 3) = (s3 as f32) * combined_scale + *b_base.add(n + 3);
                    n += 4;
                }
                while n < n_end {
                    let s = dot_i16_i8_simd(
                        core::slice::from_raw_parts(a_ptr, in_dim),
                        core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim),
                    );
                    *d_ptr.add(n) = (s as f32) * combined_scale + *b_base.add(n);
                    n += 1;
                }
            }
            _ => {}
        }

        n0 = n_end;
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

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            vec_mat_qint8_prequant_simd(v_centered, w, combined_scale, g_len, cols, dst);
        }
    }

    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::vec_mat_qint8_prequant(v_centered, w, combined_scale, g_len, cols, dst);
    }

    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::vec_mat_qint8_prequant(v_centered, w, combined_scale, g_len, cols, dst);
    }

    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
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
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[target_feature(enable = "simd128")]
unsafe fn vec_mat_qint8_prequant_simd(
    v_centered: &[i16],
    w: &[i8],
    combined_scale: f32,
    g_len: usize,
    cols: usize,
    dst: &mut [f32],
) {
    let w_base = w.as_ptr();
    let d_base = dst.as_mut_ptr();
    let vscale = f32x4_splat(combined_scale);
    let mut j = 0usize;
    while j + 16 <= cols {
        let mut acc0 = i32x4_splat(0);
        let mut acc1 = i32x4_splat(0);
        let mut acc2 = i32x4_splat(0);
        let mut acc3 = i32x4_splat(0);
        for g in 0..g_len {
            let vg_s = *v_centered.get_unchecked(g);
            if vg_s == 0 {
                continue;
            }
            debug_assert!(vg_s >= -255 && vg_s <= 255);
            let vg = i16x8_splat(vg_s);
            let b = v128_load(w_base.add(g * cols + j).cast::<v128>());
            let p_lo = i16x8_mul(vg, i16x8_extend_low_i8x16(b));
            let p_hi = i16x8_mul(vg, i16x8_extend_high_i8x16(b));
            acc0 = i32x4_add(acc0, i32x4_extend_low_i16x8(p_lo));
            acc1 = i32x4_add(acc1, i32x4_extend_high_i16x8(p_lo));
            acc2 = i32x4_add(acc2, i32x4_extend_low_i16x8(p_hi));
            acc3 = i32x4_add(acc3, i32x4_extend_high_i16x8(p_hi));
        }
        v128_store(
            d_base.add(j).cast::<v128>(),
            f32x4_mul(f32x4_convert_i32x4(acc0), vscale),
        );
        v128_store(
            d_base.add(j + 4).cast::<v128>(),
            f32x4_mul(f32x4_convert_i32x4(acc1), vscale),
        );
        v128_store(
            d_base.add(j + 8).cast::<v128>(),
            f32x4_mul(f32x4_convert_i32x4(acc2), vscale),
        );
        v128_store(
            d_base.add(j + 12).cast::<v128>(),
            f32x4_mul(f32x4_convert_i32x4(acc3), vscale),
        );
        j += 16;
    }
    while j < cols {
        let mut s = 0i32;
        for g in 0..g_len {
            s += i32::from(*v_centered.get_unchecked(g)) * i32::from(*w_base.add(g * cols + j));
        }
        *d_base.add(j) = (s as f32) * combined_scale;
        j += 1;
    }
}

/// Float32 elementwise addition in place: `dst[i] += src[i]`.
#[inline]
pub fn add_inplace_f32(dst: &mut [f32], src: &[f32]) {
    debug_assert_eq!(dst.len(), src.len());
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        unsafe {
            let n = dst.len();
            let d_ptr = dst.as_mut_ptr();
            let s_ptr = src.as_ptr();
            let mut k = 0usize;
            while k + 4 <= n {
                let vd = v128_load(d_ptr.add(k).cast::<v128>());
                let vs = v128_load(s_ptr.add(k).cast::<v128>());
                v128_store(d_ptr.add(k).cast::<v128>(), f32x4_add(vd, vs));
                k += 4;
            }
            while k < n {
                *d_ptr.add(k) += *s_ptr.add(k);
                k += 1;
            }
        }
    }
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::add_inplace_f32(dst, src);
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::add_inplace_f32(dst, src);
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
        for (d, &s) in dst.iter_mut().zip(src.iter()) {
            *d += s;
        }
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
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::dot_f32(a, b)
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::dot_f32(a, b)
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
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
    #[cfg(target_arch = "x86_64")]
    {
        crate::simd_x86::axpy_f32(dst, src, alpha);
    }
    #[cfg(target_arch = "aarch64")]
    {
        crate::simd_neon::axpy_f32(dst, src, alpha);
    }
    #[cfg(not(any(
        all(target_arch = "wasm32", target_feature = "simd128"),
        target_arch = "x86_64",
        target_arch = "aarch64"
    )))]
    {
        for (d, &s) in dst.iter_mut().zip(src.iter()) {
            *d += alpha * s;
        }
    }
}
