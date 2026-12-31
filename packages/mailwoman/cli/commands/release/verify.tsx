// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman release verify <date>`: pre-flip verification for an OpenStreetMap planet release.
 *
 *   Verifies hashes, byte lengths, SQLite row counts, keyed sanity reads, and per-country
 *   coverage against `previousPlanetDate` before flipping `OSM_RELEASE`.
 */

import { DEFAULT_MAX_COVERAGE_DROP } from "@mailwoman/core/layers/planet-release"
import { Text } from "ink"

import {
	type Check,
	CheckList,
	CLIUsageError,
	type CommandComponent,
	type CommandSpec,
	CommandTaskResult,
	useCommandTask,
	writeRawStdout,
} from "#cli-kit"
import { PUBLIC_BUCKET_BASE_URL } from "#data/published/bundles"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "verify",
	description: "Verify an OpenStreetMap planet date's release.json and artifacts before flipping OSM_RELEASE.",
	positionals: [{ name: "date", required: true, description: "Planet date (YYYY-MM-DD)" }],
	options: {
		root: {
			type: "string",
			default: PUBLIC_BUCKET_BASE_URL,
			description: "Local release root directory or HTTP/HTTPS bucket base URL",
		},
		manifest: {
			type: "string",
			description: "Override path or URL to the candidate release.json",
		},
		"previous-manifest": {
			type: "string",
			description: "Override path or URL to the previous planet date's release.json",
		},
		"max-coverage-drop": {
			type: "number",
			default: DEFAULT_MAX_COVERAGE_DROP,
			description: "Maximum fractional per-country coverage drop allowed against previousPlanetDate (default 0.02)",
		},
		json: {
			type: "boolean",
			default: false,
			description: "Emit the verification report as JSON",
		},
	},
} as const satisfies CommandSpec

const ReleaseVerify: CommandComponent<typeof spec, [string]> = ({ options, args }) => {
	const state = useCommandTask(
		async () => {
			const planetDate = args[0]
			const maxCoverageDrop = options.maxCoverageDrop ?? DEFAULT_MAX_COVERAGE_DROP

			if (!Number.isFinite(maxCoverageDrop) || maxCoverageDrop < 0 || maxCoverageDrop > 1) {
				throw new CLIUsageError(`--max-coverage-drop must be a finite number in [0, 1], got ${maxCoverageDrop}`)
			}

			const { verifyOSMPlanetRelease } = await import("#tools/release-tools/verify-osm-planet")

			const report = await verifyOSMPlanetRelease({
				planetDate,
				root: options.root ?? PUBLIC_BUCKET_BASE_URL,
				...(options.manifest ? { manifestPath: options.manifest } : {}),
				...(options.previousManifest ? { previousManifestPath: options.previousManifest } : {}),
				maxCoverageDrop,
			})

			if (options.json) {
				writeRawStdout(report)
			}

			return report
		},
		(report) => (report.ok ? 0 : 1)
	)

	if (state.status !== "done") {
		return <CommandTaskResult state={state} running={<Text color="gray">verifying planet release…</Text>} />
	}

	if (options.json) return null

	const checks: Check[] = state.result.artifacts.map((artifact) => ({
		ok: artifact.ok,
		check: `${artifact.kind} ${artifact.path}`,
		detail: artifact.ok
			? `${artifact.actualBytes ?? 0} bytes` +
				(artifact.actualRowCount != null ? `, ${artifact.actualRowCount} rows` : "") +
				(artifact.sanityProbe ? `, probe ${artifact.sanityProbe}` : "")
			: artifact.failures.join("; "),
	}))

	for (const drop of state.result.coverageDrops) {
		checks.push({
			ok: false,
			check: `coverage ${drop.kind} ${drop.country}`,
			detail: `${drop.metric}: ${drop.previous} -> ${drop.current} (-${(drop.dropFraction * 100).toFixed(2)}%)`,
		})
	}

	for (const failure of state.result.failures) {
		const alreadyListed =
			state.result.artifacts.some((artifact) => failure.startsWith(`${artifact.path}:`)) ||
			failure.startsWith("coverage drop in ")

		if (!alreadyListed) {
			checks.push({ ok: false, check: "manifest", detail: failure })
		}
	}

	return <CheckList checks={checks} verdict={state.result.ok} />
}

export default ReleaseVerify
