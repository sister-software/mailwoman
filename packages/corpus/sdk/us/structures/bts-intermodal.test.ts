// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import { BTSIntermodalTableKind, parseBTSIntermodalFeature } from "#sdk/us/structures/bts-intermodal"
import { normalizeUNLocode, wpiTerminalRecord } from "#sdk/us/structures/nga-wpi"

test("parseBTSIntermodalFeature decodes Rail TOFC/COFC, Marine Ro/Ro, and Air-to-Truck features", () => {
	const rail = parseBTSIntermodalFeature(
		{
			attributes: {
				OBJECTID: 1,
				TERMINAL: "Seaport",
				PORT: "Port of Olympia",
				TERM_ADDRESS: "911 Washington St NE",
				ACCESS_RD: "Franklin St NE",
				CITY: "Olympia",
				STATE: "WA",
				ZIP_CODE: "98501",
				RAIL_CO: "BNSF, UP via OYLO",
				SPLC: "846330",
				LAT: 47.052067,
				LON: -122.900205,
			},
		},
		BTSIntermodalTableKind.RailTOFCCOFC
	)

	expect(rail).toMatchObject({
		btsID: "rail:1",
		mode: "rail_ramp",
		name: "Seaport",
		accessRoad: "Franklin St NE",
		splc: "846330",
		country: "US",
	})

	const air = parseBTSIntermodalFeature(
		{
			attributes: { OBJECTID: 2, LOCID: "PIT", FACILITY_C: "Federal Express" },
			geometry: { x: -80.237486, y: 40.50444 },
		},
		BTSIntermodalTableKind.AirToTruck
	)

	expect(air).toMatchObject({
		btsID: "air:2",
		mode: "intermodal",
		iata: "PIT",
		operator: "Federal Express",
	})
})

test("wpiTerminalRecord extracts Column 6 UN/LOCODE and harbor attributes", () => {
	expect(normalizeUNLocode("US NYC")).toBe("USNYC")
	expect(normalizeUNLocode("nl rtm")).toBe("NLRTM")
	expect(normalizeUNLocode("")).toBeNull()

	const rec = wpiTerminalRecord({
		world_port_index_number: "8225.0",
		main_port_name: "Annapolis",
		un_locode: "US ANP",
		country_code: "United States",
		harbor_size: "Very Small",
		harbor_type: "River (Natural)",
		channel_depth_m: "4.9",
		cargo_pier_depth_m: "3.4",
		first_port_of_entry: "Yes",
		latitude: "38.978",
		longitude: "-76.492",
	})

	expect(rec).toEqual({
		wpiID: "8225",
		name: "Annapolis",
		country: "US",
		unLocode: "USANP",
		latitude: 38.978,
		longitude: -76.492,
		harborSize: "Very Small",
		harborType: "River (Natural)",
		channelDepthMeters: 4.9,
		cargoPierDepthMeters: 3.4,
		firstPortOfEntry: true,
	})
})
