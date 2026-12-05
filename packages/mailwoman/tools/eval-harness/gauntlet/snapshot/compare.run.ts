// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Grades Mailwoman arms and any number of recorded external snapshots side by side over the gauntlet.
 *
 * Usage:
 * node packages/mailwoman/tools/eval-harness/gauntlet/snapshot/compare.run.ts \
 *   --snapshot <dir> [--snapshot <dir> ...] \
 *   [--include-mailwoman] [--include-no-hint] [--weights-cache <dir>] \
 *   [--data-root <dir>] [--source-order registers-first|osm-first|osm-first-strict] \
 *   [--database <regression.db>] [--country <CC>] [--status pass|improvement_target|known_fail] \
 *   [--out-json <file>] [--out-md <file>] [--max-disagreements 100]
 */

import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { assertCheckoutLocality } from "@mailwoman/core/module/checkout-locality"
import { parseArguments } from "@mailwoman/core/scripting/arguments"

import { SOURCE_ORDER, type SourceOrder } from "#geocode/options/source-order"
import { readMailwomanManifest } from "#package/metadata"
import type { CaseStatus } from "#tools/eval-harness/gauntlet/schema"
import {
	compareGauntletArms,
	formatGauntletComparisonMarkdown,
	type GauntletCompareArmSpec,
} from "#tools/eval-harness/gauntlet/snapshot/compare"
import { SnapshotCountryHint } from "#tools/eval-harness/gauntlet/snapshot/schema"

assertCheckoutLocality(import.meta.dirname)

const { values } = parseArguments({
	options: {
		snapshot: {
			type: "string",
			multiple: true,
			description: "Snapshot directory or label=<dir> (repeatable)",
		},
		"include-mailwoman": {
			type: "boolean",
			default: true,
			description: "Include the live Mailwoman arm with per-case country hint",
		},
		"include-no-hint": {
			type: "boolean",
			default: false,
			description: "Include a second Mailwoman arm with no country hint for equal-input comparison",
		},
		"mailwoman-label": {
			type: "string",
			description: "Display label for the country-hinted Mailwoman arm",
		},
		"weights-cache": {
			type: "string",
			description: "Optional package-shaped candidate weights cache for Mailwoman arms",
		},
		"data-root": {
			type: "string",
			description: "Optional data root override for Mailwoman arms",
		},
		"source-order": {
			type: "string",
			description: "Optional retrieval source order (registers-first, osm-first, osm-first-strict)",
		},
		database: {
			type: "string",
			description: "Path to regression.db (default under $MAILWOMAN_DATA_ROOT/gauntlet)",
		},
		country: { type: "string", description: "Optional ISO alpha-2 country filter" },
		status: { type: "string", description: "Optional case status filter (pass, improvement_target, known_fail)" },
		limit: { type: "string", description: "Optional cap on truth-point cases graded" },
		"out-json": { type: "string", description: "Optional path to write the full JSON comparison report" },
		"out-md": { type: "string", description: "Optional path to write the Markdown summary report" },
		"max-disagreements": {
			type: "string",
			default: "100",
			description: "Maximum disagreements printed in the Markdown table",
		},
	},
})

const validSourceOrders = Object.values(SOURCE_ORDER)

if (values["source-order"] && !validSourceOrders.includes(values["source-order"] as SourceOrder)) {
	throw new Error(`--source-order must be one of ${validSourceOrders.join(", ")}.`)
}

const validStatuses: readonly CaseStatus[] = ["pass", "improvement_target", "known_fail"]

if (values.status && !validStatuses.includes(values.status as CaseStatus)) {
	throw new Error(`--status must be one of ${validStatuses.join(", ")}.`)
}

const limit = values.limit ? Number(values.limit) : undefined

if (limit != null && (!Number.isInteger(limit) || limit <= 0)) {
	throw new Error(`--limit must be a positive integer, got ${values.limit}.`)
}

const maxDisagreements = Number(values["max-disagreements"])

if (!Number.isInteger(maxDisagreements) || maxDisagreements < 0) {
	throw new Error(`--max-disagreements must be a non-negative integer, got ${values["max-disagreements"]}.`)
}

const packageVersion = (await readMailwomanManifest()).version
const arms: GauntletCompareArmSpec[] = []

const sharedDepsOptions = {
	...(values["weights-cache"] ? { weightsCacheRoot: values["weights-cache"] } : {}),
	...(values["data-root"] ? { dataRoot: values["data-root"] } : {}),
	...(values["source-order"] ? { sourceOrder: values["source-order"] as SourceOrder } : {}),
}

if (values["include-mailwoman"]) {
	arms.push({
		kind: "mailwoman",
		label: values["mailwoman-label"] ?? `mailwoman ${packageVersion} (hint)`,
		version: packageVersion,
		countryHint: SnapshotCountryHint.Case,
		depsOptions: sharedDepsOptions,
	})
}

if (values["include-no-hint"]) {
	arms.push({
		kind: "mailwoman",
		label: `${values["mailwoman-label"] ?? `mailwoman ${packageVersion}`} (no hint)`,
		version: packageVersion,
		countryHint: SnapshotCountryHint.None,
		depsOptions: sharedDepsOptions,
	})
}

for (const entry of values.snapshot ?? []) {
	const eqIndex = entry.indexOf("=")

	if (eqIndex > 0 && !entry.startsWith("/")) {
		arms.push({
			kind: "snapshot",
			label: entry.slice(0, eqIndex),
			path: entry.slice(eqIndex + 1),
		})
	} else {
		arms.push({ kind: "snapshot", path: entry })
	}
}

if (!arms.length) {
	throw new Error("Supply at least one --snapshot <dir> or leave --include-mailwoman enabled.")
}

const report = await compareGauntletArms({
	arms,
	...(values.database ? { databasePath: values.database } : {}),
	...(values.country ? { country: values.country } : {}),
	...(values.status ? { status: values.status as CaseStatus } : {}),
	...(limit != null ? { limit } : {}),
})

const markdown = formatGauntletComparisonMarkdown(report, maxDisagreements)

if (values["out-json"]) {
	await writeLocalJSONFile(report, values["out-json"])
}

if (values["out-md"]) {
	await writeLocalTextFile(markdown, values["out-md"])
}

console.log(markdown)
