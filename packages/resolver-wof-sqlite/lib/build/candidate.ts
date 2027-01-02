// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { COUNTRY_POPULATION } from "@mailwoman/codex/country"
import { bareAdminName } from "@mailwoman/codex/country/bare-admin-names"
import { isOverturePartID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { removePath } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { POPULATION_CORRECTIONS } from "#build/population-corrections"
import { explodeAliasBags } from "#candidate/alias-bags"
import { MIN_SECONDARY_COUNTY_SHARE } from "#candidate/ancestors/county-overlaps"
import { repairRegionAncestryMap } from "#candidate/ancestors/repairs"
import { buildAncestorsSidecar } from "#candidate/ancestors/sidecar"
import { stageBareAdminNames } from "#candidate/bare-admin-names"
import { createCapitalTable } from "#candidate/capital-schema"
import type { CapitalPoint } from "#candidate/capitals"
import { populateCountryNames } from "#candidate/country-display-names"
import { createCandidateDel1 } from "#candidate/del1"
import { stageExtractRows } from "#candidate/extract-rows"
import { createCandidateFTS } from "#candidate/fts"
import { IMPORTANCE_JOIN_RADIUS_KM, loadImportanceIndex } from "#candidate/importance"
import { applyCandidateKeyFold } from "#candidate/key-fold"
import type { CandidateKeyFold } from "#candidate/key-fold/apply"
import { repairCandidateMojibake } from "#candidate/mojibake"
import { stageMongolianLatinVariants } from "#candidate/mongolian-variants"
import { GLOSS_KEY_THRESHOLD, stampNameRoles } from "#candidate/name-roles"
import { refuseNicknamesOfNamesakes } from "#candidate/nickname-namesakes"
import { type CandidateOutcomeInputs, type CandidateOutcomeResult, stageCandidateOutcomes } from "#candidate/outcomes"
import { stageOvertureTwins } from "#candidate/overture-twins"
import type { PlaceAttrs, StageRowNameMeta } from "#candidate/place-attrs"
import { stagePostalIslandRegions } from "#candidate/postal-islands"
import { createCandidatePrefix } from "#candidate/prefix"
import {
	CANDIDATE_COLUMNS,
	CANDIDATE_CONCORDANCES_TABLE,
	CANDIDATE_SITELINKS_TABLE,
	createCandidateConcordancesTable,
	createCandidatePostcodePlaceIndex,
	createCandidateSitelinksTable,
	createCandidateStagingTables,
	createCandidateTable,
	type CandidateDatabase,
	POSTCODE_PLACETYPE,
} from "#candidate/schema"
import { createCandidateSkel } from "#candidate/skel"
import { stampNameVariants } from "#candidate/variant-stamp"
import { normalizeLocalityForKey } from "#labels/street/normalize"
import type { LandmarkDatabase } from "#landmark"
import type { WOFDatabase } from "#schema"
import { detectNameScript } from "#schema/name-variant"
import { hasTable } from "#sqlite-utils"

/**
 * Options for {@link buildCandidateTable}.
 */
export interface BuildCandidateOptions {
	/**
	 * The source WOF admin database.
	 *
	 * It must have the `spr`, `place_population`, `place_search`, `place_abbr` and `ancestors` tables.
	 */
	input: PathBuilderLike

	/**
	 * The candidate database to write, replacing any existing file.
	 */
	output: PathBuilderLike

	/**
	 * The capital reference entries to store in the artifact's `capital` table.
	 *
	 * The caller supplies these entries because this published module cannot read repository paths.
	 * The builder creates no `capital` table when the caller omits them.
	 *
	 * The capital loader then falls back to the repository's `capitals-v1.json`.
	 */
	capitals?: readonly CapitalPoint[]

	/**
	 * Postcode extract databases whose located `spr` rows become `postalcode` candidate rows.
	 *
	 * Each extract's `names` table becomes aliases, such as the delivery city "Brooklyn" for 11201.
	 */
	postcodes?: readonly PathBuilderLike[]

	/**
	 * Locality extract databases whose located `spr` rows become `locality`
	 * candidate rows with zero population.
	 *
	 * Their `names` tables become non-primary aliases.
	 * When an extract's `ancestors` table gives a row's region, the row gets
	 * that region's scope and closure rows.
	 * Other rows stay unscoped.
	 */
	localities?: readonly PathBuilderLike[]

	/**
	 * A WOF admin database with a `place_importance` table supplies the `importance` column.
	 *
	 * Rows join on name key, country and placetype, then on the nearest centroid.
	 * Without this option every row's `importance` is NULL.
	 * Consumers treat NULL as unmeasured.
	 */
	importance?: PathBuilderLike

	/**
	 * Rank each place with no population by the importance database's
	 * `place_population_estimate`, when it has an estimate there.
	 *
	 * The estimate sets `neg_rank` only; `population` stays NULL, because no source measured it.
	 *
	 * Requires {@link BuildCandidateOptions.importance}, built with sub-locality estimates.
	 *
	 * @defaultValue false
	 */
	populationEstimates?: boolean

	/**
	 * Receives a phase name and a message as each build step runs.
	 */
	onProgress?: (phase: string, message: string) => void

	/**
	 * The key-count threshold for the gloss anomaly detector.
	 *
	 * Tests override it with a value sized for fixtures.
	 *
	 * @defaultValue {@linkcode GLOSS_KEY_THRESHOLD}
	 */
	glossKeyThreshold?: number

	/**
	 * Folds applied to every `name_key` after `normalizeLocalityForKey`, recorded in
	 * the artifact so its reader folds query keys the same way.
	 *
	 * @defaultValue none
	 */
	keyFolds?: readonly CandidateKeyFold[]

	/**
	 * The pinned outcome definitions and the GeoNames dumps whose feature codes become assertions.
	 *
	 * Without it the artifact has no outcome tables, and a request that filters
	 * or orders by outcome against it is refused.
	 */
	outcomes?: CandidateOutcomeInputs

	/**
	 * Optional map of Wikidata QID (e.g. `"Q11299"`) to Wikipedia sitelink count,
	 * joined via `wd:id` concordances into `candidate_sitelinks`.
	 */
	sitelinksByQID?: ReadonlyMap<string, number>

	/**
	 * Optional `landmarks.db` path whose `landmark_name (qid, sitelinks)` table supplies
	 * sitelink counts joined via `wd:id` concordances into `candidate_sitelinks`.
	 */
	landmarksDBPath?: PathBuilderLike

	/**
	 * Optional polygon sidecar database (`wof-polygons.db`, table `polygons(id, geom)`).
	 *
	 * When supplied, the ancestors sidecar pass checks each locality polygon against the
	 * county polygons in its own region and adds secondary (`is_primary = 0`) county
	 * ancestors for multi-county localities such as White House, TN.
	 */
	boundaries?: PathBuilderLike

	/**
	 * Minimum exclusive share of a locality's polygon area outside its recorded county
	 * polygons required to emit a secondary county ancestor.
	 *
	 * @defaultValue {@linkcode MIN_SECONDARY_COUNTY_SHARE}
	 */
	minSecondaryCountyShare?: number
}

/**
 * Row and place counts from each stage of {@link buildCandidateTable}.
 */
export interface BuildCandidateResult {
	rows: number
	places: number
	primaries: number
	aliases: number
	/**
	 * The count of alias rows staged as a name's key with its apostrophe-like marks
	 * removed (`hawaii` for `Hawaiʻi`), which `aliases` excludes.
	 */
	markFreeAliases: number

	/**
	 * The count of region aliases dropped because another region in the same
	 * country uses the name as its official name.
	 *
	 * The count is always zero for a source without a `names` table.
	 */
	regionOfficialRefused: number

	/**
	 * The count of alias rows from a colloquial or unclassified name dropped
	 * because a populated place holds the same key by a real name.
	 *
	 * The count is always zero for a source without a `names` table.
	 */
	nicknameRefused: number
	abbrevs: number
	postcodes: number

	/**
	 * The count of aliases added to postcode rows from the extracts' `names` tables.
	 *
	 * An extract without a `names` table is reported through `onProgress`.
	 */
	postcodeAliases: number

	/**
	 * The count of closure rows written to the `candidate_ancestor` sidecar,
	 * including rows from locality extracts.
	 */
	ancestorRows: number

	/**
	 * The count of places with at least one closure row.
	 */
	ancestorPlaces: number

	/**
	 * The count of places that received a pre/post interval label.
	 * It equals the node count of the canonical-parent forest.
	 *
	 * Containment against a place outside the forest is unknown.
	 */
	intervalPlaces: number

	/**
	 * The count of localities that received at least one polygon-discovered secondary
	 * county ancestor, or `null` when no `boundaries` polygon database was given.
	 */
	secondaryCountyPlaces: number | null

	/**
	 * The count of secondary (`is_primary = 0`) county closure rows added from polygon
	 * overlaps, or `null` when no `boundaries` polygon database was given.
	 */
	secondaryCountyRows: number | null

	/**
	 * The count of places that received an `importance` score.
	 *
	 * It is `null` when no score source was given.
	 */
	importanceScored: number | null

	/**
	 * The count of places that matched a scored group by name key, country and placetype
	 * but whose nearest scored centroid lay beyond {@link IMPORTANCE_JOIN_RADIUS_KM}.
	 *
	 * A large change between rebuilds means the score source and the admin source have diverged.
	 */
	importanceFiltered: number | null

	/**
	 * The count of places ranked by a population estimate, or `null` when estimates weren't asked for.
	 */
	populationEstimated: number | null

	/**
	 * The count of alias rows the gloss anomaly detector stamped `name_role = 'gloss'`.
	 */
	roleGloss: number

	/**
	 * The count of alias rows stamped `name_role = 'abbr'`, which marks a variant in the official language.
	 */
	roleAbbr: number

	/**
	 * The count of alias rows stamped `name_role = 'variant'`, which marks an
	 * own-name spelling or transliteration variant.
	 */
	roleVariant: number

	/**
	 * The count of alias rows stamped `name_role = 'foreign-script'`, which marks a
	 * non-Latin alias outside the country's written scripts.
	 */
	roleForeignScript: number

	/**
	 * The count of admin places whose staged key count reached the gloss key threshold.
	 * It is the denominator for `keyTailWithRole`.
	 */
	keyTailPlaces: number

	/**
	 * The count of places in `keyTailPlaces` with at least one stamped role row.
	 */
	keyTailWithRole: number

	/**
	 * The Overture divisions the admin database matched to a WOF record, copied into
	 * `overture_wof_match`, or null when the admin database predates that table.
	 */
	overtureMatches: number | null

	/**
	 * The matched divisions' staged rows dropped on keys their WOF record holds,
	 * or null with `overtureMatches`.
	 */
	overtureTwinRowsDropped: number | null

	/**
	 * The outcome tables' counts, or null when no definitions were given.
	 */
	outcomes: CandidateOutcomeResult | null

	/**
	 * Count of `wd:id` rows copied into `concordances`, or null when the source
	 * admin database lacked `concordances`.
	 */
	concordances: number | null

	/**
	 * Count of rows written to `candidate_sitelinks`, or null when no sitelinks source was supplied.
	 */
	sitelinks: number | null

	/**
	 * Count of distinct prominent `name_key` values indexed in `candidate_del1`.
	 */
	del1Keys: number

	/**
	 * Count of `(del_key, name_key)` rows written to `candidate_del1`.
	 */
	del1Rows: number
}

/**
 * Each place's region from the admin database's `ancestors`, the lowest id
 * when it has more than one, with the count of places that have more than one.
 */
function loadRegionAncestry(src: DatabaseClient<WOFDatabase>): {
	regionOf: Map<number, number>
	multiRegion: number
	repaired: number
} {
	const regionOf = new Map<number, number>()
	let multiRegion = 0

	for (const r of src
		.prepare(
			"SELECT id, MIN(ancestor_id) AS ancestor_id, COUNT(DISTINCT ancestor_id) AS n" +
				" FROM ancestors WHERE ancestor_placetype='region' GROUP BY id"
		)
		.iterate()) {
		regionOf.set(Number(r.id), Number(r.ancestor_id))

		if (Number(r.n) > 1) {
			multiRegion++
		}
	}

	const repaired = repairRegionAncestryMap(src, regionOf)

	return { regionOf, multiRegion, repaired }
}

/**
 * The two staging passes that delete rows by another place's rows, in order:
 * the nickname refusal, then the Overture twins.
 *
 * The twins pass compares with the WOF rows the refusal keeps.
 */
async function refuseNicknamesAndTwins(
	src: DatabaseClient<WOFDatabase>,
	kdb: DatabaseClient<CandidateDatabase>,
	attrs: Map<number, PlaceAttrs>,
	progress: (phase: string, message: string) => void
): Promise<{
	nicknames: ReturnType<typeof refuseNicknamesOfNamesakes>
	twins: Awaited<ReturnType<typeof stageOvertureTwins>>
}> {
	const nicknames = refuseNicknamesOfNamesakes(src, kdb, attrs)

	progress(
		"nicknames",
		`${nicknames.rows.toLocaleString()} colloquial or unclassified alias rows refused on ` +
			`${nicknames.keys.toLocaleString()} keys a populated place holds by a real name`
	)

	const twins = await stageOvertureTwins(src, kdb)

	if (twins) {
		progress(
			"overture-twins",
			`${twins.matches.toLocaleString()} Overture divisions matched to a WOF record. ` +
				`${twins.rowsDropped.toLocaleString()} of their rows dropped on keys the WOF record holds`
		)
	}

	return { nicknames, twins }
}

/**
 * Stages derived surface variants (country display names, bare admin names, Mongolian `kh` transliterations)
 * and supplemental postal island regions before alias expansion and ancestry closure.
 */
function stageDerivedNamesAndSupplements(ctx: {
	attrs: Map<number, PlaceAttrs>
	ccodes: ReadonlyMap<string, number>
	ptID: (pt: string | null) => number
	stageRow: (k: string, a: PlaceAttrs, sid: number, isPrimary: number, meta?: StageRowNameMeta) => void
	kdb: DatabaseClient<CandidateDatabase>
	progress: (phase: string, message: string) => void
}): void {
	const iso2ByID = new Map([...ctx.ccodes].map(([code, id]) => [id, code]))

	ctx.progress(
		"country-display-names",
		`${populateCountryNames({
			attrs: ctx.attrs,
			iso2ByID,
			countryPtID: ctx.ptID("country"),
			stageRow: ctx.stageRow,
			tx: ctx.kdb,
		}).toLocaleString()} country surfaces`
	)

	ctx.progress(
		"bare-admin-names",
		`${stageBareAdminNames({
			attrs: ctx.attrs,
			iso2ByID,
			stageRow: ctx.stageRow,
			tx: ctx.kdb,
		}).toLocaleString()} bare admin names`
	)

	ctx.progress(
		"mongolian-variants",
		`${stageMongolianLatinVariants({
			attrs: ctx.attrs,
			iso2ByID,
			stageRow: ctx.stageRow,
			tx: ctx.kdb,
		}).toLocaleString()} Mongolian Latin kh variants`
	)

	const stagedIslands = stagePostalIslandRegions({
		attrs: ctx.attrs,
		ccodes: ctx.ccodes,
		countryPtID: ctx.ptID("country"),
		regionPtID: ctx.ptID("region"),
		stageRow: ctx.stageRow,
		tx: ctx.kdb,
	})

	if (stagedIslands > 0) {
		ctx.progress("postal-islands", `${stagedIslands.toLocaleString()} postal island regions`)
	}
}

const DEDICATED_NATIONAL_POSTCODE_DB = /^postalcode-([a-z]{2})-(?!overture\b).+\.db$/iu
const GEONAMES_MULTI_COUNTRY_POSTCODE_DB = /^postalcode-geonames-(?:tail|intl)\.db$/iu

/**
 * Stages every postcode extract in order.
 *
 * Supersedes matching `(country, postcode)` pairs inside multi-country GeoNames extracts
 * when an earlier national extract supplied them, while keeping GeoNames fallback
 * rows for codes the national extract omitted.
 */
function stagePostcodeExtracts(ctx: {
	out: DatabaseClient<CandidateDatabase>
	postcodes: readonly PathBuilderLike[]
	ccID: (code: string | null) => number
	ptID: (pt: string | null) => number
	stageRow: Parameters<typeof stageExtractRows>[0]["stageRow"]
	adminIDs: ReadonlyMap<number, PlaceAttrs>
	progress: (phase: string, message: string) => void
}): { primaries: number; aliases: number } {
	let primaries = 0
	let aliases = 0
	const seenPostcodeIDs = new Map<number, string>()
	const supersededTailCodes = new Map<string, Set<string>>()

	for (const pcDB of ctx.postcodes) {
		const fileName = PathBuilder.from(pcDB).basename()
		const isGeoNamesTail = GEONAMES_MULTI_COUNTRY_POSTCODE_DB.test(fileName)

		const staged = stageExtractRows({
			out: ctx.out,
			extractPath: pcDB,
			extractPlacetype: POSTCODE_PLACETYPE,
			ccID: ctx.ccID,
			ptID: ctx.ptID,
			stageRow: ctx.stageRow,
			adminIDs: ctx.adminIDs,
			seenPostcodeIDs,
			...(isGeoNamesTail && supersededTailCodes.size ? { skipCodesByCountry: supersededTailCodes } : {}),
			progress: ctx.progress,
		})

		const dedicatedMatch = DEDICATED_NATIONAL_POSTCODE_DB.exec(fileName)

		if (dedicatedMatch) {
			const dedicatedCountry = dedicatedMatch[1]!.toUpperCase()
			const emittedCodes = staged.stagedCodesByCountry.get(dedicatedCountry)

			if (emittedCodes?.size) {
				let target = supersededTailCodes.get(dedicatedCountry)

				if (!target) {
					target = new Set<string>()
					supersededTailCodes.set(dedicatedCountry, target)
				}

				for (const code of emittedCodes) {
					target.add(code)
				}
			}
		}

		primaries += staged.primaries
		aliases += staged.aliases
	}

	return { primaries, aliases }
}

/**
 * Builds the candidate lookup database from a WOF admin database and replaces any existing output.
 * The builder adds an FTS5 trigram index for fuzzy lookup.
 */
// repo-health-ignore export-name-affix -- writes candidate.db, and the gazetteer
// pipeline's buildCandidate runs a whole build around it
export async function buildCandidateTable(opts: BuildCandidateOptions): Promise<BuildCandidateResult> {
	const progress = opts.onProgress ?? (() => {})

	if (await pathExists(opts.output)) {
		await removePath(opts.output)
	}

	using src = new DatabaseClient<WOFDatabase>(opts.input, { readOnly: true })
	using kdb = new DatabaseClient<CandidateDatabase>(opts.output)

	applyBulkWritePragmas(kdb, { pageSize: 8192, cacheSize: -2_000_000 })

	await createCandidateStagingTables(kdb)

	const ccodes = new Map<string, number>()
	const ptcodes = new Map<string, number>()

	const ccID = (code: string | null): number => {
		const c = (code || "??").toUpperCase()
		let id = ccodes.get(c)

		if (typeof id !== "number") {
			id = ccodes.size
			ccodes.set(c, id)
		}

		return id
	}

	const ptID = (pt: string | null): number => {
		const p = pt || ""
		let id = ptcodes.get(p)

		if (typeof id !== "number") {
			id = ptcodes.size
			ptcodes.set(p, id)
		}

		return id
	}

	const insStage = kdb.prepare(`INSERT INTO cand_stage VALUES (${CANDIDATE_COLUMNS.map(() => "?").join(", ")})`)
	const attrs = new Map<number, PlaceAttrs>()
	let nPrim = 0
	let importanceScored: number | null
	let importanceFiltered: number | null
	let populationEstimated: number | null

	// Scope `importance` (~2.1M entries) and `regionOf` (~6.8M entries) to the primaries pass
	// so both maps are eligible for GC before alias explosion and ancestor sidecar construction.
	{
		let importance: ReturnType<typeof loadImportanceIndex> | null = null

		if (opts.importance) {
			progress("importance", `loading place_importance from ${opts.importance}`)

			importance = loadImportanceIndex(opts.importance, {
				populationEstimates: opts.populationEstimates === true,
			})

			progress(
				"importance",
				`${importance.stats.places.toLocaleString()} scored places in ${importance.stats.keys.toLocaleString()} (name, country, placetype) groups` +
					(importance.stats.unkeyable
						? `; ${importance.stats.unkeyable.toLocaleString()} unkeyable names skipped`
						: "") +
					(typeof importance.stats.estimates === "number"
						? `; ${importance.stats.estimates.toLocaleString()} population estimates to rank unmeasured places by`
						: "")
			)
		} else if (opts.populationEstimates) {
			throw new Error("buildCandidateTable: populationEstimates reads the importance database; pass importance too")
		} else {
			progress("importance", "no score source given — `importance` will be NULL on every row")
		}

		progress("region", "loading region ancestry")
		const { regionOf, multiRegion, repaired: repairedRegions } = loadRegionAncestry(src)

		progress(
			"region",
			`${regionOf.size.toLocaleString()} places carry a region` +
				(multiRegion ? ` (${multiRegion.toLocaleString()} carry more than one; stamped with the lowest id)` : "") +
				(repairedRegions ? `; ${repairedRegions.toLocaleString()} repaired from conflated intermediate parents` : "")
		)

		progress("primaries", "indexing place names")
		kdb.exec("BEGIN")

		for (const r of src
			.prepare(
				`SELECT s.id AS id, s.name AS name, s.placetype AS placetype, s.country AS country,
				s.latitude AS lat, s.longitude AS lon,
				s.min_latitude AS mnlat, s.min_longitude AS mnlon, s.max_latitude AS mxlat, s.max_longitude AS mxlon,
				pp.population AS pop
			 FROM spr s LEFT JOIN place_population pp ON pp.id = s.id
			 WHERE s.is_current != 0 AND s.is_deprecated = 0`
			)
			.iterate()) {
			const sid = Number(r.id)
			const cid = ccID(r.country as string | null)
			const ptid = ptID(r.placetype as string | null)
			const rid = regionOf.get(sid) ?? 0

			const wofPop = r.pop === null || !r.pop ? null : Number(r.pop)

			const pop =
				POPULATION_CORRECTIONS[sid]?.population ??
				(wofPop === null && r.placetype === "country" ? (COUNTRY_POPULATION[String(r.country ?? "")] ?? null) : wofPop)

			const neg = -Math.log10((pop ?? importance?.estimatedPopulation(sid) ?? 0) + 1)
			const name = repairCandidateMojibake(String(r.name ?? ""))
			const pkey = normalizeLocalityForKey(name)
			const lat = r.lat as number
			const lon = r.lon as number

			const a: PlaceAttrs = {
				cid,
				rid,
				ptid,
				name,
				lat,
				lon,
				mnLat: r.mnlat as number,
				mnLon: r.mnlon as number,
				mxLat: r.mxlat as number,
				mxLon: r.mxlon as number,
				pop,
				neg,
				pkey,
				imp:
					importance?.find(
						name,
						r.country as string | null,
						r.placetype as string | null,
						lat,
						lon,
						isOverturePartID(sid)
					) ?? null,
			}

			attrs.set(sid, a)

			if (pkey) {
				insStage.run(
					pkey,
					cid,
					rid,
					ptid,
					neg,
					sid,
					name,
					a.lat,
					a.lon,
					a.mnLat,
					a.mnLon,
					a.mxLat,
					a.mxLon,
					pop,
					1,
					a.imp,
					null,
					detectNameScript(name),
					NameKind.Preferred,
					isOverturePartID(sid) ? EpistemicStatus.Observed : EpistemicStatus.Designated
				)

				nPrim++
			}
		}

		kdb.exec("COMMIT")
		progress("primaries", `${nPrim.toLocaleString()} primaries; ${attrs.size.toLocaleString()} places`)

		importanceScored = importance ? importance.matched : null
		importanceFiltered = importance ? importance.refused : null
		populationEstimated = typeof importance?.stats.estimates === "number" ? importance.estimated : null

		if (importance) {
			progress(
				"importance",
				`${importance.matched.toLocaleString()} places scored; ` +
					`${importance.refused.toLocaleString()} refused (nearest same-name place > ${IMPORTANCE_JOIN_RADIUS_KM} km away)`
			)
		}

		regionOf.clear()
	}

	const stageRow = (k: string, a: PlaceAttrs, sid: number, isPrimary: number, meta?: StageRowNameMeta): void => {
		insStage.run(
			k,
			a.cid,
			a.rid,
			a.ptid,
			a.neg,
			sid,
			a.name,
			a.lat,
			a.lon,
			a.mnLat,
			a.mnLon,
			a.mxLat,
			a.mxLon,
			a.pop,
			isPrimary,
			a.imp,
			null,
			meta?.script ?? null,
			meta?.kind ?? null,
			meta?.attestation ?? null
		)
	}

	stageDerivedNamesAndSupplements({
		attrs,
		ccodes,
		ptID,
		stageRow,
		kdb,
		progress,
	})

	progress("aliases", "exploding alias bags")

	const iso2ByCountryID = new Map([...ccodes].map(([code, id]) => [id, code]))

	const { nAlias, nBare, nMarkFree, keyCounts, regionOfficialRefused } = explodeAliasBags(src, kdb, attrs, stageRow, {
		regionPlacetypeID: ptID("region"),
		ccID,
		bareName: (countryID, alias) => bareAdminName(iso2ByCountryID.get(countryID) ?? "", alias),
	})

	progress(
		"aliases",
		`${nAlias.toLocaleString()} aliases; ${nBare.toLocaleString()} bare admin aliases; ` +
			`${nMarkFree.toLocaleString()} mark-free aliases` +
			(regionOfficialRefused
				? `; ${regionOfficialRefused.toLocaleString()} region aliases refused as another region's official name`
				: "")
	)

	let nAbbr = 0
	kdb.exec("BEGIN")

	for (const r of src.prepare("SELECT id, abbr FROM place_abbr").iterate()) {
		const a = attrs.get(Number(r.id))

		if (!a) continue
		const k = normalizeLocalityForKey(String(r.abbr ?? ""))

		if (!k) continue

		stageRow(k, a, Number(r.id), 1, {
			script: detectNameScript(k),
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Designated,
		})

		nAbbr++
	}

	kdb.exec("COMMIT")
	progress("abbrevs", `${nAbbr.toLocaleString()} abbrevs`)

	const { nicknames, twins } = await refuseNicknamesAndTwins(src, kdb, attrs, progress)

	const roles = stampNameRoles({
		src,
		out: kdb,
		attrs,
		keyCounts,
		glossThreshold: opts.glossKeyThreshold ?? GLOSS_KEY_THRESHOLD,
		ptcodes,
		ccodes,
		progress,
	})

	keyCounts.clear()

	stampNameVariants({ src, out: kdb, attrs, progress })

	const placetypeByID = new Map([...ptcodes].map(([pt, id]) => [id, pt]))

	const sidecar = await buildAncestorsSidecar({
		src,
		out: kdb,
		attrs,
		ptID,
		placetypeByID,
		...(opts.boundaries ? { boundariesPath: opts.boundaries } : {}),
		minSecondaryCountyShare: opts.minSecondaryCountyShare ?? MIN_SECONDARY_COUNTY_SHARE,
		progress,
	})

	const { primaries: nPostcode, aliases: nPostcodeAlias } = stagePostcodeExtracts({
		out: kdb,
		postcodes: opts.postcodes ?? [],
		ccID,
		ptID,
		stageRow,
		adminIDs: attrs,
		progress,
	})

	if (nPostcode > 0) {
		progress("postcodes", `${nPostcode.toLocaleString()} postcodes; ${nPostcodeAlias.toLocaleString()} aliases`)
	}

	let nLocality = 0
	let nLocalityScoped = 0
	let nLocalityAncestor = 0

	for (const locDB of opts.localities ?? []) {
		const staged = stageExtractRows({
			out: kdb,
			extractPath: locDB,
			extractPlacetype: "locality",
			ccID,
			ptID,
			stageRow,
			attrs,
			progress,
		})

		nLocality += staged.primaries
		nLocalityScoped += staged.scoped
		nLocalityAncestor += staged.ancestorRows
	}

	if (nLocality > 0) {
		progress(
			"localities",
			`${nLocality.toLocaleString()} extract localities added` +
				(nLocalityScoped
					? `; ${nLocalityScoped.toLocaleString()} carry a region scope (${nLocalityAncestor.toLocaleString()} closure rows)`
					: "")
		)
	}

	if (ccodes.size) {
		await kdb
			.insertInto("country_codes")
			.values([...ccodes].map(([code, id]) => ({ id, code })))
			.execute()
	}

	if (ptcodes.size) {
		await kdb
			.insertInto("placetype_codes")
			.values([...ptcodes].map(([placetype, id]) => ({ id, placetype })))
			.execute()
	}

	const outcomes: CandidateOutcomeResult | null = opts.outcomes
		? await stageCandidateOutcomes({
				src,
				out: kdb,
				attrs,
				ptcodes,
				inputs: opts.outcomes,
				progress,
			})
		: null

	const { nConcordances, nSitelinks } = await stageCandidateConcordancesAndSitelinks(src, kdb, attrs, opts, progress)

	if (opts.capitals?.length) {
		await createCapitalTable<CandidateDatabase>(kdb)

		await kdb
			.insertInto("capital")
			.values(
				opts.capitals.map((entry) => ({
					country: entry.country,
					latitude: entry.latitude,
					longitude: entry.longitude,
					level: entry.level,
					keys: stringifyJSON(entry.k),
				}))
			)
			.execute()

		progress("capitals", `${opts.capitals.length.toLocaleString()} capital-reference rows carried in-artifact`)
	}

	progress("cluster", "building clustered candidate table + VACUUM")

	const cols = CANDIDATE_COLUMNS.join(", ")
	const keyOrder = CANDIDATE_COLUMNS.slice(0, 6).join(", ")
	await createCandidateTable(kdb)

	kdb.exec(`INSERT OR IGNORE INTO candidate (${cols}) SELECT ${cols} FROM cand_stage ORDER BY ${keyOrder};`)
	await kdb.schema.dropTable("cand_stage").execute()

	for (const fold of opts.keyFolds ?? []) {
		const { rekeyed, merged } = await applyCandidateKeyFold(kdb, fold)

		progress("key-fold", `${fold}: ${rekeyed.toLocaleString()} rows rekeyed, ${merged.toLocaleString()} merged`)
	}

	const del1 = await buildCandidateIndexes(kdb, ptcodes, progress)

	kdb.exec("PRAGMA page_size=8192")
	kdb.exec("VACUUM")

	const { n: rows } = await kdb
		.selectFrom("candidate")
		.select((eb) => eb.fn.countAll<number>().as("n"))
		.executeTakeFirstOrThrow()

	return {
		rows,
		places: attrs.size,
		primaries: nPrim,
		aliases: nAlias,
		markFreeAliases: nMarkFree,
		regionOfficialRefused,
		nicknameRefused: nicknames.rows,
		abbrevs: nAbbr,
		postcodes: nPostcode,
		postcodeAliases: nPostcodeAlias,
		ancestorRows: sidecar.ancestorRows + nLocalityAncestor,
		ancestorPlaces: sidecar.ancestorPlaces + nLocalityScoped,
		intervalPlaces: sidecar.intervalPlaces,
		secondaryCountyPlaces: sidecar.secondaryCountyPlaces,
		secondaryCountyRows: sidecar.secondaryCountyRows,
		...roles,
		importanceScored,
		importanceFiltered,
		populationEstimated,
		overtureMatches: twins ? twins.matches : null,
		overtureTwinRowsDropped: twins ? twins.rowsDropped : null,
		outcomes,
		concordances: nConcordances,
		sitelinks: nSitelinks,
		del1Keys: del1.keys,
		del1Rows: del1.rows,
	}
}

async function buildCandidateIndexes(
	kdb: DatabaseClient<CandidateDatabase>,
	ptcodes: ReadonlyMap<string, number>,
	progress: (stage: string, detail: string) => void
): Promise<{ keys: number; rows: number }> {
	progress("fts", "building FTS5-trigram fuzzy index")
	createCandidateFTS(kdb)

	progress("del1", "building prominent-place SymSpell 1-delete fuzzy index")
	const del1 = await createCandidateDel1(kdb)
	progress("del1", `${del1.keys.toLocaleString()} keys, ${del1.rows.toLocaleString()} rows`)

	progress("skel", "building multilingual place-skeleton index")
	const skel = await createCandidateSkel(kdb)
	progress("skel", `${skel.keys.toLocaleString()} keys, ${skel.rows.toLocaleString()} rows`)

	progress("prefix", "building ranked 2–4 char autocomplete prefix index")
	const prefix = await createCandidatePrefix(kdb)
	progress("prefix", `${prefix.prefixes.toLocaleString()} prefixes, ${prefix.rows.toLocaleString()} rows`)

	const postcodePlacetypeID = ptcodes.get(POSTCODE_PLACETYPE)

	if (postcodePlacetypeID != null) {
		progress("postcode-index", `indexing postcode places by spr_id (placetype id ${postcodePlacetypeID})`)
		await createCandidatePostcodePlaceIndex(kdb, postcodePlacetypeID)
	}

	return del1
}

async function stageCandidateConcordancesAndSitelinks(
	src: DatabaseClient<WOFDatabase>,
	kdb: DatabaseClient<CandidateDatabase>,
	attrs: ReadonlyMap<number, PlaceAttrs>,
	opts: Pick<BuildCandidateOptions, "sitelinksByQID" | "landmarksDBPath">,
	progress: (stage: string, detail: string) => void
): Promise<{ nConcordances: number | null; nSitelinks: number | null }> {
	const { nConcordances, qidBySPRID } = await copyCandidateConcordances(src, kdb, attrs, progress)
	const nSitelinks = await populateCandidateSitelinks(kdb, qidBySPRID, opts, progress)

	return { nConcordances, nSitelinks }
}

async function copyCandidateConcordances(
	src: DatabaseClient<WOFDatabase>,
	kdb: DatabaseClient<CandidateDatabase>,
	attrs: ReadonlyMap<number, PlaceAttrs>,
	progress: (stage: string, detail: string) => void
): Promise<{ nConcordances: number | null; qidBySPRID: Map<number, string> }> {
	const qidBySPRID = new Map<number, string>()

	if (!hasTable(src, CANDIDATE_CONCORDANCES_TABLE)) {
		return { nConcordances: null, qidBySPRID }
	}

	await createCandidateConcordancesTable(kdb)

	const insConc = kdb.prepare(
		`INSERT OR IGNORE INTO ${CANDIDATE_CONCORDANCES_TABLE} (id, other_source, other_id) VALUES (?, ?, ?)`
	)

	let copied = 0
	kdb.exec("BEGIN")

	for (const r of src
		.prepare("SELECT id, other_source, other_id FROM concordances WHERE other_source = 'wd:id'")
		.iterate()) {
		const id = Number(r.id)

		if (!attrs.has(id)) continue
		const otherID = String(r.other_id ?? "").trim()

		if (!otherID) continue
		insConc.run(id, "wd:id", otherID)

		if (!qidBySPRID.has(id)) {
			qidBySPRID.set(id, otherID)
		}

		copied++
	}

	kdb.exec("COMMIT")
	progress("concordances", `${copied.toLocaleString()} Wikidata concordances copied`)

	return { nConcordances: copied, qidBySPRID }
}

async function populateCandidateSitelinks(
	kdb: DatabaseClient<CandidateDatabase>,
	qidBySPRID: ReadonlyMap<number, string>,
	opts: Pick<BuildCandidateOptions, "sitelinksByQID" | "landmarksDBPath">,
	progress: (stage: string, detail: string) => void
): Promise<number | null> {
	if (!opts.sitelinksByQID && !opts.landmarksDBPath) {
		return null
	}

	const sitelinksMap = new Map<string, number>()

	if (opts.landmarksDBPath && (await pathExists(opts.landmarksDBPath))) {
		using ldb = new DatabaseClient<LandmarkDatabase>(opts.landmarksDBPath, {
			readOnly: true,
		})

		if (hasTable(ldb, "landmark_name")) {
			for (const r of ldb
				.prepare(
					"SELECT qid, MAX(sitelinks) AS sitelinks FROM landmark_name WHERE qid IS NOT NULL AND sitelinks IS NOT NULL GROUP BY qid"
				)
				.iterate()) {
				const qid = String(r.qid ?? "").trim()
				const count = Number(r.sitelinks)

				if (qid && Number.isFinite(count) && count >= 0) {
					sitelinksMap.set(qid, Math.trunc(count))
				}
			}
		}
	}

	if (opts.sitelinksByQID) {
		for (const [qid, count] of opts.sitelinksByQID) {
			if (qid && Number.isFinite(count) && count >= 0) {
				sitelinksMap.set(qid, Math.trunc(count))
			}
		}
	}

	await createCandidateSitelinksTable(kdb)

	const insSitelinks = kdb.prepare(
		`INSERT OR REPLACE INTO ${CANDIDATE_SITELINKS_TABLE} (spr_id, sitelinks) VALUES (?, ?)`
	)

	let written = 0
	kdb.exec("BEGIN")

	for (const [sprID, qid] of qidBySPRID) {
		const count = sitelinksMap.get(qid)

		if (typeof count !== "number") continue

		insSitelinks.run(sprID, count)

		written++
	}

	kdb.exec("COMMIT")
	progress("sitelinks", `${written.toLocaleString()} candidate sitelink counts stored`)

	return written
}
