// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Turns a per-character label sequence back into the surfaces a CJK board row claims.
 *
 *   The reconstruction is the pre-registered one: contiguous B/I runs of one tag over the row's code points.
 *   Every offset here counts code points, the unit the board's `span_starts` and `span_ends` use.
 */

import { splitWhitespace } from "@mailwoman/core/strings/unicode"
import { centralAngle } from "@mailwoman/spatial/distance"

/**
 * The Earth radius the board's acceptability radius was registered with, in kilometers.
 *
 * It is the IUGG mean radius.
 * `EARTH_RADII.km` is 6371, so the board keeps its own constant.
 */
export const BOARD_EARTH_RADIUS_KM = 6371.0088

/**
 * The centroid table's key form of `text`: NFC, with every whitespace character removed.
 */
export function normalizeCentroidKey(text: string): string {
	return splitWhitespace(text.normalize("NFC")).join("").replaceAll("　", "")
}

/**
 * The great-circle distance in kilometers between two `(lon, lat)` points at the board's radius.
 */
export function boardArcKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
	return BOARD_EARTH_RADIUS_KM * centralAngle(lat1, lon1, lat2, lon2)
}

/**
 * Every contiguous B/I run per tag, in reading order, as `[start, end)` code-point offsets.
 *
 * A negative label id reads as `O`.
 * A B label, or an I label of another tag, starts a new run.
 */
export function decodeRuns(
	raw: string,
	labelIDs: readonly number[],
	labels: readonly string[]
): Map<string, Array<[number, number]>> {
	const runs = new Map<string, Array<[number, number]>>()
	const length = Math.min([...raw].length, labelIDs.length)
	let currentTag: string | null = null
	let currentStart = 0

	const close = (end: number) => {
		if (currentTag === null) return

		const tagRuns = runs.get(currentTag) ?? []

		tagRuns.push([currentStart, end])
		runs.set(currentTag, tagRuns)
	}

	for (let index = 0; index < length; index++) {
		const id = labelIDs[index]!
		const label = id >= 0 ? labels[id] : "O"

		if (typeof label !== "string") throw new TypeError(`label id ${id} is outside the ${labels.length}-label head`)

		if (label === "O") {
			close(index)
			currentTag = null

			continue
		}

		const separator = label.indexOf("-")
		const prefix = label.slice(0, separator)
		const tag = label.slice(separator + 1)

		if (prefix === "B" || tag !== currentTag) {
			close(index)
			currentTag = tag
			currentStart = index
		}
	}

	close(length)

	return runs
}

/**
 * Every run's surface per tag in reading order, followed by the surface of each
 * group of same-tag runs that only whitespace separates.
 *
 * A tag can occur more than once in one row.
 * The KR ladder puts 읍/면 and the 리 below it on one `dependent_locality` tag (`신림면 구학리`),
 * and `수원시 장안구` is two `subregion` spans, so each gold span is scored against the whole list.
 *
 * The model labels the space inside the permit register's `1층 141호` as `O`,
 * and the served projection joins the two runs with the raw's own whitespace.
 * The grouped surface reads the unit the same way.
 */
export function decodeAllSpans(
	raw: string,
	labelIDs: readonly number[],
	labels: readonly string[]
): Map<string, string[]> {
	const codePoints = [...raw]
	const slice = (start: number, end: number) => codePoints.slice(start, end).join("")
	const spans = new Map<string, string[]>()

	for (const [tag, offsets] of decodeRuns(raw, labelIDs, labels)) {
		const surfaces = offsets.map(([start, end]) => slice(start, end))
		const groups: Array<[number, number, number]> = []
		let [groupStart, groupEnd] = offsets[0]!
		let groupSize = 1

		for (const [start, end] of offsets.slice(1)) {
			if (slice(groupEnd, start).trim() === "") {
				groupEnd = end

				groupSize++

				continue
			}

			groups.push([groupStart, groupEnd, groupSize])
			groupStart = start
			groupEnd = end
			groupSize = 1
		}

		groups.push([groupStart, groupEnd, groupSize])

		for (const [start, end, size] of groups) {
			const surface = slice(start, end)

			if (size > 1 && !surfaces.includes(surface)) {
				surfaces.push(surface)
			}
		}

		spans.set(tag, surfaces)
	}

	return spans
}

/**
 * Projects unit-level BIO label ids (such as those emitted by a `byte-stem` encoder over UTF-16 unit spans)
 * onto per-code-point BIO label ids for {@link decodeRuns}.
 *
 * A `B-<tag>` unit labels its first code point `B-<tag>` and its remaining code points `I-<tag>`,
 * so a multi-character unit (a Hangul word, digit run or Latin word) reconstructs as one span.
 * When an `I-<tag>` unit immediately follows a unit of the same tag across whitespace,
 * the intervening whitespace code points take `I-<tag>` to preserve the single span boundary.
 */
export function projectUnitLabelsToCodePoints(
	raw: string,
	units: ReadonlyArray<{ start: number; end: number }>,
	unitLabelIDs: readonly number[],
	labels: readonly string[]
): number[] {
	if (units.length !== unitLabelIDs.length) {
		throw new Error(`unit/label length mismatch: ${units.length} units for ${unitLabelIDs.length} label ids`)
	}

	const oID = labels.indexOf("O")

	if (oID === -1) throw new Error(`label list has no O entry (${labels.length} labels)`)

	const codePoints = [...raw]
	const out = new Array<number>(codePoints.length).fill(oID)

	if (!units.length) return out

	const utf16ToCodePoint = new Map<number, number>()
	let utf16Offset = 0

	for (let cpIndex = 0; cpIndex < codePoints.length; cpIndex++) {
		utf16ToCodePoint.set(utf16Offset, cpIndex)
		utf16Offset += codePoints[cpIndex]!.length
	}

	utf16ToCodePoint.set(utf16Offset, codePoints.length)

	const insideIDByTag = new Map<string, number>()

	for (let index = 0; index < labels.length; index++) {
		const entry = labels[index]!

		if (entry.startsWith("I-")) {
			insideIDByTag.set(entry.slice(2), index)
		}
	}

	let prevTag: string | null = null
	let prevCpEnd = 0

	for (let index = 0; index < units.length; index++) {
		const unit = units[index]!
		const cpStart = utf16ToCodePoint.get(unit.start)
		const cpEnd = utf16ToCodePoint.get(unit.end)

		if (cpStart == null || cpEnd == null || cpStart > cpEnd) {
			throw new Error(`unit ${index} span [${unit.start}, ${unit.end}) is not on code-point boundaries`)
		}

		const id = unitLabelIDs[index]!
		const label = id >= 0 ? labels[id] : "O"

		if (typeof label !== "string") {
			throw new TypeError(`label id ${id} is outside the ${labels.length}-label head`)
		}

		if (label === "O" || cpStart === cpEnd) {
			prevTag = null
			prevCpEnd = cpEnd

			continue
		}

		const separator = label.indexOf("-")
		const prefix = label.slice(0, separator)
		const tag = label.slice(separator + 1)
		const insideID = insideIDByTag.get(tag) ?? id

		if (
			prefix === "I" &&
			prevTag === tag &&
			prevCpEnd < cpStart &&
			codePoints.slice(prevCpEnd, cpStart).join("").trim() === ""
		) {
			for (let gap = prevCpEnd; gap < cpStart; gap++) {
				out[gap] = insideID
			}
		}

		if (prefix === "B") {
			out[cpStart] = id

			for (let pos = cpStart + 1; pos < cpEnd; pos++) {
				out[pos] = insideID
			}
		} else {
			for (let pos = cpStart; pos < cpEnd; pos++) {
				out[pos] = id
			}
		}

		prevTag = tag
		prevCpEnd = cpEnd
	}

	return out
}
