// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Native `mw geocode`: no React or Ink on the ordinary data path.
 */

import { POSTAL_STANDARDS } from "@mailwoman/codex/address/standardize"
import { GeocodeProfile, type GeocodeResult } from "@mailwoman/core/geocode"
import type { MaskProfile, MaskProfileSnapshot, PipelineTiming } from "@mailwoman/core/pipeline"
import { ADDRESS_POSITION_PREFERENCES } from "@mailwoman/core/resolver"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"
import type { EngineCoverage } from "@mailwoman/sdk/wire/geocode"

import { resolveEngineStamp } from "#cli/kit/engine-stamp"
import { formatGeocodeGeoJSON, formatGeocodeGeoJSONSeq, writeGeocodeStream } from "#cli/native/commands/geocode/geojson"
import {
	GEOCODE_OUTPUT_FORMATS,
	type GeocodeCommandOptions,
	type GeocodeOutputFormat,
	resolveGeocodeCommandOptions,
} from "#cli/native/commands/geocode/options"
import {
	CLIUsageError,
	type CommandSpec,
	isLocaleTag,
	renderCommandHelp,
	renderInkCommand,
	runNativeCommand,
} from "#cli/native/spec"
import { ceilingCandidate, coverageSentence, installedBundleNames, precisionCeiling } from "#data/catalog/ceiling"
import { GEOCODE_SESSION_DEFAULTS as defaults } from "#geocode/options"

const debugSizePattern = /^\d+x\d+$/u

/**
 * Native geocode CLI interface.
 * Detailed help and parsing are both derived from this value.
 *
 * A flag that states a session option takes its `default` from the session's option schema.
 */
export const spec = {
	name: "geocode",
	description:
		"Turn an address into a coordinate: parse it, then resolve the parts against the gazetteer and the rooftop/interpolation databases.",
	positionals: [
		{ name: "address", description: "A formatted postal address to geocode. Omit when using --stdin.", multiple: true },
	],
	options: {
		config: {
			type: "string",
			hint: "path",
			description:
				"Config file whose geocode key states session options. Without it, the mailwoman.config.* file in the working directory is read. A typed flag wins over the file.",
		},
		locale: {
			type: "string",
			default: defaults.locale,
			hint: "locale",
			description: "Locale tag matching a weights package, such as en-US or fr-FR.",
			validate: isLocaleTag,
			validationMessage: "--locale expects a BCP-47 tag like en-US or fr-FR.",
		},
		bias: {
			type: "string",
			hint: "points",
			description: "Soft proximity-bias points: lat,lon[:weight];lat,lon.",
		},
		"default-country": {
			type: "string",
			hint: "country",
			description: "ISO-3166 resolver country scope. Pass none to disable it.",
		},
		"country-scope": {
			type: "string",
			default: defaults.countryScope,
			choices: ["auto", "locale", "none"],
			description:
				"Scope the resolver to the locale's country: auto yields to evidence of another country in the address, locale always scopes, none never does.",
		},
		"resolve-db": { type: "string", hint: "path", description: "WOF admin SQLite distribution." },
		"candidate-db": { type: "string", hint: "path", description: "Demo-parity byte-range candidate database." },
		"data-root": {
			type: "string",
			hint: "path",
			description: "Root containing the address-point, interpolation, WOF, POI, and other data databases.",
		},
		"address-points-db": {
			type: "string",
			hint: "path",
			description: "Explicit address-point SQLite database, bypassing region selection.",
		},
		"interpolation-db": {
			type: "string",
			hint: "path",
			description: "Explicit interpolation SQLite database, bypassing region selection.",
		},
		"interp-calibration": {
			type: "number",
			hint: "multiplier",
			description: "Force one interpolation uncertainty calibration multiplier.",
		},
		"gazetteer-prior": {
			type: "boolean",
			default: defaults.gazetteerPrior,
			description: "Feed the gazetteer FST prior to the parse; --no-gazetteer-prior disables it.",
		},
		"place-country": {
			type: "boolean",
			default: defaults.placeCountry,
			description: "Use the coarse-placer country prior; --no-place-country disables it.",
		},
		"fork-entity": {
			type: "boolean",
			default: defaults.forkEntity,
			description: "Probe POI data for exact entities when a fork parse doesn't resolve.",
		},
		"county-designator-fallback": {
			type: "boolean",
			default: defaults.countyDesignatorFallback,
			description:
				"Resolve a locality span written with its country's county designator (Harris County, TX) as the region's county when no locality of that name is there.",
		},
		"former-divisions": {
			type: "boolean",
			default: defaults.formerDivisions,
			description:
				"Accept a county or region that's a former division linked to the resolved locality (Avon in 34 Coldharbour Rd, Redland, Avon, Bristol BS6 7NA), without letting it scope the result.",
		},
		"scope-country-retrieval": {
			type: "boolean",
			default: defaults.scopeCountryRetrieval,
			description:
				"Retrieve a soft country scope's own rows and promote them after the importance rerank. A hard scope also reports the same-name places it excluded.",
		},
		"extent-admin-winner": {
			type: "boolean",
			default: defaults.extentAdminWinner,
			description:
				"Pick the smallest-extent coherent street, postcode, or locality candidate contained inside a coarser resolved bounding box when rooftop and interpolation miss.",
		},
		"pair-prior-word-pieces": {
			type: "boolean",
			default: defaults.pairPriorWordPieces,
			description: "Leave the comma after a place-pair child unbiased, biasing only the pieces with letters or digits.",
		},
		"pair-prior-child-postcode-strip": {
			type: "boolean",
			default: defaults.pairPriorChildPostcodeStrip,
			description: "Keep a place-pair child's bias off the postcode in its own segment (Sutton Coldfield B72 1PU).",
		},
		parent: {
			type: "number",
			hint: "wof id",
			description: "A parent place that scopes every lookup, such as a borough, city, region or country WOF id.",
			validate: (value) => Number.isInteger(value) && value > 0,
			validationMessage: "--parent expects a positive integer WOF id.",
		},
		"parent-scope": {
			type: "string",
			default: "hard",
			choices: ["hard", "soft"],
			description:
				"How --parent acts. Hard keeps only places its lineage agrees with, and soft ranks the places inside it first.",
		},
		"outcome-hint": {
			type: "string",
			hint: "kind",
			description:
				"The kind of place the answer should be, such as natural.mountain or venue. It orders the candidates and removes none.",
		},
		"outcome-filter": {
			type: "string",
			hint: "kinds",
			description:
				"Comma-separated kinds of place the answer may be, such as natural,place. A place outside every kind is never returned.",
		},
		"outcome-head-ordering": {
			type: "boolean",
			default: defaults.outcomeHeadOrdering,
			description:
				"Order a bare name's candidates by the model's outcome head when no --outcome-hint is set. Off by default until a release verdict, and it needs a model with an outcome head.",
		},
		"venue-whole-name-with-street-generic": {
			type: "boolean",
			default: defaults.venueWholeNameWithStreetGeneric,
			description:
				"Let the whole-input POI probe answer a query with a street-type word when one physical POI entity holds the entire normalized input as its name key.",
		},
		"source-order": {
			type: "string",
			default: defaults.sourceOrder,
			choices: ["registers-first", "osm-first", "osm-first-strict"],
			description:
				"Retrieval source order across resolver tiers. registers-first keeps permissive registers ahead of OpenStreetMap, osm-first probes both with designated register precedence and corroboration, and osm-first-strict lets OpenStreetMap answer whenever it holds the key.",
		},
		"corroborate-sources": {
			type: "boolean",
			default: defaults.corroborateSources,
			description:
				"Probe OpenStreetMap alongside permissive registers under registers-first and attach cross-source corroboration evidence to address-point results.",
		},
		"allow-osm-standardization": {
			type: "boolean",
			default: defaults.allowOSMStandardization,
			description:
				"Allow OpenStreetMap-assisted field standardization. Defaults to false and is refused under MAILWOMAN_DATA_POLICY=no-share-alike and strict.",
		},
		"shape-exposure": {
			type: "boolean",
			default: defaults.shapeExposure,
			description:
				"Attach diagnostics.shape_exposure to each GeocodeResult and load a co-located shape-exposure-index.json beside the model when present.",
		},
		"shape-exposure-index": {
			type: "string",
			hint: "path",
			description:
				"Path to a model-bound shape-exposure-index.json artifact. This flag also enables diagnostics.shape_exposure.",
		},
		"resolver-cache": {
			type: "boolean",
			default: defaults.resolverCache,
			description:
				"Memoize repeated administrative gazetteer lookups in a bounded in-process LRU cache with second-occurrence admission.",
		},
		"position-preference": {
			type: "string",
			choices: [...ADDRESS_POSITION_PREFERENCES],
			description:
				"Preferred address-point placement class when multiple candidates share one key: entrance, rooftop, parcel, or access.",
		},
		"include-positions": {
			type: "boolean",
			default: defaults.includePositions,
			description: "Attach ranked address-point positions candidates onto each GeocodeResult.",
		},
		"include-standardized": {
			type: "boolean",
			default: defaults.includeStandardized,
			description:
				"Attach the additive standardized projection with canonical register fields, postal formatting, provenance, and field corrections onto each GeocodeResult.",
		},
		"postal-standard": {
			type: "string",
			choices: [...POSTAL_STANDARDS],
			description:
				"Postal standardization profile used with --include-standardized: national, usps-pub28, afnor-nf-z-10-011, din-5008, or upu-s42.",
		},
		profile: {
			type: "string",
			choices: [GeocodeProfile.Functional, GeocodeProfile.Legal],
			description:
				"Response profile: functional (default) resolves grid references, and legal withholds coordinates for bare spatial grid references.",
		},
		"place-country-threshold": {
			type: "number",
			default: defaults.placeCountryThreshold,
			hint: "probability",
			description: "Coarse-placer abstention threshold.",
			validate: (value) => value >= 0 && value <= 1,
			validationMessage: "--place-country-threshold must be between 0 and 1.",
		},
		format: {
			type: "string",
			default: "json",
			choices: GEOCODE_OUTPUT_FORMATS,
			description:
				"Output format: json, text, jsonld, geojson (RFC 7946 Feature), or geojsonseq (RFC 8142 GeoJSON Text Sequences, Tippecanoe-compatible). Unresolved inputs without coordinates are omitted in geojson and geojsonseq.",
		},
		json: { type: "boolean", default: false, description: "Shorthand for --format json." },
		text: { type: "boolean", default: false, description: "Shorthand for --format text." },
		jsonld: { type: "boolean", default: false, description: "Shorthand for --format jsonld." },
		debug: { type: "boolean", default: false, description: "Open the interactive parse/resolution/map view." },
		"debug-size": {
			type: "string",
			default: "120x36",
			hint: "COLSxROWS",
			description: "Frame size for non-TTY debug rendering.",
			validate: (value) => debugSizePattern.test(value),
			validationMessage: "--debug-size expects COLSxROWS, for example 120x36.",
		},
		"debug-markers": {
			type: "boolean",
			default: true,
			description:
				"Show explicit unit boundary markers in --debug token output; --no-debug-markers renders plain spaces.",
		},
		stdin: {
			type: "boolean",
			default: false,
			description:
				"Read one address per line and stream one record per line (json, jsonld, geojson, or RFC 8142 geojsonseq) using one warm session.",
		},
		workers: {
			type: "number",
			default: 1,
			hint: "count",
			description:
				"With --stdin, the number of worker threads that geocode the lines, each with its own sessions. Results print in input order.",
			validate: (value) => Number.isInteger(value) && value >= 1,
			validationMessage: "--workers expects a positive integer.",
		},
		timing: {
			type: "boolean",
			default: false,
			description: "Write startup, initialization, and per-address phase timings to stderr.",
		},
		"mask-profile": {
			type: "string",
			hint: "path",
			description: "Write the run's runtime mask profile snapshot to this JSON file on completion.",
		},
		tiles: { type: "string", hint: "path", description: "PMTiles archive for the debug map pane." },
	},
} as const satisfies CommandSpec

type Format = GeocodeOutputFormat

type GeocodeOptions = GeocodeCommandOptions

function resolveFormat(options: Pick<GeocodeOptions, "format" | "json" | "text" | "jsonld">): Format {
	const shorthands = (["json", "text", "jsonld"] as const).filter((name) => options[name])

	if (shorthands.length > 1) {
		throw new CLIUsageError(`Pick one output format: ${shorthands.map((name) => `--${name}`).join(" and ")}.`)
	}

	return shorthands[0] ?? options.format
}

function reportTiming(group: string, timing: PipelineTiming): void {
	for (const [phase, milliseconds] of Object.entries(timing)) {
		console.error(`[timing] ${group}.${phase.padEnd(20)} ${milliseconds.toFixed(2)} ms`)
	}
}

function formatText(result: GeocodeResult): string {
	const lines = [
		`input:            ${result.input}`,
		`resolution_tier:  ${result.resolution_tier}`,
		result.lat != null && result.lon != null
			? `coordinate:       ${result.lat.toFixed(6)}, ${result.lon.toFixed(6)}`
			: "coordinate:       (unresolved)",
	]

	if (result.uncertainty_m != null) {
		lines.push(`uncertainty_m:    ${result.uncertainty_m}`)
	}

	if (result.locality) {
		lines.push(`locality:         ${result.locality}`)
	}

	if (result.region) {
		lines.push(`region:           ${result.region}`)
	}

	if (result.postcode) {
		lines.push(`postcode:         ${result.postcode}`)
	}

	if (result.standardized) {
		lines.push(`standardized_action: ${result.standardized.action}`)
		lines.push(`standardized:        ${result.standardized.single_line}`)
	}

	if (result.hierarchy.length) {
		lines.push("hierarchy:")

		for (const hierarchy of result.hierarchy) {
			const coordinate = hierarchy.lat != null ? ` (${hierarchy.lat.toFixed(4)}, ${hierarchy.lon!.toFixed(4)})` : ""
			const id = hierarchy.placeID ? ` [${hierarchy.placeID}]` : ""

			lines.push(`  ${hierarchy.tag.padEnd(20)} ${hierarchy.value}${id}${coordinate}`)
		}
	}

	return lines.join("\n")
}

/**
 * The ceiling this result met, read against the data root's installed bundles.
 *
 * A data root that cannot be read counts as one with no bundle installed,
 * so the statement still appears and the result is still printed.
 */
let installedBundlesOnce: Promise<ReadonlySet<string>> | null = null

async function resultCoverage(result: GeocodeResult): Promise<EngineCoverage | null> {
	// The disk is read only when a tiered bundle covers this result's country, and once per process after that.
	if (!ceilingCandidate(result)) return null

	installedBundlesOnce ??= installedBundleNames(dataRootPath()).catch((): ReadonlySet<string> => new Set())

	return precisionCeiling(result, await installedBundlesOnce)
}

async function formatResult(result: GeocodeResult, format: Format, compact: boolean): Promise<string | null> {
	if (format === "geojsonseq") {
		return formatGeocodeGeoJSONSeq(result)
	}

	if (format === "geojson") {
		return formatGeocodeGeoJSON(result, compact)
	}

	// The JSON-LD projection has no engine block, so it reads no coverage.
	const coverage = format === "jsonld" ? null : await resultCoverage(result)

	if (format === "text") {
		const rendered = coverage ? `${formatText(result)}\n${coverageSentence(coverage)}` : formatText(result)

		return `${rendered}\n`
	}

	if (format === "jsonld") {
		const [{ composeStreetAddress, toSchemaOrg }, { formatAddress }] = await Promise.all([
			import("@mailwoman/annotations"),
			import("@mailwoman/codex/address/format"),
		])

		const streetAddress = result.countryCode
			? formatAddress(
					{
						...(result.house_number ? { house_number: result.house_number } : {}),
						...(result.street ? { street: result.street } : {}),
					},
					result.countryCode,
					{ separator: " " }
				)
			: composeStreetAddress({
					houseNumber: result.house_number ?? undefined,
					street: result.street ?? undefined,
				})

		const value = toSchemaOrg({
			lat: result.lat,
			lon: result.lon,
			streetAddress: streetAddress || undefined,
			locality: result.locality ?? undefined,
			region: result.region ?? undefined,
			postalCode: result.postcode ?? undefined,
			countryCode: result.countryCode ?? undefined,
		})

		return `${compact ? stringifyJSON(value) : prettyJSON(value, false, 2)}\n`
	}

	const { stamp } = await resolveEngineStamp()
	const engine = coverage ? { ...stamp, coverage } : stamp

	return `${compact ? stringifyJSON({ ...result, engine }) : prettyJSON({ ...result, engine }, false, 2)}\n`
}

async function createOptionalMaskProfile(outputPath: string | undefined): Promise<MaskProfile | undefined> {
	if (!outputPath) return undefined

	const { MaskProfile: Profile } = await import("@mailwoman/core/pipeline")

	return new Profile()
}

async function writeMaskProfileSnapshot(outputPath: string, snapshot: MaskProfileSnapshot): Promise<void> {
	const { writeLocalJSONFile } = await import("@mailwoman/platform-node/fs/writers")

	await writeLocalJSONFile(snapshot, outputPath)
}

async function openSession(options: GeocodeOptions, profile?: MaskProfile) {
	const importStartedAt = performance.now()
	const { createGeocodeSession } = await import("#geocode/session")
	const importedAt = performance.now()
	const showProgress = process.stderr.isTTY === true && !options.timing

	const session = await createGeocodeSession({
		...options,
		...(profile ? { profile } : {}),
		...(showProgress ? { onProgress: (message: string) => console.error(`[geocode] ${message}`) } : {}),
	})

	if (options.timing) {
		const cliStartedAt = globalThis.__mailwomanCLIStartedAt

		if (cliStartedAt != null) {
			console.error(`[timing] startup.command_and_router   ${(importStartedAt - cliStartedAt).toFixed(2)} ms`)
		}

		console.error(`[timing] startup.session_import       ${(importedAt - importStartedAt).toFixed(2)} ms`)

		reportTiming("init", session.initTiming)
	}

	return session
}

async function runOne(input: string, options: GeocodeOptions): Promise<void> {
	const format = resolveFormat(options)
	const profile = await createOptionalMaskProfile(options.maskProfile)

	await using session = await openSession(options, profile)

	const geocoded = await session.geocode(input, options.request)

	if (options.timing) {
		reportTiming("geocode", geocoded.timing)
	}

	const formatted = await formatResult(geocoded.result, format, false)

	if (formatted != null) {
		process.stdout.write(formatted)
	}

	if (options.maskProfile && profile) {
		await writeMaskProfileSnapshot(options.maskProfile, profile.snapshot())
	}
}

async function runStdin(options: GeocodeOptions): Promise<void> {
	const format = resolveFormat(options)

	if (format === "text") {
		throw new CLIUsageError("--stdin emits one record per line; use json, jsonld, geojson, or geojsonseq, not --text.")
	}

	if (options.workers > 1) {
		if (options.timing) throw new CLIUsageError("--timing reports one session's phases; use it without --workers.")

		// The worker stream sends each line as a bare input, so it would drop per-request fields.
		if (options.request.outcomeHint || options.request.outcomeFilter || options.request.profile) {
			throw new CLIUsageError(
				"--outcome-hint, --outcome-filter, and --profile apply to a single session; use them without --workers."
			)
		}

		await runStdinWorkers(options, format)

		return
	}

	const profile = await createOptionalMaskProfile(options.maskProfile)

	await using session = await openSession(options, profile)

	let index = 0

	async function* geocodedResults(): AsyncGenerator<GeocodeResult> {
		for await (const input of stdinAddresses()) {
			const geocoded = await session.geocode(input, options.request)

			index++

			if (options.timing) {
				reportTiming(`geocode[${index}]`, geocoded.timing)
			}

			yield geocoded.result
		}
	}

	await writeGeocodeStream(geocodedResults(), (result) => formatResult(result, format, true), process.stdout)

	if (options.maskProfile && profile) {
		await writeMaskProfileSnapshot(options.maskProfile, profile.snapshot())
	}
}

/**
 * The non-empty lines of standard input, trimmed.
 */
async function* stdinAddresses(): AsyncGenerator<string> {
	const { TextSpliterator } = await import("spliterator")

	for await (const line of TextSpliterator.fromAsync(process.stdin)) {
		const input = line.trim()

		if (input) {
			yield input
		}
	}
}

/**
 * Geocodes standard input on `options.workers` worker threads and prints each result in input order.
 *
 * The pool yields results as they complete, so a result waits until every earlier line's result has printed.
 * Each worker builds the sessions the batch path builds from the session options a config file can state.
 */
async function runStdinWorkers(options: GeocodeOptions, format: Format): Promise<void> {
	const [{ geocodeInputs }, { GeocodeFileOptionsSchema }] = await Promise.all([
		import("#geocode/batch/stream"),
		import("#geocode/options"),
	])

	const fileKeys = new Set(Object.keys(GeocodeFileOptionsSchema.shape))

	const session = Object.fromEntries(
		Object.entries(options).filter(([key, value]) => fileKeys.has(key) && key !== "parentPlace" && value != null)
	)

	if (options.parentPlace) {
		session["parentPlace"] = { id: options.parentPlace.id, strength: options.parentPlace.strength }
	}

	async function* numbered() {
		let index = 0

		for await (const input of stdinAddresses()) {
			yield { id: String(index++), input }
		}
	}

	let mergedSnapshot: MaskProfileSnapshot | null = null

	async function* orderedResults(): AsyncGenerator<GeocodeResult> {
		const waiting = new Map<number, GeocodeResult>()
		let next = 0

		for await (const { id, result } of geocodeInputs(
			numbered(),
			{ dataRoot: options.dataRoot.toString(), session, localeSource: options.localeSource },
			{
				concurrency: options.workers,
				...(options.maskProfile
					? {
							profile: {
								onSnapshot: (snapshot) => {
									mergedSnapshot = snapshot
								},
							},
						}
					: {}),
			}
		)) {
			waiting.set(Number(id), result)

			for (let ready = waiting.get(next); ready; ready = waiting.get(next)) {
				waiting.delete(next++)
				yield ready
			}
		}
	}

	await writeGeocodeStream(orderedResults(), (result) => formatResult(result, format, true), process.stdout)

	if (options.maskProfile && mergedSnapshot) {
		await writeMaskProfileSnapshot(options.maskProfile, mergedSnapshot)
	}
}

export async function run(args: readonly string[]): Promise<number> {
	return runNativeCommand(spec, args, async (parsed) => {
		const options = await resolveGeocodeCommandOptions(parsed)
		const input = parsed.positionals.join(" ").trim()

		if (options.debug) {
			const [{ createElement }, { GeocodeDebugCommand }] = await Promise.all([
				import("react"),
				import("#debug-view/command"),
			])

			return renderInkCommand(createElement(GeocodeDebugCommand, { input, options }))
		}

		if (options.stdin) {
			if (input) throw new CLIUsageError("Pass either a positional address or --stdin, not both.")
			await runStdin(options)

			return 0
		}

		if (!input) {
			process.stderr.write(`${await renderCommandHelp(spec)}\n`)

			return 1
		}

		await runOne(input, options)

		return 0
	})
}
