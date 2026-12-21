// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-locale overrides for short or polysemous street-type tokens.
 *
 * A `null` entry explicitly suppresses a base mapping in that locale.
 * In English locales (`en`, `us`, `in`), `place` and `pl` map to the distinct `"place"` class,
 * whereas Romance, German, Polish, and `und` locales map them to `"square"`.
 */
export const LOCALE_THOROUGHFARE_OVERRIDES = {
	es: {
		c: "way",
		cr: "way",
		r: "way",
		k: "way",
		pl: "square",
		po: "promenade",
		psg: "promenade",
		clz: "road",
		calz: "road",
		priv: "court",
		prol: "road",
	},
	ca: {
		c: "way",
		cr: "way",
		pl: "square",
		psg: "promenade",
	},
	gl: {
		c: "way",
		r: "way",
		pl: "square",
	},
	eu: {
		c: "way",
		k: "way",
		pl: "square",
	},
	fr: {
		r: "way",
		allee: "alley",
		place: "square",
		pl: "square",
		psg: "alley",
		ham: "court",
		lot: "court",
		res: "court",
	},
	it: {
		v: "way",
		c: "promenade",
		p: "square",
		str: "road",
		pzta: "square",
		bgo: "way",
	},
	pt: {
		r: "way",
		pc: "square",
		pca: "square",
		lg: "square",
		al: "promenade",
		rod: "highway",
		lad: "alley",
		pct: "court",
		pcta: "court",
		qd: "court",
	},
	de: {
		pl: "square",
	},
	nl: {},
	pl: {
		al: "avenue",
		pl: "square",
		os: "place",
	},
	no: {},
	sv: {},
	vn: {
		ql: "highway",
		tl: "road",
		hl: "road",
	},
	en: {
		dr: "drive",
		place: "place",
		pl: "place",
		cr: "road",
		pass: "trail",
		ext: "road",
	},
	us: {
		dr: "drive",
		place: "place",
		pl: "place",
		cr: "road",
		sr: "road",
		cth: "highway",
		sth: "highway",
		ush: "highway",
		pass: "trail",
		ext: "road",
	},
	in: {
		dr: "drive",
		place: "place",
		pl: "place",
		cr: "road",
		pass: "trail",
		ext: "road",
	},
	und: {
		c: "way",
		r: "way",
		place: "square",
		pl: "square",
		psg: "promenade",
	},
} as const
