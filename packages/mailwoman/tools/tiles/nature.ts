// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Fetches Meta/WRI canopy height and ESA WorldCover COGs via HTTP Range requests.
 *
 * Writes local GeoTIFFs and runs `hrt` to build a standalone `nature.pmtiles` archive.
 */

import { deflateSync, inflateSync } from "@mailwoman/core/fs/compression"
import { makeDirectories, writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { runProcess } from "@mailwoman/core/scripting/process"
import { PathBuilder, type PathBuilderLike } from "path-ts"

const HALF_CIRCUMFERENCE_METERS = 20_037_508.342789244
const WEB_MERCATOR_MAX_LAT = 85.05112877980659

const META_CHM_BASE_URL =
	"https://dataforgood-fb-data.s3.us-east-1.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm"

const ESA_WORLDCOVER_BASE_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map"

const HTTP_OK = 200
const HTTP_PARTIAL_CONTENT = 206

const TIFF_MAGIC_CLASSIC = 42
const TIFF_MAGIC_BIG = 43
const TIFF_INLINE_BIG = 8
const TIFF_INLINE_CLASSIC = 4
const TIFF_TYPE_SHORT = 3
const TIFF_TYPE_LONG = 4
const TIFF_TYPE_DOUBLE = 12
const TIFF_TYPE_LONG8 = 16
const TIFF_COMPRESSION_NONE = 1
const TIFF_COMPRESSION_DEFLATE = 8
const TIFF_PREDICTOR_NONE = 1
const TIFF_PREDICTOR_HORIZONTAL = 2

const TIFF_TAG_WIDTH = 256
const TIFF_TAG_HEIGHT = 257
const TIFF_TAG_BITS_PER_SAMPLE = 258
const TIFF_TAG_COMPRESSION = 259
const TIFF_TAG_STRIP_OFFSETS = 273
const TIFF_TAG_ROWS_PER_STRIP = 278
const TIFF_TAG_STRIP_BYTE_COUNTS = 279
const TIFF_TAG_PREDICTOR = 317
const TIFF_TAG_TILE_WIDTH = 322
const TIFF_TAG_TILE_HEIGHT = 323
const TIFF_TAG_TILE_OFFSETS = 324
const TIFF_TAG_TILE_BYTE_COUNTS = 325
const TIFF_TAG_SAMPLE_FORMAT = 339
const TIFF_TAG_MODEL_PIXEL_SCALE = 33_550
const TIFF_TAG_MODEL_TIEPOINT = 33_922
const TIFF_TAG_GEO_KEY_DIRECTORY = 34_735

const GEOKEY_PROJECTED_CS_TYPE = 3072
const EPSG_WEB_MERCATOR = 3857
const EPSG_WGS84 = 4326

/**
 * Geographic bounds in WGS84 degrees: `[west, south, east, north]`.
 */
export type WGS84Bounds = readonly [west: number, south: number, east: number, north: number]

/**
 * Converts WGS84 longitude and latitude in degrees to EPSG:3857 meters.
 */
export function lonLatToEPSG3857(lon: number, lat: number): [number, number] {
	const x = (lon * HALF_CIRCUMFERENCE_METERS) / 180
	const clampedLat = Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat))
	const rad = (clampedLat * Math.PI) / 180
	const y = (Math.log(Math.tan(Math.PI / 4 + rad / 2)) * HALF_CIRCUMFERENCE_METERS) / Math.PI

	return [x, y]
}

/**
 * Computes the zoom-9 Bing quadkey naming a Meta/WRI 1 m Global Canopy Height GeoTIFF tile.
 */
export function metaCanopyTileQuadkey(lon: number, lat: number): string {
	const zoom = 9
	const n = 1 << zoom
	const tileX = Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)))
	const clampedLat = Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat))
	const rad = (clampedLat * Math.PI) / 180
	const mercatorY = (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2
	const tileY = Math.max(0, Math.min(n - 1, Math.floor(mercatorY * n)))

	let quadkey = ""

	for (let level = zoom; level > 0; level--) {
		const mask = 1 << (level - 1)
		let digit = 0

		if ((tileX & mask) !== 0) {
			digit += 1
		}

		if ((tileY & mask) !== 0) {
			digit += 2
		}

		quadkey += String(digit)
	}

	return quadkey
}

/**
 * Returns the public S3 URL of the Meta/WRI 1 m Canopy Height COG covering `(lon, lat)`.
 */
export function metaCanopyTileURL(lon: number, lat: number): string {
	return `${META_CHM_BASE_URL}/${metaCanopyTileQuadkey(lon, lat)}.tif`
}

/**
 * Computes the 3°×3° ESA WorldCover 10 m v200 tile filename covering `(lon, lat)`.
 */
export function worldCoverTileName(lon: number, lat: number): string {
	const south = Math.floor(lat / 3) * 3
	const west = Math.floor(lon / 3) * 3
	const latTag = `${south >= 0 ? "N" : "S"}${String(Math.abs(south)).padStart(2, "0")}`
	const lonTag = `${west >= 0 ? "E" : "W"}${String(Math.abs(west)).padStart(3, "0")}`

	return `ESA_WorldCover_10m_2021_v200_${latTag}${lonTag}_Map.tif`
}

/**
 * Returns the public S3 URL of the ESA WorldCover 10 m v200 COG covering `(lon, lat)`.
 */
export function worldCoverTileURL(lon: number, lat: number): string {
	return `${ESA_WORLDCOVER_BASE_URL}/${worldCoverTileName(lon, lat)}`
}

interface ParsedIFDEntry {
	tag: number
	type: number
	count: number
	inline: Buffer
	inlineCap: number
}

interface ParsedCOGHeader {
	little: boolean
	width: number
	height: number
	compression: number
	predictor: number
	crs: "EPSG:4326" | "EPSG:3857"
	scaleX: number
	scaleY: number
	originX: number
	originY: number
	layout:
		| { kind: "striped"; rowsPerStrip: number; offsets: number[]; byteCounts: number[] }
		| { kind: "tiled"; tileWidth: number; tileHeight: number; offsets: number[]; byteCounts: number[] }
}

const TIFF_TYPE_SIZES: Record<number, number> = {
	1: 1,
	2: 1,
	3: 2,
	4: 4,
	5: 8,
	6: 1,
	7: 1,
	8: 2,
	9: 4,
	10: 8,
	11: 4,
	12: 8,
	16: 8,
	17: 8,
	18: 8,
}

async function fetchRange(url: string, start: number, length: number): Promise<Buffer> {
	const end = start + length - 1
	// Direct HTTP Range request reads only the intersecting COG strips or tiles without buffering the whole file.
	const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } })

	if (response.status !== HTTP_PARTIAL_CONTENT && response.status !== HTTP_OK) {
		throw new Error(`HTTP ${response.status} fetching ${url} bytes=${start}-${end}`)
	}

	return Buffer.from(await response.arrayBuffer())
}

function readU16(buf: Buffer, off: number, little: boolean): number {
	return little ? buf.readUInt16LE(off) : buf.readUInt16BE(off)
}

function readU32(buf: Buffer, off: number, little: boolean): number {
	return little ? buf.readUInt32LE(off) : buf.readUInt32BE(off)
}

function readU64(buf: Buffer, off: number, little: boolean): number {
	return Number(little ? buf.readBigUInt64LE(off) : buf.readBigUInt64BE(off))
}

function readF64(buf: Buffer, off: number, little: boolean): number {
	return little ? buf.readDoubleLE(off) : buf.readDoubleBE(off)
}

async function readEntryRaw(entry: ParsedIFDEntry, head: Buffer, url: string, little: boolean): Promise<Buffer> {
	const elem = TIFF_TYPE_SIZES[entry.type]

	if (!elem) throw new Error(`Unsupported TIFF field type ${entry.type}`)

	const total = entry.count * elem

	if (total <= entry.inlineCap) return entry.inline.subarray(0, total)

	const offset =
		entry.inlineCap === TIFF_INLINE_BIG ? readU64(entry.inline, 0, little) : readU32(entry.inline, 0, little)

	if (offset + total <= head.length) return head.subarray(offset, offset + total)

	return fetchRange(url, offset, total)
}

async function readEntryU64s(entry: ParsedIFDEntry, head: Buffer, url: string, little: boolean): Promise<number[]> {
	const raw = await readEntryRaw(entry, head, url, little)
	const out: number[] = []

	for (let i = 0; i < entry.count; i++) {
		if (entry.type === TIFF_TYPE_SHORT) {
			out.push(readU16(raw, i * 2, little))
		} else if (entry.type === TIFF_TYPE_LONG) {
			out.push(readU32(raw, i * 4, little))
		} else if (entry.type === TIFF_TYPE_LONG8) {
			out.push(readU64(raw, i * 8, little))
		} else {
			throw new Error(`Expected integer tag ${entry.tag}, got type ${entry.type}`)
		}
	}

	return out
}

async function readEntryF64s(entry: ParsedIFDEntry, head: Buffer, url: string, little: boolean): Promise<number[]> {
	const raw = await readEntryRaw(entry, head, url, little)
	const out: number[] = []

	for (let i = 0; i < entry.count; i++) {
		out.push(readF64(raw, i * 8, little))
	}

	return out
}

async function parseRemoteCOGHeader(url: string): Promise<ParsedCOGHeader> {
	const head = await fetchRange(url, 0, 65_536)
	const bom = head.toString("ascii", 0, 2)
	const little = bom === "II"

	if (!little && bom !== "MM") throw new Error(`Not a TIFF header at ${url}`)

	const magic = readU16(head, 2, little)
	const big = magic === TIFF_MAGIC_BIG

	if (!big && magic !== TIFF_MAGIC_CLASSIC) throw new Error(`Unsupported TIFF magic ${magic} at ${url}`)

	const ifdOffset = big ? readU64(head, 8, little) : readU32(head, 4, little)
	const entryCount = big ? readU64(head, ifdOffset, little) : readU16(head, ifdOffset, little)
	const entrySize = big ? 20 : 12
	const entriesStart = ifdOffset + (big ? 8 : 2)
	const entries = new Map<number, ParsedIFDEntry>()

	for (let i = 0; i < entryCount; i++) {
		const off = entriesStart + i * entrySize
		const tag = readU16(head, off, little)
		const type = readU16(head, off + 2, little)
		const count = big ? readU64(head, off + 4, little) : readU32(head, off + 4, little)
		const inlineCap = big ? TIFF_INLINE_BIG : TIFF_INLINE_CLASSIC
		const inline = head.subarray(off + (big ? 12 : 8), off + (big ? 20 : 12))

		entries.set(tag, { tag, type, count, inline, inlineCap })
	}

	const oneU32 = async (tag: number): Promise<number | null> => {
		const entry = entries.get(tag)

		if (!entry) return null

		const values = await readEntryU64s(entry, head, url, little)

		return values[0] ?? null
	}

	const width = await oneU32(TIFF_TAG_WIDTH)
	const height = await oneU32(TIFF_TAG_HEIGHT)
	const compression = (await oneU32(TIFF_TAG_COMPRESSION)) ?? TIFF_COMPRESSION_NONE
	const predictor = (await oneU32(TIFF_TAG_PREDICTOR)) ?? TIFF_PREDICTOR_NONE

	if (width === null || height === null) throw new Error(`Missing TIFF dimensions at ${url}`)

	const scaleEntry = entries.get(TIFF_TAG_MODEL_PIXEL_SCALE)
	const tieEntry = entries.get(TIFF_TAG_MODEL_TIEPOINT)

	if (!scaleEntry || !tieEntry) throw new Error(`Missing GeoTIFF geotransform tags at ${url}`)

	const scale = await readEntryF64s(scaleEntry, head, url, little)
	const tie = await readEntryF64s(tieEntry, head, url, little)
	const scaleX = scale[0]!
	const scaleY = scale[1]!
	const originX = tie[3]! - tie[0]! * scaleX
	const originY = tie[4]! + tie[1]! * scaleY

	let crs: "EPSG:4326" | "EPSG:3857" = "EPSG:4326"
	const geoKeysEntry = entries.get(TIFF_TAG_GEO_KEY_DIRECTORY)

	if (geoKeysEntry) {
		const keys = await readEntryU64s(geoKeysEntry, head, url, little)
		const numKeys = keys[3] ?? 0

		for (let i = 0; i < numKeys; i++) {
			const base = 4 + i * 4

			if (keys[base] === GEOKEY_PROJECTED_CS_TYPE && keys[base + 1] === 0 && keys[base + 3] === EPSG_WEB_MERCATOR) {
				crs = "EPSG:3857"
			}
		}
	}

	const tileWidth = await oneU32(TIFF_TAG_TILE_WIDTH)
	let layout: ParsedCOGHeader["layout"]

	if (tileWidth !== null) {
		const tileHeight = await oneU32(TIFF_TAG_TILE_HEIGHT)
		const offsetsEntry = entries.get(TIFF_TAG_TILE_OFFSETS)
		const countsEntry = entries.get(TIFF_TAG_TILE_BYTE_COUNTS)

		if (tileHeight === null || !offsetsEntry || !countsEntry) {
			throw new Error(`Incomplete tiled TIFF metadata at ${url}`)
		}

		const [offsets, byteCounts] = await Promise.all([
			readEntryU64s(offsetsEntry, head, url, little),
			readEntryU64s(countsEntry, head, url, little),
		])

		layout = { kind: "tiled", tileWidth, tileHeight, offsets, byteCounts }
	} else {
		const rowsPerStrip = (await oneU32(TIFF_TAG_ROWS_PER_STRIP)) ?? height
		const offsetsEntry = entries.get(TIFF_TAG_STRIP_OFFSETS)
		const countsEntry = entries.get(TIFF_TAG_STRIP_BYTE_COUNTS)

		if (!offsetsEntry || !countsEntry) throw new Error(`Incomplete striped TIFF metadata at ${url}`)

		const [offsets, byteCounts] = await Promise.all([
			readEntryU64s(offsetsEntry, head, url, little),
			readEntryU64s(countsEntry, head, url, little),
		])

		layout = { kind: "striped", rowsPerStrip, offsets, byteCounts }
	}

	return { little, width, height, compression, predictor, crs, scaleX, scaleY, originX, originY, layout }
}

function decodeBlock(raw: Buffer, compression: number, predictor: number, rowWidth: number, rows: number): Uint8Array {
	const decoded = compression === TIFF_COMPRESSION_NONE ? new Uint8Array(raw) : new Uint8Array(inflateSync(raw))
	const expected = rowWidth * rows
	const out = decoded.length >= expected ? decoded : new Uint8Array(expected)

	if (decoded.length < expected) {
		out.set(decoded)
	}

	if (predictor === TIFF_PREDICTOR_HORIZONTAL) {
		for (let row = 0; row < rows; row++) {
			const base = row * rowWidth

			for (let col = 1; col < rowWidth; col++) {
				out[base + col] = (out[base + col]! + out[base + col - 1]!) & 0xff
			}
		}
	}

	return out
}

/**
 * Encodes a single-band uint8 raster window as a standard Classic Deflate GeoTIFF.
 */
export function encodeSingleStripGeoTIFF(params: {
	width: number
	height: number
	crs: "EPSG:4326" | "EPSG:3857"
	scaleX: number
	scaleY: number
	originX: number
	originY: number
	pixels: Uint8Array
}): Buffer {
	const compressed = deflateSync(Buffer.from(params.pixels))

	const geoKeys =
		params.crs === "EPSG:3857"
			? [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, GEOKEY_PROJECTED_CS_TYPE, 0, 1, EPSG_WEB_MERCATOR]
			: [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, EPSG_WGS84]

	const entryCount = 12
	const ifdOffset = 8
	const dataStart = ifdOffset + 2 + entryCount * 12 + 4
	const scaleOffset = dataStart
	const tieOffset = scaleOffset + 24
	const geoKeysOffset = tieOffset + 48
	const stripOffset = geoKeysOffset + geoKeys.length * 2

	const out = Buffer.alloc(stripOffset + compressed.length)
	out.write("II", 0, "ascii")
	out.writeUInt16LE(TIFF_MAGIC_CLASSIC, 2)
	out.writeUInt32LE(ifdOffset, 4)
	out.writeUInt16LE(entryCount, ifdOffset)

	let cursor = ifdOffset + 2

	const writeEntry = (tag: number, type: number, count: number, value: number) => {
		out.writeUInt16LE(tag, cursor)
		out.writeUInt16LE(type, cursor + 2)
		out.writeUInt32LE(count, cursor + 4)
		out.writeUInt32LE(value, cursor + 8)
		cursor += 12
	}

	writeEntry(TIFF_TAG_WIDTH, TIFF_TYPE_LONG, 1, params.width)
	writeEntry(TIFF_TAG_HEIGHT, TIFF_TYPE_LONG, 1, params.height)
	writeEntry(TIFF_TAG_BITS_PER_SAMPLE, TIFF_TYPE_SHORT, 1, 8)
	writeEntry(TIFF_TAG_COMPRESSION, TIFF_TYPE_SHORT, 1, TIFF_COMPRESSION_DEFLATE)
	writeEntry(TIFF_TAG_STRIP_OFFSETS, TIFF_TYPE_LONG, 1, stripOffset)
	writeEntry(TIFF_TAG_ROWS_PER_STRIP, TIFF_TYPE_LONG, 1, params.height)
	writeEntry(TIFF_TAG_STRIP_BYTE_COUNTS, TIFF_TYPE_LONG, 1, compressed.length)
	writeEntry(TIFF_TAG_PREDICTOR, TIFF_TYPE_SHORT, 1, TIFF_PREDICTOR_NONE)
	writeEntry(TIFF_TAG_SAMPLE_FORMAT, TIFF_TYPE_SHORT, 1, 1)
	writeEntry(TIFF_TAG_MODEL_PIXEL_SCALE, TIFF_TYPE_DOUBLE, 3, scaleOffset)
	writeEntry(TIFF_TAG_MODEL_TIEPOINT, TIFF_TYPE_DOUBLE, 6, tieOffset)
	writeEntry(TIFF_TAG_GEO_KEY_DIRECTORY, TIFF_TYPE_SHORT, geoKeys.length, geoKeysOffset)
	out.writeUInt32LE(0, cursor)

	out.writeDoubleLE(params.scaleX, scaleOffset)
	out.writeDoubleLE(params.scaleY, scaleOffset + 8)
	out.writeDoubleLE(0, scaleOffset + 16)

	out.writeDoubleLE(0, tieOffset)
	out.writeDoubleLE(0, tieOffset + 8)
	out.writeDoubleLE(0, tieOffset + 16)
	out.writeDoubleLE(params.originX, tieOffset + 24)
	out.writeDoubleLE(params.originY, tieOffset + 32)
	out.writeDoubleLE(0, tieOffset + 40)

	for (let i = 0; i < geoKeys.length; i++) {
		out.writeUInt16LE(geoKeys[i]!, geoKeysOffset + i * 2)
	}

	compressed.copy(out, stripOffset)

	return out
}

/**
 * Fetches intersecting strips or tiles of a remote COG for `bounds` via HTTP Range requests.
 * Writes a cropped Classic GeoTIFF to `outputPath`.
 */
export async function fetchCOGWindowToGeoTIFF(options: {
	url: string
	bounds: WGS84Bounds
	outputPath: PathBuilderLike
}): Promise<{ width: number; height: number; bytesFetched: number }> {
	const header = await parseRemoteCOGHeader(options.url)
	const [west, south, east, north] = options.bounds

	const [minMX, minMY, maxMX, maxMY] =
		header.crs === "EPSG:4326"
			? [west, south, east, north]
			: [...lonLatToEPSG3857(west, south), ...lonLatToEPSG3857(east, north)]

	const x0 = Math.max(0, Math.min(header.width, Math.floor((minMX - header.originX) / header.scaleX + 1e-9)))
	const x1 = Math.max(0, Math.min(header.width, Math.ceil((maxMX - header.originX) / header.scaleX - 1e-9)))
	const y0 = Math.max(0, Math.min(header.height, Math.floor((header.originY - maxMY) / header.scaleY + 1e-9)))
	const y1 = Math.max(0, Math.min(header.height, Math.ceil((header.originY - minMY) / header.scaleY - 1e-9)))

	if (x0 >= x1 || y0 >= y1) {
		throw new Error(`Bounds ${options.bounds.join(",")} do not intersect ${options.url}`)
	}

	const winW = x1 - x0
	const winH = y1 - y0
	const pixels = new Uint8Array(winW * winH)
	let bytesFetched = 0

	if (header.layout.kind === "striped") {
		const { rowsPerStrip, offsets, byteCounts } = header.layout
		const firstStrip = Math.floor(y0 / rowsPerStrip)
		const lastStrip = Math.floor((y1 - 1) / rowsPerStrip)

		// Coalesce contiguous strip byte ranges into a single HTTP Range fetch when offsets are monotonic.
		let minOff = Number.POSITIVE_INFINITY
		let maxEnd = 0

		for (let strip = firstStrip; strip <= lastStrip; strip++) {
			const count = byteCounts[strip]!

			if (count === 0) continue

			const off = offsets[strip]!
			minOff = Math.min(minOff, off)
			maxEnd = Math.max(maxEnd, off + count)
		}

		const span = maxEnd > minOff ? maxEnd - minOff : 0
		const chunk = span > 0 ? await fetchRange(options.url, minOff, span) : Buffer.alloc(0)
		bytesFetched += chunk.length

		for (let strip = firstStrip; strip <= lastStrip; strip++) {
			const count = byteCounts[strip]!

			if (count === 0) continue

			const rel = offsets[strip]! - minOff
			const stripY0 = strip * rowsPerStrip
			const stripRows = Math.min(rowsPerStrip, header.height - stripY0)

			const decoded = decodeBlock(
				chunk.subarray(rel, rel + count),
				header.compression,
				header.predictor,
				header.width,
				stripRows
			)

			const copyY0 = Math.max(stripY0, y0)
			const copyY1 = Math.min(stripY0 + stripRows, y1)

			for (let gy = copyY0; gy < copyY1; gy++) {
				const srcStart = (gy - stripY0) * header.width + x0
				const dstStart = (gy - y0) * winW

				pixels.set(decoded.subarray(srcStart, srcStart + winW), dstStart)
			}
		}
	} else {
		const { tileWidth, tileHeight, offsets, byteCounts } = header.layout
		const tilesAcross = Math.ceil(header.width / tileWidth)
		const tx0 = Math.floor(x0 / tileWidth)
		const tx1 = Math.floor((x1 - 1) / tileWidth)
		const ty0 = Math.floor(y0 / tileHeight)
		const ty1 = Math.floor((y1 - 1) / tileHeight)

		for (let ty = ty0; ty <= ty1; ty++) {
			for (let tx = tx0; tx <= tx1; tx++) {
				const idx = ty * tilesAcross + tx
				const count = byteCounts[idx]!

				if (count === 0) continue

				const raw = await fetchRange(options.url, offsets[idx]!, count)
				bytesFetched += raw.length
				const decoded = decodeBlock(raw, header.compression, header.predictor, tileWidth, tileHeight)
				const tileX0 = tx * tileWidth
				const tileY0 = ty * tileHeight
				const copyX0 = Math.max(tileX0, x0)
				const copyX1 = Math.min(tileX0 + tileWidth, x1)
				const copyY0 = Math.max(tileY0, y0)
				const copyY1 = Math.min(tileY0 + tileHeight, y1)
				const spanX = copyX1 - copyX0

				for (let gy = copyY0; gy < copyY1; gy++) {
					const srcStart = (gy - tileY0) * tileWidth + (copyX0 - tileX0)
					const dstStart = (gy - y0) * winW + (copyX0 - x0)

					pixels.set(decoded.subarray(srcStart, srcStart + spanX), dstStart)
				}
			}
		}
	}

	const croppedTIFF = encodeSingleStripGeoTIFF({
		width: winW,
		height: winH,
		crs: header.crs,
		scaleX: header.scaleX,
		scaleY: header.scaleY,
		originX: header.originX + x0 * header.scaleX,
		originY: header.originY - y0 * header.scaleY,
		pixels,
	})

	await writeLocalBuffer(croppedTIFF, options.outputPath)

	return { width: winW, height: winH, bytesFetched }
}

/**
 * Builds a standalone `nature.pmtiles` archive for `bounds` from Meta/WRI 1 m Canopy Height
 * and ESA WorldCover 10 m COGs via `hrt nature-extract` and `hrt nature`.
 */
export async function buildNatureArchive(options: {
	bounds: WGS84Bounds
	workDir: PathBuilderLike
	outputPath: PathBuilderLike
	minHeight?: number
	minSpacing?: number
	osmPath?: PathBuilderLike
	cargoProfile?: "release" | "tools" | "dev"
}): Promise<{ treetopsParquet: PathBuilder; worldCoverParquet: PathBuilder; archivePath: PathBuilder }> {
	const work = PathBuilder.from(options.workDir)
	const output = PathBuilder.from(options.outputPath)
	await makeDirectories(work)

	const [west, south, east, north] = options.bounds
	const centerLon = (west + east) / 2
	const centerLat = (south + north) / 2

	const canopyTIFF = PathBuilder.from(work, "canopy.tif")
	const worldCoverTIFF = PathBuilder.from(work, "worldcover.tif")
	const treetopsParquet = PathBuilder.from(work, "treetops.parquet")
	const worldCoverParquet = PathBuilder.from(work, "worldcover.parquet")

	await Promise.all([
		fetchCOGWindowToGeoTIFF({
			url: metaCanopyTileURL(centerLon, centerLat),
			bounds: options.bounds,
			outputPath: canopyTIFF,
		}),
		fetchCOGWindowToGeoTIFF({
			url: worldCoverTileURL(centerLon, centerLat),
			bounds: options.bounds,
			outputPath: worldCoverTIFF,
		}),
	])

	const boundsArg = `bounds=${west},${south},${east},${north}`
	const repoRoot = repoRootPath().toString()
	const profile = options.cargoProfile ?? "tools"
	const profileArgs = profile === "dev" ? [] : ["--profile", profile]

	await runProcess(
		"cargo",
		[
			"run",
			...profileArgs,
			"-p",
			"hrt-cli",
			"--",
			"nature-extract",
			"canopy",
			canopyTIFF.toString(),
			treetopsParquet.toString(),
			boundsArg,
			`min-height=${options.minHeight ?? 3}`,
			`min-spacing=${options.minSpacing ?? 4}`,
		],
		{ cwd: repoRoot }
	)

	await runProcess(
		"cargo",
		[
			"run",
			...profileArgs,
			"-p",
			"hrt-cli",
			"--",
			"nature-extract",
			"worldcover",
			worldCoverTIFF.toString(),
			worldCoverParquet.toString(),
			boundsArg,
		],
		{ cwd: repoRoot }
	)

	const natureArgs = [
		"run",
		...profileArgs,
		"-p",
		"hrt-cli",
		"--",
		"nature",
		output.toString(),
		`treetops=${treetopsParquet.toString()}`,
		`worldcover=${worldCoverParquet.toString()}`,
		boundsArg,
	]

	if (options.osmPath != null) {
		natureArgs.push(`osm=${PathBuilder.from(options.osmPath).toString()}`)
	}

	await runProcess("cargo", natureArgs, { cwd: repoRoot })

	return { treetopsParquet, worldCoverParquet, archivePath: output }
}
