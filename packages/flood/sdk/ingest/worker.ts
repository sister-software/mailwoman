// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   One chunk of the flood ingest, as its own process — spawned by `buildFloodDatabase`, never run by hand.
 *
 *   The process boundary and the stdout interface live with `runIngestChunkScript`;
 *   what stays here is only this product's flags and its feature-source constructor.
 */

import { requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { INGEST_CHUNK_FLAGS, runIngestChunkScript } from "@mailwoman/sqlite/ingest-chunk-script"

import type { FloodDatabase } from "#schema"
import { createGeodatabaseFeatureSource } from "#sdk/ingest"
import { ingestFloodChunk } from "#sdk/ingest/chunk"

await runIngestChunkScript({
	context: "flood ingest-chunk",
	options: {
		...INGEST_CHUNK_FLAGS,
		gdb: { type: "string" },
		layer: { type: "string" },
		"object-id-from": { type: "string" },
		"object-id-to": { type: "string" },
		"declared-feature-count": { type: "string" },
	},
	run: async (database: DatabaseClient<FloodDatabase>, values, chunk) =>
		ingestFloodChunk(database, {
			source: await createGeodatabaseFeatureSource({
				geodatabasePath: requiredArgument("flood ingest-chunk", "gdb", values.gdb ?? null),
				...(values.layer ? { layer: values.layer } : {}),
				objectIDFrom: Number(
					requiredArgument("flood ingest-chunk", "object-id-from", values["object-id-from"] ?? null)
				),
				objectIDTo: Number(requiredArgument("flood ingest-chunk", "object-id-to", values["object-id-to"] ?? null)),
				declaredFeatureCount: Number(
					requiredArgument("flood ingest-chunk", "declared-feature-count", values["declared-feature-count"] ?? null)
				),
			}),
			indexResolution: chunk.indexResolution,
			coverageResolution: chunk.coverageResolution,
			onProgress: chunk.onProgress,
		}),
})
