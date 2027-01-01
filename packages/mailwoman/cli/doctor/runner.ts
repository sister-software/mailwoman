// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The IO half of `mailwoman doctor`, with every environment dependency behind {@link DoctorDeps}
 *   so a test drives `runDoctor` with fakes and the default deps wire the real ones.
 */

import { readLayerManifest, type layerschemadatabase, ServingRole } from "@mailwoman/core/layers"
import { isSelfServicePayload, type LicenseKeyVerification } from "@mailwoman/license/product/token"
import { DATA_POLICY_RULES, type ObligationRefusal, parseDataPolicy } from "@mailwoman/license/refusals"
import { docsSiteURL, readInstallationID, verifyConfiguredLicenseKey } from "@mailwoman/license/runtime"
import { confirmLicenseKeyPublished, type LicenseKeyPublication } from "@mailwoman/license/runtime/publication"
import { checkLicenseStatus, type LicenseStatusAnswer } from "@mailwoman/license/runtime/status"
import { tryLoadNativeNeuralAddon } from "@mailwoman/neural/native/addon"
import { defaultNeuralWASMSource } from "@mailwoman/neural/wasm/source"
import { resolveWeights, weightsPackageName } from "@mailwoman/neural/weights"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { DefaultMailwomanPaths } from "@mailwoman/platform-node/env"
import { isWritable, pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePathBuilder, type PathBuilderLike } from "path-ts"

import {
	assembleReport,
	checkPOI,
	CheckStatus,
	dataRootCheck,
	gazetteerCheck,
	layerLicenseCheck,
	localeOverlayCheck,
	mixedLayerCheck,
	nativeRuntimeCheck,
	nodeVersionCheck,
	obligationPostureCheck,
	onnxRuntimeCheck,
	runtimeLicenseCheck,
	weightsCheck,
	type DoctorCheck,
	type DoctorReport,
	type GazetteerObservation,
	type LayerIdentity,
	type LayerLicenseObservation,
	type MixedLayerObservation,
	type NativeRuntimeObservation,
	type POIObservation,
	type WeightsObservation,
} from "#cli/doctor/checks"
import { mailwomanCommandPrefix } from "#cli/kit/invocation"
import { LayerCatalog } from "#data/catalog"
import {
	conventionCandidateDBPath,
	resolveCandidateDBPath,
	resolveWOFDatabasePaths,
	selectedWOFExtracts,
} from "#engine/resolver-backend"
import { $public } from "#env"
import {
	addressPointDatabases,
	layerDatabaseAlternates,
	layerDatabases,
	resolveLayerDatabasePath,
	type AddressPointDatabaseRef,
	type LayerDatabaseRef,
	type LayerID,
} from "#geocode/layers/paths"
import { readMailwomanManifest } from "#package/metadata"

/**
 * The resolved-weights shape the runner needs: a structural subset of
 * `@mailwoman/neural`'s `ResolvedWeights`.
 */
interface ResolvedWeightsLike {
	source: string
	modelPath: string
	tokenizerPath: string
}

/**
 * Every environment dependency {@link runDoctor} touches, injected in tests
 * and wired to the real ones by {@link defaultDoctorDeps}.
 */
export interface DoctorDeps {
	/**
	 * The prefix a fix's command starts with, such as `npx mailwoman`.
	 */
	commandPrefix(): Promise<string>
	exists(path: string): Promise<boolean>
	fileSize(path: string): Promise<number | null>
	isWritable(path: string): Promise<boolean>
	/**
	 * Resolves a locale's weights package, throwing when unresolvable.
	 */
	resolveWeights(locale: string): Promise<ResolvedWeightsLike>
	weightsPackageName(locale: string): string
	dataRoot(): { path: string; fromEnv: boolean }
	/**
	 * The candidate.db the tools would open, with no convention-path fallback —
	 * the same precedence geocode and serve apply.
	 */
	envCandidatePath(): Promise<string | null>
	/**
	 * The `<data-root>/db/wof/candidate.db` convention path if it exists on disk,
	 * used to detect the env-unset trap.
	 */
	conventionCandidatePath(): Promise<string | null>
	/**
	 * The WOF extracts the session would attach before it checks which exist: a pinned list,
	 * else the selected extracts, else the conventional set.
	 */
	wofExtractPaths(): Promise<string[]>
	/**
	 * The POI layer path the session opens: the selected one, else `gazetteer build poi`'s own default.
	 */
	poiPath(): Promise<string>
	/**
	 * Reads the identity fields of a layer manifest, throwing on a missing or invalid manifest.
	 */
	readLayerIdentity(path: string): Promise<LayerIdentity>
	/**
	 * Every layer database the geocode session would attach, present or not.
	 */
	layerDatabases(): Promise<LayerDatabaseRef[]>
	/**
	 * `.db` files in a layer's directory other than the one the session attaches, a build under another name.
	 */
	layerAlternates(id: LayerID): Promise<string[]>
	/**
	 * The per-country address-point databases on disk, including the OpenStreetMap
	 * databases an operator built.
	 */
	addressPointDatabases(): Promise<AddressPointDatabaseRef[]>
	runtimeLicense(): Promise<string>
	/**
	 * The configured license key, verified offline against the trusted keys this
	 * build ships, or `null` when none is configured.
	 */
	licenseKey(): Promise<LicenseKeyVerification | null>
	/**
	 * The installation id under the config root, or `null` before the first license
	 * or data-pull action mints one.
	 * The doctor reads it and never mints it.
	 */
	installationID(): Promise<string | null>
	/**
	 * Asks mailwoman.post's well-known register whether a key id is still listed,
	 * answering `unreachable` rather than throwing when there's no route.
	 */
	confirmLicenseKeyPublished(kid: string): Promise<LicenseKeyPublication>
	/**
	 * Asks the license worker whether a self-service license still stands,
	 * answering `unreachable` rather than throwing when there's no route.
	 */
	checkLicenseStatus(lid: string): Promise<LicenseStatusAnswer>
	/**
	 * The data-policy tokens configured for the installation, left raw so a misspelled
	 * `MAILWOMAN_DATA_POLICY` token is reported by the check rather than thrown here.
	 */
	refusedObligations(): string[]
	/**
	 * Probe whether the built-in Rust native addon or WebAssembly fallback is available.
	 */
	probeNativeRuntime(): Promise<NativeRuntimeObservation>
	/**
	 * Attempt to load the optional ONNX native binding (throws when unavailable).
	 */
	loadONNX(): Promise<void>
	/**
	 * Each mixed address layer the session attaches, the newest version under the data root, by source.
	 */
	mixedLayers(): Promise<MixedLayerObservation[]>
	nodeVersion: string
	enginesFloor: string
	overlayLocales: string[]
}

/**
 * Reads `engines.node` from mailwoman's own package.json, degrading to `">=0"`
 * when the manifest cannot be resolved rather than throwing at module load.
 */
async function readEnginesFloor(): Promise<string> {
	try {
		return (await readMailwomanManifest()).engines?.node ?? ">=0"
	} catch {
		return ">=0"
	}
}

/**
 * The candidate gazetteer the data root provides without a pin: the one the active
 * selection lists, else the file at the conventional path.
 * The geocoder reads them in the same order.
 */
async function defaultConventionCandidatePath(dataRoot: PathBuilderLike): Promise<string | null> {
	if ($public.MAILWOMAN_CANDIDATE_DB === "none") return null

	const catalog = await LayerCatalog.read(dataRoot)
	const selected = await catalog.firstPath(ServingRole.Candidate, { country: null, subdivision: null })

	if (selected) return selected

	const convention = conventionCandidateDBPath(dataRoot)

	return (await pathExists(convention)) ? convention : null
}

async function readLayerIdentity(path: string): Promise<LayerIdentity> {
	using kdb = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })
	const manifest = await readLayerManifest(kdb)

	return {
		name: manifest.name,
		version: manifest.version,
		sourceVintage: manifest.sourceVintage,
		license: manifest.license,
		attribution: manifest.attribution ?? null,
	}
}

async function readRuntimeLicense(): Promise<string> {
	return (await readMailwomanManifest()).license
}

/**
 * The production dependencies include the real filesystem, env, weights resolver and dynamic imports.
 */
export async function defaultDoctorDeps(): Promise<DoctorDeps> {
	const dataRoot = dataRootPath()

	return {
		commandPrefix: mailwomanCommandPrefix,
		exists: pathExists,
		fileSize: async (path) => {
			try {
				return (await statPath(path)).size
			} catch {
				return null
			}
		},
		isWritable,
		resolveWeights: (locale) => resolveWeights({ locale }),
		weightsPackageName,
		dataRoot: () => ({ path: dataRoot.toString(), fromEnv: dataRoot.toString() !== DefaultMailwomanPaths.data }),
		envCandidatePath: async () =>
			$public.MAILWOMAN_CANDIDATE_DB ? ((await resolveCandidateDBPath(undefined, dataRoot)) ?? null) : null,
		conventionCandidatePath: () => defaultConventionCandidatePath(dataRoot),
		wofExtractPaths: async () =>
			($public.MAILWOMAN_WOF_DB ? null : await selectedWOFExtracts(dataRoot)) ??
			resolveWOFDatabasePaths(undefined, dataRoot),
		poiPath: () => resolveLayerDatabasePath(dataRoot, "poi"),
		readLayerIdentity,
		layerDatabases: () => layerDatabases(dataRoot),
		layerAlternates: (id) => layerDatabaseAlternates(dataRoot, id),
		addressPointDatabases: () => addressPointDatabases(dataRoot),
		runtimeLicense: readRuntimeLicense,
		licenseKey: () => verifyConfiguredLicenseKey(),
		installationID: () => readInstallationID(),
		confirmLicenseKeyPublished: (kid) => confirmLicenseKeyPublished(kid),
		checkLicenseStatus: (lid) => checkLicenseStatus(lid),
		refusedObligations: () => ($public.MAILWOMAN_DATA_POLICY ?? "").split(",").filter((value) => value.trim()),
		probeNativeRuntime: async () => {
			const addon = await tryLoadNativeNeuralAddon()
			let wasmAvailable: boolean

			try {
				wasmAvailable = "WebAssembly" in globalThis && defaultNeuralWASMSource() != null
			} catch {
				wasmAvailable = false
			}

			return { nativeLoadable: addon !== null, wasmAvailable }
		},
		loadONNX: async () => {
			await import("onnxruntime-node")
		},
		mixedLayers: () => gatherMixedLayers(dataRoot),
		nodeVersion: process.versions.node,
		enginesFloor: await readEnginesFloor(),
		overlayLocales: ["fr-fr"],
	}
}

async function gatherWeights(deps: DoctorDeps): Promise<WeightsObservation> {
	try {
		const resolved = await deps.resolveWeights("en-us")

		return {
			resolved,
			modelSize: await deps.fileSize(resolved.modelPath),
			tokenizerSize: await deps.fileSize(resolved.tokenizerPath),
			error: null,
		}
	} catch (error) {
		return {
			resolved: null,
			modelSize: null,
			tokenizerSize: null,
			error: error instanceof Error ? error.message : String(error),
		}
	}
}

async function gatherGazetteer(deps: DoctorDeps): Promise<GazetteerObservation> {
	// Precedence must match the tools: explicit/env candidate.db, then the convention-path
	// candidate.db, then the WOF FTS databases.
	const envCandidate = await deps.envCandidatePath()

	if (envCandidate) {
		return {
			envCandidate: { path: envCandidate, sizeBytes: await deps.fileSize(envCandidate) },
			conventionCandidate: null,
			wofDatabase: null,
			probed: [envCandidate],
		}
	}

	const convention = await deps.conventionCandidatePath()
	const databases = await deps.wofExtractPaths()

	if (convention) {
		return {
			envCandidate: null,
			conventionCandidate: convention,
			wofDatabase: null,
			probed: [convention, ...databases],
		}
	}

	let existing: string | null = null

	for (const p of databases) {
		if (await deps.exists(p)) {
			existing = p

			break
		}
	}

	if (existing) {
		return {
			envCandidate: null,
			conventionCandidate: null,
			wofDatabase: { path: existing, sizeBytes: await deps.fileSize(existing) },
			probed: databases,
		}
	}

	return { envCandidate: null, conventionCandidate: null, wofDatabase: null, probed: databases }
}

async function gatherPOI(deps: DoctorDeps): Promise<POIObservation> {
	const path = await deps.poiPath()

	if (!(await deps.exists(path))) return { path, exists: false, manifest: null, error: null }

	try {
		return { path, exists: true, manifest: await deps.readLayerIdentity(path), error: null }
	} catch (error) {
		return { path, exists: true, manifest: null, error: error instanceof Error ? error.message : String(error) }
	}
}

/**
 * The license observation for one layer database, or `null` when it is absent,
 * keeping "not installed" distinct from "installed under an unknown license".
 */
async function gatherLayerLicense(deps: DoctorDeps, layer: LayerDatabaseRef): Promise<LayerLicenseObservation | null> {
	if (!(await deps.exists(layer.path))) {
		const alternates = await deps.layerAlternates(layer.id)

		return alternates.length ? { ...layer, manifest: null, error: null, alternates } : null
	}

	try {
		return { ...layer, manifest: await deps.readLayerIdentity(layer.path), error: null, alternates: null }
	} catch (error) {
		return {
			...layer,
			manifest: null,
			error: error instanceof Error ? error.message : String(error),
			alternates: null,
		}
	}
}

/**
 * The license observation for an address-point database found on disk.
 *
 * The file was listed from its directory, so it exists, and an unreadable manifest
 * is reported as unreadable rather than as an absent layer.
 */
async function gatherAddressPointLicense(
	deps: DoctorDeps,
	database: AddressPointDatabaseRef
): Promise<LayerLicenseObservation> {
	try {
		return { ...database, manifest: await deps.readLayerIdentity(database.path), error: null, alternates: null }
	} catch (error) {
		return {
			...database,
			manifest: null,
			error: error instanceof Error ? error.message : String(error),
			alternates: null,
		}
	}
}

/**
 * Describes each mixed address layer the session would attach: the newest version under
 * the data root's `db/`, the manifest `readLatestAddressLayerManifest` serves.
 *
 * A country with no layer on disk yields no observation.
 * A layer whose sources can't be read yields one carrying the error.
 */
async function gatherMixedLayers(dataRoot: PathBuilderLike): Promise<MixedLayerObservation[]> {
	const [mixed, { readLatestAddressLayerManifest }, { version }] = await Promise.all([
		import("#data/terms/mixed-layer"),
		import("@mailwoman/resolver-wof-sqlite/address/keys/layout"),
		readMailwomanManifest(),
	])

	const root = resolvePathBuilder(dataRoot, "db")
	const read = mixed.localLayerFileReader(root)
	const bomURL = `${docsSiteURL()}/sbom/mailwoman-data-${version}.cdx.json`
	const observations: MixedLayerObservation[] = []

	for (const { license, country } of mixed.listableMixedAddressLayers()) {
		const manifest = await readLatestAddressLayerManifest(root, country)

		if (!manifest) continue

		const noticePath = root("addresses", country.toLowerCase(), manifest.version, mixed.ATTRIBUTION_NOTICE_FILE)
		const base = { license, country, version: manifest.version, noticePath: noticePath.toString(), bomURL }
		const noticePresent = await pathExists(noticePath)

		try {
			const description = await mixed.describeMixedAddressLayer({ license, version: manifest.version, read })

			observations.push({
				...base,
				noticePresent,
				tally: mixed.tallyObligationClasses(description),
				error: null,
			})
		} catch (error) {
			observations.push({
				...base,
				noticePresent,
				tally: null,
				error: error instanceof Error ? error.message : String(error),
			})
		}
	}

	return observations
}

async function gatherOverlay(deps: DoctorDeps, locale: string): Promise<DoctorCheck> {
	const packageName = deps.weightsPackageName(locale)

	try {
		const resolved = await deps.resolveWeights(locale)

		return localeOverlayCheck({ locale, packageName, resolved: true, source: resolved.source })
	} catch {
		return localeOverlayCheck({ locale, packageName, resolved: false, source: null })
	}
}

/**
 * Runs every diagnostic and assembles the report in runtime-first render order.
 */
export async function runDoctor(overrides?: Partial<DoctorDeps>): Promise<DoctorReport> {
	const deps: DoctorDeps = { ...(await defaultDoctorDeps()), ...overrides }

	const weights = weightsCheck(await gatherWeights(deps))
	const nodeCheck = nodeVersionCheck({ nodeVersion: deps.nodeVersion, enginesFloor: deps.enginesFloor })
	const nativeRuntime = nativeRuntimeCheck(await deps.probeNativeRuntime())

	let onnxLoadable = false
	let onnxError: string | null = null

	try {
		await deps.loadONNX()
		onnxLoadable = true
	} catch (error) {
		onnxError = error instanceof Error ? error.message : String(error)
	}

	const onnx = onnxRuntimeCheck({ loadable: onnxLoadable, error: onnxError })

	const root = deps.dataRoot()

	const dataRoot = dataRootCheck({
		path: root.path,
		exists: await deps.exists(root.path),
		writable: await deps.isWritable(root.path),
		fromEnv: root.fromEnv,
	})

	const gazetteerObservation = await gatherGazetteer(deps)
	const command = await deps.commandPrefix()
	const gazetteer = gazetteerCheck(gazetteerObservation, command)
	const poi = checkPOI(await gatherPOI(deps), command)

	const key = await deps.licenseKey()
	const publication = key && "kid" in key ? await deps.confirmLicenseKeyPublished(key.kid) : null

	const lidStatus =
		key && "payload" in key && isSelfServicePayload(key.payload) ? await deps.checkLicenseStatus(key.payload.lid) : null

	const runtimeLicense = runtimeLicenseCheck(
		{
			expression: await deps.runtimeLicense(),
			key: key ?? null,
			publication: publication ?? null,
			lidStatus: lidStatus ?? null,
			installationID: await deps.installationID(),
		},
		command
	)

	const fixedLayerObservations = (
		await Promise.all((await deps.layerDatabases()).map((layer) => gatherLayerLicense(deps, layer)))
	).filter((o): o is LayerLicenseObservation => o !== null)

	const addressPointObservations = await Promise.all(
		(await deps.addressPointDatabases()).map((database) => gatherAddressPointLicense(deps, database))
	)

	const layerObservations = [...fixedLayerObservations, ...addressPointObservations]

	const layerLicenses = layerObservations.map(layerLicenseCheck)
	const mixedLayers = (await deps.mixedLayers()).map(mixedLayerCheck)

	const posture = await gatherObligationPosture(deps, gazetteerObservation, layerObservations)

	const overlays = await Promise.all(deps.overlayLocales.map((locale) => gatherOverlay(deps, locale)))

	return assembleReport([
		nodeCheck,
		nativeRuntime,
		onnx,
		weights,
		dataRoot,
		gazetteer,
		poi,
		runtimeLicense,
		...layerLicenses,
		...mixedLayers,
		...(posture ? [posture] : []),
		...overlays,
	])
}

/**
 * The obligation-posture check, or `null` when the installation refuses no class.
 */
async function gatherObligationPosture(
	deps: DoctorDeps,
	gazetteer: GazetteerObservation,
	layers: readonly LayerLicenseObservation[]
): Promise<DoctorCheck | null> {
	const raw = deps.refusedObligations()

	if (!raw.length) return null

	let refuse: ObligationRefusal[]

	try {
		refuse = parseDataPolicy(raw)
	} catch (error) {
		return {
			id: "obligation-posture",
			label: "Obligation posture",
			core: false,
			consequence: null,
			license: null,
			status: CheckStatus.Degraded,
			detail: `MAILWOMAN_DATA_POLICY could not be read: ${error instanceof Error ? error.message : String(error)}`,
			fix: `set MAILWOMAN_DATA_POLICY to standard, strict, or a comma-separated list of ${DATA_POLICY_RULES.join(", ")}`,
		}
	}

	if (!refuse.length) return null

	const recorded: Array<{ subject: string; expression: string }> = []
	const unreadable: string[] = []

	const gazetteerPath = gazetteer.envCandidate?.path ?? gazetteer.conventionCandidate ?? gazetteer.wofDatabase?.path

	if (gazetteerPath) {
		try {
			const identity = await deps.readLayerIdentity(gazetteerPath)

			recorded.push({ subject: identity.name, expression: identity.license })
		} catch {
			unreadable.push(gazetteerPath)
		}
	}

	for (const layer of layers) {
		if (layer.manifest) {
			recorded.push({ subject: layer.id, expression: layer.manifest.license })
		} else if (!layer.alternates?.length) {
			unreadable.push(layer.path)
		}
	}

	return obligationPostureCheck({ refuse, layers: recorded, unreadable })
}

// #region --verbose environment dump

/**
 * One resolved setting in the `--verbose` dump.
 */
export interface EnvironmentEntry {
	key: string
	/**
	 * The resolved value, with `null` rendered as `(unset)` rather than omitted
	 * so an unset variable is distinguishable from an absent row.
	 */
	value: string | null
	source: string | null
}

/**
 * Every path and variable the checks above resolved, read through the same {@link DoctorDeps}
 * so the dump can never disagree with the verdicts.
 */
export async function describeEnvironment(overrides?: Partial<DoctorDeps>): Promise<EnvironmentEntry[]> {
	const deps: DoctorDeps = { ...(await defaultDoctorDeps()), ...overrides }
	const root = deps.dataRoot()

	const entries: EnvironmentEntry[] = [
		{ key: "node", value: `v${deps.nodeVersion}`, source: `engines ${deps.enginesFloor}` },
		{ key: "platform", value: `${process.platform}-${process.arch}`, source: null },
		{ key: "MAILWOMAN_DATA_ROOT", value: $public.MAILWOMAN_DATA_ROOT, source: root.fromEnv ? "env" : "unset" },
		{ key: "data root (resolved)", value: root.path, source: root.fromEnv ? "env" : "default" },
		{ key: "MAILWOMAN_CANDIDATE_DB", value: $public.MAILWOMAN_CANDIDATE_DB ?? null, source: "env" },
		{ key: "candidate.db (convention)", value: await deps.conventionCandidatePath(), source: "derived" },
		{ key: "MAILWOMAN_WOF_DB", value: $public.MAILWOMAN_WOF_DB ?? null, source: "env" },
		{ key: "POI layer", value: await deps.poiPath(), source: "derived" },
		{ key: "MAILWOMAN_DATA_POLICY", value: $public.MAILWOMAN_DATA_POLICY ?? null, source: "env" },
	]

	for (const [index, database] of (await deps.wofExtractPaths()).entries()) {
		entries.push({
			key: `WOF database [${index}]`,
			value: database,
			source: (await deps.exists(database)) ? "on disk" : "absent",
		})
	}

	try {
		const resolved = await deps.resolveWeights("en-us")

		entries.push(
			{ key: "weights model.onnx", value: resolved.modelPath, source: resolved.source },
			{ key: "weights tokenizer.model", value: resolved.tokenizerPath, source: resolved.source }
		)
	} catch (error) {
		entries.push({
			key: "weights",
			value: null,
			source: `unresolvable: ${error instanceof Error ? error.message : String(error)}`,
		})
	}

	return entries
}

// #endregion
