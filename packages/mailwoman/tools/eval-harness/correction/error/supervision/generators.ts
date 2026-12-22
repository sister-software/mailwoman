// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic locale-aware corruption generator and optional Gemini Flash batch
 * surface-corruption client scoped strictly to `train.jsonl` clusters.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { mulberry32 } from "@mailwoman/core/math/random"
import { segmentByteUnits, type ByteUnit } from "@mailwoman/neural/input/byte-units"
import { CORRUPTION_CLASS_NAMES, CorruptionClass } from "@mailwoman/neural/mwn1/corruption"

import {
	alignCorruptionTokenLabels,
	extractExpectedTokenSet,
} from "#tools/eval-harness/correction/error/supervision/align"
import {
	ABBREVIATION_SHORT_FORMS,
	CJK_OR_KANA_RE,
	DIRECTIONAL_TOKENS,
	JAPANESE_CHOME_AND_KANA_SLIPS,
	KATAKANA_TO_HALFWIDTH,
	KEYBOARD_NEIGHBORS_AZERTY,
	KEYBOARD_NEIGHBORS_QWERTY,
	KEYBOARD_NEIGHBORS_QWERTZ,
	LATIN_ONLY_RE,
	LATIN_PHONETIC_RULES,
	LETTER_RE,
	NON_LATIN_ORTHOGRAPHIC_SLIPS,
	OCR_DIGIT_MAP,
	THOROUGHFARE_SUFFIX_TOKENS,
} from "#tools/eval-harness/correction/error/supervision/tables"
import {
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	foldCorrectionInputText,
} from "#tools/eval-harness/correction/schema"

/**
 * Minimum word length eligible for keyboard typo, transposition, or phonetic perturbation.
 */
const MIN_PERTURBABLE_WORD_LEN = 4

/**
 * Minimum remaining address length after removing a thoroughfare suffix or directional.
 */
const MIN_OMITTED_RESULT_LEN = 4

/**
 * Minimum character count for a locality name eligible for adjacent-suburb substitution.
 */
const MIN_LOCALITY_CHARS = 3

/**
 * Maximum random draws attempted when selecting a distinct same-country training suburb.
 */
const MAX_SUBURB_SWAP_ATTEMPTS = 8

/**
 * Probability of applying an OCR character-for-digit swap before falling back to digit mutation.
 */
const OCR_POSTCODE_PROBABILITY = 0.55

/**
 * Cumulative probability cutoff for injecting slash noise vs. question-mark noise in malformed rows.
 */
const MALFORMED_SLASH_NOISE_THRESHOLD = 0.75

/**
 * Unicode code point of fullwidth digit zero (`０`) for Japanese digit width slips.
 */
const FULLWIDTH_DIGIT_ZERO_CODE_POINT = 0xff_10

// country-branch: AZERTY keyboard layout is national until CLDR keymaps exist.
const AZERTY_COUNTRIES = new Set(["FR", "BE"])

// country-branch: QWERTZ keyboard layout is national until CLDR keymaps exist.
const QWERTZ_COUNTRIES = new Set(["DE", "AT", "CH"])

/**
 * One supervised training record emitted to `train-errors.jsonl`.
 */
export interface CorruptionSupervisionRecord {
	readonly recordID: string
	readonly sourceCaseID: string
	readonly entityGroupID: string
	readonly linkedAliasGroupIDs: readonly string[]
	readonly addressKey: string | null
	readonly country: string
	readonly script: string
	readonly generator: "clean_control" | "deterministic" | "gemini"
	readonly perturbationKind: string
	readonly cleanAddress: string
	readonly corruptedAddress: string
	readonly tokens: readonly string[]
	readonly labels: readonly CorruptionClass[]
	readonly errorClassesPresent: readonly CorruptionClass[]
	readonly hasError: boolean
}

/**
 * Exclusion filter built solely from `dev.jsonl`, `calibration.jsonl`, and `confirm.jsonl` keys.
 */
export interface ErrorSupervisionExclusionFilter {
	readonly excludedGroups: ReadonlySet<string>
	readonly excludedFoldedTexts: ReadonlySet<string>
	readonly excludedAddressKeys: ReadonlySet<string>
	readonly splitSHA256: Readonly<Record<string, string>>
	readonly rowsScanned: Readonly<Record<string, number>>
}

/**
 * Checks whether a candidate supervision record overlaps any key in `dev`, `calibration`, or `confirm`.
 */
export function isExcludedFromSupervision(
	filter: ErrorSupervisionExclusionFilter,
	candidate: {
		entityGroupID: string
		linkedAliasGroupIDs?: readonly string[]
		addressKey?: string | null
		texts: readonly string[]
	}
): boolean {
	if (filter.excludedGroups.has(candidate.entityGroupID)) return true

	if (candidate.linkedAliasGroupIDs) {
		for (const alias of candidate.linkedAliasGroupIDs) {
			if (filter.excludedGroups.has(alias)) return true
		}
	}

	if (candidate.addressKey != null && filter.excludedAddressKeys.has(candidate.addressKey)) return true

	for (const text of candidate.texts) {
		const folded = foldCorrectionInputText(text)

		if (folded.length && filter.excludedFoldedTexts.has(folded)) return true
	}

	return false
}

function seedToUint32(seed: string): number {
	return Number.parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
}

function replaceUnitText(raw: string, unit: ByteUnit, replacement: string): string {
	return `${raw.slice(0, unit.start)}${replacement}${raw.slice(unit.end)}`
}

function removeUnitText(raw: string, unit: ByteUnit): string {
	return `${raw.slice(0, unit.start)}${raw.slice(unit.end)}`
		.replaceAll(/\s{2,}/gu, " ")
		.replaceAll(/\s+,/gu, ",")
		.trim()
}

function pickKeyboardNeighbor(ch: string, country: string, rand: () => number): string | null {
	const lower = ch.toLowerCase()

	const map = AZERTY_COUNTRIES.has(country)
		? KEYBOARD_NEIGHBORS_AZERTY
		: QWERTZ_COUNTRIES.has(country)
			? KEYBOARD_NEIGHBORS_QWERTZ
			: KEYBOARD_NEIGHBORS_QWERTY

	const neighbors = map[lower]

	if (!neighbors || !neighbors.length) return null

	const picked = neighbors[Math.floor(rand() * neighbors.length)]!

	return ch === ch.toUpperCase() && ch !== lower ? picked.toUpperCase() : picked
}

function applyTypoEdit1(raw: string, country: string, rand: () => number): string | null {
	const units = segmentByteUnits(raw).filter(
		(u) =>
			LETTER_RE.test(u.text) &&
			LATIN_ONLY_RE.test(u.text) &&
			[...u.text].length >= MIN_PERTURBABLE_WORD_LEN &&
			!ABBREVIATION_SHORT_FORMS.has(u.text.toLowerCase())
	)

	if (!units.length) return null

	const target = units[Math.floor(rand() * units.length)]!
	const chars = [...target.text]
	const idx = 1 + Math.floor(rand() * Math.max(1, chars.length - 2))
	const neighbor = pickKeyboardNeighbor(chars[idx]!, country, rand)

	if (neighbor != null) {
		chars[idx] = neighbor

		return replaceUnitText(raw, target, chars.join(""))
	}

	chars.splice(idx, 1)

	return replaceUnitText(raw, target, chars.join(""))
}

function applyTransposition(raw: string, rand: () => number): string | null {
	const units = segmentByteUnits(raw).filter(
		(u) =>
			LETTER_RE.test(u.text) &&
			LATIN_ONLY_RE.test(u.text) &&
			[...u.text].length >= MIN_PERTURBABLE_WORD_LEN &&
			!ABBREVIATION_SHORT_FORMS.has(u.text.toLowerCase())
	)

	if (!units.length) return null

	const target = units[Math.floor(rand() * units.length)]!
	const chars = [...target.text]

	for (let attempt = 0; attempt < chars.length - 1; attempt++) {
		const idx = (Math.floor(rand() * (chars.length - 1)) + attempt) % (chars.length - 1)

		if (
			chars[idx]!.toLowerCase() !== chars[idx + 1]!.toLowerCase() &&
			LETTER_RE.test(chars[idx]!) &&
			LETTER_RE.test(chars[idx + 1]!)
		) {
			const copy = chars.slice()
			const tmp = copy[idx]!

			copy[idx] = copy[idx + 1]!
			copy[idx + 1] = tmp

			return replaceUnitText(raw, target, copy.join(""))
		}
	}

	return null
}

function applyPhoneticOrOrthographic(raw: string, script: string, rand: () => number): string | null {
	if (script === "Japanese" || CJK_OR_KANA_RE.test(raw)) {
		for (const [from, to] of JAPANESE_CHOME_AND_KANA_SLIPS) {
			if (raw.includes(from)) {
				return raw.replace(from, to)
			}
		}

		let halfwidthApplied = false

		const converted = [...raw]
			.map((ch) => {
				const hw = KATAKANA_TO_HALFWIDTH[ch]

				if (hw != null) {
					halfwidthApplied = true

					return hw
				}

				return ch
			})
			.join("")

		if (halfwidthApplied && converted !== raw) return converted

		if (/\d/u.test(raw)) {
			const fullwidth = raw.replaceAll(/\d/gu, (d) => String.fromCodePoint(FULLWIDTH_DIGIT_ZERO_CODE_POINT + Number(d)))

			if (fullwidth !== raw) return fullwidth
		}
	}

	for (const [from, to] of NON_LATIN_ORTHOGRAPHIC_SLIPS) {
		if (raw.includes(from)) {
			return raw.replace(from, to)
		}
	}

	const units = segmentByteUnits(raw).filter(
		(u) => LETTER_RE.test(u.text) && LATIN_ONLY_RE.test(u.text) && [...u.text].length >= MIN_PERTURBABLE_WORD_LEN
	)

	const startIdx = units.length ? Math.floor(rand() * units.length) : 0

	for (let offset = 0; offset < units.length; offset++) {
		const unit = units[(startIdx + offset) % units.length]!

		for (const [pattern, replacement] of LATIN_PHONETIC_RULES) {
			if (pattern.test(unit.text)) {
				const mutated = unit.text.replace(pattern, replacement)

				if (mutated.toLowerCase() !== unit.text.toLowerCase()) {
					return replaceUnitText(raw, unit, mutated)
				}
			}
		}
	}

	return null
}

function applyOmittedSuffix(raw: string): string | null {
	const units = segmentByteUnits(raw)

	for (let i = units.length - 1; i >= 1; i--) {
		const unit = units[i]!

		if (THOROUGHFARE_SUFFIX_TOKENS.has(unit.text.toLowerCase())) {
			const candidate = removeUnitText(raw, unit)

			if (candidate.length >= MIN_OMITTED_RESULT_LEN && candidate !== raw) return candidate
		}
	}

	return null
}

function applyOmittedDirectional(raw: string): string | null {
	const units = segmentByteUnits(raw)

	for (const unit of units) {
		if (DIRECTIONAL_TOKENS.has(unit.text.toLowerCase())) {
			const candidate = removeUnitText(raw, unit)

			if (candidate.length >= MIN_OMITTED_RESULT_LEN && candidate !== raw) return candidate
		}
	}

	return null
}

function applyWrongPostcode(
	raw: string,
	expectedComponents: ExpectedComponents | null | undefined,
	rand: () => number
): string | null {
	const expectedPostcodes = extractExpectedTokenSet(expectedComponents, "postcode")
	const units = segmentByteUnits(raw)

	const postcodeUnit = units.find(
		(u) => expectedPostcodes.has(foldCorrectionInputText(u.text)) || /^\d{4,6}$/u.test(u.text)
	)

	if (postcodeUnit == null) return null

	const text = postcodeUnit.text
	const mode = rand()

	if (mode < OCR_POSTCODE_PROBABILITY) {
		for (let i = 0; i < text.length; i++) {
			const mapped = OCR_DIGIT_MAP[text[i]!]

			if (mapped != null) {
				const mutated = `${text.slice(0, i)}${mapped}${text.slice(i + 1)}`

				return replaceUnitText(raw, postcodeUnit, mutated)
			}
		}
	}

	for (let i = text.length - 1; i >= 0; i--) {
		if (/\d/u.test(text[i]!)) {
			const nextDigit = String((Number(text[i]!) + 1 + Math.floor(rand() * 8)) % 10)
			const mutated = `${text.slice(0, i)}${nextDigit}${text.slice(i + 1)}`

			if (mutated !== text) return replaceUnitText(raw, postcodeUnit, mutated)
		}
	}

	return null
}

function applyAdjacentSuburbSwap(
	raw: string,
	expectedComponents: ExpectedComponents | null | undefined,
	countryLocalities: readonly string[],
	rand: () => number
): string | null {
	if (!countryLocalities.length) return null

	const rawLoc = expectedComponents?.locality ?? expectedComponents?.dependent_locality
	const currentLocality = typeof rawLoc === "string" ? rawLoc.trim() : Array.isArray(rawLoc) ? rawLoc[0]?.trim() : null

	if (!currentLocality || currentLocality.length < MIN_LOCALITY_CHARS) return null

	const locIdx = raw.indexOf(currentLocality)

	if (locIdx === -1) return null

	const currentFolded = foldCorrectionInputText(currentLocality)

	for (let attempt = 0; attempt < MAX_SUBURB_SWAP_ATTEMPTS; attempt++) {
		const alt = countryLocalities[Math.floor(rand() * countryLocalities.length)]!

		if (foldCorrectionInputText(alt) !== currentFolded && alt.length >= MIN_LOCALITY_CHARS) {
			return `${raw.slice(0, locIdx)}${alt}${raw.slice(locIdx + currentLocality.length)}`
		}
	}

	return null
}

function applyMalformedOrAmbiguous(raw: string, rand: () => number): string | null {
	const units = segmentByteUnits(raw)

	if (units.length < 2) return null

	const mode = rand()

	if (mode < 0.5) {
		for (let i = 0; i < units.length - 1; i++) {
			const left = units[i]!
			const right = units[i + 1]!

			if (
				right.start > left.end &&
				LETTER_RE.test(left.text) &&
				LETTER_RE.test(right.text) &&
				!CJK_OR_KANA_RE.test(left.text)
			) {
				return `${raw.slice(0, left.end)}${raw.slice(right.start)}`
			}
		}
	}

	const mid = units[Math.floor(units.length / 2)]!
	const noise = mode < MALFORMED_SLASH_NOISE_THRESHOLD ? " /// " : " ?? "

	return `${raw.slice(0, mid.end)}${noise}${raw.slice(mid.end).trimStart()}`
}

function applyValidAbbreviationRewrite(raw: string): string | null {
	const replacements: ReadonlyArray<readonly [RegExp, string]> = [
		[/\bStreet\b/u, "St"],
		[/\bAvenue\b/u, "Ave"],
		[/\bRoad\b/u, "Rd"],
		[/\bDrive\b/u, "Dr"],
		[/\bBoulevard\b/u, "Blvd"],
		[/\bNorth\b/u, "N"],
		[/\bSouth\b/u, "S"],
		[/\bEast\b/u, "E"],
		[/\bWest\b/u, "W"],
	]

	for (const [pattern, abbr] of replacements) {
		if (pattern.test(raw)) {
			return raw.replace(pattern, abbr)
		}
	}

	return null
}

/**
 * Generates a balanced deterministic error-supervision dataset strictly from `trainCases`.
 *
 * Labels every token via {@linkcode alignCorruptionTokenLabels} and drops held-out collisions.
 */
export function generateDeterministicCorruptions(
	trainCases: readonly CorrectionEvalCase[],
	options: {
		exclusionFilter?: ErrorSupervisionExclusionFilter | null
		targetPerErrorClass?: number
		cleanControlTarget?: number
		seed?: string
	} = {}
): {
	records: CorruptionSupervisionRecord[]
	droppedByExclusionCount: number
	classTokenCounts: Record<CorruptionClass, number>
	recordsByPerturbation: Record<string, number>
} {
	const targetPerErrorClass = options.targetPerErrorClass ?? 2500
	const cleanControlTarget = options.cleanControlTarget ?? 6000
	const seed = options.seed ?? "corruption-supervision-v2-2026-12-22"
	const rand = mulberry32(seedToUint32(seed))
	const filter = options.exclusionFilter ?? null

	let droppedByExclusionCount = 0

	const eligibleTrain: CorrectionEvalCase[] = []
	const localitiesByCountry = new Map<string, string[]>()
	const seenLocalityByCountry = new Map<string, Set<string>>()

	for (const item of trainCases) {
		if (
			filter != null &&
			isExcludedFromSupervision(filter, {
				entityGroupID: item.entityGroupID,
				linkedAliasGroupIDs: item.linkedAliasGroupIDs,
				addressKey: item.addressKey,
				texts: [item.input],
			})
		) {
			droppedByExclusionCount += 1

			continue
		}

		eligibleTrain.push(item)

		const rawLoc = item.expectedComponents?.locality ?? item.expectedComponents?.dependent_locality
		const loc = typeof rawLoc === "string" ? rawLoc.trim() : Array.isArray(rawLoc) ? rawLoc[0]?.trim() : null

		if (loc && loc.length >= MIN_LOCALITY_CHARS && LETTER_RE.test(loc)) {
			const cc = item.country.toUpperCase()
			let seenSet = seenLocalityByCountry.get(cc)

			if (seenSet == null) {
				seenSet = new Set()
				seenLocalityByCountry.set(cc, seenSet)
				localitiesByCountry.set(cc, [])
			}

			const foldedLoc = foldCorrectionInputText(loc)

			if (foldedLoc.length && !seenSet.has(foldedLoc)) {
				seenSet.add(foldedLoc)
				localitiesByCountry.get(cc)!.push(loc)
			}
		}
	}

	const orderedTrain = [...eligibleTrain]
		.map((item) => ({ item, order: sha256Hex(`${seed}|${item.caseID}`) }))
		.toSorted((left, right) => left.order.localeCompare(right.order))
		.map((entry) => entry.item)

	const records: CorruptionSupervisionRecord[] = []
	const seenRecordKeys = new Set<string>()
	const recordsByPerturbation: Record<string, number> = {}

	const classTokenCounts = Object.fromEntries(CORRUPTION_CLASS_NAMES.map((c) => [c, 0])) as Record<
		CorruptionClass,
		number
	>

	const errorClassRecordCounts: Record<string, number> = {
		[CorruptionClass.TypoEdit1]: 0,
		[CorruptionClass.Transposition]: 0,
		[CorruptionClass.PhoneticOrOrthographic]: 0,
		[CorruptionClass.OmittedSuffix]: 0,
		[CorruptionClass.OmittedDirectional]: 0,
		[CorruptionClass.WrongPostcode]: 0,
		[CorruptionClass.AdjacentSuburb]: 0,
		[CorruptionClass.MalformedOrAmbiguous]: 0,
	}

	const pushRecord = (params: {
		sourceCase: CorrectionEvalCase
		generator: "clean_control" | "deterministic" | "gemini"
		perturbationKind: string
		corruptedAddress: string
		requireErrorClass?: CorruptionClass
		requireClean?: boolean
	}): boolean => {
		const corrupted = params.corruptedAddress.trim()

		if (!corrupted.length) return false

		if (
			filter != null &&
			isExcludedFromSupervision(filter, {
				entityGroupID: params.sourceCase.entityGroupID,
				linkedAliasGroupIDs: params.sourceCase.linkedAliasGroupIDs,
				addressKey: params.sourceCase.addressKey,
				texts: [params.sourceCase.input, corrupted],
			})
		) {
			droppedByExclusionCount += 1

			return false
		}

		const dedupeKey = `${params.sourceCase.caseID}|${params.perturbationKind}|${corrupted}`

		if (seenRecordKeys.has(dedupeKey)) return false

		const isExonymOrTranslit =
			params.requireClean === true &&
			(params.sourceCase.category === CorrectionCategory.Transliterated ||
				params.sourceCase.category === CorrectionCategory.Colloquial)

		const aligned = alignCorruptionTokenLabels({
			cleanAddress: params.sourceCase.input,
			corruptedAddress: corrupted,
			country: params.sourceCase.country,
			script: params.sourceCase.script,
			expectedComponents: params.sourceCase.expectedComponents,
			isValidExonymOrTransliteration: isExonymOrTranslit,
		})

		if (params.requireClean && aligned.hasError) return false

		if (params.requireErrorClass != null && !aligned.errorClassesPresent.includes(params.requireErrorClass)) {
			return false
		}

		seenRecordKeys.add(dedupeKey)
		const digest = sha256Hex(dedupeKey).slice(0, 12)

		records.push({
			recordID: `corr-sup:${params.generator}:${params.perturbationKind}:${digest}`,
			sourceCaseID: params.sourceCase.caseID,
			entityGroupID: params.sourceCase.entityGroupID,
			linkedAliasGroupIDs: [...params.sourceCase.linkedAliasGroupIDs],
			addressKey: params.sourceCase.addressKey,
			country: params.sourceCase.country,
			script: aligned.script,
			generator: params.generator,
			perturbationKind: params.perturbationKind,
			cleanAddress: aligned.cleanAddress,
			corruptedAddress: aligned.corruptedAddress,
			tokens: aligned.tokens.map((t) => t.text),
			labels: aligned.labels,
			errorClassesPresent: aligned.errorClassesPresent,
			hasError: aligned.hasError,
		})

		recordsByPerturbation[params.perturbationKind] = (recordsByPerturbation[params.perturbationKind] ?? 0) + 1

		for (const label of aligned.labels) {
			classTokenCounts[label] += 1
		}

		if (params.requireErrorClass != null) {
			errorClassRecordCounts[params.requireErrorClass] = (errorClassRecordCounts[params.requireErrorClass] ?? 0) + 1
		}

		return true
	}

	let cleanControlsAdded = 0
	let nonLatinControlsAdded = 0
	let exonymControlsAdded = 0
	let abbrControlsAdded = 0

	const perValidQuota = Math.ceil(cleanControlTarget / 4)

	for (const item of orderedTrain) {
		if (cleanControlsAdded >= cleanControlTarget) break

		if (
			item.category === CorrectionCategory.Transliterated &&
			exonymControlsAdded < perValidQuota &&
			pushRecord({
				sourceCase: item,
				generator: "clean_control",
				perturbationKind: "valid_exonym_control",
				corruptedAddress: item.input,
				requireClean: true,
			})
		) {
			exonymControlsAdded += 1
			cleanControlsAdded += 1

			continue
		}

		if (item.category !== CorrectionCategory.Clean) continue

		if (
			item.script !== "Latin" &&
			item.script !== "Numeric" &&
			nonLatinControlsAdded < perValidQuota &&
			pushRecord({
				sourceCase: item,
				generator: "clean_control",
				perturbationKind: "valid_non_latin_control",
				corruptedAddress: item.input,
				requireClean: true,
			})
		) {
			nonLatinControlsAdded += 1
			cleanControlsAdded += 1

			continue
		}

		if (abbrControlsAdded < perValidQuota) {
			const abbr = applyValidAbbreviationRewrite(item.input)

			if (
				abbr != null &&
				pushRecord({
					sourceCase: item,
					generator: "clean_control",
					perturbationKind: "valid_abbreviation_control",
					corruptedAddress: abbr,
					requireClean: true,
				})
			) {
				abbrControlsAdded += 1
				cleanControlsAdded += 1

				continue
			}
		}

		if (
			cleanControlsAdded < cleanControlTarget &&
			pushRecord({
				sourceCase: item,
				generator: "clean_control",
				perturbationKind: "clean_identity_control",
				corruptedAddress: item.input,
				requireClean: true,
			})
		) {
			cleanControlsAdded += 1
		}
	}

	const generators: ReadonlyArray<{
		errorClass: CorruptionClass
		kind: string
		apply: (item: CorrectionEvalCase) => string | null
	}> = [
		{
			errorClass: CorruptionClass.TypoEdit1,
			kind: "typo_edit1_keyboard",
			apply: (item) => applyTypoEdit1(item.input, item.country, rand),
		},
		{
			errorClass: CorruptionClass.Transposition,
			kind: "transposition_adjacent",
			apply: (item) => applyTransposition(item.input, rand),
		},
		{
			errorClass: CorruptionClass.PhoneticOrOrthographic,
			kind: "phonetic_or_orthographic",
			apply: (item) => applyPhoneticOrOrthographic(item.input, item.script, rand),
		},
		{
			errorClass: CorruptionClass.OmittedSuffix,
			kind: "omitted_suffix",
			apply: (item) => applyOmittedSuffix(item.input),
		},
		{
			errorClass: CorruptionClass.OmittedDirectional,
			kind: "omitted_directional",
			apply: (item) => applyOmittedDirectional(item.input),
		},
		{
			errorClass: CorruptionClass.WrongPostcode,
			kind: "wrong_postcode_ocr_or_digit",
			apply: (item) => applyWrongPostcode(item.input, item.expectedComponents, rand),
		},
		{
			errorClass: CorruptionClass.AdjacentSuburb,
			kind: "adjacent_suburb_swap",
			apply: (item) =>
				applyAdjacentSuburbSwap(
					item.input,
					item.expectedComponents,
					localitiesByCountry.get(item.country.toUpperCase()) ?? [],
					rand
				),
		},
		{
			errorClass: CorruptionClass.MalformedOrAmbiguous,
			kind: "malformed_or_ambiguous",
			apply: (item) => applyMalformedOrAmbiguous(item.input, rand),
		},
	]

	for (const gen of generators) {
		for (const item of orderedTrain) {
			if ((errorClassRecordCounts[gen.errorClass] ?? 0) >= targetPerErrorClass) break

			if (item.category !== CorrectionCategory.Clean) continue

			const corrupted = gen.apply(item)

			if (corrupted == null || corrupted === item.input) continue

			pushRecord({
				sourceCase: item,
				generator: "deterministic",
				perturbationKind: gen.kind,
				corruptedAddress: corrupted,
				requireErrorClass: gen.errorClass,
			})
		}
	}

	return {
		records,
		droppedByExclusionCount,
		classTokenCounts,
		recordsByPerturbation,
	}
}
