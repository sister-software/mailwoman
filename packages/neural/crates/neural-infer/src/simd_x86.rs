// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Runtime-dispatched x86_64 SIMD kernels (AVX-512 VNNI, AVX-512BW, and AVX2) for
//! `neural-infer`, with scalar fallbacks for hosts without AVX2.

use core::arch::x86_64::*;

use crate::math::erf_f32;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum X86Tier {
    Avx512Vnni,
    Avx512Bw,
    Avx2,
    Scalar,
}

#[inline]
fn detect_tier() -> X86Tier {
    if std::arch::is_x86_feature_detected!("avx512f")
        && std::arch::is_x86_feature_detected!("avx512bw")
    {
        if std::arch::is_x86_feature_detected!("avx512vnni") {
            return X86Tier::Avx512Vnni;
        }
        return X86Tier::Avx512Bw;
    }
    if std::arch::is_x86_feature_detected!("avx2") {
        return X86Tier::Avx2;
    }
    X86Tier::Scalar
}

/// Returns the active x86_64 SIMD backend name detected at runtime.
pub fn backend_name() -> &'static str {
    match detect_tier() {
        X86Tier::Avx512Vnni => "native-avx512vnni",
        X86Tier::Avx512Bw => "native-avx512",
        X86Tier::Avx2 => "native-avx2",
        X86Tier::Scalar => "native-scalar",
    }
}

#[target_feature(enable = "avx512f", enable = "avx512bw")]
#[inline]
unsafe fn hsum_epi32_512(v: __m512i) -> i32 {
    let lo256 = _mm512_castsi512_si256(v);
    let hi256 = _mm512_extracti64x4_epi64(v, 1);
    let s256 = _mm256_add_epi32(lo256, hi256);
    let lo128 = _mm256_castsi256_si128(s256);
    let hi128 = _mm256_extracti128_si256(s256, 1);
    let s128 = _mm_add_epi32(lo128, hi128);
    let shuf = _mm_shuffle_epi32(s128, 0b01_00_11_10);
    let s2 = _mm_add_epi32(s128, shuf);
    let shuf2 = _mm_shuffle_epi32(s2, 0b00_00_00_01);
    _mm_cvtsi128_si32(_mm_add_epi32(s2, shuf2))
}

#[target_feature(enable = "avx2")]
#[inline]
unsafe fn hsum_epi32_256(v: __m256i) -> i32 {
    let lo128 = _mm256_castsi256_si128(v);
    let hi128 = _mm256_extracti128_si256(v, 1);
    let s128 = _mm_add_epi32(lo128, hi128);
    let shuf = _mm_shuffle_epi32(s128, 0b01_00_11_10);
    let s2 = _mm_add_epi32(s128, shuf);
    let shuf2 = _mm_shuffle_epi32(s2, 0b00_00_00_01);
    _mm_cvtsi128_si32(_mm_add_epi32(s2, shuf2))
}

#[target_feature(enable = "avx2")]
#[inline]
unsafe fn hsum_ps_256(v: __m256) -> f32 {
    let lo128 = _mm256_castps256_ps128(v);
    let hi128 = _mm256_extractf128_ps(v, 1);
    let s128 = _mm_add_ps(lo128, hi128);
    let shuf = _mm_movehdup_ps(s128);
    let s2 = _mm_add_ps(s128, shuf);
    let hi = _mm_movehl_ps(shuf, s2);
    _mm_cvtss_f32(_mm_add_ss(s2, hi))
}

/// Exact integer dot product `sum_k a[k] * b[k]`.
#[inline]
pub fn dot_i16_i8(a: &[i16], b: &[i8]) -> i32 {
    match detect_tier() {
        X86Tier::Avx512Vnni => unsafe { dot_i16_i8_avx512vnni(a, b) },
        X86Tier::Avx512Bw => unsafe { dot_i16_i8_avx512bw(a, b) },
        X86Tier::Avx2 => unsafe { dot_i16_i8_avx2(a, b) },
        X86Tier::Scalar => dot_i16_i8_scalar(a, b),
    }
}

#[inline]
fn dot_i16_i8_scalar(a: &[i16], b: &[i8]) -> i32 {
    let mut acc = 0i32;
    for (&x, &w) in a.iter().zip(b.iter()) {
        acc += i32::from(x) * i32::from(w);
    }
    acc
}

#[target_feature(enable = "avx512f", enable = "avx512bw", enable = "avx512vnni")]
unsafe fn dot_i16_i8_avx512vnni(a: &[i16], b: &[i8]) -> i32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = _mm512_setzero_si512();
    let mut k = 0usize;
    while k + 32 <= n {
        let wv = _mm512_cvtepi8_epi16(_mm256_loadu_si256(b_ptr.add(k).cast::<__m256i>()));
        let xv = _mm512_loadu_si512(a_ptr.add(k).cast());
        acc = _mm512_dpwssd_epi32(acc, xv, wv);
        k += 32;
    }
    let mut sum = hsum_epi32_512(acc);
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

#[target_feature(enable = "avx512f", enable = "avx512bw")]
unsafe fn dot_i16_i8_avx512bw(a: &[i16], b: &[i8]) -> i32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = _mm512_setzero_si512();
    let mut k = 0usize;
    while k + 32 <= n {
        let wv = _mm512_cvtepi8_epi16(_mm256_loadu_si256(b_ptr.add(k).cast::<__m256i>()));
        let xv = _mm512_loadu_si512(a_ptr.add(k).cast());
        acc = _mm512_add_epi32(acc, _mm512_madd_epi16(xv, wv));
        k += 32;
    }
    let mut sum = hsum_epi32_512(acc);
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

#[target_feature(enable = "avx2")]
unsafe fn dot_i16_i8_avx2(a: &[i16], b: &[i8]) -> i32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = _mm256_setzero_si256();
    let mut k = 0usize;
    while k + 16 <= n {
        let wv = _mm256_cvtepi8_epi16(_mm_loadu_si128(b_ptr.add(k).cast::<__m128i>()));
        let xv = _mm256_loadu_si256(a_ptr.add(k).cast());
        acc = _mm256_add_epi32(acc, _mm256_madd_epi16(xv, wv));
        k += 16;
    }
    let mut sum = hsum_epi32_256(acc);
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

/// Computes four exact integer dot products `a · b0..b3` in one pass over `a`.
#[inline]
pub fn dot_i16_i8_x4(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    match detect_tier() {
        X86Tier::Avx512Vnni => unsafe { dot_i16_i8_x4_avx512vnni(a, b0, b1, b2, b3) },
        X86Tier::Avx512Bw => unsafe { dot_i16_i8_x4_avx512bw(a, b0, b1, b2, b3) },
        X86Tier::Avx2 => unsafe { dot_i16_i8_x4_avx2(a, b0, b1, b2, b3) },
        X86Tier::Scalar => {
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
}

#[target_feature(enable = "avx512f", enable = "avx512bw", enable = "avx512vnni")]
unsafe fn dot_i16_i8_x4_avx512vnni(
    a: &[i16],
    b0: &[i8],
    b1: &[i8],
    b2: &[i8],
    b3: &[i8],
) -> [i32; 4] {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let p0 = b0.as_ptr();
    let p1 = b1.as_ptr();
    let p2 = b2.as_ptr();
    let p3 = b3.as_ptr();
    let mut acc0 = _mm512_setzero_si512();
    let mut acc1 = _mm512_setzero_si512();
    let mut acc2 = _mm512_setzero_si512();
    let mut acc3 = _mm512_setzero_si512();
    let mut k = 0usize;
    while k + 32 <= n {
        let xv = _mm512_loadu_si512(a_ptr.add(k).cast());
        let w0 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p0.add(k).cast::<__m256i>()));
        let w1 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p1.add(k).cast::<__m256i>()));
        let w2 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p2.add(k).cast::<__m256i>()));
        let w3 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p3.add(k).cast::<__m256i>()));
        acc0 = _mm512_dpwssd_epi32(acc0, xv, w0);
        acc1 = _mm512_dpwssd_epi32(acc1, xv, w1);
        acc2 = _mm512_dpwssd_epi32(acc2, xv, w2);
        acc3 = _mm512_dpwssd_epi32(acc3, xv, w3);
        k += 32;
    }
    let mut s0 = hsum_epi32_512(acc0);
    let mut s1 = hsum_epi32_512(acc1);
    let mut s2 = hsum_epi32_512(acc2);
    let mut s3 = hsum_epi32_512(acc3);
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

#[target_feature(enable = "avx512f", enable = "avx512bw")]
unsafe fn dot_i16_i8_x4_avx512bw(
    a: &[i16],
    b0: &[i8],
    b1: &[i8],
    b2: &[i8],
    b3: &[i8],
) -> [i32; 4] {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let p0 = b0.as_ptr();
    let p1 = b1.as_ptr();
    let p2 = b2.as_ptr();
    let p3 = b3.as_ptr();
    let mut acc0 = _mm512_setzero_si512();
    let mut acc1 = _mm512_setzero_si512();
    let mut acc2 = _mm512_setzero_si512();
    let mut acc3 = _mm512_setzero_si512();
    let mut k = 0usize;
    while k + 32 <= n {
        let xv = _mm512_loadu_si512(a_ptr.add(k).cast());
        let w0 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p0.add(k).cast::<__m256i>()));
        let w1 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p1.add(k).cast::<__m256i>()));
        let w2 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p2.add(k).cast::<__m256i>()));
        let w3 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(p3.add(k).cast::<__m256i>()));
        acc0 = _mm512_add_epi32(acc0, _mm512_madd_epi16(xv, w0));
        acc1 = _mm512_add_epi32(acc1, _mm512_madd_epi16(xv, w1));
        acc2 = _mm512_add_epi32(acc2, _mm512_madd_epi16(xv, w2));
        acc3 = _mm512_add_epi32(acc3, _mm512_madd_epi16(xv, w3));
        k += 32;
    }
    let mut s0 = hsum_epi32_512(acc0);
    let mut s1 = hsum_epi32_512(acc1);
    let mut s2 = hsum_epi32_512(acc2);
    let mut s3 = hsum_epi32_512(acc3);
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

#[target_feature(enable = "avx2")]
unsafe fn dot_i16_i8_x4_avx2(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let p0 = b0.as_ptr();
    let p1 = b1.as_ptr();
    let p2 = b2.as_ptr();
    let p3 = b3.as_ptr();
    let mut acc0 = _mm256_setzero_si256();
    let mut acc1 = _mm256_setzero_si256();
    let mut acc2 = _mm256_setzero_si256();
    let mut acc3 = _mm256_setzero_si256();
    let mut k = 0usize;
    while k + 16 <= n {
        let xv = _mm256_loadu_si256(a_ptr.add(k).cast());
        let w0 = _mm256_cvtepi8_epi16(_mm_loadu_si128(p0.add(k).cast::<__m128i>()));
        let w1 = _mm256_cvtepi8_epi16(_mm_loadu_si128(p1.add(k).cast::<__m128i>()));
        let w2 = _mm256_cvtepi8_epi16(_mm_loadu_si128(p2.add(k).cast::<__m128i>()));
        let w3 = _mm256_cvtepi8_epi16(_mm_loadu_si128(p3.add(k).cast::<__m128i>()));
        acc0 = _mm256_add_epi32(acc0, _mm256_madd_epi16(xv, w0));
        acc1 = _mm256_add_epi32(acc1, _mm256_madd_epi16(xv, w1));
        acc2 = _mm256_add_epi32(acc2, _mm256_madd_epi16(xv, w2));
        acc3 = _mm256_add_epi32(acc3, _mm256_madd_epi16(xv, w3));
        k += 16;
    }
    let mut s0 = hsum_epi32_256(acc0);
    let mut s1 = hsum_epi32_256(acc1);
    let mut s2 = hsum_epi32_256(acc2);
    let mut s3 = hsum_epi32_256(acc3);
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

/// Runtime-dispatched quantized GEMM:
/// `dst[m, n] = (sum_k a_centered[m, k] * w[n, k]) as f32 * combined_scale + bias[n]`.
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
    match detect_tier() {
        X86Tier::Avx512Vnni => unsafe {
            linear_qint8_avx512vnni(
                a_centered,
                w,
                bias,
                combined_scale,
                rows,
                in_dim,
                out_dim,
                dst,
            );
        },
        X86Tier::Avx512Bw => unsafe {
            linear_qint8_avx512bw(
                a_centered,
                w,
                bias,
                combined_scale,
                rows,
                in_dim,
                out_dim,
                dst,
            );
        },
        X86Tier::Avx2 => unsafe {
            linear_qint8_avx2(
                a_centered,
                w,
                bias,
                combined_scale,
                rows,
                in_dim,
                out_dim,
                dst,
            );
        },
        X86Tier::Scalar => {
            linear_qint8_scalar(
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
}

#[allow(clippy::too_many_arguments)]
fn linear_qint8_scalar(
    a_centered: &[i16],
    w: &[i8],
    bias: &[f32],
    combined_scale: f32,
    rows: usize,
    in_dim: usize,
    out_dim: usize,
    dst: &mut [f32],
) {
    for m in 0..rows {
        let a_row = &a_centered[m * in_dim..(m + 1) * in_dim];
        let d_row = &mut dst[m * out_dim..(m + 1) * out_dim];
        for n in 0..out_dim {
            let wn = &w[n * in_dim..(n + 1) * in_dim];
            let s = dot_i16_i8_scalar(a_row, wn);
            d_row[n] = (s as f32) * combined_scale + bias[n];
        }
    }
}

/// Macro generating the AVX-512 GEMM body parameterized by the accumulate step so AVX-512 VNNI
/// (`_mm512_dpwssd_epi32`) and AVX-512BW (`_mm512_add_epi32` + `_mm512_madd_epi16`) share one
/// blocked `8x2` / `4x2` / `1x4` schedule.
macro_rules! impl_linear_qint8_avx512 {
    ($fn_name:ident, $features:meta, $madd_acc:expr) => {
        #[$features]
        #[allow(clippy::too_many_arguments)]
        unsafe fn $fn_name(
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
            let n_block = if in_dim <= 512 { 32usize } else { 16usize };
            let mut n0 = 0usize;

            while n0 < out_dim {
                let n_end = (n0 + n_block).min(out_dim);
                let mut m = 0usize;

                // 8x2 microkernel: 16 accumulators + 2 weight regs + 1 activation reg = 19 of 32 ZMM regs.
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

                    let mut n = n0;
                    while n + 2 <= n_end {
                        let w0 = w_base.add(n * in_dim);
                        let w1 = w_base.add((n + 1) * in_dim);
                        let mut c00 = _mm512_setzero_si512();
                        let mut c01 = _mm512_setzero_si512();
                        let mut c10 = _mm512_setzero_si512();
                        let mut c11 = _mm512_setzero_si512();
                        let mut c20 = _mm512_setzero_si512();
                        let mut c21 = _mm512_setzero_si512();
                        let mut c30 = _mm512_setzero_si512();
                        let mut c31 = _mm512_setzero_si512();
                        let mut c40 = _mm512_setzero_si512();
                        let mut c41 = _mm512_setzero_si512();
                        let mut c50 = _mm512_setzero_si512();
                        let mut c51 = _mm512_setzero_si512();
                        let mut c60 = _mm512_setzero_si512();
                        let mut c61 = _mm512_setzero_si512();
                        let mut c70 = _mm512_setzero_si512();
                        let mut c71 = _mm512_setzero_si512();
                        let mut k = 0usize;
                        while k + 32 <= in_dim {
                            let wv0 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w0.add(k).cast::<__m256i>(),
                            ));
                            let wv1 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w1.add(k).cast::<__m256i>(),
                            ));
                            let x0 = _mm512_loadu_si512(a0.add(k).cast());
                            c00 = $madd_acc(c00, x0, wv0);
                            c01 = $madd_acc(c01, x0, wv1);
                            let x1 = _mm512_loadu_si512(a1.add(k).cast());
                            c10 = $madd_acc(c10, x1, wv0);
                            c11 = $madd_acc(c11, x1, wv1);
                            let x2 = _mm512_loadu_si512(a2.add(k).cast());
                            c20 = $madd_acc(c20, x2, wv0);
                            c21 = $madd_acc(c21, x2, wv1);
                            let x3 = _mm512_loadu_si512(a3.add(k).cast());
                            c30 = $madd_acc(c30, x3, wv0);
                            c31 = $madd_acc(c31, x3, wv1);
                            let x4 = _mm512_loadu_si512(a4.add(k).cast());
                            c40 = $madd_acc(c40, x4, wv0);
                            c41 = $madd_acc(c41, x4, wv1);
                            let x5 = _mm512_loadu_si512(a5.add(k).cast());
                            c50 = $madd_acc(c50, x5, wv0);
                            c51 = $madd_acc(c51, x5, wv1);
                            let x6 = _mm512_loadu_si512(a6.add(k).cast());
                            c60 = $madd_acc(c60, x6, wv0);
                            c61 = $madd_acc(c61, x6, wv1);
                            let x7 = _mm512_loadu_si512(a7.add(k).cast());
                            c70 = $madd_acc(c70, x7, wv0);
                            c71 = $madd_acc(c71, x7, wv1);
                            k += 32;
                        }
                        let mut s00 = hsum_epi32_512(c00);
                        let mut s01 = hsum_epi32_512(c01);
                        let mut s10 = hsum_epi32_512(c10);
                        let mut s11 = hsum_epi32_512(c11);
                        let mut s20 = hsum_epi32_512(c20);
                        let mut s21 = hsum_epi32_512(c21);
                        let mut s30 = hsum_epi32_512(c30);
                        let mut s31 = hsum_epi32_512(c31);
                        let mut s40 = hsum_epi32_512(c40);
                        let mut s41 = hsum_epi32_512(c41);
                        let mut s50 = hsum_epi32_512(c50);
                        let mut s51 = hsum_epi32_512(c51);
                        let mut s60 = hsum_epi32_512(c60);
                        let mut s61 = hsum_epi32_512(c61);
                        let mut s70 = hsum_epi32_512(c70);
                        let mut s71 = hsum_epi32_512(c71);
                        while k < in_dim {
                            let wv0 = i32::from(*w0.add(k));
                            let wv1 = i32::from(*w1.add(k));
                            let xv0 = i32::from(*a0.add(k));
                            let xv1 = i32::from(*a1.add(k));
                            let xv2 = i32::from(*a2.add(k));
                            let xv3 = i32::from(*a3.add(k));
                            let xv4 = i32::from(*a4.add(k));
                            let xv5 = i32::from(*a5.add(k));
                            let xv6 = i32::from(*a6.add(k));
                            let xv7 = i32::from(*a7.add(k));
                            s00 += xv0 * wv0;
                            s01 += xv0 * wv1;
                            s10 += xv1 * wv0;
                            s11 += xv1 * wv1;
                            s20 += xv2 * wv0;
                            s21 += xv2 * wv1;
                            s30 += xv3 * wv0;
                            s31 += xv3 * wv1;
                            s40 += xv4 * wv0;
                            s41 += xv4 * wv1;
                            s50 += xv5 * wv0;
                            s51 += xv5 * wv1;
                            s60 += xv6 * wv0;
                            s61 += xv6 * wv1;
                            s70 += xv7 * wv0;
                            s71 += xv7 * wv1;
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
                        *d3.add(n) = (s30 as f32) * combined_scale + bn0;
                        *d3.add(n + 1) = (s31 as f32) * combined_scale + bn1;
                        *d4.add(n) = (s40 as f32) * combined_scale + bn0;
                        *d4.add(n + 1) = (s41 as f32) * combined_scale + bn1;
                        *d5.add(n) = (s50 as f32) * combined_scale + bn0;
                        *d5.add(n + 1) = (s51 as f32) * combined_scale + bn1;
                        *d6.add(n) = (s60 as f32) * combined_scale + bn0;
                        *d6.add(n + 1) = (s61 as f32) * combined_scale + bn1;
                        *d7.add(n) = (s70 as f32) * combined_scale + bn0;
                        *d7.add(n + 1) = (s71 as f32) * combined_scale + bn1;
                        n += 2;
                    }
                    if n < n_end {
                        let wn = core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim);
                        let bn = *b_base.add(n);
                        *d0.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a0, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d1.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a1, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d2.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a2, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d3.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a3, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d4.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a4, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d5.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a5, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d6.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a6, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d7.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a7, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                    }
                    m += 8;
                }

                while m + 4 <= rows {
                    let a0 = a_base.add(m * in_dim);
                    let a1 = a_base.add((m + 1) * in_dim);
                    let a2 = a_base.add((m + 2) * in_dim);
                    let a3 = a_base.add((m + 3) * in_dim);
                    let d0 = d_base.add(m * out_dim);
                    let d1 = d_base.add((m + 1) * out_dim);
                    let d2 = d_base.add((m + 2) * out_dim);
                    let d3 = d_base.add((m + 3) * out_dim);
                    let mut n = n0;
                    while n + 2 <= n_end {
                        let w0 = w_base.add(n * in_dim);
                        let w1 = w_base.add((n + 1) * in_dim);
                        let mut acc00 = _mm512_setzero_si512();
                        let mut acc01 = _mm512_setzero_si512();
                        let mut acc10 = _mm512_setzero_si512();
                        let mut acc11 = _mm512_setzero_si512();
                        let mut acc20 = _mm512_setzero_si512();
                        let mut acc21 = _mm512_setzero_si512();
                        let mut acc30 = _mm512_setzero_si512();
                        let mut acc31 = _mm512_setzero_si512();
                        let mut k = 0usize;
                        while k + 32 <= in_dim {
                            let wv0 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w0.add(k).cast::<__m256i>(),
                            ));
                            let wv1 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w1.add(k).cast::<__m256i>(),
                            ));
                            let x0 = _mm512_loadu_si512(a0.add(k).cast());
                            acc00 = $madd_acc(acc00, x0, wv0);
                            acc01 = $madd_acc(acc01, x0, wv1);
                            let x1 = _mm512_loadu_si512(a1.add(k).cast());
                            acc10 = $madd_acc(acc10, x1, wv0);
                            acc11 = $madd_acc(acc11, x1, wv1);
                            let x2 = _mm512_loadu_si512(a2.add(k).cast());
                            acc20 = $madd_acc(acc20, x2, wv0);
                            acc21 = $madd_acc(acc21, x2, wv1);
                            let x3 = _mm512_loadu_si512(a3.add(k).cast());
                            acc30 = $madd_acc(acc30, x3, wv0);
                            acc31 = $madd_acc(acc31, x3, wv1);
                            k += 32;
                        }
                        let mut s00 = hsum_epi32_512(acc00);
                        let mut s01 = hsum_epi32_512(acc01);
                        let mut s10 = hsum_epi32_512(acc10);
                        let mut s11 = hsum_epi32_512(acc11);
                        let mut s20 = hsum_epi32_512(acc20);
                        let mut s21 = hsum_epi32_512(acc21);
                        let mut s30 = hsum_epi32_512(acc30);
                        let mut s31 = hsum_epi32_512(acc31);
                        while k < in_dim {
                            let wv0 = i32::from(*w0.add(k));
                            let wv1 = i32::from(*w1.add(k));
                            let xv0 = i32::from(*a0.add(k));
                            let xv1 = i32::from(*a1.add(k));
                            let xv2 = i32::from(*a2.add(k));
                            let xv3 = i32::from(*a3.add(k));
                            s00 += xv0 * wv0;
                            s01 += xv0 * wv1;
                            s10 += xv1 * wv0;
                            s11 += xv1 * wv1;
                            s20 += xv2 * wv0;
                            s21 += xv2 * wv1;
                            s30 += xv3 * wv0;
                            s31 += xv3 * wv1;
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
                        *d3.add(n) = (s30 as f32) * combined_scale + bn0;
                        *d3.add(n + 1) = (s31 as f32) * combined_scale + bn1;
                        n += 2;
                    }
                    if n < n_end {
                        let wn = core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim);
                        let bn = *b_base.add(n);
                        *d0.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a0, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d1.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a1, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d2.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a2, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                        *d3.add(n) = (dot_i16_i8(core::slice::from_raw_parts(a3, in_dim), wn)
                            as f32)
                            * combined_scale
                            + bn;
                    }
                    m += 4;
                }

                while m < rows {
                    let a_ptr = a_base.add(m * in_dim);
                    let d_ptr = d_base.add(m * out_dim);
                    let mut n = n0;
                    while n + 4 <= n_end {
                        let w0 = w_base.add(n * in_dim);
                        let w1 = w_base.add((n + 1) * in_dim);
                        let w2 = w_base.add((n + 2) * in_dim);
                        let w3 = w_base.add((n + 3) * in_dim);
                        let mut acc0 = _mm512_setzero_si512();
                        let mut acc1 = _mm512_setzero_si512();
                        let mut acc2 = _mm512_setzero_si512();
                        let mut acc3 = _mm512_setzero_si512();
                        let mut k = 0usize;
                        while k + 32 <= in_dim {
                            let xv = _mm512_loadu_si512(a_ptr.add(k).cast());
                            let wv0 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w0.add(k).cast::<__m256i>(),
                            ));
                            let wv1 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w1.add(k).cast::<__m256i>(),
                            ));
                            let wv2 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w2.add(k).cast::<__m256i>(),
                            ));
                            let wv3 = _mm512_cvtepi8_epi16(_mm256_loadu_si256(
                                w3.add(k).cast::<__m256i>(),
                            ));
                            acc0 = $madd_acc(acc0, xv, wv0);
                            acc1 = $madd_acc(acc1, xv, wv1);
                            acc2 = $madd_acc(acc2, xv, wv2);
                            acc3 = $madd_acc(acc3, xv, wv3);
                            k += 32;
                        }
                        let mut s0 = hsum_epi32_512(acc0);
                        let mut s1 = hsum_epi32_512(acc1);
                        let mut s2 = hsum_epi32_512(acc2);
                        let mut s3 = hsum_epi32_512(acc3);
                        while k < in_dim {
                            let x = i32::from(*a_ptr.add(k));
                            s0 += x * i32::from(*w0.add(k));
                            s1 += x * i32::from(*w1.add(k));
                            s2 += x * i32::from(*w2.add(k));
                            s3 += x * i32::from(*w3.add(k));
                            k += 1;
                        }
                        *d_ptr.add(n) = (s0 as f32) * combined_scale + *b_base.add(n);
                        *d_ptr.add(n + 1) = (s1 as f32) * combined_scale + *b_base.add(n + 1);
                        *d_ptr.add(n + 2) = (s2 as f32) * combined_scale + *b_base.add(n + 2);
                        *d_ptr.add(n + 3) = (s3 as f32) * combined_scale + *b_base.add(n + 3);
                        n += 4;
                    }
                    while n < n_end {
                        let s = dot_i16_i8(
                            core::slice::from_raw_parts(a_ptr, in_dim),
                            core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim),
                        );
                        *d_ptr.add(n) = (s as f32) * combined_scale + *b_base.add(n);
                        n += 1;
                    }
                    m += 1;
                }
                n0 = n_end;
            }
        }
    };
}

impl_linear_qint8_avx512!(
    linear_qint8_avx512vnni,
    target_feature(
        enable = "avx512f",
        enable = "avx512bw",
        enable = "avx512vnni"
    ),
    |acc, x, w| _mm512_dpwssd_epi32(acc, x, w)
);

impl_linear_qint8_avx512!(
    linear_qint8_avx512bw,
    target_feature(enable = "avx512f", enable = "avx512bw"),
    |acc, x, w| _mm512_add_epi32(acc, _mm512_madd_epi16(x, w))
);

#[target_feature(enable = "avx2")]
#[allow(clippy::too_many_arguments)]
unsafe fn linear_qint8_avx2(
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
    let n_block = if in_dim <= 512 { 32usize } else { 16usize };
    let mut n0 = 0usize;

    while n0 < out_dim {
        let n_end = (n0 + n_block).min(out_dim);
        let mut m = 0usize;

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
                let mut acc0 = _mm256_setzero_si256();
                let mut acc1 = _mm256_setzero_si256();
                let mut acc2 = _mm256_setzero_si256();
                let mut acc3 = _mm256_setzero_si256();
                let mut acc4 = _mm256_setzero_si256();
                let mut acc5 = _mm256_setzero_si256();
                let mut acc6 = _mm256_setzero_si256();
                let mut acc7 = _mm256_setzero_si256();
                let mut k = 0usize;
                while k + 16 <= in_dim {
                    let wv = _mm256_cvtepi8_epi16(_mm_loadu_si128(wn.add(k).cast::<__m128i>()));
                    acc0 = _mm256_add_epi32(
                        acc0,
                        _mm256_madd_epi16(_mm256_loadu_si256(a0.add(k).cast()), wv),
                    );
                    acc1 = _mm256_add_epi32(
                        acc1,
                        _mm256_madd_epi16(_mm256_loadu_si256(a1.add(k).cast()), wv),
                    );
                    acc2 = _mm256_add_epi32(
                        acc2,
                        _mm256_madd_epi16(_mm256_loadu_si256(a2.add(k).cast()), wv),
                    );
                    acc3 = _mm256_add_epi32(
                        acc3,
                        _mm256_madd_epi16(_mm256_loadu_si256(a3.add(k).cast()), wv),
                    );
                    acc4 = _mm256_add_epi32(
                        acc4,
                        _mm256_madd_epi16(_mm256_loadu_si256(a4.add(k).cast()), wv),
                    );
                    acc5 = _mm256_add_epi32(
                        acc5,
                        _mm256_madd_epi16(_mm256_loadu_si256(a5.add(k).cast()), wv),
                    );
                    acc6 = _mm256_add_epi32(
                        acc6,
                        _mm256_madd_epi16(_mm256_loadu_si256(a6.add(k).cast()), wv),
                    );
                    acc7 = _mm256_add_epi32(
                        acc7,
                        _mm256_madd_epi16(_mm256_loadu_si256(a7.add(k).cast()), wv),
                    );
                    k += 16;
                }
                let mut s0 = hsum_epi32_256(acc0);
                let mut s1 = hsum_epi32_256(acc1);
                let mut s2 = hsum_epi32_256(acc2);
                let mut s3 = hsum_epi32_256(acc3);
                let mut s4 = hsum_epi32_256(acc4);
                let mut s5 = hsum_epi32_256(acc5);
                let mut s6 = hsum_epi32_256(acc6);
                let mut s7 = hsum_epi32_256(acc7);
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
                let mut acc0 = _mm256_setzero_si256();
                let mut acc1 = _mm256_setzero_si256();
                let mut acc2 = _mm256_setzero_si256();
                let mut acc3 = _mm256_setzero_si256();
                let mut k = 0usize;
                while k + 16 <= in_dim {
                    let wv = _mm256_cvtepi8_epi16(_mm_loadu_si128(wn.add(k).cast::<__m128i>()));
                    acc0 = _mm256_add_epi32(
                        acc0,
                        _mm256_madd_epi16(_mm256_loadu_si256(a0.add(k).cast()), wv),
                    );
                    acc1 = _mm256_add_epi32(
                        acc1,
                        _mm256_madd_epi16(_mm256_loadu_si256(a1.add(k).cast()), wv),
                    );
                    acc2 = _mm256_add_epi32(
                        acc2,
                        _mm256_madd_epi16(_mm256_loadu_si256(a2.add(k).cast()), wv),
                    );
                    acc3 = _mm256_add_epi32(
                        acc3,
                        _mm256_madd_epi16(_mm256_loadu_si256(a3.add(k).cast()), wv),
                    );
                    k += 16;
                }
                let mut s0 = hsum_epi32_256(acc0);
                let mut s1 = hsum_epi32_256(acc1);
                let mut s2 = hsum_epi32_256(acc2);
                let mut s3 = hsum_epi32_256(acc3);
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

        while m < rows {
            let a_ptr = a_base.add(m * in_dim);
            let d_ptr = d_base.add(m * out_dim);
            let mut n = n0;
            while n + 4 <= n_end {
                let w0 = w_base.add(n * in_dim);
                let w1 = w_base.add((n + 1) * in_dim);
                let w2 = w_base.add((n + 2) * in_dim);
                let w3 = w_base.add((n + 3) * in_dim);
                let mut acc0 = _mm256_setzero_si256();
                let mut acc1 = _mm256_setzero_si256();
                let mut acc2 = _mm256_setzero_si256();
                let mut acc3 = _mm256_setzero_si256();
                let mut k = 0usize;
                while k + 16 <= in_dim {
                    let xv = _mm256_loadu_si256(a_ptr.add(k).cast());
                    acc0 = _mm256_add_epi32(
                        acc0,
                        _mm256_madd_epi16(
                            xv,
                            _mm256_cvtepi8_epi16(_mm_loadu_si128(w0.add(k).cast::<__m128i>())),
                        ),
                    );
                    acc1 = _mm256_add_epi32(
                        acc1,
                        _mm256_madd_epi16(
                            xv,
                            _mm256_cvtepi8_epi16(_mm_loadu_si128(w1.add(k).cast::<__m128i>())),
                        ),
                    );
                    acc2 = _mm256_add_epi32(
                        acc2,
                        _mm256_madd_epi16(
                            xv,
                            _mm256_cvtepi8_epi16(_mm_loadu_si128(w2.add(k).cast::<__m128i>())),
                        ),
                    );
                    acc3 = _mm256_add_epi32(
                        acc3,
                        _mm256_madd_epi16(
                            xv,
                            _mm256_cvtepi8_epi16(_mm_loadu_si128(w3.add(k).cast::<__m128i>())),
                        ),
                    );
                    k += 16;
                }
                let mut s0 = hsum_epi32_256(acc0);
                let mut s1 = hsum_epi32_256(acc1);
                let mut s2 = hsum_epi32_256(acc2);
                let mut s3 = hsum_epi32_256(acc3);
                while k < in_dim {
                    let x = i32::from(*a_ptr.add(k));
                    s0 += x * i32::from(*w0.add(k));
                    s1 += x * i32::from(*w1.add(k));
                    s2 += x * i32::from(*w2.add(k));
                    s3 += x * i32::from(*w3.add(k));
                    k += 1;
                }
                *d_ptr.add(n) = (s0 as f32) * combined_scale + *b_base.add(n);
                *d_ptr.add(n + 1) = (s1 as f32) * combined_scale + *b_base.add(n + 1);
                *d_ptr.add(n + 2) = (s2 as f32) * combined_scale + *b_base.add(n + 2);
                *d_ptr.add(n + 3) = (s3 as f32) * combined_scale + *b_base.add(n + 3);
                n += 4;
            }
            while n < n_end {
                let s = dot_i16_i8_avx2(
                    core::slice::from_raw_parts(a_ptr, in_dim),
                    core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim),
                );
                *d_ptr.add(n) = (s as f32) * combined_scale + *b_base.add(n);
                n += 1;
            }
            m += 1;
        }
        n0 = n_end;
    }
}

/// Vector-matrix product `dst[j] = (sum_g v_centered[g] * w[g, j]) as f32 * combined_scale`.
pub fn vec_mat_qint8_prequant(
    v_centered: &[i16],
    w: &[i8],
    combined_scale: f32,
    g_len: usize,
    cols: usize,
    dst: &mut [f32],
) {
    if std::arch::is_x86_feature_detected!("avx2") {
        unsafe {
            vec_mat_qint8_avx2(v_centered, w, combined_scale, g_len, cols, dst);
        }
        return;
    }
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

#[target_feature(enable = "avx2")]
unsafe fn vec_mat_qint8_avx2(
    v_centered: &[i16],
    w: &[i8],
    combined_scale: f32,
    g_len: usize,
    cols: usize,
    dst: &mut [f32],
) {
    let w_base = w.as_ptr();
    let d_base = dst.as_mut_ptr();
    let vscale = _mm256_set1_ps(combined_scale);
    let mut j = 0usize;
    while j + 16 <= cols {
        let mut acc_lo = _mm256_setzero_si256();
        let mut acc_hi = _mm256_setzero_si256();
        for g in 0..g_len {
            let vg_s = *v_centered.get_unchecked(g);
            if vg_s == 0 {
                continue;
            }
            let vg = _mm256_set1_epi16(vg_s);
            let b = _mm_loadu_si128(w_base.add(g * cols + j).cast::<__m128i>());
            let prod = _mm256_mullo_epi16(vg, _mm256_cvtepi8_epi16(b));
            let lo128 = _mm256_castsi256_si128(prod);
            let hi128 = _mm256_extracti128_si256(prod, 1);
            acc_lo = _mm256_add_epi32(acc_lo, _mm256_cvtepi16_epi32(lo128));
            acc_hi = _mm256_add_epi32(acc_hi, _mm256_cvtepi16_epi32(hi128));
        }
        _mm256_storeu_ps(
            d_base.add(j),
            _mm256_mul_ps(_mm256_cvtepi32_ps(acc_lo), vscale),
        );
        _mm256_storeu_ps(
            d_base.add(j + 8),
            _mm256_mul_ps(_mm256_cvtepi32_ps(acc_hi), vscale),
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
    if std::arch::is_x86_feature_detected!("avx2") {
        unsafe {
            add_inplace_f32_avx2(dst, src);
        }
        return;
    }
    for (d, &s) in dst.iter_mut().zip(src.iter()) {
        *d += s;
    }
}

#[target_feature(enable = "avx2")]
unsafe fn add_inplace_f32_avx2(dst: &mut [f32], src: &[f32]) {
    let n = dst.len();
    let d_ptr = dst.as_mut_ptr();
    let s_ptr = src.as_ptr();
    let mut k = 0usize;
    while k + 8 <= n {
        let vd = _mm256_loadu_ps(d_ptr.add(k));
        let vs = _mm256_loadu_ps(s_ptr.add(k));
        _mm256_storeu_ps(d_ptr.add(k), _mm256_add_ps(vd, vs));
        k += 8;
    }
    while k < n {
        *d_ptr.add(k) += *s_ptr.add(k);
        k += 1;
    }
}

/// Float32 dot product `sum_k a[k] * b[k]`.
#[inline]
pub fn dot_f32(a: &[f32], b: &[f32]) -> f32 {
    if std::arch::is_x86_feature_detected!("avx2") {
        return unsafe { dot_f32_avx2(a, b) };
    }
    let mut acc = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        acc += x * y;
    }
    acc
}

#[target_feature(enable = "avx2")]
unsafe fn dot_f32_avx2(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc = _mm256_setzero_ps();
    let mut k = 0usize;
    while k + 8 <= n {
        let va = _mm256_loadu_ps(a_ptr.add(k));
        let vb = _mm256_loadu_ps(b_ptr.add(k));
        acc = _mm256_add_ps(acc, _mm256_mul_ps(va, vb));
        k += 8;
    }
    let mut sum = hsum_ps_256(acc);
    while k < n {
        sum += *a_ptr.add(k) * *b_ptr.add(k);
        k += 1;
    }
    sum
}

/// Float32 axpy: `dst[i] += alpha * src[i]`.
#[inline]
pub fn axpy_f32(dst: &mut [f32], src: &[f32], alpha: f32) {
    if std::arch::is_x86_feature_detected!("avx2") {
        unsafe {
            axpy_f32_avx2(dst, src, alpha);
        }
        return;
    }
    for (d, &s) in dst.iter_mut().zip(src.iter()) {
        *d += alpha * s;
    }
}

#[target_feature(enable = "avx2")]
unsafe fn axpy_f32_avx2(dst: &mut [f32], src: &[f32], alpha: f32) {
    let n = dst.len();
    let d_ptr = dst.as_mut_ptr();
    let s_ptr = src.as_ptr();
    let va = _mm256_set1_ps(alpha);
    let mut k = 0usize;
    while k + 8 <= n {
        let vd = _mm256_loadu_ps(d_ptr.add(k));
        let vs = _mm256_loadu_ps(s_ptr.add(k));
        _mm256_storeu_ps(d_ptr.add(k), _mm256_add_ps(vd, _mm256_mul_ps(va, vs)));
        k += 8;
    }
    while k < n {
        *d_ptr.add(k) += alpha * *s_ptr.add(k);
        k += 1;
    }
}

/// Vectorized GELU in place using AVX2 when available.
#[inline]
pub fn gelu_inplace(xs: &mut [f32]) {
    if std::arch::is_x86_feature_detected!("avx2") {
        unsafe {
            gelu_inplace_avx2(xs);
        }
        return;
    }
    let inv_sqrt2 = core::f32::consts::FRAC_1_SQRT_2;
    for x in xs.iter_mut() {
        let v = *x;
        *x = v * 0.5 * (erf_f32(v * inv_sqrt2) + 1.0);
    }
}

#[target_feature(enable = "avx2")]
unsafe fn gelu_inplace_avx2(xs: &mut [f32]) {
    let n = xs.len();
    let ptr = xs.as_mut_ptr();
    let inv_sqrt2 = _mm256_set1_ps(core::f32::consts::FRAC_1_SQRT_2);
    let half = _mm256_set1_ps(0.5);
    let one = _mm256_set1_ps(1.0);
    let min_z = _mm256_set1_ps(-87.0);
    let abs_mask = _mm256_castsi256_ps(_mm256_set1_epi32(0x7fff_ffff));
    let sign_mask = _mm256_castsi256_ps(_mm256_set1_epi32(i32::MIN));

    let log2e = _mm256_set1_ps(core::f32::consts::LOG2_E);
    let ln2_hi = _mm256_set1_ps(0.693_359_4);
    let ln2_lo = _mm256_set1_ps(-2.121_944_4e-4);
    let c2 = _mm256_set1_ps(0.5);
    let c3 = _mm256_set1_ps(0.166_666_67);
    let c4 = _mm256_set1_ps(0.041_666_668);
    let c5 = _mm256_set1_ps(0.008_333_334);
    let bias127 = _mm256_set1_epi32(127);

    let p_const = _mm256_set1_ps(0.327_591_1);
    let a1 = _mm256_set1_ps(0.254_829_6);
    let a2 = _mm256_set1_ps(-0.284_496_74);
    let a3 = _mm256_set1_ps(1.421_413_7);
    let a4 = _mm256_set1_ps(-1.453_152);
    let a5 = _mm256_set1_ps(1.061_405_4);

    let mut i = 0usize;
    while i + 8 <= n {
        let v = _mm256_loadu_ps(ptr.add(i));
        let ax = _mm256_and_ps(_mm256_mul_ps(v, inv_sqrt2), abs_mask);
        let z = _mm256_max_ps(
            min_z,
            _mm256_sub_ps(_mm256_setzero_ps(), _mm256_mul_ps(ax, ax)),
        );

        let kf = _mm256_round_ps(
            _mm256_mul_ps(z, log2e),
            _MM_FROUND_TO_NEAREST_INT | _MM_FROUND_NO_EXC,
        );
        let r = _mm256_sub_ps(
            _mm256_sub_ps(z, _mm256_mul_ps(kf, ln2_hi)),
            _mm256_mul_ps(kf, ln2_lo),
        );
        let mut p = _mm256_add_ps(c4, _mm256_mul_ps(r, c5));
        p = _mm256_add_ps(c3, _mm256_mul_ps(r, p));
        p = _mm256_add_ps(c2, _mm256_mul_ps(r, p));
        p = _mm256_add_ps(one, _mm256_mul_ps(r, p));
        let exp_r = _mm256_add_ps(one, _mm256_mul_ps(r, p));

        let ki = _mm256_cvtps_epi32(kf);
        let pow2k = _mm256_castsi256_ps(_mm256_slli_epi32(_mm256_add_epi32(ki, bias127), 23));
        let exp_z = _mm256_mul_ps(exp_r, pow2k);

        let t = _mm256_div_ps(one, _mm256_add_ps(one, _mm256_mul_ps(p_const, ax)));
        let mut poly = _mm256_add_ps(a4, _mm256_mul_ps(t, a5));
        poly = _mm256_add_ps(a3, _mm256_mul_ps(t, poly));
        poly = _mm256_add_ps(a2, _mm256_mul_ps(t, poly));
        poly = _mm256_add_ps(a1, _mm256_mul_ps(t, poly));
        poly = _mm256_mul_ps(t, poly);

        let erf_abs = _mm256_sub_ps(one, _mm256_mul_ps(poly, exp_z));
        let erf_signed = _mm256_xor_ps(erf_abs, _mm256_and_ps(v, sign_mask));
        let out = _mm256_mul_ps(_mm256_mul_ps(v, half), _mm256_add_ps(erf_signed, one));
        _mm256_storeu_ps(ptr.add(i), out);
        i += 8;
    }

    let inv_s = core::f32::consts::FRAC_1_SQRT_2;
    while i < n {
        let v = *ptr.add(i);
        *ptr.add(i) = v * 0.5 * (erf_f32(v * inv_s) + 1.0);
        i += 1;
    }
}

/// Vectorized row-wise LayerNorm using AVX2 when available.
pub fn layer_norm_rows(
    src: &[f32],
    dst: &mut [f32],
    rows: usize,
    dim: usize,
    gamma: &[f32],
    beta: &[f32],
    eps: f32,
) {
    if std::arch::is_x86_feature_detected!("avx2") {
        unsafe {
            layer_norm_rows_avx2(src, dst, rows, dim, gamma, beta, eps);
        }
        return;
    }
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

#[target_feature(enable = "avx2")]
unsafe fn layer_norm_rows_avx2(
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

        let mut vsum = _mm256_setzero_ps();
        let mut i = 0usize;
        while i + 8 <= dim {
            vsum = _mm256_add_ps(vsum, _mm256_loadu_ps(in_ptr.add(i)));
            i += 8;
        }
        let mut sum = hsum_ps_256(vsum);
        while i < dim {
            sum += *in_ptr.add(i);
            i += 1;
        }
        let mean = sum * inv_dim;
        let vmean = _mm256_set1_ps(mean);

        let mut vvar = _mm256_setzero_ps();
        let mut i = 0usize;
        while i + 8 <= dim {
            let d = _mm256_sub_ps(_mm256_loadu_ps(in_ptr.add(i)), vmean);
            vvar = _mm256_add_ps(vvar, _mm256_mul_ps(d, d));
            i += 8;
        }
        let mut var_sum = hsum_ps_256(vvar);
        while i < dim {
            let d = *in_ptr.add(i) - mean;
            var_sum += d * d;
            i += 1;
        }
        let inv_std = 1.0f32 / (var_sum * inv_dim + eps).sqrt();
        let vinv = _mm256_set1_ps(inv_std);

        let mut i = 0usize;
        while i + 8 <= dim {
            let x = _mm256_loadu_ps(in_ptr.add(i));
            let g = _mm256_loadu_ps(g_ptr.add(i));
            let b = _mm256_loadu_ps(b_ptr.add(i));
            let y = _mm256_add_ps(
                _mm256_mul_ps(_mm256_mul_ps(_mm256_sub_ps(x, vmean), vinv), g),
                b,
            );
            _mm256_storeu_ps(out_ptr.add(i), y);
            i += 8;
        }
        while i < dim {
            *out_ptr.add(i) = (*in_ptr.add(i) - mean) * inv_std * *g_ptr.add(i) + *b_ptr.add(i);
            i += 1;
        }
    }
}

/// Vectorized dynamic quantization to centered `i16` using AVX2 when available.
pub fn dynamic_quantize_centered_i16(src: &[f32], out_centered: &mut [i16]) -> f32 {
    if std::arch::is_x86_feature_detected!("avx2") {
        return unsafe { dynamic_quantize_centered_i16_avx2(src, out_centered) };
    }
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

#[target_feature(enable = "avx2")]
unsafe fn dynamic_quantize_centered_i16_avx2(src: &[f32], out_centered: &mut [i16]) -> f32 {
    let n = src.len();
    let s_ptr = src.as_ptr();
    let d_ptr = out_centered.as_mut_ptr();

    let mut vmin = _mm256_setzero_ps();
    let mut vmax = _mm256_setzero_ps();
    let mut i = 0usize;
    while i + 8 <= n {
        let v = _mm256_loadu_ps(s_ptr.add(i));
        vmin = _mm256_min_ps(vmin, v);
        vmax = _mm256_max_ps(vmax, v);
        i += 8;
    }
    let mut tmp_min = [0.0f32; 8];
    let mut tmp_max = [0.0f32; 8];
    _mm256_storeu_ps(tmp_min.as_mut_ptr(), vmin);
    _mm256_storeu_ps(tmp_max.as_mut_ptr(), vmax);
    let mut rmin = 0.0f32;
    let mut rmax = 0.0f32;
    for j in 0..8 {
        if tmp_min[j] < rmin {
            rmin = tmp_min[j];
        }
        if tmp_max[j] > rmax {
            rmax = tmp_max[j];
        }
    }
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
    let vscale = _mm256_set1_ps(scale);
    let vzp = _mm256_set1_ps(zp);
    let vzero = _mm256_setzero_ps();
    let v255 = _mm256_set1_ps(255.0);
    let vzp_i16 = _mm256_set1_epi16(zp_i16);

    let mut i = 0usize;
    while i + 16 <= n {
        let v0 = _mm256_loadu_ps(s_ptr.add(i));
        let v1 = _mm256_loadu_ps(s_ptr.add(i + 8));
        let q0 = _mm256_min_ps(
            v255,
            _mm256_max_ps(
                vzero,
                _mm256_add_ps(
                    _mm256_round_ps(
                        _mm256_div_ps(v0, vscale),
                        _MM_FROUND_TO_NEAREST_INT | _MM_FROUND_NO_EXC,
                    ),
                    vzp,
                ),
            ),
        );
        let q1 = _mm256_min_ps(
            v255,
            _mm256_max_ps(
                vzero,
                _mm256_add_ps(
                    _mm256_round_ps(
                        _mm256_div_ps(v1, vscale),
                        _MM_FROUND_TO_NEAREST_INT | _MM_FROUND_NO_EXC,
                    ),
                    vzp,
                ),
            ),
        );
        let i0 = _mm256_cvttps_epi32(q0);
        let i1 = _mm256_cvttps_epi32(q1);
        // `_mm256_packs_epi32` interleaves 128-bit lanes. Permute to linear order.
        let packed = _mm256_permute4x64_epi64(_mm256_packs_epi32(i0, i1), 0b11_01_10_00);
        _mm256_storeu_si256(d_ptr.add(i).cast(), _mm256_sub_epi16(packed, vzp_i16));
        i += 16;
    }
    while i < n {
        let v = *s_ptr.add(i);
        let q = ((v / scale).round_ties_even() + zp).clamp(0.0, 255.0) as i16;
        *d_ptr.add(i) = q - zp_i16;
        i += 1;
    }
    scale
}
