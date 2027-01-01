// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   This module parses and prints JSON.
 *
 *   It provides the strict parser.
 *   It also provides a forgiving parser and a reader for JSON columns.
 *
 *   The module includes the pretty printer.
 *   The module has zero imports and uses the global `JSON` object, so it stays platform-neutral.
 */

declare const JSON_TAG: unique symbol

/**
 * A branded type representing a string that's known to be valid JSON.
 */
export type StringifiedJSON<T = unknown> = string & { readonly [JSON_TAG]: T }

/**
 * Pretty-print an object as JSON with tabs for indentation.
 */
export function prettyJSON<T = unknown>(input: T, newline = true, space: string | number = "\t"): StringifiedJSON<T> {
	return (JSON.stringify(input, null, space) + (newline ? "\n" : "")) as StringifiedJSON<T>
}

/**
 * Stringify an object as JSON.
 */
export function stringifyJSON<T>(input: T, keys?: readonly string[]): StringifiedJSON<T> {
	return JSON.stringify(input, keys as string[] | null) as StringifiedJSON<T>
}

/**
 * Options for {@linkcode orderedJSON}.
 */
export interface OrderedJSONOptions {
	/**
	 * The indent, as `JSON.stringify` takes it.
	 * Unset writes one line.
	 */
	indent?: string | number
	/**
	 * Sorts every object's keys by code unit.
	 */
	sortKeys?: boolean
}

/**
 * Serializes a value as JSON, writing a `Map` as an object in its insertion order.
 */
export function orderedJSON(value: unknown, options: OrderedJSONOptions = {}): string {
	const indent = typeof options.indent === "number" ? " ".repeat(options.indent) : (options.indent ?? "")

	return orderedValue(value, indent, options.sortKeys ?? false, "") ?? "null"
}

function orderedValue(value: unknown, indent: string, sortKeys: boolean, depth: string): string | undefined {
	if (typeof value === "bigint") return value.toString()

	if (value === null || typeof value !== "object") return stringifyJSON(value)

	const inner = depth + indent
	const open = indent ? `\n${inner}` : ""
	const close = indent ? `\n${depth}` : ""
	const separator = indent ? `,\n${inner}` : ","

	if (Array.isArray(value)) {
		if (!value.length) return "[]"

		const items = value.map((item) => orderedValue(item, indent, sortKeys, inner) ?? "null")

		return `[${open}${items.join(separator)}${close}]`
	}

	const entries: Array<[string, unknown]> =
		value instanceof Map
			? [...value.entries()].map(([key, item]) => [String(key), item])
			: Object.entries(value as Record<string, unknown>)

	if (sortKeys) {
		entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
	}

	const items = entries.flatMap(([key, item]) => {
		const text = orderedValue(item, indent, sortKeys, inner)

		return text === undefined ? [] : [`${stringifyJSON(key)}:${indent ? " " : ""}${text}`]
	})

	return items.length ? `{${open}${items.join(separator)}${close}}` : "{}"
}

/**
 * Serializes a value as canonical JSON for hashing.
 *
 * Object keys are sorted at every depth and `undefined` entries are dropped,
 * so reformatting a file or reordering an object's keys doesn't change the hash.
 * Array order is preserved because an array's order is part of its value.
 */
export function canonicalJSON(value: unknown): string {
	if (value === null || typeof value !== "object") return stringifyJSON(value) ?? "null"

	if (Array.isArray(value)) return `[${value.map((entry) => canonicalJSON(entry)).join(",")}]`

	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, entryValue]) => entryValue !== undefined)
		.toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))

	return `{${entries.map(([key, entryValue]) => `${stringifyJSON(key)}:${canonicalJSON(entryValue)}`).join(",")}}`
}

/**
 * Given serialized JSON, attempt to parse it.
 *
 * Non-throwing: invalid JSON — and any non-string input, `Buffer` included —
 * returns the fallback (`null` unless one is given).
 */
export function tryParsingJSON<T>(input: StringifiedJSON<T>): T
export function tryParsingJSON<T = unknown>(input: unknown): T | null
export function tryParsingJSON<T = unknown, F = T>(input: unknown, fallback: F): T | F

export function tryParsingJSON<T = unknown, F = T>(input: unknown, fallback?: F): T | F | null {
	if (typeof input !== "string") return fallback ?? null

	try {
		// oxlint-disable-next-line no-restricted-properties -- The wrapper the rule recommends.
		return JSON.parse(input) as T
	} catch {
		return fallback ?? null
	}
}

export class JSONParseError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options)
		this.name = "JSONParseError"
	}
}

/**
 * Parses JSON input or throws a `JSONParseError` if parsing fails.
 */
export function parseJSONStrict<T = unknown>(input: string): T {
	if (!input) {
		throw new JSONParseError(`Expected JSON input, got ${input}`)
	}

	try {
		// oxlint-disable-next-line no-restricted-properties -- The wrapper the rule recommends.
		return JSON.parse(input) as T
	} catch (error: unknown) {
		throw new JSONParseError(`Failed to parse JSON`, { cause: error })
	}
}

/**
 * A JSON array encoded inside a string field.
 *
 * `undefined` answers `[]`; a value that parses to anything but an array throws.
 */
export function parseJSONArray<T>(raw: string | null | undefined, scope: string): T[] {
	if (!raw) return []

	const parsed = parseJSONStrict<unknown>(raw)

	if (!Array.isArray(parsed)) {
		throw new TypeError(`${scope}: expected a JSON array, got ${typeof parsed}`)
	}

	return parsed as T[]
}
