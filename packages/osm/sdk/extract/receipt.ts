// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   OpenStreetMap extract provenance: file name, URL, SHA-256 digest, and snapshot date.
 *
 *   A Geofabrik `-latest` URL serves a new file every day, so the URL doesn't identify the input.
 *   The digest does.
 *
 *   `tools/fetch/extract.ts` writes a receipt beside each download, and this module verifies it.
 *   Geofabrik builds and `hrt extract` consumers call {@link assertExtractProvenance}.
 */

import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { isoDate } from "@mailwoman/sdk/values/time"
import { basename, type PathBuilderLike } from "path-ts"

import type { GeofabrikExtractReceipt } from "#sdk/fetch"

const SHA256_HEX = /^[0-9a-f]{64}$/
const ISO_CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * The input-file provenance an OpenStreetMap layer manifest records.
 */
export interface ExtractProvenance {
	/**
	 * The extract file name recorded by the receipt (such as `great-britain-261016.osm.pbf`),
	 * or the basename of the input file when built without a receipt.
	 */
	filename: string
	/**
	 * The URL the extract was downloaded from.
	 */
	sourceURL: string
	/**
	 * The SHA-256 of the extract's bytes as lowercase hex, measured by this build.
	 */
	sourceSHA256: string
	/**
	 * The `YYYY-MM-DD` date in the server's `Last-Modified` header or planet snapshot date.
	 * This date identifies the snapshot.
	 *
	 * `null` when the extract has no receipt or the server sent no such header.
	 */
	snapshotDate: string | null
}

function isValidSnapshotDate(value: string): boolean {
	if (!ISO_CALENDAR_DATE.test(value)) return false

	const parsed = new Date(`${value}T00:00:00.000Z`)

	return Number.isFinite(parsed.getTime()) && isoDate(parsed) === value
}

function isValidExtractFilename(value: unknown): value is string {
	if (typeof value !== "string") return false

	const trimmed = value.trim()

	return trimmed.length > 0 && trimmed === value && !/[/\\]/.test(trimmed) && trimmed !== "." && trimmed !== ".."
}

/**
 * Validate every field of an {@link ExtractProvenance} record.
 *
 * @throws When any required provenance field is absent or malformed.
 */
export function assertExtractProvenance(provenance: ExtractProvenance, context = "osm extract provenance"): void {
	if (!isValidExtractFilename(provenance.filename)) {
		throw new Error(`${context}: filename must be a non-empty basename without path separators`)
	}

	if (typeof provenance.sourceURL !== "string" || !provenance.sourceURL.trim().length) {
		throw new Error(`${context}: sourceURL must be a non-empty string`)
	}

	if (typeof provenance.sourceSHA256 !== "string" || !SHA256_HEX.test(provenance.sourceSHA256)) {
		throw new Error(`${context}: sourceSHA256 must be 64 lowercase hex characters`)
	}

	if (provenance.snapshotDate != null && !isValidSnapshotDate(provenance.snapshotDate)) {
		throw new Error(`${context}: snapshotDate must be a YYYY-MM-DD calendar date, got ${provenance.snapshotDate}`)
	}
}

/**
 * The receipt path `tools/fetch/extract.ts` writes beside an extract.
 */
export function extractReceiptPath(pbf: PathBuilderLike): string {
	return `${pbf.toString()}.receipt.json`
}

/**
 * Read an extract's provenance from its receipt, or from the URL the caller states.
 *
 * The extract is hashed in both cases, and missing or malformed receipt fields throw.
 * A digest mismatch throws because the file no longer matches the recorded download.
 *
 * A caller URL or snapshot date that differs from the receipt throws for the same reason.
 * Without a receipt, the caller passes the download URL so the manifest records it.
 *
 * @throws When the receipt is malformed, disagrees with the file, or lacks a URL.
 */
export async function readExtractProvenance(
	pbf: PathBuilderLike,
	options: { sourceURL?: string; snapshotDate?: string | null } = {}
): Promise<ExtractProvenance> {
	const receiptPath = extractReceiptPath(pbf)
	const sourceSHA256 = await sha256File(pbf)

	if (!(await pathExists(receiptPath))) {
		if (!options.sourceURL || !options.sourceURL.trim().length) {
			throw new Error(
				`${pbf.toString()} has no receipt at ${receiptPath}. Download it with packages/osm/tools/fetch/extract.ts, ` +
					"which writes one, or pass --source-url with the address it was downloaded from."
			)
		}

		const provenance: ExtractProvenance = {
			filename: basename(pbf.toString()),
			sourceURL: options.sourceURL,
			sourceSHA256,
			snapshotDate: options.snapshotDate ?? null,
		}

		assertExtractProvenance(provenance, pbf.toString())

		return provenance
	}

	const raw = await readLocalJSONFile<unknown>(receiptPath)

	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error(`malformed receipt at ${receiptPath}: expected a JSON object`)
	}

	const receipt = raw as Partial<GeofabrikExtractReceipt>

	if (!isValidExtractFilename(receipt.filename)) {
		throw new Error(`malformed receipt at ${receiptPath}: filename must be a non-empty basename`)
	}

	if (typeof receipt.source_url !== "string" || !receipt.source_url.trim().length) {
		throw new Error(`malformed receipt at ${receiptPath}: source_url must be a non-empty string`)
	}

	if (typeof receipt.sha256 !== "string" || !SHA256_HEX.test(receipt.sha256)) {
		throw new Error(`malformed receipt at ${receiptPath}: sha256 must be 64 lowercase hex characters`)
	}

	if (receipt.sha256 !== sourceSHA256) {
		throw new Error(
			`${pbf.toString()} hashes to ${sourceSHA256}, and its receipt ${receiptPath} records ${receipt.sha256}. ` +
				"The file changed after it was downloaded. Download it again so the manifest records the bytes it was built from."
		)
	}

	if (options.sourceURL && options.sourceURL !== receipt.source_url) {
		throw new Error(
			`--source-url ${options.sourceURL} differs from the receipt's source_url ${receipt.source_url} for ${pbf.toString()}`
		)
	}

	let snapshotDate: string | null = null

	if (receipt.last_modified != null) {
		if (typeof receipt.last_modified !== "string" || !receipt.last_modified.trim().length) {
			throw new TypeError(`malformed receipt at ${receiptPath}: last_modified must be a date string or null`)
		}

		const parsed = new Date(receipt.last_modified)

		if (!Number.isFinite(parsed.getTime())) {
			throw new TypeError(`malformed receipt at ${receiptPath}: unparseable last_modified ${receipt.last_modified}`)
		}

		snapshotDate = isoDate(parsed)
	}

	if (options.snapshotDate != null && snapshotDate != null && options.snapshotDate !== snapshotDate) {
		throw new Error(
			`snapshotDate ${options.snapshotDate} differs from the receipt's snapshot date ${snapshotDate} for ${pbf.toString()}`
		)
	}

	const provenance: ExtractProvenance = {
		filename: receipt.filename,
		sourceURL: receipt.source_url,
		sourceSHA256,
		snapshotDate: snapshotDate ?? options.snapshotDate ?? null,
	}

	assertExtractProvenance(provenance, receiptPath)

	return provenance
}
