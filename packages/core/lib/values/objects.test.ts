// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONArray, tryParsingJSON } from "@mailwoman/sdk/values/json"
import { isPlainObject } from "@mailwoman/sdk/values/objects"
import { describe, expect, it, test } from "vitest"

import { flattenObject, omitNullable, pick } from "#values/objects"

test("pick: selects the listed keys from an array of keys", () => {
	expect(pick({ a: 1, b: 2, c: 3 }, ["a", "c"])).toEqual({ a: 1, c: 3 })
})

test("pick: accepts a set-like constraint", () => {
	expect(pick({ a: 1, b: 2, c: 3 }, new Set(["b"] as const))).toEqual({ b: 2 })
})

test("pick: accepts an enum-like record (picks by its values)", () => {
	expect(pick({ a: 1, b: 2, c: 3 }, { a: "a", b: "b" })).toEqual({ a: 1, b: 2 })
})

test("pick: applies the transform callback to each picked value", () => {
	expect(pick({ a: 1, b: 2 }, ["a", "b"], (value) => value * 10)).toEqual({ a: 10, b: 20 })
})

test("pick: a falsy input returns an empty object", () => {
	// The implementation guards on `!input` and returns `{}`; the non-null assertion states
	// that the runtime value really is null while the call still typechecks.
	const absent: { a: number } | null = null

	expect(pick(absent!, ["a"])).toEqual({})
})

test("pick: a key absent from the source yields an undefined value", () => {
	const result = pick({ a: 1 } as Record<string, number>, ["z"])

	expect(result.z).toBeUndefined()
})

test("isPlainObject: true for plain objects", () => {
	expect(isPlainObject({})).toBe(true)
	expect(isPlainObject({ a: 1 })).toBe(true)
})

test("isPlainObject: false for arrays, null, and primitives", () => {
	expect(isPlainObject([])).toBe(false)
	expect(isPlainObject(null)).toBe(false)
	expect(isPlainObject(5)).toBe(false)
	expect(isPlainObject("str")).toBe(false)
	expect(isPlainObject(undefined)).toBe(false)
})

test("omitNullable: drops null and undefined but keeps falsy 0 and empty string", () => {
	expect(omitNullable({ a: 1, b: null, c: null, d: 0, e: "" })).toEqual({ a: 1, d: 0, e: "" })
})

test("omitNullable: recurses into nested objects", () => {
	expect(omitNullable({ a: { b: null, c: 2 } })).toEqual({ a: { c: 2 } })
})

test("omitNullable: a nested object that becomes empty is itself dropped", () => {
	expect(omitNullable({ a: { b: null }, c: 3 })).toEqual({ c: 3 })
})

test("omitNullable: filters nullable entries out of arrays", () => {
	expect(omitNullable({ a: [1, null, 2, undefined] })).toEqual({ a: [1, 2] })
})

test("omitNullable: an array that becomes empty is dropped", () => {
	expect(omitNullable({ a: [null, undefined], b: 7 })).toEqual({ b: 7 })
})

test("omitNullable: cleans record entries inside arrays", () => {
	expect(omitNullable({ a: [{ x: 1, y: null }] })).toEqual({ a: [{ x: 1 }] })
})

test("tryParsingJSON: parses valid JSON", () => {
	expect(tryParsingJSON('{"a":1,"b":[2,3]}')).toEqual({ a: 1, b: [2, 3] })
	expect(tryParsingJSON("42")).toBe(42)
	expect(tryParsingJSON('"hello"')).toBe("hello")
})

test("tryParsingJSON: invalid JSON falls back to null by default", () => {
	expect(tryParsingJSON("not json")).toBeNull()
})

test("tryParsingJSON: a non-string input falls back to null by default", () => {
	expect(tryParsingJSON(42)).toBeNull()
	expect(tryParsingJSON(null)).toBeNull()
	expect(tryParsingJSON(undefined)).toBeNull()
})

test("tryParsingJSON: an explicit fallback is returned for invalid or non-string input", () => {
	expect(tryParsingJSON("not json", "fallback")).toBe("fallback")
	expect(tryParsingJSON(42, "fallback")).toBe("fallback")
})

test("flattenObject: flattens nested keys to dot-separated paths", () => {
	expect(flattenObject({ a: { b: 1, c: { d: 2 } }, e: 3 })).toEqual({
		"a.b": 1,
		"a.c.d": 2,
		e: 3,
	})
})

test("flattenObject: a flat object is returned with single-segment keys", () => {
	expect(flattenObject({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 })
})

test("flattenObject: a null leaf is preserved at its dotted path", () => {
	// "null is also an object", but a null *value* recurses to the else branch and is kept as a leaf.
	expect(flattenObject({ a: { b: null } })).toEqual({ "a.b": null })
})

describe("parseJSONArray", () => {
	it("answers [] for an absent field", () => {
		expect(parseJSONArray(undefined, "test")).toEqual([])
	})

	it("returns the parsed array", () => {
		expect(parseJSONArray<number>("[1, 2]", "test")).toEqual([1, 2])
	})

	it("refuses a non-array rather than coercing it", () => {
		expect(() => parseJSONArray('{"a":1}', "coastal client")).toThrow(
			"coastal client: expected a JSON array, got object"
		)
	})
})
