// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { PostcodePlaceBrowser } from "@mailwoman/resolver-wof-sqlite/candidate/postcode-browse"
import { WOFPlaceBrowser } from "@mailwoman/resolver-wof-sqlite/lookup/browse"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { seedOGCETSFixture } from "#release-kit/release/ogc-ets/fixture"

describe("seedOGCETSFixture", () => {
	test("creates readable candidate and admin SQLite layers with manifests", async () => {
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
