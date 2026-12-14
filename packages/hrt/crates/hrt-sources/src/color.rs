// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Perceptual OKLab and linear-RGB color utilities for cartographic raster synthesis.

/// Perceptual OKLab color (`l` in `0.0..=1.0`, `a` and `b` chromaticity offsets).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Oklab {
	pub l: f32,
	pub a: f32,
	pub b: f32,
}

impl Oklab {
	pub const fn new(l: f32, a: f32, b: f32) -> Self {
		Oklab { l, a, b }
	}

	/// Linearly interpolates between `self` and `other` in OKLab space.
	#[inline]
	pub fn lerp(self, other: Self, t: f32) -> Self {
		let t = t.clamp(0.0, 1.0);
		Oklab {
			l: self.l + (other.l - self.l) * t,
			a: self.a + (other.a - self.a) * t,
			b: self.b + (other.b - self.b) * t,
		}
	}

	/// Clamps perceptual lightness `l` into `[min_l, max_l]` while preserving hue and chroma.
	#[inline]
	pub fn clamp_lightness(self, min_l: f32, max_l: f32) -> Self {
		Oklab {
			l: self.l.clamp(min_l, max_l),
			a: self.a,
			b: self.b,
		}
	}
}

/// Converts one 8-bit sRGB channel (`0..=255`) to linear light (`0.0..=1.0`).
#[inline]
pub fn srgb_u8_to_linear(channel: u8) -> f32 {
	let c = f32::from(channel) / 255.0;
	if c <= 0.04045 {
		c / 12.92
	} else {
		((c + 0.055) / 1.055).powf(2.4)
	}
}

/// Converts one linear-light channel (`0.0..=1.0`) to an 8-bit sRGB value (`0..=255`).
#[inline]
pub fn linear_to_srgb_u8(linear: f32) -> u8 {
	let clamped = linear.clamp(0.0, 1.0);
	let srgb = if clamped <= 0.003_130_8 {
		clamped * 12.92
	} else {
		1.055 * clamped.powf(1.0 / 2.4) - 0.055
	};
	(srgb * 255.0).round().clamp(0.0, 255.0) as u8
}

/// Converts linear RGB (`0.0..=1.0`) to OKLab using Bjorn Ottosson's canonical matrices.
#[inline]
pub fn linear_rgb_to_oklab(r: f32, g: f32, b: f32) -> Oklab {
	let l = 0.412_221_47 * r + 0.536_332_55 * g + 0.051_445_995 * b;
	let m = 0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b;
	let s = 0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b;

	let l_ = l.max(0.0).cbrt();
	let m_ = m.max(0.0).cbrt();
	let s_ = s.max(0.0).cbrt();

	Oklab {
		l: 0.210_454_26 * l_ + 0.793_617_8 * m_ - 0.004_072_047 * s_,
		a: 1.977_998_5 * l_ - 2.428_592_2 * m_ + 0.450_593_7 * s_,
		b: 0.025_904_037 * l_ + 0.782_771_77 * m_ - 0.808_675_77 * s_,
	}
}

/// Converts OKLab back to linear RGB, clamping out-of-gamut channels to `0.0..=1.0`.
#[inline]
pub fn oklab_to_linear_rgb(lab: Oklab) -> [f32; 3] {
	let l_ = lab.l + 0.396_337_78 * lab.a + 0.215_803_76 * lab.b;
	let m_ = lab.l - 0.105_561_346 * lab.a - 0.063_854_17 * lab.b;
	let s_ = lab.l - 0.089_484_18 * lab.a - 1.291_485_5 * lab.b;

	let l = l_ * l_ * l_;
	let m = m_ * m_ * m_;
	let s = s_ * s_ * s_;

	let r = 4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_94 * s;
	let g = -1.268_438 * l + 2.609_757_4 * m - 0.341_319_38 * s;
	let b = -0.004_196_086_3 * l - 0.703_418_6 * m + 1.707_614_7 * s;
	[r.clamp(0.0, 1.0), g.clamp(0.0, 1.0), b.clamp(0.0, 1.0)]
}

/// Converts 8-bit sRGB `[r, g, b]` to OKLab.
#[inline]
pub fn srgb_to_oklab(rgb: [u8; 3]) -> Oklab {
	linear_rgb_to_oklab(
		srgb_u8_to_linear(rgb[0]),
		srgb_u8_to_linear(rgb[1]),
		srgb_u8_to_linear(rgb[2]),
	)
}

/// Converts OKLab to 8-bit sRGB `[r, g, b]`.
#[inline]
pub fn oklab_to_srgb(lab: Oklab) -> [u8; 3] {
	let [r, g, b] = oklab_to_linear_rgb(lab);
	[linear_to_srgb_u8(r), linear_to_srgb_u8(g), linear_to_srgb_u8(b)]
}

/// Converts a 24-bit hex literal (`0xRRGGBB`) directly to OKLab.
#[inline]
pub fn hex_to_oklab(hex: u32) -> Oklab {
	srgb_to_oklab([
		((hex >> 16) & 0xff) as u8,
		((hex >> 8) & 0xff) as u8,
		(hex & 0xff) as u8,
	])
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn oklab_round_trips_guide_map_palette() {
		for rgb in [
			[0xef, 0xed, 0xe8],
			[0xbf, 0xdf, 0x94],
			[0xaf, 0xcf, 0x70],
			[0xd6, 0xe4, 0xb0],
		] {
			let lab = srgb_to_oklab(rgb);
			let back = oklab_to_srgb(lab);
			for c in 0..3 {
				assert!(
					(i16::from(rgb[c]) - i16::from(back[c])).abs() <= 1,
					"channel {c} drifted: {rgb:?} -> {back:?}"
				);
			}
		}
	}

	#[test]
	fn clamp_lightness_preserves_high_key_budget() {
		let dark_basalt = srgb_to_oklab([36, 32, 30]);
		assert!(dark_basalt.l < 0.35);
		let lifted = dark_basalt.clamp_lightness(0.78, 0.88);
		assert!((lifted.l - 0.78).abs() < 1e-6);
		let rgb = oklab_to_srgb(lifted);
		let back = srgb_to_oklab(rgb);
		assert!(back.l >= 0.77, "expected high-key lightness, got {}", back.l);
	}
}
