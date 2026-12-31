// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Resolves corpus source and register identifiers to their declared {@link CoordinateProvenance}.
 *
 * Delegates register-level provenance to `REGISTER_COORDINATE_PROVENANCE` in `@mailwoman/corpus/registers`.
 * Applies source-level legal and synthetic classifications for built corpus parquets
 * whose `register` column stores formatting sub-registers.
 */

import {
	CoordinateProvenance,
	lookupRegisterProvenance,
	REGISTER_COORDINATE_PROVENANCE,
	SourceRegister,
} from "@mailwoman/corpus/registers"

import { directRegisterKind } from "#tools/training/dark-matter/registers"

/**
 * Corpus source names governed by South Korea's Road Name Address Act Article 25(10)
 * (`도로명주소법 제25조 제10항`), which prohibits ingesting publisher address-point coordinates.
 */
const LEGAL_ADMIN_ONLY_SOURCES: ReadonlySet<string> = new Set(["juso-kr", "localdata-kr"])

/**
 * Corpus source prefixes that synthesize, splice, or strip address fragments
 * instead of representing real-world georeferenced records.
 */
const SYNTHETIC_SOURCE_PREFIXES: readonly string[] = ["invented-", "fragment-", "spliced-", "deepseek-", "codex-"]

/**
 * Returns the {@link CoordinateProvenance} for a corpus row's `(source, register)` pair.
 */
export function classifyDarkMatterProvenance(source: string, register?: string | null): CoordinateProvenance {
	if (LEGAL_ADMIN_ONLY_SOURCES.has(source)) {
		return REGISTER_COORDINATE_PROVENANCE[SourceRegister.KoreaJuso]
	}

	if (SYNTHETIC_SOURCE_PREFIXES.some((prefix) => source.startsWith(prefix))) {
		return CoordinateProvenance.SyntheticNoCoords
	}

	if (directRegisterKind(source) != null) {
		return CoordinateProvenance.DirectRegisterID
	}

	const fromRegister = lookupRegisterProvenance(register)

	if (fromRegister != null) {
		return fromRegister
	}

	return CoordinateProvenance.GoldSpanAdminPostcode
}
