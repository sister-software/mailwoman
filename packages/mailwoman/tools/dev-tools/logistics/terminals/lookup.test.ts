// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { LayerTier } from "@mailwoman/core/layers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { UNLocodeLookup } from "@mailwoman/un-locode-lookup"
import { expect, test } from "vitest"

import { buildFreightTerminalDatabase } from "#tools/dev-tools/logistics/terminals/build"
import { TerminalLookup } from "#tools/dev-tools/logistics/terminals/lookup"
import { TerminalCodeType, TerminalMode } from "#tools/dev-tools/logistics/terminals/schema"

test("buildFreightTerminalDatabase seals a multi-source layer with clean UN/LOCODEs and NGA disclaimer", async () => {
	await using scratch = await temporaryDirectory("terminals-layer-")

	const wpiPath = scratch.path("wpi.csv")
	const wikidataPath = scratch.path("wd.csv")
	const airportsPath = scratch.path("airports.csv")
	const railPath = scratch.path("bts-rail.json")
	const dbPath = scratch.path("terminals.db")

	await writeLocalTextFile(
		[
			"World Port Index Number,Main Port Name,UN/LOCODE,Country Code,Harbor Size,Harbor Type,Channel Depth (m),Cargo Pier Depth (m),First Port of Entry,Latitude,Longitude",
			"16080.0,New York,US NYC,United States,Large,Coastal (Natural),15.2,14.0,Yes,40.668,-74.045",
			"31140.0,Rotterdam,NL RTM,Netherlands,Large,River (Natural),22.0,18.0,Yes,51.922,4.479",
		].join("\n") + "\n",
		wpiPath
	)

	await writeLocalTextFile(
		[
			"item,code,label,coord",
			"http://www.wikidata.org/entity/Q60,USNYC,New York City,Point(-74.006 40.7128)",
			"http://www.wikidata.org/entity/Q1297,USCHI,Chicago,Point(-87.6298 41.8781)",
		].join("\n") + "\n",
		wikidataPath
	)

	await writeLocalTextFile(
		[
			"ident,type,name,latitude_deg,longitude_deg,iso_country,iso_region,municipality,iata_code,icao_code",
			"KLAX,large_airport,Los Angeles International Airport,33.9425,-118.408,US,US-CA,Los Angeles,LAX,KLAX",
		].join("\n") + "\n",
		airportsPath
	)

	await writeLocalJSONFile(
		{
			features: [
				{
					attributes: {
						OBJECTID: 1,
						TERMINAL: "Hobart Yard",
						TERM_ADDRESS: "3770 E Washington Blvd",
						ACCESS_RD: "E 26th St",
						CITY: "Los Angeles",
						STATE: "CA",
						ZIP_CODE: "90023",
						LAT: 34.006,
						LON: -118.198,
					},
				},
			],
		},
		railPath
	)

	const stats = await buildFreightTerminalDatabase({
		out: dbPath,
		ngaWPIPath: wpiPath,
		wikidataP1937Path: wikidataPath,
		ourAirportsPath: airportsPath,
		btsRailPath: railPath,
		sourceVintage: "2026-12-25",
		buildCmd: "test",
		buildSHA: "0000000",
		createdAt: "2026-12-25T00:00:00Z",
	})

	expect(stats.ngaWPIPorts).toBe(2)
	expect(stats.ngaWPIWithUNLocode).toBe(2)
	expect(stats.wikidataSkippedAlreadyInWPI).toBe(1)
	expect(stats.wikidataUNLocodeFallback).toBe(1)
	expect(stats.ourAirportsOpenWithCode).toBe(1)
	expect(stats.btsRailRamps).toBe(1)

	using lookup = new TerminalLookup({ databasePath: dbPath.toString() })
	const manifest = await lookup.manifest()

	expect(manifest.tier).toBe(LayerTier.Shipped)
	expect(manifest.license).not.toContain("ODbL")
	expect(manifest.attribution).toContain("National Geospatial-Intelligence Agency")
	expect(manifest.attribution).toContain("not approved, authorized or endorsed")

	// NGA WPI stays authoritative for US NYC and NL RTM.
	const nyc = lookup.byCode("US NYC", TerminalCodeType.UNLocode)
	const rtm = lookup.byCode("NL RTM", TerminalCodeType.UNLocode)
	const chi = lookup.byCode("USCHI", TerminalCodeType.UNLocode)
	const lax = lookup.byCode("LAX", TerminalCodeType.IATA)

	expect(nyc[0]?.sourceID).toBe("nga-world-port-index")
	expect(rtm[0]?.channelDepthMeters).toBe(22)
	expect(chi[0]?.sourceID).toBe("wikidata-p1937")
	expect(lax[0]?.mode).toBe(TerminalMode.Airport)

	const nearestRamp = lookup.nearestByMode(34, -118.2, TerminalMode.RailRamp, 50, 3)

	expect(nearestRamp[0]?.name).toBe("Hobart Yard")
	expect(nearestRamp[0]?.accessRoad).toBe("E 26th St")
})

test("UNLocodeLookup reports schema columns via PRAGMA table_info for pre-existing databases", async () => {
	await using scratch = await temporaryDirectory("unlocode-compat-")
	const dbPath = scratch.path("legacy-un-locode.db")

	interface LegacyUNLocodeDatabase {
		un_locode: {
			country: string
			location: string
			name: string | null
			nameNorm: string | null
			lat: number | null
			lon: number | null
		}
	}

	{
		using db = new DatabaseClient<LegacyUNLocodeDatabase>(dbPath.toString())

		db.exec(
			"CREATE TABLE un_locode (country TEXT NOT NULL, location TEXT NOT NULL, name TEXT, nameNorm TEXT, lat REAL, lon REAL)"
		)

		db.exec("INSERT INTO un_locode VALUES ('US','NYC','New York','new york',40.71,-74.0)")
	}

	using lookup = new UNLocodeLookup({ databasePath: dbPath.toString() })

	expect(lookup.hasColumn("country")).toBe(true)
	expect(lookup.hasColumn("functionFlags")).toBe(false)
	expect(lookup.byName("US", "New York")).toBe("US NYC")
})
