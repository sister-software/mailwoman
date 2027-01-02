// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Binary search helpers over ascending sorted arrays.
 */

/**
 * Returns the first index in sorted `values` whose element is not less than `target`.
 */
export function lowerBound(values: readonly string[], target: string): number {
	let low = 0
	let high = values.length

	while (low < high) {
		const middle = (low + high) >>> 1

		if (values[middle]! < target) {
			low = middle + 1
		} else {
			high = middle
		}
	}

	return low
}
