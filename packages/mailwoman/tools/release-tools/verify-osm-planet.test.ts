// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	createLayerManifestTable,
	createOSMPlanetReleaseManifest,
	LayerFreshnessPolicy,
	osmPlanetArtifactKey,
	OSMPlanetArtifactKind,
	osmPlanetReleaseManifestKey,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { writeOSMPlanetReleaseManifest } from "@mailwoman/osm/planet/release-io"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { dirname } from "path-ts"
import { describe, expect, test } from "vitest"

import { verifyOSMPlanetRelease } from "#tools/release-tools/verify-osm-planet"

const PLANET_SHA = "1".repeat(64)
const PREV_PLANET_SHA = "2".repeat(64)

interface FixtureAddressDB {
	address_point: {
		street_key: string
		house_number: string
		lat: number
		lon: number
	}
}

interface FixturePlacesDB {
	landmark_name: {
		name_key: string
		qid: string
		lat: number
		lon: number
	}
}

async function buildAddressDB(filePath: string, planetDate: string, rowCount: number): Promise<void> {
	await makeDirectories(dirname(filePath))
	const db = new DatabaseClient<FixtureAddressDB>(filePath)

	try {
		await createLayerManifestTable(db)

		db.exec(
			"CREATE TABLE address_point (street_key TEXT NOT NULL, house_number TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL)"
		)

		const insert = db.prepare("INSERT INTO address_point (street_key, house_number, lat, lon) VALUES (?, ?, ?, ?)")

		for (let index = 0; index < rowCount; index++) {
			insert.run(`main st ${index}`, String(index + 1), 52.52, 13.405)
		}

		await writeLayerManifest(db, {
			name: "osm-address-points-de",
			version: planetDate,
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "openstreetmap",
			sourceVintage: planetDate,
			sourceSnapshotDate: planetDate,
			buildCmd: "test",
			buildSHA: "0".repeat(40),
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { street: { column: "street_key" } },
			createdAt: `${planetDate}T00:00:00.000Z`,
			sourceRecords: { openstreetmap: rowCount },
		})
	} finally {
		await db.destroy()
	}

	await sealDatabase(filePath)
}

async function buildPlacesDB(filePath: string, planetDate: string, rowCount: number): Promise<void> {
	await makeDirectories(dirname(filePath))
	const db = new DatabaseClient<FixturePlacesDB>(filePath)

	try {
		await createLayerManifestTable(db)

		db.exec(
			"CREATE TABLE landmark_name (name_key TEXT NOT NULL, qid TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL)"
		)

		const insert = db.prepare("INSERT INTO landmark_name (name_key, qid, lat, lon) VALUES (?, ?, ?, ?)")

		for (let index = 0; index < rowCount; index++) {
			insert.run(`park ${index}`, `W${index + 1}`, 51.5, -0.1)
		}

		await writeLayerManifest(db, {
			name: "osm-places",
			version: planetDate,
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "openstreetmap",
			sourceVintage: planetDate,
			sourceSnapshotDate: planetDate,
			buildCmd: "test",
			buildSHA: "0".repeat(40),
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: 8 } },
			createdAt: `${planetDate}T00:00:00.000Z`,
			sourceRecords: { openstreetmap: rowCount },
		})
	} finally {
		await db.destroy()
	}

	await sealDatabase(filePath)
}

async function stageLocalRelease(
	rootDir: string,
	planetDate: string,
	options: {
		previousPlanetDate: string | null
		addressRows: number
		placesRows: number
		manifestAddressRowCount?: number
		manifestAddressSHA256?: string
		manifestAddressBytes?: number
		pmtilesMagic?: string
		snapshotDateOverride?: string
	}
): Promise<string> {
	const addressKey = osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Address, { country: "de" })
	const placesKey = osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Places)
	const tilesKey = osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Tiles)

	const addressPath = `${rootDir}/${addressKey}`
	const placesPath = `${rootDir}/${placesKey}`
	const tilesPath = `${rootDir}/${tilesKey}`

	await buildAddressDB(addressPath, options.snapshotDateOverride ?? planetDate, options.addressRows)
	await buildPlacesDB(placesPath, planetDate, options.placesRows)
	await writeLocalBuffer(Buffer.from(`${options.pmtilesMagic ?? "PMTiles"}\u0003fixture-bytes`), tilesPath)

	const [addressStat, placesStat, tilesStat] = await Promise.all([
		statPath(addressPath),
		statPath(placesPath),
		statPath(tilesPath),
	])

	const [addressSHA, placesSHA, tilesSHA] = await Promise.all([
		sha256File(addressPath),
		sha256File(placesPath),
		sha256File(tilesPath),
	])

	const manifest = createOSMPlanetReleaseManifest({
		planetDate,
		planetSHA256: options.previousPlanetDate ? PLANET_SHA : PREV_PLANET_SHA,
		createdAt: `${planetDate}T00:00:00.000Z`,
		previousPlanetDate: options.previousPlanetDate,
		artifacts: [
			{
				kind: OSMPlanetArtifactKind.Address,
				country: "DE",
				path: addressKey,
				sha256: options.manifestAddressSHA256 ?? addressSHA,
				bytes: options.manifestAddressBytes ?? addressStat.size,
				rowCount: options.manifestAddressRowCount ?? options.addressRows,
				coverageSummary: { DE: { rowCount: options.addressRows } },
			},
			{
				kind: OSMPlanetArtifactKind.Places,
				path: placesKey,
				sha256: placesSHA,
				bytes: placesStat.size,
				rowCount: options.placesRows,
				coverageSummary: { GB: { rowCount: options.placesRows } },
			},
			{
				kind: OSMPlanetArtifactKind.Tiles,
				path: tilesKey,
				sha256: tilesSHA,
				bytes: tilesStat.size,
				rowCount: 1,
			},
		],
	})

	const manifestPath = `${rootDir}/${osmPlanetReleaseManifestKey(planetDate)}`

	await writeOSMPlanetReleaseManifest(manifestPath, manifest)

	return manifestPath
}

describe("verifyOSMPlanetRelease", () => {
	test("passes a valid local release with hashes, SQLite counts, keyed probes, PMTiles header, and coverage within 2%", async () => {
		await using dir = await temporaryDirectory("mw-verify-osm-ok-")
		const root = dir.path().toString()

		await stageLocalRelease(root, "2026-11-01", {
			previousPlanetDate: null,
			addressRows: 100,
			placesRows: 50,
		})

		await stageLocalRelease(root, "2026-12-04", {
			previousPlanetDate: "2026-11-01",
			addressRows: 99,
			placesRows: 50,
		})

		const report = await verifyOSMPlanetRelease({
			planetDate: "2026-12-04",
			root,
		})

		expect(report.ok).toBe(true)
		expect(report.failures).toEqual([])
		expect(report.coverageDrops).toEqual([])
		expect(report.artifacts).toHaveLength(3)
		expect(report.artifacts.every((entry) => entry.ok)).toBe(true)
		expect(report.artifacts.find((entry) => entry.kind === "address")?.sanityProbe).toContain("address_point(")
		expect(report.artifacts.find((entry) => entry.kind === "places")?.sanityProbe).toContain("landmark_name(")
		expect(report.artifacts.find((entry) => entry.kind === "tiles")?.sanityProbe).toBe("PMTiles header ok")
	})

	test("fails on SHA-256, byte length, SQLite row count, snapshot date, PMTiles header, and coverage drops", async () => {
		await using dir = await temporaryDirectory("mw-verify-osm-fail-")
		const root = dir.path().toString()

		await stageLocalRelease(root, "2026-11-01", {
			previousPlanetDate: null,
			addressRows: 100,
			placesRows: 50,
		})

		await stageLocalRelease(root, "2026-12-04", {
			previousPlanetDate: "2026-11-01",
			addressRows: 90,
			placesRows: 50,
			manifestAddressRowCount: 95,
			manifestAddressSHA256: "f".repeat(64),
			manifestAddressBytes: 123,
			pmtilesMagic: "NOTPMTL",
			snapshotDateOverride: "2026-11-15",
		})

		const report = await verifyOSMPlanetRelease({
			planetDate: "2026-12-04",
			root,
			maxCoverageDrop: 0.02,
		})

		expect(report.ok).toBe(false)
		expect(report.failures.some((line) => line.includes("byte length mismatch"))).toBe(true)
		expect(report.failures.some((line) => line.includes("SHA-256 mismatch"))).toBe(true)
		expect(report.failures.some((line) => line.includes("row count mismatch"))).toBe(true)
		expect(report.failures.some((line) => line.includes("source_snapshot_date"))).toBe(true)
		expect(report.failures.some((line) => line.includes("invalid PMTiles magic header"))).toBe(true)
		expect(report.coverageDrops).toHaveLength(1)
		expect(report.coverageDrops[0]).toMatchObject({ kind: "address", country: "DE", previous: 100, current: 90 })
	})

	test("verifies remote HTTP/R2 releases by streaming bytes and checking digests", async () => {
		const tilesKey = osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Tiles)
		const tilesBody = new TextEncoder().encode("PMTiles\u0003remote-archive")
		const { sha256Hex } = await import("@mailwoman/platform-node/crypto/hash")
		const tilesSHA = sha256Hex(tilesBody)

		const manifest = createOSMPlanetReleaseManifest({
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: "2026-12-04T00:00:00.000Z",
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Tiles,
					path: tilesKey,
					sha256: tilesSHA,
					bytes: tilesBody.byteLength,
					rowCount: 1,
				},
			],
		})

		const manifestURL = `https://bucket.invalid/${osmPlanetReleaseManifestKey("2026-12-04")}`
		const tilesURL = `https://bucket.invalid/${tilesKey}`

		const fakeFetch: typeof fetch = async (input) => {
			const url = String(input)

			if (url === manifestURL) return Response.json(manifest)

			if (url === tilesURL) return new Response(tilesBody, { status: 200 })

			return new Response(null, { status: 404 })
		}

		const report = await verifyOSMPlanetRelease({
			planetDate: "2026-12-04",
			root: "https://bucket.invalid",
			fetchImpl: fakeFetch,
		})

		expect(report.ok).toBe(true)
		expect(report.artifacts[0]!.actualBytes).toBe(tilesBody.byteLength)
		expect(report.artifacts[0]!.actualSHA256).toBe(tilesSHA)
		expect(report.artifacts[0]!.sanityProbe).toBe("PMTiles header ok")
	})
})
