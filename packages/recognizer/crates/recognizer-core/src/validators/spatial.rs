// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The validators of the `spatial` family's grid codes: the Open Location Code, DIGIPIN, and Spatial ID.
//!
//! A validator reads the format of a code and builds its canonical text. Decoding a code to its cell is arithmetic on
//! the grid, and it stays in `@mailwoman/spatial`.
//!
//! # `PlusCode`
//!
//! The Open Location Code specification fixes the alphabet and the separator. The alphabet is the twenty characters
//! `23456789CFGHJMPQRVWX` (section "Character Set > Digits"), the separator is `+` (section "Format Separator"), and
//! the code is case insensitive when read and upper case when written (section "API Requirements").
//!
//! The grammar admits two to eight digits before the separator and two or three after it. The validator reads the count
//! before the separator:
//!
//! * Eight digits is a full code. The specification places the separator after eight digits (section "Formatting").
//! * Two, four or six digits is a short code. The specification removes between two and six digits from the start of a
//!   code (section "Short Codes"), and the Open Location Code shortens in pairs, so an odd count is refused.
//!
//! A code that holds a padding `0`, and a code with more than three digits after the separator, are valid in the
//! specification and are not admitted. An address carries the ten and eleven digit forms, and
//! `@mailwoman/spatial` reads only those.
//!
//! # `DIGIPIN`
//!
//! India Post's technical document fixes the alphabet, `2 3 4 5 6 7 8 9 C J K L M P F T` (section 4.3), and the length of
//! ten characters (section 2). The document forbids hyphens and requires upper case. `@mailwoman/spatial` reads the
//! display form `39J-49L-L8T4`, with hyphens after the third and sixth character, and reads lower case, so this
//! validator does too, and the payload holds the ten characters in upper case.

use serde::Serialize;

use crate::captures::Captures;
use crate::recognition::Rejection;
use crate::validators::{FieldType, PayloadField, Validator};

/// The Open Location Code digits.
const OLC_ALPHABET: &str = "23456789CFGHJMPQRVWX";

/// The DIGIPIN characters, in no grid order.
const DIGIPIN_ALPHABET: &str = "23456789CJKLMPFT";

/// An Open Location Code in upper case, as the one variant that holds it.
///
/// A full code has eight digits before the separator and names a cell by itself. A short code has two, four or six and
/// names a cell only beside a reference position. The payload holds exactly one of the two fields.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum PlusCodeValue {
	Full { full_code: String },
	Short { short_code: String },
}

/// `PlusCode`: a token of Open Location Code digits and a separator, read as a full or a short code.
pub struct PlusCode;

impl Validator for PlusCode {
	type Output = PlusCodeValue;

	const ID: &'static str = "PlusCode";

	const PAYLOAD: &'static [PayloadField] = &[
		PayloadField {
			name: "full_code",
			kind: FieldType::FullPlusCode,
			optional: true,
		},
		PayloadField {
			name: "short_code",
			kind: FieldType::ShortPlusCode,
			optional: true,
		},
	];

	const REJECTIONS: &'static [&'static str] = &["invalid_digit", "invalid_prefix_length", "invalid_suffix_length"];

	fn validate(captures: &Captures<'_>) -> Result<PlusCodeValue, Rejection> {
		let code = captures.span().to_ascii_uppercase();
		let Some((prefix, suffix)) = code.split_once('+') else {
			return Err(Rejection::new("invalid_digit", None, "the code has no `+` separator"));
		};

		if let Some(digit) = prefix
			.chars()
			.chain(suffix.chars())
			.find(|digit| !OLC_ALPHABET.contains(*digit))
		{
			return Err(Rejection::new(
				"invalid_digit",
				None,
				format!("`{digit}` is not an Open Location Code digit"),
			));
		}

		if !(2..=3).contains(&suffix.len()) {
			return Err(Rejection::new(
				"invalid_suffix_length",
				None,
				format!(
					"{} digits follow the separator, and a code has two or three",
					suffix.len()
				),
			));
		}

		match prefix.len() {
			8 => Ok(PlusCodeValue::Full { full_code: code }),
			2 | 4 | 6 => Ok(PlusCodeValue::Short { short_code: code }),
			length => Err(Rejection::new(
				"invalid_prefix_length",
				None,
				format!("{length} digits precede the separator, and a code has two, four, six or eight"),
			)),
		}
	}
}

/// A DIGIPIN as its ten characters in upper case, without hyphens.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DigipinValue {
	pub code: String,
}

/// `DIGIPIN`: ten characters of the DIGIPIN alphabet, or the display form with hyphens after the third and sixth.
pub struct DIGIPIN;

impl Validator for DIGIPIN {
	type Output = DigipinValue;

	const ID: &'static str = "DIGIPIN";

	const PAYLOAD: &'static [PayloadField] = &[PayloadField {
		name: "code",
		kind: FieldType::Digipin,
		optional: false,
	}];

	const REJECTIONS: &'static [&'static str] = &["invalid_character", "invalid_length"];

	fn validate(captures: &Captures<'_>) -> Result<DigipinValue, Rejection> {
		let span = captures.span();
		let digits: String = match span.len() {
			10 => span.to_string(),
			12 if span.as_bytes()[3] == b'-' && span.as_bytes()[7] == b'-' => span.replace('-', ""),
			length => {
				return Err(Rejection::new(
					"invalid_length",
					None,
					format!("{length} characters, and a DIGIPIN has ten or twelve with two hyphens"),
				))
			}
		};
		let code = digits.to_ascii_uppercase();

		match code.chars().find(|character| !DIGIPIN_ALPHABET.contains(*character)) {
			Some(character) => Err(Rejection::new(
				"invalid_character",
				None,
				format!("`{character}` is not a DIGIPIN character"),
			)),
			None => Ok(DigipinValue { code }),
		}
	}
}

/// Maximum zoom level of an IPA Ouranos Spatial ID v1.2 voxel.
const SPATIAL_ID_MAX_ZOOM: i64 = 35;

/// A canonical Japan Ouranos Spatial ID v1.2 (`{z}/{f}/{x}/{y}`, or `-{z}/{f}/{x}/{y}` for a Polar Spatial ID).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SpatialIDValue {
	pub code: String,
}

/// Returns whether `text` is a canonical base-10 integer without leading zeros or `-0`.
fn has_canonical_digits(text: &str, allow_negative: bool) -> bool {
	let digits = match text.strip_prefix('-') {
		Some(rest) if allow_negative => {
			if rest == "0" {
				return false;
			}
			rest
		}
		Some(_) => return false,
		None => text,
	};

	if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
		return false;
	}

	digits.len() == 1 || !digits.starts_with('0')
}

/// `SpatialID`: IPA Ouranos Spatial ID v1.2 (`z/f/x/y` or polar `-z/f/x/y`), bare or behind
/// `spatial-id:` or `zfxy:`.
///
/// Validates canonical integer spelling (no leading zeros or `-0`), zoom range `0 <= z <= 35`
/// (or `1 <= z <= 35` for polar `-z`), horizontal ranges `0 <= x < 2^z` and `0 <= y < 2^z`,
/// and vertical range `|f| < 2^z`.
pub struct SpatialID;

impl Validator for SpatialID {
	type Output = SpatialIDValue;

	const ID: &'static str = "SpatialID";

	const PAYLOAD: &'static [PayloadField] = &[PayloadField {
		name: "code",
		kind: FieldType::SpatialID,
		optional: false,
	}];

	const REJECTIONS: &'static [&'static str] = &[
		"f_out_of_range",
		"invalid_format",
		"leading_zero",
		"x_out_of_range",
		"y_out_of_range",
		"zoom_out_of_range",
	];

	fn validate(captures: &Captures<'_>) -> Result<SpatialIDValue, Rejection> {
		let span = captures.span();
		let body = match span.split_once(':') {
			Some((prefix, rest))
				if prefix.eq_ignore_ascii_case("spatial-id") || prefix.eq_ignore_ascii_case("zfxy") =>
			{
				rest
			}
			Some(_) => {
				return Err(Rejection::new(
					"invalid_format",
					None,
					"Spatial ID prefix must be `spatial-id:` or `zfxy:`",
				));
			}
			None => span,
		};

		let mut parts = body.split('/');
		let (Some(z_str), Some(f_str), Some(x_str), Some(y_str), None) =
			(parts.next(), parts.next(), parts.next(), parts.next(), parts.next())
		else {
			return Err(Rejection::new(
				"invalid_format",
				None,
				"Spatial ID must hold four slash-separated integers `z/f/x/y`",
			));
		};

		if !has_canonical_digits(z_str, true)
			|| !has_canonical_digits(f_str, true)
			|| !has_canonical_digits(x_str, false)
			|| !has_canonical_digits(y_str, false)
		{
			return Err(Rejection::new(
				"leading_zero",
				None,
				"Spatial ID components must not have leading zeros or negative zero",
			));
		}

		let z_raw: i64 = z_str.parse().map_err(|_| {
			Rejection::new(
				"zoom_out_of_range",
				None,
				format!("zoom `{z_str}` is outside the Spatial ID zoom range"),
			)
		})?;
		let polar = z_raw < 0;
		let z = if polar { -z_raw } else { z_raw };

		if z > SPATIAL_ID_MAX_ZOOM || (polar && z < 1) {
			return Err(Rejection::new(
				"zoom_out_of_range",
				None,
				format!("zoom `{z_raw}` is outside 0..=35 (or -35..=-1 for Polar Spatial ID)"),
			));
		}

		let limit: i64 = 1i64 << z;

		let f: i64 = f_str.parse().map_err(|_| {
			Rejection::new(
				"f_out_of_range",
				None,
				format!("vertical index `{f_str}` is outside |f| < 2^{z}"),
			)
		})?;

		if f.checked_abs().is_none_or(|abs| abs >= limit) {
			return Err(Rejection::new(
				"f_out_of_range",
				None,
				format!("vertical index `{f}` is outside |f| < {limit} at zoom {z}"),
			));
		}

		let x: i64 = x_str.parse().map_err(|_| {
			Rejection::new(
				"x_out_of_range",
				None,
				format!("x index `{x_str}` is outside 0..{limit} at zoom {z}"),
			)
		})?;

		if x < 0 || x >= limit {
			return Err(Rejection::new(
				"x_out_of_range",
				None,
				format!("x index `{x}` is outside 0..{limit} at zoom {z}"),
			));
		}

		let y: i64 = y_str.parse().map_err(|_| {
			Rejection::new(
				"y_out_of_range",
				None,
				format!("y index `{y_str}` is outside 0..{limit} at zoom {z}"),
			)
		})?;

		if y < 0 || y >= limit {
			return Err(Rejection::new(
				"y_out_of_range",
				None,
				format!("y index `{y}` is outside 0..{limit} at zoom {z}"),
			));
		}

		let code = if polar {
			format!("-{z}/{f}/{x}/{y}")
		} else {
			format!("{z}/{f}/{x}/{y}")
		};

		Ok(SpatialIDValue { code })
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn plus(text: &str) -> Result<PlusCodeValue, Rejection> {
		PlusCode::validate(&Captures::of_span(text))
	}

	fn pin(text: &str) -> Result<DigipinValue, Rejection> {
		DIGIPIN::validate(&Captures::of_span(text))
	}

	fn spatial_id(text: &str) -> Result<SpatialIDValue, Rejection> {
		SpatialID::validate(&Captures::of_span(text))
	}

	#[test]
	fn a_full_code_has_eight_digits_before_the_separator() {
		assert_eq!(
			plus("764mvfq6+92p").unwrap(),
			PlusCodeValue::Full {
				full_code: "764MVFQ6+92P".to_string()
			}
		);
		assert!(plus("764MVFQ6+92PX").is_err());
	}

	#[test]
	fn a_short_code_has_two_four_or_six_digits() {
		for text in ["VF+92", "VFQ6+92P", "VFQ6M7+92"] {
			assert!(matches!(plus(text).unwrap(), PlusCodeValue::Short { .. }), "{text}");
		}

		for text in ["VFQ+92P", "VFQ6M+92", "VFQ6M7X+92"] {
			assert_eq!(plus(text).unwrap_err().code, "invalid_prefix_length", "{text}");
		}
	}

	#[test]
	fn a_code_outside_the_alphabet_is_refused() {
		assert_eq!(plus("VFA6+92P").unwrap_err().code, "invalid_digit");
		assert_eq!(plus("VFQ6+9").unwrap_err().code, "invalid_suffix_length");
		assert_eq!(plus("VFQ6").unwrap_err().code, "invalid_digit");
	}

	#[test]
	fn a_digipin_reads_both_forms_and_normalizes_them() {
		assert_eq!(pin("39J49LL8T4").unwrap().code, "39J49LL8T4");
		assert_eq!(pin("39j-49l-l8t4").unwrap().code, "39J49LL8T4");
	}

	#[test]
	fn a_digipin_with_a_wrong_length_or_character_is_refused() {
		assert_eq!(pin("39J49LL8T").unwrap_err().code, "invalid_length");
		assert_eq!(pin("39J-49LL-8T4").unwrap_err().code, "invalid_length");
		assert_eq!(pin("39J49LL8TA").unwrap_err().code, "invalid_character");
		assert_eq!(pin("39J-49L-L8T1").unwrap_err().code, "invalid_character");
	}

	#[test]
	fn a_spatial_id_validates_standard_polar_and_prefixed_forms() {
		assert_eq!(spatial_id("20/0/930992/413456").unwrap().code, "20/0/930992/413456");
		assert_eq!(
			spatial_id("spatial-id:20/-3/930992/413456").unwrap().code,
			"20/-3/930992/413456"
		);
		assert_eq!(
			spatial_id("ZFXY:20/118/928372/414184").unwrap().code,
			"20/118/928372/414184"
		);
		assert_eq!(spatial_id("0/0/0/0").unwrap().code, "0/0/0/0");
		assert_eq!(spatial_id("-3/0/4/1").unwrap().code, "-3/0/4/1");
		assert_eq!(
			spatial_id("spatial-id:-20/0/524288/262144").unwrap().code,
			"-20/0/524288/262144"
		);
	}

	#[test]
	fn a_spatial_id_rejects_out_of_range_and_leading_zero_inputs() {
		assert_eq!(spatial_id("36/0/0/0").unwrap_err().code, "zoom_out_of_range");
		assert_eq!(spatial_id("-36/0/0/0").unwrap_err().code, "zoom_out_of_range");
		assert_eq!(spatial_id("2026/05/12/1").unwrap_err().code, "leading_zero");
		assert_eq!(spatial_id("2026/5/12/1").unwrap_err().code, "zoom_out_of_range");
		assert_eq!(spatial_id("-0/0/0/0").unwrap_err().code, "leading_zero");
		assert_eq!(spatial_id("02/0/1/1").unwrap_err().code, "leading_zero");
		assert_eq!(spatial_id("10/0/12/2026").unwrap_err().code, "y_out_of_range");
		assert_eq!(spatial_id("1/2/0/0").unwrap_err().code, "f_out_of_range");
		assert_eq!(spatial_id("1/-2/0/0").unwrap_err().code, "f_out_of_range");
		assert_eq!(spatial_id("0/-1/0/0").unwrap_err().code, "f_out_of_range");
		assert_eq!(spatial_id("1/0/2/0").unwrap_err().code, "x_out_of_range");
		assert_eq!(spatial_id("1/0/0/2").unwrap_err().code, "y_out_of_range");
		assert_eq!(spatial_id("12/05/2026").unwrap_err().code, "invalid_format");
	}
}
