// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Computes and formats a runtime mask profile report from a {@link MaskProfileSnapshot}.
 *
 * Every share is reported beside its numerator and denominator.
 * The report describes only the run that produced the snapshot and doesn't generalize to other workloads.
 */

import { formatPercent } from "@mailwoman/core/math/stats"
import type { MaskProfileEntry, MaskProfileShapeGeneration, MaskProfileSnapshot } from "@mailwoman/core/pipeline"
import { renderMarkdownTable } from "@mailwoman/core/strings/markdown-table"

/**
 * Cumulative row share across the top `k` masks ordered by descending row count.
 */
export interface CumulativeMaskShare {
	topK: number
	masksCounted: number
	rows: number
	totalRows: number
	share: number
}

/**
 * Slowest pipeline stage for one mask, chosen by summed time.
 */
export interface SlowestStageSummary {
	stage: string | null
	sumMs: number
	meanMs: number
	maxMs: number
}

/**
 * Dominant label sequence and distinct-sequence spread for one mask.
 */
export interface LabelSequenceSpread {
	topSequence: string | null
	topRows: number
	rows: number
	topShare: number
	distinctRetained: number
	hasOverflow: boolean
	otherRows: number
}

/**
 * Per-mask statistics ordered by descending time share.
 */
export interface MaskReportRow {
	mask: string
	rows: number
	totalRows: number
	rowShare: number
	totalMs: number
	allMasksTotalMs: number
	timeShare: number
	meanMs: number
	slowestStage: SlowestStageSummary
	labelSpread: LabelSequenceSpread
	tailRepeats: number
	tailRepeatShare: number
}

/**
 * Complete report derived from one {@link MaskProfileSnapshot}.
 */
export interface MaskProfileReport {
	shapeGeneration: MaskProfileShapeGeneration
	maxMasks: number
	maxTailHashes: number
	totalRows: number
	retainedRows: number
	evictedRows: number
	distinctRetainedMasks: number
	allMasksTotalMs: number
	evictedTotalMs: number
	overallTailRepetition: {
		repeats: number
		rows: number
		share: number
	}
	cumulativeRowShares: CumulativeMaskShare[]
	masks: MaskReportRow[]
}

const CUMULATIVE_CUTOFFS = [1, 10, 100, 1000] as const

function slowestStageOf(entry: MaskProfileEntry): SlowestStageSummary {
	let bestStage: string | null = null
	let bestSum = -1
	let bestMax = 0

	for (const [stage, timing] of Object.entries(entry.stages)) {
		if (timing.sumMs > bestSum || (timing.sumMs === bestSum && bestStage != null && stage < bestStage)) {
			bestStage = stage
			bestSum = timing.sumMs
			bestMax = timing.maxMs
		}
	}

	if (bestStage === null) {
		return { stage: null, sumMs: 0, meanMs: 0, maxMs: 0 }
	}

	return {
		stage: bestStage,
		sumMs: bestSum,
		meanMs: entry.rows > 0 ? bestSum / entry.rows : 0,
		maxMs: bestMax,
	}
}

function labelSpreadOf(entry: MaskProfileEntry): LabelSequenceSpread {
	const top = entry.labelSequences[0] ?? null
	const topRows = top?.rows ?? 0

	return {
		topSequence: top?.sequence ?? null,
		topRows,
		rows: entry.rows,
		topShare: entry.rows > 0 ? topRows / entry.rows : 0,
		distinctRetained: entry.labelSequences.length,
		hasOverflow: entry.otherLabelSequenceRows > 0,
		otherRows: entry.otherLabelSequenceRows,
	}
}

/**
 * Builds the structured {@link MaskProfileReport} from `snapshot`.
 */
export function buildMaskProfileReport(snapshot: MaskProfileSnapshot): MaskProfileReport {
	const totalRows = snapshot.rows + snapshot.evictedRows
	const allMasksTotalMs = snapshot.entries.reduce((sum, entry) => sum + entry.totalMs, 0)
	const totalTailRepeats = snapshot.entries.reduce((sum, entry) => sum + entry.tailRepeats, 0)

	const byRowsDesc = [...snapshot.entries].toSorted(
		(left, right) => right.rows - left.rows || (left.mask < right.mask ? -1 : left.mask > right.mask ? 1 : 0)
	)

	const cumulativeRowShares: CumulativeMaskShare[] = CUMULATIVE_CUTOFFS.map((topK) => {
		const slice = byRowsDesc.slice(0, topK)
		const rows = slice.reduce((sum, entry) => sum + entry.rows, 0)

		return {
			topK,
			masksCounted: slice.length,
			rows,
			totalRows,
			share: totalRows > 0 ? rows / totalRows : 0,
		}
	})

	const masks: MaskReportRow[] = snapshot.entries
		.map((entry): MaskReportRow => {
			const rowShare = totalRows > 0 ? entry.rows / totalRows : 0
			const timeShare = allMasksTotalMs > 0 ? entry.totalMs / allMasksTotalMs : 0

			return {
				mask: entry.mask,
				rows: entry.rows,
				totalRows,
				rowShare,
				totalMs: entry.totalMs,
				allMasksTotalMs,
				timeShare,
				meanMs: entry.rows > 0 ? entry.totalMs / entry.rows : 0,
				slowestStage: slowestStageOf(entry),
				labelSpread: labelSpreadOf(entry),
				tailRepeats: entry.tailRepeats,
				tailRepeatShare: entry.rows > 0 ? entry.tailRepeats / entry.rows : 0,
			}
		})
		.toSorted(
			(left, right) =>
				right.timeShare - left.timeShare ||
				right.rows - left.rows ||
				(left.mask < right.mask ? -1 : left.mask > right.mask ? 1 : 0)
		)

	return {
		shapeGeneration: snapshot.shapeGeneration,
		maxMasks: snapshot.maxMasks,
		maxTailHashes: snapshot.maxTailHashes,
		totalRows,
		retainedRows: snapshot.rows,
		evictedRows: snapshot.evictedRows,
		distinctRetainedMasks: snapshot.entries.length,
		allMasksTotalMs,
		evictedTotalMs: snapshot.evictedTotalMs,
		overallTailRepetition: {
			repeats: totalTailRepeats,
			rows: snapshot.rows,
			share: snapshot.rows > 0 ? totalTailRepeats / snapshot.rows : 0,
		},
		cumulativeRowShares,
		masks,
	}
}

/**
 * Formats a {@link MaskProfileReport} as readable GitHub-flavored markdown text.
 */
export function formatMaskProfileReport(report: MaskProfileReport, options: { top?: number } = {}): string {
	const limit = options.top ?? 25
	const shown = report.masks.slice(0, limit)

	const summaryLine =
		`Recorded ${report.totalRows.toLocaleString("en-US")} rows ` +
		`(${report.retainedRows.toLocaleString("en-US")} retained across ${report.distinctRetainedMasks.toLocaleString("en-US")} masks, ` +
		`${report.evictedRows.toLocaleString("en-US")} evicted). ` +
		`Shape generation: \`${report.shapeGeneration}\`. ` +
		`Caps: ${report.maxMasks.toLocaleString("en-US")} masks, ${report.maxTailHashes.toLocaleString("en-US")} tail hashes. ` +
		`Summed pipeline time across retained masks: ${report.allMasksTotalMs.toFixed(1)} ms.`

	const tailLine =
		`Overall administrative-tail repetition: ${report.overallTailRepetition.repeats.toLocaleString("en-US")} / ` +
		`${report.overallTailRepetition.rows.toLocaleString("en-US")} ` +
		`(${formatPercent(report.overallTailRepetition.repeats, report.overallTailRepetition.rows, 1)}).`

	const cumulativeTable = renderMarkdownTable(
		["Top K", "Masks", "Rows / Total", "Cumulative row share"],
		report.cumulativeRowShares.map((bucket) => [
			String(bucket.topK),
			String(bucket.masksCounted),
			`${bucket.rows} / ${bucket.totalRows}`,
			formatPercent(bucket.rows, bucket.totalRows, 1),
		])
	)

	const maskTable = renderMarkdownTable(
		[
			"Mask",
			"Time share (ms / total)",
			"Row share (rows / total)",
			"Slowest stage (mean ms)",
			"Top label seq share (distinct)",
			"Tail repeat (repeats / rows)",
		],
		shown.map((row) => {
			const stageText = row.slowestStage.stage
				? `${row.slowestStage.stage} (${row.slowestStage.meanMs.toFixed(2)} ms)`
				: "—"

			const distinctLabel = row.labelSpread.hasOverflow
				? `${row.labelSpread.distinctRetained}+`
				: String(row.labelSpread.distinctRetained)

			const spreadText =
				`${formatPercent(row.labelSpread.topRows, row.labelSpread.rows, 1)} ` +
				`(${row.labelSpread.topRows}/${row.labelSpread.rows}, ${distinctLabel})`

			return [
				`\`${row.mask}\``,
				`${formatPercent(row.totalMs, row.allMasksTotalMs, 1)} (${row.totalMs.toFixed(1)} / ${row.allMasksTotalMs.toFixed(1)})`,
				`${formatPercent(row.rows, row.totalRows, 1)} (${row.rows} / ${row.totalRows})`,
				stageText,
				spreadText,
				`${formatPercent(row.tailRepeats, row.rows, 1)} (${row.tailRepeats} / ${row.rows})`,
			]
		})
	)

	const lines = [
		"## Runtime mask profile report",
		"",
		summaryLine,
		"",
		tailLine,
		"",
		"### Cumulative row share (top masks by row count)",
		"",
		...cumulativeTable,
		"",
		`### Top ${shown.length} masks by time share (of ${report.masks.length} retained)`,
		"",
		...maskTable,
	]

	return `${lines.join("\n")}\n`
}
