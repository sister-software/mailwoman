// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import type { ReverseResponse } from "@mailwoman/api/operations/reverse/point"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { rectanglePolygon } from "@mailwoman/spatial/geometries/shapes"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { ServiceRegistry } from "async-init"
import type { PathBuilder } from "path-ts"
import { afterEach, describe, expect, test, vi } from "vitest"

import { createServeReverseHandler, openServeReverseGeocoder } from "#engine/reverse"
import { registerResolverModuleService } from "#services/resolver-module"

function createAdminDatabase(path: PathBuilder, opts: { withPlaceBBox: boolean }): void {
	using db = new DatabaseClient<WOFDatabase>(path, { readOnly: false })

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

		INSERT INTO spr VALUES (1, -1, 'United States', 'country', 'US', 39.0, -98.0, 18.0, 72.0, -180.0, -66.0, 1, 0);
		INSERT INTO spr VALUES (2, 1, 'Vermont', 'region', 'US', 44.0, -72.6, 42.7, 45.0, -73.5, -71.4, 1, 0);
		INSERT INTO spr VALUES (3, 2, 'Washington County', 'county', 'US', 44.05, -72.1, 43.8, 44.3, -72.5, -71.8, 1, 0);
		INSERT INTO spr VALUES (4, 3, 'Montpelier', 'locality', 'US', 44.26, -72.58, 44.22, 44.30, -72.62, -72.54, 1, 0);

		INSERT INTO ancestors VALUES
			(2, 1, 'country'),
			(3, 2, 'region'), (3, 1, 'country'),
			(4, 3, 'county'), (4, 2, 'region'), (4, 1, 'country');
	`)

	if (opts.withPlaceBBox) {
		db.exec(`
			CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lat, max_lat, min_lon, max_lon);
			INSERT INTO place_bbox VALUES (1, 18.0, 72.0, -180.0, -66.0);
			INSERT INTO place_bbox VALUES (2, 42.7, 45.0, -73.5, -71.4);
			INSERT INTO place_bbox VALUES (3, 43.8, 44.3, -72.5, -71.8);
		`)
	}
}

function createPolygonDatabase(path: PathBuilder): void {
	using db = new DatabaseClient<WOFDatabase>(path, { readOnly: false })

	db.exec(`CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL);`)
	const insert = db.prepare(`INSERT INTO polygons (id, geom) VALUES (?, ?)`)
	insert.run(2, stringifyJSON(rectanglePolygon(-73.5, 42.7, -71.4, 45)))
	insert.run(3, stringifyJSON(rectanglePolygon(-72.5, 43.8, -71.8, 44.3)))
}

function createProcessScope(): ServiceRegistry {
	const registry = new ServiceRegistry()
	registerResolverModuleService(registry)

	return registry
}

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("serve reverse geocoder discovery and /v1/reverse wiring", () => {
	test("discovers admin-global-priority.db under dataRoot and reports approximate containment without polygons", async () => {
		await using dir = await temporaryDirectory("serve-reverse-approx-")
		const wofDir = dir.path("db", "wof")
		await makeDirectories(wofDir)
		createAdminDatabase(wofDir("admin-global-priority.db"), { withPlaceBBox: true })

		vi.stubEnv("MAILWOMAN_WOF_ADMIN_DB", "")
		vi.stubEnv("MAILWOMAN_WOF_POLYGONS_DB", "")

		await using scope = createProcessScope()
		using geocoder = await openServeReverseGeocoder(scope, dir.path)
		expect(geocoder).not.toBeNull()

		const app = createMailwomanAPI({
			reverse: createServeReverseHandler(() => geocoder!),
		})

		const getRes = await app.request("/v1/reverse?lat=44.05&lon=-72.1")
		expect(getRes.status).toBe(200)
		const getBody = (await getRes.json()) as ReverseResponse

		expect(getBody.lat).toBe(44.05)
		expect(getBody.lon).toBe(-72.1)
		expect(getBody.containment).toBe("approximate")
		expect(getBody.hierarchy.map((p) => p.name)).toEqual(["Washington County", "Vermont", "United States"])
	})

	test("discovers wof-polygons.db alongside admin DB and supports layers and limit filters on GET and POST", async () => {
		await using dir = await temporaryDirectory("serve-reverse-poly-")
		const wofDir = dir.path("db", "wof")
		await makeDirectories(wofDir)
		createAdminDatabase(wofDir("admin-global-priority.db"), { withPlaceBBox: true })
		createPolygonDatabase(wofDir("wof-polygons.db"))

		vi.stubEnv("MAILWOMAN_WOF_ADMIN_DB", "")
		vi.stubEnv("MAILWOMAN_WOF_POLYGONS_DB", "")

		await using scope = createProcessScope()
		using geocoder = await openServeReverseGeocoder(scope, dir.path)
		expect(geocoder).not.toBeNull()

		const app = createMailwomanAPI({
			reverse: createServeReverseHandler(() => geocoder!),
		})

		const postRes = await app.request("/v1/reverse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				lat: 44.05,
				lon: -72.1,
				layers: ["county", "region", "country"],
				limit: 2,
			}),
		})

		expect(postRes.status).toBe(200)
		const postBody = (await postRes.json()) as ReverseResponse

		expect(postBody.containment).toBe("polygon")
		expect(postBody.hierarchy.map((p) => p.placetype)).toEqual(["county", "region"])

		const getRes = await app.request("/v1/reverse?lat=44.05&lon=-72.1&layers=region,country&limit=1")
		expect(getRes.status).toBe(200)
		const getBody = (await getRes.json()) as ReverseResponse

		expect(getBody.containment).toBe("polygon")
		expect(getBody.hierarchy.map((p) => p.placetype)).toEqual(["region"])
	})

	test("honors MAILWOMAN_WOF_ADMIN_DB and returns null when place_bbox is missing so API responds 503", async () => {
		await using dir = await temporaryDirectory("serve-reverse-missing-bbox-")
		const noBBoxPath = dir.path("no-bbox.db")
		createAdminDatabase(noBBoxPath, { withPlaceBBox: false })

		vi.stubEnv("MAILWOMAN_WOF_ADMIN_DB", noBBoxPath.toString())
		vi.stubEnv("MAILWOMAN_WOF_POLYGONS_DB", "")

		await using scope = createProcessScope()
		const geocoder = await openServeReverseGeocoder(scope, dir.path)
		expect(geocoder).toBeNull()

		const app = createMailwomanAPI(geocoder ? { reverse: createServeReverseHandler(() => geocoder) } : {})
		const res = await app.request("/v1/reverse?lat=44.05&lon=-72.1")

		expect(res.status).toBe(503)

		await expect(res.json()).resolves.toEqual({
			error: "reverse geocoder not available",
			detail:
				"/v1/reverse requires an admin database with place_bbox (admin-global-priority.db or MAILWOMAN_WOF_ADMIN_DB)",
		})
	})

	test("returns null when no admin database exists under dataRoot", async () => {
		await using dir = await temporaryDirectory("serve-reverse-empty-")

		vi.stubEnv("MAILWOMAN_WOF_ADMIN_DB", "")
		vi.stubEnv("MAILWOMAN_WOF_POLYGONS_DB", "")

		await using scope = createProcessScope()
		const geocoder = await openServeReverseGeocoder(scope, dir.path)
		expect(geocoder).toBeNull()
	})
})
