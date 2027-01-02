// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Multi-hypothesis arbitration between `(house_number, street)` and `(venue)` readings.
 *
 * When a top Viterbi parse commits to `venue` on a numbered street-like surface
 * (`30 Rockefeller Plaza, New York, NY 10112`, `One World Trade Center`) or commits to
 * `(house_number, street)` on a venue name (`Number One Church Street`), this module
 * builds the competing hypothesis tree so the geocoder can verify both against the atlas
 * (`address-points` vs `poi.db` / `landmarks.db`) and adopt the alternate reading only
 * when the atlas corroborates it at a finer resolution tier.
 */

import { US_STREET_SUFFIX_LOOKUP } from "@mailwoman/codex/us"
import { walkNodes } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * A competing tree hypothesis to verify against the atlas.
 *
 * Covers `(house_number, street)`, `(venue)`, and comma-split `(locality, street)` readings.
 */
export interface VenueStreetHypothesis {
	kind: "venue_to_street" | "street_to_venue" | "comma_street_split"
	tree: AddressTree
}

const SPELLED_CARDINALS: Readonly<Record<string, string>> = {
	one: "1",
	two: "2",
	three: "3",
	four: "4",
	five: "5",
	six: "6",
	seven: "7",
	eight: "8",
	nine: "9",
	ten: "10",
}

/**
 * International and English thoroughfare words beyond USPS Pub 28 that mark a street-like tail.
 */
const EXTRA_STREET_TYPE_WORDS: ReadonlySet<string> = new Set([
	"centre",
	"circus",
	"close",
	"crescent",
	"embankment",
	"gardens",
	"mews",
	"parade",
	"promenade",
	"quay",
	"row",
	"wharf",
])

const TRAILING_DIRECTIONALS: ReadonlySet<string> = new Set([
	"n",
	"s",
	"e",
	"w",
	"ne",
	"nw",
	"se",
	"sw",
	"north",
	"south",
	"east",
	"west",
	"northeast",
	"northwest",
	"southeast",
	"southwest",
])

const STREET_GROUP_TAGS: ReadonlySet<string> = new Set([
	"house_number",
	"street_prefix",
	"street_prefix_particle",
	"street",
	"street_suffix",
])

const STREET_RESOLVED_TIERS: ReadonlySet<string> = new Set(["address_point", "interpolation", "intersection", "street"])

function cleanWord(word: string): string {
	return word.toLowerCase().replaceAll(/[.,'’]/g, "")
}

function isStreetTypeWord(word: string): boolean {
	const folded = cleanWord(word)

	return US_STREET_SUFFIX_LOOKUP.has(folded) || EXTRA_STREET_TYPE_WORDS.has(folded)
}

const MIN_WORDS_FOR_TRAILING_DIRECTIONAL = 3

/**
 * Reports whether `surface` ends in a street-type word (allowing a trailing compass directional).
 */
function hasStreetTypeTail(surface: string): boolean {
	const words = surface
		.trim()
		.split(/\s+/)
		.filter((word) => word.length > 0)

	if (words.length < 2) return false

	const last = words.at(-1)!

	if (isStreetTypeWord(last)) return true

	if (words.length >= MIN_WORDS_FOR_TRAILING_DIRECTIONAL && TRAILING_DIRECTIONALS.has(cleanWord(last))) {
		return isStreetTypeWord(words.at(-2)!)
	}

	return false
}

function hasRunnerUpTag(node: AddressNode, tags: readonly string[]): boolean {
	return Boolean(node.interpretations?.some((interp) => tags.includes(interp.tag)))
}

/**
 * Extracts a leading house number and trailing street name from a `venue` surface, or null.
 *
 * Accepts numeric numbers (`30 Rockefeller Plaza`, `1A High Street`, `825-875 Queen St`)
 * and spelled-out cardinals (`One World Trade Center`, `Number One Church Street`).
 * Rejects ordinals (`5th Avenue Bakery`) so numbered-avenue venues are never split.
 */
function splitNumberedVenue(
	value: string
): { number: string; numberEndOffset: number; street: string; streetStartOffset: number } | null {
	const numeric = /^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)(\s+)(.+)$/.exec(value)

	if (numeric) {
		const rawNumber = numeric[1]!
		const rest = numeric[3]!

		if (/^\d+(?:st|nd|rd|th)$/i.test(rawNumber)) return null

		return {
			number: rawNumber,
			numberEndOffset: rawNumber.length,
			street: rest,
			streetStartOffset: rawNumber.length + numeric[2]!.length,
		}
	}

	const spelled = /^((?:(?:number|no\.?)\s+)?(one|two|three|four|five|six|seven|eight|nine|ten))(\s+)(.+)$/i.exec(value)

	if (spelled) {
		const digit = SPELLED_CARDINALS[spelled[2]!.toLowerCase()]

		if (!digit) return null

		const prefixLen = spelled[1]!.length

		return {
			number: digit,
			numberEndOffset: prefixLen,
			street: spelled[4]!,
			streetStartOffset: prefixLen + spelled[3]!.length,
		}
	}

	return null
}

function cloneNode(node: AddressNode): AddressNode {
	return {
		...node,
		children: node.children.map(cloneNode),
		...(node.interpretations ? { interpretations: [...node.interpretations] } : {}),
	}
}

function replaceNodeInList(list: AddressNode[], target: AddressNode, replacements: AddressNode[]): boolean {
	const index = list.indexOf(target)

	if (index !== -1) {
		list.splice(index, 1, ...replacements)

		return true
	}

	for (const node of list) {
		if (replaceNodeInList(node.children, target, replacements)) return true
	}

	return false
}

function removeNodesFromList(list: AddressNode[], drop: ReadonlySet<AddressNode>): void {
	for (let i = list.length - 1; i >= 0; i--) {
		const node = list[i]!

		if (drop.has(node)) {
			list.splice(i, 1)
		} else if (node.children.length) {
			removeNodesFromList(node.children, drop)
		}
	}
}

/**
 * Builds an alternate `(house_number, street)` or `(venue)` hypothesis tree when the top
 * parse failed to reach a fine tier and an ambiguous venue/street shape is present.
 */
export function buildVenueStreetHypothesis(
	tree: AddressTree,
	firstResult: Pick<GeocodeResult, "resolution_tier" | "lat">
): VenueStreetHypothesis | null {
	const nodes = [...walkNodes(tree.roots)]
	const venue = nodes.find((node) => node.tag === "venue" && node.value.trim())
	const street = nodes.find((node) => node.tag === "street" && node.value.trim())
	const houseNumber = nodes.find((node) => node.tag === "house_number" && node.value.trim())

	// Direction A: `venue` → `(house_number, street)` when the primary pass missed rooftop and venue tiers.
	if (venue && !street && firstResult.resolution_tier !== "address_point" && firstResult.resolution_tier !== "venue") {
		const venueRunnerUp = hasRunnerUpTag(venue, ["street", "house_number"])

		if (houseNumber && (hasStreetTypeTail(venue.value) || venueRunnerUp)) {
			const cloned: AddressTree = { ...tree, roots: tree.roots.map(cloneNode) }

			const clonedVenue = [...walkNodes(cloned.roots)].find(
				(n) => n.tag === "venue" && n.start === venue.start && n.end === venue.end
			)

			if (clonedVenue) {
				clonedVenue.tag = "street"

				return { kind: "venue_to_street", tree: cloned }
			}
		}

		if (!houseNumber) {
			const split = splitNumberedVenue(venue.value.trim())

			if (split && (hasStreetTypeTail(split.street) || venueRunnerUp)) {
				const leadingTrim = venue.value.length - venue.value.trimStart().length
				const baseStart = venue.start + leadingTrim
				const cloned: AddressTree = { ...tree, roots: tree.roots.map(cloneNode) }

				const clonedVenue = [...walkNodes(cloned.roots)].find(
					(n) => n.tag === "venue" && n.start === venue.start && n.end === venue.end
				)

				if (clonedVenue) {
					const numNode: AddressNode = {
						tag: "house_number",
						value: split.number,
						start: baseStart,
						end: baseStart + split.numberEndOffset,
						confidence: clonedVenue.confidence,
						children: [],
					}

					const streetNode: AddressNode = {
						tag: "street",
						value: split.street,
						start: baseStart + split.streetStartOffset,
						end: venue.end,
						confidence: clonedVenue.confidence,
						children: clonedVenue.children,
					}

					if (replaceNodeInList(cloned.roots, clonedVenue, [numNode, streetNode])) {
						return { kind: "venue_to_street", tree: cloned }
					}
				}
			}
		}
	}

	// Direction D: split a single-comma `street` span into `(locality, street)` on street misses.
	if (street && (!firstResult.resolution_tier || !STREET_RESOLVED_TIERS.has(firstResult.resolution_tier))) {
		const commaSplit = tryCommaStreetSplit(tree, nodes, street)

		if (commaSplit) return commaSplit
	}

	// Direction B: `(house_number, street)` or numbered street phrase → `(venue)`
	// when every street tier missed.
	// Unnumbered streets (`Abbey Road`, `Clarach Bay Holiday Village`) stay streets
	// so bare street names and fine postcode tiers are never overwritten by a venue reading.
	if (!venue && street && (!firstResult.resolution_tier || !STREET_RESOLVED_TIERS.has(firstResult.resolution_tier))) {
		const streetGroup = nodes.filter((n) => STREET_GROUP_TAGS.has(n.tag)).toSorted((a, b) => a.start - b.start)
		const first = streetGroup[0]
		const last = streetGroup.at(-1)
		const surface = first && last && last.end > first.start ? tree.raw.slice(first.start, last.end).trim() : ""
		const hasNumberedShape = houseNumber != null || (surface.length > 0 && splitNumberedVenue(surface) != null)
		const hasVenueRunnerUp = streetGroup.some((n) => hasRunnerUpTag(n, ["venue"]))
		const onlyStreetGroup = nodes.length === streetGroup.length
		const numericHouseNumber = houseNumber ? /^\d/.test(houseNumber.value.trim()) : false

		if (hasNumberedShape && (hasVenueRunnerUp || !numericHouseNumber || onlyStreetGroup) && surface) {
			const cloned: AddressTree = { ...tree, roots: tree.roots.map(cloneNode) }

			const clonedGroup = [...walkNodes(cloned.roots)]
				.filter((n) => STREET_GROUP_TAGS.has(n.tag))
				.toSorted((a, b) => a.start - b.start)

			const clonedFirst = clonedGroup[0]
			const clonedLast = clonedGroup.at(-1)

			if (clonedFirst && clonedLast && clonedLast.end > clonedFirst.start) {
				clonedFirst.tag = "venue"
				clonedFirst.value = surface
				clonedFirst.end = clonedLast.end
				removeNodesFromList(cloned.roots, new Set(clonedGroup.slice(1)))

				return { kind: "street_to_venue", tree: cloned }
			}
		}
	}

	// Direction C: a bare two-node `(house_number, locality)` parse (`2 Veneti`) → `(venue)`
	// when no street or postcode is present and the top parse fell to admin.
	if (
		!venue &&
		!street &&
		houseNumber &&
		nodes.length === 2 &&
		(!firstResult.resolution_tier || firstResult.resolution_tier === "admin")
	) {
		const ordered = nodes.toSorted((a, b) => a.start - b.start)
		const first = ordered[0]
		const second = ordered[1]

		if (first && second && first.tag === "house_number" && second.tag === "locality" && second.end > first.start) {
			const surface = tree.raw.slice(first.start, second.end).trim()

			if (surface) {
				const cloned: AddressTree = { ...tree, roots: tree.roots.map(cloneNode) }
				const clonedOrdered = [...walkNodes(cloned.roots)].toSorted((a, b) => a.start - b.start)
				const clonedFirst = clonedOrdered[0]
				const clonedSecond = clonedOrdered[1]

				if (clonedFirst && clonedSecond) {
					clonedFirst.tag = "venue"
					clonedFirst.value = surface
					clonedFirst.end = clonedSecond.end
					removeNodesFromList(cloned.roots, new Set([clonedSecond]))

					return { kind: "street_to_venue", tree: cloned }
				}
			}
		}
	}

	return null
}

function tryCommaStreetSplit(
	tree: AddressTree,
	nodes: readonly AddressNode[],
	street: AddressNode
): VenueStreetHypothesis | null {
	const commaIndex = street.value.indexOf(",")

	if (commaIndex <= 0) return null

	const leftRaw = street.value.slice(0, commaIndex)
	const rightRaw = street.value.slice(commaIndex + 1)
	const left = leftRaw.trim()
	const right = rightRaw.trim()

	if (!left || !right || right.includes(",")) return null

	const existingLocality = nodes.find((n) => n.tag === "locality" && n.value.trim())
	const leftLeading = leftRaw.length - leftRaw.trimStart().length
	const rightLeading = rightRaw.length - rightRaw.trimStart().length
	const cloned: AddressTree = { ...tree, roots: tree.roots.map(cloneNode) }

	const clonedStreet = [...walkNodes(cloned.roots)].find(
		(n) => n.tag === "street" && n.start === street.start && n.end === street.end
	)

	if (!clonedStreet) return null

	if (!existingLocality) {
		const localityNode: AddressNode = {
			tag: "locality",
			value: left,
			start: street.start + leftLeading,
			end: street.start + leftLeading + left.length,
			confidence: clonedStreet.confidence,
			children: [],
		}

		const streetNode: AddressNode = {
			...clonedStreet,
			value: right,
			start: street.start + commaIndex + 1 + rightLeading,
			end: street.end,
		}

		if (replaceNodeInList(cloned.roots, clonedStreet, [localityNode, streetNode])) {
			return { kind: "comma_street_split", tree: cloned }
		}

		return null
	}

	if (normalizeLocalityForKey(existingLocality.value) === normalizeLocalityForKey(left)) {
		clonedStreet.value = right
		clonedStreet.start = street.start + commaIndex + 1 + rightLeading

		return { kind: "comma_street_split", tree: cloned }
	}

	return null
}

/**
 * Decides whether the atlas-verified alternate hypothesis replaces the primary geocode result.
 *
 * `venue_to_street` requires an exact `address_point` rooftop hit.
 * `street_to_venue` requires a located `venue` tier hit from `poi.db` or `landmarks.db`.
 *
 * `comma_street_split` adopts a located result on an empty primary pass or any street-tier hit.
 */
export function shouldAdoptVenueStreetHypothesis(
	kind: VenueStreetHypothesis["kind"],
	candidate: Pick<GeocodeResult, "resolution_tier" | "lat">,
	firstResult?: Pick<GeocodeResult, "resolution_tier" | "lat">
): boolean {
	if (candidate.lat == null) return false

	if (kind === "venue_to_street") return candidate.resolution_tier === "address_point"

	if (kind === "comma_street_split") {
		if (firstResult?.lat == null) return true

		return candidate.resolution_tier != null && STREET_RESOLVED_TIERS.has(candidate.resolution_tier)
	}

	return candidate.resolution_tier === "venue"
}

/**
 * Runs a primary geocode pass and, when an alternate venue/street hypothesis exists and `allowFallback`
 * permits another pass, evaluates the alternate tree and adopts it only on atlas corroboration.
 */
export async function runWithVenueStreetArbitration<Outcome extends { result: GeocodeResult }, TraceRecord>(options: {
	tree: AddressTree
	runPass: (tree: AddressTree, traceSink?: (record: TraceRecord) => void) => Promise<Outcome>
	resolveTraceSink?: ((record: TraceRecord) => void) | null
	allowFallback: () => boolean
}): Promise<Outcome> {
	const { tree, runPass, resolveTraceSink, allowFallback } = options
	const firstTrace: TraceRecord[] = []

	const flush = (records: readonly TraceRecord[]) => {
		if (!resolveTraceSink) return

		for (const record of records) {
			resolveTraceSink(record)
		}
	}

	const first = await runPass(tree, resolveTraceSink ? (record) => void firstTrace.push(record) : undefined)
	const hypothesis = buildVenueStreetHypothesis(tree, first.result)

	if (!hypothesis || !allowFallback()) {
		flush(firstTrace)

		return first
	}

	const altTrace: TraceRecord[] = []

	const candidate = await runPass(
		hypothesis.tree,
		resolveTraceSink ? (record) => void altTrace.push(record) : undefined
	)

	if (shouldAdoptVenueStreetHypothesis(hypothesis.kind, candidate.result, first.result)) {
		flush(altTrace)

		return candidate
	}

	flush(firstTrace)

	return first
}
