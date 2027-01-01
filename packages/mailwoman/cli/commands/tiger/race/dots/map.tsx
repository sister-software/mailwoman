// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman tiger race-dots-map` — render a race-dots PMTiles tileset as a standalone
 *   MapLibre page (Protomaps basemap under the dot layer).
 *
 *   `--serve` also serves the output directory with http Range support (PMTiles reads via Range)
 *   and holds the process open — the long-running posture of `mailwoman serve`.
 */

import { tempRootPath } from "@mailwoman/platform-node/data-root"
import { Box, Text } from "ink"
import { useState } from "react"

import { type CommandSpec, CommandTaskResult, type CommandComponent, reportToStderr, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "race-dots-map",
	description: "Render a race-dots PMTiles map.",
	options: {
		"pmtiles-url": {
			type: "string",
			default: "http://localhost:8899/race-dots-oc.pmtiles",
			description: "Dots tileset URL",
		},
		out: { type: "string", default: tempRootPath("race-dots-oc.html"), description: "Output HTML" },
		per: { type: "number", default: 5, description: "People per dot" },
		title: { type: "string", description: "Page title" },
		lng: { type: "number", default: -117.83, description: "Center longitude" },
		lat: { type: "number", default: 33.68, description: "Center latitude" },
		zoom: { type: "number", default: 9.4, description: "Initial zoom" },
		serve: { type: "boolean", default: false, description: "Serve after writing" },
		port: { type: "number", default: 8899, description: "Server port" },
	},
} as const satisfies CommandSpec

const TIGERRaceDotsMap: CommandComponent<typeof spec> = ({ options }) => {
	const [serving, setServing] = useState<{ dir: string; port: number } | null>(null)

	const state = useCommandTask(async () => {
		// Optional `@mailwoman/tiger` (operator census tooling) — lazy-imported so a geocoding-only
		// install of the CLI degrades to a friendly message instead of crashing (see `tiger fetch`).
		let tools: typeof import("@mailwoman/tiger/tools/race/dots/map") &
			typeof import("@mailwoman/tiger/tools/serve-range")

		try {
			const [map, serve] = await Promise.all([
				import("@mailwoman/tiger/tools/race/dots/map"),
				import("@mailwoman/tiger/tools/serve-range"),
			])

			tools = { ...map, ...serve }
		} catch {
			throw new Error(
				"`tiger race-dots-map` needs the optional @mailwoman/tiger package — install it with: npm install @mailwoman/tiger"
			)
		}

		const result = await tools.raceDotsMap(
			{
				pmtilesURL: options.pmtilesUrl,
				out: options.out,
				per: options.per,
				title: options.title,
				lng: options.lng,
				lat: options.lat,
				zoom: options.zoom,
			},
			reportToStderr
		)

		if (options.serve) {
			const { dirname } = await import("path-ts")
			const dir = dirname(result.outPath)
			await tools.serveWithRangeSupport({ dir, port: options.port }, reportToStderr)
			setServing({ dir, port: options.port })

			// Long-running: mirror `mailwoman serve`.
			// Keep the task pending so useCommandTask never exits.
			// Ctrl-C stops the server.
			await new Promise<never>(() => {})
		}

		return result
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (serving) {
		return (
			<Box flexDirection="column">
				<Text color="green">wrote {options.out}</Text>
				<Text>
					serving {serving.dir} on http://localhost:{serving.port} — open http://localhost:{serving.port}/
					{options.out.split("/").pop()} (Ctrl-C to stop)
				</Text>
			</Box>
		)
	}

	if (state.status === "done") {
		return (
			<Text color="green">
				wrote {state.result.outPath} (pmtiles: {state.result.pmtilesURL})
			</Text>
		)
	}

	return null
}

export default TIGERRaceDotsMap
