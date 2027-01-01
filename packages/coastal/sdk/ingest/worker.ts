// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   One chunk of the coastal ingest, as its own process — spawned by
 *   `buildCoastalDatabase`, never run by hand.
 */

import { requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { INGEST_CHUNK_FLAGS, runIngestChunkScript } from "@mailwoman/sqlite/ingest-chunk-script"

import type { CoastalDatabase } from "#schema"
import { createGeodatabaseFeatureSource } from "#sdk/ingest"
import { ingestCoastalChunk } from "#sdk/ingest/chunk"

await runIngestChunkScript({
	context: "coastal ingest-chunk",
	options: {
		...INGEST_CHUNK_FLAGS,
		gdb: { type: "string" },
		scenario: { type: "string" },
		instability: { type: "boolean", default: false },
		"object-id-from": { type: "string" },
		"object-id-to": { type: "string" },
	},
	run: async (database: DatabaseClient<CoastalDatabase>, values, chunk) =>
		ingestCoastalChunk(database, {
			source: await createGeodatabaseFeatureSource({
				geodatabasePath: requiredArgument("coastal ingest-chunk", "gdb", values.gdb ?? null),
				// A chunk reads one layer family: either one scenario's erosion zones
				// or the two ground-instability layers, because mixing them would make the
				// range bound mean two different things at once.
				scenarioKeys: values.instability
					? []
					: [requiredArgument("coastal ingest-chunk", "scenario", values.scenario ?? null)],
				skipInstability: !values.instability,
				...(values["object-id-from"] ? { objectIDFrom: Number(values["object-id-from"]) } : {}),
				...(values["object-id-to"] ? { objectIDTo: Number(values["object-id-to"]) } : {}),
				// A range's own count isn't knowable up front — `ogrinfo` reports a layer's total
				// and no narrower count — so the chunk makes no claim about its size.
				declaredFeatureCount: 0,
			}),
			indexResolution: chunk.indexResolution,
			coverageResolution: chunk.coverageResolution,
			onProgress: chunk.onProgress,
		}),
})
