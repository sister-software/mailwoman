// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Downloads each converted landmark's model from its `sourceURL`, resolving a Sketchfab
 *   page through `SKETCHFAB_API_KEY`, converts it with `convertLandmarkModel`, and writes
 *   it gzipped to `<out>/<model path>`, such as `<out>/landmarks/eiffel-tower.glb`.
 *
 *   Usage: node packages/structures/sdk/landmarks/convert.run.ts --out <dir> [--landmark <id> ...]
 *
 *   Upload `<out>/landmarks/` to the tiles bucket's `landmarks/` prefix with each
 *   object's `Content-Encoding` set to `gzip`.
 *   The tile worker serves the stored bytes with that encoding.
 */

import { gzip } from "@mailwoman/platform-node/fs/compression"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { type Landmark, selectConvertiblePublicLandmarks } from "#landmarks"
import { publishProblems, STRUCTURE_SOURCE_REGISTER } from "#register"
import { convertLandmarkModel } from "#sdk/landmarks"
import { resolveModelDownloadURL } from "#sdk/landmarks/sketchfab"

const { values } = parseArguments({
	options: {
		out: { type: "string" },
		landmark: { type: "string", multiple: true },
	},
})

if (!values.out) throw new Error("usage: convert.run.ts --out <dir> [--landmark <id> ...]")

const landmarks = await readLocalJSONFile<Landmark[]>(
	resolvePackagePath("@mailwoman/structures", "data", "landmarks.json")
)

const chosen = selectConvertiblePublicLandmarks(landmarks, values.landmark)

for (const landmark of chosen) {
	const registerSource = STRUCTURE_SOURCE_REGISTER.sources.find(({ sourceID }) => sourceID === landmark.model.source)

	if (!registerSource) {
		throw new Error(`${landmark.id}: register source "${landmark.model.source}" is not declared`)
	}

	const problems = publishProblems(registerSource)

	if (problems.length) {
		throw new Error(`${landmark.id}: register refuses public conversion (${problems.join("; ")})`)
	}

	const response = await fetch(await resolveModelDownloadURL(landmark.model.sourceURL), {
		headers: { "User-Agent": "mailwoman-landmarks (+https://github.com/sister-software/mailwoman)" },
	})

	if (!response.ok) throw new Error(`${landmark.id}: ${landmark.model.sourceURL} answered ${response.status}`)

	const source = new Uint8Array(await response.arrayBuffer())
	const converted = convertLandmarkModel(source, landmark.height)
	const stored = await gzip(converted.glb)

	await writeLocalBuffer(stored, values.out, landmark.model.path)

	console.log(
		stringifyJSON({
			id: landmark.id,
			sourceBytes: source.byteLength,
			sourcePrimitives: converted.sourcePrimitives,
			sourceVertices: converted.sourceVertices,
			sourceHeight: converted.sourceHeight,
			vertices: converted.vertices,
			triangles: converted.triangles,
			min: converted.min,
			max: converted.max,
			bytes: converted.glb.byteLength,
			gzippedBytes: stored.byteLength,
		})
	)
}
