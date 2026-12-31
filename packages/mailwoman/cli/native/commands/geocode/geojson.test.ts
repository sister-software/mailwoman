// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies RFC 7946 GeoJSON and RFC 8142 GeoJSON Text Sequence formatting
 * and streaming for `mailwoman geocode`.
 */

import { GeocodeResultKind, type GeocodeResult } from "@mailwoman/core/geocode"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { formatGeocodeGeoJSON, formatGeocodeGeoJSONSeq, writeGeocodeStream } from "#cli/native/commands/geocode/geojson"

const RECORD_SEPARATOR = "\u001E"

/**
 * Builds a minimal valid {@link GeocodeResult} fixture with optional field overrides.
 */
function fixtureResult(overrides: Partial<GeocodeResult> = {}): GeocodeResult {
	return {
		input: "350 5th Ave, New York, NY 10118",
		components: {
			house_number: "350",
			street: "5th Ave",
			locality: "New York",
			region: "NY",
			postcode: "10118",
		},
		dropped_components: null,
		unfollowed_components: null,
		lat: 40.748441,
		lon: -73.985664,
		resolution_tier: "address_point",
		epistemic_status: "designated",
		derivation: null,
		entity: null,
		rooftop: null,
		coordinate_source: { source: "overture:NAD", release: "2026-05-20.0" },
		uncertainty_m: 15,
		locality: "New York",
		region: "NY",
		postcode: "10118",
		house_number: "350",
		street: "5th Ave",
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "US",
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...overrides,
	}
}

/**
 * In-memory writable sink supporting simulated backpressure and error events.
 */
class FakeWritable {
	readonly chunks: string[] = []
	#pauseNext = false
	readonly #drainListeners = new Set<() => void>()
	readonly #closeListeners = new Set<() => void>()
	readonly #errorListeners = new Set<(error: Error) => void>()
	readonly #pausedWaiters = new Set<() => void>()

	pauseOnNextWrite(): void {
		this.#pauseNext = true
	}

	waitForBackpressureListener(): Promise<void> {
		if (this.#drainListeners.size) return Promise.resolve()

		return new Promise((resolve) => {
			this.#pausedWaiters.add(resolve)
		})
	}

	write(chunk: string): boolean {
		this.chunks.push(chunk)

		if (this.#pauseNext) {
			this.#pauseNext = false

			return false
		}

		return true
	}

	once(event: "drain" | "close", listener: () => void): this
	once(event: "error", listener: (error: Error) => void): this
	once(event: "drain" | "close" | "error", listener: (() => void) | ((error: Error) => void)): this {
		if (event === "drain") {
			this.#drainListeners.add(listener as () => void)

			for (const waiter of this.#pausedWaiters) {
				this.#pausedWaiters.delete(waiter)
				waiter()
			}
		} else if (event === "close") {
			this.#closeListeners.add(listener as () => void)
		} else {
			this.#errorListeners.add(listener as (error: Error) => void)
		}

		return this
	}

	off(event: "drain" | "close", listener: () => void): this
	off(event: "error", listener: (error: Error) => void): this
	off(event: "drain" | "close" | "error", listener: (() => void) | ((error: Error) => void)): this {
		if (event === "drain") {
			this.#drainListeners.delete(listener as () => void)
		} else if (event === "close") {
			this.#closeListeners.delete(listener as () => void)
		} else {
			this.#errorListeners.delete(listener as (error: Error) => void)
		}

		return this
	}

	drain(): void {
		for (const listener of this.#drainListeners) {
			this.#drainListeners.delete(listener)
			listener()
		}
	}

	fail(error: Error): void {
		for (const listener of this.#errorListeners) {
			this.#errorListeners.delete(listener)
			listener(error)
		}
	}
}

describe("formatGeocodeGeoJSON and formatGeocodeGeoJSONSeq", () => {
	test("frames each RFC 8142 record with leading 0x1E and trailing newline around one compact GeoJSON Feature", () => {
		const result = fixtureResult({
			kind: GeocodeResultKind.Address,
			placement: "rooftop",
			unit: "Suite 300",
		})

		const seq = formatGeocodeGeoJSONSeq(result)

		expect(seq).not.toBeNull()
		expect(seq!.startsWith(RECORD_SEPARATOR)).toBe(true)
		expect(seq!.endsWith("\n")).toBe(true)

		const body = seq!.slice(1, -1)

		expect(body).not.toContain("\n")
		expect(body).not.toContain(RECORD_SEPARATOR)

		const feature = parseJSONStrict<{
			type: string
			geometry: { type: string; coordinates: number[] }
			properties: Record<string, unknown>
		}>(body)

		expect(feature).toEqual({
			type: "Feature",
			geometry: {
				type: "Point",
				coordinates: [-73.985664, 40.748441],
			},
			properties: {
				input: "350 5th Ave, New York, NY 10118",
				resolution_tier: "address_point",
				epistemic_status: "designated",
				uncertainty_m: 15,
				house_number: "350",
				street: "5th Ave",
				unit: "Suite 300",
				venue: null,
				dependent_locality: null,
				locality: "New York",
				region: "NY",
				postcode: "10118",
				countryCode: "US",
				coordinate_source: "overture:NAD",
				coordinate_source_release: "2026-05-20.0",
				kind: "address",
				placement: "rooftop",
			},
		})
	})

	test("keeps exact coordinates and properties parity between geojson and geojsonseq", () => {
		const result = fixtureResult({
			venue: "Empire State Building",
			dependent_locality: "Midtown",
			coordinate_source: null,
		})

		const pretty = formatGeocodeGeoJSON(result, false)
		const compact = formatGeocodeGeoJSON(result, true)
		const seq = formatGeocodeGeoJSONSeq(result)

		expect(pretty).not.toBeNull()
		expect(compact).not.toBeNull()
		expect(seq).not.toBeNull()

		// Pretty output uses 2-space indentation, compact output fits on one line, and geojsonseq adds 0x1E.
		expect(pretty!).toContain('\n  "type": "Feature"')
		expect(compact!.endsWith("\n")).toBe(true)
		expect(compact!.slice(0, -1)).not.toContain("\n")
		expect(seq).toBe(`${RECORD_SEPARATOR}${compact}`)

		const parsedPretty = parseJSONStrict(pretty!)
		const parsedCompact = parseJSONStrict(compact!)
		const parsedSeq = parseJSONStrict(seq!.slice(1, -1))

		expect(parsedSeq).toEqual(parsedCompact)
		expect(parsedSeq).toEqual(parsedPretty)
	})

	test("preserves Null Island (0, 0) and optional 3D elevation including altitude_m = 0", () => {
		const nullIsland = formatGeocodeGeoJSONSeq(fixtureResult({ lat: 0, lon: 0, altitude_m: null }))

		expect(nullIsland).not.toBeNull()

		const parsed2D = parseJSONStrict<{
			geometry: { coordinates: number[] }
			properties: Record<string, unknown>
		}>(nullIsland!.slice(1, -1))

		expect(parsed2D.geometry.coordinates).toEqual([0, 0])
		expect("altitude_m" in parsed2D.properties).toBe(false)

		const seaLevel = formatGeocodeGeoJSONSeq(fixtureResult({ lat: 35.6812, lon: 139.7671, altitude_m: 0 }))

		const parsed3D = parseJSONStrict<{
			geometry: { coordinates: number[] }
			properties: Record<string, unknown>
		}>(seaLevel!.slice(1, -1))

		expect(parsed3D.geometry.coordinates).toEqual([139.7671, 35.6812, 0])
		expect(parsed3D.properties["altitude_m"]).toBe(0)
	})

	test("escapes embedded newlines and ASCII Record Separator bytes inside property strings", () => {
		const weirdInput = `Line 1\nLine 2\r\u001EUnit 4`
		const seq = formatGeocodeGeoJSONSeq(fixtureResult({ input: weirdInput }))

		expect(seq).not.toBeNull()
		expect(seq!.indexOf(RECORD_SEPARATOR)).toBe(0)
		expect(seq!.indexOf(RECORD_SEPARATOR, 1)).toBe(-1)
		expect(seq!.indexOf("\n")).toBe(seq!.length - 1)

		const parsed = parseJSONStrict<{ properties: { input: string } }>(seq!.slice(1, -1))

		expect(parsed.properties.input).toBe(weirdInput)
	})

	test("omits unresolved and invalid-coordinate results consistently in geojson and geojsonseq", () => {
		const cases: Array<Partial<GeocodeResult>> = [
			{ lat: null, lon: null },
			{ lat: 40.748441, lon: null },
			{ lat: null, lon: -73.985664 },
			{ lat: Number.NaN, lon: -73.985664 },
			{ lat: 40.748441, lon: Number.POSITIVE_INFINITY },
			{ lat: 91, lon: 0 },
			{ lat: 0, lon: -181 },
		]

		for (const overrides of cases) {
			const result = fixtureResult(overrides)

			expect(formatGeocodeGeoJSON(result, false)).toBeNull()
			expect(formatGeocodeGeoJSON(result, true)).toBeNull()
			expect(formatGeocodeGeoJSONSeq(result)).toBeNull()
		}
	})
})

describe("writeGeocodeStream", () => {
	test("streams records incrementally without buffering the full input sequence and skips unresolved rows", async () => {
		const sink = new FakeWritable()
		const events: string[] = []

		async function* source(): AsyncGenerator<GeocodeResult> {
			events.push("yield:0")
			yield fixtureResult({ input: "Address A", lat: 40.7484, lon: -73.9857 })

			// By the time the generator resumes for item 1, item 0 has already reached the sink.
			events.push(`after-yield-0:chunks=${sink.chunks.length}`)
			yield fixtureResult({ input: "Unresolved B", lat: null, lon: null })

			events.push(`after-yield-1:chunks=${sink.chunks.length}`)
			yield fixtureResult({ input: "Address C", lat: 48.8566, lon: 2.3522 })
		}

		const emitted = await writeGeocodeStream(source(), formatGeocodeGeoJSONSeq, sink)

		expect(emitted).toBe(2)
		expect(events).toEqual(["yield:0", "after-yield-0:chunks=1", "after-yield-1:chunks=1"])
		expect(sink.chunks).toHaveLength(2)

		const wire = sink.chunks.join("")
		const rawRecords = wire.split(RECORD_SEPARATOR).slice(1)

		expect(rawRecords).toHaveLength(2)

		const features = rawRecords.map((raw) => {
			expect(raw.endsWith("\n")).toBe(true)

			return parseJSONStrict<{
				type: string
				geometry: { type: string; coordinates: [number, number] }
				properties: { input: string }
			}>(raw.slice(0, -1))
		})

		expect(features.map((feature) => feature.properties.input)).toEqual(["Address A", "Address C"])

		expect(features.map((feature) => feature.geometry.coordinates)).toEqual([
			[-73.9857, 40.7484],
			[2.3522, 48.8566],
		])
	})

	test("writes zero bytes for an all-unresolved stream", async () => {
		const sink = new FakeWritable()

		async function* unresolvedOnly(): AsyncGenerator<GeocodeResult> {
			yield fixtureResult({ input: "Nowhere 1", lat: null, lon: null })
			yield fixtureResult({ input: "Nowhere 2", lat: null, lon: null })
		}

		const emitted = await writeGeocodeStream(unresolvedOnly(), formatGeocodeGeoJSONSeq, sink)

		expect(emitted).toBe(0)
		expect(sink.chunks).toEqual([])
	})

	test("pauses pulling from the source until drain fires when the writable applies backpressure", async () => {
		const sink = new FakeWritable()
		sink.pauseOnNextWrite()

		let pulledSecond = false

		async function* source(): AsyncGenerator<GeocodeResult> {
			yield fixtureResult({ input: "First", lat: 40.7, lon: -74 })
			pulledSecond = true
			yield fixtureResult({ input: "Second", lat: 40.8, lon: -73.9 })
		}

		const streaming = writeGeocodeStream(source(), formatGeocodeGeoJSONSeq, sink)

		await sink.waitForBackpressureListener()

		expect(sink.chunks).toHaveLength(1)
		expect(pulledSecond).toBe(false)

		sink.drain()

		const emitted = await streaming

		expect(emitted).toBe(2)
		expect(pulledSecond).toBe(true)
		expect(sink.chunks).toHaveLength(2)
	})

	test("rejects when the writable emits an error while awaiting drain", async () => {
		const sink = new FakeWritable()
		sink.pauseOnNextWrite()

		async function* source(): AsyncGenerator<GeocodeResult> {
			yield fixtureResult({ input: "First", lat: 40.7, lon: -74 })
		}

		const streaming = writeGeocodeStream(source(), formatGeocodeGeoJSONSeq, sink)

		await sink.waitForBackpressureListener()

		sink.fail(new Error("broken pipe"))

		await expect(streaming).rejects.toThrow("broken pipe")
	})
})
