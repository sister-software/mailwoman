// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { describe, expect, test } from "vitest"

import { validateTrackedVEXDirectory } from "#release-kit/release/smoke/container/vex"

describe("container-vex", () => {
	test("validates tracked docker/vex/*.vex.json files", async () => {
		const files = await validateTrackedVEXDirectory(repoRootPath("docker", "vex"))

		expect(files.some((file) => file.endsWith("template.vex.json"))).toBe(true)
		expect(files.some((file) => file.endsWith("13.1.0-distroless.vex.json"))).toBe(true)
	})

	test("accepts zero-vulnerability CycloneDX 1.6 VEX documents", async () => {
		await using dir = await temporaryDirectory("vex-empty-test-")

		await writeLocalJSONFile(
			{
				bomFormat: "CycloneDX",
				specVersion: "1.6",
				metadata: { component: { purl: "pkg:oci/mailwoman@13.1.0-distroless" } },
				vulnerabilities: [],
			},
			dir.path("clean.vex.json")
		)

		const files = await validateTrackedVEXDirectory(dir.path)

		expect(files).toHaveLength(1)
	})

	test("rejects not_affected entries without justification or reviewer metadata", async () => {
		await using dir = await temporaryDirectory("vex-validation-test-")

		await writeLocalJSONFile(
			{
				bomFormat: "CycloneDX",
				specVersion: "1.6",
				metadata: { component: { purl: "pkg:oci/mailwoman@13.0.0" } },
				vulnerabilities: [
					{
						id: "CVE-2026-12345",
						analysis: { state: "not_affected", detail: "short" },
						affects: [],
						properties: [],
					},
				],
			},
			dir.path("bad.vex.json")
		)

		await expect(validateTrackedVEXDirectory(dir.path)).rejects.toThrow(/analysis\.justification/)
	})
})
