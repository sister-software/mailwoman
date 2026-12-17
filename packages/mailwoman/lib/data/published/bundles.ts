// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The published data bundles: each bundle's artifacts, where the public bucket serves them, and their terms.
 */

import { ADMIN_GAZETTEER_VERSION } from "@mailwoman/browser-runtime/resources"
import { databaseRootPath } from "@mailwoman/core/data-root"
import { ServingRole } from "@mailwoman/core/layers"
import { summarizeLicense } from "@mailwoman/license/obligations"
import type { PathBuilderLike } from "path-ts"

import type { DataReleaseManifest } from "#data/catalog/release"

/**
 * Public artifact host.
 */
export const PUBLIC_BUCKET_BASE_URL = "https://public.mailwoman.post/mailwoman/"

/**
 * One downloadable file within a {@link DataBundle}.
 */
export interface BundleArtifact {
	/**
	 * Gives the object key relative to {@link PUBLIC_BUCKET_BASE_URL}.
	 */
	remotePath: string

	/**
	 * Gives the destination relative to the data root's `db/` directory.
	 * {@link bundleArtifactPath} resolves it. {@link resolveBundleArtifacts} rewrites
	 * a family-tagged path to its manifest-pinned version.
	 */
	localPath: string

	/**
	 * Reports whether the host publishes a `<remotePath>.md5` sidecar that `data pull` verifies against.
	 */
	md5Sidecar: boolean

	/**
	 * Records the surveyed size in bytes.
	 * Plans and progress output display it.
	 *
	 * `data status` without `--check-remote` compares the local file size against
	 * it exactly, so it must match the published file.
	 */
	approxBytes: number

	/**
	 * Names the release family of a per-state US database.
	 * The release manifest uses it to select the pinned version.
	 */
	family?: "address-points" | "interpolation"

	/**
	 * The SPDX expression this registry assigns to this artifact, where its sources differ from the bundle's.
	 *
	 * An artifact without one takes {@linkcode BundleRights.expression}.
	 * Like that field, it stands in only where the artifact's own `layer_manifest` couldn't be read.
	 */
	expression?: string

	/**
	 * ISO 3166-2 subdivision code (such as `US-CA` or `CA-ON`) for a subdivision-scoped artifact.
	 */
	subdivision?: string

	/**
	 * Lowercase subdivision suffix (such as `ca`), retained for `--only` filtering.
	 */
	stateSlug?: string
}

/**
 * Optional schema for checking publisher provenance in artifact data.
 */
export interface BundleSourceCensus {
	/**
	 * Names the table whose publisher stamps are tallied.
	 *
	 * The value is the per-record `address_point` table or the one-row `layer_manifest` table.
	 */
	table: "address_point" | "layer_manifest"

	/**
	 * Names the column holding the publisher stamp.
	 * A null value tallies as `unstamped`.
	 */
	column: "source"

	/**
	 * Reports whether a tally counts records (`per-row`) or the single manifest
	 * row of each artifact (`manifest`).
	 */
	shape: "per-row" | "manifest"

	/**
	 * Selects the family to census when a bundle mixes families.
	 * Artifacts from other families count as out of scope.
	 */
	family?: BundleArtifact["family"]
}

/**
 * Describes a bundle's licensing.
 *
 * It records who published the data, its terms, user obligations and open rights questions.
 */
export interface BundleRights {
	publishers: readonly string[]

	/**
	 * The SPDX expression the bundle's artifacts record in their own `layer_manifest`.
	 *
	 * When an artifact records no expression, this registry assigns one from the publishers' stated terms.
	 *
	 * A `LicenseRef-` identifies a grant without a resolved identifier.
	 * It reads as unresolved.
	 *
	 * `mailwoman data pull --policy` bases its decision on this field.
	 * Once the artifact is on disk, the command prints the artifact's own expression
	 * beside it so readers can see a disagreement.
	 */
	expression: string

	/**
	 * Lists the license terms.
	 * Sources with different terms receive separate entries.
	 */
	terms: readonly string[]

	/**
	 * Lists the obligations the operator must meet.
	 * They print as `you must:` lines.
	 */
	conditions: readonly string[]

	/**
	 * Lists open rights questions.
	 * They print as `unresolved:` lines.
	 */
	unresolved: readonly string[]

	/**
	 * The independent parts of a Collective Database, each under its own terms.
	 *
	 * Absent when the artifact holds no part with terms of its own.
	 * The data BOM lists each part as a nested component of the artifact.
	 */
	parts?: readonly BundlePart[]
}

/**
 * One independent part of a Collective Database: rows a reader can select,
 * under one license, that no other row of the file depends on.
 */
export interface BundlePart {
	/**
	 * A short name for the part, unique within its bundle.
	 */
	name: string
	publisher: string
	/**
	 * The SPDX expression governing the part.
	 */
	expression: string
	/**
	 * Which rows and tables make up the part.
	 */
	selects: string
	/**
	 * The credit the part's publisher asks for.
	 */
	attribution: string
	/**
	 * Where the part is offered by itself, such as an ODbL section 4.6 offer, when it is.
	 */
	offerURL?: string
}

/**
 * Downloadable data bundle.
 */
export interface DataBundle {
	name: string
	description: string
	artifacts: BundleArtifact[]

	rights: BundleRights

	/**
	 * Gives the artifact field that contains publisher stamps.
	 *
	 * The property is absent when the artifact has no publisher column.
	 */
	sourceCensus?: BundleSourceCensus

	/**
	 * `licensed` for a paid artifact that `data pull` fetches through the license worker with a token.
	 *
	 * Absent for a free bundle on the public bucket.
	 * Every bundle today is free.
	 */
	access?: "licensed"

	/**
	 * The scope entry a token must admit for this bundle, such as `tier:gb-streets`,
	 * and the name the worker's catalog serves it under.
	 * Set on a licensed bundle.
	 */
	tier?: string

	/**
	 * The ISO 3166-1 alpha-2 codes of the countries the bundle resolves further than the base tier does.
	 * The precision-ceiling statement reads it.
	 */
	countries?: readonly string[]

	/**
	 * The serving role of every artifact that identifies no {@link BundleArtifact.family}.
	 */
	role?: ServingRole

	/**
	 * Names of the bundles a query needs before this bundle's artifacts are consulted.
	 *
	 * A street tier is reached only after place resolution finds the region, so it needs the gazetteer.
	 */
	dependencies?: readonly string[]

	/**
	 * `selection` when `data pull` installs the bundle under `db/<role>/<artifact id>/` and activates
	 * it through `active.json`, because every reader of its roles consults the active selection.
	 *
	 * Absent when the bundle's readers still resolve only its conventional path,
	 * so `data pull` writes the artifact there as before.
	 */
	activation?: "selection"
}

/**
 * The serving role a bundle artifact's reader opens, or `null` when the registry records none.
 */
export function bundleArtifactRole(bundle: DataBundle, artifact: BundleArtifact): ServingRole | null {
	return artifact.family ?? bundle.role ?? null
}

const SUBDIVISION_PATH_COUNTRY = /(?:^|\/)(?:address-points|interpolation)-([a-z]{2})-([a-z0-9]+)(?:-|\.)/iu

/**
 * The ISO 3166-2 subdivision code of a subdivision-scoped artifact (such as `US-DC` or `CA-ON`),
 * or `null` for a whole-country or global artifact.
 *
 * Reads `artifact.subdivision` first, then derives `<CC>-<SUB>` from `bundle.countries`
 * or the artifact's path when only a legacy `stateSlug` is supplied.
 */
export function bundleArtifactSubdivision(
	artifact: BundleArtifact,
	bundle?: Pick<DataBundle, "countries">
): string | null {
	if (artifact.subdivision) {
		return artifact.subdivision.trim().toUpperCase()
	}

	if (!artifact.stateSlug) return null

	const slug = artifact.stateSlug.trim().toUpperCase()

	if (/^[A-Z]{2}-[A-Z0-9]+$/u.test(slug)) return slug

	const bundleCountry = bundle?.countries?.length === 1 ? bundle.countries[0]!.trim().toUpperCase() : null

	if (bundleCountry) {
		return `${bundleCountry}-${slug}`
	}

	const pathMatch = SUBDIVISION_PATH_COUNTRY.exec(artifact.localPath)

	if (pathMatch?.[1]) {
		return `${pathMatch[1].toUpperCase()}-${slug}`
	}

	return null
}

const US_INTERPOLATION_BUNDLE_VERSION = "2026-10-02"

const US_INTERPOLATION_DATABASE_SIZES: Record<string, number> = {
	ak: 27_258_880,
	al: 260_829_184,
	ar: 204_488_704,
	az: 211_460_096,
	ca: 794_341_376,
	co: 220_385_280,
	ct: 96_006_144,
	dc: 7_565_312,
	de: 29_622_272,
	fl: 522_002_432,
	ga: 371_814_400,
	hi: 13_447_168,
	ia: 197_267_456,
	id: 84_283_392,
	il: 380_829_696,
	in: 307_281_920,
	ks: 151_560_192,
	ky: 296_521_728,
	la: 168_333_312,
	ma: 166_559_744,
	md: 150_126_592,
	me: 87_293_952,
	mi: 312_545_280,
	mn: 274_706_432,
	mo: 311_136_256,
	ms: 178_659_328,
	mt: 89_899_008,
	nc: 520_089_600,
	nd: 78_532_608,
	ne: 105_988_096,
	nh: 58_322_944,
	nj: 169_963_520,
	nm: 85_282_816,
	nv: 71_282_688,
	ny: 323_432_448,
	oh: 412_696_576,
	ok: 166_379_520,
	or: 176_451_584,
	pa: 490_303_488,
	ri: 29_446_144,
	sc: 259_309_568,
	sd: 73_175_040,
	tn: 370_663_424,
	tx: 736_587_776,
	ut: 87_908_352,
	va: 377_995_264,
	vt: 59_269_120,
	wa: 272_322_560,
	wi: 188_428_288,
	wv: 121_982_976,
	wy: 38_330_368,
}

function usStreetArtifacts(): BundleArtifact[] {
	return Object.entries(US_INTERPOLATION_DATABASE_SIZES).map(([slug, approxBytes]) => ({
		remotePath: `street/us/${slug}/${US_INTERPOLATION_BUNDLE_VERSION}/interp.db`,
		localPath: `interpolation/interpolation-us-${slug}.db`,
		md5Sidecar: false,
		approxBytes,
		family: "interpolation",
		// `situs interpolation` reads no input but TIGER/Line edges and stamps this expression in its `layer_manifest`.
		expression: "LicenseRef-USGov-Public-Domain",
		subdivision: `US-${slug.toUpperCase()}`,
		stateSlug: slug,
	}))
}

/**
 * Retired bundle names that resolve to their current canonical bundle name.
 *
 * Kept so existing scripts, Dockerfiles, and CI workflows that call
 * `mailwoman data pull candidate` continue working after the rename to `places`.
 */
export const BUNDLE_ALIASES: Readonly<Record<string, string>> = {
	candidate: "places",
}

/**
 * Downloadable data bundles and their rights metadata.
 */
export const BUNDLES: Record<string, DataBundle> = {
	places: {
		name: "places",
		role: ServingRole.Candidate,
		activation: "selection",
		description:
			"Worldwide places and postal codes — administrative place resolution and postcode coverage across 244 countries.",
		artifacts: [
			{
				remotePath: `gazetteer/${ADMIN_GAZETTEER_VERSION}/candidate.db`,
				localPath: "wof/candidate.db",
				md5Sidecar: false,
				approxBytes: 5_107_081_216,
			},
		],
		rights: {
			publishers: [
				"Who's On First",
				"GeoNames",
				"Overture Maps Foundation, for its Divisions theme",
				"OpenStreetMap contributors, for the Northern Ireland postcode rows",
			],
			// The published artifact's own `layer_manifest.license`, read from the 2026-12-11a
			// artifact matching the bucket byte count on 2026-12-12.
			expression:
				"CC-BY-4.0 AND CDLA-Permissive-2.0 AND LicenseRef-Undeclared-Input AND LicenseRef-WhosOnFirst-Mixed AND ODbL-1.0 AND OGDL-Taiwan-1.0 AND OGL-UK-3.0",
			terms: [
				"Who's On First: Creative Commons Zero covers the format and structure, in those words, and the dataset is also a modification of existing open data whose sources carry their own terms. The text as retrieved on 2026-09-21 is archived at packages/corpus/data/licenses/whosonfirst-licenses.md.",
				"GeoNames: Creative Commons Attribution 4.0, the version its export readme names. Its about page names the license without a version. Both as retrieved on 2026-09-21, archived at packages/corpus/data/licenses/geonames-publication.md.",
				"Overture Maps Divisions: the Open Database License. Overture's attribution page gives its Divisions theme `License for theme: ODbL`, read 2026-09-25. The published 2026-12-11a artifact's own layer_manifest records `license = CC-BY-4.0 AND CDLA-Permissive-2.0 AND LicenseRef-Undeclared-Input AND LicenseRef-WhosOnFirst-Mixed AND ODbL-1.0 AND OGDL-Taiwan-1.0 AND OGL-UK-3.0`, derives from admin-global-priority@2026-12-01, and records 1,538,961 Overture rows across 1,023,252 places in `source_vintage`.",
				"OpenStreetMap, for the Northern Ireland postcode rows: the Open Database License, with the credit `© OpenStreetMap contributors` and https://www.openstreetmap.org/copyright. Those rows are an independent part of a collective database, so the license governs them and the rest of the file keeps its own terms. Read-only queries against the published artifact on 2026-10-17 found 9,514 Northern Ireland rows for 4,757 places, ids 9800000000000 to 9800000004756, whose names, coordinates and bounding boxes equal the rows of postalcode-ni-osm-2026-08-05.db. They carry region 0, population 0 and no importance or name role. No other row shares a name key or a coordinate with them, and they have no row in candidate_ancestor or candidate_interval. The step that adds them runs after every pass over the admin rows and reads no other row. They are published by themselves under the Open Database License, as the section 4.6 offer, at https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold. The 22 Prague district rows from GeoNames share the ids 9800000000000 to 9800000000021 with them because both builders used one id base at the build revision 2b9894111, and they are excluded from that dataset by country and placetype.",
			],
			conditions: [
				"Link back to the Who's On First license. Its own text makes the link required and crediting the project recommended, which is the one place those two differ.",
				"Attribute GeoNames.",
				"Credit OpenStreetMap contributors for the Northern Ireland postcode rows, and keep the Open Database License on those rows and on any database derived from them.",
				"Credit `© OpenStreetMap contributors, Overture Maps Foundation` for the Overture Divisions part, and keep the Open Database License on that part and on any database derived from it. The served 2026-12-11a candidate gazetteer carries the `overture_wof_match` table and is a Collective Database: its Overture Divisions part, the rows with ids 8000000000000 to 8999999999999 and that table, is independent, and the rest of the file keeps its sources' own terms. An earlier candidate gazetteer without that table is a Derivative Database of Overture Divisions under the Open Database License 1.0 as a whole, because its Overture rows share its ancestry and importance passes with the other sources' rows.",
			],
			parts: [
				{
					name: "overture-divisions",
					publisher: "Overture Maps Foundation",
					expression: "ODbL-1.0",
					selects:
						"the rows whose spr_id is 8000000000000 to 8999999999999 in candidate, candidate_ancestor and candidate_interval, and the overture_wof_match table, in a file that carries that table",
					attribution: "© OpenStreetMap contributors, Overture Maps Foundation",
					offerURL: "https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions",
				},
				{
					name: "osm-ni-postcode",
					publisher: "OpenStreetMap contributors",
					expression: "ODbL-1.0",
					selects:
						"the Northern Ireland postalcode rows whose spr_id is 9800000000000 to 9849999999999, less the 22 Prague district rows that share the range in the build at revision 2b9894111",
					attribution: "© OpenStreetMap contributors",
					offerURL: "https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold",
				},
			],
			unresolved: [
				"Which Overture Divisions release reached the 2026-12-11a artifact, and the terms of the 22 undeclared postcode and locality inputs recorded in its manifest (`LicenseRef-Undeclared-Input`).",
				"Which Overture record each of those places came from. The admin build's Overture step wrote a concordance under `wd:id` alone and discards the GERS id, so no row here can be traced back to its Overture division. That bears on whether an alteration file is producible.",
				"Which upstream project each row's name came from. Who's On First records a geometry source per record and the corpus adapters read none of it — see docs/engineering/reference/artifact-rights-inventory.mdx.",
				"Whether the Ordnance Survey notice in Who's On First's source list reaches any row in this bundle. The list names Ordnance Survey of Northern Ireland under Open Government Licence v3.0 and Ordnance Survey Ireland under its own portal terms, and names Royal Mail nowhere.",
				"Which of the 102 sources the Who's On First list names contributed to a given record. The list was generated 2020-02-21 and the dataset has moved since, so it is evidence of what contributed up to that date.",
			],
		},
	},
	poi: {
		name: "poi",
		role: ServingRole.POI,
		activation: "selection",
		// country-branch: the countries the published POI build covers.
		// The layer manifest's coverage would replace it.
		countries: ["US", "CA", "MX", "FR"],
		description: "Overture-places POI layer, covering the United States, Canada, Mexico and France.",
		artifacts: [
			{
				remotePath: "poi/2026-07-20a/poi.db",
				localPath: "poi/poi.db",
				md5Sidecar: false,
				approxBytes: 3_889_184_768,
			},
		],
		rights: {
			publishers: ["Overture Maps Foundation"],
			// The artifact's own `layer_manifest.license`, measured on the lab host's copy 2026-09-27.
			expression: "CDLA-Permissive-2.0",
			terms: [
				"Overture Places theme: CDLA-Permissive-2.0. The text as retrieved on 2026-09-21 is archived at packages/corpus/data/licenses/cdla-permissive-2.0.md.",
			],
			conditions: [
				"Supply the text of the agreement with the data if you share it. That is the condition §2.1 states on sharing, and it asks for the agreement rather than for a contributor's name.",
				"Nothing is required of a model trained on these rows. §3.1 states the agreement imposes no restriction or obligation on Results, and §5.4 defines Results to include machine learning models.",
			],
			unresolved: [
				"Which upstream projects the Overture Places theme drew each row from, and what each of those requires. §3.1 is a statement about this agreement and reaches no other source's terms.",
			],
		},
		sourceCensus: { table: "layer_manifest", column: "source", shape: "manifest" },
	},
	fr: {
		name: "fr",
		role: ServingRole.AddressPoints,
		activation: "selection",
		dependencies: ["places"],
		countries: ["FR"],
		description:
			"French national rooftop address-point database (BAN), with situs points only and no interpolation tier.",
		artifacts: [
			{
				remotePath: "street/fr/2026-07-10/situs.db",
				localPath: "ban/address-points-fr.db",
				md5Sidecar: false,
				approxBytes: 6_952_509_440,
			},
		],
		rights: {
			publishers: ["DINUM and IGN, for Base Adresse Nationale"],
			// Assigned from the elected half of BAN's dual grant.
			// The lab host's copy of the artifact has no `layer_manifest`, measured 2026-09-27.
			expression: "etalab-2.0",
			terms: [
				"Licence Ouverte 2.0, the attribution-only half of BAN's dual grant. The text as retrieved on 2026-09-21 is archived at packages/corpus/data/licenses/licence-ouverte-2.0.md.",
			],
			conditions: [
				"Name the source, at minimum the licensor, and the date of the last update — the condition the license states in those words.",
				"Do not suggest the licensor endorses the use.",
			],
			unresolved: [
				"Whether the election of the attribution-only half binds a redistributor of this database, since BAN is dual-licensed and the other half carries share-alike.",
			],
		},
		sourceCensus: { table: "address_point", column: "source", shape: "per-row" },
	},
	us: {
		name: "us",
		activation: "selection",
		dependencies: ["places"],
		countries: ["US"],
		description:
			"US national street interpolation tier — per-state TIGER/Line range interpolation databases. " +
			"Use --only <slug> to pull a single state.",
		artifacts: usStreetArtifacts(),
		rights: {
			publishers: ["United States Census Bureau, for the TIGER/Line interpolation databases"],
			// `situs interpolation` reads no input but TIGER/Line edges and stamps this expression in its `layer_manifest`.
			expression: "LicenseRef-USGov-Public-Domain",
			terms: ["TIGER/Line: a work of the United States Government, which carries no copyright under 17 U.S.C. § 105."],
			conditions: [
				"No copyright restriction applies under 17 U.S.C. § 105. The Census Bureau asks users to cite the U.S. Census Bureau as the source of TIGER/Line shapefiles.",
			],
			unresolved: [],
		},
	},
}

/**
 * Resolve a typed bundle name (or retired alias such as `candidate`) to its canonical bundle name.
 */
export function resolveBundleName(
	name: string,
	registry: Readonly<Record<string, DataBundle>> = BUNDLES,
	aliases: Readonly<Record<string, string>> = BUNDLE_ALIASES
): string {
	if (Object.hasOwn(registry, name)) return name

	const target = Object.hasOwn(aliases, name) ? aliases[name] : undefined

	if (target && Object.hasOwn(registry, target)) return target

	return name
}

/**
 * Look up a bundle by canonical name or retired alias, reporting which alias matched if any.
 */
export function resolveBundle(
	name: string,
	registry: Readonly<Record<string, DataBundle>> = BUNDLES,
	aliases: Readonly<Record<string, string>> = BUNDLE_ALIASES
): { name: string; bundle: DataBundle | null; aliasUsed: string | null } {
	const canonical = resolveBundleName(name, registry, aliases)
	const bundle = Object.hasOwn(registry, canonical) ? registry[canonical]! : null

	return {
		name: canonical,
		bundle,
		aliasUsed: bundle && canonical !== name ? name : null,
	}
}

/**
 * The obligations an SPDX expression implies, for a terminal line.
 */
function describeExpression(expression: string): string {
	const summary = summarizeLicense(expression)
	const obligations = summary.obligations.length ? summary.obligations.join(", ") : "none recorded"

	return summary.unrecognized.length
		? `${expression} — obligations: ${obligations}; ${summary.unrecognized.join(", ")} resolve(s) to no recorded obligations`
		: `${expression} — obligations: ${obligations}`
}

/**
 * Format publishers, terms, conditions, unresolved rights questions
 * and the recorded expression for terminal output.
 *
 * The prose contains publisher names and conditions no manifest holds.
 * The expression line states the implication of {@link BundleRights.expression}.
 *
 * A pull uses it to decide when the artifact isn't yet on disk.
 */
export function describeBundleRights(bundle: DataBundle): string[] {
	const { rights } = bundle

	return [
		`published by ${rights.publishers.join("; ")}`,
		...rights.terms.map((line) => `terms: ${line}`),
		...rights.conditions.map((line) => `you must: ${line}`),
		...rights.unresolved.map((line) => `unresolved: ${line}`),
		`recorded expression: ${describeExpression(rights.expression)}`,
	]
}

/**
 * Format an obligation token (such as `share_alike`) as readable English (`share-alike`).
 */
function formatObligation(obligation: string): string {
	return obligation.replaceAll("_", "-")
}

/**
 * Short human-readable license header for default terminal output.
 *
 * Keeps standard SPDX identifiers and readable obligation names.
 * Moves internal `LicenseRef-*` markers and unrecognized-token notices behind `--terms`.
 */
function describeBriefExpression(expression: string): string {
	const summary = summarizeLicense(expression)
	const obligations = summary.obligations.map(formatObligation)

	const standardIDs = expression
		.split(/\s+(?:AND|OR)\s+/u)
		.map((token) => token.replaceAll(/[()]/gu, "").trim())
		.filter((token) => token.length > 0 && !token.startsWith("LicenseRef-"))

	const label = obligations.length ? obligations.join(", ") : "permissive"

	if (standardIDs.length) {
		return `${label} (${standardIDs.join(", ")})`
	}

	return `${label} (${expression})`
}

/**
 * The short form of a bundle's rights that a pull prints by default.
 */
export interface BundleRightsSummary {
	/**
	 * The recorded expression with the obligations it implies, as {@link describeBundleRights} writes it.
	 */
	license: string
	/**
	 * Concise, human-readable obligations and standard SPDX identifiers for default terminal output.
	 */
	brief: string
	/**
	 * Human-readable obligation labels derived from the recorded expression.
	 */
	obligations: string[]
	publishers: readonly string[]
	/**
	 * The first sentence of each condition.
	 *
	 * The rest of a condition explains it and prints with the full terms.
	 */
	conditions: string[]
	unresolvedCount: number
}

/**
 * The first sentence of `text`: up to the first full stop followed by whitespace and a capital letter.
 */
function leadSentence(text: string): string {
	return text.split(/(?<=\.)\s+(?=[A-Z])/u, 1)[0] ?? text
}

/**
 * Shorten a bundle's rights to its license, publishers, the first sentence of each
 * condition, and the number of unresolved questions.
 *
 * The full prose remains in {@link describeBundleRights}.
 */
export function summarizeBundleRights(bundle: DataBundle): BundleRightsSummary {
	const { rights } = bundle
	const parsed = summarizeLicense(rights.expression)

	return {
		license: describeExpression(rights.expression),
		brief: describeBriefExpression(rights.expression),
		obligations: parsed.obligations.map(formatObligation),
		publishers: rights.publishers,
		conditions: rights.conditions.map(leadSentence),
		unresolvedCount: rights.unresolved.length,
	}
}

/**
 * The license data found for one bundle artifact on this machine.
 */
export interface ArtifactTermsObservation {
	path: string
	/**
	 * `absent` means the file isn't on disk.
	 *
	 * `unmanifested` means it has no `layer_manifest`.
	 * `unreadable` means opening it failed.
	 * `recorded` means the manifest was read.
	 */
	state: "absent" | "unmanifested" | "unreadable" | "recorded"
	tier?: string
	license?: string
	error?: string
}

/**
 * Format what the bundle's artifacts on disk record, beside what the registry records.
 *
 * Artifacts are grouped by their recorded values, so a bundle of a hundred files
 * prints a line per distinct answer rather than per file.
 * A difference between an artifact's expression and the registry's expression
 * is the finding this report prints.
 *
 * The artifact is authoritative for its expression.
 */
export function describeArtifactTerms(bundle: DataBundle, observations: readonly ArtifactTermsObservation[]): string[] {
	const groups = new Map<string, { count: number; example: ArtifactTermsObservation }>()

	for (const observation of observations) {
		const key = [observation.state, observation.tier ?? "", observation.license ?? "", observation.error ?? ""].join(
			"\0"
		)

		const group = groups.get(key)

		if (group) {
			group.count++
		} else {
			groups.set(key, { count: 1, example: observation })
		}
	}

	const lines: string[] = []

	for (const { count, example } of groups.values()) {
		const subject = count === 1 ? example.path : `${count} artifacts, such as ${example.path}`

		switch (example.state) {
			case "absent":
				lines.push(`not on disk: ${subject}; the recorded expression above is what a pull would take on`)

				break
			case "unmanifested":
				lines.push(`on disk: ${subject} carries no layer_manifest, so it states no terms of its own`)

				break
			case "unreadable":
				lines.push(`on disk: ${subject} could not be read: ${example.error}`)

				break
			case "recorded": {
				const license = example.license ?? ""

				lines.push(
					`on disk: ${subject} records tier ${example.tier ?? "absent"}, license ${describeExpression(license)}`
				)

				if (license !== bundle.rights.expression) {
					lines.push(
						`disagreement: the artifact records ${license || "no expression"} while this registry records ` +
							`${bundle.rights.expression}; the artifact is the authority for what it carries`
					)
				}
			}
		}
	}

	return lines
}

/**
 * Resolve an artifact URL against the public bucket or a compatible mirror.
 */
export function artifactURL(artifact: BundleArtifact, baseURL: string = PUBLIC_BUCKET_BASE_URL): string {
	const base = baseURL.endsWith("/") ? baseURL : `${baseURL}/`

	return `${base}${artifact.remotePath}`
}

/**
 * Rewrites family-tagged subdivision artifacts to the local paths of the versions
 * pinned in `manifest`, leaving other artifacts unchanged.
 */
export function resolveBundleArtifacts(bundle: DataBundle, manifest: DataReleaseManifest | null): BundleArtifact[] {
	return bundle.artifacts.map((artifact) => {
		if (!artifact.family) return artifact

		const subdivision = bundleArtifactSubdivision(artifact, bundle)

		if (!subdivision) return artifact

		const version = manifest?.[artifact.family]

		if (!version) return artifact

		const slug = subdivision.toLowerCase()

		return {
			...artifact,
			localPath: `${artifact.family}/${artifact.family}-${slug}-${version}.db`,
		}
	})
}

/**
 * Resolve an artifact's local path under the data root's `db/` directory.
 */
export function bundleArtifactPath(dataRoot: PathBuilderLike, artifact: BundleArtifact): string {
	return databaseRootPath(dataRoot)(artifact.localPath).toString()
}

/**
 * Filters artifacts to those whose remote or local path contains `only` or whose state
 * slug equals it, case-insensitively, returning all artifacts when `only` is absent.
 */
export function filterArtifacts(artifacts: readonly BundleArtifact[], only: string | null): BundleArtifact[] {
	if (!only) return [...artifacts]

	const needle = only.toLowerCase()

	return artifacts.filter(
		(a) =>
			a.remotePath.toLowerCase().includes(needle) ||
			a.localPath.toLowerCase().includes(needle) ||
			a.subdivision?.toLowerCase() === needle ||
			a.stateSlug?.toLowerCase() === needle
	)
}

/**
 * Local artifact state used by the pure {@link needsDownload} check.
 */
export interface LocalArtifactState {
	exists: boolean
	sizeBytes?: number
	md5?: string
}

/**
 * Remote size and optional MD5 metadata.
 */
export interface RemoteArtifactState {
	contentLength?: number
	md5?: string
}

/**
 * Decides whether an artifact needs downloading.
 *
 * It compares MD5 when the remote has one and compares size otherwise.
 *
 * It returns `false` when neither can be compared, so callers should report
 * that the artifact was not verified.
 */
export function needsDownload(local: LocalArtifactState, remote: RemoteArtifactState): boolean {
	if (!local.exists) return true

	if (remote.md5) {
		return local.md5 !== remote.md5
	}

	if (remote.contentLength && local.sizeBytes) {
		return local.sizeBytes !== remote.contentLength
	}

	return false
}
