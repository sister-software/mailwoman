// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Coverage bound: for which countries can the postcode-country coherence pass
 *   see a postcode at all, on a given backend?
 *
 *   That bounds where default-on could ever matter, independently of how well the mechanism works.
 *
 *   Two things are measured, because one without the other misleads:
 *
 *   1. rows: `placetype = 'postalcode'` counts per country, read straight off the backend's own table.
 *      A count isn't reachability (an indexed row the query path never returns is still zero evidence),
 *      so it is reported as a bound rather than as coverage.
 *   2. reachability: one real (postcode, locality) pair per codex system,
 *      run through the same `findPlace` calls the pass itself makes.
 *      It reports whether the postcode resolved and whether an exact same-name locality came back.
 *      Those results show whether the pair was coherent.
 *      This is the number that decides whether the pass can speak.
 *
 *   The candidate set is bounded by codex rather than by the gazetteer:
 *   `candidateSystemsForPostcode` only knows the systems in `SYSTEM_CODES`,
 *   so a country with no codex address system can never be proposed at any row count.
 *   The probe therefore walks exactly those systems, one real pair each.
 *
 *   Run from the repository root: `node packages/mailwoman/tools/dev-tools/labels/postcode/coherence/coverage.run.ts`
 */

import type { ResolverBackend } from "@mailwoman/core/resolver"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { candidateSystemsForPostcode } from "@mailwoman/postcode/systems"
import { findPostcodeCountryScope } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import { conventionCandidateDBPath } from "#engine/resolver-backend"

/**
 * One real pair per codex system, a postcode that exists and the locality it belongs to.
 *
 * The pass needs both halves, so a system whose postcodes are present
 * but whose localities are not still reads as unreachable.
 * The mechanism would abstain in that case.
 */
const PROBES: ReadonlyArray<{ system: string; country: string; postcode: string; locality: string }> = [
	{ system: "us", country: "US", postcode: "75001", locality: "Addison" },
	{ system: "de", country: "DE", postcode: "10117", locality: "Berlin" },
	{ system: "fr", country: "FR", postcode: "75001", locality: "Paris" },
	{ system: "es", country: "ES", postcode: "28013", locality: "Madrid" },
	{ system: "it", country: "IT", postcode: "00184", locality: "Roma" },
	{ system: "ca", country: "CA", postcode: "M5V 3L9", locality: "Toronto" },
	{ system: "gb", country: "GB", postcode: "SW1A 2AA", locality: "London" },
	{ system: "jp", country: "JP", postcode: "100-0001", locality: "Chiyoda" },
	{ system: "au", country: "AU", postcode: "2000", locality: "Sydney" },
	{ system: "nz", country: "NZ", postcode: "6011", locality: "Wellington" },
]

const candidatePath = conventionCandidateDBPath()
const backend: ResolverBackend = new WOFCandidateTableLookup({ databasePath: candidatePath })

// #region 1. Row counts

const rows = new Map<string, number>()

{
	using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })

	for (const r of db
		.prepare(
			`SELECT cc.code AS country, COUNT(*) AS n
			 FROM candidate c
			 JOIN placetype_codes pc ON pc.id = c.placetype_id
			 JOIN country_codes cc ON cc.id = c.country_id
			 WHERE pc.placetype = 'postalcode'
			 GROUP BY cc.code`
		)
		.all() as { country: string; n: number }[]) {
		rows.set((r.country ?? "").toUpperCase(), r.n)
	}
}

// #endregion

// #region 2. Live reachability, through the pass's own lookups

console.log(`\n### candidate backend · 1 source`)
console.log(`\n| system | country | postcode rows | postcode resolves | exact locality | pair coherent |`)
console.log(`| --- | --- | ---: | --- | --- | --- |`)

for (const probe of PROBES) {
	const postcodeHits = await backend.findPlace({
		text: probe.postcode,
		placetype: "postalcode",
		country: probe.country,
		limit: 3,
	})

	const localityHits = await backend.findPlace({
		text: probe.locality,
		placetype: "locality",
		country: probe.country,
		limit: 5,
	})

	const located = postcodeHits.find((p) => p.lat !== 0 || p.lon !== 0)
	const exact = localityHits.some((p) => p.exactMatch && (p.lat !== 0 || p.lon !== 0))

	// The verdict the pass itself would reach, via the impossible-default probe
	// (step 1 always fails, so only the alternatives decide).
	// The one number that shows whether this country is reachable evidence.
	const scope = await findPostcodeCountryScope(
		[
			{ tag: "postcode", value: probe.postcode, start: 0, end: probe.postcode.length, confidence: 0.95, children: [] },
			{ tag: "locality", value: probe.locality, start: 0, end: probe.locality.length, confidence: 0.95, children: [] },
		],
		backend,
		{ postcode: probe.postcode, defaultCountry: "ZZ" }
	)

	console.log(
		`| ${probe.system} | ${probe.country} | ${rows.get(probe.country) ?? 0} | ${located ? "yes" : "**no**"} | ` +
			`${exact ? "yes" : "**no**"} | ${scope ? `yes → ${scope.country} (${scope.evidence})${scope.distanceKm === null ? "" : ` @ ${scope.distanceKm.toFixed(1)} km`}` : "**no**"} |`
	)
}

console.log(
	`\ncodex systems (the only countries the pass can ever propose): ${candidateSystemsForPostcode("75001").length ? PROBES.map((p) => p.system).join(", ") : "?"}`
)
console.log(`data root: ${dataRootPath()}`)

// #endregion
