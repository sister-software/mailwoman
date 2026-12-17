// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Shared helpers for the `mailwoman-libpostal`, `mailwoman-nominatim` and `mailwoman-photon` CLIs.
 *
 *   They handle command dispatch, classifier and gazetteer setup plus startup output.
 *
 *   This module is in `mailwoman` because it uses the neural classifier and resolver backend.
 *   It is separate from `cli-kit/index.ts`, which loads Ink and React for interactive commands.
 *
 *   The drop-in CLIs need no UI, so they use this module's standalone subpath instead.
 */

import { printOpenAPIDocument } from "@mailwoman/api-kit"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import type { NamedPath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { failScript } from "@mailwoman/core/scripting/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"

import { printLicenseNotice, resolveEngineStamp, type ResolvedEngineStamp } from "#cli/kit/engine-stamp"
import { type FreshnessReport, readFreshness } from "#diagnostics/freshness"
import type { Parser } from "#engine/parser"
import { buildNoGazetteerMessage, existingWOFDatabasePaths, resolveCandidateDBPath } from "#engine/resolver-backend"
import type { LayerContribution } from "#geocode/layers/contributions"
import type { GeocodeSession } from "#geocode/session"
/**
 * The documentation page linked by missing-gazetteer messages.
 */
const GAZETTEER_DOCS_PATH = "/docs/reference/data-and-locales"

/**
 * Print an error and exit with a non-zero status.
 */
function fail(message: string): never {
	return failScript(message)
}

/**
 * Parse OpenAPI flags and validate the requested document flavor.
 */
export function parseOpenAPIFlags(binaryName: string): { flavor?: string; out?: string } {
	const { values } = parseArguments({
		options: {
			flavor: { type: "string", default: "3.1" },
			out: { type: "string" },
		},
		allowPositionals: true,
	})

	if (values.flavor !== "3.1" && values.flavor !== "3.0") {
		console.error(`✗ --flavor must be "3.1" or "3.0" (got "${values.flavor}")`)

		fail(`Usage: ${binaryName} openapi [--flavor 3.1|3.0] [--out <path>]`)
	}

	return values
}

/**
 * Create a command that prints or writes the drop-in's OpenAPI document.
 */
export function openAPICommand<Engine>(
	binaryName: string,
	createApp: (engine: Engine) => Parameters<typeof printOpenAPIDocument>[0],
	docInfo: Parameters<typeof printOpenAPIDocument>[1],
	stubEngine: Engine
): () => Promise<void> {
	return async () => {
		await printOpenAPIDocument(createApp(stubEngine), docInfo, parseOpenAPIFlags(binaryName))
	}
}

/**
 * Builds the parse-only runtime parser for a drop-in server, or exits with a clear error.
 *
 * It runs the shared parse pipeline (normalization, query shape, decode priors, script routing)
 * with no POI intent branch and no host locale inference, requiring zero gazetteer databases.
 */
export async function openDropInParser(): Promise<Parser> {
	try {
		const { createParser } = await import("#engine/parser")

		return await createParser({ locale: "en-US", poiQueryKind: "none", machinePreferences: "none" })
	} catch (error) {
		return fail(`✗ ${error instanceof Error ? error.message : String(error)}`)
	}
}

/**
 * Database paths used by a geocoding drop-in.
 */
export interface GazetteerPaths {
	/**
	 * The candidate gazetteer (worldwide resolution), when one was found.
	 */
	candidateDB: string | null
	/**
	 * The WOF admin FTS databases that exist on disk.
	 */
	wofPaths: string[]
	/**
	 * The first database — the admin DB the reverse geocoder opens.
	 *
	 * `undefined` when there are no databases.
	 */
	adminDBPath: string | undefined
}

/**
 * Find gazetteer databases, or exit with a clear error if they're unavailable.
 */
async function resolveGazetteerOrExit(candidateDBFlag: string | null): Promise<GazetteerPaths> {
	if (candidateDBFlag && !(await pathExists(candidateDBFlag))) {
		fail(`✗ --candidate-db not found: ${candidateDBFlag}`)
	}

	const wofPaths = await existingWOFDatabasePaths()

	// Candidate gazetteer = worldwide resolution (population-first ranking + global coverage +
	// the FTS5-trigram typo fallback). --candidate-db, else $MAILWOMAN_CANDIDATE_DB,
	// else the `<data-root>/db/wof/candidate.db` convention path.
	// Absent → the admin FTS databases.
	const candidateDB = await resolveCandidateDBPath(candidateDBFlag)

	if (!candidateDB && !wofPaths.length) {
		fail(
			buildNoGazetteerMessage({
				dataRoot: dataRootPath(),
				docsPath: GAZETTEER_DOCS_PATH,
				supportsCandidateDBFlag: true,
			})
		)
	}

	return { adminDBPath: wofPaths[0], candidateDB, wofPaths }
}

/**
 * What a geocoding drop-in opens at startup.
 */
export interface DropInGeocoder {
	/**
	 * The gazetteer databases found on disk.
	 *
	 * The server's reverse geocoder and its startup banner read them.
	 */
	gazetteer: GazetteerPaths
	/**
	 * The session the server geocodes through.
	 * It lives as long as the process.
	 */
	session: GeocodeSession
	/**
	 * The data layers the session composes.
	 */
	layers: readonly LayerContribution[]
}

/**
 * Find the gazetteer and build a drop-in's geocode session over `layers`, or exit with a
 * clear error when the gazetteer, the weights or a required layer is unavailable.
 *
 * @param candidateDBFlag The `--candidate-db` value, or `null` to read the conventional path.
 */
export async function openDropInGeocoder(
	candidateDBFlag: string | null,
	layers: readonly LayerContribution[]
): Promise<DropInGeocoder> {
	const gazetteer = await resolveGazetteerOrExit(candidateDBFlag)

	try {
		// The session's modules load here so the `openapi` command and the parse-only drop-in start without them.
		const { createDropInGeocodeSession } = await import("#geocode/session/drop-in")

		const session = await createDropInGeocodeSession(
			layers,
			gazetteer.candidateDB ? { candidateDB: gazetteer.candidateDB } : {}
		)

		return { gazetteer, layers, session }
	} catch (error) {
		return fail(`✗ ${error instanceof Error ? error.message : String(error)}`)
	}
}

/**
 * The largest TCP port number: the port field is 16 bits wide.
 */
const MAX_TCP_PORT = 65_535

/**
 * Read a server's `--port` value: an integer from 0 to 65535.
 *
 * Port 0 asks the system for an unused port, and the listening line then prints the bound port.
 * A value that isn't such an integer ends the process with an error rather than falling back to a default.
 */
export function readListenPort(value: string): number {
	const port = Number(value)

	if (!value.trim() || !Number.isInteger(port) || port < 0 || port > MAX_TCP_PORT) {
		failScript(`--port must be an integer from 0 to ${MAX_TCP_PORT}; received ${stringifyJSON(value)}`)
	}

	return port
}

/**
 * Format the CORS line in the startup banner.
 */
export function corsBannerLine(cors: boolean): string {
	return `  cors: ${cors ? "enabled (Access-Control-Allow-Origin: *)" : "disabled (--no-cors)"}`
}

/**
 * Format the gazetteer and resolver lines in the startup banner.
 */
export function gazetteerBannerLines({ adminDBPath, candidateDB }: GazetteerPaths): string[] {
	return [
		`  wof: ${adminDBPath ?? "(none found — set MAILWOMAN_WOF_DB)"}`,
		candidateDB
			? `  resolver: candidate gazetteer (worldwide) — ${candidateDB}`
			: `  resolver: admin-only (US-optimized) — point --candidate-db / $MAILWOMAN_CANDIDATE_DB at a candidate gazetteer for worldwide`,
	]
}

/**
 * Format one banner line per artifact, naming the terms it records.
 *
 * The operator running the server is the one the publisher's conditions bind.
 * until now the only place those terms appeared was the `/status` response.
 * An artifact whose `layer_manifest` records no expression prints that its obligations
 * are unrecorded, because an omitted line would read as an artifact with none.
 */
export function rightsBannerLines(freshness: FreshnessReport): string[] {
	return freshness.artifacts.map((artifact) => {
		const terms = artifact.license ?? "license unrecorded in layer_manifest"
		const credit = artifact.attribution ? ` — attribution: ${artifact.attribution}` : ""

		return `  ${artifact.name}: ${terms}${credit}`
	})
}

/**
 * Read freshness data for the databases this process uses.
 *
 * Call at startup so the report describes the files opened by the server, even if paths change later.
 */
export async function gazetteerFreshness({
	adminDBPath,
	candidateDB,
	wofPaths,
}: GazetteerPaths): Promise<FreshnessReport> {
	const artifacts: NamedPath[] = []

	if (candidateDB) {
		artifacts.push({ name: "gazetteer", path: candidateDB })
	} else {
		for (const [index, path] of wofPaths.entries()) {
			artifacts.push({ name: `gazetteer-database-${index}`, path })
		}
	}

	if (adminDBPath && !artifacts.some((artifact) => artifact.path === adminDBPath)) {
		artifacts.push({ name: "reverse-admin", path: adminDBPath })
	}

	return readFreshness(artifacts)
}

/**
 * Configuration for a drop-in CLI.
 */
export interface DropInCLI {
	/**
	 * The binary name, for the usage message (e.g. `mailwoman-photon`).
	 */
	binaryName: string
	/**
	 * Usage lines for the subcommands, without the leading `Usage:` header.
	 */
	usage: string[]
	/**
	 * Boot the listener and resolve once it is bound.
	 *
	 * The engine stamp is the process's, resolved here so every drop-in includes it the
	 * same way and the license notice prints after the listening banner.
	 */
	serve: (engineStamp: ResolvedEngineStamp) => Promise<void>
	openapi: () => void | Promise<void>
}

/**
 * Run the requested command, or print usage if none was given.
 */
export async function runDropInCLI({ binaryName, openapi, serve, usage }: DropInCLI): Promise<void> {
	const command = parseArguments({
		// The subcommand is the first positional.
		// The subcommand's own spec parses the rest.
		strict: false,
		allowPositionals: true,
	}).positionals[0]

	switch (command) {
		case "serve": {
			const engineStamp = await resolveEngineStamp()

			await serve(engineStamp)

			printLicenseNotice(engineStamp)

			break
		}
		case "openapi":
			await openapi()
			break
		default:
			console.error([`Usage: ${binaryName} <command>`, ...usage].join("\n"))
			process.exit(command ? 1 : 0)
	}
}
