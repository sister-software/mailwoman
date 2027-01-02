// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Sanitizes MapLibre Terrarium DEM elevation buffers on tile load.
 *
 * AWS Terrarium tiles encode negative ocean bathymetry down to `-10,994 m`,
 * which pulls MapLibre's globe sphere inward inside the atmosphere ring.
 * Mid-zoom tiles also contain localized resampling ringing spikes and sinkholes such as
 * `+3,087 m` in Coldwater Lake (`10/164/363`) and `-836 m` in West Virginia (`9/140/197`).
 *
 * Sea-level clamping applies only to the terrain source so ocean hillshade stays intact.
 * Impulse despiking applies to both terrain and hillshade DEM buffers.
 */

const TERRARIUM_SEA_LEVEL_RED = 128
const TERRARIUM_OFFSET_METERS = 32_768
const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686

/**
 * Radius in DEM pixels of the 7x7 perimeter ring used to bound local terrain elevation.
 */
const DESPIKE_RING_RADIUS = 3

/**
 * Number of samples along the square perimeter at {@link DESPIKE_RING_RADIUS}.
 */
const DESPIKE_RING_LENGTH = DESPIKE_RING_RADIUS * 8

/**
 * Number of extreme ring samples ignored on each tail so a co-located ringing pixel
 * along the perimeter doesn't mask an adjacent spike.
 */
const DESPIKE_RING_TAIL_TRIM = 2

/**
 * Minimum number of 8-point compass samples supporting an elevation before
 * skipping the full 24-sample perimeter ring sort.
 *
 * With {@link DESPIKE_RING_TAIL_TRIM} set to `2`, three supporting samples guarantee the
 * third-lowest and third-highest ring values stay within the allowed overshoot.
 */
const DESPIKE_COMPASS_SUPPORT_MIN = DESPIKE_RING_TAIL_TRIM + 1

/**
 * Minimum elevation difference in meters before rewriting a Terrarium pixel.
 *
 * Exceeds Terrarium's `1/256 m` (`~0.0039 m`) blue-channel quantization step
 * while ignoring unchanged interior pixels.
 */
const TERRARIUM_WRITE_EPSILON_METERS = 0.01

/**
 * Minimum elevation overshoot in meters before a pixel is treated as a resampling defect.
 *
 * At high zooms this floor prevents modifying narrow natural cliffs, quarries, or gorges.
 */
const DESPIKE_MIN_OVERSHOOT_METERS = 250

/**
 * Maximum plausible all-around conical slope (`tan(45 deg) = 1`) from a 3-pixel
 * perimeter ring to an interior pixel.
 *
 * Measured steep peaks (Everest, Matterhorn, Denali, Mount Thor) stay at or below `0.82`.
 * Observed AWS Terrarium ringing defects range from `1.08` through `6.32`.
 */
const DESPIKE_MAX_CONICAL_SLOPE = 1

/**
 * Minimal structural view of MapLibre's internal `DEMData` tile buffer.
 */
export interface TerrariumDEMLike {
	data: Uint32Array
	dim?: number
	stride?: number
	min: number
	max: number
}

function unpackTerrariumMeters(bytes: Uint8Array, byteOffset: number): number {
	return bytes[byteOffset]! * 256 + bytes[byteOffset + 1]! + bytes[byteOffset + 2]! / 256 - TERRARIUM_OFFSET_METERS
}

function packTerrariumMeters(bytes: Uint8Array, byteOffset: number, meters: number): void {
	const shifted = Math.max(0, Math.min(65_535.996, meters + TERRARIUM_OFFSET_METERS))
	const red = Math.floor(shifted / 256)
	const remainder = shifted - red * 256
	const green = Math.floor(remainder)
	const blue = Math.min(255, Math.round((remainder - green) * 256))

	bytes[byteOffset] = red
	bytes[byteOffset + 1] = green
	bytes[byteOffset + 2] = blue
}

function tileMetersPerPixel(zoom: number, tileY: number, dim: number): number {
	const tileCount = 2 ** zoom
	const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (tileY + 0.5)) / tileCount)))

	return (EARTH_CIRCUMFERENCE_METERS * Math.cos(latRad)) / (tileCount * dim)
}

function replaceMatchingBorderPixel(
	bytes: Uint8Array,
	stride: number,
	sx: number,
	sy: number,
	prevEle: number,
	nextEle: number
): void {
	const borderOffset = (sy * stride + sx) * 4

	if (Math.abs(unpackTerrariumMeters(bytes, borderOffset) - prevEle) <= TERRARIUM_WRITE_EPSILON_METERS) {
		packTerrariumMeters(bytes, borderOffset, nextEle)
	}
}

/**
 * Updates self-padded border pixels that still hold a replaced edge spike,
 * preserving border pixels already backfilled from neighboring tiles.
 */
function updateSelfPaddedBorder(
	bytes: Uint8Array,
	stride: number,
	dim: number,
	pad: number,
	x: number,
	y: number,
	prevEle: number,
	nextEle: number
): void {
	const sy = y + pad
	const sx = x + pad

	if (x === 0) {
		for (let bx = 0; bx < pad; bx += 1) {
			replaceMatchingBorderPixel(bytes, stride, bx, sy, prevEle, nextEle)
		}
	} else if (x === dim - 1) {
		for (let bx = pad + dim; bx < stride; bx += 1) {
			replaceMatchingBorderPixel(bytes, stride, bx, sy, prevEle, nextEle)
		}
	}

	if (y === 0) {
		for (let by = 0; by < pad; by += 1) {
			replaceMatchingBorderPixel(bytes, stride, sx, by, prevEle, nextEle)
		}
	} else if (y === dim - 1) {
		for (let by = pad + dim; by < stride; by += 1) {
			replaceMatchingBorderPixel(bytes, stride, sx, by, prevEle, nextEle)
		}
	}
}

/**
 * Clamps every sub-sea-level pixel in a Terrarium `DEMData` buffer to `0 m` (`RGB 128, 0, 0`).
 *
 * Returns `true` when at least one pixel or cached extrema value was modified.
 */
export function clampTerrariumDEMToSeaLevel(dem: TerrariumDEMLike): boolean {
	const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)
	let changed = false

	for (let offset = 0; offset < bytes.length; offset += 4) {
		if (bytes[offset]! < TERRARIUM_SEA_LEVEL_RED) {
			bytes[offset] = TERRARIUM_SEA_LEVEL_RED
			bytes[offset + 1] = 0
			bytes[offset + 2] = 0
			changed = true
		}
	}

	if (dem.min < 0) {
		dem.min = 0
		changed = true
	}

	if (dem.max < 0) {
		dem.max = 0
		changed = true
	}

	return changed
}

/**
 * Clamps only the padded border ring of a Terrarium `DEMData` buffer to `0 m`.
 *
 * MapLibre backfills 1-px neighbor borders when an adjacent ocean tile loads.
 * A border-only scan keeps neighbor sanitization `O(dim)` on already-sanitized tiles.
 */
export function clampTerrariumDEMBorderToSeaLevel(dem: TerrariumDEMLike): boolean {
	const dim = dem.dim
	const stride = dem.stride

	if (typeof dim !== "number" || typeof stride !== "number" || stride <= dim || stride * stride > dem.data.length) {
		return false
	}

	const pad = Math.floor((stride - dim) / 2)

	if (pad <= 0) return false

	const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)
	let changed = false

	const clampPixel = (sx: number, sy: number): void => {
		const offset = (sy * stride + sx) * 4

		if (bytes[offset]! < TERRARIUM_SEA_LEVEL_RED) {
			bytes[offset] = TERRARIUM_SEA_LEVEL_RED
			bytes[offset + 1] = 0
			bytes[offset + 2] = 0
			changed = true
		}
	}

	for (let sy = 0; sy < pad; sy += 1) {
		for (let sx = 0; sx < stride; sx += 1) {
			clampPixel(sx, sy)
		}
	}

	for (let sy = pad + dim; sy < stride; sy += 1) {
		for (let sx = 0; sx < stride; sx += 1) {
			clampPixel(sx, sy)
		}
	}

	for (let sy = pad; sy < pad + dim; sy += 1) {
		for (let sx = 0; sx < pad; sx += 1) {
			clampPixel(sx, sy)
		}

		for (let sx = pad + dim; sx < stride; sx += 1) {
			clampPixel(sx, sy)
		}
	}

	return changed
}

let cachedGrid = new Float64Array(0)
let cachedScratch = new Float64Array(0)
const cachedRing = new Float64Array(DESPIKE_RING_LENGTH)

function ensureDespikeBuffers(cellCount: number): { grid: Float64Array; scratch: Float64Array } {
	if (cachedGrid.length < cellCount) {
		cachedGrid = new Float64Array(cellCount)
		cachedScratch = new Float64Array(cellCount)
	}

	return {
		grid: cachedGrid.subarray(0, cellCount),
		scratch: cachedScratch.subarray(0, cellCount),
	}
}

const despikedDEMBuffers = new WeakSet<ArrayBufferLike>()
const despikedSubarrayOffsets = new WeakMap<ArrayBufferLike, Set<number>>()

function hasDespikedDEMBuffer(data: Uint32Array): boolean {
	if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
		return despikedDEMBuffers.has(data.buffer)
	}

	return despikedSubarrayOffsets.get(data.buffer)?.has(data.byteOffset) ?? false
}

function markDespikedDEMBuffer(data: Uint32Array): void {
	if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
		despikedDEMBuffers.add(data.buffer)

		return
	}

	let offsets = despikedSubarrayOffsets.get(data.buffer)

	if (!offsets) {
		offsets = new Set()
		despikedSubarrayOffsets.set(data.buffer, offsets)
	}

	offsets.add(data.byteOffset)
}

/**
 * Replaces isolated resampling spikes and sinkholes in a Terrarium `DEMData` buffer
 * with the median elevation of their 7x7 perimeter ring.
 *
 * A pixel is replaced when its elevation exceeds the third-highest or falls below the
 * third-lowest perimeter sample by more than `max(250 m, 3 * pxMeters)`.
 * An exact 8-point compass pre-check skips normal pixels in constant time
 * so clean tiles complete in under half a millisecond.
 *
 * Returns `true` when at least one interior pixel was replaced.
 */
export function despikeTerrariumDEM(dem: TerrariumDEMLike, zoom: number, tileY: number): boolean {
	const dim = dem.dim
	const stride = dem.stride

	if (typeof dim !== "number" || typeof stride !== "number" || dim <= DESPIKE_RING_RADIUS * 2 || stride < dim) {
		return false
	}

	if (hasDespikedDEMBuffer(dem.data)) {
		return false
	}

	markDespikedDEMBuffer(dem.data)

	const pad = Math.floor((stride - dim) / 2)

	if (stride * stride > dem.data.length) return false

	const threshold = Math.max(
		DESPIKE_MIN_OVERSHOOT_METERS,
		DESPIKE_RING_RADIUS * tileMetersPerPixel(zoom, tileY, dim) * DESPIKE_MAX_CONICAL_SLOPE
	)

	if (Number.isFinite(dem.min) && Number.isFinite(dem.max) && dem.max - dem.min <= threshold) {
		return false
	}

	const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)

	// Decode interior elevations once into reusable scratch buffers for neighbor checks.
	const { grid, scratch } = ensureDespikeBuffers(dim * dim)

	for (let y = 0; y < dim; y += 1) {
		const srcRow = (y + pad) * stride + pad
		const dstRow = y * dim

		for (let x = 0; x < dim; x += 1) {
			grid[dstRow + x] = unpackTerrariumMeters(bytes, (srcRow + x) * 4)
		}
	}

	const ring = cachedRing
	let anyChanged = false

	// Two passes heal primary spikes first, then secondary ringing neighbors whose
	// rings previously included those primary spikes.
	for (let pass = 0; pass < 2; pass += 1) {
		const src = pass === 0 ? grid : scratch
		const dst = pass === 0 ? scratch : grid
		let passChanged = false

		for (let y = 0; y < dim; y += 1) {
			const rowOffset = y * dim
			const yTop = y >= DESPIKE_RING_RADIUS ? y - DESPIKE_RING_RADIUS : 0
			const yBot = y + DESPIKE_RING_RADIUS < dim ? y + DESPIKE_RING_RADIUS : dim - 1
			const topRow = yTop * dim
			const botRow = yBot * dim

			for (let x = 0; x < dim; x += 1) {
				const idx = rowOffset + x
				const ele = src[idx]!
				const xLeft = x >= DESPIKE_RING_RADIUS ? x - DESPIKE_RING_RADIUS : 0
				const xRight = x + DESPIKE_RING_RADIUS < dim ? x + DESPIKE_RING_RADIUS : dim - 1

				const loBound = ele - threshold
				const hiBound = ele + threshold
				const c0 = src[topRow + xLeft]!
				const c1 = src[topRow + x]!
				const c2 = src[topRow + xRight]!
				const c3 = src[rowOffset + xLeft]!
				const c4 = src[rowOffset + xRight]!
				const c5 = src[botRow + xLeft]!
				const c6 = src[botRow + x]!
				const c7 = src[botRow + xRight]!

				const aboveCount =
					(c0 >= loBound ? 1 : 0) +
					(c1 >= loBound ? 1 : 0) +
					(c2 >= loBound ? 1 : 0) +
					(c3 >= loBound ? 1 : 0) +
					(c4 >= loBound ? 1 : 0) +
					(c5 >= loBound ? 1 : 0) +
					(c6 >= loBound ? 1 : 0) +
					(c7 >= loBound ? 1 : 0)

				const belowCount =
					(c0 <= hiBound ? 1 : 0) +
					(c1 <= hiBound ? 1 : 0) +
					(c2 <= hiBound ? 1 : 0) +
					(c3 <= hiBound ? 1 : 0) +
					(c4 <= hiBound ? 1 : 0) +
					(c5 <= hiBound ? 1 : 0) +
					(c6 <= hiBound ? 1 : 0) +
					(c7 <= hiBound ? 1 : 0)

				if (aboveCount >= DESPIKE_COMPASS_SUPPORT_MIN && belowCount >= DESPIKE_COMPASS_SUPPORT_MIN) {
					dst[idx] = ele

					continue
				}

				let count = 0

				for (let d = -DESPIKE_RING_RADIUS; d <= DESPIKE_RING_RADIUS; d += 1) {
					const cx = Math.max(0, Math.min(dim - 1, x + d))
					ring[count++] = src[topRow + cx]!
					ring[count++] = src[botRow + cx]!
				}

				for (let d = -DESPIKE_RING_RADIUS + 1; d <= DESPIKE_RING_RADIUS - 1; d += 1) {
					const cy = Math.max(0, Math.min(dim - 1, y + d))
					ring[count++] = src[cy * dim + xLeft]!
					ring[count++] = src[cy * dim + xRight]!
				}

				ring.sort()

				const ringLow = ring[DESPIKE_RING_TAIL_TRIM]!
				const ringHigh = ring[DESPIKE_RING_LENGTH - 1 - DESPIKE_RING_TAIL_TRIM]!

				if (ele > ringHigh + threshold || ele < ringLow - threshold) {
					dst[idx] = (ring[11]! + ring[12]!) * 0.5
					passChanged = true
				} else {
					dst[idx] = ele
				}
			}
		}

		if (!passChanged) {
			break
		}

		anyChanged = true

		if (pass === 0) {
			grid.set(scratch)
		}
	}

	if (!anyChanged) return false

	let nextMin = Number.POSITIVE_INFINITY
	let nextMax = Number.NEGATIVE_INFINITY

	for (let y = 0; y < dim; y += 1) {
		const dstRow = (y + pad) * stride + pad
		const srcRow = y * dim

		for (let x = 0; x < dim; x += 1) {
			const ele = grid[srcRow + x]!

			if (ele < nextMin) {
				nextMin = ele
			}

			if (ele > nextMax) {
				nextMax = ele
			}

			const byteOffset = (dstRow + x) * 4
			const prevEle = unpackTerrariumMeters(bytes, byteOffset)

			if (Math.abs(ele - prevEle) > TERRARIUM_WRITE_EPSILON_METERS) {
				packTerrariumMeters(bytes, byteOffset, ele)
				updateSelfPaddedBorder(bytes, stride, dim, pad, x, y, prevEle, ele)
			}
		}
	}

	dem.min = nextMin
	dem.max = nextMax

	return true
}
