// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { PostcodePlaceBrowser } from "@mailwoman/resolver-wof-sqlite/candidate/postcode-browse"
import { WOFPlaceBrowser } from "@mailwoman/resolver-wof-sqlite/lookup/browse"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { seedOGCETSFixture, summarizeTestNGReport } from "#release-kit/release/ogc-ets"

describe("ogc-ets helpers", () => {
	test("summarizeTestNGReport parses counts and failed or skipped details", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testng-results ignored="0" total="3" passed="1" failed="1" skipped="1">
  <suite name="ogcapi-features-1.0">
    <test-method status="PASS" name="okTest" description="Passes"/>
    <test-method status="FAIL" name="badTest" description="Fails">
      <params><param index="0"><value><![CDATA[places]]></value></param></params>
      <exception><message><![CDATA[Expected 200]]></message></exception>
    </test-method>
    <test-method status="SKIP" name="skipTest" description="Optional CRS">
      <exception><message><![CDATA[CRS not declared]]></message></exception>
    </test-method>
  </suite>
</testng-results>`

		expect(summarizeTestNGReport(xml)).toEqual({
			total: 3,
			passed: 1,
			failed: 1,
			skipped: 1,
			tests: [
				{ status: "FAIL", name: "badTest", description: "Fails", parameters: ["places"], message: "Expected 200" },
				{ status: "SKIP", name: "skipTest", description: "Optional CRS", parameters: [], message: "CRS not declared" },
			],
		})
	})

	test("seedOGCETSFixture creates readable candidate and admin SQLite layers with manifests", async () => {
		await using dir = await temporaryDirectory("ogc-ets-fixture-test-")
		const { candidateDB, adminDB } = await seedOGCETSFixture(dir.path)

		{
			using db = new DatabaseClient<layerschemadatabase>(candidateDB, { readOnly: true })
			const manifest = await readLayerManifest(db)

			expect(manifest.license).toBe("CC0-1.0")
		}

		{
			using browser = new PostcodePlaceBrowser({ databasePath: candidateDB })

			expect(browser.holdsPostcodes()).toBe(true)
			const page = await browser.page({ box: null, after: null, limit: 10 })

			expect(page).toHaveLength(6)
		}

		{
			using browser = new WOFPlaceBrowser({ databasePath: adminDB })
			const page = await browser.page({ box: null, after: null, limit: 10 })

			expect(page).toHaveLength(6)
		}
	})
})
