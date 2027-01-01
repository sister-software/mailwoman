// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman registry run <csv>`: the geocode-first record matcher, end to end.
 *
 *   Builds one geocode session, the engine `mailwoman geocode` answers from.
 *   It injects the session into the matcher's `GeocodeAddress` interface,
 *   so `@mailwoman/entity-resolution` never imports the runtime.
 *
 *   Geographic blocking puts textual variants of the same place in one block.
 *   The real run needs the weights and databases in hand, so it is operator-verifiable.
 */

import { Spinner } from "@inkjs/ui"
import { allKeyed } from "@mailwoman/core/async/promises"
import { isPresent } from "@mailwoman/core/values/objects"
import type { ColumnMapping, EntityGeoData, GeocodeAddress, SourceRecord } from "@mailwoman/entity-resolution"
import type { EvalGeocoder, EvalGeocoderFactory } from "@mailwoman/entity-resolution/tools/eval-geocoder"
import { DEFAULT_WEIGHTS_LOCALE } from "@mailwoman/neural/weights/families"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalFile, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { tryParsingJSON, prettyJSON } from "@mailwoman/sdk/values/json"
import type { GeoFeatureCollection, PointLiteral } from "@mailwoman/spatial"
import { Text } from "ink"

import {
	type CommandSpec,
	CommandTaskResult,
	isLocaleTag,
	type OptionsOf,
	type ParsedCommandComponent,
	useCommandTask,
} from "#cli-kit"
import { resolveCandidateDBPath } from "#engine/resolver-backend"
import { resolverDefaultCountry } from "#geocode/scope/country"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "run",
	description: "Resolve records into matched entities",
	positionals: [{ name: "csv", multiple: true, description: "CSV input paths" }],
	options: {
		mapping: { type: "string", description: "Column mapping JSON or path" },
		"infer-mapping": { type: "boolean", default: false, description: "Infer mapping from headers" },
		sources: { type: "string", description: "Multi-source specification JSON or path" },
		out: { type: "string", description: "GeoJSON output" },
		"map-out": { type: "string", description: "Standalone HTML map output" },
		"train-em": { type: "boolean", default: true, description: "Train Fellegi-Sunter parameters" },
		threshold: { type: "number", default: 0, description: "Entity link threshold" },
		"max-block-size": { type: "number", description: "Maximum scanned block size" },
		reconcile: { type: "boolean", default: false, description: "Run coverage reconciliation" },
		source: { type: "string", description: "Provenance label" },
		locale: {
			type: "string",
			default: DEFAULT_WEIGHTS_LOCALE,
			validate: isLocaleTag,
			description: "BCP-47 locale",
		},
		"default-country": { type: "string", description: "Resolver country scope" },
		"place-country": { type: "boolean", default: true, description: "Enable coarse country prior" },
		"resolve-db": { type: "string", description: "WOF admin database" },
		"data-root": { type: "string", default: dataRootPath().toString(), description: "Per-state database root" },
	},
} as const satisfies CommandSpec

type Flags = OptionsOf<typeof spec>

/**
 * The command's flags, and whether the user typed `--locale`.
 *
 * A locale left at the flag's default is recorded by the session as the default.
 */
type Options = Flags & { localeTyped: boolean }

/**
 * Built-in best-effort mapping for tidy contact/org CSVs.
 */
export const DEFAULT_MAPPING: ColumnMapping = {
	id: "id",
	name: ["name", "full_name", "first_name", "last_name"],
	organization: ["organization", "org", "company"],
	address: ["address", "address1", "street", "city", "state", "zip", "postal_code"],
	phone: "phone",
	email: "email",
}

/**
 * Resolve --mapping (a file path or inline JSON) and merge it over `base`.
 *
 * @param base [{@linkcode DEFAULT_MAPPING}] The mapping the provided one overrides.
 */
export async function loadMapping(
	option: string | null,
	source: string | null,
	base: ColumnMapping = DEFAULT_MAPPING
): Promise<ColumnMapping> {
	let provided: Partial<ColumnMapping> = {}

	if (option) {
		const text = option.trim().startsWith("{") ? option : await readLocalTextFile(option)
		const parsed = tryParsingJSON<Partial<ColumnMapping>>(text)

		if (!parsed) {
			throw new CommandError(`--mapping is neither a readable file nor a JSON object: ${text}`)
		}

		provided = parsed
	}

	return { ...base, ...provided, ...(source ? { source } : {}) }
}

/**
 * Builds one geocode session and wires it into the matcher's {@link GeocodeAddress} interface.
 *
 * @returns The geocoder, with a disposal that closes the session.
 */
async function buildGeocoder(options: Options): Promise<{ geocodeAddress: GeocodeAddress } & AsyncDisposable> {
	const {
		options: sessionOptions,
		session: sessionModule,
		ingest,
		layers,
	} = await allKeyed({
		options: import("#geocode/options"),
		session: import("#geocode/session"),
		ingest: import("#geocode/batch/ingest"),
		layers: import("#services/entry/node"),
	})

	// The matcher's rows answer as they do through `mailwoman geocode`,
	// so the session composes every layer that command composes.
	const session = await sessionModule.createGeocodeSession(
		sessionOptions.createGeocodeSessionOptions({
			locale: options.locale,
			localeSource: options.localeTyped
				? sessionOptions.SessionOptionSource.Flag
				: sessionOptions.SessionOptionSource.Default,
			dataRoot: options.dataRoot,
			placeCountry: options.placeCountry,
			...(options.defaultCountry ? { defaultCountry: options.defaultCountry } : {}),
			...(options.resolveDB ? { resolveDB: options.resolveDB } : {}),
		}),
		{ layers: layers.NODE_LAYER_CONTRIBUTIONS }
	)

	return {
		geocodeAddress: ingest.ingestGeocoderOf(session, resolverDefaultCountry(options)?.country),
		[Symbol.asyncDispose]: () => session[Symbol.asyncDispose](),
	}
}

/**
 * Command-level wiring for the record-matcher tool geocoder
 * (`--candidate-db`, `--data-root`, `--locale`, and model swaps).
 */
export interface EvalGeocoderFlags {
	/**
	 * Candidate gazetteer SQLite path.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT/db/wof/candidate.db`
	 */
	candidateDB?: string
	/**
	 * Per-state database root.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT`
	 */
	dataRoot?: string
	/**
	 * Weights locale.
	 *
	 * @defaultValue `"en-US"`
	 */
	locale?: string
	/**
	 * Model-swap overrides (`nppes-benchmark` multi-version curves).
	 *
	 * `modelCardPath` is mandatory with `modelPath`.
	 */
	modelPath?: string
	tokenizerPath?: string
	modelCardPath?: string
}

/**
 * Builds the {@link EvalGeocoderFactory} for `@mailwoman/entity-resolution/tools`.
 *
 * It pins `WOFCandidateTableLookup`, `defaultCountry: { country: "US", source: "caller" }`,
 * `placeCountry: "none"`, and `postcodeRepair: true`.
 *
 * It is an evaluation arm built by hand so record-matcher scores stay isolated from engine changes.
 */
export function evalGeocoderFactory(flags: EvalGeocoderFlags): EvalGeocoderFactory {
	return async (init): Promise<EvalGeocoder> => {
		const {
			decoder: { decodeAsJSON },
			neural: { NeuralAddressClassifier },
			entityResolution: { geocodeViaAdapter },
			resolver: { createWOFResolver },
		} = await allKeyed({
			decoder: import("@mailwoman/core/decoder"),
			neural: import("@mailwoman/neural"),
			entityResolution: import("@mailwoman/entity-resolution"),
			resolver: import("@mailwoman/resolver"),
		})

		const [{ geocodeAddress }, { createRegionDatabaseProvider }] = await Promise.all([
			import("#geocode/core"),
			import("#geocode/layers/regions"),
		])

		const dataRoot = flags.dataRoot || dataRootPath()
		const candidateDB = await resolveCandidateDBPath(flags.candidateDB, dataRoot)

		if (!candidateDB) {
			throw new CommandError(
				`No candidate gazetteer (candidate.db) found under ${dataRoot}. Run \`mailwoman data pull places\`, ` +
					"set $MAILWOMAN_CANDIDATE_DB, or pass --candidate-db."
			)
		}

		const classifier = await NeuralAddressClassifier.loadFromWeights({
			locale: flags.locale || DEFAULT_WEIGHTS_LOCALE,
			...(flags.modelPath ? { modelPath: flags.modelPath } : {}),
			...(flags.tokenizerPath ? { tokenizerPath: flags.tokenizerPath } : {}),
			...(flags.modelCardPath ? { modelCardPath: flags.modelCardPath } : {}),
		})

		const mod = await import("@mailwoman/resolver-wof-sqlite")
		const lookup = new mod.WOFCandidateTableLookup({ databasePath: candidateDB })
		const resolver = createWOFResolver(lookup)
		const regionDatabaseProvider = await createRegionDatabaseProvider(mod, dataRoot)

		const geocode = (raw: string) =>
			geocodeAddress(raw, {
				classifier,
				resolver,
				databases: regionDatabaseProvider.for,
				defaultCountry: { country: "US", source: "caller" },
				placeCountry: "none",
				...(init?.caseNormalization ? { caseNormalization: init.caseNormalization } : {}),
			})

		const geocodeForIngest = geocodeViaAdapter({
			parse: async (raw) => decodeAsJSON(await classifier.parse(raw, { postcodeRepair: true })),
			geocode,
			country: "US",
		})

		return {
			geocodeAddress: geocodeForIngest,
			geocode,
			[Symbol.dispose]: () => {
				regionDatabaseProvider[Symbol.dispose]()
				lookup[Symbol.dispose]()
			},
		}
	}
}

/**
 * One dataset in a `--sources` config: where it lives, its mapping, an optional provenance label + row cap.
 */
interface MultiSourceSpec {
	path: string
	delimiter?: "comma" | "tab"
	mapping: ColumnMapping
	source?: string
	/**
	 * For --reconcile: whether this dataset denotes eligibility/membership or funding/enrollment.
	 */
	role?: "eligibility" | "funding"
	/**
	 * Read at most this number of rows (the head of the file), so a huge source
	 * can be sampled without pre-filtering.
	 */
	limit?: number
}

/**
 * Parse `--sources` (a file path or inline JSON) into specs.
 */
export async function loadSources(option: string): Promise<MultiSourceSpec[]> {
	const text = /^[[{]/.test(option.trim()) ? option : await readLocalTextFile(option)
	const parsed = tryParsingJSON(text)

	if (parsed === null) {
		throw new CommandError(`--sources is neither a readable file nor valid JSON: ${text}`)
	}

	if (!Array.isArray(parsed) || parsed.some((s) => !s || typeof (s as MultiSourceSpec).path !== "string")) {
		throw new CommandError("--sources must be a JSON array of { path, mapping, source?, delimiter?, limit? }.")
	}

	return parsed as MultiSourceSpec[]
}

/**
 * Write the artifacts requested via `--out` (GeoJSON) and/or `--map-out` (standalone html map).
 *
 * @returns the lines to append to the run summary, or `null` when neither is set,
 * the signal to dump GeoJSON to stdout (the original default).
 */
async function writeOutputs(
	geojson: GeoFeatureCollection<PointLiteral, EntityGeoData>,
	options: Options
): Promise<string | null> {
	if (!options.out && !options.mapOut) return null

	const { toMapHTML } = await import("@mailwoman/entity-resolution")
	const lines: string[] = []

	if (options.out) {
		await writeLocalJSONFile(geojson, options.out)
		lines.push(`wrote ${geojson.features.length} features → ${options.out}`)
	}

	if (options.mapOut) {
		await writeLocalFile(
			toMapHTML(geojson, options.source ? { title: `Mailwoman — ${options.source}` } : {}),
			options.mapOut
		)

		lines.push(`wrote map → ${options.mapOut} (serve over localhost to view)`)
	}

	return lines.join("\n")
}

/**
 * Multi-source mode: stream each dataset under its own mapping and provenance label
 * into one combined record set, geocode and resolve it.
 * Report entities that span two or more sources.
 *
 * No shared key required.
 * Geography is the join.
 */
async function runMultiSource(specs: MultiSourceSpec[], options: Options): Promise<string> {
	const {
		ingestRows,
		reconcileCoverage,
		reconciliationGeoJSON,
		reconciliationReport,
		resolveEntities,
		streamRows,
		toGeoJSON,
	} = await import("@mailwoman/entity-resolution")

	await using geocoder = await buildGeocoder(options)
	const { geocodeAddress: geocodeForIngest } = geocoder

	const records: SourceRecord[] = []
	const perSource: string[] = []

	for (const sourceSpec of specs) {
		const label = sourceSpec.source ?? sourceSpec.path
		const mapping: ColumnMapping = { ...sourceSpec.mapping, source: label }
		let read = 0

		const rows = (async function* () {
			for await (const row of streamRows(
				sourceSpec.path,
				sourceSpec.delimiter ? { delimiter: sourceSpec.delimiter } : {}
			)) {
				if (sourceSpec.limit && read >= sourceSpec.limit) break

				read++
				yield row
			}
		})()

		const recs = await ingestRows(rows, mapping, { geocodeAddress: geocodeForIngest })

		for (const record of recs) {
			record.id = `${label}:${record.id}`
		}

		records.push(...recs)
		perSource.push(`${label} ${recs.length}`)
	}

	// learnedScorer is false because multi-source is cross-dataset link discovery.
	// The same facility under different operational names across sources is the signal.
	// The default GBT scorer is dedup-calibrated and rejects that pattern, so this path
	// uses the Fellegi-Sunter spine while single-CSV dedup keeps the GBT default.
	const result = resolveEntities(records, {
		trainEM: options.trainEm,
		threshold: options.threshold,
		learnedScorer: false,
		...(options.maxBlockSize ? { maxBlockSize: options.maxBlockSize } : {}),
	})

	const geocoded = records.filter((r) => r.address?.geocode).length

	// Reconciliation mode: classify entities by eligibility and funding role membership through the
	// same `@mailwoman/entity-resolution` library as `registry scorer-eval coverage-reconciliation`.
	if (options.reconcile) {
		const labelOf = (s: MultiSourceSpec) => s.source ?? s.path
		const eligibilitySources = specs.filter((s) => s.role === "eligibility").map(labelOf)
		const fundingSources = specs.filter((s) => s.role === "funding").map(labelOf)

		if (!eligibilitySources.length || !fundingSources.length) {
			throw new CommandError(
				'--reconcile needs each --sources entry tagged with `role: "eligibility"` or `role: "funding"` ' +
					"(at least one of each)."
			)
		}

		const recon = reconcileCoverage(result.entities, { eligibilitySources, fundingSources })
		const geojson = reconciliationGeoJSON(recon)

		const report = reconciliationReport(recon, {
			scopeNote:
				`Resolved BLIND across ${specs.length} sources via \`mailwoman registry run --reconcile\`` +
				`(${perSource.join(", ")}). Eligibility: ${eligibilitySources.join(", ")}; funding/enrollment: ` +
				`${fundingSources.join(", ")}.`,
			scorerNote:
				"Scored with the Fellegi-Sunter spine (cross-dataset join, recall-oriented): the dedup-calibrated " +
				'GBT default (#603) rejects the "same place, different operational name" pattern that IS the ' +
				"cross-source signal, so it is pinned off here. See #655.",
		})

		const written = await writeOutputs(geojson, options)

		return written ? `${report}\n\n${written}` : report
	}

	const geojson = toGeoJSON(result.entities)

	const crossSource = result.entities.filter(
		(e) => new Set(e.records.map((r) => r.source).filter(isPresent)).size >= 2
	).length

	const summary =
		`registry --sources: ${specs.length} sources (${perSource.join(", ")}) → ${records.length} records ` +
		`(${geocoded} geocoded) → ${result.entities.length} entities; ${crossSource} span ≥2 sources (cross-dataset links)`

	const written = await writeOutputs(geojson, options)

	return written ? `${summary}\n${written}` : prettyJSON(geojson)
}

async function runRegistry(csvPath: string, options: Options): Promise<string> {
	const { inferMapping, ingestRows, streamRows, resolveEntities, toGeoJSON } =
		await import("@mailwoman/entity-resolution")

	if (options.reconcile) {
		throw new CommandError(
			"--reconcile is a cross-source mode: pass --sources <config.json> (each entry tagged with a " +
				"`role`), not a single positional CSV."
		)
	}

	const rows = await Array.fromAsync(streamRows(csvPath))
	const base = options.inferMapping && rows[0] ? inferMapping(Object.keys(rows[0])) : DEFAULT_MAPPING
	const mapping = await loadMapping(options.mapping ?? null, options.source ?? null, base)
	await using geocoder = await buildGeocoder(options)
	const { geocodeAddress: geocodeForIngest } = geocoder

	const records = await ingestRows(rows, mapping, { geocodeAddress: geocodeForIngest })

	const result = resolveEntities(records, {
		trainEM: options.trainEm,
		threshold: options.threshold,
		...(options.maxBlockSize ? { maxBlockSize: options.maxBlockSize } : {}),
	})

	const geojson = toGeoJSON(result.entities)

	const geocoded = records.filter((r) => r.address?.geocode).length

	const summary =
		`registry: ${rows.length} rows → ${records.length} records (${geocoded} geocoded) → ` +
		`${result.entities.length} entities ` +
		`(${result.candidatePairs} candidate pairs${result.droppedBlocks.length ? `, ${result.droppedBlocks.length} oversized blocks skipped` : ""})`

	const written = await writeOutputs(geojson, options)

	return written ? `${summary}\n${written}` : prettyJSON(geojson)
}

const RegistryCommand: ParsedCommandComponent<Flags> = ({ args, options: flags, typed }) => {
	const options: Options = { ...flags, localeTyped: typed.has("locale") }

	const state = useCommandTask(async () => {
		// `loadSources` can throw on a malformed config.
		// The hook routes its error to the same handler.
		if (options.sources) {
			return runMultiSource(await loadSources(options.sources), options)
		}

		const csv = args?.[0]

		if (!csv || !csv.trim()) {
			throw new CommandError(
				"registry requires a positional CSV path (or --sources <config.json> for multi-source). " +
					"e.g. mailwoman registry run contacts.csv --out entities.geojson"
			)
		}

		return runRegistry(csv.trim(), options)
	})

	if (state.status !== "done") return <CommandTaskResult state={state} running={<Spinner />} />

	return <Text>{state.result}</Text>
}

export default RegistryCommand
