// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Typed SQLite schema for the sealed Freight Terminal Layer (`terminals.db`).
 *
 * Joins NGA WPI, OurAirports, BTS NTAD Intermodal, and Wikidata `P1937` UN/LOCODE rows.
 */

import type { layerschemadatabase } from "@mailwoman/core/layers"
import type { Kysely } from "kysely"

/**
 * Transport mode of a freight terminal row.
 */
export const TerminalMode = {
	Port: "port",
	RailRamp: "rail_ramp",
	Airport: "airport",
	Intermodal: "intermodal",
} as const

export type TerminalMode = (typeof TerminalMode)[keyof typeof TerminalMode]

/**
 * Canonical identifier namespaces indexed in `terminal_code`.
 */
export const TerminalCodeType = {
	UNLocode: "un_locode",
	IATA: "iata",
	ICAO: "icao",
	WPIID: "wpi_id",
	BTSID: "bts_id",
} as const

export type TerminalCodeType = (typeof TerminalCodeType)[keyof typeof TerminalCodeType]

/**
 * One freight terminal or trade location row in `terminals.db`.
 */
export interface TerminalTable {
	terminal_id: string
	mode: string
	name: string
	country: string
	subdivision: string | null
	locality: string | null
	latitude: number
	longitude: number
	h3_cell: number
	un_locode: string | null
	iata: string | null
	icao: string | null
	wpi_id: string | null
	bts_id: string | null
	access_road: string | null
	mailing_address: string | null
	harbor_size: string | null
	channel_depth_m: number | null
	cargo_pier_depth_m: number | null
	source_id: string
	license: string
}

/**
 * Secondary code-to-terminal index supporting sub-millisecond `byCode` lookups.
 */
export interface TerminalCodeTable {
	code_type: string
	code_value: string
	terminal_id: string
}

/**
 * Database schema for `terminals.db`.
 */
export interface FreightTerminalDatabase extends layerschemadatabase {
	terminal: TerminalTable
	terminal_code: TerminalCodeTable
}

/**
 * Creates the `terminal` and `terminal_code` tables and indexes via Kysely DDL.
 */
export async function createFreightTerminalTables(db: Kysely<FreightTerminalDatabase>): Promise<void> {
	await db.schema
		.createTable("terminal")
		.addColumn("terminal_id", "text", (col) => col.primaryKey())
		.addColumn("mode", "text", (col) => col.notNull())
		.addColumn("name", "text", (col) => col.notNull())
		.addColumn("country", "text", (col) => col.notNull())
		.addColumn("subdivision", "text")
		.addColumn("locality", "text")
		.addColumn("latitude", "real", (col) => col.notNull())
		.addColumn("longitude", "real", (col) => col.notNull())
		.addColumn("h3_cell", "integer", (col) => col.notNull())
		.addColumn("un_locode", "text")
		.addColumn("iata", "text")
		.addColumn("icao", "text")
		.addColumn("wpi_id", "text")
		.addColumn("bts_id", "text")
		.addColumn("access_road", "text")
		.addColumn("mailing_address", "text")
		.addColumn("harbor_size", "text")
		.addColumn("channel_depth_m", "real")
		.addColumn("cargo_pier_depth_m", "real")
		.addColumn("source_id", "text", (col) => col.notNull())
		.addColumn("license", "text", (col) => col.notNull())
		.execute()

	await db.schema
		.createTable("terminal_code")
		.addColumn("code_type", "text", (col) => col.notNull())
		.addColumn("code_value", "text", (col) => col.notNull())
		.addColumn("terminal_id", "text", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_terminal_code", ["code_type", "code_value", "terminal_id"])
		.execute()

	await db.schema
		.createIndex("idx_terminal_mode_box")
		.on("terminal")
		.columns(["mode", "latitude", "longitude"])
		.execute()

	await db.schema.createIndex("idx_terminal_h3").on("terminal").column("h3_cell").execute()
	await db.schema.createIndex("idx_terminal_code_value").on("terminal_code").column("code_value").execute()
}
