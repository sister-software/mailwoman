// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Binary `DMSB1` dark-matter sidecar codec, FNV-1a key hash, within-country morphology
 * quantile normalizer, and columnar buffer for multi-million-row builds.
 *
 * The `DMSB1` binary layout matches `trainer-loop/src/dark_matter_sidecar.rs` bit for bit.
 */

/**
 * 8-byte little-endian magic header for `DMSB1` dark-matter sidecars.
 */
export const DMSB1_MAGIC = Uint8Array.from([0x44, 0x4d, 0x53, 0x42, 0x31, 0x00, 0x00, 0x00])

/**
 * Schema version written in bytes `8..12` of the `DMSB1` header.
 */
export const DMSB1_VERSION = 1

/**
 * Number of orthogonal within-country physical-morphology channels stored per record.
 */
export const K_MORPH = 8

/**
 * Fixed header length in bytes.
 */
export const DMSB1_HEADER_BYTES = 32

/**
 * Fixed record length in bytes: `8 (key) + 4 (lat) + 4 (lon) + 8 * 2 (i16 morph)`.
 */
export const DMSB1_RECORD_BYTES = 16 + K_MORPH * 2

/**
 * Quantization scale mapping `[0.0, 1.0]` morphology channels into `[0, 10000]`.
 */
export const MORPH_SCALE = 10_000

/**
 * Sentinel `i16` value marking an unobserved morphology channel.
 */
export const MORPH_MISSING_I16 = -1

/**
 * Ordered names of the 8 physical-morphology channels (strictly orthogonal to `outcome_head`).
 *
 * @public
 */
export const MORPH_CHANNEL_NAMES = [
	"settlement_density_q",
	"built_up_q",
	"urban_core_p",
	"suburban_p",
	"rural_p",
	"uninhabited_p",
	"local_addr_density_q",
	"log_pop_q",
] as const

const GHSL_SMOD_URBAN_CENTER = 30
const GHSL_SMOD_SUBURBAN_MIN = 21
const GHSL_SMOD_RURAL_MIN = 11

const FNV1A_64_OFFSET_BASIS = 0xcb_f2_9c_e4_84_22_23_25n
const FNV1A_64_PRIME = 0x1_00_00_00_01_b3n
const UTF8_ENCODER = new TextEncoder()

/**
 * One decoded `DMSB1` dark-matter sidecar record.
 */
export interface DarkMatterSidecarRecord {
	readonly key: bigint
	readonly lat: number
	readonly lon: number
	readonly morph: readonly [number, number, number, number, number, number, number, number]
}

/**
 * Parsed header metadata from a `DMSB1` buffer.
 */
export interface DMSB1Header {
	readonly version: number
	readonly morphDim: number
	readonly recordCount: number
}

/**
 * Raw unnormalized physical signals gathered for one `(source, canonicalID)` entity
 * before quantile normalization.
 */
export interface RawEntityPhysicalSignals {
	readonly source: string
	readonly canonicalID: string
	readonly country: string
	readonly lat: number
	readonly lon: number
	readonly smodClass?: number | null
	readonly builtRatio?: number | null
	readonly population?: number | null
	readonly localAddrDensity?: number | null
}

/**
 * Deterministic 64-bit FNV-1a hash of `source + "\0" + canonicalID` matching Rust `hash_source_key`.
 */
export function hashSourceKey(source: string, canonicalID: string): bigint {
	let h = FNV1A_64_OFFSET_BASIS

	for (const b of UTF8_ENCODER.encode(source)) {
		h = BigInt.asUintN(64, (h ^ BigInt(b)) * FNV1A_64_PRIME)
	}

	h = BigInt.asUintN(64, (h ^ 0n) * FNV1A_64_PRIME)

	for (const b of UTF8_ENCODER.encode(canonicalID)) {
		h = BigInt.asUintN(64, (h ^ BigInt(b)) * FNV1A_64_PRIME)
	}

	return h
}

/**
 * Quantizes one `[0.0, 1.0]` morphology channel to `[0, 10000]`, or `-1` when unobserved.
 */
export function quantizeMorphChannel(value: number | null | undefined): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return MORPH_MISSING_I16
	}

	return Math.round(Math.min(1, Math.max(0, value)) * MORPH_SCALE)
}

/**
 * Dequantizes one stored `i16` morphology slot back into `[0.0, 1.0]`, returning `NaN` when missing.
 */
export function dequantizeMorphChannel(raw: number): number {
	return raw < 0 ? Number.NaN : Math.min(1, Math.max(0, raw / MORPH_SCALE))
}

/**
 * Encodes `records` sorted ascending by unsigned 64-bit `key` (deduplicated by `key`) into `DMSB1` bytes.
 *
 * @public
 */
export function encodeDMSB1(records: readonly DarkMatterSidecarRecord[]): Uint8Array {
	const sorted = [...records].toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
	const deduped: DarkMatterSidecarRecord[] = []

	for (const rec of sorted) {
		const prev = deduped.at(-1)

		if (prev != null && prev.key === rec.key) continue

		deduped.push(rec)
	}

	const out = new Uint8Array(DMSB1_HEADER_BYTES + deduped.length * DMSB1_RECORD_BYTES)
	const view = new DataView(out.buffer, out.byteOffset, out.byteLength)

	out.set(DMSB1_MAGIC, 0)
	view.setUint32(8, DMSB1_VERSION, true)
	view.setUint32(12, K_MORPH, true)
	view.setBigUint64(16, BigInt(deduped.length), true)

	let offset = DMSB1_HEADER_BYTES

	for (const rec of deduped) {
		view.setBigUint64(offset, rec.key, true)
		view.setFloat32(offset + 8, rec.lat, true)
		view.setFloat32(offset + 12, rec.lon, true)

		for (let i = 0; i < K_MORPH; i++) {
			view.setInt16(offset + 16 + i * 2, quantizeMorphChannel(rec.morph[i]), true)
		}

		offset += DMSB1_RECORD_BYTES
	}

	return out
}

/**
 * Parses and validates the 32-byte `DMSB1` header and overall buffer byte length.
 */
export function decodeDMSB1Header(bytes: Uint8Array): DMSB1Header {
	if (bytes.byteLength < DMSB1_HEADER_BYTES) {
		throw new Error(`DMSB1 buffer truncated (${bytes.byteLength} bytes < ${DMSB1_HEADER_BYTES})`)
	}

	for (let i = 0; i < DMSB1_MAGIC.length; i++) {
		if (bytes[i] !== DMSB1_MAGIC[i]) {
			throw new Error("invalid DMSB1 magic header")
		}
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const version = view.getUint32(8, true)

	if (version !== DMSB1_VERSION) {
		throw new Error(`unsupported DMSB1 version ${version} (expected ${DMSB1_VERSION})`)
	}

	const morphDim = view.getUint32(12, true)

	if (morphDim !== K_MORPH) {
		throw new Error(`unsupported DMSB1 morph_dim ${morphDim} (expected ${K_MORPH})`)
	}

	const recordCount = Number(view.getBigUint64(16, true))
	const expectedBytes = DMSB1_HEADER_BYTES + recordCount * DMSB1_RECORD_BYTES

	if (bytes.byteLength !== expectedBytes) {
		throw new Error(
			`DMSB1 byte length mismatch: got ${bytes.byteLength} bytes, header declares ${recordCount} records (${expectedBytes} bytes)`
		)
	}

	return { version, morphDim, recordCount }
}

/**
 * Performs an $O(\log N)$ binary search for `(source, canonicalID)` over an encoded `DMSB1` buffer.
 *
 * @public
 */
export function lookupDMSB1(bytes: Uint8Array, source: string, canonicalID: string): DarkMatterSidecarRecord | null {
	const header = decodeDMSB1Header(bytes)
	const targetKey = hashSourceKey(source, canonicalID)
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let lo = 0
	let hi = header.recordCount

	while (lo < hi) {
		const mid = lo + Math.floor((hi - lo) / 2)
		const offset = DMSB1_HEADER_BYTES + mid * DMSB1_RECORD_BYTES
		const key = view.getBigUint64(offset, true)

		if (key < targetKey) {
			lo = mid + 1
		} else if (key > targetKey) {
			hi = mid
		} else {
			return {
				key,
				lat: view.getFloat32(offset + 8, true),
				lon: view.getFloat32(offset + 12, true),
				morph: [
					dequantizeMorphChannel(view.getInt16(offset + 16, true)),
					dequantizeMorphChannel(view.getInt16(offset + 18, true)),
					dequantizeMorphChannel(view.getInt16(offset + 20, true)),
					dequantizeMorphChannel(view.getInt16(offset + 22, true)),
					dequantizeMorphChannel(view.getInt16(offset + 24, true)),
					dequantizeMorphChannel(view.getInt16(offset + 26, true)),
					dequantizeMorphChannel(view.getInt16(offset + 28, true)),
					dequantizeMorphChannel(view.getInt16(offset + 30, true)),
				],
			}
		}
	}

	return null
}

function smodClassToRegimeScores(smodClass: number | null | undefined): {
	readonly urbanCore: number
	readonly suburban: number
	readonly rural: number
	readonly uninhabited: number
} {
	if (typeof smodClass !== "number" || !Number.isFinite(smodClass)) {
		return { urbanCore: Number.NaN, suburban: Number.NaN, rural: Number.NaN, uninhabited: Number.NaN }
	}

	if (smodClass >= GHSL_SMOD_URBAN_CENTER) {
		return { urbanCore: 1, suburban: 0, rural: 0, uninhabited: 0 }
	}

	if (smodClass >= GHSL_SMOD_SUBURBAN_MIN) {
		const denseFrac = Math.min(1, Math.max(0, (smodClass - GHSL_SMOD_SUBURBAN_MIN) / 3))

		return { urbanCore: denseFrac * 0.35, suburban: 1 - denseFrac * 0.35, rural: 0, uninhabited: 0 }
	}

	if (smodClass >= GHSL_SMOD_RURAL_MIN) {
		return { urbanCore: 0, suburban: 0, rural: 1, uninhabited: 0 }
	}

	return { urbanCore: 0, suburban: 0, rural: 0, uninhabited: 1 }
}

function withinCountryQuantileRanks(
	entries: ReadonlyArray<{ readonly index: number; readonly value: number | null | undefined }>
): Map<number, number> {
	const valid = entries.filter(
		(entry): entry is { readonly index: number; readonly value: number } =>
			typeof entry.value === "number" && Number.isFinite(entry.value)
	)

	const out = new Map<number, number>()

	if (!valid.length) return out

	if (valid.length === 1) {
		out.set(valid[0]!.index, 0.5)

		return out
	}

	valid.sort((a, b) => a.value - b.value)
	const denom = valid.length - 1
	let i = 0

	while (i < valid.length) {
		let j = i + 1

		while (j < valid.length && valid[j]!.value === valid[i]!.value) {
			j++
		}

		const midRank = (i + (j - 1)) / 2 / denom

		for (let k = i; k < j; k++) {
			out.set(valid[k]!.index, midRank)
		}

		i = j
	}

	return out
}

/**
 * Converts raw per-entity georeferenced signals into `DMSB1` records with
 * within-country quantile morphology.
 *
 * Unobserved signals remain `NaN` (encoded as `-1` in `DMSB1`) instead of being fabricated as zero.
 *
 * @public
 */
export function computeWithinCountryMorphology(
	entities: readonly RawEntityPhysicalSignals[]
): DarkMatterSidecarRecord[] {
	const byCountry = new Map<string, number[]>()
	const cellCounts = new Map<string, number>()

	for (let i = 0; i < entities.length; i++) {
		const entity = entities[i]!
		const cc = (entity.country || "ZZ").toUpperCase()
		let bucket = byCountry.get(cc)

		if (!bucket) {
			bucket = []
			byCountry.set(cc, bucket)
		}

		bucket.push(i)

		if (Number.isFinite(entity.lat) && Number.isFinite(entity.lon)) {
			const cellKey = `${cc}:${Math.floor(entity.lat / 0.01)}:${Math.floor(entity.lon / 0.01)}`

			cellCounts.set(cellKey, (cellCounts.get(cellKey) ?? 0) + 1)
		}
	}

	const settlementQ = new Float64Array(entities.length).fill(Number.NaN)
	const builtQ = new Float64Array(entities.length).fill(Number.NaN)
	const addrDensityQ = new Float64Array(entities.length).fill(Number.NaN)
	const logPopQ = new Float64Array(entities.length).fill(Number.NaN)

	const assignRanks = (target: Float64Array, ranks: ReadonlyMap<number, number>) => {
		for (const [idx, val] of ranks) {
			target[idx] = val
		}
	}

	for (const [cc, indices] of byCountry.entries()) {
		assignRanks(
			settlementQ,
			withinCountryQuantileRanks(indices.map((index) => ({ index, value: entities[index]!.smodClass })))
		)

		assignRanks(
			builtQ,
			withinCountryQuantileRanks(indices.map((index) => ({ index, value: entities[index]!.builtRatio })))
		)

		assignRanks(
			logPopQ,
			withinCountryQuantileRanks(
				indices.map((index) => {
					const pop = entities[index]!.population

					return {
						index,
						value: typeof pop === "number" && Number.isFinite(pop) && pop >= 0 ? Math.log1p(pop) : null,
					}
				})
			)
		)

		assignRanks(
			addrDensityQ,
			withinCountryQuantileRanks(
				indices.map((index) => {
					const entity = entities[index]!

					if (typeof entity.localAddrDensity === "number" && Number.isFinite(entity.localAddrDensity)) {
						return { index, value: Math.log1p(Math.max(0, entity.localAddrDensity)) }
					}

					if (Number.isFinite(entity.lat) && Number.isFinite(entity.lon)) {
						return {
							index,
							value: Math.log1p(
								cellCounts.get(`${cc}:${Math.floor(entity.lat / 0.01)}:${Math.floor(entity.lon / 0.01)}`) ?? 1
							),
						}
					}

					return { index, value: null }
				})
			)
		)
	}

	return entities.map((entity, index) => {
		const r = smodClassToRegimeScores(entity.smodClass)

		return {
			key: hashSourceKey(entity.source, entity.canonicalID),
			lat: entity.lat,
			lon: entity.lon,
			morph: [
				settlementQ[index]!,
				builtQ[index]!,
				r.urbanCore,
				r.suburban,
				r.rural,
				r.uninhabited,
				addrDensityQ[index]!,
				logPopQ[index]!,
			],
		}
	})
}

const DMSB1_STREAM_CHUNK_RECORDS = 500_000
const CELL_KEY_LAT_OFFSET = 9001
const CELL_KEY_LON_OFFSET = 18_001
const CELL_KEY_LON_STRIDE = 36_003

function assignWithinCountryQuantileRanks(
	validCount: number,
	scratchIdx: Uint32Array,
	scratchVals: Float32Array,
	scratchPos: Uint32Array,
	target: Float32Array
): void {
	if (validCount === 0) return

	if (validCount === 1) {
		target[scratchIdx[0]!] = 0.5

		return
	}

	const order = scratchPos.subarray(0, validCount)

	for (let i = 0; i < validCount; i++) {
		order[i] = i
	}

	order.sort((a, b) => scratchVals[a]! - scratchVals[b]!)

	const denom = validCount - 1
	let i = 0

	while (i < validCount) {
		const val = scratchVals[order[i]!]!
		let j = i + 1

		while (j < validCount && scratchVals[order[j]!] === val) {
			j++
		}

		const midRank = (i + (j - 1)) / 2 / denom

		for (let k = i; k < j; k++) {
			target[scratchIdx[order[k]!]!] = midRank
		}

		i = j
	}
}

interface PreparedDMSB1Layout {
	readonly order: Uint32Array
	readonly dedupedCount: number
	readonly settlementQ: Float32Array
	readonly builtQ: Float32Array
	readonly addrDensityQ: Float32Array
	readonly logPopQ: Float32Array
}

/**
 * Columnar typed-array buffer holding raw per-entity dark-matter signals at 28 bytes
 * per entity so multi-million-row builds stay within bounded host RAM.
 */
export class CompactSignalBuffer {
	#capacity = 4096
	#length = 0
	#keys = new BigUint64Array(this.#capacity)
	#countryIndices = new Uint16Array(this.#capacity)
	#lats = new Float32Array(this.#capacity)
	#lons = new Float32Array(this.#capacity)
	#smodClasses = new Int16Array(this.#capacity)
	#builtRatios = new Float32Array(this.#capacity)
	#populations = new Float32Array(this.#capacity)
	readonly #countryToIndex = new Map<string, number>()
	readonly #indexToCountry: string[] = []

	#grow(): void {
		const nextCap = this.#capacity * 2
		const keys = new BigUint64Array(nextCap)
		const countryIndices = new Uint16Array(nextCap)
		const lats = new Float32Array(nextCap)
		const lons = new Float32Array(nextCap)
		const smodClasses = new Int16Array(nextCap)
		const builtRatios = new Float32Array(nextCap)
		const populations = new Float32Array(nextCap)

		keys.set(this.#keys)
		countryIndices.set(this.#countryIndices)
		lats.set(this.#lats)
		lons.set(this.#lons)
		smodClasses.set(this.#smodClasses)
		builtRatios.set(this.#builtRatios)
		populations.set(this.#populations)

		this.#keys = keys
		this.#countryIndices = countryIndices
		this.#lats = lats
		this.#lons = lons
		this.#smodClasses = smodClasses
		this.#builtRatios = builtRatios
		this.#populations = populations
		this.#capacity = nextCap
	}

	push(
		source: string,
		canonicalID: string,
		country: string,
		lat: number,
		lon: number,
		smodClass: number | null,
		builtRatio: number | null,
		population: number | null
	): void {
		if (this.#length >= this.#capacity) {
			this.#grow()
		}

		const upperCountry = (country || "ZZ").toUpperCase()
		let countryIdx = this.#countryToIndex.get(upperCountry)

		if (countryIdx == null) {
			countryIdx = this.#indexToCountry.length
			this.#countryToIndex.set(upperCountry, countryIdx)
			this.#indexToCountry.push(upperCountry)
		}

		const i = this.#length++

		this.#keys[i] = hashSourceKey(source, canonicalID)
		this.#countryIndices[i] = countryIdx
		this.#lats[i] = lat
		this.#lons[i] = lon
		this.#smodClasses[i] = smodClass != null && Number.isFinite(smodClass) ? Math.trunc(smodClass) : -1
		this.#builtRatios[i] = builtRatio != null && Number.isFinite(builtRatio) ? builtRatio : Number.NaN

		this.#populations[i] =
			population != null && Number.isFinite(population) && population >= 0 ? population : Number.NaN
	}

	#prepareLayout(): PreparedDMSB1Layout {
		const n = this.#length
		const numCountries = this.#indexToCountry.length
		const countryCounts = new Uint32Array(numCountries)

		for (let i = 0; i < n; i++) {
			const cIdx = this.#countryIndices[i]!

			countryCounts[cIdx] = countryCounts[cIdx]! + 1
		}

		const countryOffsets = new Uint32Array(numCountries + 1)
		let maxCountryCount = 0

		for (let c = 0; c < numCountries; c++) {
			const count = countryCounts[c]!

			if (count > maxCountryCount) {
				maxCountryCount = count
			}

			countryOffsets[c + 1] = countryOffsets[c]! + count
		}

		const countryOrder = new Uint32Array(n)
		const writeCursor = new Uint32Array(countryOffsets.subarray(0, numCountries))

		for (let i = 0; i < n; i++) {
			const cIdx = this.#countryIndices[i]!
			const pos = writeCursor[cIdx]!

			countryOrder[pos] = i
			writeCursor[cIdx] = pos + 1
		}

		const settlementQ = new Float32Array(n).fill(Number.NaN)
		const builtQ = new Float32Array(n).fill(Number.NaN)
		const addrDensityQ = new Float32Array(n).fill(Number.NaN)
		const logPopQ = new Float32Array(n).fill(Number.NaN)

		const scratchIdx = new Uint32Array(maxCountryCount)
		const scratchVals = new Float32Array(maxCountryCount)
		const scratchPos = new Uint32Array(maxCountryCount)

		for (let c = 0; c < numCountries; c++) {
			const start = countryOffsets[c]!
			const end = countryOffsets[c + 1]!

			if (start === end) continue

			let m = 0

			for (let p = start; p < end; p++) {
				const idx = countryOrder[p]!
				const smod = this.#smodClasses[idx]!

				if (smod >= 0) {
					scratchIdx[m] = idx
					scratchVals[m++] = smod
				}
			}

			assignWithinCountryQuantileRanks(m, scratchIdx, scratchVals, scratchPos, settlementQ)

			m = 0

			for (let p = start; p < end; p++) {
				const idx = countryOrder[p]!
				const built = this.#builtRatios[idx]!

				if (Number.isFinite(built)) {
					scratchIdx[m] = idx
					scratchVals[m++] = built
				}
			}

			assignWithinCountryQuantileRanks(m, scratchIdx, scratchVals, scratchPos, builtQ)

			m = 0

			for (let p = start; p < end; p++) {
				const idx = countryOrder[p]!
				const pop = this.#populations[idx]!

				if (Number.isFinite(pop) && pop >= 0) {
					scratchIdx[m] = idx
					scratchVals[m++] = Math.log1p(pop)
				}
			}

			assignWithinCountryQuantileRanks(m, scratchIdx, scratchVals, scratchPos, logPopQ)

			const cellCounts = new Map<number, number>()

			for (let p = start; p < end; p++) {
				const idx = countryOrder[p]!
				const lat = this.#lats[idx]!
				const lon = this.#lons[idx]!

				if (Number.isFinite(lat) && Number.isFinite(lon)) {
					const key =
						(Math.floor(lat / 0.01) + CELL_KEY_LAT_OFFSET) * CELL_KEY_LON_STRIDE +
						(Math.floor(lon / 0.01) + CELL_KEY_LON_OFFSET)

					cellCounts.set(key, (cellCounts.get(key) ?? 0) + 1)
				}
			}

			m = 0

			for (let p = start; p < end; p++) {
				const idx = countryOrder[p]!
				const lat = this.#lats[idx]!
				const lon = this.#lons[idx]!

				if (Number.isFinite(lat) && Number.isFinite(lon)) {
					const key =
						(Math.floor(lat / 0.01) + CELL_KEY_LAT_OFFSET) * CELL_KEY_LON_STRIDE +
						(Math.floor(lon / 0.01) + CELL_KEY_LON_OFFSET)

					scratchIdx[m] = idx
					scratchVals[m++] = Math.log1p(cellCounts.get(key) ?? 1)
				}
			}

			assignWithinCountryQuantileRanks(m, scratchIdx, scratchVals, scratchPos, addrDensityQ)
		}

		const order = countryOrder

		for (let i = 0; i < n; i++) {
			order[i] = i
		}

		order.sort((a, b) => {
			const ka = this.#keys[a]!
			const kb = this.#keys[b]!

			return ka < kb ? -1 : ka > kb ? 1 : 0
		})

		let dedupedCount = 0
		let prevKey: bigint | null = null

		for (let i = 0; i < n; i++) {
			const idx = order[i]!
			const key = this.#keys[idx]!

			if (prevKey != null && key === prevKey) continue

			prevKey = key
			order[dedupedCount++] = idx
		}

		return { order, dedupedCount, settlementQ, builtQ, addrDensityQ, logPopQ }
	}

	#encodeHeader(recordCount: number): Uint8Array {
		const header = new Uint8Array(DMSB1_HEADER_BYTES)
		const view = new DataView(header.buffer, header.byteOffset, header.byteLength)

		header.set(DMSB1_MAGIC, 0)
		view.setUint32(8, DMSB1_VERSION, true)
		view.setUint32(12, K_MORPH, true)
		view.setBigUint64(16, BigInt(recordCount), true)

		return header
	}

	#writeRecordRange(
		layout: PreparedDMSB1Layout,
		start: number,
		end: number,
		target: Uint8Array,
		initialOffset: number
	): void {
		const view = new DataView(target.buffer, target.byteOffset, target.byteLength)
		let offset = initialOffset

		for (let pos = start; pos < end; pos++) {
			const idx = layout.order[pos]!
			const smod = this.#smodClasses[idx]!
			const r = smodClassToRegimeScores(smod >= 0 ? smod : null)

			view.setBigUint64(offset, this.#keys[idx]!, true)
			view.setFloat32(offset + 8, this.#lats[idx]!, true)
			view.setFloat32(offset + 12, this.#lons[idx]!, true)
			view.setInt16(offset + 16, quantizeMorphChannel(layout.settlementQ[idx]!), true)
			view.setInt16(offset + 18, quantizeMorphChannel(layout.builtQ[idx]!), true)
			view.setInt16(offset + 20, quantizeMorphChannel(r.urbanCore), true)
			view.setInt16(offset + 22, quantizeMorphChannel(r.suburban), true)
			view.setInt16(offset + 24, quantizeMorphChannel(r.rural), true)
			view.setInt16(offset + 26, quantizeMorphChannel(r.uninhabited), true)
			view.setInt16(offset + 28, quantizeMorphChannel(layout.addrDensityQ[idx]!), true)
			view.setInt16(offset + 30, quantizeMorphChannel(layout.logPopQ[idx]!), true)

			offset += DMSB1_RECORD_BYTES
		}
	}

	/**
	 * Streams encoded `DMSB1` bytes through `onChunk` in bounded buffers so builds above
	 * `2 GiB` never allocate a monolithic output buffer or exceed single-write OS limits.
	 */
	async writeDMSB1Chunks(
		onChunk: (chunk: Uint8Array) => Promise<void> | void,
		chunkRecords = DMSB1_STREAM_CHUNK_RECORDS
	): Promise<{ readonly recordCount: number; readonly byteLength: number }> {
		const layout = this.#prepareLayout()
		const header = this.#encodeHeader(layout.dedupedCount)

		await onChunk(header)

		const batchSize = Math.max(1, chunkRecords)

		for (let start = 0; start < layout.dedupedCount; start += batchSize) {
			const end = Math.min(layout.dedupedCount, start + batchSize)
			const chunk = new Uint8Array((end - start) * DMSB1_RECORD_BYTES)

			this.#writeRecordRange(layout, start, end, chunk, 0)
			await onChunk(chunk)
		}

		return {
			recordCount: layout.dedupedCount,
			byteLength: DMSB1_HEADER_BYTES + layout.dedupedCount * DMSB1_RECORD_BYTES,
		}
	}

	encodeDMSB1(): Uint8Array {
		const layout = this.#prepareLayout()
		const out = new Uint8Array(DMSB1_HEADER_BYTES + layout.dedupedCount * DMSB1_RECORD_BYTES)

		out.set(this.#encodeHeader(layout.dedupedCount), 0)
		this.#writeRecordRange(layout, 0, layout.dedupedCount, out, DMSB1_HEADER_BYTES)

		return out
	}
}
