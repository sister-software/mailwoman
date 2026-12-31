// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Normalizes the country groupings from their pinned sources into one groupings table
 *   and one table of membership intervals.
 *
 *   An organization's members are Wikidata statements through the property its
 *   definition names, P463 ("member of") or P527 ("has part(s)").
 *   The other property is read too, and the report lists the codes on which the two disagree.
 *
 *   A classification's members come from its publisher's list: the World Bank's country API,
 *   and the IMF advanced-economy list in a pinned Wikipedia revision.
 *
 *   A grouping whose statements can't be classified is kept with the reasons in `blockedBy`,
 *   and its members are left out of the membership table.
 *   It never reads as a grouping with no members.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { GroupingID } from "@mailwoman/registry/artifacts/groupings/groupings"
import type {
	CountryRecord,
	GroupingRecord,
	MemberCodeStatus,
	MembershipRole,
	MembershipRow,
	StatedDate,
} from "@mailwoman/registry/types"

import { readOurAirportsContinents, type SPARQLResults } from "#tools/dev-tools/registry/normalize"
import type { GroupingDefinitions } from "#tools/dev-tools/registry/sources"

/**
 * The version of the rules below.
 * A change that moves a row's bytes moves this number.
 */
export const GROUPING_NORMALIZATION_VERSION = 2

export interface NormalizedGroupings {
	profile: string
	normalizationVersion: number
	groupings: GroupingRecord[]
	records: MembershipRow[]
}

/**
 * What the normalizer found about one grouping that the tables don't hold.
 */
export interface GroupingReport {
	/**
	 * Membership rows by role, before any were left out.
	 */
	roles: Partial<Record<MembershipRole, number>>
	/**
	 * Rows whose statement states no role, read as `member`.
	 */
	withoutRole: number
	withoutStart: number
	/**
	 * Wikidata members whose item holds no ISO 3166-1 record, such as a kingdom item beside its country item.
	 */
	uncoded: string[]
	/**
	 * For an organization or continent: codes the selected source states
	 * and the cross-check source doesn't, and the reverse.
	 */
	crossCheck: { property: string; otherStates: number; onlySelected: string[]; onlyOther: string[] } | null
	/**
	 * For a continent grouping: active member codes that belong to more than one continent
	 * grouping, mapped to their sorted continent grouping IDs.
	 */
	transcontinental?: Record<string, string[]>
}

export interface GroupingSources {
	definitions: GroupingDefinitions
	countries: readonly CountryRecord[]
	p463: SPARQLResults
	p527: SPARQLResults
	continentsP30?: SPARQLResults
	ourAirportsCountriesCSV?: string
	worldbank: unknown
	worldbankAsOf: string | null
	wikitext: string
	wikitextAsOf: string | null
	profile: string
}

const ENTITY = "http://www.wikidata.org/entity/"

/**
 * Wikidata's `wikibase:timePrecision` for a date stated to the day.
 */
const DAY_PRECISION = 11

/**
 * Wikidata's `wikibase:timePrecision` for a date stated to the month.
 */
const MONTH_PRECISION = 10

/**
 * Reads a Wikidata time value at its stated precision.
 *
 * Every precision coarser than a month, such as a year, decade or century,
 * reads as the year Wikidata stores.
 * A membership date stated that coarsely still places the change within that year.
 */
export function statedDate(value: string | undefined, precision: string | undefined): StatedDate | null {
	if (!value) return null

	const match = /^\+?(\d{4})-(\d{2})-(\d{2})/.exec(value)

	if (!match) throw new Error(`unreadable Wikidata time ${value}`)

	const [, year, month, day] = match
	const level = Number(precision)

	if (level >= DAY_PRECISION) return { date: `${year}-${month}-${day}`, precision: "day" }

	if (level === MONTH_PRECISION) return { date: `${year}-${month}-01`, precision: "month" }

	return { date: `${year}-01-01`, precision: "year" }
}

interface Statement {
	org: string
	member: string
	id: string
	roles: string[]
	start: StatedDate | null
	end: StatedDate | null
}

/**
 * Folds the query's rows, one per statement and role, into statements, leaving out deprecated ones.
 */
export function readStatements(results: SPARQLResults, groupColumn = "org"): Statement[] {
	const byID = new Map<string, Statement>()

	for (const row of results.results.bindings) {
		if (row["rank"]?.value.endsWith("#DeprecatedRank")) continue

		const id = row["statement"]!.value.replace(`${ENTITY}statement/`, "")
		const role = row["role"]?.value.replace(ENTITY, "")
		const existing = byID.get(id)

		if (existing) {
			if (role && !existing.roles.includes(role)) {
				existing.roles.push(role)
			}

			continue
		}

		byID.set(id, {
			org: row[groupColumn]!.value.replace(ENTITY, ""),
			member: row["member"]!.value.replace(ENTITY, ""),
			id,
			roles: role ? [role] : [],
			start: statedDate(row["start"]?.value, row["startPrecision"]?.value),
			end: statedDate(row["end"]?.value, row["endPrecision"]?.value),
		})
	}

	return [...byID.values()]
}

/**
 * The code status of an alpha-2 code: its ISO record's status, or `source-extension`
 * for a code no record holds.
 */
function codeStatus(code: string, byAlpha2: ReadonlyMap<string, CountryRecord>): MemberCodeStatus {
	return byAlpha2.get(code)?.status ?? "source-extension"
}

function emptyReport(): GroupingReport {
	return { roles: {}, withoutRole: 0, withoutStart: 0, uncoded: [], crossCheck: null }
}

/**
 * Reads the IMF advanced economies from the "IMF advanced economies" section of the article.
 *
 * The section lists the IMF's economies and then, after a "Plus" line
 * or with a `<sup>d</sup>` mark, the entries the CIA adds.
 * Only the IMF's entries are read.
 *
 * The section's own count ("43 countries and territories") is compared with the entries read,
 * and a difference is returned as a reason to block the grouping.
 */
export function readIMFAdvanced(wikitext: string): { names: string[]; stated: number | null } {
	const start = wikitext.search(/==\s*IMF advanced economies\s*==+/)

	if (start < 0) throw new Error("the pinned article has no IMF advanced economies section")

	// The section ends at the next heading of any level, so a later subsection's list isn't read as the IMF's.
	const rest = wikitext.slice(start + 2)
	const end = rest.search(/\n=+[^=\n]/)
	const section = end < 0 ? rest : rest.slice(0, end)
	const names: string[] = []
	let inAddition = false

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- One article section of about 60 lines, already resident.
	for (const line of section.split("\n")) {
		if (/^Plus\b/.test(line.trim())) {
			inAddition = true

			continue
		}

		if (line.trim() === "}}") {
			inAddition = false

			continue
		}

		if (inAddition || line.includes("<sup>d</sup>")) continue

		const flag = /\{\{flag country\|([^}|]+)(?:\|name=([^}|]+))?\}\}/.exec(line)

		if (line.trimStart().startsWith("*") && flag) {
			names.push((flag[2] ?? flag[1]!).trim())
		}
	}

	const stated = /(\d+) countries and territories are officially listed/.exec(section)

	return { names, stated: stated ? Number(stated[1]) : null }
}

/**
 * Serializes the groupings with one grouping and one membership row per line, so a repin diffs by row.
 */
export function formatGroupings(normalized: NormalizedGroupings): string {
	const lines = (rows: readonly unknown[]): string => rows.map((row) => `\t\t${stringifyJSON(row)}`).join(",\n")

	return (
		`{\n\t"profile": ${stringifyJSON(normalized.profile)},\n` +
		`\t"normalizationVersion": ${normalized.normalizationVersion},\n` +
		`\t"groupings": [\n${lines(normalized.groupings)}\n\t],\n` +
		`\t"records": [\n${lines(normalized.records)}\n\t]\n}\n`
	)
}

interface WorldBankCountry {
	id: string
	iso2Code: string
	incomeLevel: { id: string }
}

interface TaggedRow {
	row: MembershipRow
	originalStartNull: boolean
}

type GroupingDefinition = GroupingDefinitions["groupings"][number]

type WikidataGroupingSource = Extract<GroupingDefinition["source"], { type: "wikidata" }>

const dayDate = (date: string): StatedDate => ({ date, precision: "day" })

function clampStart(start: StatedDate | null, inception: string | undefined): StatedDate | null {
	if (!inception) return start

	return !start || start.date < inception ? dayDate(inception) : start
}

/**
 * Normalizes one Wikidata organization grouping's direct statements and member overrides.
 */
function normalizeWikidataGrouping(
	groupingID: GroupingID,
	source: WikidataGroupingSource,
	statements: { P463: readonly Statement[]; P527: readonly Statement[] },
	definitions: GroupingDefinitions,
	wikidataItemByGrouping: ReadonlyMap<string, string>,
	recordOf: (member: string) => CountryRecord | undefined,
	report: GroupingReport,
	blockedBy: string[]
): TaggedRow[] {
	const rows: TaggedRow[] = []
	const properties = source.property === "both" ? (["P463", "P527"] as const) : [source.property]

	const includedItems = new Set(
		(source.includeGroupings ?? [])
			.map((entry) => wikidataItemByGrouping.get(entry.grouping))
			.filter((item): item is string => item != null)
	)

	const codesOf = (property: "P463" | "P527"): Set<string> => {
		const codes = new Set<string>()

		for (const statement of statements[property]) {
			if (statement.org !== source.item) continue

			const record = recordOf(statement.member)

			if (record) {
				codes.add(record.alpha2)
			}
		}

		return codes
	}

	for (const statement of properties.flatMap((property) => statements[property])) {
		if (statement.org !== source.item || includedItems.has(statement.member)) continue

		const record = recordOf(statement.member)

		if (!record) {
			report.uncoded.push(statement.member)

			continue
		}

		const roles = statement.roles.map((role: string) => definitions.roles[role] ?? null)
		const unknown = statement.roles.filter((role: string) => !definitions.roles[role])

		if (unknown.length) {
			blockedBy.push(`statement ${statement.id} has role ${unknown.join(", ")}, which the role table omits`)

			continue
		}

		const parsedRole: MembershipRole = roles.find((value: MembershipRole | null) => value !== "member") ?? "member"
		const override = source.memberOverrides?.[record.alpha2]

		if (!statement.roles.length && !override?.role && !override?.suspendedSince) {
			report.withoutRole++
		}

		if (override?.suspendedSince) {
			const start = clampStart(override.start ? dayDate(override.start) : statement.start, source.inception)
			const end = dayDate(override.end ?? override.suspendedSince)
			const suspendedStart = dayDate(override.suspendedSince)

			if (!start) {
				report.withoutStart++
			}

			report.roles.member = (report.roles.member ?? 0) + 1
			report.roles.suspended = (report.roles.suspended ?? 0) + 1

			rows.push({
				row: {
					grouping: groupingID,
					code: record.alpha2,
					codeStatus: record.status,
					role: "member",
					start,
					end,
					evidence: `wikidata:${statement.id}`,
				},
				originalStartNull: !override.start && !statement.start,
			})

			rows.push({
				row: {
					grouping: groupingID,
					code: record.alpha2,
					codeStatus: record.status,
					role: "suspended",
					start: suspendedStart,
					end: null,
					evidence: `wikidata:${statement.id}`,
				},
				originalStartNull: false,
			})

			continue
		}

		const role: MembershipRole = override?.role ?? parsedRole
		const rawStart = override?.start ? dayDate(override.start) : statement.start
		const end = override?.end ? dayDate(override.end) : statement.end

		if (source.inception && end && end.date <= source.inception) continue

		const start = clampStart(rawStart, source.inception)

		report.roles[role] = (report.roles[role] ?? 0) + 1

		if (!start) {
			report.withoutStart++
		}

		rows.push({
			row: {
				grouping: groupingID,
				code: record.alpha2,
				codeStatus: record.status,
				role,
				start,
				end,
				evidence: `wikidata:${statement.id}`,
			},
			originalStartNull: !rawStart,
		})
	}

	// A cross-check needs a second set of statements.
	// An organization read through both properties has none, and one whose other property
	// states no member is reported with that count rather than with every member listed.
	if (source.property !== "both") {
		const selected = codesOf(source.property)
		const otherProperty = source.property === "P463" ? "P527" : "P463"
		const other = codesOf(otherProperty)

		report.crossCheck = {
			property: otherProperty,
			otherStates: other.size,
			onlySelected: other.size ? [...selected].filter((code) => !other.has(code)).toSorted() : [],
			onlyOther: [...other].filter((code) => !selected.has(code)).toSorted(),
		}
	}

	return rows
}

/**
 * Expands `includeGroupings` declarations after primary normalization, preserving dated intervals.
 */
function expandIncludedGroupings(
	definitions: GroupingDefinitions,
	groupings: readonly GroupingRecord[],
	rowsByGrouping: Map<string, TaggedRow[]>,
	reports: Record<string, GroupingReport>
): void {
	const groupingByID = new Map(groupings.map((grouping) => [grouping.id, grouping]))

	for (const definition of definitions.groupings) {
		if (definition.source.type !== "wikidata" || !definition.source.includeGroupings?.length) continue

		const groupingID = definition.id as GroupingID
		const grouping = groupingByID.get(groupingID)!
		const report = reports[definition.id]!
		const ownRows = rowsByGrouping.get(definition.id)!
		const derivedRows: TaggedRow[] = []
		const datedIncludedCodes = new Set<string>()

		for (const inclusion of definition.source.includeGroupings) {
			const target = groupingByID.get(inclusion.grouping as GroupingID)

			if (!target) {
				grouping.blockedBy.push(`included grouping ${inclusion.grouping} is not declared`)

				continue
			}

			if (target.blockedBy.length) {
				grouping.blockedBy.push(`included grouping ${inclusion.grouping} is blocked`)

				continue
			}

			const inception = inclusion.inception ?? definition.source.inception
			const targetRows = rowsByGrouping.get(inclusion.grouping) ?? []

			for (const { row } of targetRows) {
				if (row.role !== "member") continue

				if (inception && row.end && row.end.date <= inception) continue

				const start = clampStart(row.start, inception)

				if (start) {
					datedIncludedCodes.add(row.code)
				}

				derivedRows.push({
					row: {
						grouping: groupingID,
						code: row.code,
						codeStatus: row.codeStatus,
						role: "member",
						start,
						end: row.end,
						evidence: row.evidence,
					},
					originalStartNull: !start,
				})
			}
		}

		// Drop undated direct statements when an included grouping supplies a dated interval.
		// Otherwise an undated EEA P463 claim would overwrite a later EU accession date.
		const keptDirect = ownRows.filter(
			(entry) => !(entry.originalStartNull && entry.row.end === null && datedIncludedCodes.has(entry.row.code))
		)

		const merged = [...keptDirect, ...derivedRows]

		rowsByGrouping.set(definition.id, merged)
		report.roles = {}
		report.withoutStart = 0

		for (const { row } of merged) {
			report.roles[row.role] = (report.roles[row.role] ?? 0) + 1

			if (!row.start) {
				report.withoutStart++
			}
		}
	}
}

/**
 * Normalizes every declared grouping.
 *
 * Returns the tables and a report per grouping for the coverage declaration.
 */
export function normalizeGroupings(sources: GroupingSources): {
	normalized: NormalizedGroupings
	reports: Record<string, GroupingReport>
} {
	const byEntity = new Map(sources.countries.map((record) => [record.entityID.replace("wikidata:", ""), record]))
	const byAlpha2 = new Map(sources.countries.map((record) => [record.alpha2, record]))
	const byName = new Map(sources.countries.map((record) => [record.name, record]))
	const statements = { P463: readStatements(sources.p463), P527: readStatements(sources.p527) }
	const continentStatements = sources.continentsP30 ? readStatements(sources.continentsP30, "continent") : null

	const ourAirportsContinents = sources.ourAirportsCountriesCSV
		? readOurAirportsContinents(sources.ourAirportsCountriesCSV)
		: null

	const groupings: GroupingRecord[] = []
	const records: MembershipRow[] = []
	const reports: Record<string, GroupingReport> = {}
	const rowsByGrouping = new Map<string, TaggedRow[]>()

	const wikidataItemByGrouping = new Map<string, string>(
		sources.definitions.groupings.flatMap((definition) =>
			definition.source.type === "wikidata" ? [[definition.id, definition.source.item]] : []
		)
	)

	const recordOf = (member: string): CountryRecord | undefined => {
		const alias = sources.definitions.entities[member]

		return alias ? byAlpha2.get(alias) : byEntity.get(member)
	}

	for (const definition of sources.definitions.groupings) {
		const groupingID = definition.id as GroupingID
		const report = emptyReport()
		const blockedBy: string[] = []
		let rows: TaggedRow[] = []
		const source = definition.source
		let label: string
		let asOf: string | null = null

		if (source.type === "wikidata") {
			label = `wikidata:${source.item} ${source.property}`

			rows = normalizeWikidataGrouping(
				groupingID,
				source,
				statements,
				sources.definitions,
				wikidataItemByGrouping,
				recordOf,
				report,
				blockedBy
			)
		} else if (source.type === "wikidata-continent") {
			if (!continentStatements) {
				throw new Error(`grouping ${definition.id} requires continentsP30 source data`)
			}

			label = `wikidata:${source.items.join("+")} P30`

			const wantedItems = new Set(source.items)
			const activeSelected = new Set<string>()

			for (const statement of continentStatements) {
				if (!wantedItems.has(statement.org)) continue

				const record = recordOf(statement.member)

				if (!record) {
					report.uncoded.push(statement.member)

					continue
				}

				report.roles.member = (report.roles.member ?? 0) + 1

				report.withoutRole++

				if (!statement.start) {
					report.withoutStart++
				}

				if (!statement.end && record.status === "officially-assigned") {
					activeSelected.add(record.alpha2)
				}

				rows.push({
					row: {
						grouping: groupingID,
						code: record.alpha2,
						codeStatus: record.status,
						role: "member",
						start: statement.start,
						end: statement.end,
						evidence: `wikidata:${statement.id}`,
					},
					originalStartNull: !statement.start,
				})
			}

			if (ourAirportsContinents) {
				const other = ourAirportsContinents.get(source.ourAirportsCode) ?? new Set<string>()

				report.crossCheck = {
					property: `ourairports:continent=${source.ourAirportsCode}`,
					otherStates: other.size,
					onlySelected: other.size ? [...activeSelected].filter((code) => !other.has(code)).toSorted() : [],
					onlyOther: [...other].filter((code) => !activeSelected.has(code)).toSorted(),
				}
			}
		} else if (source.type === "worldbank-income") {
			label = `worldbank-countries ${source.level}`
			asOf = sources.worldbankAsOf

			const [, countries] = sources.worldbank as [unknown, WorldBankCountry[]]

			for (const country of countries) {
				if (country.incomeLevel.id !== source.level) continue

				report.roles.member = (report.roles.member ?? 0) + 1

				rows.push({
					row: {
						grouping: groupingID,
						code: country.iso2Code,
						codeStatus: codeStatus(country.iso2Code, byAlpha2),
						role: "member",
						start: null,
						end: null,
						evidence: `worldbank:${country.id}`,
					},
					originalStartNull: true,
				})
			}
		} else {
			label = "wikipedia-developed-country"
			asOf = sources.wikitextAsOf

			const { names, stated } = readIMFAdvanced(sources.wikitext)

			if (stated !== null && stated !== names.length) {
				blockedBy.push(`the section states ${stated} economies and lists ${names.length}`)
			}

			for (const name of names) {
				const code = source.aliases[name] ?? byName.get(name)?.alpha2

				if (!code) {
					blockedBy.push(`"${name}" matches no ISO record name and no alias`)

					continue
				}

				report.roles.member = (report.roles.member ?? 0) + 1

				rows.push({
					row: {
						grouping: groupingID,
						code,
						codeStatus: codeStatus(code, byAlpha2),
						role: "member",
						start: null,
						end: null,
						evidence: `wikipedia:${name}`,
					},
					originalStartNull: true,
				})
			}
		}

		groupings.push({
			id: groupingID,
			name: definition.name,
			kind: definition.kind,
			category: definition.category,
			source: label,
			asOf,
			blockedBy,
		})

		reports[definition.id] = report
		rowsByGrouping.set(definition.id, rows)
	}

	expandIncludedGroupings(sources.definitions, groupings, rowsByGrouping, reports)

	for (const grouping of groupings) {
		const rows = rowsByGrouping.get(grouping.id) ?? []

		if (!grouping.blockedBy.length && !rows.some((entry) => entry.row.role === "member")) {
			grouping.blockedBy.push(`${grouping.source} states no member`)
		}

		if (!grouping.blockedBy.length) {
			records.push(...rows.map((entry) => entry.row))
		}
	}

	const continentIDs = new Set(
		groupings.filter((grouping) => grouping.kind === "continent").map((grouping) => grouping.id)
	)

	const activeContinents = new Map<string, Set<string>>()

	for (const row of records) {
		if (!continentIDs.has(row.grouping) || row.role !== "member" || row.end !== null) continue

		let memberContinents = activeContinents.get(row.code)

		if (!memberContinents) {
			memberContinents = new Set<string>()
			activeContinents.set(row.code, memberContinents)
		}

		memberContinents.add(row.grouping)
	}

	for (const id of continentIDs) {
		const transcontinental: Record<string, string[]> = {}

		for (const [code, continents] of [...activeContinents.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
			if (continents.size > 1 && continents.has(id)) {
				transcontinental[code] = [...continents].toSorted()
			}
		}

		reports[id]!.transcontinental = transcontinental
	}

	records.sort(
		(a, b) =>
			a.grouping.localeCompare(b.grouping) ||
			a.code.localeCompare(b.code) ||
			(a.start?.date ?? "").localeCompare(b.start?.date ?? "") ||
			a.evidence.localeCompare(b.evidence)
	)

	return {
		normalized: {
			profile: sources.profile,
			normalizationVersion: GROUPING_NORMALIZATION_VERSION,
			groupings,
			records,
		},
		reports,
	}
}
