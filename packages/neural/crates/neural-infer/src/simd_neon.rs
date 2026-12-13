// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! AArch64 NEON SIMD kernels for `neural-infer`.

use core::arch::aarch64::*;

use crate::math::erf_f32;

/// Returns the active AArch64 SIMD backend name.
pub const fn backend_name() -> &'static str {
    "native-neon"
}

/// Exact integer dot product `sum_k a[k] * b[k]` using NEON `vmlal_s16`.
#[inline]
pub fn dot_i16_i8(a: &[i16], b: &[i8]) -> i32 {
    unsafe { dot_i16_i8_neon(a, b) }
}

unsafe fn dot_i16_i8_neon(a: &[i16], b: &[i8]) -> i32 {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut acc0 = vdupq_n_s32(0);
    let mut acc1 = vdupq_n_s32(0);
    let mut k = 0usize;
    while k + 16 <= n {
        let w16 = vld1q_s8(b_ptr.add(k));
        let w_lo = vmovl_s8(vget_low_s8(w16));
        let w_hi = vmovl_high_s8(w16);
        let x_lo = vld1q_s16(a_ptr.add(k));
        let x_hi = vld1q_s16(a_ptr.add(k + 8));
        acc0 = vmlal_s16(acc0, vget_low_s16(x_lo), vget_low_s16(w_lo));
        acc1 = vmlal_high_s16(acc1, x_lo, w_lo);
        acc0 = vmlal_s16(acc0, vget_low_s16(x_hi), vget_low_s16(w_hi));
        acc1 = vmlal_high_s16(acc1, x_hi, w_hi);
        k += 16;
    }
    let mut sum = vaddvq_s32(vaddq_s32(acc0, acc1));
    while k < n {
        sum += i32::from(*a_ptr.add(k)) * i32::from(*b_ptr.add(k));
        k += 1;
    }
    sum
}

/// Computes four exact integer dot products `a · b0..b3` in one pass over `a`.
#[inline]
pub fn dot_i16_i8_x4(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    unsafe { dot_i16_i8_x4_neon(a, b0, b1, b2, b3) }
}

unsafe fn dot_i16_i8_x4_neon(a: &[i16], b0: &[i8], b1: &[i8], b2: &[i8], b3: &[i8]) -> [i32; 4] {
    let n = a.len();
    let a_ptr = a.as_ptr();
    let p0 = b0.as_ptr();
    let p1 = b1.as_ptr();
    let p2 = b2.as_ptr();
    let p3 = b3.as_ptr();
    let mut acc0 = vdupq_n_s32(0);
    let mut acc1 = vdupq_n_s32(0);
    let mut acc2 = vdupq_n_s32(0);
    let mut acc3 = vdupq_n_s32(0);
    let mut k = 0usize;
    while k + 16 <= n {
        let x_lo = vld1q_s16(a_ptr.add(k));
        let x_hi = vld1q_s16(a_ptr.add(k + 8));
        let xl = vget_low_s16(x_lo);
        let xhl = vget_low_s16(x_hi);

        let w0 = vld1q_s8(p0.add(k));
        let w0_lo = vmovl_s8(vget_low_s8(w0));
        let w0_hi = vmovl_high_s8(w0);
        acc0 = vmlal_s16(acc0, xl, vget_low_s16(w0_lo));
        acc0 = vmlal_high_s16(acc0, x_lo, w0_lo);
        acc0 = vmlal_s16(acc0, xhl, vget_low_s16(w0_hi));
        acc0 = vmlal_high_s16(acc0, x_hi, w0_hi);

        let w1 = vld1q_s8(p1.add(k));
        let w1_lo = vmovl_s8(vget_low_s8(w1));
        let w1_hi = vmovl_high_s8(w1);
        acc1 = vmlal_s16(acc1, xl, vget_low_s16(w1_lo));
        acc1 = vmlal_high_s16(acc1, x_lo, w1_lo);
        acc1 = vmlal_s16(acc1, xhl, vget_low_s16(w1_hi));
        acc1 = vmlal_high_s16(acc1, x_hi, w1_hi);

        let w2 = vld1q_s8(p2.add(k));
        let w2_lo = vmovl_s8(vget_low_s8(w2));
        let w2_hi = vmovl_high_s8(w2);
        acc2 = vmlal_s16(acc2, xl, vget_low_s16(w2_lo));
        acc2 = vmlal_high_s16(acc2, x_lo, w2_lo);
        acc2 = vmlal_s16(acc2, xhl, vget_low_s16(w2_hi));
        acc2 = vmlal_high_s16(acc2, x_hi, w2_hi);

        let w3 = vld1q_s8(p3.add(k));
        let w3_lo = vmovl_s8(vget_low_s8(w3));
        let w3_hi = vmovl_high_s8(w3);
        acc3 = vmlal_s16(acc3, xl, vget_low_s16(w3_lo));
        acc3 = vmlal_high_s16(acc3, x_lo, w3_lo);
        acc3 = vmlal_s16(acc3, xhl, vget_low_s16(w3_hi));
        acc3 = vmlal_high_s16(acc3, x_hi, w3_hi);

        k += 16;
    }
    let mut s0 = vaddvq_s32(acc0);
    let mut s1 = vaddvq_s32(acc1);
    let mut s2 = vaddvq_s32(acc2);
    let mut s3 = vaddvq_s32(acc3);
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

/// Blocked AArch64 NEON quantized GEMM.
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
    unsafe {
        let w_base = w.as_ptr();
        let a_base = a_centered.as_ptr();
        let d_base = dst.as_mut_ptr();
        let b_base = bias.as_ptr();
        let n_block = if in_dim <= 512 { 32usize } else { 16usize };
        let mut n0 = 0usize;

        while n0 < out_dim {
            let n_end = (n0 + n_block).min(out_dim);
            let mut m = 0usize;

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
                    let mut acc0 = vdupq_n_s32(0);
                    let mut acc1 = vdupq_n_s32(0);
                    let mut acc2 = vdupq_n_s32(0);
                    let mut acc3 = vdupq_n_s32(0);
                    let mut k = 0usize;
                    while k + 16 <= in_dim {
                        let w16 = vld1q_s8(wn.add(k));
                        let w_lo = vmovl_s8(vget_low_s8(w16));
                        let w_hi = vmovl_high_s8(w16);
                        let wl = vget_low_s16(w_lo);
                        let whl = vget_low_s16(w_hi);

                        let x0_lo = vld1q_s16(a0.add(k));
                        let x0_hi = vld1q_s16(a0.add(k + 8));
                        acc0 = vmlal_s16(acc0, vget_low_s16(x0_lo), wl);
                        acc0 = vmlal_high_s16(acc0, x0_lo, w_lo);
                        acc0 = vmlal_s16(acc0, vget_low_s16(x0_hi), whl);
                        acc0 = vmlal_high_s16(acc0, x0_hi, w_hi);

                        let x1_lo = vld1q_s16(a1.add(k));
                        let x1_hi = vld1q_s16(a1.add(k + 8));
                        acc1 = vmlal_s16(acc1, vget_low_s16(x1_lo), wl);
                        acc1 = vmlal_high_s16(acc1, x1_lo, w_lo);
                        acc1 = vmlal_s16(acc1, vget_low_s16(x1_hi), whl);
                        acc1 = vmlal_high_s16(acc1, x1_hi, w_hi);

                        let x2_lo = vld1q_s16(a2.add(k));
                        let x2_hi = vld1q_s16(a2.add(k + 8));
                        acc2 = vmlal_s16(acc2, vget_low_s16(x2_lo), wl);
                        acc2 = vmlal_high_s16(acc2, x2_lo, w_lo);
                        acc2 = vmlal_s16(acc2, vget_low_s16(x2_hi), whl);
                        acc2 = vmlal_high_s16(acc2, x2_hi, w_hi);

                        let x3_lo = vld1q_s16(a3.add(k));
                        let x3_hi = vld1q_s16(a3.add(k + 8));
                        acc3 = vmlal_s16(acc3, vget_low_s16(x3_lo), wl);
                        acc3 = vmlal_high_s16(acc3, x3_lo, w_lo);
                        acc3 = vmlal_s16(acc3, vget_low_s16(x3_hi), whl);
                        acc3 = vmlal_high_s16(acc3, x3_hi, w_hi);

                        k += 16;
                    }
                    let mut s0 = vaddvq_s32(acc0);
                    let mut s1 = vaddvq_s32(acc1);
                    let mut s2 = vaddvq_s32(acc2);
                    let mut s3 = vaddvq_s32(acc3);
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
                let a_slice = core::slice::from_raw_parts(a_base.add(m * in_dim), in_dim);
                let d_ptr = d_base.add(m * out_dim);
                let mut n = n0;
                while n + 4 <= n_end {
                    let [s0, s1, s2, s3] = dot_i16_i8_x4_neon(
                        a_slice,
                        core::slice::from_raw_parts(w_base.add(n * in_dim), in_dim),
                        core::slice::from_raw_parts(w_base.add((n + 1) * in_dim), in_dim),
                        core::slice::from_raw_parts(w_base.add((n + 2) * in_dim), in_dim),
                        core::slice::from_raw_parts(w_base.add((n + 3) * in_dim), in_dim),
                    );
                    *d_ptr.add(n) = (s0 as f32) * combined_scale + *b_base.add(n);
                    *d_ptr.add(n + 1) = (s1 as f32) * combined_scale + *b_base.add(n + 1);
                    *d_ptr.add(n + 2) = (s2 as f32) * combined_scale + *b_base.add(n + 2);
                    *d_ptr.add(n + 3) = (s3 as f32) * combined_scale + *b_base.add(n + 3);
                    n += 4;
                }
                while n < n_end {
                    let s = dot_i16_i8_neon(
                        a_slice,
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
    unsafe {
        let w_base = w.as_ptr();
        let d_base = dst.as_mut_ptr();
        let vscale = vdupq_n_f32(combined_scale);
        let mut j = 0usize;
        while j + 16 <= cols {
            let mut acc0 = vdupq_n_s32(0);
            let mut acc1 = vdupq_n_s32(0);
            let mut acc2 = vdupq_n_s32(0);
            let mut acc3 = vdupq_n_s32(0);
            for g in 0..g_len {
                let vg_s = *v_centered.get_unchecked(g);
                if vg_s == 0 {
                    continue;
                }
                let vg_lo = vdup_n_s16(vg_s);
                let vg_q = vdupq_n_s16(vg_s);
                let b = vld1q_s8(w_base.add(g * cols + j));
                let w_lo = vmovl_s8(vget_low_s8(b));
                let w_hi = vmovl_high_s8(b);
                acc0 = vmlal_s16(acc0, vg_lo, vget_low_s16(w_lo));
                acc1 = vmlal_high_s16(acc1, vg_q, w_lo);
                acc2 = vmlal_s16(acc2, vg_lo, vget_low_s16(w_hi));
                acc3 = vmlal_high_s16(acc3, vg_q, w_hi);
            }
            vst1q_f32(d_base.add(j), vmulq_f32(vcvtq_f32_s32(acc0), vscale));
            vst1q_f32(d_base.add(j + 4), vmulq_f32(vcvtq_f32_s32(acc1), vscale));
            vst1q_f32(d_base.add(j + 8), vmulq_f32(vcvtq_f32_s32(acc2), vscale));
            vst1q_f32(d_base.add(j + 12), vmulq_f32(vcvtq_f32_s32(acc3), vscale));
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
}

/// Float32 elementwise addition in place: `dst[i] += src[i]`.
#[inline]
pub fn add_inplace_f32(dst: &mut [f32], src: &[f32]) {
    unsafe {
        let n = dst.len();
        let d_ptr = dst.as_mut_ptr();
        let s_ptr = src.as_ptr();
        let mut k = 0usize;
        while k + 4 <= n {
            let vd = vld1q_f32(d_ptr.add(k));
            let vs = vld1q_f32(s_ptr.add(k));
            vst1q_f32(d_ptr.add(k), vaddq_f32(vd, vs));
            k += 4;
        }
        while k < n {
            *d_ptr.add(k) += *s_ptr.add(k);
            k += 1;
        }
    }
}

/// Float32 dot product `sum_k a[k] * b[k]`.
#[inline]
pub fn dot_f32(a: &[f32], b: &[f32]) -> f32 {
    unsafe {
        let n = a.len();
        let a_ptr = a.as_ptr();
        let b_ptr = b.as_ptr();
        let mut acc = vdupq_n_f32(0.0);
        let mut k = 0usize;
        while k + 4 <= n {
            acc = vfmaq_f32(acc, vld1q_f32(a_ptr.add(k)), vld1q_f32(b_ptr.add(k)));
            k += 4;
        }
        let mut sum = vaddvq_f32(acc);
        while k < n {
            sum += *a_ptr.add(k) * *b_ptr.add(k);
            k += 1;
        }
        sum
    }
}

/// Float32 axpy: `dst[i] += alpha * src[i]`.
#[inline]
pub fn axpy_f32(dst: &mut [f32], src: &[f32], alpha: f32) {
    unsafe {
        let n = dst.len();
        let d_ptr = dst.as_mut_ptr();
        let s_ptr = src.as_ptr();
        let va = vdupq_n_f32(alpha);
        let mut k = 0usize;
        while k + 4 <= n {
            let vd = vld1q_f32(d_ptr.add(k));
            let vs = vld1q_f32(s_ptr.add(k));
            vst1q_f32(d_ptr.add(k), vfmaq_f32(vd, va, vs));
            k += 4;
        }
        while k < n {
            *d_ptr.add(k) += alpha * *s_ptr.add(k);
            k += 1;
        }
    }
}

/// Exact GELU in place on AArch64.
#[inline]
pub fn gelu_inplace(xs: &mut [f32]) {
    let inv_sqrt2 = core::f32::consts::FRAC_1_SQRT_2;
    for x in xs.iter_mut() {
        let v = *x;
        *x = v * 0.5 * (erf_f32(v * inv_sqrt2) + 1.0);
    }
}

/// Vectorized row-wise LayerNorm using NEON.
pub fn layer_norm_rows(
    src: &[f32],
    dst: &mut [f32],
    rows: usize,
    dim: usize,
    gamma: &[f32],
    beta: &[f32],
    eps: f32,
) {
    unsafe {
        let g_ptr = gamma.as_ptr();
        let b_ptr = beta.as_ptr();
        let inv_dim = 1.0f32 / (dim as f32);

        for r in 0..rows {
            let base = r * dim;
            let in_ptr = src.as_ptr().add(base);
            let out_ptr = dst.as_mut_ptr().add(base);

            let mut vsum = vdupq_n_f32(0.0);
            let mut i = 0usize;
            while i + 4 <= dim {
                vsum = vaddq_f32(vsum, vld1q_f32(in_ptr.add(i)));
                i += 4;
            }
            let mut sum = vaddvq_f32(vsum);
            while i < dim {
                sum += *in_ptr.add(i);
                i += 1;
            }
            let mean = sum * inv_dim;
            let vmean = vdupq_n_f32(mean);

            let mut vvar = vdupq_n_f32(0.0);
            let mut i = 0usize;
            while i + 4 <= dim {
                let d = vsubq_f32(vld1q_f32(in_ptr.add(i)), vmean);
                vvar = vfmaq_f32(vvar, d, d);
                i += 4;
            }
            let mut var_sum = vaddvq_f32(vvar);
            while i < dim {
                let d = *in_ptr.add(i) - mean;
                var_sum += d * d;
                i += 1;
            }
            let inv_std = 1.0f32 / (var_sum * inv_dim + eps).sqrt();
            let vinv = vdupq_n_f32(inv_std);

            let mut i = 0usize;
            while i + 4 <= dim {
                let x = vld1q_f32(in_ptr.add(i));
                let g = vld1q_f32(g_ptr.add(i));
                let b = vld1q_f32(b_ptr.add(i));
                let y = vfmaq_f32(b, vmulq_f32(vsubq_f32(x, vmean), vinv), g);
                vst1q_f32(out_ptr.add(i), y);
                i += 4;
            }
            while i < dim {
                *out_ptr.add(i) = (*in_ptr.add(i) - mean) * inv_std * *g_ptr.add(i) + *b_ptr.add(i);
                i += 1;
            }
        }
    }
}

/// Dynamic quantization to centered `i16` using NEON min/max and rounding.
pub fn dynamic_quantize_centered_i16(src: &[f32], out_centered: &mut [i16]) -> f32 {
    unsafe {
        let n = src.len();
        let s_ptr = src.as_ptr();
        let d_ptr = out_centered.as_mut_ptr();

        let mut vmin = vdupq_n_f32(0.0);
        let mut vmax = vdupq_n_f32(0.0);
        let mut i = 0usize;
        while i + 4 <= n {
            let v = vld1q_f32(s_ptr.add(i));
            vmin = vminq_f32(vmin, v);
            vmax = vmaxq_f32(vmax, v);
            i += 4;
        }
        let mut rmin = vminvq_f32(vmin).min(0.0);
        let mut rmax = vmaxvq_f32(vmax).max(0.0);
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
        let vscale = vdupq_n_f32(scale);
        let vzp = vdupq_n_f32(zp);
        let vzero = vdupq_n_f32(0.0);
        let v255 = vdupq_n_f32(255.0);
        let vzp_i16 = vdupq_n_s16(zp_i16);

        let mut i = 0usize;
        while i + 8 <= n {
            let v0 = vld1q_f32(s_ptr.add(i));
            let v1 = vld1q_f32(s_ptr.add(i + 4));
            let q0 = vminq_f32(
                v255,
                vmaxq_f32(vzero, vaddq_f32(vrndnq_f32(vdivq_f32(v0, vscale)), vzp)),
            );
            let q1 = vminq_f32(
                v255,
                vmaxq_f32(vzero, vaddq_f32(vrndnq_f32(vdivq_f32(v1, vscale)), vzp)),
            );
            let i0 = vqmovn_s32(vcvtq_s32_f32(q0));
            let i1 = vqmovn_s32(vcvtq_s32_f32(q1));
            vst1q_s16(d_ptr.add(i), vsubq_s16(vcombine_s16(i0, i1), vzp_i16));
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
}
