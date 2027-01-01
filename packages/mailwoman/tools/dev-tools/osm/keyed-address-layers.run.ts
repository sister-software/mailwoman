// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds keyed OpenStreetMap address-point layers (`<cc>/lookup.db`, `<cc>/detail.db`,
 * and `<cc>/manifest.json`) from WOF-enriched `kind=address` Parquet staging partitions.
 *
 * Usage:
 *   node packages/mailwoman/tools/dev-tools/osm/keyed-address-layers.run.ts \
 *     --staging <enriched-dir> --out <out-dir> \
 *     [--countries de,gb,id,pk,vn] [--staging-dir <tmp-dir>] \
 *     [--sort-threads 8] [--memory-gb 10] [--temp-dir <duckdb-tmp>] \
 *     [--recover] [--recover-radius-m 30] [--release 2026-10-26]
 */

import { buildKeyedOSMAddressLayersFromStaging } from "@mailwoman/gazetteer/tools/pipeline/staging/keyed-address"
import { scriptBuildCommand } from "@mailwoman/platform-node/module/build-command"
import { gitHead } from "@mailwoman/platform-node/repo/git"
import { extractDelimited, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"

const { values } = parseArguments({
	options: {
		staging: { type: "string" },
		out: { type: "string" },
		countries: { type: "string" },
		"staging-dir": { type: "string" },
		"sort-threads": { type: "string" },
		"memory-gb": { type: "string" },
		"temp-dir": { type: "string" },
		threads: { type: "string" },
		recover: { type: "boolean" },
		"recover-radius-m": { type: "string" },
		"source-url": { type: "string" },
		release: { type: "string" },
		"created-at": { type: "string" },
		"build-sha": { type: "string" },
	},
})

if (!values.staging || !values.out) {
	throw new Error(
		"required: --staging <dir> --out <dir> [--countries de,gb,id,pk,vn] [--staging-dir <tmp>] [--sort-threads 8]"
	)
}

const countries = extractDelimited(values.countries).map((code) => code.toLowerCase())
const memoryGB = values["memory-gb"] ? Number(values["memory-gb"]) : undefined
const threads = values.threads ? Number.parseInt(values.threads, 10) : undefined
const sortThreads = values["sort-threads"] ? Number.parseInt(values["sort-threads"], 10) : 8
const recoverRadiusM = values["recover-radius-m"] ? Number(values["recover-radius-m"]) : 30

const buildSHA = values["build-sha"] ?? ((await gitHead().catch(() => "")).trim() || "unrecorded")

const summary = await buildKeyedOSMAddressLayersFromStaging({
	stagingDir: resolvePath(values.staging),
	outDir: resolvePath(values.out),
	...(countries.length ? { countries } : {}),
	recover: values.recover === true,
	recoverRadiusKm: recoverRadiusM / 1000,
	sourceURL: values["source-url"],
	release: values.release,
	createdAt: values["created-at"] ?? new Date().toISOString(),
	buildSHA,
	buildCmd: scriptBuildCommand(import.meta.url),
	...(values["staging-dir"] ? { stagingDirectory: resolvePath(values["staging-dir"]) } : {}),
	sortThreads,
	duckdb: {
		...(memoryGB != null ? { memoryLimitBytes: Math.round(memoryGB * 1024 ** 3) } : {}),
		...(threads != null ? { threads } : {}),
		...(values["temp-dir"] ? { temporaryDirectory: resolvePath(values["temp-dir"]) } : {}),
	},
	log: (line) => console.error(line),
})

console.log(stringifyJSON(summary))
