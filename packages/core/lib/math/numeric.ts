// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Numeric helpers with no domain attached.
 */

/**
 * `value` limited to the closed interval `[min, max]`.
 */
export function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max)
}

/**
 * Cubic Hermite smoothstep across `[edge0, edge1]`, clamped to `0` before `edge0` and `1` past `edge1`.
 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
	if (edge1 === edge0) return x >= edge1 ? 1 : 0
	const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)

	return t * t * (3 - 2 * t)
}

/**
 *   Python-parity numeric helpers.
 *
 *   These exist because the gazetteer pipeline was ported from Python
 *   and its outputs have to match the originals bit for bit.
 *   A postcode centroid that rounds differently is a different centroid.
 *
 *   The extract containing it then differs from the reference.
 *   Divergence here never throws.
 *
 *   It surfaces as an extract that disagrees with the reference and raises no error.
 */

/**
 * Digit at which a fractional remainder is exactly half.
 *
 * Above it the value rounds up.
 * At it the tie is broken toward even.
 * This keeps repeated centroid rounding unbiased.
 */
const ROUND_HALF_DIGIT = 5

/**
 * Increment a non-negative decimal-digit string, propagating the overflow (e.g. "999" → "1000").
 */
export function incDecimalString(s: string): string {
	const a = s.split("")
	let i = a.length - 1

	for (; i >= 0; i--) {
		if (a[i] === "9") {
			a[i] = "0"
		} else {
			a[i] = String(Number(a[i]) + 1)

			break
		}
	}

	if (i < 0) {
		a.unshift("1")
	}

	return a.join("")
}

/**
 * Python 3.12's `sum()` of floats: Neumaier's compensated summation,
 * so it differs from a running `+=` in the last bits.
 */
export function pySum(values: Iterable<number>): number {
	let total = 0
	let compensation = 0

	for (const x of values) {
		const t = total + x

		compensation += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total
		total = t
	}

	return compensation && Number.isFinite(compensation) ? total + compensation : total
}

/**
 * Python `round()` — correctly-rounded, round-half-to-even.
 *
 * Works off the double's exact (terminating) decimal expansion via `toFixed(80)`, so it matches
 * Python both on ordinary values (where a naïve `x * 10**nd` would diverge by a ULP) and on exact
 * half-way ties like `40.890625` → `40.89062` (where `toFixed(nd)` rounds half-up and would diverge).
 * `nd === 0` keeps a fast half-even path on the double.
 */
export function pyRound(x: number, nd = 0): number {
	if (!Number.isFinite(x)) return x

	if (nd === 0) {
		const floor = Math.floor(x)
		const diff = x - floor

		if (diff < 0.5) return floor

		if (diff > 0.5) return floor + 1

		return floor % 2 === 0 ? floor : floor + 1
	}

	const neg = x < 0
	const digits = Math.abs(x).toFixed(20) // exact expansion for any coord/distance-range double
	const dot = digits.indexOf(".")
	const intPart = digits.slice(0, dot)
	const frac = digits.slice(dot + 1)
	const keep = frac.slice(0, nd)
	const rest = frac.slice(nd)
	let roundUp = false
	const first = rest.charCodeAt(0) - 48

	if (first > ROUND_HALF_DIGIT) {
		roundUp = true
	} else if (first === ROUND_HALF_DIGIT) {
		if (/[1-9]/.test(rest.slice(1))) {
			roundUp = true
		} else {
			// exact half → round to even
			const lastKept = keep ? keep.charCodeAt(keep.length - 1) - 48 : Number(intPart) % 10
			roundUp = lastKept % 2 === 1
		}
	}

	let combined = intPart + keep

	if (roundUp) {
		combined = incDecimalString(combined)
	}

	const num = Number(combined) / 10 ** nd

	return neg ? -num : num
}

/**
 * Python `float()`: trimmed-empty / non-numeric → null (the build's try/except skip).
 */
export function pyFloat(s: string | null | undefined): number | null {
	if (!s) return null
	const t = s.trim()

	if (t === "") return null
	const n = Number(t)

	return Number.isNaN(n) ? null : n
}

/**
 * Python `format(x, ".{d}f")` — round-half-to-even (banker's), unlike JS `toFixed` (half-away).
 */
export function pyFixed(x: number, d: number): string {
	if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf"
	const neg = x < 0 || Object.is(x, -0)
	const [intPart, fracRaw = ""] = Math.abs(x).toFixed(20).split(".")
	const frac = fracRaw

	if (frac.length <= d) {
		const body = d > 0 ? `${intPart}.${frac.padEnd(d, "0")}` : intPart!

		return (neg ? "-" : "") + body
	}

	const keep = frac.slice(0, d)
	const rest = frac.slice(d)
	let roundUp: boolean

	if (rest[0]! > "5") {
		roundUp = true
	} else if (rest[0]! < "5") {
		roundUp = false
	} else if (rest.slice(1).replace(/0+$/, "")) {
		roundUp = true
	} else {
		const lastKept = d > 0 ? (keep[d - 1] ?? "0") : (intPart![intPart!.length - 1] ?? "0")
		roundUp = Number.parseInt(lastKept, 10) % 2 === 1
	}

	let digits = intPart! + keep

	if (roundUp) {
		const arr = digits.split("")
		let i = arr.length - 1

		for (; i >= 0; i--) {
			if (arr[i] === "9") {
				arr[i] = "0"
			} else {
				arr[i] = String(Number.parseInt(arr[i]!, 10) + 1)

				break
			}
		}

		if (i < 0) {
			arr.unshift("1")
		}

		digits = arr.join("")
	}

	const di = digits.length - d
	const body = d > 0 ? `${digits.slice(0, di) || "0"}.${digits.slice(di)}` : digits.slice(0, di) || "0"

	return (neg ? "-" : "") + body
}
