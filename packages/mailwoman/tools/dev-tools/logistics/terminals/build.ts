// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builder for the sealed Freight Terminal Layer (`terminals.db`).
 *
 * Joins NGA World Port Index (US Gov PD, Column 6 UN/LOCODE), Wikidata `P1937` (CC0-1.0),
 * OurAirports (Public Domain), and BTS NTAD Intermodal (US Gov PD) into one readonly SQLite layer.
 */

import { ISO2_TO_NAME } from "@mailwoman/codex/country/country"
import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	sourcePresentCoverageCells,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { readCSVRecords } from "@mailwoman/corpus/recipes/scaffold"
import {
	BTS_INTERMODAL_SOURCES,
	BTSIntermodalTableKind,
	readBTSIntermodalJSON,
} from "@mailwoman/corpus/sdk/us/structures/bts-intermodal"
import {
	ngaWorldPortIndexStructures,
	type NGAWPIRow,
	normalizeUNLocode,
	wpiTerminalRecord,
} from "@mailwoman/corpus/sdk/us/structures/nga-wpi"
import { LayerTier } from "@mailwoman/license/publication"
import { shortCellToInt } from "@mailwoman/spatial/h3/cell"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { latLngToCell } from "@sister.software/h3"
import type { PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import {
	createFreightTerminalTables,
	type FreightTerminalDatabase,
	TerminalCodeType,
	TerminalMode,
} from "#tools/dev-tools/logistics/terminals/schema"

const TERMINAL_H3_RESOLUTION = 7
const TERMINAL_COVERAGE_RESOLUTION = 4
const MAX_LATITUDE_DEG = 90
const MAX_LONGITUDE_DEG = 180
const WKT_POINT = /^Point\(\s*(?<lon>-?\d+(?:\.\d+)?)\s+(?<lat>-?\d+(?:\.\d+)?)\s*\)$/i
const VALID_IATA_CODE = /^[A-Z]{3}$/
const VALID_ICAO_CODE = /^[A-Z0-9]{4}$/
const OPEN_AIRPORT_TYPES = new Set(["large_airport", "medium_airport", "small_airport"])

/**
 * One Wikidata `P1937` (`CC0-1.0`) UN/LOCODE row parsed from SPARQL CSV export.
 */
export interface WikidataUNLocodeRow {
	wikidataID: string
	unLocode: string
	country: string
	label: string
	latitude: number
	longitude: number
}

/**
 * Parses a Wikidata SPARQL CSV (`item,code,coord` or `item,code,label,coord`) into normalized rows.
 */
export async function readWikidataP1937CSV(path: PathBuilderLike): Promise<WikidataUNLocodeRow[]> {
	const seenCodes = new Set<string>()
	const rows: WikidataUNLocodeRow[] = []

	for await (const raw of CSVSpliterator.fromAsync<Record<string, string>>(path.toString(), {
		normalizeKeys: false,
	})) {
		const code = normalizeUNLocode(raw["code"])

		if (!code || seenCodes.has(code)) continue

		const coordText = raw["coord"]?.trim() ?? ""
		const match = WKT_POINT.exec(coordText)

		if (!match?.groups?.["lat"] || !match.groups["lon"]) continue

		const latitude = Number(match.groups["lat"])
		const longitude = Number(match.groups["lon"])

		if (
			!Number.isFinite(latitude) ||
			!Number.isFinite(longitude) ||
			Math.abs(latitude) > MAX_LATITUDE_DEG ||
			Math.abs(longitude) > MAX_LONGITUDE_DEG
		) {
			continue
		}

		const country = code.slice(0, 2)

		if (!ISO2_TO_NAME.has(country)) continue

		const itemURL = raw["item"]?.trim() ?? ""
		const wikidataID = itemURL.split("/").at(-1) || code
		const label = raw["label"]?.trim() || `${country} ${code.slice(2)}`

		seenCodes.add(code)

		rows.push({
			wikidataID,
			unLocode: code,
			country,
			label,
			latitude,
			longitude,
		})
	}

	return rows
}

/**
 * Input paths and provenance metadata for {@link buildFreightTerminalDatabase}.
 */
export interface BuildFreightTerminalOptions {
	out: PathBuilderLike
	ngaWPIPath?: PathBuilderLike
	ourAirportsPath?: PathBuilderLike
	wikidataP1937Path?: PathBuilderLike
	btsRailPath?: PathBuilderLike
	btsMarinePath?: PathBuilderLike
	btsAirPath?: PathBuilderLike
	sourceVintage: string
	buildCmd: string
	buildSHA: string
	createdAt: string
}

/**
 * Per-source row counts reported after building `terminals.db`.
 */
export interface FreightTerminalBuildStats {
	totalTerminals: number
	totalCodeMappings: number
	coverageCells: number
	ngaWPIPorts: number
	ngaWPIWithUNLocode: number
	wikidataUNLocodeFallback: number
	wikidataSkippedAlreadyInWPI: number
	ourAirportsOpenWithCode: number
	btsRailRamps: number
	btsMarineRoRo: number
	btsAirToTruck: number
}

interface TerminalInsertInput {
	terminalID: string
	mode: TerminalMode
	name: string
	country: string
	subdivision: string | null
	locality: string | null
	latitude: number
	longitude: number
	unLocode: string | null
	iata: string | null
	icao: string | null
	wpiID: string | null
	btsID: string | null
	accessRoad: string | null
	mailingAddress: string | null
	harborSize: string | null
	channelDepthM: number | null
	cargoPierDepthM: number | null
	sourceID: string
	license: string
}

/**
 * Builds the sealed, readonly Freight Terminal Layer (`terminals.db`).
 *
 * Keeps NGA WPI authoritative for commercial seaports and fills additional global UN/LOCODE
 * locations from CC0-1.0 Wikidata `P1937` with zero UNECE site-terms or ODbL dependency.
 */
export async function buildFreightTerminalDatabase(
	options: BuildFreightTerminalOptions
): Promise<FreightTerminalBuildStats> {
	const items: TerminalInsertInput[] = []
	const wpiLocodes = new Set<string>()

	let ngaWPIPorts = 0
	let ngaWPIWithUNLocode = 0
	let wikidataUNLocodeFallback = 0
	let wikidataSkippedAlreadyInWPI = 0
	let ourAirportsOpenWithCode = 0
	let btsRailRamps = 0
	let btsMarineRoRo = 0
	let btsAirToTruck = 0

	if (options.ngaWPIPath) {
		for await (const raw of readCSVRecords(options.ngaWPIPath)) {
			const rec = wpiTerminalRecord(raw as NGAWPIRow)

			if (!rec) continue

			ngaWPIPorts += 1

			if (rec.unLocode) {
				ngaWPIWithUNLocode += 1
				wpiLocodes.add(rec.unLocode)
			}

			items.push({
				terminalID: `wpi:${rec.wpiID}`,
				mode: TerminalMode.Port,
				name: rec.name,
				country: rec.country,
				subdivision: null,
				locality: rec.name,
				latitude: rec.latitude,
				longitude: rec.longitude,
				unLocode: rec.unLocode,
				iata: null,
				icao: null,
				wpiID: rec.wpiID,
				btsID: null,
				accessRoad: null,
				mailingAddress: null,
				harborSize: rec.harborSize,
				channelDepthM: rec.channelDepthMeters,
				cargoPierDepthM: rec.cargoPierDepthMeters,
				sourceID: "nga-world-port-index",
				license: "LicenseRef-USGov-Public-Domain",
			})
		}
	}

	if (options.wikidataP1937Path) {
		const wikidataRows = await readWikidataP1937CSV(options.wikidataP1937Path)

		for (const row of wikidataRows) {
			if (wpiLocodes.has(row.unLocode)) {
				wikidataSkippedAlreadyInWPI += 1

				continue
			}

			wikidataUNLocodeFallback += 1

			items.push({
				terminalID: `wd:${row.unLocode}`,
				mode: TerminalMode.Intermodal,
				name: row.label,
				country: row.country,
				subdivision: null,
				locality: row.label,
				latitude: row.latitude,
				longitude: row.longitude,
				unLocode: row.unLocode,
				iata: null,
				icao: null,
				wpiID: null,
				btsID: null,
				accessRoad: null,
				mailingAddress: null,
				harborSize: null,
				channelDepthM: null,
				cargoPierDepthM: null,
				sourceID: "wikidata-p1937",
				license: "CC0-1.0",
			})
		}
	}

	if (options.ourAirportsPath) {
		for await (const raw of readCSVRecords(options.ourAirportsPath)) {
			const row = raw as Record<string, string | undefined>
			const type = row["type"]?.trim() ?? ""

			if (!OPEN_AIRPORT_TYPES.has(type)) continue

			const country = row["iso_country"]?.trim().toUpperCase() ?? ""

			if (!ISO2_TO_NAME.has(country)) continue

			const rawIATA = row["iata_code"]?.trim().toUpperCase() ?? ""
			const rawICAO = row["icao_code"]?.trim().toUpperCase() ?? ""
			const iata = VALID_IATA_CODE.test(rawIATA) ? rawIATA : null
			const icao = VALID_ICAO_CODE.test(rawICAO) ? rawICAO : null

			if (!iata && !icao) continue

			const latitude = Number(row["latitude_deg"])
			const longitude = Number(row["longitude_deg"])
			const ident = row["ident"]?.trim()
			const name = row["name"]?.trim()

			if (!ident || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) continue

			ourAirportsOpenWithCode += 1

			items.push({
				terminalID: `oa:${ident}`,
				mode: TerminalMode.Airport,
				name,
				country,
				subdivision: row["iso_region"]?.trim() || null,
				locality: row["municipality"]?.trim() || null,
				latitude,
				longitude,
				unLocode: null,
				iata,
				icao,
				wpiID: null,
				btsID: null,
				accessRoad: null,
				mailingAddress: null,
				harborSize: null,
				channelDepthM: null,
				cargoPierDepthM: null,
				sourceID: "ourairports",
				license: "LicenseRef-OurAirports-Public-Domain",
			})
		}
	}

	const btsTables: Array<{ path: PathBuilderLike | undefined; kind: BTSIntermodalTableKind }> = [
		{ path: options.btsRailPath, kind: BTSIntermodalTableKind.RailTOFCCOFC },
		{ path: options.btsMarinePath, kind: BTSIntermodalTableKind.MarineRoRo },
		{ path: options.btsAirPath, kind: BTSIntermodalTableKind.AirToTruck },
	]

	for (const table of btsTables) {
		if (!table.path) continue

		const rows = await readBTSIntermodalJSON(table.path, table.kind)

		for (const rec of rows) {
			if (table.kind === BTSIntermodalTableKind.RailTOFCCOFC) {
				btsRailRamps += 1
			} else if (table.kind === BTSIntermodalTableKind.MarineRoRo) {
				btsMarineRoRo += 1
			} else {
				btsAirToTruck += 1
			}

			items.push({
				terminalID: `bts:${rec.btsID}`,
				mode: rec.mode,
				name: rec.name,
				country: rec.country,
				subdivision: rec.state ? `US-${rec.state}` : null,
				locality: rec.city,
				latitude: rec.latitude,
				longitude: rec.longitude,
				unLocode: null,
				iata: rec.iata,
				icao: null,
				wpiID: null,
				btsID: rec.btsID,
				accessRoad: rec.accessRoad,
				mailingAddress: rec.mailingAddress,
				harborSize: null,
				channelDepthM: null,
				cargoPierDepthM: null,
				sourceID: `bts-${table.kind}`,
				license: BTS_INTERMODAL_SOURCES.license,
			})
		}
	}

	const licenses =
		[...new Set(items.map((item) => item.license))].toSorted().join(" AND ") || "LicenseRef-USGov-Public-Domain"

	const attributionParts: string[] = []

	if (ngaWPIPorts) {
		attributionParts.push(ngaWorldPortIndexStructures.attribution)
	}

	if (btsRailRamps || btsMarineRoRo || btsAirToTruck) {
		attributionParts.push(BTS_INTERMODAL_SOURCES.attribution)
	}

	if (wikidataUNLocodeFallback) {
		attributionParts.push("Wikidata P1937 UN/LOCODE concordances (CC0-1.0).")
	}

	if (ourAirportsOpenWithCode) {
		attributionParts.push("OurAirports global airport directory (Public Domain).")
	}

	return buildSealedArtifact<
		FreightTerminalDatabase,
		{ totalTerminals: number; totalCodeMappings: number; coverageCounts: Map<number, number> },
		FreightTerminalBuildStats
	>({
		out: options.out,
		async createTables(db) {
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)
			await createFreightTerminalTables(db)
		},
		async ingest(db) {
			const insertTerminal = db.prepare(
				"INSERT OR REPLACE INTO terminal (" +
					"terminal_id, mode, name, country, subdivision, locality, latitude, longitude, h3_cell, " +
					"un_locode, iata, icao, wpi_id, bts_id, access_road, mailing_address, harbor_size, " +
					"channel_depth_m, cargo_pier_depth_m, source_id, license" +
					") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
			)

			const insertCode = db.prepare(
				"INSERT OR IGNORE INTO terminal_code (code_type, code_value, terminal_id) VALUES (?,?,?)"
			)

			const coverageCounts = new Map<number, number>()
			let totalCodeMappings = 0

			db.exec("BEGIN")

			try {
				for (const item of items) {
					const h3Cell = shortCellToInt(latLngToCell(item.latitude, item.longitude, TERMINAL_H3_RESOLUTION))
					const covCell = shortCellToInt(latLngToCell(item.latitude, item.longitude, TERMINAL_COVERAGE_RESOLUTION))

					insertTerminal.run(
						item.terminalID,
						item.mode,
						item.name,
						item.country,
						item.subdivision,
						item.locality,
						item.latitude,
						item.longitude,
						h3Cell,
						item.unLocode,
						item.iata,
						item.icao,
						item.wpiID,
						item.btsID,
						item.accessRoad,
						item.mailingAddress,
						item.harborSize,
						item.channelDepthM,
						item.cargoPierDepthM,
						item.sourceID,
						item.license
					)

					const codes: Array<[string, string | null]> = [
						[TerminalCodeType.UNLocode, item.unLocode],
						[TerminalCodeType.IATA, item.iata],
						[TerminalCodeType.ICAO, item.icao],
						[TerminalCodeType.WPIID, item.wpiID],
						[TerminalCodeType.BTSID, item.btsID],
					]

					for (const [codeType, codeValue] of codes) {
						if (!codeValue) continue

						insertCode.run(codeType, codeValue, item.terminalID)
						totalCodeMappings += 1
					}

					coverageCounts.set(covCell, (coverageCounts.get(covCell) ?? 0) + 1)
				}

				db.exec("COMMIT")
			} catch (error) {
				db.exec("ROLLBACK")
				throw error
			}

			return { totalTerminals: items.length, totalCodeMappings, coverageCounts }
		},
		async finish(db, streamed) {
			const coverageRows = sourcePresentCoverageCells(streamed.coverageCounts)

			await writeLayerCoverage(db, coverageRows)

			await writeLayerManifest(db, {
				name: "freight-terminals",
				version: options.sourceVintage,
				schemaVersion: 1,
				tier: LayerTier.Shipped,
				license: licenses,
				attribution: attributionParts.join(" "),
				source: "nga-wpi+wikidata-p1937+ourairports+bts-ntad",
				sourceVintage: options.sourceVintage,
				buildCmd: options.buildCmd,
				buildSHA: options.buildSHA,
				freshnessPolicy: LayerFreshnessPolicy.VersionedRefresh,
				spineKeys: { h3: { column: "terminal.h3_cell", resolution: TERMINAL_H3_RESOLUTION } },
				createdAt: options.createdAt,
				sourceRecords: {
					"nga-world-port-index": ngaWPIPorts,
					"nga-wpi-un-locode": ngaWPIWithUNLocode,
					"wikidata-p1937": wikidataUNLocodeFallback,
					ourairports: ourAirportsOpenWithCode,
					"bts-rail-tofc-cofc": btsRailRamps,
					"bts-marine-roro": btsMarineRoRo,
					"bts-air-to-truck": btsAirToTruck,
				},
				sourceURL: null,
				sourceSHA256: null,
				sourceFilename: null,
				sourceSnapshotDate: options.sourceVintage,
				transformations: [
					"Kept NGA WPI Column 6 authoritative for commercial seaport UN/LOCODEs",
					"Added CC0-1.0 Wikidata P1937 UN/LOCODEs only where not already covered by NGA WPI",
				],
			})

			return {
				totalTerminals: streamed.totalTerminals,
				totalCodeMappings: streamed.totalCodeMappings,
				coverageCells: coverageRows.length,
				ngaWPIPorts,
				ngaWPIWithUNLocode,
				wikidataUNLocodeFallback,
				wikidataSkippedAlreadyInWPI,
				ourAirportsOpenWithCode,
				btsRailRamps,
				btsMarineRoRo,
				btsAirToTruck,
			}
		},
	})
}
