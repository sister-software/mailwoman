// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Stream rooftop address records out of a BAN `adresses-<dept>.csv` dump (adresse.data.gouv.fr).
 *
 *   The dump is a `;`-delimited, header-first CSV in which every row already contains
 *   the full tuple — `numero`, `rep`, `nom_voie`, `code_postal`, `nom_commune`,
 *   `lon`/`lat` — so there's no OSM-style "association gap" (a point with no street):
 *   BAN is a structured government register rather than a community tag soup.
 *   We stream line-by-line (the national set is 26M rows / ~5 GB uncompressed);
 *   `.csv.gz` inputs are transparently gunzipped.
 *
 *   The columns are located by name from the header row rather than by fixed position,
 *   so a future BAN schema addition can't silently shift the tuple.
 *   Values contain no embedded `;` (the dumps are uniform-arity — verified 23 fields
 *   across every département), so a plain split is correct and fast.
 *
 *   A literal `"` inside a field (rare) is kept verbatim, never treated as a CSV quote wrapper.
 *
 *   Also reads `nom_ld` ("nom du lieu-dit"), the hamlet/place name filled on 6.94% of rows nationally —
 *   surfaced as {@link BANAddrRecord.lieuDit}, cleaned of the survey-documented junk/dup patterns
 *   via {@link cleanLieuDit} (`.superpowers/sdd/deploc-world-survey.md`, FR section, 2026-07-22).
 */

import { gunzipChunks } from "@mailwoman/platform-node/fs/compression"
import type { PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"
import { createReadStream } from "spliterator/node/fs"

/**
 * One BAN address point.
 *
 * Every field but `rep`/`postcode`/`city`/`lieuDit` is guaranteed present by the source.
 */
export interface BANAddrRecord {
	/**
	 * `numero` — the house number (numeric in BAN. The `rep` suffix is stored separately).
	 */
	numero: string
	/**
	 * `rep` — the repetition indicator (`bis`, `ter`, `quater`, `a`, `b`, …), or null when absent.
	 */
	rep: string | null
	/**
	 * `nom_voie` — the street/voie name, already in full form ("Route de …", "Rue du …").
	 */
	street: string
	/**
	 * `code_postal` — the 5-digit postcode (nullable: a handful of lieu-dit rows omit it).
	 */
	postcode: string | null
	/**
	 * `nom_commune` — the commune (locality) name.
	 */
	city: string | null
	/**
	 * `nom_ld` ("nom du lieu-dit").
	 *
	 * The hamlet/place name below the commune, cleaned via {@link cleanLieuDit}.
	 *
	 * Filled on 6.94% of BAN rows nationally.
	 * Null on the rest and on any row whose raw value is junk/duplicate (see {@link cleanLieuDit} for
	 * the filter breakdown — survey: `.superpowers/sdd/deploc-world-survey.md`, FR section, 2026-07-22).
	 */
	lieuDit: string | null
	lon: number
	lat: number
	/**
	 * `code_insee` — the commune's stable insee key (`nom_commune` is a display name).
	 */
	codeInsee: string | null
	/**
	 * `certification_commune` — 1 when the commune certified the address, 0 when it didn't.
	 * Null when the column is blank.
	 *
	 * Preserved verbatim so a coverage basis can be computed per commune rather than inferred from a share.
	 */
	certified: number | null
	/**
	 * `id` — BAN's identifier for the address, such as `75103_ka7f7y_00001`, or null when blank.
	 */
	id: string | null
	/**
	 * `libelle_acheminement` — the postal city La Poste routes to, such as `PARIS` for every arrondissement.
	 */
	postalCity: string | null
	/**
	 * `nom_ancienne_commune` — the former commune of an address in a merged commune (`commune nouvelle`).
	 */
	formerCommune: string | null
	/**
	 * `type_position` — how BAN placed the point, such as `entrée`, `bâtiment` or `parcelle`.
	 */
	positionType: string | null
	/**
	 * `alias` — alternate or former street name recorded by BAN, cleaned via {@link cleanStreetAlias}.
	 * Null when absent, blank, or identical to `nom_voie`.
	 */
	alias: string | null
}

/**
 * The BAN CSV columns this ingest reads (validated against the first parsed row — header drift fails loudly).
 */
const REQUIRED_COLUMNS = [
	"numero",
	"rep",
	"nom_voie",
	"code_postal",
	"nom_commune",
	"nom_ld",
	"lon",
	"lat",
	"code_insee",
	"certification_commune",
	"id",
	"libelle_acheminement",
	"nom_ancienne_commune",
	"type_position",
] as const

/**
 * Chunk size used while streaming BAN CSV bytes from disk.
 */
const CSV_READ_HIGH_WATER_MARK = 64 * 1024

/**
 * Literal header-leak: an upstream ingestion bug in the government CSV emits the column name
 * itself as a `nom_ld` value on some rows (survey: 24,305 rows nationally, 1.3% of filled `nom_ld`).
 */
const LIEU_DIT_HEADER_LEAK = "lieudit_complement_nom"

/**
 * Placeholder sentinel (`_1`, `_23`, …), not a place name (survey: 1,671 rows, 0.09% of filled).
 */
const LIEU_DIT_PLACEHOLDER_PATTERN = /^_[0-9]+$/

/**
 * `"ancienne commune : <name>"` — real signal (a merged commune's former name),
 * but the survey explicitly flags it as needing a strip/parse step rather than
 * raw-label use (survey: 3,709 rows, 0.2% of filled).
 *
 * Dropped here rather than mis-emitted as a literal lieu-dit surface.
 * This bucket has no separate signal parser in the current scope.
 */
const LIEU_DIT_ANCIENNE_COMMUNE_PREFIX_PATTERN = /^ancienne commune\s*:/i

/**
 * Clean a raw `nom_ld` value against the survey's junk/dup breakdown.
 *
 * Of the 6.94% of BAN rows carrying a `nom_ld` value, ~6.6% of those are junk
 * or an exact duplicate of the commune name.
 * This filter keeps the clean ~93.4% (~1.69M rows nationally) for {@link BANAddrRecord.lieuDit}.
 * Exported for testing.
 */
export function cleanLieuDit(raw: string | null, commune: string | null): string | null {
	const trimmed = raw?.trim()

	if (!trimmed) return null

	if (trimmed === LIEU_DIT_HEADER_LEAK) return null

	if (LIEU_DIT_PLACEHOLDER_PATTERN.test(trimmed)) return null

	if (LIEU_DIT_ANCIENNE_COMMUNE_PREFIX_PATTERN.test(trimmed)) return null

	// Exact duplicate of the commune name (case-insensitive).
	// This column adds no new signal.
	// It would relabel locality a second time (survey: 89,977 rows, 5.0% of filled).
	if (commune && trimmed.localeCompare(commune, undefined, { sensitivity: "base" }) === 0) return null

	return trimmed
}

/**
 * Clean a raw BAN `alias` street-name value.
 *
 * Returns `null` when the column is absent, blank, or identical to `street` under
 * base-character comparison (case and diacritic insensitive).
 */
export function cleanStreetAlias(raw: string | null | undefined, street: string | null | undefined): string | null {
	const trimmed = raw?.trim()

	if (!trimmed) return null

	const activeStreet = street?.trim()

	if (activeStreet && trimmed.localeCompare(activeStreet, undefined, { sensitivity: "base" }) === 0) return null

	return trimmed
}

/**
 * Throw if the dump's header is missing a required column.
 * A rename upstream must not silently skip every row.
 */
function assertRequiredColumns(row: Record<string, unknown>): void {
	for (const name of REQUIRED_COLUMNS) {
		if (!(name in row)) {
			throw new Error(`BAN CSV header is missing required column "${name}" (got: ${Object.keys(row).join(", ")})`)
		}
	}
}

/**
 * An asynchronous byte source over `csvPath`, transparently gunzipping a `.csv.gz` input.
 */
async function openCSV(csvPath: PathBuilderLike): Promise<AsyncIterable<Uint8Array | string>> {
	// spliterator's `createReadStream` opens only a primitive string.
	// It reads stdin for any other value, including a PathBuilder.
	const path = csvPath.toString()
	const raw = await createReadStream(path, CSV_READ_HIGH_WATER_MARK)

	return path.endsWith(".gz") ? gunzipChunks(raw) : raw
}

/**
 * Stream every address point from one BAN département dump, geometry taken
 * straight from the source `lon`/`lat` (WGS84).
 *
 * Rows with a non-finite coordinate or an empty `nom_voie`/`numero` are skipped
 * (yield-side filtering is the caller's job for anything finer).
 * The `rep` suffix is normalized to lower-case or null.
 */
export async function* extractBANAddrPoints(csvPath: PathBuilderLike): AsyncGenerator<BANAddrRecord> {
	// CSVSpliterator handles quoted fields and embedded delimiters.
	// `split(";")` leaked CSV quotes into lieu-dit street keys (#1044).
	// The parser unwraps quoted fields and folds doubled inner quotes.
	// A quoted `;` stays within its field.
	let checkedHeader = false

	for await (const row of CSVSpliterator.fromAsync<Record<string, string>>(await openCSV(csvPath), {
		columnDelimiter: ";",
	})) {
		if (!checkedHeader) {
			assertRequiredColumns(row)
			checkedHeader = true
		}

		const numero = row.numero
		const street = row.nom_voie

		if (!numero || !street) continue
		// `Number("")` returns finite zero.
		// The non-empty coordinate check prevents an empty value from producing a bogus (0,0) point.
		// The finite check catches other invalid values.
		const lonStr = row.lon
		const latStr = row.lat

		if (!lonStr || !latStr) continue
		const lon = Number(lonStr)
		const lat = Number(latStr)

		if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
		const rep = row.rep
		const postcode = row.code_postal
		const city = row.nom_commune
		const lieuDit = cleanLieuDit(row.nom_ld ?? null, city || null)
		const alias = cleanStreetAlias(row.alias ?? null, street)

		const certification = row.certification_commune

		yield {
			numero,
			rep: rep ? rep.toLowerCase() : null,
			street,
			postcode: postcode || null,
			city: city || null,
			lieuDit,
			lon,
			lat,
			codeInsee: row.code_insee || null,
			certified: certification === "1" ? 1 : certification === "0" ? 0 : null,
			id: row.id || null,
			postalCity: row.libelle_acheminement || null,
			formerCommune: row.nom_ancienne_commune || null,
			positionType: row.type_position || null,
			alias,
		}
	}
}
