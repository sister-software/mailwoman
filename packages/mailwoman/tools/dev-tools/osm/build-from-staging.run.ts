// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unified staging-to-consumers CLI building the OpenStreetMap address-point databases,
 * global street and crossing table, POI layer, `power` feature collection,
 * and `places-osm.db` from an enriched `hrt extract` Parquet staging directory.
 *
 * Usage:
 *   node packages/mailwoman/tools/dev-tools/osm/build-from-staging.run.ts \
 *     --staging <dir> --out <dir> \
 *     [--countries lu,gb] \
 *     [--consumers address,street,poi,power,places] \
 *     [--source-url <url>] [--release <tag>] [--build-sha <sha>] [--created-at <iso>] \
 *     [--memory-gb <n>] [--threads <n>] [--recover-radius-m 30] [--no-recover]
 */

import {
	buildFromStaging,
	STAGING_CONSUMERS,
	type StagingConsumer,
} from "@mailwoman/gazetteer/tools/pipeline/staging/build"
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
		consumers: { type: "string" },
		"source-url": { type: "string" },
		release: { type: "string" },
		"created-at": { type: "string" },
		"build-sha": { type: "string" },
		"memory-gb": { type: "string" },
		"temp-dir": { type: "string" },
		threads: { type: "string" },
		"recover-radius-m": { type: "string" },
		"no-recover": { type: "boolean" },
	},
})

if (!values.staging || !values.out) {
	throw new Error(
		"required: --staging <dir> --out <dir> [--countries lu,...] [--consumers address,street,poi,power,places]"
	)
}

const countries = extractDelimited(values.countries).map((code) => code.toLowerCase())
const validConsumers = new Set<string>(STAGING_CONSUMERS)
const requestedConsumers = extractDelimited(values.consumers).map((name) => name.toLowerCase())

for (const name of requestedConsumers) {
	if (!validConsumers.has(name)) {
		throw new Error(`unknown consumer "${name}"; expected one of ${STAGING_CONSUMERS.join(", ")}`)
	}
}

const memoryGB = values["memory-gb"] ? Number(values["memory-gb"]) : undefined
const threads = values.threads ? Number(values.threads) : undefined
const recoverRadiusM = values["recover-radius-m"] ? Number(values["recover-radius-m"]) : 30

if (memoryGB != null && (!Number.isFinite(memoryGB) || memoryGB <= 0)) {
	throw new Error(`--memory-gb must be a positive number, got ${values["memory-gb"]}`)
}

if (threads != null && (!Number.isInteger(threads) || threads < 1)) {
	throw new Error(`--threads must be a positive integer, got ${values.threads}`)
}

if (!Number.isFinite(recoverRadiusM) || recoverRadiusM <= 0) {
	throw new Error(`--recover-radius-m must be a positive number, got ${values["recover-radius-m"]}`)
}

async function resolveBuildSHA(): Promise<string> {
	if (values["build-sha"]) return values["build-sha"]

	try {
		return (await gitHead()).trim() || "unrecorded"
	} catch {
		return "unrecorded"
	}
}

const createdAt = values["created-at"] ?? new Date().toISOString()
const buildSHA = await resolveBuildSHA()

const summary = await buildFromStaging({
	stagingDir: resolvePath(values.staging),
	outDir: resolvePath(values.out),
	...(countries.length ? { countries } : {}),
	...(requestedConsumers.length ? { consumers: requestedConsumers as StagingConsumer[] } : {}),
	recover: !values["no-recover"],
	recoverRadiusKm: recoverRadiusM / 1000,
	sourceURL: values["source-url"],
	release: values.release,
	createdAt,
	buildSHA,
	buildCmd: scriptBuildCommand(import.meta.url),
	duckdb: {
		...(memoryGB != null ? { memoryLimitBytes: Math.round(memoryGB * 1024 ** 3) } : {}),
		...(threads != null ? { threads } : {}),
		...(values["temp-dir"] ? { temporaryDirectory: resolvePath(values["temp-dir"]) } : {}),
	},
	log: (line) => console.error(line),
})

console.log(stringifyJSON(summary))
