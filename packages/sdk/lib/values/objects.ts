// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Type predicate that excludes `null` and `undefined` values.
 */
export function isPresent<T>(value: T | null | undefined): value is T {
	return value != null
}

/**
 * Type predicate for non-null, non-array object records.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}
