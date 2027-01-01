// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { layerDatabasePath, resolveLayerDatabasePath, resolveOverlayDatabasePaths } from "#geocode/layers/paths"

describe("layer overlay path resolution", () => {
	it("keys country-scoped conventional filenames neutrally by ISO code", async () => {
		await using root = await temporaryDirectory("mw-overlay-paths-")

		expect(layerDatabasePath(root.path, "coastal")).toMatch(/\/coastal\.db$/u)
		expect(layerDatabasePath(root.path, "zoning")).toMatch(/\/zoning\.db$/u)
		expect(layerDatabasePath(root.path, "coastal", "GB")).toMatch(/\/coastal-gb\.db$/u)
		expect(layerDatabasePath(root.path, "zoning", "IE")).toMatch(/\/zoning-ie\.db$/u)
	})

	it("resolves country-scoped conventional overlay files and falls back to a sole database in the directory", async () => {
		await using root = await temporaryDirectory("mw-overlay-resolve-")
		const gbCoastal = layerDatabasePath(root.path, "coastal", "GB")
		const ieZoning = layerDatabasePath(root.path, "zoning", "IE")

		await writeLocalFile("gb", gbCoastal)
		await writeLocalFile("ie", ieZoning)

		await expect(resolveLayerDatabasePath(root.path, "coastal", undefined, { country: "GB" })).resolves.toBe(gbCoastal)

		await expect(resolveLayerDatabasePath(root.path, "zoning")).resolves.toBe(ieZoning)

		const zoningMap = await resolveOverlayDatabasePaths(root.path, "zoning")
		expect(zoningMap.get("*")).toBe(ieZoning)
	})
})
