// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests release-metadata surfaces over a planted tree and the constraint that keeps the status page published.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, describe, expect, it } from "vitest"

import { verifyReleaseMetadata } from "#release-kit/release/verify-metadata"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const MODEL = "9.1.0"

const statusPage = (version: string | null) =>
	[
		"---",
		"title: Benchmark evidence and status",
		...(version === null ? [] : [`model_version: "${version}"`]),
		"---",
		"",
		`Historical receipt: model version \`${MODEL}\`.`,
		"",
		"## Dated artifacts",
		"",
	].join("\n")

/**
 * The version matrix, in the shape `checkReleases` reads: newest first, `(current)` on the first column.
 * The third column contains the model lineage.
 */
const releasesPage = (version: string) =>
	[
		"# Releases",
		"",
		"| Version | Date | Model lineage | Notes |",
		"| --- | --- | --- | --- |",
		`| **${version}** (current) | 2026-09-12 | model \`${version}\` | the one |`,
		"",
	].join("\n")

async function plant(options: { status: string; statusVersion?: string | null }) {
	const repoRoot = fixtures.use(await temporaryDirectory("verify-metadata-")).path

	const files: Record<string, string> = {
		"packages/neural-weights-en-us/model-card.json": stringifyJSON({ version: MODEL }),
		"evals/scores-by-version.json": stringifyJSON({ schema_version: 1, runs: [{ model_version: MODEL }] }),
		"docs/engineering/releases.mdx": releasesPage(MODEL),
		[options.status]: statusPage("statusVersion" in options ? (options.statusVersion ?? null) : MODEL),
	}

	for (const [file, text] of Object.entries(files)) {
		await makeDirectories(repoRoot(file.slice(0, file.lastIndexOf("/"))))
		await writeLocalTextFile(text, repoRoot(file))
	}

	return repoRoot
}

describe("verifyReleaseMetadata", () => {
	it("passes when the published status page cites the shipped model", async () => {
		const repoRoot = await plant({ status: "docs/src/pages/evidence/benchmarks.mdx" })
		const report = await verifyReleaseMetadata({ repoRoot, log: () => {} })

		expect(report.modelVersion).toBe(MODEL)
		expect(report.surfaces.every((surface) => surface.ok)).toBe(true)
	})

	it("fails when the published status page cites a superseded release", async () => {
		const repoRoot = await plant({ status: "docs/src/pages/evidence/benchmarks.mdx", statusVersion: "8.6.0" })

		await expect(verifyReleaseMetadata({ repoRoot, log: () => {} })).rejects.toThrow(
			/1 of 3 surfaces stale for model 9\.1\.0/u
		)
	})

	it("rejects a missing frontmatter identity even if the prose names the shipped model", async () => {
		const repoRoot = await plant({ status: "docs/src/pages/evidence/benchmarks.mdx", statusVersion: null })

		await expect(verifyReleaseMetadata({ repoRoot, log: () => {} })).rejects.toThrow(/1 of 3 surfaces stale/u)
	})

	it("refuses a status page outside the tree the site publishes", async () => {
		const repoRoot = await plant({ status: "docs/records/site-2026-08/status.mdx" })

		// The archived copy cites the shipped model, so without the constraint this run would pass.
		await expect(
			verifyReleaseMetadata({ repoRoot, status: "docs/records/site-2026-08/status.mdx", log: () => {} })
		).rejects.toThrow(/must be docs\/src\/pages\/evidence\/benchmarks\.mdx/u)
	})
})
