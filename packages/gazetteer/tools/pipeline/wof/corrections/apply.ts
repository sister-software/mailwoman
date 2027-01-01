// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Applies a ledger of checked gazetteer corrections to the Who's On First records of the
 *   `mailwoman` fork clones.
 *
 *   Each entry states a record's id and a country, and the country selects the clone:
 *   `whosonfirst-data-admin-<cc>`. An entry is applied to its record or refused with a reason,
 *   and every entry of every ledger is in the result either way.
 *
 *   A changed record keeps every byte of the properties no entry touched, so its diff against
 *   the upstream record holds only the correction. Entries on one record apply in ledger
 *   order, each to the record the one before it left.
 *
 *   The run writes files and makes no commit. Under `dryRun` it writes zero files.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { canonicalJSON, tryParsingJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { CorrectionOp, parseLedgerLine, type CorrectionEntry } from "#tools/pipeline/wof/corrections/ledger"
import { admitCorrectionEntry, applyCorrection, CorrectionRefusal } from "#tools/pipeline/wof/corrections/operations"
import {
	patchWOFRecordText,
	wofRecordPath,
	wofRecordPropertyBlocks,
	type WOFRecordFeature,
} from "#tools/pipeline/wof/record"
import { wofRepoName } from "#whosonfirst/extract-repo"

/**
 * Options for {@link applyCorrectionLedgers}.
 */
export interface CorrectionLedgerOptions {
	/**
	 * The run reads these ledger files in the order given.
	 */
	ledgers: readonly PathBuilderLike[]
	/**
	 * The directory that holds every WOF clone.
	 */
	reposRoot: PathBuilderLike
	/**
	 * An ISO 3166-1 alpha-2 code.
	 * Entries of every other country are left out and counted.
	 */
	country?: string | null
	/**
	 * Report the changes and write no file.
	 */
	dryRun?: boolean
	/**
	 * The `wof:lastmodified` each changed record takes, in Unix seconds.
	 */
	lastModified: number
}

/**
 * What became of one ledger line.
 */
export interface CorrectionReportEntry {
	ledger: string
	/**
	 * The line's number in its ledger file, from 1.
	 */
	line: number
	op: string | null
	wofID: number | null
	country: string | null
	/**
	 * The clone the entry's country names, or `null` when the line states no country.
	 */
	repository: string | null
	/**
	 * The record's file, or `null` when the line states no record.
	 */
	path: string | null
	applied: boolean
	refusal: CorrectionRefusal | null
	/**
	 * Why the entry was refused, in a sentence.
	 */
	reason: string | null
	/**
	 * What the entry changed, in a sentence.
	 */
	description: string | null
	notes: string[]
	/**
	 * The changed properties as diff lines: an `@@ <property> @@` line per property,
	 * then its lines prefixed `-`, `+` or a space.
	 */
	diff: string[]
}

/**
 * Applied and refused entries under one heading of a {@link CorrectionLedgerResult}.
 */
export interface CorrectionTally {
	applied: number
	refused: number
}

/**
 * What {@link applyCorrectionLedgers} did, or would do under `dryRun`.
 */
export interface CorrectionLedgerResult {
	reposRoot: string
	dryRun: boolean
	lastModified: number
	ledgers: string[]
	/**
	 * Ledger lines read, blank lines aside.
	 */
	read: number
	/**
	 * Lines left out because they state another country than `country`.
	 */
	outsideCountry: number
	applied: number
	refused: number
	byRefusal: Record<string, number>
	byOp: Record<string, CorrectionTally>
	byRepository: Record<string, CorrectionTally>
	/**
	 * The files of the records at least one entry changed.
	 * Under `dryRun` none was written.
	 */
	changedRecords: string[]
	entries: CorrectionReportEntry[]
}

/**
 * The lines two versions of a property block differ by, each prefixed `-`, `+` or a space.
 */
function diffBlockLines(before: readonly string[], after: readonly string[]): string[] {
	// The longest common subsequence, over blocks of a few dozen lines.
	const common = before.map(() => after.map(() => 0))

	for (let i = before.length - 1; i >= 0; i--) {
		for (let j = after.length - 1; j >= 0; j--) {
			common[i]![j] =
				before[i] === after[j]
					? (common[i + 1]?.[j + 1] ?? 0) + 1
					: Math.max(common[i + 1]?.[j] ?? 0, common[i]![j + 1] ?? 0)
		}
	}

	const lines: string[] = []
	let i = 0
	let j = 0

	while (i < before.length || j < after.length) {
		if (i < before.length && j < after.length && before[i] === after[j]) {
			lines.push(` ${before[i]}`)

			i++

			j++
		} else if (j >= after.length || (i < before.length && (common[i + 1]?.[j] ?? 0) >= (common[i]?.[j + 1] ?? 0))) {
			lines.push(`-${before[i]}`)

			i++
		} else {
			lines.push(`+${after[j]}`)

			j++
		}
	}

	return lines
}

/**
 * The properties two versions of a record's text differ by, as diff lines.
 *
 * Each changed property opens with `@@ <property> @@`, and its lines follow as the file prints them.
 */
export function diffWOFRecordProperties(before: string, after: string): string[] {
	const from = wofRecordPropertyBlocks(before)
	const to = wofRecordPropertyBlocks(after)
	const lines: string[] = []

	for (const key of [...new Set([...from.keys(), ...to.keys()])].toSorted()) {
		if (from.get(key) === to.get(key)) continue

		// oxlint-disable-next-line mailwoman/prefer-spliterator -- The diff keeps the indentation of one property's lines.
		const split = (block: string | undefined): string[] => (typeof block === "string" ? block.split("\n") : [])

		lines.push(`@@ ${key} @@`, ...diffBlockLines(split(from.get(key)), split(to.get(key))))
	}

	return lines
}

/**
 * A record as a run holds it: its file, and the text and feature the entries so far have left.
 */
interface WorkingRecord {
	path: string
	original: string
	text: string
	feature: WOFRecordFeature
}

/**
 * The properties `after` sets that `before` doesn't hold with the same value, and the keys it drops.
 */
function propertyChanges(
	before: WOFRecordFeature,
	after: WOFRecordFeature
): { changes: Record<string, unknown>; removed: string[] } {
	const changes: Record<string, unknown> = {}

	for (const [key, value] of Object.entries(after.properties)) {
		if (!(key in before.properties) || canonicalJSON(before.properties[key]) !== canonicalJSON(value)) {
			changes[key] = value
		}
	}

	return { changes, removed: Object.keys(before.properties).filter((key) => !(key in after.properties)) }
}

/**
 * Applies every entry of the given ledgers to its record in the fork clones under `options.reposRoot`.
 *
 * @throws When a changed record's text doesn't parse back to the properties the entry produced.
 */
export async function applyCorrectionLedgers(options: CorrectionLedgerOptions): Promise<CorrectionLedgerResult> {
	const reposRoot = PathBuilder.from(options.reposRoot)
	const country = options.country ? options.country.toUpperCase() : null

	const result: CorrectionLedgerResult = {
		reposRoot: reposRoot.toString(),
		dryRun: options.dryRun ?? false,
		lastModified: options.lastModified,
		ledgers: options.ledgers.map((ledger) => ledger.toString()),
		read: 0,
		outsideCountry: 0,
		applied: 0,
		refused: 0,
		byRefusal: {},
		byOp: {},
		byRepository: {},
		changedRecords: [],
		entries: [],
	}

	/**
	 * Each clone's records, by id: a working record, or the reason the record can't be changed.
	 *
	 * The key of the outer table is the clone's directory, or `null` once the clone is found missing.
	 */
	const clones = new Map<
		string,
		{ directory: PathBuilder | null; records: Map<number, WorkingRecord | string | null> }
	>()

	const cloneOf = async (repository: string) => {
		let clone = clones.get(repository)

		if (!clone) {
			const directory = reposRoot(repository)

			clone = { directory: (await isDirectory(directory)) ? directory : null, records: new Map() }
			clones.set(repository, clone)
		}

		return clone
	}

	/**
	 * A record of a clone: its working record, `null` when the clone holds no file for it,
	 * or a sentence when the file can't be changed in place.
	 */
	const recordOf = async (
		clone: { directory: PathBuilder; records: Map<number, WorkingRecord | string | null> },
		id: number
	): Promise<WorkingRecord | string | null> => {
		if (clone.records.has(id)) return clone.records.get(id)!

		const path = wofRecordPath(clone.directory, id).toString()
		let record: WorkingRecord | string | null = null

		if (await pathExists(path)) {
			const text = await readLocalTextFile(path)
			const feature = tryParsingJSON<WOFRecordFeature>(text)

			if (!feature?.properties || typeof feature.properties !== "object") {
				record = "the record's file isn't a GeoJSON feature"
			} else {
				try {
					wofRecordPropertyBlocks(text)
					record = { path, original: text, text, feature }
				} catch (error) {
					record = error instanceof Error ? error.message : String(error)
				}
			}
		}

		clone.records.set(id, record)

		return record
	}

	const report = (entry: CorrectionReportEntry): void => {
		result.entries.push(entry)

		const outcome = entry.applied ? "applied" : "refused"
		const op = (result.byOp[entry.op ?? "unknown"] ??= { applied: 0, refused: 0 })
		const repository = (result.byRepository[entry.repository ?? "unknown"] ??= { applied: 0, refused: 0 })

		result[outcome]++

		op[outcome]++

		repository[outcome]++

		if (entry.refusal) {
			result.byRefusal[entry.refusal] = (result.byRefusal[entry.refusal] ?? 0) + 1
		}
	}

	const applyEntry = async (
		entry: CorrectionEntry,
		at: Pick<CorrectionReportEntry, "ledger" | "line">
	): Promise<CorrectionReportEntry> => {
		const repository = wofRepoName("admin", entry.country)

		const line: CorrectionReportEntry = {
			...at,
			op: entry.op,
			wofID: entry.wof_id,
			country: entry.country.toUpperCase(),
			repository,
			path: typeof entry.wof_id === "number" ? wofRecordPath(reposRoot(repository), entry.wof_id).toString() : null,
			applied: false,
			refusal: null,
			reason: null,
			description: null,
			notes: [],
			diff: [],
		}

		const refusedAs = (refusal: CorrectionRefusal, reason: string): CorrectionReportEntry => ({
			...line,
			refusal,
			reason,
		})

		const { admitted, refused } = admitCorrectionEntry(entry)

		if (!admitted) return refusedAs(refused.refusal, refused.reason)

		const clone = await cloneOf(repository)
		const { directory } = clone

		if (!directory) {
			return refusedAs(CorrectionRefusal.RepositoryMissing, `${reposRoot.toString()} holds no clone of ${repository}`)
		}

		const located = { directory, records: clone.records }
		const record = await recordOf(located, entry.wof_id!)

		if (!record) {
			return refusedAs(CorrectionRefusal.RecordMissing, `${repository} holds no record ${entry.wof_id}`)
		}

		if (typeof record === "string") return refusedAs(CorrectionRefusal.RecordUnreadable, record)

		const parent = admitted.op === CorrectionOp.SetParent ? await recordOf(located, admitted.value.parent_wof_id) : null
		const currentParentID = record.feature.properties["wof:parent_id"]

		const currentParent =
			admitted.op === CorrectionOp.SetParent && typeof currentParentID === "number" && currentParentID > 0
				? await recordOf(located, currentParentID)
				: null

		const outcome = applyCorrection(record.feature, entry, {
			lastModified: options.lastModified,
			parent: parent && typeof parent !== "string" ? parent.feature : null,
			currentParent: currentParent && typeof currentParent !== "string" ? currentParent.feature : null,
		})

		if (!outcome.applied) return refusedAs(outcome.refusal, outcome.reason)

		const { changes, removed } = propertyChanges(record.feature, outcome.feature)
		const text = patchWOFRecordText(record.text, changes, null, removed)
		const written = tryParsingJSON<WOFRecordFeature>(text)

		if (!written || canonicalJSON(written.properties) !== canonicalJSON(outcome.feature.properties)) {
			throw new Error(
				`${record.path}: the text written for ${entry.op} doesn't parse back to the properties the entry produced`
			)
		}

		const diff = diffWOFRecordProperties(record.text, text)

		record.text = text
		record.feature = outcome.feature

		return { ...line, applied: true, description: outcome.description, notes: outcome.notes, diff }
	}

	for (const ledger of options.ledgers) {
		const lines = await readLocalTextFile(ledger)
		let number = 0

		// oxlint-disable-next-line mailwoman/prefer-spliterator -- A line's number in its file is reported, and a blank line counts toward it.
		for (const text of lines.split("\n")) {
			number++

			if (!text.trim()) continue

			const at = { ledger: ledger.toString(), line: number }
			const parsed = parseLedgerLine(text)
			const stated = (parsed.entry ? parsed.entry.country : parsed.country)?.toUpperCase() ?? null

			if (country && stated !== country) {
				result.outsideCountry++

				continue
			}

			result.read++

			if (parsed.entry) {
				report(await applyEntry(parsed.entry, at))

				continue
			}

			report({
				...at,
				op: parsed.op,
				wofID: parsed.wofID,
				country: stated,
				repository: null,
				path: null,
				applied: false,
				refusal: CorrectionRefusal.InvalidEntry,
				reason: parsed.reason,
				description: null,
				notes: [],
				diff: [],
			})
		}
	}

	for (const clone of clones.values()) {
		for (const record of clone.records.values()) {
			if (!record || typeof record === "string" || record.text === record.original) continue

			result.changedRecords.push(record.path)

			if (!options.dryRun) {
				await writeLocalTextFile(record.text, record.path)
			}
		}
	}

	result.changedRecords.sort()

	return result
}
