// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Plain-English labels, hypothetical classification, and K-best reading ranking.
 */

import {
	buildEffectiveEmissions,
	isBIOValidSequence,
	isValidBIOStart,
	isValidBIOTransition,
	type ProjectedTrellis,
	type TrellisDecodeResult,
	type TrellisSolveOptions,
} from "#pipeline/viterbi/engine"

const MIN_PRIOR_DELTA = 1e-4
const DEFAULT_MAX_READINGS = 3
const KBEST_BEAM_PER_CELL = 4
const MIN_DISPLAY_BAR_PERCENT = 14
const MAX_DISPLAY_BAR_PERCENT = 100

/**
 * Caps the visual prior segment share so positive context clues never crowd out neural word clues.
 */
const MAX_PRIOR_BAR_FRACTION = 0.45

/**
 * Score floor offset below the weakest shown reading so every candidate retains a visible bar.
 */
const SCORE_FLOOR_MARGIN = 2

const PUNCTUATION_ONLY_RE = /^[,.;:/\-–—()]+$/

const COMPONENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
	locality: "City",
	region: "State",
	street: "Street",
	street_suffix: "Street type",
	house_number: "House #",
	postcode: "Postcode",
	unit: "Unit",
	venue: "Place",
	country: "Country",
	sub_locality: "Neighborhood",
	district: "County",
	floor: "Floor",
	po_box: "PO Box",
	building: "Building",
	landmark: "Landmark",
	O: "Ignored",
}

/**
 * Plain-English description of one BIO tag in the lattice.
 */
export interface HumanizedBIOTag {
	readonly label: string
	readonly shortRole: string
	readonly isContinuation: boolean
	readonly isOutside: boolean
}

/**
 * Converts a schema component tag (`locality`, `house_number`, `O`) to a plain-English label.
 */
export function humanizeComponentTag(tag: string): string {
	const mapped = COMPONENT_DISPLAY_NAMES[tag]

	if (mapped) return mapped

	const cleaned = tag.replaceAll("_", " ")

	return cleaned.length ? cleaned[0]!.toUpperCase() + cleaned.slice(1) : tag
}

/**
 * Converts a BIO tag (`B-locality`, `I-locality`, `O`) to a plain-English platform label.
 *
 * Appends `(start)` to `B-X` only when `I-X` also appears in the lattice.
 */
export function humanizeBIOTag(bioTag: string, latticeTags?: readonly string[]): HumanizedBIOTag {
	if (bioTag === "O") {
		return { label: "Ignored", shortRole: "Ignored", isContinuation: false, isOutside: true }
	}

	const isContinuation = bioTag.startsWith("I-")
	const base = bioTag.startsWith("B-") || isContinuation ? bioTag.slice(2) : bioTag
	const shortRole = humanizeComponentTag(base)

	if (isContinuation) {
		return { label: `${shortRole} (cont.)`, shortRole, isContinuation: true, isOutside: false }
	}

	const hasContinuationRow = latticeTags ? latticeTags.includes(`I-${base}`) : false

	return {
		label: hasContinuationRow ? `${shortRole} (start)` : shortRole,
		shortRole,
		isContinuation: false,
		isOutside: false,
	}
}

/**
 * Returns a concise per-cell action label for the plain-English path diagram.
 */
export function humanizeCellAction(bioTag: string, latticeTags?: readonly string[]): string {
	if (bioTag === "O") return "Ignore word"

	const humanized = humanizeBIOTag(bioTag, latticeTags)
	const lower = humanized.shortRole.toLowerCase()

	if (humanized.isContinuation) return `Join ${lower}`

	const hasContinuation = latticeTags ? latticeTags.includes(`I-${bioTag.slice(2)}`) : false

	return hasContinuation ? `Start ${lower}` : `As ${lower}`
}

/**
 * Explains the first BIO grammar violation in a decoded tag sequence in plain English.
 */
export function describeBIOViolation(tokens: readonly string[], bioTags: readonly string[]): string | null {
	for (let t = 0; t < bioTags.length; t++) {
		const tag = bioTags[t]!
		const token = tokens[t] ?? ""

		if (t === 0 && !isValidBIOStart(tag)) {
			const role = humanizeComponentTag(tag.slice(2)).toLowerCase()

			return `“${token}” can’t continue a ${role} at the start of an address.`
		}

		if (t > 0 && !isValidBIOTransition(bioTags[t - 1]!, tag)) {
			const prev = bioTags[t - 1]!
			const role = humanizeComponentTag(tag.slice(2)).toLowerCase()

			if (prev === "O") {
				return `“${token}” can’t continue a ${role} after an ignored word.`
			}

			const prevRole = humanizeComponentTag(prev.slice(2)).toLowerCase()

			return `“${token}” can’t continue a ${role} right after ${prevRole}.`
		}
	}

	return null
}

/**
 * One grouped span inside a candidate full-address reading.
 */
export interface ReadingSegment {
	readonly text: string
	readonly role: string
	readonly tag: string
	readonly isOutside: boolean
	readonly isBroken: boolean
}

/**
 * Groups tokens and BIO labels into spans while surfacing orphaned `I-*` continuations.
 */
export function buildReadingSegments(tokens: readonly string[], bioTags: readonly string[]): readonly ReadingSegment[] {
	const segments: ReadingSegment[] = []

	for (let t = 0; t < tokens.length; t++) {
		const token = tokens[t]!
		const bioTag = bioTags[t] ?? "O"

		if (bioTag === "O") {
			if (!PUNCTUATION_ONLY_RE.test(token.trim())) {
				segments.push({ text: token, role: "Ignored", tag: "O", isOutside: true, isBroken: false })
			}

			continue
		}

		const isContinuation = bioTag.startsWith("I-")
		const base = bioTag.startsWith("B-") || isContinuation ? bioTag.slice(2) : bioTag
		const role = humanizeComponentTag(base)
		const prevTag = t > 0 ? bioTags[t - 1]! : null
		const validContinuation = isContinuation && prevTag !== null && isValidBIOTransition(prevTag, bioTag)
		const last = segments.at(-1)

		if (validContinuation && last && !last.isBroken && last.tag === base) {
			segments[segments.length - 1] = { ...last, text: `${last.text} ${token}` }

			continue
		}

		if (isContinuation && !validContinuation) {
			segments.push({
				text: `…${token}`,
				role: `${role} (cont.)`,
				tag: base,
				isOutside: false,
				isBroken: true,
			})

			continue
		}

		segments.push({ text: token, role, tag: base, isOutside: false, isBroken: false })
	}

	return segments
}

/**
 * Status of a candidate reading in the Competing Readings leaderboard.
 */
export type CompetingReadingStatus = "winner" | "runner-up" | "blocked" | "invalid-winner" | "valid-alternative"

/**
 * Hypothetical address-level classification that a candidate tag path would produce.
 */
export interface HypotheticalClassification {
	readonly label: string
	readonly detail: string
}

/**
 * One full-address candidate reading with its real score breakdown and normalized bar shares.
 */
export interface CompetingReading {
	readonly id: string
	readonly status: CompetingReadingStatus
	readonly path: readonly number[]
	readonly tags: readonly string[]
	readonly segments: readonly ReadingSegment[]
	readonly classification: HypotheticalClassification
	readonly isBIOValid: boolean
	readonly totalScore: number
	readonly wordScore: number
	readonly priorScore: number
	readonly barPercent: number
	readonly wordSharePercent: number
	readonly priorSharePercent: number
	readonly blockReason: string | null
}

function pluralRole(role: string): string {
	const lower = role.toLowerCase()

	if (lower === "city") return "cities"

	if (lower.endsWith("s")) return lower

	return `${lower}s`
}

/**
 * Summarizes the hypothetical address classification a candidate BIO sequence would yield.
 */
export function classifyHypotheticalReading(
	tokens: readonly string[],
	bioTags: readonly string[]
): HypotheticalClassification {
	const violation = describeBIOViolation(tokens, bioTags)

	if (violation) {
		return { label: "Invalid grammar", detail: violation }
	}

	const segments = buildReadingSegments(tokens, bioTags)
	const active = segments.filter((segment) => !segment.isOutside && !segment.isBroken)

	const droppedWords = segments
		.filter((segment) => segment.isOutside && !PUNCTUATION_ONLY_RE.test(segment.text.trim()))
		.map((segment) => segment.text)

	if (!active.length) {
		return { label: "Not an address", detail: "Every word is ignored." }
	}

	const counts = new Map<string, number>()

	for (const segment of active) {
		counts.set(segment.tag, (counts.get(segment.tag) ?? 0) + 1)
	}

	const has = (tag: string) => (counts.get(tag) ?? 0) > 0
	const countOf = (tag: string) => counts.get(tag) ?? 0
	const droppedNote = droppedWords.length ? `Drops “${droppedWords.join(" ")}”.` : ""

	if (has("po_box")) {
		return { label: "PO Box", detail: droppedNote || "Post office box address." }
	}

	if (has("street") && has("house_number")) {
		if (countOf("street") >= 2 && !has("locality")) {
			return { label: "Two streets (no city)", detail: "Treats the city token as a second street." }
		}

		if (countOf("house_number") >= 2 && !has("locality")) {
			return { label: "Two house #s (no city)", detail: "Treats a trailing token as a second house number." }
		}

		if (countOf("postcode") >= 2 && !has("locality")) {
			return { label: "Two postcodes (no city)", detail: "Treats a trailing token as a second postcode." }
		}

		if (has("locality") && has("postcode")) {
			return { label: "Street address", detail: droppedNote || "Complete street, postcode, and city." }
		}

		if (has("locality")) {
			return { label: "Street + City", detail: droppedNote || "Missing postcode." }
		}

		if (has("postcode")) {
			return { label: "Street + Postcode", detail: droppedNote || "Missing city." }
		}

		return { label: "Street address", detail: droppedNote || "House number and street." }
	}

	if (has("street")) {
		return {
			label: has("locality") ? "Street + City" : "Street only",
			detail: droppedNote || "No house number.",
		}
	}

	if (has("venue")) {
		return {
			label: has("locality") ? "Place + City" : "Place name",
			detail: droppedNote || "Venue or landmark lookup.",
		}
	}

	if (has("locality") && has("region") && has("postcode")) {
		return { label: "City, State + Postcode", detail: droppedNote || "Place and postal code lookup." }
	}

	if (has("locality") && has("region")) {
		return { label: "City + State", detail: droppedNote || "City qualified by state or region." }
	}

	if (has("locality") && has("postcode")) {
		return { label: "City + Postcode", detail: droppedNote || "City qualified by postal code." }
	}

	if (has("locality")) {
		const localitySegments = active.filter((segment) => segment.tag === "locality")

		if (localitySegments.length >= 2) {
			return {
				label: "Two cities (no state)",
				detail: `Splits into ${localitySegments.map((segment) => `“${segment.text}”`).join(" and ")}.`,
			}
		}

		if (droppedWords.length) {
			return { label: "City only", detail: droppedNote }
		}

		const cityText = localitySegments[0]?.text ?? ""

		return { label: "Single city name", detail: `Treats “${cityText}” as one city with no state.` }
	}

	if (has("postcode") && active.length === countOf("postcode")) {
		return { label: "Postcode only", detail: droppedNote || "Postal code lookup." }
	}

	if (has("region") && active.length === countOf("region")) {
		return {
			label: countOf("region") >= 2 ? "Two states" : "State only",
			detail: droppedNote || "Region-level lookup.",
		}
	}

	const uniqueRoles: string[] = []

	for (const segment of active) {
		const label = countOf(segment.tag) >= 2 ? `Two ${pluralRole(segment.role)}` : segment.role

		if (!uniqueRoles.includes(label)) {
			uniqueRoles.push(label)
		}
	}

	return {
		label: uniqueRoles.slice(0, 3).join(" + "),
		detail: droppedNote || "Partial component reading.",
	}
}

function scorePathComponents(
	projected: ProjectedTrellis,
	path: readonly number[],
	options: { usePriors: boolean; perturbation?: TrellisSolveOptions["perturbation"] }
): { totalScore: number; wordScore: number; priorScore: number } {
	let wordScore = 0
	let priorScore = 0

	for (let t = 0; t < path.length; t++) {
		const y = path[t]!
		const baseLogit = projected.logits[t]![y]!
		const basePrior = options.usePriors ? projected.emissions[t]![y]! - baseLogit : 0

		const perturbed =
			options.perturbation && options.perturbation.tokenIndex === t && options.perturbation.tagIndex === y

		if (perturbed) {
			wordScore += options.perturbation!.value
		} else {
			wordScore += baseLogit
			priorScore += basePrior
		}
	}

	return { totalScore: wordScore + priorScore, wordScore, priorScore }
}

/**
 * Finds the exact top-K BIO-valid paths over the projected lattice via per-cell K-best Viterbi.
 */
function findTopValidPaths(
	projected: ProjectedTrellis,
	options: { usePriors: boolean; perturbation?: TrellisSolveOptions["perturbation"] },
	k: number
): Array<{ path: number[]; score: number }> {
	const tokenCount = projected.tokens.length
	const tagCount = projected.tags.length

	if (!tokenCount || !tagCount) return []

	const matrix = buildEffectiveEmissions(projected, options.usePriors, options.perturbation)

	interface Entry {
		score: number
		path: number[]
	}

	let prevLayer: Entry[][] = Array.from({ length: tagCount }, (_, y) => {
		if (!isValidBIOStart(projected.tags[y]!)) return []

		return [{ score: matrix[0]![y]!, path: [y] }]
	})

	for (let t = 1; t < tokenCount; t++) {
		const nextLayer: Entry[][] = Array.from({ length: tagCount }, () => [])

		for (let y = 0; y < tagCount; y++) {
			const candidates: Entry[] = []
			const tag = projected.tags[y]!
			const emission = matrix[t]![y]!

			for (let prevY = 0; prevY < tagCount; prevY++) {
				if (!isValidBIOTransition(projected.tags[prevY]!, tag)) continue

				for (const entry of prevLayer[prevY]!) {
					candidates.push({ score: entry.score + emission, path: [...entry.path, y] })
				}
			}

			candidates.sort((a, b) => b.score - a.score)
			nextLayer[y] = candidates.slice(0, k)
		}

		prevLayer = nextLayer
	}

	const all = prevLayer.flat()
	all.sort((a, b) => b.score - a.score)

	return all.slice(0, k)
}

/**
 * Ranks the winning reading alongside real competing valid readings and any BIO-blocked greedy reading.
 */
export function rankCompetingReadings(
	projected: ProjectedTrellis,
	result: TrellisDecodeResult,
	options: {
		maskEnabled: boolean
		usePriors: boolean
		perturbation?: TrellisSolveOptions["perturbation"]
		maxReadings?: number
	}
): readonly CompetingReading[] {
	const maxReadings = options.maxReadings ?? DEFAULT_MAX_READINGS

	if (!projected.tokens.length || !projected.tags.length) return []

	const pathKey = (path: readonly number[]): string => path.join(",")
	const seen = new Set<string>()
	const raw: Array<{ status: CompetingReadingStatus; path: readonly number[] }> = []

	const addReading = (status: CompetingReadingStatus, path: readonly number[]): void => {
		const key = pathKey(path)

		if (seen.has(key)) return

		seen.add(key)
		raw.push({ status, path })
	}

	// 1. Always show the decoder's current winner first.
	addReading(result.bestIsBIOValid ? "winner" : "invalid-winner", result.bestPath)

	// 2. If Grammar lock blocked Greedy's illegal sequence, surface it immediately below the winner.
	if (options.maskEnabled && !result.greedyIsBIOValid) {
		addReading("blocked", result.greedyPath)
	}

	// 3. Fill remaining slots with exact top BIO-valid paths that differ on non-punctuation words.
	const topValid = findTopValidPaths(projected, options, KBEST_BEAM_PER_CELL)

	const winnerSignature = projected.tokens
		.map((token, index) => (PUNCTUATION_ONLY_RE.test(token.trim()) ? "*" : String(result.bestPath[index])))
		.join(",")

	const seenWordSignatures = new Set<string>([winnerSignature])

	for (const entry of topValid) {
		if (raw.length >= maxReadings) break

		const wordSignature = projected.tokens
			.map((token, index) => (PUNCTUATION_ONLY_RE.test(token.trim()) ? "*" : String(entry.path[index])))
			.join(",")

		if (seenWordSignatures.has(wordSignature)) continue

		seenWordSignatures.add(wordSignature)

		const status: CompetingReadingStatus =
			!result.bestIsBIOValid && raw.every((item) => item.status !== "valid-alternative")
				? "valid-alternative"
				: "runner-up"

		addReading(status, entry.path)
	}

	const scored = raw.map((item) => {
		const tags = item.path.map((tagIndex) => projected.tags[tagIndex]!)
		const isBIOValid = isBIOValidSequence(tags)
		const parts = scorePathComponents(projected, item.path, options)

		return {
			...item,
			tags,
			isBIOValid,
			segments: buildReadingSegments(projected.tokens, tags),
			classification: classifyHypotheticalReading(projected.tokens, tags),
			blockReason: isBIOValid ? null : describeBIOViolation(projected.tokens, tags),
			...parts,
		}
	})

	const scores = scored.map((entry) => entry.totalScore)
	const maxScore = Math.max(...scores)
	const minScore = Math.min(...scores)
	const floor = Math.min(0, minScore - SCORE_FLOOR_MARGIN)
	const span = Math.max(1, maxScore - floor)

	return scored.map((entry) => {
		const normalized = (entry.totalScore - floor) / span

		const barPercent =
			scored.length === 1
				? MAX_DISPLAY_BAR_PERCENT
				: Math.round(
						MIN_DISPLAY_BAR_PERCENT +
							Math.max(0, Math.min(1, normalized)) * (MAX_DISPLAY_BAR_PERCENT - MIN_DISPLAY_BAR_PERCENT)
					)

		const positivePrior = Math.max(0, entry.priorScore)

		const priorFraction =
			positivePrior > MIN_PRIOR_DELTA && entry.totalScore > floor
				? Math.min(MAX_PRIOR_BAR_FRACTION, positivePrior / Math.max(1, entry.totalScore - floor))
				: 0

		const priorSharePercent = Math.round(barPercent * priorFraction)
		const wordSharePercent = Math.max(0, barPercent - priorSharePercent)

		return {
			id: pathKey(entry.path),
			status: entry.status,
			path: entry.path,
			tags: entry.tags,
			segments: entry.segments,
			classification: entry.classification,
			isBIOValid: entry.isBIOValid,
			totalScore: entry.totalScore,
			wordScore: entry.wordScore,
			priorScore: entry.priorScore,
			barPercent,
			wordSharePercent,
			priorSharePercent,
			blockReason: entry.blockReason,
		}
	})
}
