// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Classifies the observations that `mailwoman doctor` gathers into check verdicts.
 */

import { ObligationClass } from "@mailwoman/license/mixed"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import { isSelfServicePayload, type LicenseKeyVerification } from "@mailwoman/license/product/token"
import { obligationFindings, type ObligationRefusal } from "@mailwoman/license/refusals"
import { chooseLicenseBranch, docsSiteURL } from "@mailwoman/license/runtime"
import type { LicenseKeyPublication } from "@mailwoman/license/runtime/publication"
import type { LicenseStatusAnswer } from "@mailwoman/license/runtime/status"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

/**
 * Enumerates check results: working, absent but fixable, or present but impaired.
 */
export const CheckStatus = {
	OK: "ok",
	Missing: "missing",
	Degraded: "degraded",
} as const

/**
 * Enumerates check results: working, absent but fixable, or present but impaired.
 */
export type CheckStatus = (typeof CheckStatus)[keyof typeof CheckStatus]

/**
 * Holds one diagnostic result with its status, detail and optional fix.
 */
export interface DoctorCheck {
	id: string
	/**
	 * Holds the checklist label.
	 */
	label: string
	status: CheckStatus
	detail: string
	/**
	 * Explains the user-facing effect when the check isn't `ok`.
	 */
	consequence: string | null
	/**
	 * Holds a command or URL that fixes the problem.
	 */
	fix: string | null
	/**
	 * Controls whether a non-`ok` result fails the process exit code.
	 */
	core: boolean
	/**
	 * Holds structured license details for a license check.
	 */
	license: LicensePosture | null
}

/**
 * Describes the license terms that apply to Mailwoman or to one data layer.
 */
export interface LicensePosture {
	/**
	 * Identifies the licensed package or data layer.
	 */
	subject: string
	/**
	 * Holds the recorded SPDX expression.
	 */
	expression: string
	/**
	 * Holds the applicable branch of a dual license, or the expression itself.
	 */
	applied: string
	/**
	 * Lists the known obligations of the applicable branch.
	 */
	obligations: LicenseObligation[]
	recognized: boolean
	/**
	 * Holds the recorded attribution requirement.
	 */
	attribution: string | null
	/**
	 * `licensee`, `keyID` and `keyStatus` describe the key for Mailwoman's own license.
	 */
	licensee: string | null
	keyID: string | null
	keyStatus: "valid" | "expired" | "unknown_key" | "invalid" | "retired" | null
	/**
	 * `lid` and `lidStatus` hold the self-service license ID and its status from the license worker.
	 */
	lid: string | null
	lidStatus: LicenseStatusAnswer | null
	/**
	 * Optional plan code embedded in the license key payload (for example `pro-monthly-v1`).
	 */
	plan?: string | null
	/**
	 * The UUID this installation minted into its config root, reported only for Mailwoman's own license.
	 */
	installationID?: string | null
}

/**
 * Holds the ordered checks and the exit code derived from them.
 */
export interface DoctorReport {
	checks: DoctorCheck[]
	exitCode: number
}

/**
 * Holds a parsed major, minor and patch version.
 */
export interface SemverTriple {
	major: number
	minor: number
	patch: number
}

/**
 * Parses the minimum version from an `engines.node` range.
 * A missing minor or patch defaults to zero.
 */
export function parseVersionFloor(engines: string): SemverTriple | null {
	const match = engines.match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/u)

	if (!match) return null

	return { major: Number(match[1]), minor: Number(match[2] ?? 0), patch: Number(match[3] ?? 0) }
}

/**
 * Parses a runtime version in `major.minor.patch` form.
 */
export function parseVersion(version: string): SemverTriple | null {
	const match = version.match(/^(\d+)\.(\d+)\.(\d+)/u)

	if (!match) return null

	return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

/**
 * Reports whether a version meets the floor of an `engines.node` range.
 */
export function versionMeetsFloor(version: string, floor: string): boolean {
	const v = parseVersion(version)
	const f = parseVersionFloor(floor)

	if (!v || !f) return false

	if (v.major !== f.major) return v.major > f.major

	if (v.minor !== f.minor) return v.minor > f.minor

	return v.patch >= f.patch
}

// #region Observations to checks

/**
 * Records how `@mailwoman/neural-weights-en-us` resolved.
 */
export interface WeightsObservation {
	/**
	 * Holds the resolved paths and source.
	 * It is null when resolution failed.
	 */
	resolved: { source: string; modelPath: string; tokenizerPath: string } | null
	/**
	 * Holds the model file size in bytes.
	 */
	modelSize: number | null
	/**
	 * Holds the tokenizer file size in bytes.
	 */
	tokenizerSize: number | null
	/**
	 * Holds the resolution error.
	 */
	error: string | null
}

const WEIGHTS_FIX = "npm install @mailwoman/neural-weights-en-us   (or: mailwoman parse --download-weights)"

const WEIGHTS_CONSEQUENCE =
	"The trained model is what reads an address. Without it every parse falls back to the structural " +
	"pipeline, which can only recognize shapes it is certain of (a bare postcode, a bare locality) and " +
	"leaves the rest of the address unlabeled."

/**
 * Checks that the required en-us model weights resolve and are not empty.
 */
export function weightsCheck(o: WeightsObservation): DoctorCheck {
	const base = {
		id: "weights",
		label: "Model weights (en-us)",
		core: true,
		consequence: null,
		fix: null,
		license: null,
	}

	if (!o.resolved) {
		return {
			...base,
			status: CheckStatus.Missing,
			detail: o.error ? firstLine(o.error) : "@mailwoman/neural-weights-en-us is not resolvable",
			consequence: WEIGHTS_CONSEQUENCE,
			fix: WEIGHTS_FIX,
		}
	}

	if (!o.modelSize || !o.tokenizerSize) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `resolved (${o.resolved.source}) but a weight file is empty — model.onnx ${ByteFormatter.formatSI(o.modelSize ?? 0)}, tokenizer.model ${ByteFormatter.formatSI(o.tokenizerSize ?? 0)}`,
			consequence: WEIGHTS_CONSEQUENCE,
			fix: WEIGHTS_FIX,
		}
	}

	return {
		...base,
		status: CheckStatus.OK,
		detail: `${o.resolved.source} · model.onnx ${ByteFormatter.formatSI(o.modelSize)}, tokenizer.model ${ByteFormatter.formatSI(o.tokenizerSize)}`,
	}
}

/**
 * Records whether an optional locale overlay package resolved.
 */
export interface LocaleOverlayObservation {
	locale: string
	packageName: string
	resolved: boolean
	source: string | null
}

/**
 * Checks an optional locale overlay.
 */
export function localeOverlayCheck(o: LocaleOverlayObservation): DoctorCheck {
	const base = {
		id: `locale-overlay-${o.locale}`,
		label: `Locale overlay (${o.locale})`,
		core: false,
		consequence: null,
		fix: null,
		license: null,
	}

	if (o.resolved) {
		return { ...base, status: CheckStatus.OK, detail: `${o.packageName} resolvable${o.source ? ` (${o.source})` : ""}` }
	}

	return {
		...base,
		status: CheckStatus.Missing,
		detail: `${o.packageName} not installed (optional — only needed for ${o.locale} parsing)`,
		consequence:
			`Passing --locale ${o.locale} will not change how an address is read: the en-us model handles it, ` +
			`and the country-specific conventions that overlay carries (postcode shape, house-number placement) ` +
			`are not applied.`,
		fix: `npm install ${o.packageName}`,
	}
}

/**
 * Records the state of the configured data root.
 */
export interface DataRootObservation {
	/**
	 * Holds the resolved data-root path.
	 */
	path: string
	exists: boolean
	writable: boolean
	/**
	 * Reports whether the path came from `$MAILWOMAN_DATA_ROOT`.
	 */
	fromEnv: boolean
}

const DATA_ROOT_CONSEQUENCE =
	"This is where every downloadable layer lands. `mailwoman data pull` has nowhere to write, and any " +
	"database already installed elsewhere will not be found unless you point $MAILWOMAN_DATA_ROOT at it."

/**
 * Checks that the data root exists and is writable.
 */
export function dataRootCheck(o: DataRootObservation): DoctorCheck {
	const base = { id: "data-root", label: "Data root", core: false, consequence: null, fix: null, license: null }
	const source = o.fromEnv ? "$MAILWOMAN_DATA_ROOT" : "default"

	if (!o.exists) {
		return {
			...base,
			status: CheckStatus.Missing,
			detail: `${o.path} (${source}) does not exist`,
			consequence: DATA_ROOT_CONSEQUENCE,
			fix: `mkdir -p ${o.path}   (or set $MAILWOMAN_DATA_ROOT to an existing dir)`,
		}
	}

	if (!o.writable) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.path} (${source}) exists but is not writable`,
			consequence: DATA_ROOT_CONSEQUENCE,
			fix: `chmod u+w ${o.path}   (or set $MAILWOMAN_DATA_ROOT to a writable dir)`,
		}
	}

	return { ...base, status: CheckStatus.OK, detail: `${o.path} (${source}) — exists, writable` }
}

/**
 * Records which admin gazetteer databases the resolver can find.
 */
export interface GazetteerObservation {
	/**
	 * Holds the candidate database selected explicitly or through the environment.
	 */
	envCandidate: { path: string; sizeBytes: number | null } | null
	/**
	 * Holds the candidate database found at the default path.
	 */
	conventionCandidate: string | null
	/**
	 * Holds the WOF admin database used when no candidate database exists.
	 */
	wofDatabase: { path: string; sizeBytes: number | null } | null
	/**
	 * Lists the paths probed, for the report when no database is found.
	 */
	probed: string[]
}

/**
 * Checks whether a gazetteer is available for geocoding, in the resolver's order of preference.
 */
export function gazetteerCheck(o: GazetteerObservation, command: string): DoctorCheck {
	const base = { id: "gazetteer", label: "Admin gazetteer", core: false, consequence: null, fix: null, license: null }

	if (o.envCandidate) {
		const size = o.envCandidate.sizeBytes ? ` (${ByteFormatter.formatSI(o.envCandidate.sizeBytes)})` : ""

		return { ...base, status: CheckStatus.OK, detail: `candidate.db · ${o.envCandidate.path}${size}` }
	}

	if (o.conventionCandidate) {
		return { ...base, status: CheckStatus.OK, detail: `candidate.db · ${o.conventionCandidate} (convention path)` }
	}

	if (o.wofDatabase) {
		const size = o.wofDatabase.sizeBytes ? ` (${ByteFormatter.formatSI(o.wofDatabase.sizeBytes)})` : ""

		return { ...base, status: CheckStatus.OK, detail: `WOF admin database · ${o.wofDatabase.path}${size}` }
	}

	return {
		...base,
		status: CheckStatus.Missing,
		detail: `no candidate.db or WOF database found (probed ${o.probed.length} path${o.probed.length === 1 ? "" : "s"})`,
		consequence:
			"Nothing can be turned into a coordinate. `mailwoman parse` still labels an address, but " +
			"`mailwoman geocode` has no gazetteer to look a place up in, so it errors instead of answering.",
		fix: `${command} data pull places`,
	}
}

/**
 * Holds the identity and rights fields read from a layer manifest.
 */
export interface LayerIdentity {
	name: string
	version: string
	sourceVintage: string
	license: string
	attribution: string | null
}

/**
 * Records whether the POI layer exists and whether its manifest could be read.
 */
export interface POIObservation {
	path: string
	exists: boolean
	/**
	 * Holds the parsed manifest when it could be read.
	 */
	manifest: LayerIdentity | null
	/**
	 * Holds the manifest read error.
	 */
	error: string | null
}

/**
 * Checks whether the POI layer is present and its manifest is readable.
 */
export function checkPOI(o: POIObservation, command: string): DoctorCheck {
	const base = { id: "poi-layer", label: "POI layer", core: false, consequence: null, fix: null, license: null }
	const fix = `${command} gazetteer build poi   (or: ${command} data pull poi)`

	const consequence =
		"A Point of Interest (POI) database is necessary to geocode businesses and landmarks. Without it a query " +
		"like 'blue bottle coffee, oakland' can only reach the locality, never the storefront."

	if (!o.exists) {
		return { ...base, status: CheckStatus.Missing, detail: `${o.path} not found`, consequence, fix }
	}

	if (!o.manifest) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.path} present but the layer manifest is unreadable${o.error ? `: ${firstLine(o.error)}` : ""}`,
			consequence,
			fix,
		}
	}

	return {
		...base,
		status: CheckStatus.OK,
		detail: `${o.manifest.name} v${o.manifest.version} · vintage ${o.manifest.sourceVintage} · ${o.path}`,
	}
}

/**
 * Records the running Node version and the package's `engines.node` range.
 */
export interface NodeRuntimeObservation {
	nodeVersion: string
	enginesFloor: string
}

/**
 * Checks that the running Node version meets the `engines.node` floor.
 */
export function nodeVersionCheck(o: NodeRuntimeObservation): DoctorCheck {
	const base = { id: "node-version", label: "Node runtime", core: true, consequence: null, fix: null, license: null }

	if (versionMeetsFloor(o.nodeVersion, o.enginesFloor)) {
		return { ...base, status: CheckStatus.OK, detail: `node v${o.nodeVersion} (engines: ${o.enginesFloor})` }
	}

	return {
		...base,
		status: CheckStatus.Degraded,
		detail: `node v${o.nodeVersion} is below the required ${o.enginesFloor}`,
		consequence:
			"Mailwoman ships TypeScript that node type-strips at run time. On an older runtime the CLI can fail " +
			"to start at all, and the failure reads as a syntax error in our source rather than as a version gap.",
		fix: `upgrade Node to satisfy ${o.enginesFloor}`,
	}
}

/**
 * Records whether the built-in Rust N-API addon or WebAssembly fallback is available.
 */
export interface NativeRuntimeObservation {
	nativeLoadable: boolean
	wasmAvailable: boolean
}

/**
 * Checks whether the built-in neural inference runtime can execute on this host.
 */
export function nativeRuntimeCheck(o: NativeRuntimeObservation): DoctorCheck {
	const base = {
		id: "neural-runtime",
		label: "Neural runtime",
		core: true,
		consequence: null,
		fix: null,
		license: null,
	}

	if (o.nativeLoadable) {
		return { ...base, status: CheckStatus.OK, detail: "neural-infer-node native addon loadable" }
	}

	if (o.wasmAvailable) {
		return {
			...base,
			status: CheckStatus.OK,
			detail: "WebAssembly SIMD fallback available (no prebuilt native addon for this host)",
		}
	}

	return {
		...base,
		status: CheckStatus.Degraded,
		detail: "neither neural-infer-node nor WebAssembly fallback is available",
		consequence: "Byte-stem neural inference cannot execute without either the native addon or WebAssembly support.",
		fix: "reinstall @mailwoman/neural on a Node runtime with WebAssembly enabled",
	}
}

/**
 * Records whether optional `onnxruntime-node` loaded.
 */
export interface ONNXRuntimeObservation {
	loadable: boolean
	error: string | null
}

/**
 * Checks whether optional `onnxruntime-node` can load for legacy char, fp32, or non-CPU models.
 */
export function onnxRuntimeCheck(o: ONNXRuntimeObservation): DoctorCheck {
	const base = {
		id: "onnxruntime",
		label: "ONNX runtime (optional)",
		core: false,
		consequence: null,
		fix: null,
		license: null,
	}

	if (o.loadable) {
		return { ...base, status: CheckStatus.OK, detail: "onnxruntime-node loadable (legacy/non-CPU backend)" }
	}

	return {
		...base,
		status: CheckStatus.Missing,
		detail: `onnxruntime-node not installed${o.error ? ` (${firstLine(o.error)})` : ""}`,
		consequence:
			"Default byte-stem parsing runs on the built-in Rust or WebAssembly runtime. Install onnxruntime-node only " +
			"for legacy char/CJK weights, fp32 checkpoints, or non-CPU execution providers.",
		fix: "npm install onnxruntime-node",
	}
}

// #endregion

// #region License posture

/**
 * Records the inputs that decide which branch of Mailwoman's own license applies.
 */
export interface RuntimeLicenseObservation {
	/**
	 * Holds the license expression from the package manifest.
	 */
	expression: string
	/**
	 * Holds the offline key verification when a key is configured.
	 */
	key: LicenseKeyVerification | null
	/**
	 * Holds the key ID's publication status when it is known.
	 */
	publication: LicenseKeyPublication | null
	/**
	 * Holds the license worker's status for a self-service license.
	 *
	 * This status doesn't change the offline license branch.
	 */
	lidStatus: LicenseStatusAnswer | null
	/**
	 * The installation id under the config root, or `null` before the first license
	 * or data-pull action mints one.
	 */
	installationID: string | null
}

/**
 * Reports which branch of Mailwoman's license applies and its known obligations.
 *
 * The check is informational and doesn't change runtime behavior.
 */
export function runtimeLicenseCheck(o: RuntimeLicenseObservation, command: string): DoctorCheck {
	const base = {
		id: "license-mailwoman",
		label: "License (mailwoman)",
		core: false,
		consequence: null,
		fix: null,
		license: null,
	}

	const key = o.key
	const retired = o.publication === "retired" || o.publication === "unlisted"
	const commercial = key?.status === "valid" && !retired
	const applied = chooseLicenseBranch(o.expression, { commercialAgreement: commercial })
	const summary = summarizeLicense(applied)
	const obligations = `obligations: ${describeObligations(summary.obligations, summary.recognized)}`
	const trailer = o.installationID ? `${obligations} · installation id ${o.installationID}` : obligations
	const lid = key && "payload" in key && isSelfServicePayload(key.payload) ? key.payload.lid : null
	const plan = key && "payload" in key ? (key.payload.plan ?? null) : null

	const license: LicensePosture = {
		subject: "mailwoman",
		expression: o.expression,
		applied,
		obligations: summary.obligations,
		recognized: summary.recognized,
		attribution: null,
		licensee: key && "payload" in key ? key.payload.licensee : null,
		keyID: key && "kid" in key ? key.kid : null,
		keyStatus: key ? (retired && key.status === "valid" ? "retired" : key.status) : null,
		lid: lid || null,
		lidStatus: o.lidStatus,
		...(plan ? { plan } : {}),
		installationID: o.installationID,
	}

	if (!key) {
		return {
			...base,
			status: CheckStatus.OK,
			detail: `${applied} — no license key configured, so the open-source branch applies · ${trailer}`,
			license,
		}
	}

	if (commercial && key.status === "valid") {
		const freshness =
			o.publication === "listed"
				? "key id confirmed by mailwoman.post"
				: o.publication === "unreachable"
					? "mailwoman.post unreachable, offline verification only"
					: o.publication === "unpublished"
						? "mailwoman.post answers without a key register, offline verification only"
						: "verified offline"

		const expiry = key.payload.expires ? `expires ${key.payload.expires}` : "no expiry"
		const planTag = plan ? ` · plan ${plan}` : ""

		// The offline token cannot show a revoked or lapsed license, so the worker's status degrades the check.
		// Any other worker status is reported without changing the verdict.
		if (o.lidStatus === "revoked" || o.lidStatus === "lapsed") {
			return {
				...base,
				status: CheckStatus.Degraded,
				detail: `${applied} — license key for ${key.payload.licensee} (${key.kid}; ${expiry}${planTag}); online this license is ${o.lidStatus} · ${trailer}`,
				consequence:
					`The key verifies offline until its date, so the runtime still applies the commercial branch; online, the license it names is ${o.lidStatus}. ` +
					`Manage billing at ${docsSiteURL()}/license.`,
				fix: `${command} license refresh`,
				license,
			}
		}

		const standing = o.lidStatus
			? o.lidStatus === "unreachable"
				? "; license status unreachable"
				: `; license ${o.lidStatus}`
			: ""

		return {
			...base,
			status: CheckStatus.OK,
			detail: `${applied} — license key for ${key.payload.licensee} (${key.kid}; ${expiry}${planTag}; ${freshness}${standing}) · ${trailer}`,
			license,
		}
	}

	const reason =
		key.status === "valid"
			? `key id ${key.kid} is no longer listed as active at mailwoman.post, so it is treated as retired`
			: key.status === "expired"
				? `license key for ${key.payload.licensee} expired on ${key.payload.expires}`
				: key.reason

	return {
		...base,
		status: CheckStatus.Degraded,
		detail: `${applied} — ${reason}; the open-source branch applies · ${trailer}`,
		consequence:
			"A configured license key that does not verify leaves this installation under AGPL-3.0-only terms: attribution, share-alike on modifications, and a source offer to network users.",
		fix: `${command} license verify   (then request a current key from Sister Software)`,
		license,
	}
}

/**
 * Records one attached layer database and its manifest.
 */
export interface LayerLicenseObservation {
	id: string
	label: string
	path: string
	/**
	 * Holds the manifest fields, or is null when the manifest couldn't be read.
	 */
	manifest: LayerIdentity | null
	error: string | null
	/**
	 * Lists other `.db` files in the layer's directory when the expected file is absent.
	 *
	 * A listed file can come from a build written under a name the session doesn't attach.
	 */
	alternates: string[] | null
}

/**
 * Reports the license an attached layer database records and its known obligations.
 *
 * The expression comes from the layer's own `layer_manifest`, so an unfamiliar
 * identifier is reported as unrecognized instead of guessed.
 * The check is informational and never core.
 */
export function layerLicenseCheck(o: LayerLicenseObservation): DoctorCheck {
	const base = {
		id: `license-${o.id}`,
		label: `License (${o.label})`,
		core: false,
		consequence: null,
		fix: null,
		license: null,
	}

	if (o.alternates?.length) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.path} is absent, but ${o.alternates.join(", ")} sits beside where it would be — a build under another name`,
			consequence:
				"The session attaches nothing for this layer, so every answer reads as if no such data existed. Rename or rebuild the artifact to the attached filename, or point the build's --out at it.",
		}
	}

	if (!o.manifest) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.path} present but its layer manifest is unreadable${o.error ? `: ${firstLine(o.error)}` : ""}`,
			consequence: "Without the manifest the doctor cannot say which license this data carries or what it asks of you.",
		}
	}

	const summary = summarizeLicense(o.manifest.license)

	const license: LicensePosture = {
		subject: o.id,
		expression: o.manifest.license,
		applied: o.manifest.license,
		obligations: summary.obligations,
		recognized: summary.recognized,
		attribution: o.manifest.attribution || null,
		licensee: null,
		keyID: null,
		keyStatus: null,
		lid: null,
		lidStatus: null,
	}

	if (!summary.recognized) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.manifest.name} records license ${stringifyJSON(o.manifest.license)}, which the doctor does not recognize`,
			consequence:
				"An unrecognized license expression carries obligations the doctor cannot summarize. Read the source's own terms before redistributing results derived from this layer.",
			license,
		}
	}

	return {
		...base,
		status: CheckStatus.OK,
		detail: `${o.manifest.name} · ${o.manifest.license} · obligations: ${describeObligations(summary.obligations, true)}`,
		consequence: summary.obligations.includes(LicenseObligation.ShareAlike) ? shareAlikeNotice(o.manifest) : null,
		license,
	}
}

/**
 * The notice the doctor prints under a layer licensed with share-alike terms.
 *
 * It states the credit the manifest records and what the license asks when the layer,
 * or a database derived from it, is publicly used.
 * The operator's own use of results from the layer isn't public use.
 *
 * The notice states that condition without asserting that an obligation is already owed.
 */
function shareAlikeNotice(manifest: LayerIdentity): string {
	return (
		`${manifest.name} is a database under ${manifest.license}. ` +
		`Credit ${stringifyJSON(manifest.attribution ?? "the source the license names")} wherever its data is shown. ` +
		"If you publicly use it, or a database derived from it, the license requires that database to be offered under the same terms."
	)
}

/**
 * Formats obligations as a comma-separated list for a check detail.
 */
function describeObligations(obligations: readonly LicenseObligation[], recognized: boolean): string {
	if (!recognized) return "unrecognized license"

	return obligations.length ? obligations.join(", ") : "none"
}

/**
 * One attached mixed address layer: the newest version under the data root,
 * described by source, or the error that stopped the description.
 */
export interface MixedLayerObservation {
	license: string
	country: string
	version: string
	/**
	 * The count of sources and records in each obligation class, or null
	 * when the layer couldn't be described.
	 */
	tally: Array<{ obligationClass: ObligationClass; sources: number; records: number }> | null
	error: string | null
	/**
	 * The attribution notice's path under the data root, and whether it exists.
	 */
	noticePath: string
	noticePresent: boolean
	/**
	 * The data bill of materials for this build's version, as the docs site serves it.
	 */
	bomURL: string
}

/**
 * Reports an attached mixed layer by the obligation classes of its sources, rather than
 * one line per source, and points to the bill of materials and the notice that list them.
 *
 * A source whose terms the register hasn't read counts as unknown, so a layer with any degrades the check.
 * The check is informational and never core.
 */
export function mixedLayerCheck(o: MixedLayerObservation): DoctorCheck {
	const base = {
		id: `license-addresses-${o.country.toLowerCase()}`,
		label: `License (${o.country} address layer ${o.version})`,
		core: false,
		fix: null,
		license: null,
	}

	// The notice and the bill of materials name every source, so the check prints counts and points to them.
	const pointers =
		(o.noticePresent
			? `the notice ${o.noticePath} lists every credit to ship with the layer`
			: `no notice at ${o.noticePath}; write it with \`mailwoman situs attribution-manifest --layer-version ${o.version}\``) +
		`; ${o.bomURL} lists each source with its publisher's decision and terms`

	const license: LicensePosture = {
		subject: base.id,
		expression: o.license,
		applied: o.license,
		obligations: [],
		recognized: false,
		attribution: pointers,
		licensee: null,
		keyID: null,
		keyStatus: null,
		lid: null,
		lidStatus: null,
	}

	if (!o.tally) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${o.license}: the layer's sources could not be read${o.error ? `: ${firstLine(o.error)}` : ""}`,
			consequence: "Without the layer's sources the doctor cannot say what their publishers ask of you.",
			license,
		}
	}

	const total = o.tally.reduce((sum, entry) => sum + entry.sources, 0)
	const present = new Set(o.tally.filter((entry) => entry.sources).map((entry) => entry.obligationClass))
	const unknown = o.tally.find((entry) => entry.obligationClass === ObligationClass.Unknown)?.sources ?? 0
	const shareAlike = present.has(ObligationClass.ShareAlike)

	const attribution =
		shareAlike ||
		present.has(ObligationClass.Attribution) ||
		present.has(ObligationClass.AttributionRequested) ||
		present.has(ObligationClass.AttributionRecorded)

	// A source counts under its most demanding class, so a class above attribution may hide a credit.
	// The union lists the classes the tally shows, and the notice lists every credit.
	const termsClasses = [
		[ObligationClass.UseRestriction, LicenseObligation.UseRestriction],
		[ObligationClass.NoticePassThrough, LicenseObligation.NoticePassThrough],
		[ObligationClass.Indemnity, LicenseObligation.Indemnity],
	] as const

	const counts = o.tally
		.filter((entry) => entry.sources)
		.map((entry) => `${entry.obligationClass} ${entry.sources.toLocaleString("en-US")}`)
		.join(", ")

	return {
		...base,
		status: unknown ? CheckStatus.Degraded : CheckStatus.OK,
		detail: `${o.license} · ${total.toLocaleString("en-US")} sources by obligation: ${counts}`,
		consequence: unknown
			? `${unknown.toLocaleString("en-US")} sources have terms the register has not established, so what they ask of you is unknown.`
			: null,
		license: {
			...license,
			// The union over the sources whose terms are read.
			// `recognized` is false while any source's terms are unknown.
			obligations: [
				...(attribution ? [LicenseObligation.Attribution] : []),
				...(shareAlike ? [LicenseObligation.ShareAlike] : []),
				...termsClasses.filter(([found]) => present.has(found)).map(([, obligation]) => obligation),
			],
			recognized: !unknown,
		},
	}
}

/**
 * Records the installation's standing refusal and what each layer on disk records against it.
 */
export interface ObligationPostureObservation {
	/**
	 * The classes `MAILWOMAN_DATA_POLICY` refuses.
	 */
	refuse: readonly ObligationRefusal[]
	/**
	 * Each layer on disk whose manifest was read, with the expression it records.
	 */
	layers: ReadonlyArray<{ subject: string; expression: string }>
	/**
	 * Layers on disk whose manifest couldn't be read.
	 *
	 * The posture reports them as unreadable rather than as satisfied.
	 */
	unreadable: readonly string[]
}

/**
 * Reports whether the layers on disk satisfy the installation's refusal of an obligation class.
 *
 * The check exists only when a refusal is set.
 * It reads the same manifests as the license lines above.
 *
 * It reports the identifier carrying the refused class, matching the behavior
 * of `mailwoman data pull --policy`.
 * The check is informational and never core.
 */
export function obligationPostureCheck(o: ObligationPostureObservation): DoctorCheck {
	const base = {
		id: "obligation-posture",
		label: "Obligation posture",
		core: false,
		consequence: null,
		fix: null,
		license: null,
	}

	const refusing = `refusing ${o.refuse.join(", ")}`

	const findings = o.layers.flatMap((layer) =>
		obligationFindings(layer.expression, o.refuse).map((finding) => `${layer.subject}: ${finding.reason}`)
	)

	if (findings.length) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail: `${refusing}: ${findings.length} finding(s) on disk — ${findings.join("; ")}`,
			consequence:
				"A layer on disk carries an obligation this installation declined. Reading from it takes the obligation on. " +
				"The geocode session refuses to start while an OpenStreetMap address-point database carrying it is on disk, " +
				"and `mailwoman data pull` refuses the bundle that carries it.",
			fix: "remove the layer, or update MAILWOMAN_DATA_POLICY",
		}
	}

	if (o.unreadable.length) {
		return {
			...base,
			status: CheckStatus.Degraded,
			detail:
				`${refusing}: ${o.layers.length} layer(s) on disk satisfy it, and ${o.unreadable.length} state no readable ` +
				`terms (${o.unreadable.join(", ")})`,
			consequence: "A layer that states no terms cannot be said to satisfy the refusal.",
		}
	}

	return {
		...base,
		status: CheckStatus.OK,
		detail: `${refusing}: ${o.layers.length} layer(s) on disk satisfy it`,
	}
}

// #endregion

// #region Aggregate

/**
 * Returns `0` when every core check is `ok`.
 * Returns `1` otherwise.
 *
 * Non-core checks, such as optional data layers, report gaps without failing the process.
 */
export function computeExitCode(checks: readonly DoctorCheck[]): number {
	return checks.some((c) => c.core && c.status !== CheckStatus.OK) ? 1 : 0
}

/**
 * Builds the report and its exit code from the ordered checks.
 */
export function assembleReport(checks: DoctorCheck[]): DoctorReport {
	return { checks, exitCode: computeExitCode(checks) }
}

/**
 * Returns the trimmed first line of an error message so each check stays on one line.
 */
function firstLine(message: string): string {
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- The message is in memory. The limit stops after the first segment.
	return message.split("\n", 1)[0]!.trim()
}

// #endregion
