// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Readers for checked-in repository evaluation sets under `data/eval/`.
 */

import { resolveCountryISO2 } from "@mailwoman/codex/country/country"
import { COUNTRY_WRITTEN_SCRIPTS, type WrittenScriptCode } from "@mailwoman/codex/country/writing-systems"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import type { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	type AcceptableFieldChange,
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	FieldChangeKind,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

/**
 * Inventory record for one input source inspected during loading.
 */
export interface LoadedSourceSummary {
	source: string
	path: string
	loaded: boolean
	rowsLoaded: number
	reason: string | null
}

const SCRIPT_TO_ISO15924: Readonly<Record<string, readonly WrittenScriptCode[]>> = {
	Latin: ["Latn"],
	Cyrillic: ["Cyrl"],
	Arabic: ["Arab"],
	Han: ["Hani"],
	Japanese: ["Hira", "Kana", "Hani"],
	Hangul: ["Hang"],
	Devanagari: ["Deva"],
	Bengali: ["Beng"],
	Tamil: ["Taml"],
	Telugu: ["Telu"],
	Gujarati: ["Gujr"],
	Kannada: ["Knda"],
	Malayalam: ["Mlym"],
	Gurmukhi: ["Guru"],
	Greek: ["Grek"],
	Hebrew: ["Hebr"],
	Thai: ["Thai"],
	Armenian: ["Armn"],
	Georgian: ["Geor"],
}

/**
 * Returns whether the detected script falls outside the country's CLDR written scripts.
 */
export function isForeignScriptForCountry(country: string, script: string): boolean {
	if (script === "Other" || script === "Numeric") return false

	const official = COUNTRY_WRITTEN_SCRIPTS[country.toUpperCase()]

	if (official == null || !official.length) return false

	const codes = SCRIPT_TO_ISO15924[script]

	if (codes == null) return false

	return !codes.some((code) => official.includes(code))
}

/**
 * Resolves a country name or code to an uppercase ISO-3166 alpha-2 code, or `"ZZ"`.
 */
export function resolveCorrectionCountryISO2(raw: string | null | undefined): string {
	if (raw == null) return "ZZ"

	const trimmed = raw.trim()

	if (!trimmed.length) return "ZZ"

	const resolved = resolveCountryISO2(trimmed)

	if (resolved != null) return resolved.toUpperCase()

	if (/^[A-Za-z]{2}$/u.test(trimmed)) return trimmed.toUpperCase()

	return "ZZ"
}

function countryFromLocale(locale: string | null | undefined): string {
	if (locale == null) return "ZZ"

	const parts = locale.split(/[-_]/u)
	const region = parts.at(-1)

	return region != null && /^[A-Za-z]{2}$/u.test(region) ? region.toUpperCase() : "ZZ"
}

interface JPOvertureRow {
	text?: string
	postcode?: string
	muni?: string
	muni_romaji?: string
	pref?: string
}

interface MultiScriptRow {
	raw?: string
	country?: string
	notes?: string
}

interface FalsehoodRow {
	input?: string
	locale?: string
	components?: ExpectedComponents
	expected?: ExpectedComponents
	falsehood?: string
	conflict?: boolean
}

interface ExternalStressRow {
	raw?: string
	components?: ExpectedComponents
	class?: string
}

async function loadJPOvertureGold(
	repoRoot: PathBuilder,
	japanISO2: string
): Promise<{ cases: CorrectionEvalCase[]; summary: LoadedSourceSummary }> {
	const jpPath = repoRoot("data", "eval", "external", "jp-overture-gold.jsonl")

	if (!(await pathExists(jpPath))) {
		return {
			cases: [],
			summary: {
				source: "jp-overture-gold",
				path: jpPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	const rows = await Array.fromAsync(JSONSpliterator.fromAsync<JPOvertureRow>(jpPath))
	const cases: CorrectionEvalCase[] = []

	for (const [index, row] of rows.entries()) {
		const input = row.text?.trim() ?? ""

		if (!input.length) continue

		const script = classifyAddressScript(input)

		const components: ExpectedComponents = {
			...(row.postcode != null ? { postcode: row.postcode } : {}),
			...(row.pref != null ? { region: row.pref } : {}),
			...(row.muni != null ? { locality: row.muni } : {}),
		}

		const entityGroupID = `jp-overture:${row.postcode ?? index}:${row.muni ?? index}`

		cases.push({
			caseID: `jp-overture-gold:${index}`,
			source: "jp-overture-gold",
			input,
			country: japanISO2,
			script,
			category: CorrectionCategory.Clean,
			entityGroupID,
			linkedAliasGroupIDs: row.muni_romaji != null ? [`jp-muni:${row.postcode ?? ""}:${row.muni_romaji}`] : [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: Object.keys(components).length ? components : null,
			addressKey: canonicalCorrectionAddressKey({ country: japanISO2, components }),
			atlas_searchable: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: row.muni_romaji != null ? `romaji=${row.muni_romaji}` : null,
		})
	}

	return {
		cases,
		summary: {
			source: "jp-overture-gold",
			path: jpPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

async function loadMultiScriptSeed(repoRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
}> {
	const multiScriptPath = repoRoot("data", "eval", "multi-script", "v0.5.0-a0.jsonl")

	if (!(await pathExists(multiScriptPath))) {
		return {
			cases: [],
			summary: {
				source: "multi-script-v0.5.0",
				path: multiScriptPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	const rows = await Array.fromAsync(JSONSpliterator.fromAsync<MultiScriptRow>(multiScriptPath))
	const cases: CorrectionEvalCase[] = []

	for (const [index, row] of rows.entries()) {
		const input = row.raw?.trim() ?? ""

		if (!input.length) continue

		const country = resolveCorrectionCountryISO2(row.country)
		const script = classifyAddressScript(input)

		cases.push({
			caseID: `multi-script-v0.5.0:${index}`,
			source: "multi-script-v0.5.0",
			input,
			country,
			script,
			category: isForeignScriptForCountry(country, script)
				? CorrectionCategory.Transliterated
				: CorrectionCategory.Clean,
			entityGroupID: `multi-script-v0.5.0:${index}`,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: null,
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: row.notes ?? null,
		})
	}

	return {
		cases,
		summary: {
			source: "multi-script-v0.5.0",
			path: multiScriptPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

async function loadFalsehoodSets(repoRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summaries: LoadedSourceSummary[]
}> {
	const files: Array<{ filename: string; source: string; category: CorrectionCategory }> = [
		{
			filename: "postcode-city-conflicts.jsonl",
			source: "falsehoods-postcode-city-conflicts",
			category: CorrectionCategory.MixedError,
		},
		{ filename: "streets.jsonl", source: "falsehoods-streets", category: CorrectionCategory.Colloquial },
		{ filename: "numbers.jsonl", source: "falsehoods-numbers", category: CorrectionCategory.Colloquial },
		{ filename: "postcodes.jsonl", source: "falsehoods-postcodes", category: CorrectionCategory.Clean },
	]

	const cases: CorrectionEvalCase[] = []
	const summaries: LoadedSourceSummary[] = []

	for (const file of files) {
		const filePath = repoRoot("data", "eval", "falsehoods", file.filename)

		if (!(await pathExists(filePath))) {
			summaries.push({
				source: file.source,
				path: filePath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			})

			continue
		}

		const rows = await Array.fromAsync(JSONSpliterator.fromAsync<FalsehoodRow>(filePath))
		let loadedCount = 0

		for (const [index, row] of rows.entries()) {
			const input = row.input?.trim() ?? ""

			if (!input.length) continue

			const country = countryFromLocale(row.locale)
			const script = classifyAddressScript(input)
			const components = row.components ?? row.expected ?? null

			const acceptableFieldChanges: AcceptableFieldChange[] =
				row.conflict === true ? [{ field: "postcode", from: null, to: null, kind: FieldChangeKind.PostcodeRepair }] : []

			cases.push({
				caseID: `${file.source}:${index}`,
				source: file.source,
				input,
				country,
				script,
				category: file.category,
				entityGroupID: `${file.source}:${index}`,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [],
				expectAbstain: false,
				acceptableFieldChanges,
				expectedComponents: components,
				addressKey: canonicalCorrectionAddressKey({ country, components }),
				atlas_searchable: AtlasSearchableStatus.Unverified,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unknown,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: row.falsehood ?? null,
			})

			loadedCount += 1
		}

		summaries.push({
			source: file.source,
			path: filePath.toString(),
			loaded: true,
			rowsLoaded: loadedCount,
			reason: null,
		})
	}

	return { cases, summaries }
}

async function loadExternalSyntheticStress(repoRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summaries: LoadedSourceSummary[]
}> {
	const files: Array<{ filename: string; source: string }> = [
		{ filename: "punctuation-stress.jsonl", source: "punctuation-stress" },
		{ filename: "glue-rows-perturb.jsonl", source: "glue-rows-perturb" },
	]

	const cases: CorrectionEvalCase[] = []
	const summaries: LoadedSourceSummary[] = []

	for (const file of files) {
		const filePath = repoRoot("data", "eval", "external", file.filename)

		if (!(await pathExists(filePath))) {
			summaries.push({
				source: file.source,
				path: filePath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			})

			continue
		}

		const rows = await Array.fromAsync(JSONSpliterator.fromAsync<ExternalStressRow>(filePath))
		let loadedCount = 0

		for (const [index, row] of rows.entries()) {
			const input = row.raw?.trim() ?? ""

			if (!input.length) continue

			const components = row.components ?? null
			const country = typeof components?.country === "string" ? resolveCorrectionCountryISO2(components.country) : "ZZ"
			const script = classifyAddressScript(input)

			cases.push({
				caseID: `${file.source}:${index}`,
				source: file.source,
				input,
				country,
				script,
				category: CorrectionCategory.SyntheticStress,
				entityGroupID: `${file.source}:${index}`,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: components,
				addressKey: canonicalCorrectionAddressKey({ country, components }),
				atlas_searchable: AtlasSearchableStatus.Unverified,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unknown,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: row.class != null ? `class=${row.class}` : null,
			})

			loadedCount += 1
		}

		summaries.push({
			source: file.source,
			path: filePath.toString(),
			loaded: true,
			rowsLoaded: loadedCount,
			reason: null,
		})
	}

	return { cases, summaries }
}

/**
 * Loads checked-in evaluation datasets under `<repoRoot>/data/eval/`.
 */
export async function loadRepoEvalCases(repoRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summaries: LoadedSourceSummary[]
}> {
	const japanISO2 = resolveCorrectionCountryISO2("Japan")

	const [jp, multiScript, falsehoods, stress] = await Promise.all([
		loadJPOvertureGold(repoRoot, japanISO2),
		loadMultiScriptSeed(repoRoot),
		loadFalsehoodSets(repoRoot),
		loadExternalSyntheticStress(repoRoot),
	])

	return {
		cases: [...jp.cases, ...multiScript.cases, ...falsehoods.cases, ...stress.cases],
		summaries: [jp.summary, multiScript.summary, ...falsehoods.summaries, ...stress.summaries],
	}
}
