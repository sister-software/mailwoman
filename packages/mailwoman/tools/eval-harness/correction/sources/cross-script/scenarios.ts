// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Scenario emitters for the zero-ODbL `v4-cross-script` evaluation pool.
 *
 * Generates the five visitor scenarios and non-Latin cross-script sets.
 * Also emits multi-edit Latin repairs and clean controls from permissive WOF records.
 */

import {
	AtlasSearchableStatus,
	classifyAddressScript,
	CorrectionCategory,
	type CorrectionEvalCase,
	FieldChangeKind,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import {
	buildHanFoldVariant,
	CHINESE_WESTERN_VENUES,
	ENGLISH_ASIAN_VENUES,
	perturbArabicName,
	perturbCyrillicName,
	perturbDevanagariName,
	perturbHangulJamo,
	perturbJapaneseRomanization,
	perturbKatakanaExonym,
	perturbLatinMultiEdit,
	perturbTaiwanRomanization,
} from "#tools/eval-harness/correction/sources/cross-script/perturb"

/**
 * Evaluation scenarios covered by `v4-cross-script`.
 */
const CrossScriptScenario = {
	ChineseVenueInWestern: "chinese_venue_in_western",
	EnglishVenueInJPTW: "english_venue_in_jp_tw",
	USJaJpan: "us_ja_jpan",
	JPEnLatn: "jp_en_latn",
	ZHHantHansAndTWRomanization: "zh_hant_hans_and_tw_romanization",
	ArabicCrossScript: "arabic_cross_script",
	CyrillicCrossScript: "cyrillic_cross_script",
	HangulCrossScript: "hangul_cross_script",
	DevanagariCrossScript: "devanagari_cross_script",
	MultiEditLatin: "multi_edit_latin",
	CleanControl: "clean_control",
} as const

type CrossScriptScenario = (typeof CrossScriptScenario)[keyof typeof CrossScriptScenario]

/**
 * Permissive Who's On First administrative place with its recorded WOF aliases.
 */
export interface WOFPlaceWithAliases {
	readonly id: number
	readonly canon: string
	readonly placetype: string
	readonly country: string
	readonly lat: number
	readonly lon: number
	readonly parentName: string | null
	readonly aliases: Array<{ readonly name: string; readonly language: string; readonly script: string }>
}

/**
 * Callback that validates, deduplicates, and appends one cross-script evaluation case.
 */
export type PushCrossScriptCase = (
	item: Omit<CorrectionEvalCase, "script" | "addressKey"> & {
		readonly scenario: CrossScriptScenario
		readonly addressKey?: string | null
	}
) => boolean

/**
 * Loader returning candidate WOF places for one country, excluding already-used WOF IDs.
 */
type LoadWOFPlacesForCountry = (country: string, limit: number) => WOFPlaceWithAliases[]

// Minimum character lengths keep perturbations distinct from short ambiguous toponyms.
const MIN_KATAKANA_ALIAS_LENGTH = 4
const MIN_ROMAN_ALIAS_LENGTH = 4
const MIN_WESTERN_VENUE_CANON_LENGTH = 6
const MIN_NATIVE_SCRIPT_ALIAS_LENGTH = 3
const MIN_MULTI_EDIT_LATIN_LENGTH = 7

// Mix 30% direct katakana exonyms with 70% noisy katakana transliterations.
const DIRECT_EXONYM_CYCLE_MOD = 10
const DIRECT_EXONYM_NOISY_START = 3

// Mix 75% native-script typos with 25% Latin romanization typos per non-Latin pool.
const LATIN_QUERY_CYCLE_MOD = 4
const LATIN_QUERY_CYCLE_TARGET = 3

function componentTagForPlacetype(placetype: string): "locality" | "region" | "subregion" {
	if (placetype === "region") {
		return "region"
	}

	if (placetype === "county") {
		return "subregion"
	}

	return "locality"
}

function emitUSJaJpan(loadPlaces: LoadWOFPlacesForCountry, pushCase: PushCrossScriptCase, quota: number): void {
	const usPlaces = loadPlaces("US", 9000)
	let count = 0

	for (let i = 0; i < usPlaces.length && count < quota; i++) {
		const place = usPlaces[i]!

		const jaAlias = place.aliases.find(
			(alias) =>
				(alias.language === "jpn" || alias.language === "ja") &&
				classifyAddressScript(alias.name) === "Japanese" &&
				alias.name.length >= MIN_KATAKANA_ALIAS_LENGTH
		)

		if (!jaAlias) {
			continue
		}

		const useNoisy = count % DIRECT_EXONYM_CYCLE_MOD >= DIRECT_EXONYM_NOISY_START
		const surface = useNoisy ? (perturbKatakanaExonym(jaAlias.name, i) ?? jaAlias.name) : jaAlias.name
		const qualifier = place.parentName && place.parentName !== place.canon ? `, ${place.parentName}` : ", US"
		const input = `${surface}${qualifier}`
		const tag = componentTagForPlacetype(place.placetype)
		const recID = `wof:${place.id}`

		const accepted = pushCase({
			scenario: CrossScriptScenario.USJaJpan,
			caseID: `v4-cross-script:us-ja:${place.id}`,
			source: useNoisy ? "wof-cross-script-noisy" : "wof-cross-script-exonym",
			input,
			country: "US",
			category: CorrectionCategory.Transliterated,
			entityGroupID: recID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [recID],
			expectAbstain: false,
			acceptableFieldChanges: [{ field: tag, from: surface, to: place.canon, kind: FieldChangeKind.Transliteration }],
			expectedComponents: {
				[tag]: place.canon,
				...(place.parentName && tag !== "region" ? { region: place.parentName } : {}),
			},
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:alias=${jaAlias.name}`,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
			notes: `scenario=${CrossScriptScenario.USJaJpan}; kind=${useNoisy ? "noisy_katakana" : "direct_exonym"}; canon=${place.canon}`,
		})

		if (accepted) {
			count += 1
		}
	}
}

function emitJPEnLatn(loadPlaces: LoadWOFPlacesForCountry, pushCase: PushCrossScriptCase, quota: number): void {
	const jpPlaces = loadPlaces("JP", 2500)
	let count = 0

	for (let i = 0; i < jpPlaces.length && count < quota; i++) {
		const place = jpPlaces[i]!

		const enAlias =
			place.aliases.find(
				(alias) =>
					(alias.language === "eng" || alias.language === "en") &&
					classifyAddressScript(alias.name) === "Latin" &&
					alias.name.length >= MIN_ROMAN_ALIAS_LENGTH
			)?.name ?? (classifyAddressScript(place.canon) === "Latin" ? place.canon : null)

		if (!enAlias) {
			continue
		}

		const variant = perturbJapaneseRomanization(enAlias, i)

		if (!variant) {
			continue
		}

		const parent = place.parentName && classifyAddressScript(place.parentName) === "Latin" ? place.parentName : null
		const input = parent && parent !== enAlias ? `${variant}, ${parent}, Japan` : `${variant}, Japan`
		const tag = componentTagForPlacetype(place.placetype)
		const recID = `wof:${place.id}`

		const accepted = pushCase({
			scenario: CrossScriptScenario.JPEnLatn,
			caseID: `v4-cross-script:jp-en:${place.id}`,
			source: "wof-stacked-romanization",
			input,
			country: "JP",
			category: CorrectionCategory.Transliterated,
			entityGroupID: recID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [recID],
			expectAbstain: false,
			acceptableFieldChanges: [{ field: tag, from: variant, to: enAlias, kind: FieldChangeKind.Transliteration }],
			expectedComponents: {
				[tag]: enAlias,
				...(parent && tag !== "region" ? { region: parent } : {}),
			},
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:roman=${enAlias}`,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
			notes: `scenario=${CrossScriptScenario.JPEnLatn}; kind=stacked_jp_romanization; canon=${enAlias}`,
		})

		if (accepted) {
			count += 1
		}
	}
}

function emitZHHantHansAndTWRomanization(
	loadPlaces: LoadWOFPlacesForCountry,
	pushCase: PushCrossScriptCase,
	quota: number
): void {
	const cnPlaces = loadPlaces("CN", 2500)
	const twPlaces = loadPlaces("TW", 2500)
	const halfTarget = Math.ceil(quota * 0.65)
	const hanFoldCap = Math.ceil(halfTarget * 0.6)

	const zhSpecs: ReadonlyArray<{
		readonly country: string
		readonly pool: WOFPlaceWithAliases[]
		readonly countryLabel: string
		readonly queryTraditional: boolean
		readonly includeStackedRomanization: boolean
	}> = [
		{
			country: "CN",
			pool: cnPlaces,
			countryLabel: "中国",
			queryTraditional: true,
			includeStackedRomanization: false,
		},
		{
			country: "TW",
			pool: twPlaces,
			countryLabel: "台灣",
			queryTraditional: false,
			includeStackedRomanization: true,
		},
	]

	for (const spec of zhSpecs) {
		const { country, pool, countryLabel, queryTraditional, includeStackedRomanization } = spec
		let emittedForCC = 0

		for (let i = 0; i < pool.length && emittedForCC < halfTarget; i++) {
			const place = pool[i]!

			const hanAlias = place.aliases.find(
				(alias) =>
					(alias.language === "zho" || alias.language === "zh") &&
					classifyAddressScript(alias.name) === "Han" &&
					buildHanFoldVariant(alias.name) != null
			)

			if (hanAlias && emittedForCC < hanFoldCap) {
				const simplified = buildHanFoldVariant(hanAlias.name)!
				const surface = queryTraditional ? hanAlias.name : simplified
				const targetForm = queryTraditional ? simplified : hanAlias.name
				const tag = componentTagForPlacetype(place.placetype)
				const recID = `wof:${place.id}`

				const accepted = pushCase({
					scenario: CrossScriptScenario.ZHHantHansAndTWRomanization,
					caseID: `v4-cross-script:han-fold:${country.toLowerCase()}:${place.id}`,
					source: "wof-han-variant-fold",
					input: `${surface}, ${countryLabel}`,
					country,
					category: CorrectionCategory.Transliterated,
					entityGroupID: recID,
					linkedAliasGroupIDs: [],
					acceptableRecordIDs: [recID],
					expectAbstain: false,
					acceptableFieldChanges: [],
					expectedComponents: { [tag]: targetForm },
					atlas_searchable: AtlasSearchableStatus.Searchable,
					atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:hant=${hanAlias.name}:hans=${simplified}`,
					trainingExposure: TrainingExposureStatus.Unseen,
					trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
					notes: `scenario=${CrossScriptScenario.ZHHantHansAndTWRomanization}; kind=zh_hant_hans_fold; canon=${place.canon}`,
				})

				if (accepted) {
					emittedForCC += 1
				}

				continue
			}

			if (!includeStackedRomanization) {
				continue
			}

			const enName =
				place.aliases.find(
					(alias) =>
						(alias.language === "eng" || alias.language === "en") &&
						classifyAddressScript(alias.name) === "Latin" &&
						alias.name.length >= MIN_ROMAN_ALIAS_LENGTH
				)?.name ?? (classifyAddressScript(place.canon) === "Latin" ? place.canon : null)

			if (!enName) {
				continue
			}

			const romanVariant = perturbTaiwanRomanization(enName, i)

			if (!romanVariant) {
				continue
			}

			const tag = componentTagForPlacetype(place.placetype)
			const recID = `wof:${place.id}`

			const accepted = pushCase({
				scenario: CrossScriptScenario.ZHHantHansAndTWRomanization,
				caseID: `v4-cross-script:tw-roman:${place.id}`,
				source: "wof-stacked-romanization",
				input: `${romanVariant}, Taiwan`,
				country: "TW",
				category: CorrectionCategory.Transliterated,
				entityGroupID: recID,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [recID],
				expectAbstain: false,
				acceptableFieldChanges: [{ field: tag, from: romanVariant, to: enName, kind: FieldChangeKind.Transliteration }],
				expectedComponents: { [tag]: enName },
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:tw_roman=${enName}`,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
				notes: `scenario=${CrossScriptScenario.ZHHantHansAndTWRomanization}; kind=stacked_tw_romanization; canon=${enName}`,
			})

			if (accepted) {
				emittedForCC += 1
			}
		}
	}
}

function emitVisitorVenues(loadPlaces: LoadWOFPlacesForCountry, pushCase: PushCrossScriptCase, quota: number): void {
	const venueQuota = Math.max(80, Math.ceil(quota * 0.5))
	const westernPools = [...loadPlaces("US", 600), ...loadPlaces("GB", 400), ...loadPlaces("FR", 400)]
	let chineseVenueCount = 0

	for (let i = 0; i < westernPools.length && chineseVenueCount < venueQuota; i++) {
		const place = westernPools[i]!

		if (classifyAddressScript(place.canon) !== "Latin" || place.canon.length < MIN_WESTERN_VENUE_CANON_LENGTH) {
			continue
		}

		const venue = CHINESE_WESTERN_VENUES[i % CHINESE_WESTERN_VENUES.length]!
		const noisy = chineseVenueCount % 2 === 1 ? perturbLatinMultiEdit(place.canon, i) : null
		const locText = noisy ?? place.canon
		const regionSuffix = place.parentName && place.parentName !== place.canon ? `, ${place.parentName}` : ""
		const input = `${venue}, ${locText}${regionSuffix}, ${place.country}`
		const tag = componentTagForPlacetype(place.placetype)
		const recID = `wof:${place.id}`

		const accepted = pushCase({
			scenario: CrossScriptScenario.ChineseVenueInWestern,
			caseID: `v4-cross-script:cn-venue:${place.country.toLowerCase()}:${place.id}`,
			source: "wof-cross-script-visitor",
			input,
			country: place.country,
			category: noisy != null ? CorrectionCategory.MixedError : CorrectionCategory.Clean,
			entityGroupID: recID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [recID],
			expectAbstain: false,
			acceptableFieldChanges:
				noisy != null ? [{ field: tag, from: noisy, to: place.canon, kind: FieldChangeKind.LocalityRepair }] : [],
			expectedComponents: {
				venue,
				[tag]: place.canon,
				...(place.parentName && tag !== "region" ? { region: place.parentName } : {}),
			},
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:visitor=chinese_venue_western`,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
			notes: `scenario=${CrossScriptScenario.ChineseVenueInWestern}; venue=${venue}; canon=${place.canon}`,
		})

		if (accepted) {
			chineseVenueCount += 1
		}
	}

	let englishVenueCount = 0

	const asianVenueSpecs: ReadonlyArray<{
		readonly country: string
		readonly pool: WOFPlaceWithAliases[]
		readonly allowedScripts: ReadonlySet<string>
		readonly maxTotalCount: number
	}> = [
		{
			country: "JP",
			pool: loadPlaces("JP", 600),
			allowedScripts: new Set(["Japanese", "Han"]),
			maxTotalCount: Math.ceil(venueQuota / 2),
		},
		{
			country: "TW",
			pool: loadPlaces("TW", 600),
			allowedScripts: new Set(["Han"]),
			maxTotalCount: venueQuota,
		},
	]

	for (const spec of asianVenueSpecs) {
		for (let i = 0; i < spec.pool.length && englishVenueCount < spec.maxTotalCount; i++) {
			const place = spec.pool[i]!

			const nativeAlias = place.aliases.find(
				(alias) => spec.allowedScripts.has(classifyAddressScript(alias.name)) && alias.name.length >= 2
			)

			if (!nativeAlias) {
				continue
			}

			const venue = ENGLISH_ASIAN_VENUES[(i + englishVenueCount) % ENGLISH_ASIAN_VENUES.length]!
			const tag = componentTagForPlacetype(place.placetype)
			const recID = `wof:${place.id}`

			const accepted = pushCase({
				scenario: CrossScriptScenario.EnglishVenueInJPTW,
				caseID: `v4-cross-script:en-venue:${spec.country.toLowerCase()}:${place.id}`,
				source: "wof-cross-script-visitor",
				input: `${venue} ${nativeAlias.name}`,
				country: spec.country,
				category: CorrectionCategory.Clean,
				entityGroupID: recID,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [recID],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { venue, [tag]: nativeAlias.name },
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:visitor=english_venue_jp_tw`,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
				notes: `scenario=${CrossScriptScenario.EnglishVenueInJPTW}; venue=${venue}; native=${nativeAlias.name}`,
			})

			if (accepted) {
				englishVenueCount += 1
			}
		}
	}
}

function emitNonLatinScriptPools(
	loadPlaces: LoadWOFPlacesForCountry,
	pushCase: PushCrossScriptCase,
	quota: number
): void {
	const scriptPools: ReadonlyArray<{
		readonly scenario: CrossScriptScenario
		readonly countries: readonly string[]
		readonly targetScript: string
		readonly languages: ReadonlySet<string>
		readonly perturb: (name: string, idx: number) => string | null
	}> = [
		{
			scenario: CrossScriptScenario.ArabicCrossScript,
			// country-branch: Frozen Arabic sample where full runs iterate countriesOfScript("Arab").
			countries: ["EG", "SA", "AE"],
			targetScript: "Arabic",
			languages: new Set(["ara", "ar"]),
			perturb: perturbArabicName,
		},
		{
			scenario: CrossScriptScenario.CyrillicCrossScript,
			// country-branch: Frozen Cyrillic sample where full runs iterate countriesOfScript("Cyrl").
			countries: ["RU", "UA"],
			targetScript: "Cyrillic",
			languages: new Set(["rus", "ru", "ukr", "uk"]),
			perturb: perturbCyrillicName,
		},
		{
			scenario: CrossScriptScenario.HangulCrossScript,
			// country-branch: Frozen Hangul sample where full runs iterate countriesOfScript("Hang").
			countries: ["KR"],
			targetScript: "Hangul",
			languages: new Set(["kor", "ko"]),
			perturb: perturbHangulJamo,
		},
		{
			scenario: CrossScriptScenario.DevanagariCrossScript,
			// country-branch: Frozen Devanagari sample where full runs iterate countriesOfScript("Deva").
			countries: ["IN"],
			targetScript: "Devanagari",
			languages: new Set(["hin", "hi", "mar", "mr"]),
			perturb: perturbDevanagariName,
		},
	]

	for (const spec of scriptPools) {
		let emitted = 0
		const perCCLimit = spec.countries.length === 1 ? 3500 : 1200
		const pool = spec.countries.flatMap((cc) => loadPlaces(cc, perCCLimit))

		for (let i = 0; i < pool.length && emitted < quota; i++) {
			const place = pool[i]!

			const nativeAlias = place.aliases.find(
				(alias) =>
					spec.languages.has(alias.language) &&
					classifyAddressScript(alias.name) === spec.targetScript &&
					alias.name.length >= MIN_NATIVE_SCRIPT_ALIAS_LENGTH
			)

			if (!nativeAlias) {
				continue
			}

			const useLatinQuery =
				emitted % LATIN_QUERY_CYCLE_MOD === LATIN_QUERY_CYCLE_TARGET && classifyAddressScript(place.canon) === "Latin"

			const perturbed = useLatinQuery ? perturbLatinMultiEdit(place.canon, i) : spec.perturb(nativeAlias.name, i)

			if (!perturbed) {
				continue
			}

			const tag = componentTagForPlacetype(place.placetype)
			const recID = `wof:${place.id}`

			const accepted = pushCase({
				scenario: spec.scenario,
				caseID: `v4-cross-script:${spec.targetScript.toLowerCase()}:${place.id}`,
				source: "wof-cross-script-noisy",
				input: `${perturbed}, ${place.country}`,
				country: place.country,
				category: CorrectionCategory.Transliterated,
				entityGroupID: recID,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [recID],
				expectAbstain: false,
				acceptableFieldChanges: [
					{
						field: tag,
						from: perturbed,
						to: useLatinQuery ? place.canon : nativeAlias.name,
						kind: FieldChangeKind.Transliteration,
					},
				],
				expectedComponents: { [tag]: useLatinQuery ? place.canon : nativeAlias.name },
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:script=${spec.targetScript}`,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
				notes: `scenario=${spec.scenario}; kind=${useLatinQuery ? "latin_roman_noisy" : "native_noisy"}; canon=${place.canon}`,
			})

			if (accepted) {
				emitted += 1
			}
		}
	}
}

function emitMultiEditLatin(loadPlaces: LoadWOFPlacesForCountry, pushCase: PushCrossScriptCase, quota: number): void {
	// country-branch: Frozen 8-country Latin sample where full runs iterate countriesOfScript("Latn").
	const latinCountries = ["US", "GB", "CA", "AU", "DE", "FR", "ES", "IT"]
	const latinPool = latinCountries.flatMap((cc) => loadPlaces(cc, 450))
	const multiEditQuota = Math.ceil(quota * 1.25)
	let count = 0

	for (let i = 0; i < latinPool.length && count < multiEditQuota; i++) {
		const place = latinPool[i]!

		if (classifyAddressScript(place.canon) !== "Latin" || place.canon.length < MIN_MULTI_EDIT_LATIN_LENGTH) {
			continue
		}

		const perturbed = perturbLatinMultiEdit(place.canon, i)

		if (!perturbed) {
			continue
		}

		const regionSuffix = place.parentName && place.parentName !== place.canon ? `, ${place.parentName}` : ""
		const input = `${perturbed}${regionSuffix}, ${place.country}`
		const tag = componentTagForPlacetype(place.placetype)
		const recID = `wof:${place.id}`

		const accepted = pushCase({
			scenario: CrossScriptScenario.MultiEditLatin,
			caseID: `v4-cross-script:multi-edit-latin:${place.country.toLowerCase()}:${place.id}`,
			source: "wof-multi-edit-latin",
			input,
			country: place.country,
			category: CorrectionCategory.MixedError,
			entityGroupID: recID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [recID],
			expectAbstain: false,
			acceptableFieldChanges: [{ field: tag, from: perturbed, to: place.canon, kind: FieldChangeKind.LocalityRepair }],
			expectedComponents: {
				[tag]: place.canon,
				...(place.parentName && tag !== "region" ? { region: place.parentName } : {}),
			},
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:multi_edit_latin`,
			trainingExposure: TrainingExposureStatus.Unseen,
			trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
			notes: `scenario=${CrossScriptScenario.MultiEditLatin}; canon=${place.canon}`,
		})

		if (accepted) {
			count += 1
		}
	}
}

function emitCleanControls(loadPlaces: LoadWOFPlacesForCountry, pushCase: PushCrossScriptCase): void {
	const cleanSpecs: ReadonlyArray<{
		readonly cc: string
		readonly script: string
		readonly langs: ReadonlySet<string>
		readonly count: number
	}> = [
		{ cc: "US", script: "Latin", langs: new Set(["eng", "en"]), count: 60 },
		{ cc: "JP", script: "Japanese", langs: new Set(["jpn", "ja"]), count: 60 },
		{ cc: "TW", script: "Han", langs: new Set(["zho", "zh"]), count: 60 },
		{ cc: "EG", script: "Arabic", langs: new Set(["ara", "ar"]), count: 50 },
		{ cc: "RU", script: "Cyrillic", langs: new Set(["rus", "ru"]), count: 50 },
		{ cc: "KR", script: "Hangul", langs: new Set(["kor", "ko"]), count: 50 },
		{ cc: "IN", script: "Devanagari", langs: new Set(["hin", "hi"]), count: 50 },
	]

	for (const cleanSpec of cleanSpecs) {
		let emitted = 0
		const pool = loadPlaces(cleanSpec.cc, 1000)

		for (const place of pool) {
			if (emitted >= cleanSpec.count) {
				break
			}

			const surface =
				cleanSpec.script === "Latin"
					? classifyAddressScript(place.canon) === "Latin"
						? place.canon
						: null
					: (place.aliases.find(
							(alias) => cleanSpec.langs.has(alias.language) && classifyAddressScript(alias.name) === cleanSpec.script
						)?.name ?? null)

			if (!surface) {
				continue
			}

			const tag = componentTagForPlacetype(place.placetype)
			const recID = `wof:${place.id}`

			const accepted = pushCase({
				scenario: CrossScriptScenario.CleanControl,
				caseID: `v4-cross-script:clean:${cleanSpec.script.toLowerCase()}:${place.id}`,
				source: "wof-cross-script-clean",
				input: surface,
				country: place.country,
				category: CorrectionCategory.Clean,
				entityGroupID: recID,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [recID],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { [tag]: surface },
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: `wof:admin-global-priority.db:spr_id=${place.id}:clean_control`,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: "disjoint_from_v2_v21_v3_v31",
				notes: `scenario=${CrossScriptScenario.CleanControl}; script=${cleanSpec.script}; canon=${place.canon}`,
			})

			if (accepted) {
				emitted += 1
			}
		}
	}
}

/**
 * Emits all Who's On First administrative cross-script scenarios into `pushCase`.
 */
export function emitWOFAdminCrossScriptScenarios(params: {
	readonly loadPlaces: LoadWOFPlacesForCountry
	readonly pushCase: PushCrossScriptCase
	readonly quota: number
}): void {
	const { loadPlaces, pushCase, quota } = params

	emitUSJaJpan(loadPlaces, pushCase, quota)
	emitJPEnLatn(loadPlaces, pushCase, quota)
	emitZHHantHansAndTWRomanization(loadPlaces, pushCase, quota)
	emitVisitorVenues(loadPlaces, pushCase, quota)
	emitNonLatinScriptPools(loadPlaces, pushCase, quota)
	emitMultiEditLatin(loadPlaces, pushCase, quota)
	emitCleanControls(loadPlaces, pushCase)
}
