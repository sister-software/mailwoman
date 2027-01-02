// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reproducible container smoke suite for `ghcr.io/sister-software/mailwoman`.
 *
 * Probes both `runtime` (slim) and `runtime-distroless` under read-only flags,
 * `/data:ro` geocoding, OGC `/search`, `SIGTERM`, drop-ins, and CycloneDX VEX files.
 */

import {
	createLayerManifestTable,
	LayerFreshnessPolicy,
	type layerschemadatabase,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	copyFileTo,
	makeDirectories,
	writeLocalJSONFile,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { sleep } from "@mailwoman/platform-node/utils/sleep"
import {
	type CandidateDatabase,
	createCandidatePostcodePlaceIndex,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { type PathBuilder, resolvePath } from "path-ts"

import { validateTrackedVEXDirectory } from "#release-kit/release/smoke/container/vex"
import { packWorkspaces, walkWorkspaceClosure } from "#release-kit/release/workspace-closure"

const READY_TIMEOUT_MS = 90_000
const READY_POLL_MS = 250
const SAMPLE_ADDRESS = "Blue Bottle Coffee, 350 5th Ave, New York, NY 10118"
const GEOCODE_ADDRESS = "New York, NY 10118"

interface TargetSmokeResult {
	variant: "slim" | "distroless"
	image: string
	sizeBytes: number
	uid: string
	arbitraryUID: string
	arbitraryUIDParseOK: boolean
	hasOnnxruntimeNode: boolean
	nativeBindingsCount: number
	wasmCount: number
	modelOnnxCount: number
	coldHealthMs: number
	firstParseMs: number
	offlineNetworkNoneParseOK: boolean
	readOnlyGeocodeOK: boolean
	ogcSearchFeatures: number
	sigtermExitCode: number
	libpostalDropInOK: boolean
}

/**
 * Summary returned by {@link smokeContainer}.
 */
export interface SmokeContainerReport {
	runtime: "podman" | "docker" | "none"
	vexFilesValidated: string[]
	targets: TargetSmokeResult[]
}

/**
 * Options for {@link smokeContainer}.
 */
interface SmokeContainerOptions {
	repoRoot: string
	vexOnly?: boolean
	runtime?: "podman" | "docker"
	slimImage?: string
	distrolessImage?: string
	keepImages?: boolean
	log: (line: string) => void
}

async function detectRuntime(preferred?: "podman" | "docker"): Promise<"podman" | "docker"> {
	const candidates: Array<"podman" | "docker"> = preferred ? [preferred] : ["podman", "docker"]

	for (const bin of candidates) {
		const probe = await runProcess(bin, ["--version"], { reject: false })

		if (probe.exitCode === 0) return bin
	}

	throw new Error(`no supported container runtime (${candidates.join(", ")}) found on PATH`)
}

async function seedSyntheticGazetteer(dataRoot: PathBuilder): Promise<{ candidateDB: string; adminDB: string }> {
	const wofDir = dataRoot("wof")
	await makeDirectories(wofDir)

	const candidateDB = wofDir("candidate.db").toString()
	const adminDB = wofDir("admin-global-priority.db").toString()
	const createdAt = isoSeconds()

	const places = [
		{ id: 101_748_355, name: "New York", country: "US", postcode: "10118", lat: 40.7484, lon: -73.9857 },
		{ id: 101_748_799, name: "Berlin", country: "DE", postcode: "10117", lat: 52.52, lon: 13.405 },
	] as const

	{
		using db = new DatabaseClient<CandidateDatabase & layerschemadatabase>(candidateDB, { readOnly: false })

		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createLayerManifestTable(db)

		db.exec(
			`INSERT INTO country_codes VALUES (0, 'US'), (1, 'DE');
			INSERT INTO placetype_codes VALUES (1, 'locality'), (3, 'postalcode');`
		)

		const insert = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, is_primary) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)"
		)

		for (const [index, place] of places.entries()) {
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
			name: "candidate-container-smoke",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-container-smoke",
			sourceVintage: "2026-12",
			buildCmd: "mwops release smoke-container",
			buildSHA: "smoke",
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

		for (const place of places) {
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
			name: "admin-container-smoke",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-container-smoke",
			sourceVintage: "2026-12",
			buildCmd: "mwops release smoke-container",
			buildSHA: "smoke",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "id" },
			createdAt,
			sourceRecords: null,
		})
	}

	return { candidateDB, adminDB }
}

async function waitForHTTP(url: string): Promise<number> {
	const started = performance.now()
	const deadline = Date.now() + READY_TIMEOUT_MS

	while (Date.now() < deadline) {
		try {
			const res = await fetch(url)

			if (res.ok) return Math.round(performance.now() - started)
		} catch {
			// Container not listening yet.
		}

		await sleep(READY_POLL_MS)
	}

	throw new Error(`container endpoint ${url} did not become ready within ${READY_TIMEOUT_MS} ms`)
}

async function inspectImageSize(runtime: "podman" | "docker", image: string): Promise<number> {
	const res = await runProcess(runtime, ["image", "inspect", "--format", "{{.Size}}", image])

	return Number(res.stdout.trim())
}

function buildLocalContainerfile(rootDockerfile: string): string {
	const distrolessMarker = "# ---- opt-in distroless runtime stage"
	const splitAt = rootDockerfile.indexOf(distrolessMarker)

	if (splitAt === -1) {
		throw new Error("root Dockerfile is missing the expected distroless stage marker")
	}

	const runtimeStages = rootDockerfile.slice(splitAt)

	return [
		"# syntax=docker/dockerfile:1",
		"FROM scratch AS install",
		"COPY node_modules /app/node_modules",
		"COPY package.json /app/package.json",
		"COPY data-empty /data-empty",
		"",
		runtimeStages,
	].join("\n")
}

async function buildLocalImages(
	repoRoot: string,
	runtime: "podman" | "docker",
	workDir: PathBuilder,
	log: (line: string) => void
): Promise<{ slimImage: string; distrolessImage: string }> {
	const tarDir = workDir("tarballs")
	const ctxDir = workDir("ctx")
	await makeDirectories(tarDir, ctxDir("data-empty"), ctxDir("docker"))

	const dockerPkg = await readPackageJSON<{ dependencies?: Record<string, string> }>(
		resolvePath(repoRoot, "docker", "package.json")
	)

	const seeds = Object.keys(dockerPkg.dependencies ?? {})
	const closure = await walkWorkspaceClosure(repoRoot, seeds)

	log(`[container-smoke] packing ${closure.size} local workspaces for docker/package.json closure…`)
	const tarballDeps = await packWorkspaces(repoRoot, closure, tarDir)

	await writeLocalJSONFile(
		{
			name: "mailwoman-docker-smoke",
			version: "0.0.0",
			private: true,
			type: "module",
			dependencies: tarballDeps,
			overrides: tarballDeps,
		},
		ctxDir("package.json")
	)

	log("[container-smoke] installing packed tarballs with --omit=dev --ignore-scripts…")

	const install = await runProcess(
		"npm",
		["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock"],
		{ cwd: ctxDir.toString(), reject: false }
	)

	if (install.exitCode !== 0) {
		throw new Error(`local tarball npm install failed (${install.exitCode}):\n${install.stderr}`)
	}

	await copyFileTo(resolvePath(repoRoot, "docker", "entrypoint.ts"), ctxDir("docker", "entrypoint.ts"))
	await copyFileTo(resolvePath(repoRoot, "docker", "server.ts"), ctxDir("docker", "server.ts"))

	const rootDockerfile = await readLocalTextFile(resolvePath(repoRoot, "Dockerfile"))
	const localContainerfile = buildLocalContainerfile(rootDockerfile)
	await writeLocalTextFile(localContainerfile, ctxDir("Containerfile.local"))

	const tagSuffix = Date.now().toString(36)
	const slimImage = `localhost/mailwoman-smoke:${tagSuffix}-slim`
	const distrolessImage = `localhost/mailwoman-smoke:${tagSuffix}-distroless`

	log(`[container-smoke] building runtime (slim) -> ${slimImage}`)

	await runProcess(runtime, [
		"build",
		"-f",
		ctxDir("Containerfile.local").toString(),
		"--target",
		"runtime",
		"-t",
		slimImage,
		ctxDir.toString(),
	])

	log(`[container-smoke] building runtime-distroless -> ${distrolessImage}`)

	await runProcess(runtime, [
		"build",
		"-f",
		ctxDir("Containerfile.local").toString(),
		"--target",
		"runtime-distroless",
		"-t",
		distrolessImage,
		ctxDir.toString(),
	])

	return { slimImage, distrolessImage }
}

async function probeTarget(
	runtime: "podman" | "docker",
	variant: "slim" | "distroless",
	image: string,
	fixtureRoot: PathBuilder,
	basePort: number,
	log: (line: string) => void
): Promise<TargetSmokeResult> {
	const sizeBytes = await inspectImageSize(runtime, image)
	const nodePrefix = variant === "slim" ? ["node"] : []

	log(
		`[container-smoke:${variant}] inspecting inventory & offline --network none parse (${Math.round(sizeBytes / 1024 / 1024)} MB)…`
	)

	const inspectScript = `
		const fs = require("node:fs");
		const path = require("node:path");
		let nativeBindings = 0, wasm = 0, modelOnnx = 0;
		const walk = (dir) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (entry.name.endsWith(".node")) nativeBindings++;
				else if (entry.name.endsWith(".wasm")) wasm++;
				else if (entry.name === "model.onnx") modelOnnx++;
			}
		};
		walk("/app/node_modules");
		const hasOrt = fs.existsSync("/app/node_modules/onnxruntime-node");
		const uid = process.getuid ? String(process.getuid()) : "unknown";
		import("mailwoman").then(async ({ createParser, decodeAsJSON }) => {
			const parser = await createParser();
			const result = await parser.parse(${stringifyJSON(SAMPLE_ADDRESS)});
			const components = decodeAsJSON(result.tree);
			await parser[Symbol.asyncDispose]?.();
			console.log(JSON.stringify({ uid, hasOrt, nativeBindings, wasm, modelOnnx, postcode: components.postcode, locality: components.locality, houseNumber: components.house_number }));
		}).catch((err) => { console.error(err); process.exit(1); });
	`

	const offlineRun = await runProcess(runtime, [
		"run",
		"--rm",
		"--network",
		"none",
		"--read-only",
		"--tmpfs",
		"/tmp",
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		image,
		...nodePrefix,
		"-e",
		inspectScript,
	])

	const offlineOut = offlineRun.stdout.trim()
	const lastNewline = offlineOut.lastIndexOf("\n")
	const lastLine = lastNewline === -1 ? offlineOut : offlineOut.slice(lastNewline + 1)

	const inventory = parseJSONStrict<{
		uid: string
		hasOrt: boolean
		nativeBindings: number
		wasm: number
		modelOnnx: number
		postcode: string | null
		locality: string | null
		houseNumber: string | null
	}>(lastLine)

	if (inventory.hasOrt) {
		throw new Error(`[${variant}] unexpected node_modules/onnxruntime-node found in image`)
	}

	if (inventory.postcode !== "10118" || inventory.locality?.toLowerCase() !== "new york") {
		throw new Error(`[${variant}] offline parse failed: ${stringifyJSON(inventory)}`)
	}

	// OpenShift assigns a high random UID in group 0 (for example 1000620000:0).
	// Rootless Podman maps 65,536 UIDs by default and rejects higher UIDs on volume lchown.
	// Podman exercises the same non-owner POSIX path using UID 49999 in group 0.
	const arbitraryUID = runtime === "docker" ? "1000620000" : "49999"
	const arbitraryUser = `${arbitraryUID}:0`

	log(`[container-smoke:${variant}] probing arbitrary non-root UID (${arbitraryUser}) under hardened flags…`)

	const arbitraryUIDScript = `
		const fs = require("node:fs");
		fs.accessSync("/app/server.ts", fs.constants.R_OK);
		fs.accessSync("/app/package.json", fs.constants.R_OK);
		const uid = process.getuid ? String(process.getuid()) : "unknown";
		const gid = process.getgid ? String(process.getgid()) : "unknown";
		import("mailwoman").then(async ({ createParser, decodeAsJSON }) => {
			const parser = await createParser();
			const result = await parser.parse(${stringifyJSON(SAMPLE_ADDRESS)});
			const components = decodeAsJSON(result.tree);
			await parser[Symbol.asyncDispose]?.();
			console.log(JSON.stringify({ uid, gid, postcode: components.postcode, locality: components.locality }));
		}).catch((err) => { console.error(err); process.exit(1); });
	`

	const arbitraryUIDRun = await runProcess(runtime, [
		"run",
		"--rm",
		"--user",
		arbitraryUser,
		"--network",
		"none",
		"--read-only",
		"--tmpfs",
		"/tmp",
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		image,
		...nodePrefix,
		"-e",
		arbitraryUIDScript,
	])

	const arbitraryOut = arbitraryUIDRun.stdout.trim()
	const arbitraryNewline = arbitraryOut.lastIndexOf("\n")
	const arbitraryLastLine = arbitraryNewline === -1 ? arbitraryOut : arbitraryOut.slice(arbitraryNewline + 1)

	const arbitraryResult = parseJSONStrict<{
		uid: string
		gid: string
		postcode: string | null
		locality: string | null
	}>(arbitraryLastLine)

	if (
		arbitraryResult.uid !== arbitraryUID ||
		arbitraryResult.gid !== "0" ||
		arbitraryResult.postcode !== "10118" ||
		arbitraryResult.locality?.toLowerCase() !== "new york"
	) {
		throw new Error(`[${variant}] arbitrary UID (${arbitraryUser}) probe failed: ${stringifyJSON(arbitraryResult)}`)
	}

	const parsePort = basePort
	const parseName = `mw-smoke-${variant}-parse-${Date.now()}`

	log(`[container-smoke:${variant}] probing hardened parse-only container & SIGTERM…`)

	await runProcess(runtime, [
		"run",
		"-d",
		"--name",
		parseName,
		"-p",
		`127.0.0.1:${parsePort}:9895`,
		"--read-only",
		"--tmpfs",
		"/tmp",
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		image,
	])

	let coldHealthMs = 0
	let firstParseMs = 0
	let sigtermExitCode = -1

	try {
		coldHealthMs = await waitForHTTP(`http://127.0.0.1:${parsePort}/health`)

		const parseStart = performance.now()

		const parseRes = await fetch(`http://127.0.0.1:${parsePort}/parse`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: SAMPLE_ADDRESS }),
		})

		firstParseMs = Math.round(performance.now() - parseStart)

		if (!parseRes.ok) {
			throw new Error(`[${variant}] /parse returned ${parseRes.status}: ${await parseRes.text()}`)
		}

		const parsed = (await parseRes.json()) as { components?: Array<{ tag: string; value: string }> }
		const byTag = new Map((parsed.components ?? []).map((entry) => [entry.tag, entry.value]))

		if (byTag.get("postcode") !== "10118" || byTag.get("house_number") !== "350") {
			throw new Error(`[${variant}] unexpected /parse body: ${stringifyJSON(parsed)}`)
		}

		await runProcess(runtime, ["kill", "--signal", "SIGTERM", parseName])
		const waitRes = await runProcess(runtime, ["wait", parseName])
		sigtermExitCode = Number(waitRes.stdout.trim())

		if (sigtermExitCode !== 0) {
			throw new Error(`[${variant}] expected SIGTERM exit code 0, got ${sigtermExitCode}`)
		}
	} finally {
		await runProcess(runtime, ["rm", "-f", parseName], { reject: false })
	}

	const geoPort = basePort + 1
	const geoName = `mw-smoke-${variant}-geo-${Date.now()}`
	const mountFlag = runtime === "podman" ? `${fixtureRoot}:/data:ro,Z` : `${fixtureRoot}:/data:ro`

	log(`[container-smoke:${variant}] probing read-only /data:ro /geocode and OGC /search…`)

	await runProcess(runtime, [
		"run",
		"-d",
		"--name",
		geoName,
		"-p",
		`127.0.0.1:${geoPort}:9895`,
		"-v",
		mountFlag,
		"-e",
		"MAILWOMAN_CANDIDATE_DB=/data/wof/candidate.db",
		"-e",
		"MAILWOMAN_WOF_DB=/data/wof/admin-global-priority.db",
		"--read-only",
		"--tmpfs",
		"/tmp",
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		image,
	])

	let ogcSearchFeatures = 0

	try {
		await waitForHTTP(`http://127.0.0.1:${geoPort}/health`)

		const geoRes = await fetch(`http://127.0.0.1:${geoPort}/geocode`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: GEOCODE_ADDRESS }),
		})

		if (!geoRes.ok) {
			throw new Error(`[${variant}] /geocode returned ${geoRes.status}: ${await geoRes.text()}`)
		}

		const geo = (await geoRes.json()) as { lat?: number; lon?: number }

		if (typeof geo.lat !== "number" || Math.abs(geo.lat - 40.7484) > 0.5) {
			throw new Error(`[${variant}] unexpected /geocode response: ${stringifyJSON(geo)}`)
		}

		const searchRes = await fetch(`http://127.0.0.1:${geoPort}/search?q=New%20York`)

		if (!searchRes.ok) {
			throw new Error(`[${variant}] OGC /search returned ${searchRes.status}: ${await searchRes.text()}`)
		}

		const search = (await searchRes.json()) as { type?: string; features?: unknown[] }

		if (search.type !== "FeatureCollection" || !Array.isArray(search.features) || !search.features.length) {
			throw new Error(`[${variant}] unexpected OGC /search response: ${stringifyJSON(search)}`)
		}

		ogcSearchFeatures = search.features.length
	} finally {
		await runProcess(runtime, ["rm", "-f", geoName], { reject: false })
	}

	const dropInPort = basePort + 2
	const dropInName = `mw-smoke-${variant}-libpostal-${Date.now()}`

	log(`[container-smoke:${variant}] probing libpostal drop-in override…`)

	await runProcess(runtime, [
		"run",
		"-d",
		"--name",
		dropInName,
		"-p",
		`127.0.0.1:${dropInPort}:8081`,
		"--read-only",
		"--tmpfs",
		"/tmp",
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		image,
		...nodePrefix,
		"node_modules/@mailwoman/libpostal/out/cli/main.js",
		"serve",
	])

	try {
		await waitForHTTP(`http://127.0.0.1:${dropInPort}/parse?address=1+main+st`)
	} finally {
		await runProcess(runtime, ["rm", "-f", dropInName], { reject: false })
	}

	return {
		variant,
		image,
		sizeBytes,
		uid: inventory.uid,
		arbitraryUID: arbitraryResult.uid,
		arbitraryUIDParseOK: true,
		hasOnnxruntimeNode: inventory.hasOrt,
		nativeBindingsCount: inventory.nativeBindings,
		wasmCount: inventory.wasm,
		modelOnnxCount: inventory.modelOnnx,
		coldHealthMs,
		firstParseMs,
		offlineNetworkNoneParseOK: true,
		readOnlyGeocodeOK: true,
		ogcSearchFeatures,
		sigtermExitCode,
		libpostalDropInOK: true,
	}
}

/**
 * Runs VEX validation and, unless `vexOnly` is set, builds and probes both slim and distroless containers.
 */
export async function smokeContainer(options: SmokeContainerOptions): Promise<SmokeContainerReport> {
	const vexFilesValidated = await validateTrackedVEXDirectory(resolvePath(options.repoRoot, "docker", "vex"))
	options.log(`[container-smoke] validated ${vexFilesValidated.length} CycloneDX VEX file(s)`)

	if (options.vexOnly) {
		return { runtime: "none", vexFilesValidated, targets: [] }
	}

	const runtime = await detectRuntime(options.runtime)

	await using work = await temporaryDirectory("mw-container-smoke-")
	const fixtureRoot = work.path("fixture-data")
	await makeDirectories(fixtureRoot)
	await seedSyntheticGazetteer(fixtureRoot)

	let slimImage = options.slimImage
	let distrolessImage = options.distrolessImage
	let builtLocally = false

	if (!slimImage || !distrolessImage) {
		const built = await buildLocalImages(options.repoRoot, runtime, work.path, options.log)
		slimImage = slimImage ?? built.slimImage
		distrolessImage = distrolessImage ?? built.distrolessImage
		builtLocally = true
	}

	const targets: TargetSmokeResult[] = []

	try {
		targets.push(await probeTarget(runtime, "slim", slimImage, fixtureRoot, 19_895, options.log))
		targets.push(await probeTarget(runtime, "distroless", distrolessImage, fixtureRoot, 19_905, options.log))
	} finally {
		if (builtLocally && !options.keepImages) {
			await runProcess(runtime, ["rmi", "-f", slimImage, distrolessImage], { reject: false })
		}
	}

	for (const target of targets) {
		options.log(
			`[container-smoke] ${target.variant}: size=${Math.round(target.sizeBytes / 1024 / 1024)}MB uid=${target.uid} ` +
				`arbitraryUID=${target.arbitraryUID} health=${target.coldHealthMs}ms parse=${target.firstParseMs}ms ` +
				`sigterm=${target.sigtermExitCode} ogc=${target.ogcSearchFeatures}`
		)
	}

	return { runtime, vexFilesValidated, targets }
}
