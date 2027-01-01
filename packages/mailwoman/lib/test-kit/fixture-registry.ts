// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A local stand-in for the published data bucket, and the fixture databases the installation tests serve.
 *
 *   The registry answers HEAD and ranged GET with an ETag per object, and can drop a connection part-way
 *   through a body or answer 404, so the installer's resume, restart and failure paths run against real HTTP.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import {
	type ArtifactManifest,
	ArtifactFormat,
	artifactIDFromSHA256,
	artifactSetID,
	type LayerInstallation,
	type LayerInstallationID,
	layerInstallationID,
	LayerFreshnessPolicy,
	type SelectionEntry,
	NormalizationRequirement,
	ROLE_REQUIREMENTS,
	ServingRole,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { md5Hex, sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import {
	removePathIfPresent,
	writeLocalBuffer,
	writeLocalJSONFileAtomically,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	createStreetSegmentIndexes,
	createStreetSegmentTable,
	STREET_SEGMENT_COLUMNS,
	type StreetSegmentDatabase,
} from "@mailwoman/resolver-wof-sqlite/labels/street/segment-schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { type PathBuilderLike, relative } from "path-ts"

import { catalogPaths, writeInstallation } from "#data/catalog"

/**
 * A static object store with HEAD, ranged GET, per-object ETags and injected failures.
 */
export class FixtureRegistry implements AsyncDisposable {
	readonly objects = new Map<string, { body: Buffer; etag: string }>()
	/**
	 * Every request, as `METHOD key` with ` bytes=N-` appended for a resumed range.
	 */
	readonly requests: string[] = []
	/**
	 * Object key to the number of bytes the next unranged GET sends before the connection drops.
	 */
	readonly interruptAfter = new Map<string, number>()
	/**
	 * Object keys that answer 404.
	 */
	readonly missing = new Set<string>()
	/**
	 * Object key to the number of bytes the next unranged GET sends before the body stalls,
	 * open, until the client closes the connection.
	 */
	readonly stallAfter = new Map<string, number>()
	/**
	 * The keys whose stalled bytes have been written, in order.
	 */
	readonly stalled: string[] = []
	#server: Server | null = null
	baseURL = ""

	put(key: string, body: Buffer, etag = `"${md5Hex(body)}"`): void {
		this.objects.set(key, { body, etag })
	}

	async start(): Promise<this> {
		this.#server = createServer((request, response) => this.#answer(request, response))

		await new Promise<void>((resolve) => {
			this.#server!.listen(0, "127.0.0.1", resolve)
		})

		this.baseURL = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`

		return this
	}

	async [Symbol.asyncDispose](): Promise<void> {
		this.#server?.closeAllConnections()

		await new Promise<void>((resolve) => {
			if (this.#server) {
				this.#server.close(() => resolve())
			} else {
				resolve()
			}
		})
	}

	#answer(request: IncomingMessage, response: ServerResponse): void {
		const key = decodeURIComponent((request.url ?? "/").slice(1))
		const range = request.headers.range
		const object = this.objects.get(key)

		this.requests.push(`${request.method} ${key}${range && range !== "bytes=0-" ? ` ${range}` : ""}`)

		if (!object || this.missing.has(key)) {
			response.writeHead(404).end()

			return
		}

		const headers = {
			etag: object.etag,
			"last-modified": "Wed, 28 Oct 2026 00:00:00 GMT",
			"accept-ranges": "bytes",
		}

		if (request.method === "HEAD") {
			response.writeHead(200, { ...headers, "content-length": object.body.length }).end()

			return
		}

		const start = Number(/^bytes=(\d+)-$/u.exec(range ?? "")?.[1] ?? 0)

		if (start > 0) {
			response.writeHead(206, {
				...headers,
				"content-length": object.body.length - start,
				"content-range": `bytes ${start}-${object.body.length - 1}/${object.body.length}`,
			})

			response.end(object.body.subarray(start))

			return
		}

		const sentBeforeDrop = this.interruptAfter.get(key)

		response.writeHead(200, { ...headers, "content-length": object.body.length })

		if (sentBeforeDrop != null) {
			this.interruptAfter.delete(key)
			// The delay lets the client read the bytes before the connection drops mid-body.
			response.write(object.body.subarray(0, sentBeforeDrop), () => setTimeout(() => response.destroy(), 100))

			return
		}

		const sentBeforeStall = this.stallAfter.get(key)

		if (sentBeforeStall != null) {
			this.stallAfter.delete(key)
			// The body stays open until the client gives up, as a transfer a customer cancels does.
			response.write(object.body.subarray(0, sentBeforeStall), () => this.stalled.push(key))

			return
		}

		response.end(object.body)
	}
}

/**
 * The street of the District of Columbia's one fixture address point, 1275 Pennsylvania Avenue NW, 20004.
 */
export const FIXTURE_DC_STREET = "Pennsylvania Avenue NW"

/**
 * The fixture point's coordinates.
 */
export const FIXTURE_DC_POINT = { lat: 38.8964, lon: -77.0297 } as const

/**
 * Write a keyed address-point `lookup.db` holding the one District of Columbia fixture point.
 */
export async function writeFixtureAddressPoints(path: PathBuilderLike): Promise<void> {
	const detailPath = `${path.toString()}.detail.db`
	const streetKey = normalizeStreetForKey(FIXTURE_DC_STREET)

	try {
		await buildAddressLayer({
			records: (async function* () {
				yield {
					source: "fixture",
					sourceRecordID: "dc-1275",
					country: "US",
					subdivision: "US-DC",
					number: "1275",
					unit: null,
					streetRaw: FIXTURE_DC_STREET,
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: "20004",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "Washington",
							key: normalizeLocalityForKey("Washington"),
						},
					],
					adminCode: null,
					lat: FIXTURE_DC_POINT.lat,
					lon: FIXTURE_DC_POINT.lon,
					placement: null,
					authority: null,
				}
			})(),
			sources: new Map([["fixture", { license: "CC0-1.0", authority: null }]]),
			manifest: {
				name: "fixture-us-dc",
				version: "r1",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "r1",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-10-29T00:00:00Z",
			},
			lookupPath: path,
			detailPath,
		})
	} finally {
		await removePathIfPresent(detailPath)
	}
}

/**
 * Install one artifact of `bytes` as `role` under `dataRoot`: its file, manifest and installation record.
 *
 * By default a candidate or a POI database is unscoped, and every other role is
 * scoped to the District of Columbia and keyed by US streets.
 * `options` sets another scope, street locale or file format.
 *
 * @returns The selection entry that selects it, and its path.
 */
export async function installFixtureArtifact(
	dataRoot: PathBuilderLike,
	role: ServingRole,
	fileName: string,
	bytes: string | Buffer,
	options: {
		scope?: ArtifactManifest["scope"]
		entryScope?: SelectionEntry["scope"]
		locale?: string
		format?: ArtifactManifest["format"]
		/**
		 * The recipe recorded as having built the artifact, `null` by default.
		 */
		recipe?: string | null
	} = {}
): Promise<{ entry: SelectionEntry; path: string; installationID: LayerInstallationID }> {
	const root = dataRoot.toString()
	const id = artifactIDFromSHA256(sha256Hex(bytes))
	const directory = catalogPaths(root).artifactDirectory(role, id)
	const path = directory(fileName).toString()
	const unscoped = role === ServingRole.Candidate || role === ServingRole.POI
	const keyed = ROLE_REQUIREMENTS[role].normalization === NormalizationRequirement.Required

	const manifest: ArtifactManifest = {
		id,
		role,
		format: options.format ?? ArtifactFormat.SQLite,
		schemaVersion: 1,
		bytes: Buffer.byteLength(bytes),
		// country-branch: the fixture databases hold District of Columbia rows,
		// so the default key fold and scope are US.
		// A fixture that stated its own scope and locale would replace both literals.
		normalization: keyed ? { algorithm: "street-key", version: "1", locale: options.locale ?? "us" } : null,
		scope:
			options.scope ??
			(unscoped ? { countries: [], subdivisions: null } : { countries: ["US"], subdivisions: ["US-DC"] }),
		observedCountries: null,
		coverageEvidence: false,
		sources: [{ publisher: "fixture", release: null, url: null, sha256: null, md5: null }],
		recipe: options.recipe ?? null,
		builderSHA: null,
		license: "CC0-1.0",
		createdAt: "2026-10-29T00:00:00Z",
	}

	await (typeof bytes === "string" ? writeLocalTextFile(bytes, path) : writeLocalBuffer(bytes, path))
	await writeLocalJSONFileAtomically(manifest, directory("manifest.json"))

	const set = artifactSetID([{ artifactID: id, role, schemaVersion: 1 }])
	const origin = { kind: "published" as const, entry: role, release: fileName }

	const installation: LayerInstallation = {
		id: layerInstallationID(set, origin),
		artifactSet: set,
		origin,
		artifacts: [{ artifactID: id, role, path: relative(root, path) }],
		installedAt: "2026-10-29T00:00:00Z",
	}

	await writeInstallation(root, installation)

	const scope =
		options.entryScope ?? (unscoped ? { country: null, subdivision: null } : { country: "US", subdivision: "US-DC" })

	return {
		entry: { role, scope, order: [{ installationID: installation.id, artifactID: id }] },
		path,
		installationID: installation.id,
	}
}

/**
 * Write an interpolation database holding one District of Columbia fixture street segment
 * whose midpoint at house number 1275 equals {@link FIXTURE_DC_POINT}.
 */
export async function writeFixtureInterpolation(path: PathBuilderLike): Promise<void> {
	using db = new DatabaseClient<StreetSegmentDatabase>(path)

	await createStreetSegmentTable(db)

	const key = canonicalizeRouteKey(normalizeStreetForKey(FIXTURE_DC_STREET))

	const geometry = stringifyJSON([
		[FIXTURE_DC_POINT.lon - 0.001, FIXTURE_DC_POINT.lat],
		[FIXTURE_DC_POINT.lon + 0.001, FIXTURE_DC_POINT.lat],
	])

	db.prepare(`INSERT INTO street_segment VALUES (${STREET_SEGMENT_COLUMNS.map(() => "?").join(", ")})`).run(
		key,
		"L",
		1201,
		1349,
		1201,
		1349,
		"odd",
		"20004",
		"11001",
		FIXTURE_DC_STREET,
		geometry,
		"tiger:edges",
		"r1"
	)

	await createStreetSegmentIndexes(db)
}
