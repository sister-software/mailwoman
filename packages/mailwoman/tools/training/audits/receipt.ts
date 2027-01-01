// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   What every training audit writes: its report, as tab-indented JSON with each `Map` in
 *   its insertion order, and the preflight receipt the GPU run checks before it trains.
 *
 *   The preflight receipt is written only after every audit a config declares
 *   has passed, so its presence is the pass.
 *   Its key binds it to the config's bytes and the set of file sha256s the corpus manifest
 *   lists, so the GPU run checks it in milliseconds without hashing a parquet file.
 */

import { readTrainingConfig, typedTrainingConfig } from "@mailwoman/corpus/training/config/load"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { orderedJSON } from "@mailwoman/sdk/values/json"

import { hostPath } from "#tools/training/sampler"

/**
 * How a report is serialized, as the Python audit that wrote it serialized it.
 */
export interface AuditReportOptions {
	/**
	 * Whether the file ends with a newline after the JSON.
	 *
	 * @default false
	 */
	trailingNewline?: boolean
}

/**
 * A report's text: tab-indented JSON with each `Map` in its insertion order.
 */
export function auditReportText(report: unknown, options: AuditReportOptions = {}): string {
	return orderedJSON(report, { indent: "\t" }) + (options.trailingNewline ? "\n" : "")
}

/**
 * Writes a report and prints where it went.
 */
export async function writeAuditReport(path: string, report: unknown, options: AuditReportOptions = {}): Promise<void> {
	await writeLocalTextFile(auditReportText(report, options), path)

	console.log(`wrote ${path}`)
}

/**
 * A map's entries sorted by key in code-point order, as Python's `sorted(d.items())` orders string keys.
 */
export function sortedByKey<V>(entries: Iterable<[string, V]>): Array<[string, V]> {
	return [...entries].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * A floor a config declares that the measured corpus doesn't meet.
 *
 * The report travels with the error, so a reader has the numbers that failed.
 */
export class AuditFloorError extends Error {
	readonly report: unknown

	constructor(message: string, report: unknown) {
		super(message)
		this.name = "AuditFloorError"
		this.report = report
	}
}

/**
 * Bumped when the key's inputs change, so an older receipt never satisfies a newer check.
 */
export const PREFLIGHT_RECEIPT_VERSION = 1

/**
 * The manifest keys a corpus listed its parquet files under before `files`, as `manifest_files` reads them.
 */
const RETIRED_MANIFEST_KEYS = ["sl" + "ices", "sh" + "ards"]

interface ManifestEntry {
	path?: string
	sha256?: string | null
	split_attribute?: { sha256?: string | null } | null
}

/**
 * The manifest's parquet file list: the first of `files` and the retired keys that holds a non-empty list.
 */
function listedParquetFiles(manifest: Record<string, unknown>): ManifestEntry[] {
	for (const key of ["files", ...RETIRED_MANIFEST_KEYS]) {
		const listed = manifest[key]

		if (Array.isArray(listed) && listed.length) return listed as ManifestEntry[]
	}

	return []
}

/**
 * The sorted, de-duplicated sha256s the corpus manifest lists for its files and their split attributes.
 *
 * @throws When the manifest is absent, lists no file, or lists a file without a sha256.
 */
export async function manifestFileDigests(corpusDir: string): Promise<string[]> {
	const manifest = `${corpusDir}/MANIFEST.json`

	if (!(await isFile(manifest))) throw new Error(`the preflight receipt key needs ${manifest}`)

	const digests = new Set<string>()

	for (const entry of listedParquetFiles(await readLocalJSONFile(manifest))) {
		if (!entry.sha256) {
			throw new Error(`${manifest} lists ${entry.path} with no sha256, so no receipt can bind it`)
		}

		digests.add(String(entry.sha256))

		const attribute = entry.split_attribute

		if (attribute && typeof attribute === "object" && attribute.sha256) {
			digests.add(String(attribute.sha256))
		}
	}

	if (!digests.size) throw new Error(`${manifest} lists no files, so no receipt can bind it`)

	return [...digests].toSorted()
}

async function fileSHA256(path: string): Promise<string> {
	return sha256Hex(await readLocalBuffer(path))
}

/**
 * The receipt key: a digest of the version, the config's sha256 and the manifest's file sha256 set.
 *
 * A config that sets a prominent-places table (`data.prominent_place_coverage`)
 * adds the digest of that table's `PLACES.json`.
 * The record holds the table's own sha256, so a receipt never outlives the
 * places table its coverage audit read.
 */
export async function preflightKey(configPath: string, corpusDir: string): Promise<string> {
	const config = typedTrainingConfig(await readTrainingConfig(configPath), configPath)
	const places = config.data.prominent_place_coverage
	const placesLines: string[] = []

	if (places) {
		const { prominentPlacesRecordDigest } = await import("#tools/training/audits/prominent/coverage")

		placesLines.push(`prominent-places ${await prominentPlacesRecordDigest(hostPath(places))}\n`)
	}

	const lines = [
		`preflight-v${PREFLIGHT_RECEIPT_VERSION}\n`,
		`config ${await fileSHA256(configPath)}\n`,
		...(await manifestFileDigests(corpusDir)).map((digest) => `file ${digest}\n`),
		...placesLines,
	]

	return sha256Hex(lines.join(""))
}

/**
 * Where the receipt for a key lives under the audit root.
 */
export function preflightReceiptPath(auditRoot: string, key: string): string {
	return `${auditRoot}/preflight-${key}.json`
}

/**
 * The source tree a receipt's audits ran from: the commit, and whether `packages/` held no change to it.
 */
export interface PreflightSource {
	commit: string
	clean: boolean
}

/**
 * Writes the receipt for audits that all passed and returns its key, the token the GPU run presents.
 *
 * `source` records the tree the audits ran from.
 * `reusablePreflightReceipt` reads it.
 */
export async function writePreflightReceipt(
	auditRoot: string,
	configPath: string,
	corpusDir: string,
	audits: readonly string[],
	reports: Record<string, string>,
	source?: PreflightSource
): Promise<string> {
	const key = await preflightKey(configPath, corpusDir)

	const body = {
		version: PREFLIGHT_RECEIPT_VERSION,
		key,
		config: configPath,
		config_sha256: await fileSHA256(configPath),
		corpus_dir: corpusDir,
		manifest_file_count: (await manifestFileDigests(corpusDir)).length,
		audits: [...audits].toSorted(),
		reports,
		...(source ? { commit: source.commit, tree_clean: source.clean } : {}),
	}

	await writeLocalTextFile(
		orderedJSON(body, { indent: "\t", sortKeys: true }) + "\n",
		preflightReceiptPath(auditRoot, key)
	)

	return key
}

/**
 * A receipt that a new preflight may present in place of running its audits again.
 */
export interface ReusablePreflightReceipt {
	key: string
	path: string
	reports: Record<string, string>
}

/**
 * Returns the receipt for this config and corpus when it can stand in for running
 * the audits, or `null` with why it can't.
 *
 * The key binds the config's bytes, the manifest's file digests and the places table,
 * and leaves out the audit code.
 * A receipt stands in only when it records a pass for every `required` audit
 * and was written from a tree with no change under `packages/` at `source.commit`,
 * and only for a `source` with no change under `packages/` either.
 * Any other tree runs the audits again.
 */
export async function reusablePreflightReceipt(
	auditRoot: string,
	configPath: string,
	corpusDir: string,
	required: readonly string[],
	source: PreflightSource
): Promise<{ receipt: ReusablePreflightReceipt | null; reason: string }> {
	if (!source.clean) return { receipt: null, reason: "the working tree has changes under packages/" }

	const key = await preflightKey(configPath, corpusDir)
	const path = preflightReceiptPath(auditRoot, key)

	if (!(await isFile(path))) return { receipt: null, reason: `no receipt at ${path}` }

	const body = await readLocalJSONFile<{
		version?: number
		key?: string
		audits?: string[]
		reports?: Record<string, string>
		commit?: string
		tree_clean?: boolean
	}>(path)

	if (body.version !== PREFLIGHT_RECEIPT_VERSION || body.key !== key) {
		return { receipt: null, reason: `${path} is not a version-${PREFLIGHT_RECEIPT_VERSION} receipt for this key` }
	}

	if (body.commit !== source.commit || body.tree_clean !== true) {
		return {
			receipt: null,
			reason: `${path} was written at ${body.commit ?? "an unrecorded commit"}${body.tree_clean === true ? "" : " from a changed tree"}, not ${source.commit}`,
		}
	}

	const missing = [...new Set(required)].filter((audit) => !(body.audits ?? []).includes(audit))

	if (missing.length) return { receipt: null, reason: `${path} records no pass for ${missing.toSorted().join(", ")}` }

	return { receipt: { key, path, reports: body.reports ?? {} }, reason: `${path} was written at ${source.commit}` }
}

/**
 * The GPU run found no receipt matching its config and corpus.
 */
export class PreflightReceiptError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "PreflightReceiptError"
	}
}

/**
 * Refuses unless `token` is this config and corpus's key and its receipt records every `required` audit.
 */
export async function verifyPreflightReceipt(
	auditRoot: string,
	configPath: string,
	corpusDir: string,
	token: string,
	required: readonly string[]
): Promise<void> {
	if (!token) throw new PreflightReceiptError("no preflight token: run the CPU preflight before allocating a GPU")

	const key = await preflightKey(configPath, corpusDir)

	if (token !== key) {
		throw new PreflightReceiptError(
			`the preflight token ${token.slice(0, 12)}… was issued for other config or manifest bytes than these (${key.slice(0, 12)}…)`
		)
	}

	const path = preflightReceiptPath(auditRoot, key)

	const body = await readLocalJSONFile<{ version?: number; key?: string; audits?: string[] }>(path).catch(() => {
		throw new PreflightReceiptError(`the preflight receipt ${path} is unreadable`)
	})

	if (body.version !== PREFLIGHT_RECEIPT_VERSION || body.key !== key) {
		throw new PreflightReceiptError(`${path} is not a version-${PREFLIGHT_RECEIPT_VERSION} receipt for key ${key}`)
	}

	const missing = [...new Set(required)].filter((audit) => !(body.audits ?? []).includes(audit)).toSorted()

	if (missing.length) {
		throw new PreflightReceiptError(`${path} records no pass for [${missing.map((m) => `'${m}'`).join(", ")}]`)
	}
}

/**
 * The digest of the config file and the corpus manifest, each prefixed by its length as an
 * 8-byte big-endian integer: the token that binds a passing corpus-receipt audit to those bytes.
 */
export async function corpusReceiptBinding(configPath: string, corpusDir: string): Promise<string> {
	const manifest = `${corpusDir}/MANIFEST.json`

	if (!(await isFile(manifest))) throw new Error(`required corpus receipt binding needs ${manifest}`)

	const parts: Buffer[] = []

	for (const path of [configPath, manifest]) {
		const contents = await readLocalBuffer(path)
		const length = Buffer.alloc(8)

		length.writeBigUInt64BE(BigInt(contents.length))
		parts.push(length, contents)
	}

	return sha256Hex(Buffer.concat(parts))
}
