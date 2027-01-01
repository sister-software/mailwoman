// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for the `mailwoman geocode` command: unconditional argument-validation tests plus
 *   DB-conditional integration tests that run only when live database files are present.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { addressPointDatabasePath, interpolationDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { describe, expect, test, vi } from "vitest"

import { conventionCandidateDBPath } from "#engine/resolver-backend"
import { $public } from "#env"
import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

const CLI_PATH = await mailwomanCLIPath()

const candidatePath = $public.MAILWOMAN_CANDIDATE_DB ?? conventionCandidateDBPath()

const TX_ADDRESS_POINTS_DB = addressPointDatabasePath("address-points-us-tx.db")
const TX_INTERPOLATION_DB = interpolationDatabasePath("interpolation-us-tx.db")

/**
 * Wall-clock budget for a CLI spawn, set to absorb the eight concurrent spawns
 * vitest can run rather than a single-spawn cost.
 */
const CLI_SPAWN_TIMEOUT_MS = 45_000

/**
 * Per-test budget must exceed {@link CLI_SPAWN_TIMEOUT_MS} plus time queued on the spawn lock.
 */
const CLI_TEST_TIMEOUT_MS = 120_000

/**
 * Vitest's per-test budget for this whole file, set at file scope because every test
 * spawns the compiled CLI and queues behind {@link withCLISpawnLockAsync}.
 */
vi.setConfig({ testTimeout: CLI_TEST_TIMEOUT_MS })

const hasCandidateDB = await pathExists(candidatePath)
const hasCLICompiled = await pathExists(CLI_PATH)
const hasTxAddressPoints = await pathExists(TX_ADDRESS_POINTS_DB)
const hasTxInterpolation = await pathExists(TX_INTERPOLATION_DB)

describe("geocode argument validation", () => {
	test("a bare `mailwoman geocode` prints the command's help and still exits 1", async () => {
		if (!hasCLICompiled) {
			console.warn("Skipping: CLI not compiled at", CLI_PATH)

			return
		}

		let threw = false
		let output = ""
		let status: number | null = null

		try {
			await withCLISpawnLockAsync(() =>
				runFile(process.execPath, [CLI_PATH, "geocode"], {
					encoding: "utf8",
					// Set a bogus WOF path so the command fails on arg validation rather than on missing DB.
					env: childEnv({ MAILWOMAN_WOF_DB: "/nonexistent/wof.db" }),
					timeout: CLI_SPAWN_TIMEOUT_MS,
				})
			)
		} catch (error: unknown) {
			threw = true
			const execErr = error as { stdout?: string; stderr?: string; code?: number }
			output = (execErr.stdout ?? "") + (execErr.stderr ?? "")
			// The promisified spawn stores the exit code in `.code`.
			status = execErr.code ?? null
		}

		expect(threw).toBe(true)
		expect(status).toBe(1)
		expect(output).toMatch(/Usage:.*geocode/u)
		expect(output).toMatch(/--format/)
		expect(output).not.toMatch(/missing required argument/)
	})

	test("two output shorthands at once is a usage error, not a silent pick", async () => {
		if (!hasCLICompiled) {
			console.warn("Skipping: CLI not compiled at", CLI_PATH)

			return
		}

		let output = ""

		try {
			await withCLISpawnLockAsync(() =>
				runFile(process.execPath, [CLI_PATH, "geocode", "350 5th Ave, New York, NY", "--json", "--jsonld"], {
					encoding: "utf8",
					env: childEnv({ MAILWOMAN_WOF_DB: "/nonexistent/wof.db" }),
					timeout: CLI_SPAWN_TIMEOUT_MS,
				})
			)
		} catch (error: unknown) {
			const execErr = error as { stdout?: string; stderr?: string }
			output = (execErr.stdout ?? "") + (execErr.stderr ?? "")
		}

		// Rejected before any database or weights work, so this test needs neither.
		expect(output).toMatch(/Pick one output format/)
	})

	test("empty address string exits 1", async () => {
		if (!hasCLICompiled) {
			console.warn("Skipping: CLI not compiled at", CLI_PATH)

			return
		}

		await expect(
			withCLISpawnLockAsync(() =>
				runFile(process.execPath, [CLI_PATH, "geocode", "   "], {
					encoding: "utf8",
					env: childEnv({ MAILWOMAN_WOF_DB: "/nonexistent/wof.db" }),
					timeout: CLI_SPAWN_TIMEOUT_MS,
				})
			)
		).rejects.toThrow(/Command failed/)
	})

	test("missing candidate DB exits 1 with a descriptive error (empty data root)", async () => {
		if (!hasCLICompiled) {
			console.warn("Skipping: CLI not compiled at", CLI_PATH)

			return
		}

		let threw = false
		let output = ""
		await using emptyDataRootDirectory = await temporaryDirectory("mw-empty-")
		const emptyDataRoot = emptyDataRootDirectory.path.toString()

		try {
			await withCLISpawnLockAsync(() =>
				runFile(process.execPath, [CLI_PATH, "geocode", "123 Main St, Anytown, TX 78000"], {
					encoding: "utf8",
					// Unset the env var and point the data root at an empty dir so the error interface is reached.
					env: childEnv({ MAILWOMAN_CANDIDATE_DB: null, MAILWOMAN_WOF_DB: null, MAILWOMAN_DATA_ROOT: emptyDataRoot }),
					timeout: CLI_SPAWN_TIMEOUT_MS,
				})
			)
		} catch (error: unknown) {
			threw = true
			const execErr = error as { stderr?: string; stdout?: string }
			// Accept either diagnostic stream because interactive commands may render through Ink.
			output = (execErr.stdout ?? "") + (execErr.stderr ?? "")
		}

		expect(threw).toBe(true)
		expect(output).toMatch(/MAILWOMAN_CANDIDATE_DB|candidate-db|candidate\.db/i)
	})
})

const hasTxDatabases = hasTxAddressPoints && hasTxInterpolation

describe.skipIf(!hasCLICompiled || !hasCandidateDB || !hasTxDatabases)(
	`geocode integration — ${candidatePath} + TX databases`,
	() => {
		const TX_ADDRESS = "2929 Flower Hill Drive, Round Rock, TX 78664"

		const txOutputs = new Map<string, Promise<string>>()

		/**
		 * The CLI's stdout for the Round Rock address with the TX databases and the given flags.
		 *
		 * One spawn serves every test that asks for the same flags, because a spawn
		 * loads the model and opens three databases, and the shorthand-equivalence test
		 * compares outputs the format tests already produced.
		 */
		function geocodeTX(...flags: string[]): Promise<string> {
			const key = flags.join(" ")
			let output = txOutputs.get(key)

			if (!output) {
				output = withCLISpawnLockAsync(() =>
					runFile(
						process.execPath,
						[
							CLI_PATH,
							"geocode",
							TX_ADDRESS,
							`--candidate-db=${candidatePath}`,
							`--address-points-db=${TX_ADDRESS_POINTS_DB}`,
							`--interpolation-db=${TX_INTERPOLATION_DB}`,
							...flags,
						],
						{ encoding: "utf8", timeout: 60_000 }
					)
				).then(({ stdout }) => stdout)

				txOutputs.set(key, output)
			}

			return output
		}

		test("street-level geocode returns address_point or interpolated tier near Round Rock, TX", async () => {
			const { stdout } = await withCLISpawnLockAsync(() =>
				runFile(
					process.execPath,
					[
						CLI_PATH,
						"geocode",
						TX_ADDRESS,
						`--candidate-db=${candidatePath}`,
						`--address-points-db=${TX_ADDRESS_POINTS_DB}`,
						`--interpolation-db=${TX_INTERPOLATION_DB}`,
					],
					{ encoding: "utf8", timeout: 60_000 }
				)
			)

			const result = parseJSONStrict<{
				lat: number | null
				lon: number | null
				resolution_tier: string
				uncertainty_m: number | null
				locality: string | null
				region: string | null
			}>(stdout)

			expect(result.lat).not.toBeNull()
			expect(result.lon).not.toBeNull()

			expect(result.lat!).toBeGreaterThan(29.5)
			expect(result.lat!).toBeLessThan(31.5)
			expect(result.lon!).toBeGreaterThan(-98.5)
			expect(result.lon!).toBeLessThan(-96.5)

			expect(["address_point", "interpolated"]).toContain(result.resolution_tier)

			expect(result.uncertainty_m).not.toBeNull()

			expect(result.region).toBeTruthy()
		}, 60_000)

		test("--format=text produces readable output with coordinate line", async () => {
			const stdout = await geocodeTX("--format=text")

			expect(stdout).toMatch(/resolution_tier/)
			expect(stdout).toMatch(/coordinate/)
		}, 60_000)

		test("--format=json stdout is machine-parseable even with >80-col lines (Ink wrap regression)", async () => {
			const { stdout } = await withCLISpawnLockAsync(() =>
				runFile(process.execPath, [CLI_PATH, "geocode", "Toledo Ohio", `--candidate-db=${candidatePath}`], {
					encoding: "utf8",
					timeout: 60_000,
				})
			)

			const result = parseJSONStrict<{ lat: number | null; lon: number | null }>(stdout)

			expect(result.lat).not.toBeNull()
			expect(result.lon).not.toBeNull()
			expect(result.lat!).toBeGreaterThan(41)
			expect(result.lat!).toBeLessThan(42)
		}, 60_000)

		test("--format=jsonld emits a valid schema.org Place JSON-LD object (#1052)", async () => {
			const stdout = await geocodeTX("--format=jsonld")

			const place = parseJSONStrict<{
				"@context": string
				"@type": string
				geo?: { "@type": string; latitude: number; longitude: number }
				address?: { "@type": string; streetAddress?: string; addressRegion?: string; addressCountry?: string }
			}>(stdout)

			expect(place["@context"]).toBe("https://schema.org")
			expect(place["@type"]).toBe("Place")
			expect(place.geo?.["@type"]).toBe("GeoCoordinates")
			expect(place.geo?.latitude).toBeGreaterThan(29.5)
			expect(place.geo?.latitude).toBeLessThan(31.5)
			expect(place.address?.["@type"]).toBe("PostalAddress")
			expect(place.address?.streetAddress).toMatch(/Flower Hill/i)
			expect(place.address?.addressCountry).toBe("US")
			// Lossy by design: no resolution tier / uncertainty / candidates leak into the JSON-LD.
			expect(stdout).not.toMatch(/resolution_tier|uncertainty_m|candidates/)
		}, 60_000)

		test("--jsonld and --text are byte-identical shorthands for the --format values (#1577)", async () => {
			await expect(geocodeTX("--jsonld")).resolves.toBe(await geocodeTX("--format=jsonld"))
			await expect(geocodeTX("--text")).resolves.toBe(await geocodeTX("--format=text"))
		}, 240_000)

		test("--format=geojson and --format=geojsonseq emit matching RFC 7946 / RFC 8142 Point features", async () => {
			const [geojsonStdout, seqStdout] = await Promise.all([
				geocodeTX("--format=geojson"),
				geocodeTX("--format=geojsonseq"),
			])

			expect(seqStdout.startsWith("\u001E")).toBe(true)
			expect(seqStdout.endsWith("\n")).toBe(true)
			expect(seqStdout.slice(1, -1)).not.toContain("\n")

			const geojsonFeature = parseJSONStrict<{
				type: string
				geometry: { type: string; coordinates: [number, number] }
				properties: { input: string; resolution_tier: string; region: string | null }
			}>(geojsonStdout)

			const seqFeature = parseJSONStrict<typeof geojsonFeature>(seqStdout.slice(1, -1))

			expect(seqFeature).toEqual(geojsonFeature)
			expect(geojsonFeature.type).toBe("Feature")
			expect(geojsonFeature.geometry.type).toBe("Point")
			expect(geojsonFeature.geometry.coordinates[0]).toBeGreaterThan(-98.5)
			expect(geojsonFeature.geometry.coordinates[0]).toBeLessThan(-96.5)
			expect(geojsonFeature.geometry.coordinates[1]).toBeGreaterThan(29.5)
			expect(geojsonFeature.geometry.coordinates[1]).toBeLessThan(31.5)
			expect(geojsonFeature.properties.input).toBe(TX_ADDRESS)
			expect(["address_point", "interpolated"]).toContain(geojsonFeature.properties.resolution_tier)
			expect(geojsonFeature.properties.region).toBeTruthy()
		}, 120_000)
	}
)

describe.skipIf(!hasCLICompiled || !hasCandidateDB)(`geocode admin-only degradation — ${candidatePath}`, () => {
	test("geocodes to admin centroid when no databases provided", async () => {
		const { stdout } = await withCLISpawnLockAsync(() =>
			runFile(process.execPath, [CLI_PATH, "geocode", "Round Rock, TX", `--candidate-db=${candidatePath}`], {
				encoding: "utf8",
				timeout: 60_000,
			})
		)

		const result = parseJSONStrict<{
			lat: number | null
			lon: number | null
			resolution_tier: string
			locality: string | null
			region: string | null
		}>(stdout)

		expect(result.lat).not.toBeNull()
		expect(result.lon).not.toBeNull()
		expect(result.resolution_tier).toBe("admin")
	}, 60_000)
})
