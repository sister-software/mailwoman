// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies `placesIntersecting` against the built `admin-global-priority.db`
 *   and `wof-polygons-world-t0001-2026-11-25.db` artifacts on disk.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { describe, expect, test } from "vitest"

import { placesIntersecting } from "#extent"
import { wofDatabasePath } from "#paths"
import { WOFPolygonStore } from "#polygon-store"
import type { WOFDatabase } from "#schema"

const ADMIN_DB = wofDatabasePath("admin-global-priority.db")
const POLYGONS_DB = wofDatabasePath("wof-polygons-world-t0001-2026-11-25.db")
const HAS_ARTIFACTS = (await pathExists(ADMIN_DB)) && (await pathExists(POLYGONS_DB))

describe.skipIf(!HAS_ARTIFACTS)("placesIntersecting on built WOF artifacts", () => {
	test("finds United Kingdom and London inside a 1-degree London viewport with polygon containment", async () => {
		using admin = await openBuiltClient<WOFDatabase>(ADMIN_DB)
		using polygons = new WOFPolygonStore({ path: POLYGONS_DB })

		const countries = placesIntersecting(
			admin,
			{ minLon: -0.6, minLat: 51, maxLon: 0.4, maxLat: 52 },
			{ depth: "country", polygonStore: polygons }
		)

		expect(countries.some((place) => place.country === "GB" && place.containment === "polygon")).toBe(true)

		const localities = placesIntersecting(
			admin,
			{ minLon: -0.6, minLat: 51, maxLon: 0.4, maxLat: 52 },
			{ placetypes: ["locality"], polygonStore: polygons, limit: 25 }
		)

		const london = localities.find((place) => place.id === 101_750_367)

		expect(london?.name).toBe("London")
		expect(london?.containment).toBe("polygon")
		expect(london?.boxCoverageShare).toBeGreaterThan(0.15)
	})

	test("splits antimeridian query across Fiji and merges results cleanly", async () => {
		using admin = await openBuiltClient<WOFDatabase>(ADMIN_DB)
		using polygons = new WOFPolygonStore({ path: POLYGONS_DB })

		const results = placesIntersecting(
			admin,
			{ minLon: 177, minLat: -19.5, maxLon: -178, maxLat: -16 },
			{ depth: "country", polygonStore: polygons }
		)

		expect(results.some((place) => place.country === "FJ")).toBe(true)
	})
})
