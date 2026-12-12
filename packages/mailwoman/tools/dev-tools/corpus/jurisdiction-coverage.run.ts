// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Write `docs/articles/reference/coverage.mdx`, the published reference route `/docs/reference/coverage`.
 *
 *   It holds one row per jurisdiction, over the denominator of every ISO 3166-1 alpha-2
 *   code plus the non-ISO operational codes, so a jurisdiction with no presence in any
 *   layer still gets a row: an absent row and a zero row are different findings.
 *   A second table counts the same holdings over each country grouping in `@mailwoman/registry/groupings`.
 *
 *   Every number comes from `censusCoverage`, the same reader `mwdev_coverage` calls,
 *   so this page and that tool cannot disagree.
 *   The grouping table and its tiers come from `groupingCoverage`, which the
 *   `grouping-coverage` health check also reads.
 *
 *   This writes markdown tables with single-space padding, so a regeneration shows
 *   every table row as changed until the repository's formatter runs.
 *
 *   Run:
 *
 *       node packages/mailwoman/tools/dev-tools/corpus/jurisdiction-coverage.run.ts
 *       node packages/mailwoman/tools/dev-tools/corpus/jurisdiction-coverage.run.ts --refresh --config <path>
 */

import { ISO2_TO_NAME, CountryISO2 } from "@mailwoman/codex/country"
import { POSTAL_REGIMES } from "@mailwoman/codex/country/postal-regimes"
import { dataRootPath } from "@mailwoman/core/data-root"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { readScopeConfig } from "@mailwoman/core/repo/scope-config"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { isoDate } from "@mailwoman/core/utils"
import { groupingsOf } from "@mailwoman/registry/groupings"
import { type PathBuilderLike, relative } from "path-ts"

import {
	admittedByShippedGraphs,
	type CountryCoverage,
	deepestSupportTargets,
	GeocodeReading,
	geocodeReading,
	GROUPING_COVERAGE_COLUMNS,
	GROUPING_REQUIREMENTS_PATH,
	groupingCoverage,
	type GroupingCoverageColumn,
	jurisdictionHoldings,
	ParseReading,
	parseReading,
	readAdmittedCountries,
	readGroupingRequirements,
	repositoryCoverageReport,
} from "#coverage"
import { newestReleaseSpecVersion, readRoleCollections } from "#tools/eval-harness/heldout/dataset/coverage/collections"

const { values } = parseArguments({
	options: {
		config: { type: "string" },
		"next-config": { type: "string" },
		out: { type: "string" },
		refresh: { type: "boolean", default: false },
	},
})

/**
 * A repo-relative path, so a generated page contains no reader's home directory.
 */
const relativeToRepo = (path: PathBuilderLike): string => relative(repoRootPath(), path)

const scope = await readScopeConfig()
/**
 * Which shipped graph's training config admits each jurisdiction, read as the union
 * of both graphs because `censusCoverage` reads only one config.
 */
const shippedFamilies = await admittedByShippedGraphs(scope)

const report = await repositoryCoverageReport({ requested: values.config, refresh: values.refresh })
const heldOut = await readRoleCollections(await newestReleaseSpecVersion())
const requirements = await readGroupingRequirements()

/**
 * Every jurisdiction the page reports on, whether or not any layer holds it: the ISO list
 * and the postal regimes' own codes are unioned in so a code absent from the census still belongs.
 */
const jurisdictions = new Set<string>([
	...Object.values(CountryISO2),
	...POSTAL_REGIMES.flatMap((regime) => regime.iso2),
	...report.countries.map((country) => country.country),
])

const measured = new Map<string, CountryCoverage>(report.countries.map((country) => [country.country, country]))

/**
 * The state of one jurisdiction's parse capability, keeping `absent` and `declined` separate readings.
 */
function parseState(coverage: CountryCoverage | null): string {
	const rows = coverage ? coverage.corpusRows.toLocaleString() : "0"

	// The street count sits in its own column, so the phrase omits what `mwdev_coverage`'s one-line form names.
	return {
		[ParseReading.Absent]: "absent",
		[ParseReading.Declined]: "declined",
		[ParseReading.DeclinedWithRows]: `${rows} rows, declined`,
		[ParseReading.AdmittedEmpty]: "admitted, 0 rows",
		[ParseReading.RowsWithStreet]: `${rows} rows`,
		[ParseReading.RowsWithoutStreet]: `${rows} rows, 0 street`,
	}[parseReading(coverage)]
}

function geocodeState(coverage: CountryCoverage | null): string {
	return {
		[GeocodeReading.Absent]: "absent",
		[GeocodeReading.Rooftop]: "rooftop",
		[GeocodeReading.Locality]: coverage ? coverage.gazetteerPlaces.toLocaleString() : "0",
		[GeocodeReading.None]: "0",
	}[geocodeReading(coverage)]
}

function boardState(coverage: CountryCoverage | null): string {
	if (!coverage?.boardRows) return "—"

	return `${coverage.boardPassedRows}/${coverage.boardRows}`
}

const sorted = [...jurisdictions].toSorted((a, b) => {
	const rows = (measured.get(b)?.corpusRows ?? 0) - (measured.get(a)?.corpusRows ?? 0)

	return rows === 0 ? a.localeCompare(b) : rows
})

const withRows = sorted.filter((code) => (measured.get(code)?.corpusRows ?? 0) > 0)
const withStreetRows = withRows.filter((code) => (measured.get(code)?.corpusStreetRows ?? 0) > 0)
const admitted = sorted.filter((code) => shippedFamilies.has(code))
const admittedEmpty = admitted.filter((code) => !measured.get(code)?.corpusRows)
const notAdmitted = sorted.filter((code) => measured.has(code) && !shippedFamilies.has(code))
/**
 * The corpus holds rows for these jurisdictions, but no shipped graph admits them.
 *
 * A `country_weights` entry closes the gap.
 * A jurisdiction with no data requires data acquisition.
 */
const droppedWithRows = withRows.filter((code) => !shippedFamilies.has(code))
const absent = sorted.filter((code) => !measured.has(code))
const rooftop = withRows.filter((code) => measured.get(code)?.geocodeTier === "rooftop-published")
const packaged = sorted.filter((code) => measured.get(code)?.weightsPackage)
/**
 * Jurisdictions more than one shipped graph admits, counted so the page doesn't
 * claim the graphs partition the world.
 */
const admittedTwice = admitted.filter((code) => (shippedFamilies.get(code)?.length ?? 0) > 1)
/**
 * The jurisdiction with the most corpus rows and no street row.
 * The column notes cite it as their example.
 */
const largestWithoutStreet = withRows.find((code) => !measured.get(code)?.corpusStreetRows) ?? null

/**
 * The admission list of a second config, when one is supplied: reading its count beside the
 * shipped one distinguishes what the next run would admit from what today's model was taught.
 */
const nextConfig = values["next-config"]
const nextAdmitted = nextConfig ? await readAdmittedCountries(nextConfig) : null
const newlyAdmitted = nextAdmitted ? sorted.filter((code) => nextAdmitted.has(code) && !shippedFamilies.has(code)) : []
/**
 * Jurisdictions a shipped graph admits that the second config doesn't.
 *
 * A code here is a regression the config's author has to have intended.
 */
const nextDrops = nextAdmitted ? admitted.filter((code) => !nextAdmitted.has(code)) : []

/**
 * The date grouping membership is read on: the day this page is generated.
 */
const membershipDate = isoDate()

/**
 * The deepest tested support target per country, across every input language and script.
 */
const deepestTarget = deepestSupportTargets()

/**
 * The answering groupings each jurisdiction belongs to on the membership date.
 */
const groupingsByCode = new Map(sorted.map((code) => [code, groupingsOf(code, { at: membershipDate })]))

const rows = sorted.map((code) => {
	const coverage = measured.get(code) ?? null
	const held = jurisdictionHoldings(code, measured, heldOut, deepestTarget)
	const { development, confirmation } = held.heldOutAddresses
	const heldOutCell = development + confirmation ? `${confirmation} / ${development}` : "—"
	const name = ISO2_TO_NAME.get(code) ?? "—"
	const street = coverage?.corpusStreetRows ? coverage.corpusStreetRows.toLocaleString() : "0"
	const memberOf = groupingsByCode.get(code)!

	const families = shippedFamilies.get(code)

	return `| \`${code}\` | ${name} | ${parseState(coverage)} | ${street} | ${held.addressFormRows.toLocaleString()} | ${families ? families.join(", ") : "—"} | ${geocodeState(coverage)} | ${coverage?.weightsPackage ?? "—"} | ${held.cells.citedLayout ? "cited" : "—"} | ${heldOutCell} | ${boardState(coverage)} | ${deepestTarget.get(code) ?? "—"} | ${memberOf.length ? `<Groupings ids="${memberOf.join(" ")}" />` : "—"} |`
})

const groupings = groupingCoverage({ report, heldOut, requirements, at: membershipDate })

/**
 * The collections the held-out column read, one list item each.
 */
const collectionLines = heldOut.collections
	.map(
		(collection) =>
			`- ${collection.role}: \`${collection.id}\` (\`${relative(dataRootPath(), collection.path)}\` under the data root)`
	)
	.join("\n")

/**
 * The heading each grouping column prints under.
 */
const COLUMN_HEADINGS: Record<GroupingCoverageColumn, string> = {
	citedLayout: "cited layout",
	addressFormRows: "address-form rows",
	heldOut: "held out",
	board: "board",
	supportTarget: "support target",
}

/**
 * One row per grouping: its members on the membership date, and the count of
 * those members each layer covers.
 */
const groupingTableRows = groupings.map((grouping) => {
	if (grouping.blockedBy.length) {
		return `| \`${grouping.id}\` | ${grouping.name} | blocked: ${grouping.blockedBy.join("; ")} | | | | | | | | | |`
	}

	const { members } = grouping
	// A member outside ISO 3166-1 that the jurisdiction list doesn't hold is read through `memberJurisdictions`.
	const readThrough = members.filter((member) => member.readAs.length !== 1 || member.readAs[0] !== member.code)

	const count = (test: (code: string) => boolean): string =>
		`${members.filter((member) => member.readAs.length && member.readAs.every(test)).length} of ${members.length}`

	const column = (name: GroupingCoverageColumn): string =>
		`${members.filter((member) => member.cells?.[name]).length} of ${members.length}`

	const cells = [
		`\`${grouping.id}\``,
		grouping.name,
		readThrough.length
			? `${members.length} (${readThrough.map((member) => (member.readAs.length ? `${member.code} read as ${member.readAs.join(" + ")}` : `${member.code} unreadable`)).join(", ")})`
			: String(members.length),
		count((code) => (measured.get(code)?.corpusRows ?? 0) > 0),
		count((code) => (measured.get(code)?.corpusStreetRows ?? 0) > 0),
		column("addressFormRows"),
		count((code) => shippedFamilies.has(code)),
		count((code) => (measured.get(code)?.gazetteerPlaces ?? 0) > 0),
		column("citedLayout"),
		column("heldOut"),
		column("board"),
		column("supportTarget"),
	]

	return `| ${cells.join(" | ")} |`
})

const tiered = groupings.filter((grouping) => grouping.tier)

const tierLines = tiered.map((grouping) => {
	const tier = grouping.tier!

	const byColumn = GROUPING_COVERAGE_COLUMNS.filter((column) => tier.requires.includes(column)).map((column) => {
		const missing = grouping.gaps.filter((gap) => gap.column === column).map((gap) => `\`${gap.code}\``)

		return `  - ${COLUMN_HEADINGS[column]}: ${missing.length ? `${missing.length} missing, ${missing.join(" ")}` : "none missing"}`
	})

	return [
		`- \`${grouping.id}\` (${grouping.name}): ${grouping.gaps.length} of ${grouping.members.length * tier.requires.length} required cells missing, against a debt of ${tier.debt}.`,
		...byColumn,
	].join("\n")
})

/**
 * What the coverage census measured for each country-less code, or a line
 * saying the counted corpus holds none.
 * An absent section would read as a corpus with no such rows.
 */
const countryLessLines = report.countryLess.length
	? report.countryLess
			.map(
				(entry) =>
					`- \`${entry.code}\` — ${entry.rows.toLocaleString()} rows, ${entry.streetRows.toLocaleString()} street. ` +
					entry.reading
			)
			.join("\n")
	: `The counted corpus, \`${report.corpusVersion}\`, holds no row under a country-less code.`

const regimeRows = POSTAL_REGIMES.map(
	(regime) =>
		`| ${regime.name} | ${regime.kind} | ${regime.iso2.map((code) => `\`${code}\``).join(", ")} | ${regime.coverage} |`
)

const page = `---
title: Coverage by jurisdiction
description: Training data, geographic data, and supported resolution depths for each of ${sorted.length} jurisdictions and each country grouping.
role: reference
source-of-truth: packages/mailwoman/tools/dev-tools/corpus/jurisdiction-coverage.run.ts, packages/mailwoman/tools/coverage/census.ts, packages/mailwoman/tools/coverage/groupings.ts, packages/mailwoman/tools/coverage/grouping-requirements.json, packages/registry/definitions/groupings.json, packages/codex/lib/support/targets.json
---

{/* Generated by packages/mailwoman/tools/dev-tools/corpus/jurisdiction-coverage.run.ts. Edit that file. */}

# Coverage by jurisdiction

This page lists what the repository holds for each of ${sorted.length} jurisdictions: every ISO 3166-1 alpha-2
code in \`@mailwoman/codex/country\`, plus the non-ISO operational codes that \`@mailwoman/codex/postal-regimes\`
defines. A second table counts the same holdings over each country grouping in \`@mailwoman/registry/groupings\`.
These holdings don't establish a support target. [Supported languages and countries](./support.mdx) lists each country, language, and script Mailwoman tests as a support target.

Corpus counts were taken over \`${report.corpusVersion}\`${report.corpusCensusTakenAt ? `, cached ${report.corpusCensusTakenAt}` : ", counted in this run"}, ${report.corpusRowsTotal.toLocaleString()} rows.
**Admitted by** shows each shipped graph whose training config admits the jurisdiction. Admission is per
graph, and ${
	admittedTwice.length
		? `${admittedTwice.length} jurisdictions (${admittedTwice.map((code) => `\`${code}\``).join(", ")}) are admitted by more than one`
		: "no jurisdiction is admitted by more than one"
}, so the column reads the union
of \`scope.config.json\`'s registered configs rather than any one of them. \`${relativeToRepo(report.configPath)}\`
is the one \`censusCoverage\` read for its own mismatch findings.${
	report.corpusMismatch
		? `\n\nThat config declares a different corpus version from the one the census counted, so a row count
here describes the counted corpus rather than the one that config trains on. A zero therefore states
what the counted corpus holds rather than establishing that the source has none.`
		: ""
}${
	nextConfig
		? `\n\n\`${relativeToRepo(nextConfig)}\` is a second config read for comparison. It admits
${nextAdmitted!.size} jurisdictions against the ${admitted.length} the shipped graphs admit between them, and the
${newlyAdmitted.length} it adds are listed below the table.`
		: ""
}

## Columns

**Corpus rows** counts rows in the training corpus. **Street rows** counts those with a \`street\`
or \`house_number\` label. Those rows teach an address rather than a name.
${
	largestWithoutStreet
		? `A jurisdiction can hold rows while its street-row count reads 0. The largest such jurisdiction, \`${largestWithoutStreet}\`, reads ${measured.get(largestWithoutStreet)!.corpusRows.toLocaleString()} and 0.`
		: "A jurisdiction can hold rows while its street-row count reads 0."
}

**Address-form rows** counts train rows written in the jurisdiction's own address form: a span labeled
\`street\`, a \`street_*\` affix or \`house_number\`, or one of the block-address labels \`block\`, \`sub_block\` and
\`building_number\` that a block-addressed locale writes in place of a street. It reads every training corpus a
shipped graph trains on, the corpus above plus ${
	report.graphCorpora.length
		? report.graphCorpora
				.map((graph) => `\`${graph.corpusVersion}\` (the \`${graph.family}\` graph, label set \`${graph.labelSet}\`)`)
				.join(", ")
		: "none"
}, so a Japanese or Korean address that its own graph trains on counts here though the street-row column omits it.

**Cited layout** reads \`cited\` when the address layout the codex renders for the jurisdiction cites a primary
document (\`layoutCitationForCountry\` in \`@mailwoman/codex/address/layouts\`).

**Held out** reads the held-out address rows sampled for the jurisdiction as confirmation / development: the
collections the development and confirmation roles of release specification version ${heldOut.specVersion}, the newest committed,
score. Each count is the address cells of the collection's own manifest. A place-name row isn't counted, and \`—\`
means no collection of either role samples an address row. The collections read:

${collectionLines}

**Admission** is \`country_weights\` in the training config, a hard filter. A code absent from it
trains on no rows whatever the corpus holds. A code present in it with no corpus row trains on
no rows either, by the other route.

**Gazetteer** counts admin places available to resolve, and \`rooftop\` marks the ${rooftop.length}
${rooftop.length === 1 ? "jurisdiction" : "jurisdictions"} whose rooftop database a consumer can obtain.
Every other rooftop database is build-local.

A **weights package** can exist for a jurisdiction no graph was trained on. Most packages are data-only
overlays that share the model graph of \`@mailwoman/neural-weights-en-us\` or
\`@mailwoman/neural-weights-cjk\`.

**Board** reads checking rows over all the rows present. A checking row has \`status: pass\`, and
any other row only tracks. A jurisdiction reading
\`—\` has no board row. That jurisdiction is unmeasured rather than failing. The board is the two-letter
country directories under \`gauntlet/cases/\`, so a sweep row under \`generalization/\` isn't a board row.

**Tested to** is the deepest [support target](./support.mdx) for the jurisdiction, in any input language and
script.

**Groupings** lists the country groupings the jurisdiction belonged to on ${membershipDate}, by grouping ID.

## Counts

| reading | jurisdictions |
| --- | ---: |
| declared in this table | ${sorted.length} |
| corpus holds at least one row | ${withRows.length} |
| of those, at least one street row | ${withStreetRows.length} |
| admitted by \`country_weights\` | ${admitted.length} |
| admitted, zero corpus rows | ${admittedEmpty.length} |
| corpus rows no shipped graph admits | ${droppedWithRows.length} |
| declined by every shipped config | ${notAdmitted.length} |
| absent from every layer | ${absent.length} |
| rooftop geocoding a consumer can obtain | ${rooftop.length} |
| has a weights package | ${packaged.length} |
| has a support target | ${sorted.filter((code) => deepestTarget.has(code)).length} |

## Country groupings

Membership is read on ${membershipDate}. Each count after **members** reads as covered members of all members.
An organization's members come from Wikidata, and a classification's from its publisher's list.
\`packages/registry/data/manifests/coverage.json\` records each grouping's Wikidata statements that state no
role or no start date, and the members whose Wikidata item holds no ISO 3166-1 code.

| grouping | name | members | corpus rows | street rows | address-form rows | admitted | gazetteer | cited layout | held out | board | support target |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${groupingTableRows.join("\n")}

A member code outside ISO 3166-1 that the jurisdiction table doesn't hold is read through the jurisdictions its
publisher states it covers, listed in \`memberJurisdictions\` of \`${relativeToRepo(GROUPING_REQUIREMENTS_PATH)}\`
with the publisher's words: the World Bank's \`JG\`, its Channel Islands economy, is read as \`GG\` and \`JE\`,
and it holds a column only when both do. The World Bank's \`XK\` is a jurisdiction code the table holds, so it is
read as itself. A code in neither place prints as unreadable.

### Grouping tiers

The members of a tier grouping must hold every column the tier requires. \`${relativeToRepo(GROUPING_REQUIREMENTS_PATH)}\`
lists the tiers, the columns each requires and each tier's debt: the missing cells measured on
${requirements.debtMeasuredOn}. \`yarn mwops health grouping-coverage\` fails when a tier's missing cells rise above its
debt, so the count can only fall. A grouping without a tier is reported above and holds no requirement.

${tierLines.join("\n")}

## Every jurisdiction

| code | name | corpus rows | street rows | address-form rows | admitted by | gazetteer | weights | cited layout | held out | board | tested to | groupings |
| --- | --- | --- | ---: | ---: | --- | ---: | --- | --- | ---: | ---: | --- | --- |
${rows.join("\n")}

${
	droppedWithRows.length
		? `## Corpus rows no shipped graph admits

${droppedWithRows.map((code) => `\`${code}\` (${measured.get(code)!.corpusRows.toLocaleString()})`).join(", ")}

Each of these holds corpus rows and appears in neither shipped graph's \`country_weights\`, so those
rows train no shipped model. A jurisdiction here that also has a weights package is served by a data-only overlay
over a graph that was never taught it.

`
		: ""
}${
	nextConfig
		? `## Jurisdictions the second config would newly admit

${newlyAdmitted.length ? newlyAdmitted.map((code) => `\`${code}\``).join(" ") : "None."}

Admission is not teaching. Each of these trains on no rows until the corpus holds a row for it.

It stops admitting ${nextDrops.length} of the jurisdictions a shipped graph admits${nextDrops.length ? `: ${nextDrops.map((code) => `\`${code}\``).join(" ")}` : "."}

`
		: ""
}## Separately modelled postal jurisdictions

A postal regime is a way of writing an address that doesn't follow its ISO code's own hierarchy.
Each row states what the repository models rather than what the regime is.

| regime | kind | codes | coverage |
| --- | --- | --- | --- |
${regimeRows.join("\n")}

### A corpus row whose country isn't a jurisdiction

\`XK\` is an operational code the register enumerates, so it holds a row in the table above. \`ZZ\` holds none:
it is the ISO 3166-1 user-assigned range, the register enumerates no jurisdiction for it, and
\`mailwoman data coverage\` reports its rows under \`countryLess\` rather than as a jurisdiction. A reader
counting the census's countries mustn't count it as one.

${countryLessLines}

## Regeneration

The census reads the corpus on the data root, so this page is generated on a host that holds it:

\`\`\`sh
node packages/mailwoman/tools/dev-tools/corpus/jurisdiction-coverage.run.ts --refresh
\`\`\`

## See also

- [Data and locales](./data-and-locales.mdx) lists the data bundles and weight families a user can install.
- [Supported languages and countries](./support.mdx) lists tested support targets by country, language, and script.
`

const out = values.out ?? repoRootPath("docs", "articles", "reference", "coverage.mdx")

await writeLocalTextFile(page, out)

console.log(`wrote ${out}`)
console.log(
	`  ${sorted.length} jurisdictions, ${withRows.length} with corpus rows, ${withStreetRows.length} with street rows`
)
console.log(
	`  ${admittedEmpty.length} admitted with no rows, ${notAdmitted.length} not admitted, ${absent.length} absent everywhere`
)
