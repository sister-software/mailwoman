// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads the `ResolveOpts` arms that the same-data `knob` phase replays from a JSON file.
 *
 *   The reader rejects unknown keys and mistyped values.
 *   Otherwise a misspelled option would produce a column identical to the production arm
 *   and look like an option with no effect.
 */

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import type { ResolveOpts } from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/core/values/json"

/**
 * The JSON value type a knob arm may set for an option.
 *
 * `null` marks an option that JSON cannot express, such as a function or a map.
 */
type KnobOptionKind = "number" | "boolean" | "string" | "string[]" | "weak-resolution" | "default-country" | null

/**
 * The JSON type of every `ResolveOpts` field.
 *
 * The `satisfies` clause makes a new `ResolveOpts` field a compile error until it is added here.
 */
const KNOB_OPTION_KINDS = {
	maxLookups: "number",
	minWinningScore: "number",
	candidatesPerLookup: "number",
	defaultCountry: "default-country",
	fuzzyCountryScope: "string",
	bias: null,
	parentFallback: "boolean",
	placetypeMap: null,
	locale: "string",
	anchorPosterior: null,
	anchorWeight: "number",
	softCountryWeight: "number",
	parentPlace: null,
	capitalLevel: null,
	hardCountry: "string",
	addressPoints: null,
	addressPointBboxFallback: "boolean",
	interpolation: null,
	interpolationRadiusCalibration: "number",
	streetCentroids: null,
	streetCountryHints: "string[]",
	spanRescore: "boolean",
	spanRescoreThresholdKm: "number",
	isVenueCategoryWord: null,
	landmarks: null,
	osmPlaces: null,
	writtenInput: "string",
	spanRescoreWeakResolution: "weak-resolution",
	postalCompoundRecovery: "boolean",
	postcodeConsistency: "boolean",
	postcodeConsistencyThresholdKm: "number",
	postcodeConsistencyMaxMoveKm: "number",
	postcodeCountryCoherence: "boolean",
	postcodeCountryCoherenceThresholdKm: "number",
	postcodeShapeCoherence: "boolean",
	postcodeContainmentCoherence: "boolean",
	postcodePrefixPrior: "boolean",
	postcodeFormatCountries: "string[]",
	postcodePrefixIndex: null,
	adminCoherence: "boolean",
	includeAncestors: "boolean",
	adminContainmentRerank: "boolean",
	dependentLocalityContainment: "boolean",
	countyDesignatorFallback: "boolean",
	formerDivisions: "boolean",
	formerDivisionLookup: null,
	scopeCountryRetrieval: "boolean",
	siblingLocalityContainment: "boolean",
	extentAdminWinner: "boolean",
	outcome: null,
	traceSink: null,
	diagnoseUnreachable: "boolean",
} as const satisfies Record<keyof Required<ResolveOpts>, KnobOptionKind>

const WEAK_RESOLUTION_READINGS = new Set(["score", "containment", "either"])

/**
 * One knob arm, with its column label and the options it replays with.
 */
export interface KnobArm {
	label: string
	opts: ResolveOpts
}

function matchesKind(value: unknown, kind: Exclude<KnobOptionKind, null>): boolean {
	switch (kind) {
		case "number":
			return typeof value === "number" && Number.isFinite(value)
		case "boolean":
			return typeof value === "boolean"
		case "string":
			return typeof value === "string"
		case "string[]":
			return Array.isArray(value) && value.every((entry) => typeof entry === "string")
		case "weak-resolution":
			return typeof value === "string" && WEAK_RESOLUTION_READINGS.has(value)
		case "default-country": {
			if (typeof value !== "object" || !value) return false
			const { country, source, strength } = value as { country?: unknown; source?: unknown; strength?: unknown }

			return (
				typeof country === "string" &&
				(source === "caller" || source === "inferred") &&
				(strength == null || strength === "hard" || strength === "soft")
			)
		}
	}
}

/**
 * Validates a parsed arms file.
 *
 * The file must be a non-empty array of `{ "label": string, "opts": { … } }` entries with distinct labels.
 *
 * @throws When an entry is malformed, a label repeats, an option is unknown
 * or inexpressible in JSON, or a value has the wrong type.
 * The message identifies the arm and the option.
 */
export function parseKnobArms(value: unknown, source = "arms file"): KnobArm[] {
	if (!Array.isArray(value) || !value.length) {
		throw new Error(`${source}: expected a non-empty array of { "label", "opts" } arms`)
	}

	const labels = new Set<string>()

	return value.map((entry: unknown, index) => {
		if (typeof entry !== "object" || !entry || Array.isArray(entry)) {
			throw new Error(`${source}: arm ${index} is not an object`)
		}

		const { label, opts } = entry as { label?: unknown; opts?: unknown }

		if (typeof label !== "string" || !label) {
			throw new Error(`${source}: arm ${index} has no string "label"`)
		}

		if (labels.has(label)) throw new Error(`${source}: arm label "${label}" appears twice`)

		labels.add(label)

		if (typeof opts !== "object" || !opts || Array.isArray(opts)) {
			throw new Error(`${source}: arm "${label}" has no "opts" object`)
		}

		for (const [key, optionValue] of Object.entries(opts)) {
			if (!Object.hasOwn(KNOB_OPTION_KINDS, key)) {
				throw new Error(`${source}: arm "${label}" sets "${key}", which is not a ResolveOpts field`)
			}

			const kind = KNOB_OPTION_KINDS[key as keyof typeof KNOB_OPTION_KINDS]

			if (!kind) {
				throw new Error(`${source}: arm "${label}" sets "${key}", which a JSON arms file cannot express`)
			}

			if (!matchesKind(optionValue, kind)) {
				throw new Error(`${source}: arm "${label}" sets "${key}" to ${stringifyJSON(optionValue)}; expected ${kind}`)
			}
		}

		return { label, opts: opts as ResolveOpts }
	})
}

/**
 * Reads and validates a knob arms file.
 */
export async function readKnobArms(path: string): Promise<KnobArm[]> {
	return parseKnobArms(await readLocalJSONFile<unknown>(path), path)
}
