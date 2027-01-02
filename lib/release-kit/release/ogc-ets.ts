// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runs OGC's TEAM Engine `ets-ogcapi-features10` suite against `mailwoman serve --serve-items`.
 *
 * Supports both Podman and Docker so local hosts and GitHub Actions runners share one path.
 * With `fixture: true`, it seeds synthetic SQLite databases in a temporary data root.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { ProcessTask, runProcess } from "@mailwoman/platform-node/scripting/process"
import { sleep } from "@mailwoman/platform-node/utils/sleep"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { PathBuilder } from "path-ts"

import { type OGCETSReportedTest, summarizeTestNGReport } from "#release-kit/release/ogc-ets/ets-report"
import { seedOGCETSFixture } from "#release-kit/release/ogc-ets/fixture"
import { seedSyntheticPMTilesFixture } from "#release-kit/release/ogc-ets/pmtiles-fixture"

/**
 * Supported OGC TEAM Engine conformance suites.
 */
type OGCETSSuiteID = "features10" | "tiles10" | "processes10"

interface OGCETSSuiteDefinition {
	readonly id: OGCETSSuiteID
	readonly image: string
	readonly mainClass: string
	readonly readinessPath: string
	readonly serverArgs: readonly string[]
	readonly needsTilesFixture?: boolean
}

/**
 * Registry of published OGC TEAM Engine suites that `runOGCETS` can execute.
 */
const OGC_ETS_SUITES: Readonly<Record<OGCETSSuiteID, OGCETSSuiteDefinition>> = {
	features10: {
		id: "features10",
		image: "docker.io/ogccite/ets-ogcapi-features10:1.9-teamengine-6.0.0-RC2",
		mainClass: "org.opengis.cite.ogcapifeatures10.TestNGController",
		readinessPath: "conformance",
		serverArgs: ["--serve-items"],
	},
	tiles10: {
		id: "tiles10",
		image: "docker.io/ogccite/ets-ogcapi-tiles10:latest",
		mainClass: "org.opengis.cite.ogcapitiles10.TestNGController",
		readinessPath: "tileMatrixSets",
		serverArgs: ["--profile", "tiles-only"],
		needsTilesFixture: true,
	},
	processes10: {
		id: "processes10",
		image: "docker.io/ogccite/ets-ogcapi-processes10:latest",
		mainClass: "org.opengis.cite.ogcapiprocesses10.TestNGController",
		readinessPath: "processes",
		serverArgs: ["--profile", "full"],
	},
}

const SUITE_CLASSPATH = "/usr/local/tomcat/webapps/teamengine/WEB-INF/lib/*:/usr/local/tomcat/lib/*"
const SERVER_READY_TIMEOUT_MS = 300_000
const SERVER_POLL_INTERVAL_MS = 1000

/**
 * Structured summary of one OGC TEAM Engine run.
 */
interface OGCETSSummary {
	suite: OGCETSSuiteID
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
interface RunOGCETSOptions {
	suite?: OGCETSSuiteID
	port?: string
	out?: string
	iut?: string
	image?: string
	poiDB?: string
	tilesDir?: string
	fixture?: boolean
	runtime?: "podman" | "docker"
	log?: (line: string) => void
}

async function detectContainerRuntime(preferred?: "podman" | "docker"): Promise<"podman" | "docker"> {
	const candidates: Array<"podman" | "docker"> = preferred ? [preferred] : ["podman", "docker"]

	for (const bin of candidates) {
		const probe = await runProcess(bin, ["--version"], { reject: false })

		if (probe.exitCode === 0) return bin
	}

	throw new Error(`no supported container runtime (${candidates.join(", ")}) found on PATH`)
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
 * Executes a registered OGC TEAM Engine suite and writes `summary.json`.
 */
export async function runOGCETS(options: RunOGCETSOptions = {}): Promise<OGCETSSummary> {
	const log = options.log ?? ((line: string) => console.log(line))
	const suiteDef = OGC_ETS_SUITES[options.suite ?? "features10"]
	const port = options.port ?? "8195"
	const image = options.image ?? suiteDef.image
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
				suiteDef.mainClass,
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

		return {
			suite: suiteDef.id,
			iut,
			image,
			runtime,
			report: newest,
			...summarizeTestNGReport(await readLocalTextFile(newest)),
		}
	}

	let summary: OGCETSSummary

	if (options.iut) {
		summary = await executeSuite(options.iut)
	} else {
		await using cleanup = new AsyncDisposableStack()
		const env: Record<string, string | undefined> = {}
		let tilesDir = options.tilesDir

		if (options.fixture) {
			const dir = cleanup.use(await temporaryDirectory("mailwoman-ogc-ets-"))

			if (suiteDef.needsTilesFixture) {
				await seedSyntheticPMTilesFixture(dir.path)
				tilesDir = dir.path.toString()
			} else {
				const { candidateDB, adminDB } = await seedOGCETSFixture(dir.path)

				env["MAILWOMAN_DATA_ROOT"] = dir.path.toString()
				env["MAILWOMAN_CANDIDATE_DB"] = candidateDB
				env["MAILWOMAN_WOF_DB"] = adminDB
			}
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
				...suiteDef.serverArgs,
				...(options.poiDB ? ["--poi-db", options.poiDB] : []),
				...(tilesDir ? ["--tiles-dir", tilesDir] : []),
			],
			{ stdout: "ignore", stderr: "inherit", reject: false, env }
		)

		await waitForServer(`${iut}${suiteDef.readinessPath}`, server)
		summary = await executeSuite(iut)
	}

	await writeLocalJSONFile(summary, out("summary.json"))

	log(`ets-ogcapi-${suiteDef.id} (${summary.image} via ${summary.runtime}) against ${summary.iut}`)
	log(`total ${summary.total}, passed ${summary.passed}, failed ${summary.failed}, skipped ${summary.skipped}`)
	log(`report: ${summary.report}`)

	if (summary.failed > 0) {
		throw new Error(`ets-ogcapi-${suiteDef.id} reported ${summary.failed} failed test(s); see ${out("summary.json")}`)
	}

	return summary
}
