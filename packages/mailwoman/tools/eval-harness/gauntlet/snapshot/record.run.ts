// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Records an external geocoder snapshot over every truth-point case in the gauntlet regression database.
 *
 * Usage:
 * node packages/mailwoman/tools/eval-harness/gauntlet/snapshot/record.run.ts \
 *   --engine photon --endpoint http://127.0.0.1:2323 [--version 1.3.0] \
 *   [--out <dir>] [--database <regression.db>] [--allow-public-host] [--min-age-days 30] [--limit N]
 */

import { assertCheckoutLocality } from "@mailwoman/core/module/checkout-locality"
import { parseArguments } from "@mailwoman/core/scripting/arguments"

import { ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"
import {
	DEFAULT_PUBLIC_SNAPSHOT_MIN_AGE_DAYS,
	recordGauntletSnapshot,
} from "#tools/eval-harness/gauntlet/snapshot/record"

assertCheckoutLocality(import.meta.dirname)

const { values } = parseArguments({
	options: {
		engine: { type: "string", description: "External geocoder engine (pelias, photon, nominatim)" },
		endpoint: { type: "string", description: "Endpoint origin, e.g. http://127.0.0.1:2323" },
		version: { type: "string", description: "Caller-declared engine version when the endpoint omits it" },
		out: {
			type: "string",
			description: "Snapshot output directory (default under $MAILWOMAN_DATA_ROOT/gauntlet/snapshots)",
		},
		database: { type: "string", description: "Path to regression.db (default under $MAILWOMAN_DATA_ROOT/gauntlet)" },
		"allow-public-host": {
			type: "boolean",
			default: false,
			description: "Permit a single-threaded, at most 1 req/s snapshot against a refused public host",
		},
		"min-age-days": {
			type: "string",
			default: String(DEFAULT_PUBLIC_SNAPSHOT_MIN_AGE_DAYS),
			description: "Minimum age in days between public-host snapshots of the same engine",
		},
		limit: { type: "string", description: "Optional cap on truth-point cases queried" },
	},
})

const validEngines = Object.values(ExternalEngine)

if (!values.engine || !validEngines.includes(values.engine as ExternalEngine)) {
	throw new Error(`--engine must be one of ${validEngines.join(", ")}.`)
}

if (!values.endpoint) {
	throw new Error("--endpoint <url> is required.")
}

const minAgeDays = Number(values["min-age-days"])

if (!Number.isFinite(minAgeDays) || minAgeDays < 0) {
	throw new Error(`--min-age-days must be a non-negative number, got ${values["min-age-days"]}.`)
}

const limit = values.limit ? Number(values.limit) : undefined

if (limit != null && (!Number.isInteger(limit) || limit <= 0)) {
	throw new Error(`--limit must be a positive integer, got ${values.limit}.`)
}

const result = await recordGauntletSnapshot({
	engine: values.engine as ExternalEngine,
	endpoint: values.endpoint,
	...(values.version ? { version: values.version } : {}),
	...(values.out ? { outDir: values.out } : {}),
	...(values.database ? { databasePath: values.database } : {}),
	allowPublicHost: values["allow-public-host"],
	minAgeDays,
	...(limit != null ? { limit } : {}),
	onProgress: (completed, total) => {
		if (completed % 50 === 0 || completed === total) {
			console.error(`[gauntlet-snapshot] ${completed}/${total} queried`)
		}
	},
})

console.log(
	`Recorded ${result.manifest.identity.engine} snapshot to ${result.outDir}: ` +
		`${result.manifest.counts.answered} answered, ${result.manifest.counts.empty} empty, ` +
		`${result.manifest.counts.failed} failed (${result.manifest.counts.total} total).`
)
