// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runs OGC's TEAM Engine `ets-ogcapi-features10` suite against `mailwoman serve --serve-items`.
 *
 * Supports both Podman and Docker so local hosts and GitHub Actions runners share one path.
 * With `fixture: true`, it seeds synthetic SQLite databases in a temporary data root.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { statPath } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import {
	createLayerManifestTable,
	LayerFreshnessPolicy,
	LayerTier,
	type layerschemadatabase,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { ProcessTask, runProcess } from "@mailwoman/core/scripting/process"
import { isoSeconds } from "@mailwoman/core/utils"
import { sleep } from "@mailwoman/core/utils/sleep"
import {
	type CandidateDatabase,
	createCandidatePostcodePlaceIndex,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder } from "path-ts"

/**
 * The newest published OGC API Features Part 1 TEAM Engine suite image.
 *
 * This suite grades OGC API Common Part 1 alongside OGC API Features Part 1 Core.
 */
const DEFAULT_OGC_ETS_IMAGE = "docker.io/ogccite/ets-ogcapi-features10:1.9-teamengine-6.0.0-RC2"

const SUITE_CLASSPATH = "/usr/local/tomcat/webapps/teamengine/WEB-INF/lib/*:/usr/local/tomcat/lib/*"
const SUITE_MAIN = "org.opengis.cite.ogcapifeatures10.TestNGController"
const SERVER_READY_TIMEOUT_MS = 300_000
const SERVER_POLL_INTERVAL_MS = 1000

/**
 * One failed or skipped test extracted from a TestNG XML report.
 */
interface OGCETSReportedTest {
	status: "FAIL" | "SKIP"
	name: string
	description: string
	parameters: string[]
	message: string
}

/**
 * Structured summary of one OGC TEAM Engine run.
 */
export interface OGCETSSummary {
	iut: string
	image: string
	runtime: "podman" | "docker"
	report: string
	total: number
	passed: number
	failed: number
	skipped: number
	tests: OGCETSReportedTest[]
}

/**
 * Options for {@link runOGCETS}.
 */
export interface RunOGCETSOptions {
	port?: string
	out?: string
	iut?: string
	image?: string
	poiDB?: string
	fixture?: boolean
	runtime?: "podman" | "docker"
	log?: (line: string) => void
}

function xmlAttribute(attributes: string, name: string): string {
	return new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? ""
}

/**
 * Reads test counts and failed or skipped details from a `testng-results.xml` document.
 */
export function summarizeTestNGReport(xml: string): Omit<OGCETSSummary, "iut" | "image" | "runtime" | "report"> {
	const header = /<testng-results([^>]*)>/.exec(xml)?.[1]

	if (header == null) throw new Error("the report has no <testng-results> element")

	const tests: OGCETSReportedTest[] = []

	for (const match of xml.matchAll(/<test-method([^>]*?)(?:\/>|>([\s\S]*?)<\/test-method>)/g)) {
		const attributes = match[1]!
		const status = xmlAttribute(attributes, "status")

		if (status !== "FAIL" && status !== "SKIP") continue

		const body = match[2] ?? ""

		tests.push({
			status,
			name: xmlAttribute(attributes, "name"),
			description: xmlAttribute(attributes, "description"),
			parameters: [...body.matchAll(/<value[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((value) => value[1]!.trim()),
			message: /<message>\s*<!\[CDATA\[([\s\S]*?)\]\]>/.exec(body)?.[1]?.trim() ?? "",
		})
	}

	return {
		total: Number(xmlAttribute(header, "total")),
		passed: Number(xmlAttribute(header, "passed")),
		failed: Number(xmlAttribute(header, "failed")),
		skipped: Number(xmlAttribute(header, "skipped")),
		tests,
	}
}

async function detectContainerRuntime(preferred?: "podman" | "docker"): Promise<"podman" | "docker"> {
	const candidates: Array<"podman" | "docker"> = preferred ? [preferred] : ["podman", "docker"]

	for (const bin of candidates) {
		const probe = await runProcess(bin, ["--version"], { reject: false })

		if (probe.exitCode === 0) return bin
	}

	throw new Error(`no supported container runtime (${candidates.join(", ")}) found on PATH`)
}

/**
 * Seeds a temporary Mailwoman data root with synthetic CC0-1.0 candidate and admin databases.
 */
export async function seedOGCETSFixture(dataRoot: PathBuilder): Promise<{ candidateDB: string; adminDB: string }> {
	const wofDir = dataRoot("db", "wof")
	await makeDirectories(wofDir)

	const candidateDB = wofDir("candidate.db").toString()
	const adminDB = wofDir("admin-global-priority.db").toString()
	const createdAt = isoSeconds()

	const fixturePlaces = [
		{ id: 101_748_355, name: "New York", country: "US", postcode: "10118", lat: 40.7484, lon: -73.9857 },
		{ id: 101_751_119, name: "Paris", country: "FR", postcode: "75008", lat: 48.8719, lon: 2.3168 },
		{ id: 101_748_799, name: "Berlin", country: "DE", postcode: "10117", lat: 52.52, lon: 13.405 },
		{ id: 101_748_417, name: "London", country: "GB", postcode: "SW1A 2AA", lat: 51.5034, lon: -0.1276 },
		{ id: 102_030_523, name: "Tokyo", country: "JP", postcode: "100-0005", lat: 35.6812, lon: 139.7671 },
		{ id: 101_931_627, name: "Sydney", country: "AU", postcode: "2000", lat: -33.8688, lon: 151.2093 },
	] as const

	{
		using db = new DatabaseClient<CandidateDatabase & layerschemadatabase>(candidateDB, { readOnly: false })

		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createLayerManifestTable(db)

		db.exec(
			`INSERT INTO country_codes VALUES (0, 'US'), (1, 'FR'), (2, 'DE'), (3, 'GB'), (4, 'JP'), (5, 'AU');
			INSERT INTO placetype_codes VALUES (1, 'locality'), (3, 'postalcode');`
		)

		const insert = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, is_primary) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)"
		)

		for (const [index, place] of fixturePlaces.entries()) {
			insert.run(place.name.toLowerCase(), index, 1, -1000 + index, place.id, place.name, place.lat, place.lon)

			insert.run(
				place.postcode.toLowerCase(),
				index,
				3,
				-500 + index,
				420_000_000 + index,
				place.postcode,
				place.lat,
				place.lon
			)
		}

		await createCandidatePostcodePlaceIndex(db, 3)

		await writeLayerManifest(db, {
			name: "candidate-fixture",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-ogc-ets-fixture",
			sourceVintage: "2026-12",
			buildCmd: "mwops release ogc-ets --fixture",
			buildSHA: "fixture",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "spr_id" },
			createdAt,
			sourceRecords: null,
		})
	}

	{
		using db = new DatabaseClient<layerschemadatabase>(adminDB, { readOnly: false })

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lat, max_lat, min_lon, max_lon);
		`)

		await createLayerManifestTable(db)

		const insertPlace = db.prepare("INSERT INTO spr VALUES (?, ?, 'locality', ?, ?, ?, ?, ?, ?, ?, 1, 0)")
		const insertExtent = db.prepare("INSERT INTO place_bbox VALUES (?, ?, ?, ?, ?)")

		for (const place of fixturePlaces) {
			insertPlace.run(
				place.id,
				place.name,
				place.country,
				place.lat,
				place.lon,
				place.lat - 0.1,
				place.lat + 0.1,
				place.lon - 0.1,
				place.lon + 0.1
			)

			insertExtent.run(place.id, place.lat - 0.1, place.lat + 0.1, place.lon - 0.1, place.lon + 0.1)
		}

		await writeLayerManifest(db, {
			name: "admin-fixture",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-ogc-ets-fixture",
			sourceVintage: "2026-12",
			buildCmd: "mwops release ogc-ets --fixture",
			buildSHA: "fixture",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "id" },
			createdAt,
			sourceRecords: null,
		})
	}

	return { candidateDB, adminDB }
}

async function waitForServer(url: string, server: ProcessTask): Promise<void> {
	const deadline = Date.now() + SERVER_READY_TIMEOUT_MS
	const state = { exited: false }

	void server.result.finally(() => {
		state.exited = true
	})

	while (Date.now() < deadline) {
		if (state.exited) throw new Error(`the server exited before answering ${url}`)

		try {
			if ((await fetch(url)).ok) return
		} catch {
			// The server isn't listening yet.
		}

		await sleep(SERVER_POLL_INTERVAL_MS)
	}

	throw new Error(`no answer from ${url} within ${SERVER_READY_TIMEOUT_MS} ms`)
}

/**
 * Executes the OGC API Features Part 1 TEAM Engine suite and writes `summary.json`.
 */
export async function runOGCETS(options: RunOGCETSOptions = {}): Promise<OGCETSSummary> {
	const log = options.log ?? ((line: string) => console.log(line))
	const port = options.port ?? "8195"
	const image = options.image ?? DEFAULT_OGC_ETS_IMAGE
	const runtime = await detectContainerRuntime(options.runtime)

	const out = PathBuilder.from(
		options.out ?? dataRootPath("audits", "ogc-ets", isoSeconds().replaceAll(":", "")).toString()
	)

	await makeDirectories(out)

	const executeSuite = async (iut: string): Promise<OGCETSSummary> => {
		await writeLocalTextFile(
			`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">
<properties version="1.0">
  <entry key="iut">${iut}</entry>
</properties>
`,
			out("test-run-props.xml")
		)

		const mountFlag = runtime === "podman" ? `${out}:/run:Z` : `${out}:/run`

		const suite = await runProcess(
			runtime,
			[
				"run",
				"--rm",
				"--network=host",
				"-v",
				mountFlag,
				"--entrypoint",
				"java",
				image,
				"-cp",
				SUITE_CLASSPATH,
				SUITE_MAIN,
				"-o",
				"/run",
				"-h",
				"true",
				"/run/test-run-props.xml",
			],
			{ reject: false }
		)

		await writeLocalTextFile(`${suite.stdout}${suite.stderr}\nEXIT=${suite.exitCode}\n`, out("ets.log"))

		if (suite.exitCode !== 0) throw new Error(`the suite exited ${suite.exitCode}; see ${out("ets.log")}`)

		const reports = await Promise.all(
			(await sortedGlob(out, "testng/*/testng-results.xml")).map(async (path) => ({
				path,
				modified: (await statPath(path)).mtimeMs,
			}))
		)

		const newest = reports.toSorted((a, b) => b.modified - a.modified)[0]?.path

		if (!newest) throw new Error(`the suite wrote no testng-results.xml under ${out("testng")}`)

		return { iut, image, runtime, report: newest, ...summarizeTestNGReport(await readLocalTextFile(newest)) }
	}

	let summary: OGCETSSummary

	if (options.iut) {
		summary = await executeSuite(options.iut)
	} else {
		await using cleanup = new AsyncDisposableStack()
		const env: Record<string, string | undefined> = {}

		if (options.fixture) {
			const dir = cleanup.use(await temporaryDirectory("mailwoman-ogc-ets-"))
			const { candidateDB, adminDB } = await seedOGCETSFixture(dir.path)

			env["MAILWOMAN_DATA_ROOT"] = dir.path.toString()
			env["MAILWOMAN_CANDIDATE_DB"] = candidateDB
			env["MAILWOMAN_WOF_DB"] = adminDB
		}

		const iut = `http://127.0.0.1:${port}/`

		await using server = new ProcessTask(
			process.execPath,
			[
				resolvePackagePath("mailwoman", "out", "cli", "main.js").toString(),
				"serve",
				"--cpus",
				"1",
				"--host",
				"127.0.0.1",
				"--port",
				port,
				"--serve-items",
				...(options.poiDB ? ["--poi-db", options.poiDB] : []),
			],
			{ stdout: "ignore", stderr: "inherit", reject: false, env }
		)

		await waitForServer(`${iut}conformance`, server)
		summary = await executeSuite(iut)
	}

	await writeLocalJSONFile(summary, out("summary.json"))

	log(`ets-ogcapi-features10 (${summary.image} via ${summary.runtime}) against ${summary.iut}`)
	log(`total ${summary.total}, passed ${summary.passed}, failed ${summary.failed}, skipped ${summary.skipped}`)
	log(`report: ${summary.report}`)

	if (summary.failed > 0) {
		throw new Error(`ets-ogcapi-features10 reported ${summary.failed} failed test(s); see ${out("summary.json")}`)
	}

	return summary
}
