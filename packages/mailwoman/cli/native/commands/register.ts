// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Audits a sealed `detail.db` or raw CSV against ISO 19160-3 quality checks.
 *
 * Evaluates completeness, coordinates, stacked and duplicate clusters, junk artifacts,
 * optional WOF polygon ancestry, and layer provenance or license obligations.
 * Exports an optional record-level GeoJSON diff feed against a prior snapshot.
 */

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { prettyJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { OBLIGATION_REFUSALS, parseObligationRefusals } from "@mailwoman/license/refusals"
import { ADDRESS_DUPLICATE_STACK_LIMIT } from "@mailwoman/resolver-wof-sqlite/address/duplicate"

import {
	booleanValue,
	CLIUsageError,
	type CommandSpec,
	numberValue,
	type ParsedCommand,
	positiveInteger,
	runNativeCommand,
	stringValue,
} from "#cli/native/spec"
import { $public } from "#env"
import { type AddressRegisterAuditReport, validateAddressRegister } from "#register/audit"
import { buildLosslessRegisterDetailDB, parseRegisterCSVColumnMap } from "#register/csv"
import {
	type AddressRegisterDiffResult,
	diffAddressRegisters,
	REGISTER_DIFF_PROFILES,
	type RegisterDiffProfile,
} from "#register/diff"
import { formatRegisterAuditHTML } from "#register/html"

const AUDIT_FORMATS = ["json", "html"] as const

/**
 * The `register` command specification consumed by the native CLI router and reference generator.
 */
export const spec = {
	name: "register",
	description:
		"Audit a sealed address register (`detail.db`) or raw CSV for ISO 19160-3 quality and optionally export a record-level GeoJSON diff feed against a prior snapshot.",
	positionals: [
		{
			name: "action",
			description: "Action to run: validate.",
			required: true,
			choices: ["validate"],
		},
	],
	options: {
		detail: {
			type: "string",
			hint: "path",
			description: "Path to the sealed detail.db SQLite database to audit. Mutually exclusive with --csv.",
		},
		csv: {
			type: "string",
			hint: "path",
			description:
				"Path to a raw address CSV file to stage losslessly and audit in one step. Mutually exclusive with --detail.",
		},
		country: {
			type: "string",
			hint: "code",
			description: "Optional ISO 3166-1 alpha-2 country code stamped on rows when auditing --csv input.",
		},
		"column-map": {
			type: "string",
			hint: "path",
			description:
				"Optional JSON column-mapping file for --csv input. Omit to infer NAD, OpenAddresses, or OS AddressBase Core headers.",
		},
		license: {
			type: "string",
			hint: "spdx",
			description:
				"Optional SPDX license expression for --csv input, written to a transient companion manifest for obligation checks.",
		},
		lookup: {
			type: "string",
			hint: "path",
			description: "Optional companion lookup.db path. Defaults to lookup.db beside --detail when present.",
		},
		polygons: {
			type: "string",
			hint: "path",
			description: "Optional Who's On First wof-polygons.db path for point-in-polygon ancestry verification.",
		},
		format: {
			type: "string",
			default: "json",
			choices: AUDIT_FORMATS,
			description: "Audit report output format (json or html).",
		},
		out: {
			type: "string",
			hint: "path",
			description: "Write the audit report to this file instead of stdout.",
		},
		"diff-against": {
			type: "string",
			hint: "path",
			description: "Previous sealed detail.db snapshot to compute an added/modified/retired GeoJSON diff feed against.",
		},
		"diff-out": {
			type: "string",
			hint: "path",
			description: "Write the GeoJSON diff feed to this file.",
		},
		profile: {
			type: "string",
			default: "standard",
			choices: REGISTER_DIFF_PROFILES,
			description: "Diff-feed feature property schema (standard or google-content-partners).",
		},
		refuse: {
			type: "string",
			multiple: true,
			choices: OBLIGATION_REFUSALS,
			description: `License obligation class to flag in provenance findings (${OBLIGATION_REFUSALS.join(", ")}). Repeatable. Default: $MAILWOMAN_REFUSE_OBLIGATIONS or all classes.`,
		},
		"stack-limit": {
			type: "number",
			default: ADDRESS_DUPLICATE_STACK_LIMIT,
			validate: positiveInteger,
			validationMessage: "--stack-limit must be a positive integer.",
			description: "Distinct addresses at one coordinate before flagging a stacked point.",
		},
		strict: {
			type: "boolean",
			default: false,
			description: "Exit with status 1 when the audit records any error-severity quality issue.",
		},
	},
} as const satisfies CommandSpec

function stringListValue(values: Record<string, unknown>, name: string): string[] {
	const value = values[name]

	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === "string")
	}

	return typeof value === "string" ? [value] : []
}

async function runValidateAction(parsed: ParsedCommand): Promise<number> {
	const detailPath = stringValue(parsed.values, "detail")
	const csvPath = stringValue(parsed.values, "csv")
	const country = stringValue(parsed.values, "country")
	const columnMapPath = stringValue(parsed.values, "column-map")
	const license = stringValue(parsed.values, "license")

	if (detailPath && csvPath) {
		throw new CLIUsageError("Pass either --detail or --csv, not both.")
	}

	if (!detailPath && !csvPath) {
		throw new CLIUsageError("Missing required input: pass --detail <path> or --csv <path>.")
	}

	if (!csvPath && columnMapPath) {
		throw new CLIUsageError("--column-map requires --csv.")
	}

	if (!csvPath && country) {
		throw new CLIUsageError("--country requires --csv.")
	}

	if (!csvPath && license) {
		throw new CLIUsageError("--license requires --csv.")
	}

	const lookupPath = stringValue(parsed.values, "lookup")

	if (license && lookupPath) {
		throw new CLIUsageError("--license cannot be combined with --lookup.")
	}

	const polygonsPath = stringValue(parsed.values, "polygons")
	const format = (stringValue(parsed.values, "format") ?? "json") as (typeof AUDIT_FORMATS)[number]
	const outPath = stringValue(parsed.values, "out")
	const diffAgainst = stringValue(parsed.values, "diff-against")
	const diffOutPath = stringValue(parsed.values, "diff-out")
	const profile = (stringValue(parsed.values, "profile") ?? "standard") as RegisterDiffProfile
	const stackLimit = numberValue(parsed.values, "stack-limit") ?? ADDRESS_DUPLICATE_STACK_LIMIT
	const strict = booleanValue(parsed.values, "strict")

	if (diffOutPath && !diffAgainst) {
		throw new CLIUsageError("--diff-out requires --diff-against.")
	}

	if (diffAgainst && !diffOutPath && !outPath && format === "html") {
		throw new CLIUsageError("--diff-out is required when emitting an HTML audit report to stdout with --diff-against.")
	}

	const explicitRefusals = stringListValue(parsed.values, "refuse")

	const refuseObligations = explicitRefusals.length
		? parseObligationRefusals(explicitRefusals)
		: $public.MAILWOMAN_REFUSE_OBLIGATIONS
			? parseObligationRefusals([$public.MAILWOMAN_REFUSE_OBLIGATIONS])
			: OBLIGATION_REFUSALS

	let audit: AddressRegisterAuditReport
	let diff: AddressRegisterDiffResult | null = null

	if (csvPath) {
		const columnMap = columnMapPath
			? parseRegisterCSVColumnMap(await readLocalJSONFile<unknown>(columnMapPath), columnMapPath)
			: null

		await using stagingDir = await temporaryDirectory("register-csv-")
		const stagedDetailPath = stagingDir.path("detail.db").toString()
		const syntheticLookupPath = license ? stagingDir.path("lookup.db").toString() : null

		const staged = await buildLosslessRegisterDetailDB({
			csvPath,
			detailDBPath: stagedDetailPath,
			lookupDBPath: syntheticLookupPath,
			columnMap,
			country,
			license,
		})

		const effectiveLookupPath = lookupPath ?? staged.lookupDBPath

		audit = await validateAddressRegister(staged.detailDBPath, {
			lookupDBPath: effectiveLookupPath,
			...(polygonsPath ? { wofPolygonsDBPath: polygonsPath } : {}),
			stackLimit,
			refuseObligations,
		})

		audit.provenance.detailDBPath = staged.csvPath

		if (!lookupPath) {
			audit.provenance.lookupDBPath = null
		}

		if (diffAgainst) {
			diff = await diffAddressRegisters(diffAgainst, staged.detailDBPath, {
				profile,
				currentLookupDBPath: effectiveLookupPath,
			})

			diff.currentDBPath = staged.csvPath
		}
	} else {
		const targetDetailPath = detailPath!

		audit = await validateAddressRegister(targetDetailPath, {
			...(lookupPath ? { lookupDBPath: lookupPath } : {}),
			...(polygonsPath ? { wofPolygonsDBPath: polygonsPath } : {}),
			stackLimit,
			refuseObligations,
		})

		if (diffAgainst) {
			diff = await diffAddressRegisters(diffAgainst, targetDetailPath, {
				profile,
				...(lookupPath ? { currentLookupDBPath: lookupPath } : {}),
			})
		}
	}

	const renderedAudit = format === "html" ? formatRegisterAuditHTML(audit) : prettyJSON(audit)

	if (outPath) {
		await writeLocalTextFile(renderedAudit, outPath)
	}

	if (diff) {
		const renderedDiff = prettyJSON(diff.feed)

		if (diffOutPath) {
			await writeLocalTextFile(renderedDiff, diffOutPath)
		} else if (outPath) {
			process.stdout.write(renderedDiff)
		} else {
			process.stdout.write(prettyJSON({ audit, diff }))
		}
	}

	if (!outPath && (!diff || diffOutPath)) {
		process.stdout.write(renderedAudit)
	}

	return strict && !audit.summary.pass ? 1 : 0
}

/**
 * Entry point invoked by the native CLI router for `mailwoman register <action>`.
 */
export async function run(args: readonly string[]): Promise<number> {
	return runNativeCommand(spec, args, async (parsed) => {
		const action = parsed.positionals[0]

		switch (action) {
			case "validate":
				return runValidateAction(parsed)
			default:
				throw new CLIUsageError(`Unknown action ${stringifyJSON(action)}. Expected validate.`)
		}
	})
}
