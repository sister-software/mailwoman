// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies that Lean-exported canonical tables (`formal/generated/tables.json`) match both
 *   the compiled `mw-formal-tables` binary (when built) and Mailwoman's live TypeScript tables.
 */

import { COMPONENT_TAGS } from "@mailwoman/codex/component"
import { CITED_SETTLEMENT_HOUSE_NUMBER_COUNTRIES } from "@mailwoman/codex/labels/house-number/settlement"
import { containmentFor, WESTERN_PARENT_OF } from "@mailwoman/core/decoder/containment"
import { STRICT_DEPENDENTS } from "@mailwoman/core/decoder/validate-tree"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { canonicalJSON, parseJSONStrict } from "@mailwoman/core/values/json"
import { EMAIL_STATES, LICENSE_STATES } from "@mailwoman/license-worker/ledger/machines"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { SINGLETON_TAGS } from "@mailwoman/neural/decode/cardinality-filter"
import { resolvePath } from "path-ts"

import { jobMachine } from "#dev-mcp/process/jobs"
import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

/**
 * Canonical table snapshot emitted by `lake -d formal exe mw-formal-tables`.
 */
export interface FormalTables {
	componentTags: readonly string[]
	singletonTags: readonly string[]
	strictDependents: readonly string[]
	westernParents: Readonly<Record<string, readonly string[]>>
	settlementParents: Readonly<Record<string, readonly string[]>>
	knownObligations: Readonly<Record<string, readonly string[]>>
	licenseStates: readonly string[]
	emailStates: readonly string[]
	jobStates: readonly string[]
}

const TABLES_RELATIVE_PATH = "formal/generated/tables.json"
const EXPORTER_RELATIVE_PATH = "formal/.lake/build/bin/mw-formal-tables"

function tableError(message: string, details: readonly string[] | null = null): Diagnostic {
	return {
		severity: DiagnosticSeverity.Error,
		file: TABLES_RELATIVE_PATH,
		line: null,
		message,
		details,
	}
}

function sortedCopy(values: readonly string[]): string[] {
	return [...values].toSorted()
}

function normalizeParentMap(
	map: Partial<Record<string, readonly string[]>>
): Readonly<Record<string, readonly string[]>> {
	const entries = Object.entries(map)
		.filter(([, parents]) => Array.isArray(parents) && parents.length > 0)
		.toSorted(([a], [b]) => a.localeCompare(b))

	return Object.fromEntries(entries) as Readonly<Record<string, readonly string[]>>
}

/**
 * Compares the Lean-exported `tables` snapshot against the live TypeScript `live` tables
 * and returns one error diagnostic per drifting table.
 */
export function validateFormalTables(tables: FormalTables, live: FormalTables): Diagnostic[] {
	const diagnostics: Diagnostic[] = []

	if (canonicalJSON(tables.componentTags) !== canonicalJSON(live.componentTags)) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `componentTags` disagrees with `COMPONENT_TAGS` in packages/codex/lib/component.ts."
			)
		)
	}

	if (canonicalJSON(sortedCopy(tables.singletonTags)) !== canonicalJSON(sortedCopy(live.singletonTags))) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `singletonTags` disagrees with `SINGLETON_TAGS` in packages/neural/lib/decode/cardinality-filter.ts."
			)
		)
	}

	if (canonicalJSON(sortedCopy(tables.strictDependents)) !== canonicalJSON(sortedCopy(live.strictDependents))) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `strictDependents` disagrees with `STRICT_DEPENDENTS` in packages/core/lib/decoder/validate-tree.ts."
			)
		)
	}

	if (
		canonicalJSON(normalizeParentMap(tables.westernParents)) !== canonicalJSON(normalizeParentMap(live.westernParents))
	) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `westernParents` disagrees with `WESTERN_PARENT_OF` in packages/core/lib/decoder/containment.ts."
			)
		)
	}

	if (
		canonicalJSON(normalizeParentMap(tables.settlementParents)) !==
		canonicalJSON(normalizeParentMap(live.settlementParents))
	) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `settlementParents` disagrees with settlement `containmentFor` in packages/core/lib/decoder/containment.ts."
			)
		)
	}

	if (canonicalJSON(tables.knownObligations) !== canonicalJSON(live.knownObligations)) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `knownObligations` disagrees with `KNOWN_OBLIGATIONS` in packages/license/lib/obligations.ts."
			)
		)
	}

	if (canonicalJSON(sortedCopy(tables.licenseStates)) !== canonicalJSON(sortedCopy(live.licenseStates))) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `licenseStates` disagrees with `LICENSE_STATES` in packages/license-worker/lib/ledger/machines.ts."
			)
		)
	}

	if (canonicalJSON(sortedCopy(tables.emailStates)) !== canonicalJSON(sortedCopy(live.emailStates))) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `emailStates` disagrees with `EMAIL_STATES` in packages/license-worker/lib/ledger/machines.ts."
			)
		)
	}

	if (canonicalJSON(sortedCopy(tables.jobStates)) !== canonicalJSON(sortedCopy(live.jobStates))) {
		diagnostics.push(
			tableError(
				"formal/generated/tables.json `jobStates` disagrees with `jobMachine.states` in lib/dev-mcp/process/jobs.ts."
			)
		)
	}

	return diagnostics
}

function readLiveTables(licenseIDs: readonly string[]): FormalTables {
	const knownObligations: Record<string, readonly string[]> = {}

	for (const id of [...licenseIDs].toSorted()) {
		const summary = summarizeLicense(id)

		if (summary.recognized) {
			knownObligations[id] = summary.obligations
		}
	}

	const settlementCountry = Object.keys(CITED_SETTLEMENT_HOUSE_NUMBER_COUNTRIES)[0] ?? null

	return {
		componentTags: [...COMPONENT_TAGS],
		singletonTags: [...SINGLETON_TAGS],
		strictDependents: [...STRICT_DEPENDENTS],
		westernParents: normalizeParentMap(WESTERN_PARENT_OF),
		settlementParents: normalizeParentMap(containmentFor(null, settlementCountry)),
		knownObligations,
		licenseStates: [...LICENSE_STATES],
		emailStates: [...EMAIL_STATES],
		jobStates: [...jobMachine.states],
	}
}

/**
 * Checks that `formal/generated/tables.json` stays synchronized with both the compiled
 * Lean `mw-formal-tables` exporter (when built) and Mailwoman's live TypeScript tables.
 */
export const formalTablesCheck: RepoCheck = {
	id: "formal-tables",
	description:
		"Lean-exported canonical tables in formal/generated/tables.json match both mw-formal-tables and live TypeScript tables.",
	async run(context) {
		const tablesPath = resolvePath(context.repoRoot, TABLES_RELATIVE_PATH)

		if (!(await pathExists(tablesPath))) {
			return [
				tableError("Missing formal/generated/tables.json. Run `lake -d formal exe mw-formal-tables` to generate it."),
			]
		}

		const tables = await readLocalJSONFile<FormalTables>(tablesPath)
		const diagnostics = validateFormalTables(tables, readLiveTables(Object.keys(tables.knownObligations)))

		const exporterPath = resolvePath(context.repoRoot, EXPORTER_RELATIVE_PATH)

		if (await pathExists(exporterPath)) {
			const run = spawnProcessSync(exporterPath, [], { encoding: "utf8" })

			if (run.status !== 0 || run.error) {
				const detail = run.error?.message ?? (run.stderr || null)

				diagnostics.push(
					tableError(`mw-formal-tables failed with status ${String(run.status)}.`, detail ? [detail] : null)
				)
			} else {
				const exported = parseJSONStrict<FormalTables>(run.stdout.trim())

				if (canonicalJSON(exported) !== canonicalJSON(tables)) {
					diagnostics.push(
						tableError(
							"formal/generated/tables.json is stale relative to `lake -d formal exe mw-formal-tables`. Regenerate it from Lean."
						)
					)
				}
			}
		}

		return diagnostics
	},
}
