// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Indian states and union territories (ISO 3166-2:IN) plus historical state names.
 *
 * @see {@link https://www.iso.org/obp/ui/#iso:code:3166:IN ISO 3166-2:IN}
 */

/**
 * ISO 3166-2:IN two-letter state and union-territory codes mapped to canonical English names.
 */
export const IN_STATE_ABBREVIATIONS = {
	AN: "Andaman and Nicobar Islands",
	AP: "Andhra Pradesh",
	AR: "Arunachal Pradesh",
	AS: "Assam",
	BR: "Bihar",
	CG: "Chhattisgarh",
	CH: "Chandigarh",
	DH: "Dadra and Nagar Haveli and Daman and Diu",
	DL: "Delhi",
	GA: "Goa",
	GJ: "Gujarat",
	HP: "Himachal Pradesh",
	HR: "Haryana",
	JH: "Jharkhand",
	JK: "Jammu and Kashmir",
	KA: "Karnataka",
	KL: "Kerala",
	LA: "Ladakh",
	LD: "Lakshadweep",
	MH: "Maharashtra",
	ML: "Meghalaya",
	MN: "Manipur",
	MP: "Madhya Pradesh",
	MZ: "Mizoram",
	NL: "Nagaland",
	OD: "Odisha",
	PB: "Punjab",
	PY: "Puducherry",
	RJ: "Rajasthan",
	SK: "Sikkim",
	TN: "Tamil Nadu",
	TR: "Tripura",
	TS: "Telangana",
	UK: "Uttarakhand",
	UP: "Uttar Pradesh",
	WB: "West Bengal",
} as const satisfies Record<string, string>

/**
 * Legacy state/UT two-letter codes and former official spellings mapped to their current canonical names.
 */
export const IN_HISTORICAL_STATE_ALIASES = {
	OR: "Odisha",
	Orissa: "Odisha",
	TG: "Telangana",
	UA: "Uttarakhand",
	Uttaranchal: "Uttarakhand",
	Pondicherry: "Puducherry",
	"NCT of Delhi": "Delhi",
	"National Capital Territory of Delhi": "Delhi",
} as const satisfies Record<string, string>

/**
 * An ISO 3166-2:IN state or union-territory two-letter code.
 */
export type INStateAbbreviation = keyof typeof IN_STATE_ABBREVIATIONS

/**
 * Resolves an Indian state or union territory abbreviation or alias to its canonical name.
 *
 * Returns `null` when the value matches no state or union territory.
 */
export function resolveINStateName(input: string): string | null {
	const trimmed = input.trim()

	if (!trimmed) return null

	const upper = trimmed.toUpperCase()

	if (Object.hasOwn(IN_STATE_ABBREVIATIONS, upper)) {
		return IN_STATE_ABBREVIATIONS[upper as INStateAbbreviation]
	}

	for (const [alias, canonical] of Object.entries(IN_HISTORICAL_STATE_ALIASES)) {
		if (alias.toLowerCase() === trimmed.toLowerCase()) {
			return canonical
		}
	}

	return null
}
