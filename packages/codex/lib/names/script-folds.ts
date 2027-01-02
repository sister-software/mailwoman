// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Deterministic multilingual script and orthographic folds shared by address normalization,
 * canonical street keys, candidate gazetteer key folds, and skeleton builders.
 */

import { HAN_VARIANT_MAP } from "#names/han-variants"

/**
 * Latin characters that Unicode NFKD decomposition doesn't reduce to ASCII base letters,
 * mapped to their folded ASCII spellings while preserving letter case.
 */
export const NON_NFKD_LATIN_FOLDS: Readonly<Record<string, string>> = {
	ø: "o",
	Ø: "O",
	æ: "ae",
	Æ: "AE",
	œ: "oe",
	Œ: "OE",
	ı: "i",
	đ: "d",
	Đ: "D",
	ð: "d",
	Ð: "D",
	ł: "l",
	Ł: "L",
	ß: "ss",
	ẞ: "SS",
	þ: "th",
	Þ: "TH",
	ħ: "h",
	Ħ: "H",
	ŧ: "t",
	Ŧ: "T",
	ŋ: "n",
	Ŋ: "N",
	ĳ: "ij",
	Ĳ: "IJ",
}

const NON_NFKD_LATIN_RE = /[øØæÆœŒıđĐðÐłŁßẞþÞħĦŧŦŋŊĳĲ]/gu

/**
 * Folds Latin characters that NFKD decomposition leaves intact (`ø`, `æ`, `œ`, `ı`, `đ`, `ð`, `ł`, `ß`).
 *
 * Case and all other characters remain unchanged so callers can compose this fold
 * with combining-mark stripping and case folding.
 *
 * @public
 */
export function foldLatinNonNFKD(input: string): string {
	return input.replaceAll(NON_NFKD_LATIN_RE, (ch) => NON_NFKD_LATIN_FOLDS[ch] ?? ch)
}

/**
 * Tatweel (U+0640), short-vowel and shadda marks (U+064B–U+065F), and superscript alef (U+0670),
 * including the hamza and madda combining marks that NFKD splits off Arabic alef, waw, and yeh.
 */
const ARABIC_PERSIAN_MARKS_RE = /\u0640|[\u064B-\u065F\u0670]/gu

const ARABIC_PERSIAN_LETTER_FOLDS: Readonly<Record<string, string>> = {
	// Alef wasla to bare alef (`أ`, `إ`, `آ` already decompose via NFKD).
	ٱ: "ا",
	// Alef maqsura, Farsi yeh, and Urdu yeh barree to Arabic yeh (`ئ` decomposes via NFKD).
	ى: "ي",
	ی: "ي",
	ے: "ي",
	// Taa marbuta, Kurdish/Persian ae (from NFKD of `ۀ`), and heh goal to heh.
	ة: "ه",
	ە: "ه",
	ہ: "ه",
	// Persian keheh to Arabic kaf.
	ک: "ك",
}

const ARABIC_PERSIAN_LETTER_RE = /[ٱىیےةەہک]/gu

/**
 * Folds Arabic and Persian orthographic variants into a shared comparison form.
 *
 * Applies NFKD decomposition and strips tatweel and diacritical marks so hamza-carrying
 * alef, waw, and yeh forms collapse to bare letters.
 * Unifies alef wasla, yeh/alef-maqsura/Farsi-yeh, taa-marbuta/heh-goal, and Persian/Arabic kaf.
 *
 * @public
 */
export function foldArabicPersian(input: string): string {
	return input
		.normalize("NFKD")
		.replaceAll(ARABIC_PERSIAN_MARKS_RE, "")
		.replaceAll(ARABIC_PERSIAN_LETTER_RE, (ch) => ARABIC_PERSIAN_LETTER_FOLDS[ch] ?? ch)
}

/**
 * Japanese kyūjitai and address-variant kanji mapped to modern shinjitai forms.
 *
 * Covers frequent toponym and thoroughfare variants from Japanese postal registers
 * alongside standard jōyō kyūjitai pairs.
 */
export const JAPANESE_SHINJITAI_MAP: Readonly<Record<string, string>> = {
	壓: "圧",
	圍: "囲",
	醫: "医",
	爲: "為",
	壹: "壱",
	隱: "隠",
	榮: "栄",
	營: "営",
	衞: "衛",
	驛: "駅",
	應: "応",
	櫻: "桜",
	奧: "奥",
	橫: "横",
	溫: "温",
	穩: "穏",
	假: "仮",
	價: "価",
	畫: "画",
	會: "会",
	壞: "壊",
	懷: "懐",
	繪: "絵",
	擴: "拡",
	殼: "殻",
	覺: "覚",
	學: "学",
	嶽: "岳",
	樂: "楽",
	勸: "勧",
	卷: "巻",
	歡: "歓",
	罐: "缶",
	觀: "観",
	關: "関",
	陷: "陥",
	顏: "顔",
	歸: "帰",
	氣: "気",
	龜: "亀",
	僞: "偽",
	戲: "戯",
	犧: "犠",
	舊: "旧",
	據: "拠",
	擧: "挙",
	峽: "峡",
	狹: "狭",
	曉: "暁",
	區: "区",
	驅: "駆",
	勳: "勲",
	薰: "薫",
	徑: "径",
	惠: "恵",
	溪: "渓",
	經: "経",
	繼: "継",
	輕: "軽",
	螢: "蛍",
	鷄: "鶏",
	藝: "芸",
	擊: "撃",
	缺: "欠",
	儉: "倹",
	劍: "剣",
	圈: "圏",
	檢: "検",
	權: "権",
	獻: "献",
	縣: "県",
	險: "険",
	顯: "顕",
	驗: "験",
	嚴: "厳",
	巖: "岩",
	廣: "広",
	恆: "恒",
	鑛: "鉱",
	號: "号",
	國: "国",
	黑: "黒",
	碎: "砕",
	濟: "済",
	齋: "斎",
	劑: "剤",
	雜: "雑",
	參: "参",
	慘: "惨",
	棧: "桟",
	蠶: "蚕",
	贊: "賛",
	殘: "残",
	絲: "糸",
	齒: "歯",
	兒: "児",
	辭: "辞",
	濕: "湿",
	實: "実",
	寫: "写",
	釋: "釈",
	壽: "寿",
	收: "収",
	從: "従",
	澁: "渋",
	澀: "渋",
	獸: "獣",
	縱: "縦",
	肅: "粛",
	處: "処",
	稱: "称",
	證: "証",
	條: "条",
	淨: "浄",
	狀: "状",
	乘: "乗",
	剩: "剰",
	壤: "壌",
	孃: "嬢",
	釀: "醸",
	囑: "嘱",
	觸: "触",
	寢: "寝",
	愼: "慎",
	眞: "真",
	盡: "尽",
	圖: "図",
	粹: "粋",
	醉: "酔",
	隨: "随",
	髓: "髄",
	數: "数",
	樞: "枢",
	瀨: "瀬",
	聲: "声",
	齊: "斉",
	靜: "静",
	攝: "摂",
	竊: "窃",
	專: "専",
	戰: "戦",
	淺: "浅",
	潛: "潜",
	纖: "繊",
	踐: "践",
	錢: "銭",
	禪: "禅",
	雙: "双",
	壯: "壮",
	爭: "争",
	莊: "荘",
	裝: "装",
	騷: "騒",
	增: "増",
	藏: "蔵",
	臟: "臓",
	卽: "即",
	屬: "属",
	續: "続",
	墮: "堕",
	體: "体",
	對: "対",
	帶: "帯",
	滯: "滞",
	臺: "台",
	瀧: "滝",
	澤: "沢",
	單: "単",
	擔: "担",
	膽: "胆",
	團: "団",
	彈: "弾",
	斷: "断",
	癡: "痴",
	遲: "遅",
	晝: "昼",
	蟲: "虫",
	鑄: "鋳",
	廳: "庁",
	聽: "聴",
	鎭: "鎮",
	遞: "逓",
	鐵: "鉄",
	轉: "転",
	點: "点",
	傳: "伝",
	黨: "党",
	盜: "盗",
	燈: "灯",
	當: "当",
	稻: "稲",
	鬪: "闘",
	獨: "独",
	讀: "読",
	屆: "届",
	繩: "縄",
	貳: "弐",
	惱: "悩",
	腦: "脳",
	霸: "覇",
	廢: "廃",
	拜: "拝",
	賣: "売",
	麥: "麦",
	發: "発",
	髮: "髪",
	拔: "抜",
	濱: "浜",
	拂: "払",
	佛: "仏",
	變: "変",
	邊: "辺",
	邉: "辺",
	辯: "弁",
	瓣: "弁",
	辨: "弁",
	舖: "舗",
	穗: "穂",
	寶: "宝",
	豐: "豊",
	沒: "没",
	飜: "翻",
	萬: "万",
	滿: "満",
	彌: "弥",
	默: "黙",
	藥: "薬",
	譯: "訳",
	豫: "予",
	餘: "余",
	與: "与",
	譽: "誉",
	搖: "揺",
	樣: "様",
	謠: "謡",
	來: "来",
	賴: "頼",
	亂: "乱",
	覽: "覧",
	龍: "竜",
	兩: "両",
	獵: "猟",
	綠: "緑",
	鄰: "隣",
	禮: "礼",
	勵: "励",
	戾: "戻",
	靈: "霊",
	齡: "齢",
	曆: "暦",
	歷: "歴",
	戀: "恋",
	爐: "炉",
	勞: "労",
	樓: "楼",
	祿: "禄",
	灣: "湾",
	鹽: "塩",
	嶋: "島",
	嶌: "島",
	髙: "高",
	﨑: "崎",
	塚: "塚",
	檜: "桧",
	麴: "麹",
}

const INTER_HAN_KE_RE = /(?<=[\p{Script=Han}])ケ(?=[\p{Script=Han}])/gu

/**
 * Normalizes Japanese kyūjitai kanji to shinjitai and unifies toponym `ヶ` / `ヵ` / inter-kanji `ケ`
 * to `が` (so `霞ヶ関`, `霞ケ関`, and `霞が関` produce the same form while katakana words stay intact).
 *
 * @public
 */
export function foldJapaneseVariants(input: string): string {
	let out = ""

	for (const ch of input) {
		out += JAPANESE_SHINJITAI_MAP[ch] ?? ch
	}

	return out.replaceAll(/[ヶヵ]/gu, "が").replaceAll(INTER_HAN_KE_RE, "が")
}

const HAN_SCRIPT_RE = /\p{Script=Han}/u

/**
 * Folds Traditional and Taiwan-variant Han characters to Simplified Chinese.
 *
 * Uses one-way mappings from {@link HAN_VARIANT_MAP} for comparison keys only.
 * Keeps Japanese folding in {@link foldJapaneseVariants} (`龍` becomes `龙`).
 *
 * Callers must never mutate user display text with this function.
 *
 * @public
 */
export function foldHanVariants(input: string): string {
	if (!HAN_SCRIPT_RE.test(input)) return input

	let out = ""

	for (const ch of input) {
		out += HAN_VARIANT_MAP.get(ch) ?? ch
	}

	return out
}

const HAN_OR_KANA_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Minimum non-whitespace code-point length for raw 1-edit recovery on Han or Japanese names.
 *
 * On 1–4 character Han and Japanese names, one edit swaps distinct cities (`東京`/`東北`).
 *
 * @public
 */
export const MIN_HAN_JAPANESE_EDIT1_LENGTH = 5

function nonWhitespaceCodePointLength(input: string): number {
	return Array.from(input.replaceAll(/\s+/gu, "")).length
}

/**
 * Reports whether `input` is a 1–4 character Han or Japanese token ineligible for raw 1-edit fuzzy recovery.
 *
 * @public
 */
export function isShortHanJapaneseToken(input: string): boolean {
	if (!HAN_OR_KANA_SCRIPT_RE.test(input)) return false

	return nonWhitespaceCodePointLength(input) < MIN_HAN_JAPANESE_EDIT1_LENGTH
}

/**
 * Reports whether raw 1-edit recovery between `left` and `right` passes script length checks.
 *
 * Refuses 1–4 character Han or Japanese pairs where one edit swaps distinct toponyms.
 * Leaves 5+ character Han/Japanese tokens and all other scripts eligible for caller checks.
 *
 * @public
 */
export function allowsScriptEdit1Recovery(left: string, right: string): boolean {
	if (!HAN_OR_KANA_SCRIPT_RE.test(left) && !HAN_OR_KANA_SCRIPT_RE.test(right)) {
		return true
	}

	return (
		Math.min(nonWhitespaceCodePointLength(left), nonWhitespaceCodePointLength(right)) >= MIN_HAN_JAPANESE_EDIT1_LENGTH
	)
}

const HANGUL_SYLLABLE_RUN_RE = /[\uAC00-\uD7A3]+/gu

/**
 * Decomposes Korean Hangul syllables (`U+AC00..U+D7A3`) into NFD Hangul Jamo sequences
 * (`U+1100..U+11FF`) for Jamo-level edit distance and skeleton matching.
 *
 * Non-Hangul characters remain untouched.
 *
 * @public
 */
export function decomposeHangulJamo(input: string): string {
	return input.replaceAll(HANGUL_SYLLABLE_RUN_RE, (run) => run.normalize("NFD"))
}

function codePointDamerauLevenshtein(a: readonly string[], b: readonly string[], maxDistance?: number): number {
	const la = a.length
	const lb = b.length

	if (maxDistance != null) {
		if (maxDistance <= 0) {
			return la === lb && a.every((ch, idx) => ch === b[idx]) ? 0 : 1
		}

		if (Math.abs(la - lb) > maxDistance) return maxDistance + 1
	}

	if (la === 0) return maxDistance != null ? Math.min(lb, maxDistance + 1) : lb

	if (lb === 0) return maxDistance != null ? Math.min(la, maxDistance + 1) : la

	let prev2 = new Int32Array(lb + 1)
	let prev = new Int32Array(lb + 1)
	let curr = new Int32Array(lb + 1)

	for (let j = 0; j <= lb; j++) {
		prev[j] = j
	}

	for (let i = 1; i <= la; i++) {
		curr[0] = i
		let rowMin = i

		for (let j = 1; j <= lb; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1
			let value = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)

			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				const transpose = prev2[j - 2]! + 1

				if (transpose < value) {
					value = transpose
				}
			}

			curr[j] = value

			if (value < rowMin) {
				rowMin = value
			}
		}

		if (maxDistance != null && rowMin > maxDistance) {
			return maxDistance + 1
		}

		const rotated = prev2
		prev2 = prev
		prev = curr
		curr = rotated
	}

	const result = prev[lb]!

	return maxDistance != null && result > maxDistance ? maxDistance + 1 : result
}

/**
 * Computes script-aware restricted Damerau-Levenshtein edit distance over Unicode code points.
 *
 * Decomposes Korean Hangul syllables via {@link decomposeHangulJamo} so single-Jamo typos
 * (`곰` vs `공`, `강남` vs `강담`) measure 1 Jamo edit rather than a full-syllable substitution.
 *
 * @public
 */
export function scriptAwareEditDistance(a: string, b: string, options?: { readonly maxDistance?: number }): number {
	const left = decomposeHangulJamo(a)
	const right = decomposeHangulJamo(b)

	if (left === right) return 0

	return codePointDamerauLevenshtein(Array.from(left), Array.from(right), options?.maxDistance)
}

/**
 * Computes normalized script-aware edit distance in `[0, 1]` over Unicode code points.
 *
 * Decomposes Korean Hangul syllables via {@link decomposeHangulJamo} before dividing by the
 * maximum code-point length (`곰` vs `공` = `1/3`, `강남` vs `강담` = `1/6`, `강남` vs `부산` = `5/6`).
 *
 * @public
 */
export function scriptAwareNormalizedEditDistance(a: string, b: string): number {
	const leftChars = Array.from(decomposeHangulJamo(a))
	const rightChars = Array.from(decomposeHangulJamo(b))
	const longest = Math.max(leftChars.length, rightChars.length)

	if (longest === 0) return 0

	return codePointDamerauLevenshtein(leftChars, rightChars) / longest
}

const SAINT_ABBREV_RE = /(^|[\s-])(ste?)\.?(?=[\s-]+\p{L})/giu

/**
 * Expands word-initial `St` / `St.` to `saint` and `Ste` / `Ste.` to `sainte`.
 *
 * Applies only before an alphabetic token (`St. Louis` → `saint Louis`, `St-Étienne` → `saint-Étienne`).
 * Leaves trailing `St` (as in `Main St`) and numbered streets (`St 11`) unchanged.
 *
 * @public
 */
export function expandSaintAbbreviation(input: string): string {
	return input.replaceAll(SAINT_ABBREV_RE, (_match, boundary: string, token: string) => {
		const expanded = token.toLowerCase() === "ste" ? "sainte" : "saint"

		return `${boundary}${expanded}`
	})
}
