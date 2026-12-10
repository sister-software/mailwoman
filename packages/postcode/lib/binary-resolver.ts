// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { postcodeCompactKey, isCompactablePostcodeCountry } from "@mailwoman/codex/labels/postcode/compact"
import type { PostcodePlace } from "@mailwoman/core/resolver"

/**
 * One postcode in a PCB1 binary with every place recorded for it.
 */
export interface PostcodeBinaryGroup {
	readonly postcode: string
	readonly places: readonly PostcodePlace[]
}

const MAGIC = 0x31_42_43_50

const REC_TAIL = 5

/**
 * Maximum byte length of a PCB1 header: magic (4), count (4), countryCount (1),
 * up to 255 two-letter country codes (510), and keyWidth (1).
 */
export const PCB1_MAX_HEADER_BYTES = 10 + 255 * 2

/**
 * Parsed metadata from a PCB1 header.
 */
export interface PCB1Header {
	readonly count: number
	readonly countries: readonly string[]
	readonly keyWidth: number
	readonly recordSize: number
	readonly recordBase: number
}

/**
 * Parses the fixed header and country table from the opening bytes of a PCB1 binary.
 *
 * @throws When the buffer is truncated or doesn't begin with the `PCB1` magic.
 */
export function parsePCB1Header(bytes: Uint8Array): PCB1Header {
	if (bytes.byteLength < 10) throw new Error("postcode binary: buffer too small for header")
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

	if (view.getUint32(0, true) !== MAGIC) throw new Error("postcode binary: bad magic")
	const count = view.getUint32(4, true)
	let o = 8
	const countryCount = bytes[o++]!
	const headerEnd = o + countryCount * 2 + 1

	if (bytes.byteLength < headerEnd) {
		throw new Error(`postcode binary: header needs ${headerEnd} bytes, got ${bytes.byteLength}`)
	}

	const countries: string[] = []

	for (let i = 0; i < countryCount; i++) {
		countries.push(String.fromCharCode(bytes[o]!, bytes[o + 1]!))
		o += 2
	}

	const keyWidth = bytes[o++]!

	return { count, countries, keyWidth, recordSize: keyWidth + REC_TAIL, recordBase: o }
}

/**
 * Compares the fixed-width 7-bit ASCII key stored at `buf[offset..offset + keyWidth)`
 * against `postcode` in unsigned byte order (zero padding sorts before any character).
 */
export function comparePCB1Key(buf: Uint8Array, offset: number, keyWidth: number, postcode: string): number {
	for (let j = 0; j < keyWidth; j++) {
		const recordByte = buf[offset + j]!
		const queryByte = j < postcode.length ? postcode.charCodeAt(j) & 0x7f : 0

		if (recordByte !== queryByte) return recordByte - queryByte
	}

	return 0
}

/**
 * Decodes the country and quantized centroid of the PCB1 record starting at `recordOffset`.
 */
export function decodePCB1Place(
	buf: Uint8Array,
	view: DataView,
	recordOffset: number,
	keyWidth: number,
	countries: readonly string[]
): PostcodePlace {
	const tail = recordOffset + keyWidth

	return {
		country: countries[buf[tail]!]!,
		lat: dequantizeCoordinate(view.getInt16(tail + 1, true), LAT_Q),
		lon: dequantizeCoordinate(view.getInt16(tail + 3, true), LON_Q),
	}
}

/**
 * Sets the latitude scale of the i16 coordinate grid (about 300 m resolution),
 * shared with the prefix index so both formats decode identically.
 */
export const LAT_Q = 32_767 / 90

/**
 * Sets the longitude scale of the i16 coordinate grid, the counterpart of {@link LAT_Q}.
 */
export const LON_Q = 32_767 / 180

/**
 * Quantizes a coordinate onto the i16 grid, clamping it so an out-of-range input cannot overflow the record.
 */
export function quantizeCoordinate(value: number, scale: number): number {
	return Math.max(-32_767, Math.min(32_767, Math.round(value * scale)))
}

/**
 * Decode a quantized i16 back to degrees.
 */
export function dequantizeCoordinate(quantized: number, scale: number): number {
	return quantized / scale
}

/**
 * Describes one postcode record passed to {@link serializePostcodeBinary},
 * with a two-letter country code and a representative point.
 */
export interface PostcodeBinaryEntry {
	postcode: string
	country: string
	lat: number
	lon: number
}

/**
 * Truncates a Great Britain unit postcode (`SW1A 1AA` or `SW1A1AA`) to its unspaced
 * outward-plus-sector key (`SW1A1`), or returns `null` when the input isn't a GB unit postcode.
 *
 * @deprecated Prefer `postcodeCompactKey(postcode, "GB")` from `@mailwoman/codex/labels/postcode/compact`.
 * @public
 */
export function gbSectorKey(postcode: string): string | null {
	return postcodeCompactKey(postcode, "GB")?.key ?? null
}

/**
 * Options for {@link aggregateCompactPostcodeEntries} and {@link aggregateGBSectorEntries}.
 */
export interface AggregateCompactPostcodeOptions {
	/**
	 * Whether to retain non-unit entries of compactable countries
	 * (such as GB outward districts like `SW1A`) alongside the aggregated compact entries.
	 *
	 * @defaultValue `true`
	 */
	includeCoarser?: boolean
	/**
	 * Alias of {@link includeCoarser} retained for existing callers.
	 *
	 * @defaultValue `true`
	 */
	includeOutward?: boolean
}

/**
 * Aggregates unit-grade postcodes across any country in `@mailwoman/codex/labels/postcode/compact`
 * (`GB`, `NL`, `CA`, `IE`, `SG`) into compact prefix entries
 * (`SW1A1`, `1012`, `M5V`, `D02`, `21`) with mean non-zero centroids.
 *
 * Entries for non-compactable countries pass through unchanged.
 * Non-unit entries of compactable countries pass through when `includeCoarser` is true
 * (the default) unless already covered by an aggregated compact key for that country.
 *
 * @public
 */
export function aggregateCompactPostcodeEntries(
	entries: Iterable<PostcodeBinaryEntry>,
	options: AggregateCompactPostcodeOptions = {}
): PostcodeBinaryEntry[] {
	const includeCoarser = options.includeCoarser ?? options.includeOutward ?? true

	const buckets = new Map<
		string,
		{ country: string; postcode: string; latSum: number; lonSum: number; count: number }
	>()

	const passthrough: PostcodeBinaryEntry[] = []

	for (const entry of entries) {
		const country = entry.country.trim().toUpperCase()

		if (isCompactablePostcodeCountry(country)) {
			const match = postcodeCompactKey(entry.postcode, country)

			if (match !== null) {
				const bucketKey = `${country}:${match.key}`
				let acc = buckets.get(bucketKey)

				if (!acc) {
					acc = { country, postcode: match.key, latSum: 0, lonSum: 0, count: 0 }
					buckets.set(bucketKey, acc)
				}

				if (entry.lat !== 0 || entry.lon !== 0) {
					acc.latSum += entry.lat
					acc.lonSum += entry.lon

					acc.count++
				}

				continue
			}

			if (!includeCoarser) continue
		}

		passthrough.push(entry)
	}

	const result: PostcodeBinaryEntry[] = []

	for (const acc of buckets.values()) {
		result.push({
			postcode: acc.postcode,
			country: acc.country,
			lat: acc.count > 0 ? acc.latSum / acc.count : 0,
			lon: acc.count > 0 ? acc.lonSum / acc.count : 0,
		})
	}

	for (const entry of passthrough) {
		const country = entry.country.trim().toUpperCase()

		if (buckets.has(`${country}:${entry.postcode}`)) continue
		result.push(entry)
	}

	return result
}

/**
 * Aggregates Great Britain unit postcodes (`SW1A1AA`) into sector-level entries
 * (`SW1A1`) via {@link aggregateCompactPostcodeEntries}.
 *
 * @public
 */
export function aggregateGBSectorEntries(
	entries: Iterable<PostcodeBinaryEntry>,
	options: AggregateCompactPostcodeOptions = {}
): PostcodeBinaryEntry[] {
	return aggregateCompactPostcodeEntries(entries, options)
}

function encodeKey(s: string, width: number, out: Uint8Array, offset: number): void {
	for (let i = 0; i < width; i++) {
		out[offset + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0
	}
}

/**
 * Serializes postcode entries into the PCB1 binary read by {@link PostcodeBinaryLookup},
 * sorted by postcode and then country so matching postcodes are adjacent.
 */
export function serializePostcodeBinary(entries: readonly PostcodeBinaryEntry[]): Uint8Array {
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
	const sorted = [...entries].sort((a, b) =>
		a.postcode < b.postcode
			? -1
			: a.postcode > b.postcode
				? 1
				: a.country < b.country
					? -1
					: a.country > b.country
						? 1
						: 0
	)

	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
	const countries = [...new Set(sorted.map((e) => e.country))].sort()
	const countryIdx = new Map(countries.map((c, i) => [c, i]))
	let keyWidth = 1

	for (const entry of sorted) {
		keyWidth = Math.max(keyWidth, entry.postcode.length)
	}

	const recSize = keyWidth + REC_TAIL

	const headerSize = 4 + 4 + 1 + countries.length * 2 + 1
	const buf = new Uint8Array(headerSize + sorted.length * recSize)
	const view = new DataView(buf.buffer)

	let o = 0
	view.setUint32(o, MAGIC, true)
	o += 4
	view.setUint32(o, sorted.length, true)
	o += 4
	buf[o++] = countries.length

	for (const c of countries) {
		buf[o++] = c.charCodeAt(0) & 0x7f
		buf[o++] = c.charCodeAt(1) & 0x7f
	}

	buf[o++] = keyWidth

	for (const e of sorted) {
		encodeKey(e.postcode, keyWidth, buf, o)
		o += keyWidth
		buf[o++] = countryIdx.get(e.country)!
		view.setInt16(o, quantizeCoordinate(e.lat, LAT_Q), true)
		o += 2
		view.setInt16(o, quantizeCoordinate(e.lon, LON_Q), true)
		o += 2
	}

	return buf
}

/**
 * Looks up postcodes by binary search over a sorted PCB1 binary in place.
 *
 * Allocates zero auxiliary index tables and shares the `lookup()` interface of `WOFPostcodeLookup`.
 */
export class PostcodeBinaryLookup {
	readonly #buf: Uint8Array
	readonly #view: DataView
	readonly #count: number
	readonly #countries: readonly string[]
	readonly #keyWidth: number
	readonly #recSize: number
	readonly #recBase: number

	constructor(bytes: Uint8Array) {
		const header = parsePCB1Header(bytes)
		this.#buf = bytes
		this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		this.#count = header.count
		this.#countries = header.countries
		this.#keyWidth = header.keyWidth
		this.#recSize = header.recordSize
		this.#recBase = header.recordBase
	}

	/**
	 * Total number of records stored in the binary.
	 */
	get count(): number {
		return this.#count
	}

	/**
	 * Fixed byte width of each stored postcode key.
	 */
	get keyWidth(): number {
		return this.#keyWidth
	}

	/**
	 * Country codes listed in the binary header.
	 */
	get countries(): readonly string[] {
		return this.#countries
	}

	#sameRecordKeys(a: number, b: number): boolean {
		const x = this.#recBase + a * this.#recSize
		const y = this.#recBase + b * this.#recSize

		for (let j = 0; j < this.#keyWidth; j++) {
			if (this.#buf[x + j] !== this.#buf[y + j]) return false
		}

		return true
	}

	lookup(postcode: string): PostcodePlace[] {
		if (postcode.length > this.#keyWidth || this.#count === 0) return []

		// Lower-bound binary search locates the first record whose key is >= postcode.
		let lo = 0
		let hi = this.#count

		while (lo < hi) {
			const mid = (lo + hi) >>> 1
			const cmp = comparePCB1Key(this.#buf, this.#recBase + mid * this.#recSize, this.#keyWidth, postcode)

			if (cmp < 0) {
				lo = mid + 1
			} else {
				hi = mid
			}
		}

		if (
			lo >= this.#count ||
			comparePCB1Key(this.#buf, this.#recBase + lo * this.#recSize, this.#keyWidth, postcode) !== 0
		) {
			return []
		}

		const out: PostcodePlace[] = []

		for (let i = lo; i < this.#count && (i === lo || this.#sameRecordKeys(lo, i)); i++) {
			out.push(
				decodePCB1Place(this.#buf, this.#view, this.#recBase + i * this.#recSize, this.#keyWidth, this.#countries)
			)
		}

		return out
	}

	/**
	 * Yields every postcode in key order with the places recorded for it, one group per postcode.
	 */
	*groups(): Generator<PostcodeBinaryGroup> {
		let i = 0

		while (i < this.#count) {
			const keyBase = this.#recBase + i * this.#recSize
			let postcode = ""

			for (let j = 0; j < this.#keyWidth; j++) {
				const c = this.#buf[keyBase + j]!

				if (c === 0) break
				postcode += String.fromCharCode(c)
			}

			const places: PostcodePlace[] = []
			let k = i

			for (; k < this.#count; k++) {
				const base = this.#recBase + k * this.#recSize
				let same = true

				for (let j = 0; j < this.#keyWidth; j++) {
					if (this.#buf[base + j] !== this.#buf[keyBase + j]) {
						same = false

						break
					}
				}

				if (!same) break
				places.push(decodePCB1Place(this.#buf, this.#view, base, this.#keyWidth, this.#countries))
			}

			yield { postcode, places }

			i = k
		}
	}
}
