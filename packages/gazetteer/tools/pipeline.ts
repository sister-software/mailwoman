// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The candidate-gazetteer build → promote → publish pipeline, as reusable functions the `mailwoman
 * gazetteer` commands compose.
 *
 * The steps that add a source's places and the build itself reuse the canonical package functions.
 * The CLI and standalone scripts share one implementation.
 *
 * A future `build-unified-wof --geonames-countries` will use it too.
 * `publish` uses the same TypeScript R2 publisher as the standalone release tool
 * and bumps the demo's `ADMIN_GAZETTEER_VERSION`; the demo resource file is the
 * only repo-coupled path, so callers pass it in.
 */

import { LicensePolicy, licenseVerdict } from "@mailwoman/license/policy"
import { refusalsForPublication } from "@mailwoman/license/publication"
import { dataRootPath, wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statLink } from "@mailwoman/platform-node/fs/readers/stat"
import {
	createSymbolicLink,
	makeDirectories,
	removePath,
	removePathIfPresent,
	writeLocalFile,
} from "@mailwoman/platform-node/fs/writers"
import { repoRootPath, repoRootPathBuilder } from "@mailwoman/platform-node/paths"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
// resolver-wof-sqlite's runtime modules are imported inside the functions that use them,
// because `mailwoman --help` imports every command and a module-level value import
// would evaluate the resolver's module graph on that path.
import type { BuildCandidateResult } from "@mailwoman/resolver-wof-sqlite/build/candidate"
import type { CapitalPoint } from "@mailwoman/resolver-wof-sqlite/candidate/capitals"
import type { CandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import type { CandidateOutcomeInputs } from "@mailwoman/resolver-wof-sqlite/candidate/outcomes"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import type { ResolvedImportance } from "@mailwoman/resolver-wof-sqlite/schema/importance-source"
import { createPhaseClock, isoDate, type PhaseTiming } from "@mailwoman/sdk/values/time"
import { recoverInterruptedBuilds, sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { probeManifest } from "mailwoman/data/catalog/inventory"
import { resolvePath, resolvePathBuilder, type PathBuilderLike } from "path-ts"

import {
	candidateLayerManifest,
	tallyRowsBySource,
	type InputTerms,
	inputsRefusingPublication,
	readInputTerms,
} from "#tools/pipeline/manifest/candidate-manifest"
import { emitCoverageManifest } from "#tools/pipeline/manifest/coverage-manifest"
import { buildSHA, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import { resolveDefaultBoundariesPath } from "#tools/pipeline/staging/assign-wof"
import { publishToPublicBucket } from "#tools/publish/public-bucket"
import { resolveWOFRepo } from "#whosonfirst/extract-repo"
import { OUTCOMES_REPO } from "#whosonfirst/outcomes/definition"
import { readPinnedOutcomeSpec } from "#whosonfirst/outcomes/read"

/**
 * The canonical postcode-database set (filenames under `<data-root>/db/wof/`);
 * missing databases are skipped rather than fatal.
 *
 * Every member is spelled `postalcode-` so the candidate-table builder
 * and build tooling recognize it as a postcode `spr` database.
 * The `postcode-locality-<cc>.db` family holds a `postcode_locality` relation table
 * and no `spr`, so it is kept distinct from the place databases.
 *
 * `postalcode-ni-osm.db` is ODbL and is never published, so on every machine but the one
 * that built it the `pathExists` filter in {@link resolvePostcodeDatabases} removes it.
 */
export const DEFAULT_POSTCODE_DATABASES = [
	"postalcode-us.db",
	"postalcode-intl.db",
	"postalcode-geonames-intl.db",
	// GB via OS Code-Point Open under OGL v3, covering England, Scotland and Wales only.
	// Northern Ireland is excluded from every permissive UK grant.
	"postalcode-gb-codepoint.db",
	// Northern Ireland (BT), the hole Code-Point Open leaves.
	// A miss on a BT code means not attested in OSM rather than that the code doesn't exist.
	// ODbL 1.0 is share-alike, so this artifact is never published, and the candidate
	// build adds it only under `includeBuildLocalInputs`.
	"postalcode-ni-osm.db",
	// Japan's 7-digit codes from WOF.
	// The candidate build skips the 48,216 rows whose coordinates equal the 0,0 unlocated sentinel.
	"postalcode-jp.db",
	// India Post PIN codes under LicenseRef-GODL-India, placed ahead of `postalcode-geonames-tail.db`
	// so `buildCandidateTable` supersedes GeoNames IN rows without shifting positional IDs for IO..ZA.
	"postalcode-in-indiapost.db",
	// The GeoNames-postal tail database: ten countries in ingest order.
	"postalcode-geonames-tail.db",
	"postalcode-ca-overture.db",
	...["at", "be", "ch", "cz", "dk", "es", "fi", "hr", "lt", "lu", "lv", "no", "pl", "pt", "si", "sk"].map(
		(cc) => `postalcode-${cc}-overture.db`
	),
	// Singapore: a six-digit postcode identifies one building, so the per-postcode
	// Overture centroid answers at rooftop grade.
	"postalcode-sg-overture.db",
]

/**
 * Resolve the canonical postcode-database filenames to absolute paths, keeping only those present.
 */
export async function resolvePostcodeDatabases(
	databases: readonly string[] = DEFAULT_POSTCODE_DATABASES,
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<string[]> {
	const paths: string[] = []

	for (const database of databases) {
		const path = wofDatabaseRoot(dataRoot)(database)

		if (await pathExists(path)) {
			paths.push(path.toString())
		}
	}

	return paths
}

/**
 * Locality databases the candidate build adds by default, existence-filtered like the postcode set.
 * A machine without one builds without it.
 */
export const DEFAULT_LOCALITY_DATABASES: readonly string[] = [
	"localities-nz-linz.db",
	// The Prague municipal districts, the missing locality half of the CZ pair rung.
	"localities-cz-districts.db",
	// Taiwan's 鄉鎮市區 from the civil-affairs address register, each row carrying its 縣市's WOF
	// region as an `ancestors` row so the candidate build stamps the region scope. The admin artifact's own
	// copies of the tier are unusable for a Han query.
	"localities-tw-districts.db",
	// French communes missing from Who's On First (post-2016 communes nouvelles and ceased
	// or territory-misfiled DOM-TOM communes), built from Base Adresse Nationale under etalab-2.0.
	"localities-fr-ban.db",
]

/**
 * Resolve the conventional locality databases present on this machine.
 */
export async function resolveLocalityDatabases(
	databases: readonly string[] = DEFAULT_LOCALITY_DATABASES,
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<string[]> {
	const paths: string[] = []

	for (const database of databases) {
		const path = wofDatabaseRoot(dataRoot)(database)

		if (await pathExists(path)) {
			paths.push(path.toString())
		}
	}

	return paths
}

/**
 * The importance build for `adminDB`, through `resolveImportanceForAdmin`,
 * with a refusal raised as a `CommandError` that also offers `--skip-importance`.
 */
async function candidateImportance(
	adminDB: PathBuilderLike,
	importanceDB: PathBuilderLike | undefined
): Promise<ResolvedImportance> {
	const { ImportanceSourceError, resolveImportanceForAdmin } =
		await import("@mailwoman/resolver-wof-sqlite/schema/importance-source")

	try {
		return await resolveImportanceForAdmin(adminDB, importanceDB)
	} catch (error) {
		if (error instanceof ImportanceSourceError) {
			throw new CommandError(
				`buildCandidate: ${error.message} Pass --skip-importance to build an empty importance column instead.`
			)
		}

		throw error
	}
}

export interface BuildOptions {
	/**
	 * Admin DB to build the candidate from.
	 * The admin build has already added GeoNames places to it.
	 */
	adminDB: PathBuilderLike
	/**
	 * Candidate-DB output path.
	 */
	out: PathBuilderLike
	/**
	 * Absolute paths of the postcode databases whose rows the build adds.
	 *
	 * @defaultValue {@link resolvePostcodeDatabases}
	 */
	postcodeDatabases?: readonly string[]
	/**
	 * Absolute paths of the locality databases whose rows the build adds
	 * (default {@link resolveLocalityDatabases} — today the linz-derived NZ suburb
	 * database, when the machine holds it).
	 *
	 * Same tolerate-and-degrade shape as the postcode databases.
	 */
	localityDatabases?: readonly string[]
	/**
	 * Score source for the `importance` column, an importance build stamped with the admin database's md5.
	 *
	 * Pass `false` to build the column empty on purpose.
	 *
	 * @defaultValue The importance build `resolveImportanceForAdmin` finds for `adminDB`.
	 */
	importanceDB?: string | false
	/**
	 * Rank each unmeasured place by the importance build's population
	 * estimate (`mailwoman gazetteer importance --sub-locality-estimates`).
	 *
	 * @defaultValue false
	 */
	populationEstimates?: boolean
	/**
	 * Add the rows of a database whose own tier permits no publication, for a gazetteer built for local use.
	 *
	 * Off by default, so a build that could reach a publish adds only databases whose tier allows it.
	 * The manifest records the count of such databases the build added, as `build-local-inputs`.
	 */
	includeBuildLocalInputs?: boolean
	/**
	 * Drop contributing postcode and locality databases whose recorded license imposes a
	 * share-alike obligation (such as `postalcode-ni-osm.db` under `ODbL-1.0`), and refuse
	 * an admin database whose recorded license imposes share-alike or is undeclared.
	 *
	 * Off by default.
	 */
	excludeShareAlikeInputs?: boolean
	/**
	 * The repositories root holding the `whosonfirst-outcomes` clone whose committed
	 * compiled spec the outcome tables are built from.
	 * Pass `false` to build without outcome tables.
	 *
	 * A host without the clone builds without them and reports the missing clone through `onProgress`.
	 *
	 * @defaultValue {@linkcode wofReposPath}
	 */
	outcomesReposRoot?: PathBuilderLike | false
	/**
	 * Optional landmarks database whose Wikidata sitelink counts populate `candidate_sitelinks`.
	 * Pass `false` to build without sitelinks.
	 *
	 * @defaultValue `<data-root>/db/poi/landmarks.db` when present on disk.
	 */
	landmarksDB?: PathBuilderLike | false
	/**
	 * Optional polygon sidecar database (`wof-polygons.db` or `wof-polygons-world*.db`)
	 * used to discover secondary county ancestors for multi-county localities.
	 *
	 * Pass `false` to skip polygon-based secondary county discovery.
	 *
	 * @defaultValue `<data-root>/db/wof/wof-polygons.db` or latest `wof-polygons-world*.db` when present.
	 */
	boundariesDB?: PathBuilderLike | false
	/**
	 * Key folds applied to `candidate.name_key` and recorded in `candidate_key_fold`.
	 * Readers apply the recorded folds to query keys.
	 *
	 * @defaultValue `[CandidateKeyFold.ArabicLetterVariants]`
	 */
	keyFolds?: readonly CandidateKeyFold[]
	onProgress?: (phase: string, message: string) => void
}

/**
 * The outcome inputs for a candidate build, or `null` when they're switched off or not cloned.
 */
async function candidateOutcomes(opts: BuildOptions): Promise<CandidateOutcomeInputs | null> {
	if (opts.outcomesReposRoot === false) return null

	const reposRoot = opts.outcomesReposRoot ?? wofReposPath()
	const repo = await resolveWOFRepo(reposRoot, OUTCOMES_REPO.name)

	if (!repo) {
		opts.onProgress?.(
			"outcomes",
			`${OUTCOMES_REPO.name} isn't cloned under ${reposRoot.toString()}; the candidate gets no outcome tables`
		)

		return null
	}

	const { spec, pin } = readPinnedOutcomeSpec(repo)

	opts.onProgress?.("outcomes", `${spec.definitions.length} outcome kinds at ${pin.revision} (sha256 ${pin.sha256})`)

	return { spec, pin, geonamesDir: dataRootPath("geonames") }
}

/**
 * The message a build stops with when a contributing database's own tier permits no publication.
 */
function buildLocalRefusalMessage(refusing: readonly InputTerms[]): string {
	const lines = refusing.map(
		(input) => `  ${input.path} (${input.name}) tier ${input.tier}, recorded in ${input.recordedIn}`
	)

	return (
		`buildCandidate: ${refusing.length} contributing database(s) record a tier that permits no publication:\n${lines.join("\n")}\n` +
		`Their rows would leave inside the candidate while the file itself stays behind. Pass includeBuildLocalInputs ` +
		`(mailwoman gazetteer build candidate --include-build-local) to build a gazetteer for local use, or leave ` +
		`them out of the database list.`
	)
}

/**
 * Build the byte-range candidate gazetteer from an admin DB + postcode databases.
 *
 * The FTS5-trigram fuzzy index and the coverage manifest
 * (the artifact's own hard-filter coverage record + guard-B bboxes) are baked in before the seal.
 */
export async function buildCandidate(
	options: BuildOptions
): Promise<BuildCandidateResult & { phaseSeconds: PhaseTiming[] }> {
	const [{ buildCandidateTable }, { CandidateKeyFold }] = await Promise.all([
		import("@mailwoman/resolver-wof-sqlite/build/candidate"),
		import("@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"),
	])

	const clock = createPhaseClock()

	// Every progress line also marks its phase on the clock.
	// The result reports each phase's time.
	const opts: BuildOptions = {
		...options,
		onProgress: (phase, message) => {
			clock.mark(phase)
			options.onProgress?.(phase, message)
		},
	}

	// `false` is the caller choosing an empty column.
	// Every other value resolves to the importance build stamped with this admin database's md5, or refuses.
	const importance = opts.importanceDB === false ? null : await candidateImportance(opts.adminDB, opts.importanceDB)

	if (importance) {
		opts.onProgress?.("importance", `${importance.path} (md5 ${importance.md5}) matches admin ${opts.adminDB}`)
	}

	// Include the committed capitals reference in the artifact so `capital_tier` works for
	// npm consumers who pulled candidate.db (published packages do not ship the repo file).
	const capitalsPath = repoRootPathBuilder("data", "gazetteer", "capitals-v1.json")

	const capitals = (await pathExists(capitalsPath))
		? (await readLocalJSONFile<{ entries?: CapitalPoint[] }>(capitalsPath)).entries
		: null

	let postcodeDatabases = [...(opts.postcodeDatabases ?? (await resolvePostcodeDatabases()))]
	let localityDatabases = [...(opts.localityDatabases ?? (await resolveLocalityDatabases()))]

	const readAllInputTerms = () =>
		Promise.all([...postcodeDatabases, ...localityDatabases].map((path) => readInputTerms(path)))

	let inputTerms = await readAllInputTerms()

	if (opts.excludeShareAlikeInputs) {
		const adminTerms = await readInputTerms(opts.adminDB)

		if (adminTerms.error) {
			throw new CommandError(
				`buildCandidate: could not read admin database terms at ${opts.adminDB}: ${adminTerms.error}`
			)
		}

		if (!adminTerms.license) {
			throw new CommandError(
				`buildCandidate: admin database ${opts.adminDB} declares no license, so --exclude-share-alike cannot verify it is share-alike-free.`
			)
		}

		if (licenseVerdict(adminTerms.license, LicensePolicy.ShareAlikeFree).refusal) {
			throw new CommandError(
				`buildCandidate: admin database ${opts.adminDB} records share-alike license "${adminTerms.license}". ` +
					"Rebuild the admin gazetteer with `mailwoman gazetteer build admin --no-overture` before building a share-alike-free candidate."
			)
		}

		const droppedShareAlike = new Set<string>()
		const undeclaredInputs: InputTerms[] = []

		for (const terms of inputTerms) {
			if (terms.error || !terms.license) {
				undeclaredInputs.push(terms)

				continue
			}

			if (licenseVerdict(terms.license, LicensePolicy.ShareAlikeFree).refusal) {
				droppedShareAlike.add(terms.path)
			}
		}

		if (undeclaredInputs.length) {
			const detail = undeclaredInputs
				.map((input) => `  ${input.path} (${input.name}): ${input.error ?? "no license recorded"}`)
				.join("\n")

			throw new CommandError(
				`buildCandidate: ${undeclaredInputs.length} contributing database(s) record no verifiable license under --exclude-share-alike:\n${detail}`
			)
		}

		if (droppedShareAlike.size) {
			const droppedNames = inputTerms
				.filter((terms) => droppedShareAlike.has(terms.path))
				.map((terms) => `${terms.name} (${terms.license})`)
				.join(", ")

			opts.onProgress?.("input-terms", `excluding ${droppedShareAlike.size} share-alike database(s): ${droppedNames}`)

			postcodeDatabases = postcodeDatabases.filter((path) => !droppedShareAlike.has(path))
			localityDatabases = localityDatabases.filter((path) => !droppedShareAlike.has(path))
			inputTerms = inputTerms.filter((terms) => !droppedShareAlike.has(terms.path))
		}
	}

	// Each contributing database's own tier decides whether its rows may enter
	// a gazetteer that could be published.
	// A database that states no tier is reported rather than refused.
	// Its undeclared grant refuses publication of the entire candidate.
	const refusing = inputsRefusingPublication(inputTerms)
	const unstated = inputTerms.filter((input) => input.tier === null)

	if (unstated.length) {
		opts.onProgress?.(
			"input-terms",
			`${unstated.length} of ${inputTerms.length} contributing databases state no tier: ${unstated.map((input) => input.name).join(", ")}`
		)
	}

	if (refusing.length) {
		if (!opts.includeBuildLocalInputs) {
			throw new CommandError(buildLocalRefusalMessage(refusing))
		}

		opts.onProgress?.(
			"input-terms",
			`adding ${refusing.length} database(s) whose tier permits no publication, as asked: ` +
				refusing.map((input) => `${input.name} (${input.tier})`).join(", ")
		)
	}

	// The build writes a temporary file and swaps it in once sealed.
	// `candidate.db` links to the output, so a reader never opens a half-built gazetteer,
	// and a failed build leaves the previous one in place.
	const tmp = `${opts.out}.tmp-${process.pid}`

	await recoverInterruptedBuilds(opts.out)

	const outcomes = await candidateOutcomes(opts)

	const defaultLandmarksPath = dataRootPath("db", "poi", "landmarks.db")

	const landmarksDBPath =
		opts.landmarksDB === false
			? undefined
			: opts.landmarksDB
				? opts.landmarksDB.toString()
				: (await pathExists(defaultLandmarksPath))
					? defaultLandmarksPath.toString()
					: undefined

	const boundariesPath =
		opts.boundariesDB === false
			? undefined
			: opts.boundariesDB
				? opts.boundariesDB.toString()
				: await resolveDefaultBoundariesPath(wofDatabaseRoot(dataRootPath()), { allowBboxOnly: true })

	try {
		const result = await buildCandidateTable({
			...(outcomes ? { outcomes } : {}),
			...(landmarksDBPath ? { landmarksDBPath } : {}),
			...(boundariesPath ? { boundaries: boundariesPath } : {}),
			input: opts.adminDB,
			output: tmp,
			postcodes: postcodeDatabases,
			localities: localityDatabases,
			...(importance ? { importance: importance.path } : {}),
			...(opts.populationEstimates ? { populationEstimates: true } : {}),
			...(capitals?.length ? { capitals } : {}),
			keyFolds: opts.keyFolds ?? [CandidateKeyFold.ArabicLetterVariants],
			onProgress: opts.onProgress,
		})

		// Facts about the artifact live IN the artifact: bake the measured hard-filter coverage
		// record and guard-B bboxes pre-seal, because a shipped DB is never patched.
		opts.onProgress?.("coverage-manifest", "baking country coverage + bbox manifest")
		await emitCoverageManifest({ dbPath: tmp })

		// The layer manifest identifies its ancestor rather than restating the ancestor's
		// sources, because a derived layer's provenance has to be a chain.
		opts.onProgress?.("layer-manifest", "stamping provenance")
		const sha = buildSHA(repoRootPath())

		// Counted before the seal, because an upstream release is pruned from its bucket
		// and a source's share of the published artifact is then unrecoverable from anything
		// but the artifact's own manifest.
		const rowsBySource = tallyRowsBySource(tmp)

		opts.onProgress?.(
			"layer-manifest",
			`rows by source: ${rowsBySource.map((count) => `${count.source} ${count.rows} rows / ${count.places} places`).join(", ")}`
		)

		await stampLayerManifest(
			tmp,
			await candidateLayerManifest({
				adminDBPath: opts.adminDB,
				contributingDatabases: { postcodes: postcodeDatabases, localities: localityDatabases },
				importance,
				populationEstimated: result.populationEstimated,
				buildSHA: sha,
				version: isoDate(),
				createdAt: new Date().toISOString(),
				rowsBySource,
				overturePart: result.overtureMatches != null,
				outcomes: outcomes?.pin ?? null,
				nameRoles: {
					abbr: result.roleAbbr,
					variant: result.roleVariant,
					foreignScript: result.roleForeignScript,
					gloss: result.roleGloss,
				},
			})
		)

		// The sealed-artifact invariant: a built DB is a read-only asset from the moment it exists.
		clock.mark("seal")
		await sealDatabase(tmp)
		await swapDatabaseIntoPlace(tmp, opts.out)

		return { ...result, phaseSeconds: clock.finish() }
	} catch (error) {
		await removePathIfPresent(tmp)

		throw error
	}
}

/**
 * Point the drop-in convention path `<data-root>/db/wof/candidate.db` at `candidateDB`
 * (a symlink — a pointer swap, never a DB mutation).
 *
 * The nominatim/photon CLIs auto-use this path.
 * Returns the link.
 */
export async function promoteCandidate(
	candidateDB: PathBuilderLike,
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<string> {
	if (!(await pathExists(candidateDB))) throw new Error(`candidate DB not found: ${candidateDB}`)
	const linkPath = wofDatabaseRoot(dataRoot)("candidate.db")

	// Replace any existing pointer (symlink or stray file), never the build it points at.
	try {
		if (await statLink(linkPath)) {
			await removePath(linkPath)
		}
	} catch {}

	await createSymbolicLink(candidateDB, linkPath)

	return linkPath.toString()
}

export interface PublishOptions {
	/**
	 * Candidate DB to publish.
	 */
	candidateDB: PathBuilderLike
	/**
	 * Dated, immutable gazetteer version, e.g. `2026-06-27a` (see {@link defaultGazetteerVersion}).
	 */
	version: string
	/**
	 * Directory used to stage the publication.
	 *
	 * The candidate is symlinked under `<stageDir>/gazetteer/<version>/candidate.db`.
	 */
	stageDir: PathBuilderLike
	/**
	 * `packages/browser-runtime/lib/resources.ts` to bump `ADMIN_GAZETTEER_VERSION`;
	 * omit to skip the pin bump.
	 */
	resourcesFile?: PathBuilderLike
	bucket?: string
	prefix?: string
	dryRun?: boolean
	/**
	 * Publish over every refusal the candidate's own `layer_manifest` raises, printing each one.
	 *
	 * Off by default, so a candidate whose tier or license permits no publication stops before a byte moves.
	 */
	overrideRefusals?: boolean
	onPhase?: (phase: string, detail?: string) => void
}

/**
 * Stop unless the candidate's own manifest permits publication, or the caller overrides.
 *
 * An absent or unreadable manifest refuses as well: an artifact that states no
 * tier cannot be said to permit publication.
 *
 * @throws When a refusal stands and `overrideRefusals` isn't set.
 */
function assertCandidatePublishable(candidateDB: PathBuilderLike, key: string, overrideRefusals: boolean): void {
	const probed = probeManifest(candidateDB)

	if (probed.error) {
		throw new CommandError(
			`gazetteer publish: ${candidateDB} has no readable layer_manifest (${probed.error}), so it states no tier, ` +
				`and an artifact that states no tier cannot be said to permit publication.`
		)
	}

	if (!probed.manifest) {
		throw new CommandError(
			`gazetteer publish: ${candidateDB} carries no layer_manifest, so it states no tier. An artifact that ` +
				`states no tier cannot be said to permit publication. Rebuild it with \`mailwoman gazetteer build candidate\`.`
		)
	}

	const refusals = refusalsForPublication([
		{
			name: probed.manifest.name,
			tier: probed.manifest.tier ?? "",
			license: probed.manifest.license ?? "",
			publishedAs: key,
		},
	])

	if (!refusals.length) return

	const lines = refusals.map((refusal) => `  ${refusal.field}: ${refusal.reason}`)

	if (!overrideRefusals) {
		throw new CommandError(
			`gazetteer publish: ${candidateDB} (layer ${probed.manifest.name}) may not be published as ${key}:\n` +
				`${lines.join("\n")}\n` +
				`Pass --override-refusals to publish it deliberately; the override prints each refusal it overrides.`
		)
	}

	console.error(
		`▸ publishing ${candidateDB} (layer ${probed.manifest.name}) as ${key} under --override-refusals, over ` +
			`${refusals.length} refusal(s):\n${lines.join("\n")}`
	)
}

export interface PublishResult {
	/**
	 * The R2 object key.
	 */
	key: string
	/**
	 * Whether `ADMIN_GAZETTEER_VERSION` was bumped in the resources file.
	 */
	bumped: boolean
}

/**
 * Publishes the candidate gazetteer to R2 and updates the demo's pinned version.
 *
 * The TypeScript uploader uses multipart S3 requests.
 * It applies the cache metadata required by range requests.
 *
 * RCLONE_S3_PUBLIC_* credentials must be in the process environment.
 */
export async function publishGazetteer(opts: PublishOptions): Promise<PublishResult> {
	if (!(await pathExists(opts.candidateDB))) throw new Error(`candidate DB not found: ${opts.candidateDB}`)

	const prefix = opts.prefix ?? "mailwoman"
	const key = `${prefix}/gazetteer/${opts.version}/candidate.db`

	// The artifact's own manifest decides, before any staging or transfer.
	assertCandidatePublishable(opts.candidateDB, key, opts.overrideRefusals === true)

	const versionDir = resolvePathBuilder(opts.stageDir, "gazetteer", opts.version)
	await makeDirectories(versionDir)
	const staged = versionDir("candidate.db")

	try {
		await removePath(staged)
	} catch {}

	await createSymbolicLink(opts.candidateDB, staged)

	opts.onPhase?.("upload", `R2 ${key}${opts.dryRun ? " (dry-run)" : ""}`)

	await publishToPublicBucket({
		src: resolvePath(opts.stageDir),
		bucket: opts.bucket,
		prefix,
		dryRun: opts.dryRun,
		onObject: console.error,
	})

	let bumped = false

	if (opts.resourcesFile && !opts.dryRun && (await pathExists(opts.resourcesFile))) {
		opts.onPhase?.("demo", `ADMIN_GAZETTEER_VERSION → ${opts.version}`)
		const src = await readLocalTextFile(opts.resourcesFile)
		const next = src.replace(/(ADMIN_GAZETTEER_VERSION = ")[^"]+(")/, `$1${opts.version}$2`)

		if (next !== src) {
			await writeLocalFile(next, opts.resourcesFile)
			bumped = true
		}
	}

	return { key, bumped }
}

/**
 * A dated, immutable gazetteer version: `yyyy-MM-DD` plus a lowercase suffix letter,
 * e.g. `2026-06-27a`; pass a `Date`, as the module never reads the clock implicitly.
 */
export function defaultGazetteerVersion(now: Date, suffix = "a"): string {
	const y = now.getUTCFullYear()
	const m = String(now.getUTCMonth() + 1).padStart(2, "0")
	const d = String(now.getUTCDate()).padStart(2, "0")

	return `${y}-${m}-${d}${suffix}`
}

export * from "#tools/pipeline/manifest/coverage-manifest"
export * from "#tools/pipeline/recipe/defaults"
export * from "#tools/pipeline/database/fts"
export * from "#tools/pipeline/verify"
export * from "#tools/pipeline/admin"
export * from "#tools/pipeline/admin/enrich"
export * from "#tools/pipeline/admin/sources/geonames"
export * from "#tools/pipeline/admin/sources/overture"
export * from "#tools/pipeline/admin/freeze"
export * from "#tools/pipeline/admin/ingest-wof"
export * from "#tools/pipeline/postcode"
export * from "#tools/pipeline/postcode/binary"
export * from "#tools/pipeline/postcode/centroid-fills"
export * from "#tools/pipeline/postcode/zcta-centroids"
export { DEFAULT_GEONAMES_TAIL_COUNTRIES } from "#tools/pipeline/recipe/defaults"

export {
	geonamesTailTerms,
	type DatabaseMetaDatabase,
	createDatabaseMetaTable,
	writeMetaRows,
	type GeonamesPostalSourceFact,
	type BuildPostcodeGeonamesTailOptions,
	type BuildPostcodeGeonamesTailResult,
	buildPostcodeGeonamesTail,
} from "#tools/pipeline/postcode/geonames/tail"
