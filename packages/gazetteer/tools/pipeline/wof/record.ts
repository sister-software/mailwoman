// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Writes Who's On First records into a fork clone in the layout the WOF exporter writes.
 *
 *   An exported record prints its properties as Python's `json.dumps(indent=4, separators=(",", ":"),
 *   sort_keys=True)` does, placed inside a fixed outer object: two-space `id`, `type`, `properties`,
 *   `bbox` and `geometry` keys, with the geometry on one line. A record written in that layout differs
 *   from an upstream record only in the lines whose values differ, and can be offered upstream as written.
 *
 *   The exporter writes a property float with an integral value as `18.0`, and JavaScript keeps no float type.
 *   {@link WOF_FLOAT_PROPERTIES} lists the properties the exporter writes as floats.
 *   An integral bbox coordinate is also written `-81.0`. The geometry is `wofGeometryJSON`, the text
 *   `wof:geomhash` is computed over.
 */

import { isMailwomanWOFID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { pythonJSONString } from "@mailwoman/core/strings/python-json"
import { readLocalJSONFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { git } from "@mailwoman/platform-node/repo/git"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { parallelMap, TextSpliterator } from "spliterator"

import { wofGeometryJSON } from "#tools/pipeline/wof/slim"
import { wofIDPathSegments } from "#whosonfirst/extract-repo"

/**
 * A WOF GeoJSON feature as a fork record holds it.
 */
export interface WOFRecordFeature {
	id: number
	type: "Feature"
	properties: Record<string, unknown>
	bbox: [number, number, number, number]
	geometry: { type: string; coordinates: unknown }
}

/**
 * The properties the WOF exporter writes as floats even when their value is integral.
 */
export const WOF_FLOAT_PROPERTIES: ReadonlySet<string> = new Set([
	"geom:area",
	"geom:area_square_m",
	"geom:latitude",
	"geom:longitude",
	"lbl:latitude",
	"lbl:longitude",
	"lbl:max_zoom",
	"lbl:min_zoom",
	"mps:latitude",
	"mps:longitude",
	"mz:max_zoom",
	"mz:min_zoom",
	"reversegeo:latitude",
	"reversegeo:longitude",
])

const INDENT = "    "

/**
 * A number as the exporter prints it in a geometry or bbox: the shortest round-trip form,
 * with `.0` after an integral float.
 */
function formatNumber(value: number, float: boolean): string {
	return float && Number.isInteger(value) ? `${value}.0` : stringifyJSON(value)
}

/**
 * A property number as the exporter prints it.
 *
 * A non-integral value is written with six decimal places and its trailing zeros dropped,
 * so `36418040003.8091` reads `36418040003.809097`, the six-place form of the same double.
 */
function formatPropertyNumber(value: number, float: boolean): string {
	if (Number.isInteger(value)) return formatNumber(value, float)

	return value.toFixed(6).replace(/0+$/u, "").replace(/\.$/u, ".0")
}

/**
 * One value as `json.dumps(indent=4, separators=(",", ":"), sort_keys=True)` prints it at `depth`.
 *
 * `float` marks every number below this value as a float.
 */
function formatIndented(value: unknown, depth: number, float: boolean): string {
	if (typeof value === "number") return formatPropertyNumber(value, float)

	if (typeof value === "string") return pythonJSONString(value)

	if (value === null || typeof value !== "object") return stringifyJSON(value)

	const inner = INDENT.repeat(depth + 1)
	const outer = INDENT.repeat(depth)

	if (Array.isArray(value)) {
		if (!value.length) return "[]"

		return `[\n${value.map((item) => inner + formatIndented(item, depth + 1, float)).join(",\n")}\n${outer}]`
	}

	const keys = Object.keys(value).toSorted()

	if (!keys.length) return "{}"

	const lines = keys.map((key) => {
		const item = (value as Record<string, unknown>)[key]

		return `${inner}${pythonJSONString(key)}:${formatIndented(item, depth + 1, float || WOF_FLOAT_PROPERTIES.has(key))}`
	})

	return `{\n${lines.join(",\n")}\n${outer}}`
}

/**
 * A feature's text in the WOF exporter's layout, without a trailing newline, as exported records end.
 */
export function formatWOFFeature(feature: WOFRecordFeature): string {
	return [
		"{",
		`  "id": ${feature.id},`,
		`  "type": "Feature",`,
		`  "properties": ${formatIndented(feature.properties, 0, false)},`,
		formatBoundsAndGeometry(feature),
	].join("\n")
}

/**
 * The `bbox` and `geometry` lines that end an exported record, through its closing brace.
 */
function formatBoundsAndGeometry(feature: Pick<WOFRecordFeature, "bbox" | "geometry">): string {
	const bbox = feature.bbox.map((coordinate) => INDENT + formatNumber(coordinate, true)).join(",\n")

	return [`  "bbox": [\n${bbox}\n],`, `  "geometry": ${wofGeometryJSON(feature.geometry)}`, "}"].join("\n")
}

const PROPERTIES_OPEN = '  "properties": {\n'
const PROPERTIES_CLOSE = '\n},\n  "bbox": ['
const PROPERTY_LINE = /^ {4}("(?:[^"\\]|\\.)*"):/u

/**
 * Where an exported record's properties begin and end in its text, and each property's
 * lines without the comma that separates it from the next.
 *
 * @throws When the text isn't in the exporter's layout.
 */
function splitPropertyBlocks(text: string): { open: number; close: number; blocks: Map<string, string> } {
	const open = text.indexOf(PROPERTIES_OPEN)
	const close = text.lastIndexOf(PROPERTIES_CLOSE)

	if (open === -1 || close < open) throw new Error("The record isn't in the WOF exporter's layout")

	const blocks = new Map<string, string>()
	let key: string | null = null

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- One record's properties, already resident and bounded by the record.
	for (const line of text.slice(open + PROPERTIES_OPEN.length, close).split("\n")) {
		const match = PROPERTY_LINE.exec(line)

		if (match) {
			if (key) {
				blocks.set(key, blocks.get(key)!.replace(/,$/u, ""))
			}

			key = parseJSONStrict<string>(match[1]!)
			blocks.set(key, line)
		} else if (key) {
			blocks.set(key, `${blocks.get(key)}\n${line}`)
		} else {
			throw new Error("The record's properties don't begin with a property line")
		}
	}

	return { open, close, blocks }
}

/**
 * Each property of an exported record as the file prints it, by key: its lines
 * at four spaces, without the separating comma.
 *
 * Two records' blocks compare property by property without a parse.
 *
 * @throws When the text isn't in the exporter's layout.
 */
export function wofRecordPropertyBlocks(text: string): Map<string, string> {
	return splitPropertyBlocks(text).blocks
}

/**
 * An exported record's text with some properties set, every other byte kept.
 *
 * The exporter prints one property per block at four spaces, in key order,
 * so the text divides into one block per property without a parse.
 * A property in `changes` is printed as the exporter prints it and takes its place in key order.
 *
 * A property left out keeps its text, including a float such as `"ne:ADM0CAP":0.0`
 * that {@link WOF_FLOAT_PROPERTIES} doesn't list.
 *
 * With `shape`, the record's `bbox` and `geometry` are replaced as well.
 * Each property in `removed` is dropped from the record.
 *
 * @throws When the text isn't in the exporter's layout.
 */
export function patchWOFRecordText(
	text: string,
	changes: Readonly<Record<string, unknown>>,
	shape?: Pick<WOFRecordFeature, "bbox" | "geometry"> | null,
	removed: readonly string[] = []
): string {
	const { open, close, blocks } = splitPropertyBlocks(text)

	for (const name of removed) {
		blocks.delete(name)
	}

	for (const [name, value] of Object.entries(changes)) {
		blocks.set(name, `${INDENT}${pythonJSONString(name)}:${formatIndented(value, 1, WOF_FLOAT_PROPERTIES.has(name))}`)
	}

	const body = [...blocks.entries()]
		.toSorted(([a], [b]) => (a < b ? -1 : 1))
		.map(([, block]) => block)
		.join(",\n")

	const head = text.slice(0, open + PROPERTIES_OPEN.length) + body

	if (!shape) return head + text.slice(close)

	// An exported record ends with or without a newline, and the replacement keeps whichever it had.
	return `${head}\n},\n${formatBoundsAndGeometry(shape)}${text.endsWith("\n") ? "\n" : ""}`
}

/**
 * The path of a record's file in a repository clone: `<repo>/data/<3>/<3>/…/<id>.geojson`.
 */
export function wofRecordPath(repoDir: PathBuilderLike, id: number): PathBuilder {
	return PathBuilder.from(repoDir)("data", ...wofIDPathSegments(id))
}

/**
 * Writes a record into a repository clone at its WOF path.
 */
export async function writeWOFRecord(repoDir: PathBuilderLike, feature: WOFRecordFeature): Promise<PathBuilder> {
	const path = wofRecordPath(repoDir, feature.id)

	await writeLocalTextFile(formatWOFFeature(feature), path)

	return path
}

/**
 * Clones listed at once by {@link mailwomanWOFIDs}.
 *
 * Each listing is one short git process, and spliterator measures a file
 * or process fan-out as fastest at two to three in flight.
 */
const CLONE_LISTING_CONCURRENCY = 3

/**
 * Every id in the mailwoman range that the given clones hold a record file for.
 *
 * A minter needs the ids and no record's content, so this lists each clone's `data/989` tree
 * from git's index and its untracked files and reads no file. {@link readMailwomanWOFRecords}
 * parsed every record for the same answer, 89,425 files across the forks on 2026-11-27.
 */
export async function mailwomanWOFIDs(repoDirs: readonly PathBuilderLike[]): Promise<Set<number>> {
	const ids = new Set<number>()

	const listings = parallelMap(
		repoDirs,
		async (repoDir) => {
			if (!(await pathExists(PathBuilder.from(repoDir)("data", "989")))) return ""

			return git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "data/989"], repoDir)
		},
		{ concurrency: CLONE_LISTING_CONCURRENCY }
	)

	for await (const listing of listings) {
		for (const path of TextSpliterator.from(listing, { delimiter: "\0" })) {
			const id = Number(/(?:^|\/)(\d+)\.geojson$/u.exec(path)?.[1])

			if (isMailwomanWOFID(id)) {
				ids.add(id)
			}
		}
	}

	return ids
}

/**
 * Every record in the mailwoman id range across the given repository clones.
 *
 * The range's ids all begin `9895`, so the scan reads only `data/989/5*`.
 * A minter passes these ids to `nextMailwomanWOFID`, and a backfill reads their
 * concordances to skip a place it already wrote.
 */
export async function readMailwomanWOFRecords(repoDirs: readonly PathBuilderLike[]): Promise<WOFRecordFeature[]> {
	const records: WOFRecordFeature[] = []

	for (const repoDir of repoDirs) {
		const root = PathBuilder.from(repoDir)("data", "989")

		if (!(await pathExists(root))) continue

		for (const path of await sortedGlob(root, "5*/**/[0-9]*[0-9].geojson")) {
			const feature = await readLocalJSONFile<WOFRecordFeature>(path)

			if (isMailwomanWOFID(feature.id)) {
				records.push(feature)
			}
		}
	}

	return records
}
