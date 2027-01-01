// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { afterAll, describe, expect, it } from "vitest"

import { collectiveDatabaseArtifactsCheck } from "#repo-health/checks/collective-database-artifacts"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function plant(files: Record<string, string>) {
	const root = fixtures.use(await temporaryDirectory("collective-db-check-")).path

	for (const [file, text] of Object.entries(files)) {
		await writeLocalTextFile(text, root(file))
	}

	return { repoRoot: root.toString(), trackedFiles: Object.keys(files) }
}

describe("collectiveDatabaseArtifactsCheck", () => {
	it("passes when shipped brand and alias artifacts declare permissive licenses with zero share_alike obligations", async () => {
		const context = await plant({
			"packages/poi-taxonomy/data/brands.json": stringifyJSON({
				version: "0.3.0",
				sourceLayer: {
					name: "poi",
					version: "2026-11-18-global",
					sourceVintage: "2026-11-18.0",
					license: "CDLA-Permissive-2.0",
				},
				brands: [],
			}),
			"packages/poi-taxonomy/data/venue-heads.json": stringifyJSON({
				version: 1,
				provenance: {
					venueSource: "/mnt/mw/overture/2026-09-23.1/place-names/names.parquet",
				},
				countries: {},
			}),
			"packages/variant-aliases/data/aliases.json": stringifyJSON({
				version: "0.1.0",
				license: "CC0-1.0",
				aliases: [],
			}),
		})

		await expect(collectiveDatabaseArtifactsCheck.run(context)).resolves.toEqual([])
	})

	it("rejects share_alike licenses (ODbL-1.0, CC-BY-SA-4.0) and missing sourceLayer.license on shipped brands.json", async () => {
		const odblContext = await plant({
			"packages/poi-taxonomy/data/brands.json": stringifyJSON({
				version: "0.3.0",
				sourceLayer: {
					name: "poi-osm",
					version: "2026-10-26",
					sourceVintage: "2026-10-26",
					license: "ODbL-1.0",
				},
				brands: [],
			}),
		})

		const odblDiagnostics = await collectiveDatabaseArtifactsCheck.run(odblContext)

		expect(odblDiagnostics.length).toBeGreaterThanOrEqual(2)
		expect(odblDiagnostics.some((d) => d.message.includes("ODbL-1.0"))).toBe(true)
		expect(odblDiagnostics.some((d) => d.message.includes("poi-osm"))).toBe(true)

		const missingLicenseContext = await plant({
			"packages/poi-taxonomy/data/brands.json": stringifyJSON({
				version: "0.2.0",
				sourceLayer: {
					name: "poi",
					version: "2026-05-20.0",
					sourceVintage: "2026-05-20.0",
				},
				brands: [],
			}),
		})

		const missingDiagnostics = await collectiveDatabaseArtifactsCheck.run(missingLicenseContext)

		expect(missingDiagnostics).toHaveLength(1)
		expect(missingDiagnostics[0]?.message).toMatch(/missing `sourceLayer\.license`/u)
	})

	it("rejects share_alike obligations and OSM sources in additional shipped alias or correction tables", async () => {
		const context = await plant({
			"packages/codex/data/custom-correction-aliases.json": stringifyJSON({
				version: "0.1.0",
				license: "CC-BY-SA-4.0",
				obligations: ["attribution", "share_alike"],
				provenance: { source: "/mnt/mw/osm-planet/2026-10-26/places-osm.db" },
			}),
		})

		const diagnostics = await collectiveDatabaseArtifactsCheck.run(context)

		expect(diagnostics.length).toBeGreaterThanOrEqual(3)
		expect(diagnostics.some((d) => d.message.includes("CC-BY-SA-4.0"))).toBe(true)
		expect(diagnostics.some((d) => d.message.includes("share_alike"))).toBe(true)
		expect(diagnostics.some((d) => d.message.includes("places-osm.db"))).toBe(true)
	})
})
