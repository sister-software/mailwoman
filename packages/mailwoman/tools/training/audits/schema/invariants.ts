// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pre-training corpus schema-invariant audit for a training config or standalone corpus directory.
 *
 *   Delegates the DuckDB manifest scan to {@linkcode auditCorpusSchemaInvariants} in `@mailwoman/corpus`.
 *   Scopes a config run to positive-weight sources in `data.source_weights`
 *   unless `--all-sources` requests every source in the manifest.
 */

import { auditCorpusSchemaInvariants, type SchemaInvariantAuditReport } from "@mailwoman/corpus/build/schema-invariants"
import type { TrainingConfig } from "@mailwoman/corpus/training/config/schema"

import { AuditFloorError } from "#tools/training/audits/receipt"
import { hostPath } from "#tools/training/sampler"

export interface TrainingSchemaAuditOptions {
	corpusDir?: string
	allSources?: boolean
	sampleLimit?: number
}

export interface TrainingSchemaAuditOutcome {
	report: SchemaInvariantAuditReport
	error: AuditFloorError | null
}

export interface TrainingSchemaAuditConfig {
	data: Pick<TrainingConfig["data"], "corpus_dir" | "source_weights">
}

/**
 * Returns the positive-weight sources in `data.source_weights`, or `null` when unset.
 */
export function activeTrainingSources(config: TrainingSchemaAuditConfig): string[] | null {
	const weights = config.data.source_weights

	if (!weights) return null

	return Object.entries(weights)
		.filter(([, weight]) => weight > 0)
		.map(([source]) => source)
		.toSorted()
}

/**
 * Runs the corpus schema-invariant audit for `config` (or a standalone `corpusDir`),
 * returning the structured report beside an {@linkcode AuditFloorError} when any invariant fails.
 */
export async function corpusSchemaInvariantsReport(
	config: TrainingSchemaAuditConfig | null,
	options: TrainingSchemaAuditOptions = {}
): Promise<TrainingSchemaAuditOutcome> {
	const corpusDir = options.corpusDir ?? (config ? hostPath(config.data.corpus_dir) : null)

	if (!corpusDir) {
		throw new Error("corpusSchemaInvariantsReport requires either a training config or an explicit corpusDir.")
	}

	const sources = config && !options.allSources ? activeTrainingSources(config) : null

	const report = await auditCorpusSchemaInvariants({
		corpusDir,
		sources,
		sampleLimit: options.sampleLimit,
	})

	if (report.status === "fail") {
		const failing = report.invariants
			.filter((inv) => inv.status === "fail")
			.map((inv) => {
				const offenders = Object.entries(inv.by_source)
					.filter(([, stats]) => stats.violation_rows > 0)
					.map(([source, stats]) => `${source}: ${stats.violation_rows}/${stats.checked_rows}`)
					.join(", ")

				return `${inv.id} (${inv.violation_rows}/${inv.total_checked_rows} rows; ${offenders})`
			})

		return {
			report,
			error: new AuditFloorError(`Corpus schema-invariant audit failed: ${failing.join("; ")}`, report),
		}
	}

	return { report, error: null }
}
