// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Query-time transcription behind geographic narrowing.
 *
 * A query-time transcription runs only after postcode, locality, or hierarchy narrowing
 * has bounded the search space (`searchedWithin`), compares candidates against names recorded
 * inside that narrowed area, and keeps every derivation in memory without writing to `names`.
 */

import type { TranscriptionCandidate } from "@mailwoman/evidence"

/**
 * Inputs to one narrowed query-time transcription request.
 */
export interface TranscriptionRequest {
	/**
	 * The raw query span before transcription (e.g. `ブロードウェイ`).
	 */
	original: string
	/**
	 * ISO 15924 script of {@link original} (e.g. `Kana`).
	 */
	script: string
	/**
	 * Target ISO 15924 script of the narrowed area's register (e.g. `Latn`).
	 */
	targetScript: string
	/**
	 * Identifier of the narrowed geographic scope searched before proposing
	 * (e.g. `postcode:10036` or `locality:wof:85977539`).
	 *
	 * Requests with an empty scope are refused so transcription never searches globally.
	 */
	searchedWithin: string
	/**
	 * Recorded names present inside {@link searchedWithin} to score candidates against.
	 */
	areaNames: readonly string[]
}

/**
 * Proposes target-script candidates for a foreign-script query inside a narrowed geographic area.
 *
 * @public
 */
export interface TranscriptionProvider {
	readonly name: string
	propose(request: TranscriptionRequest): readonly TranscriptionCandidate[]
}

const KATAKANA_PATTERN = /\p{Script=Katakana}/u

/**
 * Multi-character Katakana digraphs (including loanword combinations) mapped to Hepburn Latin.
 *
 * Palatalized y-row digraphs combine their base onset with `ya`/`yu`/`yo` for uniform coverage.
 */
function buildKatakanaDigraphs(): Readonly<Record<string, string>> {
	const table: Record<string, string> = {
		シャ: "sha",
		シュ: "shu",
		シェ: "she",
		ショ: "sho",
		チャ: "cha",
		チュ: "chu",
		チェ: "che",
		チョ: "cho",
		ジャ: "ja",
		ジュ: "ju",
		ジェ: "je",
		ジョ: "jo",
		ヴァ: "va",
		ヴィ: "vi",
		ヴェ: "ve",
		ヴォ: "vo",
		ヴュ: "vyu",
		ファ: "fa",
		フィ: "fi",
		フェ: "fe",
		フォ: "fo",
		フュ: "fyu",
		ティ: "ti",
		ディ: "di",
		トゥ: "tu",
		ドゥ: "du",
		テュ: "tyu",
		デュ: "dyu",
		ウィ: "wi",
		ウェ: "we",
		ウォ: "wo",
		ツァ: "tsa",
		ツィ: "tsi",
		ツェ: "tse",
		ツォ: "tso",
		クァ: "kwa",
		クィ: "kwi",
		クェ: "kwe",
		クォ: "kwo",
		グァ: "gwa",
		イェ: "ye",
	}

	const palatalOnsets: ReadonlyArray<readonly [lead: string, consonant: string]> = [
		["キ", "k"],
		["ニ", "n"],
		["ヒ", "h"],
		["ミ", "m"],
		["リ", "r"],
		["ギ", "g"],
		["ビ", "b"],
		["ピ", "p"],
	]

	const yVowels: ReadonlyArray<readonly [kana: string, romaji: string]> = [
		["ャ", "ya"],
		["ュ", "yu"],
		["ョ", "yo"],
	]

	for (const [lead, consonant] of palatalOnsets) {
		for (const [kana, romaji] of yVowels) {
			table[`${lead}${kana}`] = `${consonant}${romaji}`
		}
	}

	return table
}

const KATAKANA_DIGRAPHS: Readonly<Record<string, string>> = buildKatakanaDigraphs()

/**
 * Single Katakana characters mapped to Hepburn Latin.
 */
const KATAKANA_MONOGRAPHS: Readonly<Record<string, string>> = {
	ア: "a",
	イ: "i",
	ウ: "u",
	エ: "e",
	オ: "o",
	ァ: "a",
	ィ: "i",
	ゥ: "u",
	ェ: "e",
	ォ: "o",
	カ: "ka",
	キ: "ki",
	ク: "ku",
	ケ: "ke",
	コ: "ko",
	サ: "sa",
	シ: "shi",
	ス: "su",
	セ: "se",
	ソ: "so",
	タ: "ta",
	チ: "chi",
	ツ: "tsu",
	テ: "te",
	ト: "to",
	ナ: "na",
	ニ: "ni",
	ヌ: "nu",
	ネ: "ne",
	ノ: "no",
	ハ: "ha",
	ヒ: "hi",
	フ: "fu",
	ヘ: "he",
	ホ: "ho",
	マ: "ma",
	ミ: "mi",
	ム: "mu",
	メ: "me",
	モ: "mo",
	ヤ: "ya",
	ユ: "yu",
	ヨ: "yo",
	ャ: "ya",
	ュ: "yu",
	ョ: "yo",
	ラ: "ra",
	リ: "ri",
	ル: "ru",
	レ: "re",
	ロ: "ro",
	ワ: "wa",
	ヲ: "o",
	ン: "n",
	ガ: "ga",
	ギ: "gi",
	グ: "gu",
	ゲ: "ge",
	ゴ: "go",
	ザ: "za",
	ジ: "ji",
	ズ: "zu",
	ゼ: "ze",
	ゾ: "zo",
	ダ: "da",
	ヂ: "ji",
	ヅ: "zu",
	デ: "de",
	ド: "do",
	バ: "ba",
	ビ: "bi",
	ブ: "bu",
	ベ: "be",
	ボ: "bo",
	パ: "pa",
	ピ: "pi",
	プ: "pu",
	ペ: "pe",
	ポ: "po",
	ヴ: "vu",
}

/**
 * Converts Katakana text (including halfwidth Katakana via NFKC) into Hepburn Latin,
 * returning `null` when the text contains no Katakana letters.
 */
function romanizeKatakana(text: string): string | null {
	const normalized = text.normalize("NFKC").trim()

	if (!normalized || !KATAKANA_PATTERN.test(normalized)) return null

	let out = ""
	let geminate = false

	for (let i = 0; i < normalized.length; i++) {
		const ch = normalized[i]!

		if (ch === "ッ") {
			geminate = true

			continue
		}

		if (ch === "ー") {
			continue
		}

		if (ch === "・" || /\s/u.test(ch)) {
			geminate = false

			if (out.length && !out.endsWith(" ")) {
				out += " "
			}

			continue
		}

		const pair = i + 1 < normalized.length ? normalized.slice(i, i + 2) : ""
		let romaji = KATAKANA_DIGRAPHS[pair]

		if (romaji) {
			i++
		} else {
			romaji = KATAKANA_MONOGRAPHS[ch]
		}

		if (romaji) {
			if (geminate && /^[a-z]/u.test(romaji)) {
				out += romaji[0]
			}

			geminate = false
			out += romaji
		} else if (/[a-zA-Z0-9]/u.test(ch)) {
			geminate = false
			out += ch.toLowerCase()
		} else {
			geminate = false
		}
	}

	const trimmed = out.replaceAll(/\s+/gu, " ").trim()

	return trimmed.length ? trimmed : null
}

/**
 * Projects a Latin or Hepburn-romanized string onto a consonant-and-glide phonetic skeleton.
 *
 * The projection absorbs Katakana loanword vowel epenthesis and `l/r`, `v/b`, `th/s`, `c/k/s` adaptations.
 */
function phoneticSkeleton(latin: string): string {
	const folded = latin
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]/gu, "")
		.replaceAll("ph", "f")
		.replaceAll("ck", "k")
		.replaceAll("qu", "kw")
		.replaceAll("sh", "s")
		.replaceAll("ch", "c")
		.replaceAll("th", "s")
		.replaceAll("ts", "s")
		.replaceAll(/c(?=[eiy])/gu, "s")
		.replaceAll("c", "k")
		.replaceAll("x", "ks")
		.replaceAll("l", "r")
		.replaceAll("v", "b")
		.replaceAll("z", "s")
		.replaceAll("j", "g")
		.replaceAll("q", "k")

	// Strip internal vowels while preserving digits, consonants, and `w` glides.
	const consonants = folded.replaceAll(/[aeiouyh]/gu, "")

	// Collapse adjacent identical symbols (gemination or doubled English consonants).
	return consonants.replaceAll(/(.)\1+/gu, "$1")
}

/**
 * Computes normalized Levenshtein similarity in `[0, 1]` between two strings.
 */
function editSimilarity(a: string, b: string): number {
	if (a === b) return 1

	const maxLen = Math.max(a.length, b.length)

	if (maxLen === 0) return 0

	const prev = new Array<number>(b.length + 1)
	const curr = new Array<number>(b.length + 1)

	for (let j = 0; j <= b.length; j++) {
		prev[j] = j
	}

	for (let i = 1; i <= a.length; i++) {
		curr[0] = i

		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1

			curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
		}

		for (let j = 0; j <= b.length; j++) {
			prev[j] = curr[j]!
		}
	}

	return 1 - prev[b.length]! / maxLen
}

const MIN_SKELETON_LENGTH = 3
const MIN_PHONETIC_SIMILARITY = 0.8

const KATAKANA_PHONETIC_PROVIDER_ID = "mailwoman:katakana-phonetic"

const KATAKANA_PHONETIC_MECHANISM = "katakana-phonetic-match"

/**
 * Built-in deterministic Katakana-to-Latin transcription provider.
 *
 * It scores Hepburn romanizations phonetically against recorded names inside a narrowed area.
 *
 * @public
 */
export const katakanaPhoneticProvider: TranscriptionProvider = {
	name: KATAKANA_PHONETIC_PROVIDER_ID,

	propose(request: TranscriptionRequest): readonly TranscriptionCandidate[] {
		if (!request.searchedWithin.trim() || !request.areaNames.length) return []

		if (request.targetScript !== "Latn") return []

		const romanized = romanizeKatakana(request.original)

		if (!romanized) return []

		const querySkeleton = phoneticSkeleton(romanized)

		if (querySkeleton.length < MIN_SKELETON_LENGTH) return []

		const scored: Array<{ name: string; score: number }> = []
		const seen = new Set<string>()

		for (const areaName of request.areaNames) {
			const trimmed = areaName.trim()

			if (!trimmed) continue

			const lower = trimmed.toLowerCase()

			if (seen.has(lower)) continue
			seen.add(lower)

			const targetSkeleton = phoneticSkeleton(trimmed)

			if (targetSkeleton.length < MIN_SKELETON_LENGTH) continue

			const score = editSimilarity(querySkeleton, targetSkeleton)

			if (score >= MIN_PHONETIC_SIMILARITY) {
				scored.push({ name: trimmed, score })
			}
		}

		scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))

		return scored.map(({ name }) => ({
			original: request.original,
			candidate: name,
			mechanism: KATAKANA_PHONETIC_MECHANISM,
			provider: KATAKANA_PHONETIC_PROVIDER_ID,
			searchedWithin: request.searchedWithin,
		}))
	},
}

const DEFAULT_CACHE_LIMIT = 512

/**
 * Bounded in-memory cache of query-time transcription derivations.
 *
 * Keys combine `(searchedWithin, script, targetScript, provider, original)`.
 * This cache avoids repeating phonetic scoring inside one process while never writing
 * uncorroborated derivations into any persistent `names` table.
 *
 * @public
 */
export class TranscriptionCache {
	readonly #limit: number
	readonly #entries = new Map<string, readonly TranscriptionCandidate[]>()

	constructor(limit: number = DEFAULT_CACHE_LIMIT) {
		this.#limit = Math.max(1, limit)
	}

	get(key: string): readonly TranscriptionCandidate[] | undefined {
		return this.#entries.get(key)
	}

	set(key: string, value: readonly TranscriptionCandidate[]): void {
		if (this.#entries.size >= this.#limit && !this.#entries.has(key)) {
			const oldest = this.#entries.keys().next().value

			if (oldest !== undefined) {
				this.#entries.delete(oldest)
			}
		}

		this.#entries.set(key, value)
	}

	get size(): number {
		return this.#entries.size
	}
}

const sharedTranscriptionCache = new TranscriptionCache()

/**
 * Runs narrowed query-time transcription for a foreign-script query inside `searchedWithin`,
 * consulting an in-memory derivation cache and never writing back to `names`.
 */
export function proposeNarrowedTranscriptions(
	request: TranscriptionRequest,
	opts: { provider?: TranscriptionProvider; cache?: TranscriptionCache } = {}
): readonly TranscriptionCandidate[] {
	if (!request.searchedWithin.trim() || !request.areaNames.length) return []

	const provider = opts.provider ?? katakanaPhoneticProvider
	const cache = opts.cache ?? sharedTranscriptionCache
	const cacheKey = `${request.searchedWithin}\0${request.script}\0${request.targetScript}\0${provider.name}\0${request.original}`
	const cached = cache.get(cacheKey)

	if (cached) return cached

	const proposed = provider.propose(request)

	cache.set(cacheKey, proposed)

	return proposed
}

/**
 * Reports whether `text` contains Katakana characters eligible for Katakana phonetic transcription.
 */
export function hasKatakana(text: string): boolean {
	return KATAKANA_PATTERN.test(text.normalize("NFKC"))
}
