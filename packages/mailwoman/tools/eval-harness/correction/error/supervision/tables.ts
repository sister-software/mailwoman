// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lookup tables and regex patterns for programmatic token-diff corruption alignment
 * and locale-aware surface perturbation generation.
 */

/**
 * Matches any Unicode letter character inside a segmented byte unit.
 */
export const LETTER_RE = /\p{L}/u

/**
 * Matches tokens composed solely of Latin letters, decimal digits, punctuation, and symbols.
 */
export const LATIN_ONLY_RE = /^[\p{Script=Latin}\p{Nd}\p{P}\p{S}]+$/u

/**
 * Matches Han ideographs, Hiragana, or Katakana characters for Japanese and CJK rules.
 */
export const CJK_OR_KANA_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Matches halfwidth Katakana scalars (`U+FF65` to `U+FF9F`).
 */
export const HALFWIDTH_KATAKANA_RE = /[\uFF65-\uFF9F]/u

/**
 * Matches fullwidth ASCII alphanumerics, fullwidth hyphen-minus, or prolonged sound marks.
 */
export const FULLWIDTH_ALNUM_OR_DASH_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF0D\u30FC]/u

/**
 * Matches common postcode token shapes across numeric and alphanumeric national formats.
 */
export const POSTCODE_TOKEN_RE = /^(?:\d{4,6}|[A-Z]{1,2}\d[A-Z\d]?|\d{3}-\d{4}|\d{5}-\d{4})$/iu

/**
 * Matches 4-to-6-character tokens mixing digits with OCR-confusable letters (`O`, `I`, `l`, `S`, `B`, `Z`).
 */
export const OCR_POSTCODE_TOKEN_RE = /^(?=.*\d)(?=.*[OIlSBZ])[0-9OIlSBZ]{4,6}$/u

/**
 * Canonical thoroughfare, unit, and directional equivalence map for valid postal abbreviations.
 */
export const ABBREVIATION_CANONICAL: Readonly<Record<string, string>> = {
	st: "street",
	street: "street",
	str: "strasse",
	strasse: "strasse",
	straße: "strasse",
	ave: "avenue",
	av: "avenue",
	avenue: "avenue",
	rd: "road",
	road: "road",
	dr: "drive",
	drive: "drive",
	ln: "lane",
	lane: "lane",
	ct: "court",
	court: "court",
	blvd: "boulevard",
	bd: "boulevard",
	boulevard: "boulevard",
	pl: "place",
	place: "place",
	trl: "trail",
	trail: "trail",
	pkwy: "parkway",
	parkway: "parkway",
	hwy: "highway",
	highway: "highway",
	cir: "circle",
	circle: "circle",
	ter: "terrace",
	terrace: "terrace",
	sq: "square",
	square: "square",
	rte: "route",
	route: "route",
	ch: "chemin",
	chemin: "chemin",
	r: "rue",
	rue: "rue",
	ste: "suite",
	suite: "suite",
	apt: "apartment",
	apartment: "apartment",
	fl: "floor",
	floor: "floor",
	bldg: "building",
	building: "building",
	n: "north",
	north: "north",
	s: "south",
	south: "south",
	e: "east",
	east: "east",
	w: "west",
	west: "west",
	ne: "northeast",
	northeast: "northeast",
	nw: "northwest",
	northwest: "northwest",
	se: "southeast",
	southeast: "southeast",
	sw: "southwest",
	southwest: "southwest",
	ул: "улица",
	улица: "улица",
	пр: "проспект",
	проспект: "проспект",
	д: "дом",
	кв: "квартира",
}

/**
 * Short postal abbreviation forms labeled `valid_abbreviation` on clean and abbreviated inputs.
 */
export const ABBREVIATION_SHORT_FORMS = new Set([
	"st",
	"ave",
	"av",
	"rd",
	"dr",
	"ln",
	"ct",
	"blvd",
	"bd",
	"pl",
	"trl",
	"pkwy",
	"hwy",
	"cir",
	"ter",
	"sq",
	"rte",
	"ch",
	"str",
	"ste",
	"apt",
	"fl",
	"bldg",
	"n",
	"s",
	"e",
	"w",
	"ne",
	"nw",
	"se",
	"sw",
	"ул",
	"пр",
	"д",
	"кв",
])

/**
 * Thoroughfare suffix and CJK block tokens whose omission maps to `omitted_suffix`.
 */
export const THOROUGHFARE_SUFFIX_TOKENS = new Set([
	"st",
	"street",
	"ave",
	"av",
	"avenue",
	"rd",
	"road",
	"dr",
	"drive",
	"ln",
	"lane",
	"ct",
	"court",
	"way",
	"blvd",
	"bd",
	"boulevard",
	"pl",
	"place",
	"trl",
	"trail",
	"pkwy",
	"parkway",
	"cir",
	"circle",
	"ter",
	"terrace",
	"hwy",
	"highway",
	"rue",
	"chemin",
	"allée",
	"allee",
	"impasse",
	"square",
	"straße",
	"strasse",
	"str",
	"weg",
	"platz",
	"veien",
	"vegen",
	"gata",
	"gate",
	"丁",
	"目",
	"通",
	"番",
	"地",
])

/**
 * Cardinal and intercardinal directional tokens whose omission maps to `omitted_directional`.
 */
export const DIRECTIONAL_TOKENS = new Set([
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
	"nord",
	"sud",
	"est",
	"ouest",
	"øst",
	"vest",
])

/**
 * Adjacent physical keys on a standard QWERTY keyboard layout.
 */
export const KEYBOARD_NEIGHBORS_QWERTY: Readonly<Record<string, string>> = {
	a: "qwsz",
	b: "vghn",
	c: "xdfv",
	d: "serfcx",
	e: "wsdr",
	f: "drtgvc",
	g: "ftyhbv",
	h: "gyujnb",
	i: "ujko",
	j: "huikmn",
	k: "jiolm",
	l: "kop",
	m: "njk",
	n: "bhjm",
	o: "iklp",
	p: "ol",
	q: "wa",
	r: "edft",
	s: "awedxz",
	t: "rfgy",
	u: "yhji",
	v: "cfgb",
	w: "qase",
	x: "zsdc",
	y: "tghu",
	z: "asx",
}

/**
 * Adjacent physical keys on French and Belgian AZERTY keyboard layouts.
 */
export const KEYBOARD_NEIGHBORS_AZERTY: Readonly<Record<string, string>> = {
	...KEYBOARD_NEIGHBORS_QWERTY,
	a: "zq",
	z: "aes",
	q: "asw",
	w: "sxq",
	m: "lp",
}

/**
 * Adjacent physical keys on German, Austrian, and Swiss QWERTZ keyboard layouts.
 */
export const KEYBOARD_NEIGHBORS_QWERTZ: Readonly<Record<string, string>> = {
	...KEYBOARD_NEIGHBORS_QWERTY,
	z: "tugh",
	y: "asx",
}

/**
 * ISO-3166 alpha-2 countries using AZERTY keyboard adjacency for synthetic typos.
 */
export const AZERTY_COUNTRIES = new Set(["FR", "BE"])

/**
 * ISO-3166 alpha-2 countries using QWERTZ keyboard adjacency for synthetic typos.
 */
export const QWERTZ_COUNTRIES = new Set(["DE", "AT", "CH"])

/**
 * Latin phonetic and double-letter orthographic substitution pairs.
 */
export const LATIN_PHONETIC_RULES: ReadonlyArray<readonly [RegExp, string]> = [
	[/ph/i, "f"],
	[/ck/i, "k"],
	[/ee/i, "ea"],
	[/ie/i, "ei"],
	[/ou/i, "u"],
	[/sch/i, "sh"],
	[/eau/i, "o"],
	[/ll/i, "l"],
	[/ss/i, "s"],
	[/tt/i, "t"],
	[/rr/i, "r"],
	[/nn/i, "n"],
	[/ch/i, "sh"],
]

/**
 * Japanese Kanji-to-Kana chome, administrative suffix, and dakuten slip pairs.
 */
export const JAPANESE_CHOME_AND_KANA_SLIPS: ReadonlyArray<readonly [string, string]> = [
	["丁目", "ちょうめ"],
	["番地", "ばんち"],
	["区", "く"],
	["市", "し"],
	["町", "ちょう"],
	["県", "けん"],
	["都", "と"],
	["が", "か"],
	["だ", "た"],
	["ば", "は"],
	["ぱ", "ば"],
	["ざ", "さ"],
	["じ", "し"],
	["ず", "す"],
	["ど", "と"],
	["ご", "こ"],
	["ぼ", "ほ"],
]

/**
 * Fullwidth-to-halfwidth Katakana mapping for Japanese width-slip perturbations.
 */
export const KATAKANA_TO_HALFWIDTH: Readonly<Record<string, string>> = {
	ア: "ｱ",
	イ: "ｲ",
	ウ: "ｳ",
	エ: "ｴ",
	オ: "ｵ",
	カ: "ｶ",
	キ: "ｷ",
	ク: "ｸ",
	ケ: "ｹ",
	コ: "ｺ",
	サ: "ｻ",
	シ: "ｼ",
	ス: "ｽ",
	セ: "ｾ",
	ソ: "ｿ",
	タ: "ﾀ",
	チ: "ﾁ",
	ツ: "ﾂ",
	テ: "ﾃ",
	ト: "ﾄ",
	ナ: "ﾅ",
	ニ: "ﾆ",
	ヌ: "ﾇ",
	ネ: "ﾈ",
	ノ: "ﾉ",
	ハ: "ﾊ",
	ヒ: "ﾋ",
	フ: "ﾌ",
	ヘ: "ﾍ",
	ホ: "ﾎ",
	マ: "ﾏ",
	ミ: "ﾐ",
	ム: "ﾑ",
	メ: "ﾒ",
	モ: "ﾓ",
	ヤ: "ﾔ",
	ユ: "ﾕ",
	ヨ: "ﾖ",
	ラ: "ﾗ",
	リ: "ﾘ",
	ル: "ﾙ",
	レ: "ﾚ",
	ロ: "ﾛ",
	ワ: "ﾜ",
	ン: "ﾝ",
	ー: "ｰ",
}

/**
 * Common Cyrillic, Arabic, and Devanagari orthographic confusion pairs.
 */
export const NON_LATIN_ORTHOGRAPHIC_SLIPS: ReadonlyArray<readonly [string, string]> = [
	["е", "и"],
	["о", "а"],
	["т", "д"],
	["ة", "ه"],
	["أ", "ا"],
	["إ", "ا"],
	["ي", "ى"],
	["श", "स"],
	["ष", "स"],
	["ी", "ि"],
	["ू", "ु"],
]

/**
 * Digit-to-letter OCR confusion table for synthetic postcode corruptions.
 */
export const OCR_DIGIT_MAP: Readonly<Record<string, string>> = {
	"0": "O",
	"1": "I",
	"5": "S",
	"8": "B",
	"2": "Z",
}
